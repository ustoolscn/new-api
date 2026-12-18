package model

import (
	"fmt"
	"reflect"
	"slices"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// A probe has its own channel copy. Never make a key available to live traffic
// just to run a test, and never move the live polling cursor for a disabled key.
type RouteProbe struct {
	MeasuredMS int64
	Channel    *Channel
	original   Channel
	keyIndex   int
}

func (s *RouteState) ProbeTarget(id int) (*RouteProbe, error) {
	rule, ok := s.Rules[id]
	if !ok || rule.Model == "" || !s.Policy.Enabled {
		return nil, nil
	}
	ch, err := GetChannelById(id, true)
	if err != nil {
		return nil, err
	}
	var n int64
	q := DB.Model(&Ability{}).Where(commonGroupCol+" = ? AND channel_id = ? AND model = ?", s.Name, id, rule.Model)
	switch ch.Status {
	case common.ChannelStatusEnabled:
		q = q.Where("enabled = ?", true)
	case common.ChannelStatusAutoDisabled, common.ChannelStatusManuallyDisabled:
	default:
		return nil, nil
	}
	if err = q.Count(&n).Error; err != nil || n == 0 {
		return nil, err
	}
	target := &RouteProbe{Channel: ch, original: *ch, keyIndex: -1}
	if ch.Status == common.ChannelStatusEnabled || !ch.ChannelInfo.IsMultiKey {
		return target, nil
	}
	keys := ch.GetKeys()
	var enabled, automatic []int
	for i, k := range keys {
		if k == "" {
			continue
		}
		status, set := ch.ChannelInfo.MultiKeyStatusList[i]
		if !set || status == common.ChannelStatusEnabled {
			enabled = append(enabled, i)
		} else if status == common.ChannelStatusAutoDisabled {
			automatic = append(automatic, i)
		}
	}
	if len(enabled) == 0 {
		enabled = automatic
	}
	if len(enabled) == 0 {
		return nil, nil
	}
	index := enabled[time.Now().Unix()/int64(max(1, s.Policy.Interval)*60)%int64(len(enabled))]
	target.keyIndex = index
	ch.Key = keys[index]
	ch.Keys = nil
	ch.ChannelInfo = ChannelInfo{}
	return target, nil
}

// Only successful disabled targets from this round participate. Evaluate the
// configured model with the same tier, health, cost and weight rules as routing.
func (s *RouteState) recoveryWinners(members []RouteMember, targets map[int]*RouteProbe) []int {
	eligible := map[int]bool{}
	for _, m := range members {
		t := targets[m.ID]
		h := s.ModelHealth(m.ID, s.Rules[m.ID].Model)
		r := s.Rules[m.ID]
		if !m.Enabled && t != nil && t.original.Status != common.ChannelStatusEnabled && r.Model != "" && h.Ready && h.ProbeOK && slices.Contains(m.Models, r.Model) {
			eligible[m.ID] = true
		}
	}
	byModel := map[string][]Ability{}
	for _, m := range members {
		if !m.Enabled && !eligible[m.ID] {
			continue
		}
		p := int64(m.Priority)
		for _, name := range m.Models {
			if !m.Enabled && s.Rules[m.ID].Model != name {
				continue
			}
			byModel[name] = append(byModel[name], Ability{Model: name, ChannelId: m.ID, Priority: &p, Weight: uint(m.Weight)})
		}
	}
	var ids []int
	for name, items := range byModel {
		tier := s.decide(items, false).selected
		// Do not expand a static tie by restoring disabled peers over an incumbent.
		limit := 1
		if s.Policy.Parallel {
			limit = max(2, s.Policy.ParallelLimit)
		}
		for _, id := range tier {
			if !eligible[id] {
				limit--
			}
		}
		for _, id := range tier {
			if limit <= 0 {
				break
			}
			if eligible[id] && s.Rules[id].Model == name {
				ids = append(ids, id)
				limit--
			}
		}
	}
	slices.Sort(ids)
	return ids
}

// Only the worker that paid for a shared probe has the tested key snapshot.
// Let each automatic policy evaluate it against its own limits and ranking.
func (s *RouteState) RecoverSharedProbes(targets map[int]*RouteProbe) (bool, error) {
	table := routes.Load()
	if table == nil {
		return false, nil
	}
	changed := false
	for _, state := range *table {
		if !state.Policy.Auto || (state.Name == s.Name && state.Revision != s.Revision) {
			continue
		}
		matched := map[int]*RouteProbe{}
		for id, target := range targets {
			src, r := s.Rules[id], state.Rules[id]
			if r.Model == "" || src.Model != r.Model || src.Image != r.Image {
				continue
			}
			limit := state.Policy.Latency
			if r.Image {
				limit = state.Policy.ImageLimit()
			}
			if target.MeasuredMS <= int64(limit) {
				matched[id] = target
			}
		}
		if len(matched) == 0 {
			continue
		}
		ok, err := state.RecoverProbes(matched)
		changed = changed || ok
		if err != nil {
			return changed, err
		}
	}
	return changed, nil
}

func (s *RouteState) RecoverProbes(targets map[int]*RouteProbe) (bool, error) {
	if !s.Policy.Enabled || !s.Policy.Auto || len(targets) == 0 {
		return false, nil
	}
	if err := FlushRoutes(); err != nil {
		return false, err
	}
	now := time.Now().Unix()
	// An in-flight probe can finish after a switch. Re-read its hold before promotion.
	var latest GroupRoute
	if err := DB.Where("name = ?", s.Name).Take(&latest).Error; err != nil {
		return false, err
	}
	if latest.Revision != s.Revision {
		return false, nil
	}
	if latest.SampleRevision == "" {
		latest.SampleRevision = latest.Revision
	}
	fresh, err := evaluateRoute(latest, s.Policy, now)
	if err != nil {
		return false, err
	}
	members, err := RouteMembers(s.Name)
	if err != nil {
		return false, err
	}
	ids := fresh.recoveryWinners(members, targets)
	if len(ids) == 0 {
		return false, nil
	}
	changed := false
	err = DB.Transaction(func(tx *gorm.DB) error {
		var policy GroupRoute
		lock := clause.Locking{Strength: "UPDATE"}
		if err := tx.Clauses(lock).Where("name = ?", s.Name).Take(&policy).Error; err != nil {
			return err
		}
		if policy.Revision != s.Revision || policy.DecisionVersion != latest.DecisionVersion {
			return nil
		}
		for _, id := range ids {
			var c Channel
			if err := tx.Clauses(lock).Where("id = ?", id).Take(&c).Error; err != nil {
				return err
			}
			t := targets[id]
			before := t.original
			if c.Status != before.Status || c.Key != before.Key || c.Type != before.Type || c.GetBaseURL() != before.GetBaseURL() || c.GetModelMapping() != before.GetModelMapping() || c.Group != before.Group || c.Models != before.Models || c.OtherInfo != before.OtherInfo || !reflect.DeepEqual(c.ChannelInfo, before.ChannelInfo) {
				continue
			}
			rule := s.Rules[id]
			var n int64
			if err := tx.Model(&Ability{}).Where(commonGroupCol+" = ? AND model = ? AND channel_id = ?", s.Name, rule.Model, id).Count(&n).Error; err != nil {
				return err
			}
			if n == 0 {
				continue
			}
			updates := map[string]any{"status": common.ChannelStatusEnabled}
			if c.ChannelInfo.IsMultiKey {
				if t.keyIndex < 0 {
					continue
				}
				delete(c.ChannelInfo.MultiKeyStatusList, t.keyIndex)
				delete(c.ChannelInfo.MultiKeyDisabledReason, t.keyIndex)
				delete(c.ChannelInfo.MultiKeyDisabledTime, t.keyIndex)
				updates["channel_info"] = c.ChannelInfo
			}
			info := c.GetOtherInfo()
			if info == nil {
				info = map[string]any{}
			}
			info["status_reason"] = "Smart routing recovery: " + s.Name
			info["status_time"] = now
			c.SetOtherInfo(info)
			updates["other_info"] = c.OtherInfo
			res := tx.Model(&Channel{}).Where("id = ? AND status = ?", id, before.Status).Updates(updates)
			if res.Error != nil {
				return res.Error
			}
			if res.RowsAffected != 1 {
				continue
			}
			if err := tx.Model(&Ability{}).Where("channel_id = ?", id).Update("enabled", true).Error; err != nil {
				return err
			}
			h := fresh.ModelHealth(id, rule.Model)
			elapsed, kind := h.TTFT, "TTFT"
			if h.TotalMS != nil {
				elapsed, kind = h.TotalMS, "total"
			}
			event := RouteSwitch{RouteGroup: s.Name, Stamp: now, Models: rule.Model, Previous: "—", Selected: fmt.Sprintf("#%d %s", id, c.Name), Reason: "reenabled", Detail: fmt.Sprintf("%.2f%% · %s %d ms", h.Rate, kind, *elapsed)}
			if err := tx.Create(&event).Error; err != nil {
				return err
			}
			changed = true
		}
		return nil
	})
	return changed && err == nil, err
}
