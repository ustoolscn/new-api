package model

import (
	"fmt"
	"reflect"
	"slices"
	"sort"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// A probe has its own channel copy. Never make a key available to live traffic
// just to run a test, and never move the live polling cursor for a disabled key.
type RouteProbe struct {
	Channel  *Channel
	original Channel
	keyIndex int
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
		h := s.Health[m.ID]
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
			byModel[name] = append(byModel[name], Ability{ChannelId: m.ID, Priority: &p, Weight: uint(m.Weight)})
		}
	}
	var ids []int
	for name, items := range byModel {
		tier := s.firstTier(items, s.priorities(items))
		// If there is no incumbent the normal selector falls back to static
		// priorities. Still respect the configured recovery width on equal ranks.
		sort.SliceStable(tier, func(i, j int) bool {
			a, b := tier[i], tier[j]
			if eligible[a] != eligible[b] {
				return !eligible[a]
			}
			x, y := s.Health[a], s.Health[b]
			if x.Rate != y.Rate {
				return x.Rate > y.Rate
			}
			if x.TTFT == nil && x.TotalMS == nil {
				return false
			}
			return (y.TTFT == nil && y.TotalMS == nil) || s.latencyRatio(a) < s.latencyRatio(b)
		})
		limit := 1
		if s.Policy.Parallel {
			limit = max(2, s.Policy.ParallelLimit)
		}
		for _, id := range tier[:min(limit, len(tier))] {
			if eligible[id] && s.Rules[id].Model == name {
				ids = append(ids, id)
			}
		}
	}
	slices.Sort(ids)
	return ids
}

func (s *RouteState) RecoverProbes(targets map[int]*RouteProbe) (bool, error) {
	if !s.Policy.Enabled || !s.Policy.Auto || len(targets) == 0 {
		return false, nil
	}
	if err := FlushRoutes(); err != nil {
		return false, err
	}
	now := time.Now().Unix()
	fresh, err := evaluateRoute(s.GroupRoute, s.Policy, now)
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
		if policy.Revision != s.Revision {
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
			h := fresh.Health[id]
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
