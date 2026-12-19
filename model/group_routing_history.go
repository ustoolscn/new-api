package model

import (
	"fmt"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

type RouteSwitch struct {
	Intervals     map[string]int64 `json:"interval_seconds,omitempty" gorm:"-"`
	HealthRelated bool             `json:"health_related" gorm:"-"`
	ID            int64            `json:"id" gorm:"primaryKey"`
	RouteGroup    string           `json:"group" gorm:"size:64;index"`
	Stamp         int64            `json:"stamp" gorm:"index"`
	Models        string           `json:"models" gorm:"type:text"`
	Previous      string           `json:"previous" gorm:"type:text"`
	Selected      string           `json:"selected" gorm:"type:text"`
	Reason        string           `json:"reason" gorm:"size:32"`
	Detail        string           `json:"detail" gorm:"type:text"`
}

// Use the recorded cause, never today's thresholds or the metrics of the
// replacement. A manual fallback means all candidates failed their gates.
var healthSwitchReasons = []string{
	"latency", "duration", "slow", "rate", "iq", "iq_latest", "balance",
	"manual_fallback", "recovering", "cache_low", // historical cache gate, no longer emitted
}

func RouteHistory(group string) ([]RouteSwitch, error) {
	return FilteredRouteHistory(group, false)
}

func FilteredRouteHistory(group string, healthOnly bool) ([]RouteSwitch, error) {
	rows := []RouteSwitch{}
	q := DB.Order("id DESC").Limit(100)
	if group != "" {
		q = q.Where("route_group = ?", group)
	}
	if healthOnly {
		q = q.Where("reason IN ?", healthSwitchReasons)
	}
	if err := q.Find(&rows).Error; err != nil {
		return nil, err
	}
	rows = mergeRouteSwitches(rows)
	for i := range rows {
		rows[i].HealthRelated = slices.Contains(healthSwitchReasons, rows[i].Reason)
	}
	if err := attachSwitchIntervals(rows); err != nil {
		return nil, err
	}
	return rows, nil
}

// Look through unfiltered history, including events outside the result page.
// A merged switch can have a different predecessor for each model.
func attachSwitchIntervals(rows []RouteSwitch) error {
	type key struct{ group, model string }
	pending := map[key][]*RouteSwitch{}
	groups := map[string]bool{}
	var latest int64
	for i := range rows {
		r := &rows[i]
		if r.Reason == "reenabled" {
			continue
		}
		latest = max(latest, r.Stamp)
		groups[r.RouteGroup] = true
		for _, name := range strings.Split(r.Models, ", ") {
			k := key{r.RouteGroup, name}
			pending[k] = append(pending[k], r)
		}
	}
	if len(pending) == 0 {
		return nil
	}
	var names []string
	for name := range groups {
		names = append(names, name)
	}
	// Only read the lightweight columns. Stop once every predecessor is found.
	const size = 512
	var cursor int64
	for len(pending) > 0 {
		var batch []RouteSwitch
		q := DB.Select("id, route_group, stamp, models").Where("route_group IN ? AND reason <> ?", names, "reenabled")
		if cursor == 0 {
			q = q.Where("stamp < ?", latest)
		} else {
			q = q.Where("stamp < ? OR (stamp = ? AND id < ?)", latest, latest, cursor)
		}
		if err := q.Order("stamp DESC, id DESC").Limit(size).Find(&batch).Error; err != nil {
			return err
		}
		for _, prev := range batch {
			latest, cursor = prev.Stamp, prev.ID
			for _, name := range strings.Split(prev.Models, ", ") {
				k := key{prev.RouteGroup, name}
				list := pending[k]
				if len(list) == 0 {
					continue
				}
				rest := list[:0]
				for _, r := range list {
					if r.Stamp <= prev.Stamp {
						rest = append(rest, r)
						continue
					}
					if r.Intervals == nil {
						r.Intervals = map[string]int64{}
					}
					r.Intervals[name] = r.Stamp - prev.Stamp
				}
				if len(rest) == 0 {
					delete(pending, k)
				} else {
					pending[k] = rest
				}
			}
		}
		if len(batch) < size {
			break
		}
	}
	return nil
}

// Models with different static priorities can share one actual transition.
// Keep the newest ID and never conflate separate groups, reasons or metrics.
func mergeRouteSwitches(rows []RouteSwitch) []RouteSwitch {
	out := make([]RouteSwitch, 0, len(rows))
	type transition struct {
		group, previous, selected, reason, detail string
		stamp                                     int64
	}
	indices := make(map[transition]int)
	for _, row := range rows {
		key := transition{row.RouteGroup, row.Previous, row.Selected, row.Reason, row.Detail, row.Stamp}
		if idx, exists := indices[key]; exists {
			out[idx].Models += ", " + row.Models
			continue
		}
		indices[key] = len(out)
		out = append(out, row)
	}
	for i := range out {
		names := strings.Split(out[i].Models, ", ")
		slices.Sort(names)
		out[i].Models = strings.Join(slices.Compact(names), ", ")
	}
	return out
}

// Use the same first tier as selection. Zero weights only receive traffic
// when every weight in that tier is zero.
func (s *RouteState) firstTier(items []Ability, levels map[int]int) []int {
	var top int
	var ids, weighted []int
	for i, a := range items {
		id := a.ChannelId
		if i == 0 || levels[id] > top {
			top = levels[id]
			ids = nil
			weighted = nil
		}
		if levels[id] != top {
			continue
		}
		ids = append(ids, id)
		w := int(a.Weight)
		if r, ok := s.Rules[id]; ok {
			w = r.Weight
		}
		if w > 0 {
			weighted = append(weighted, id)
		}
	}
	if len(weighted) > 0 {
		ids = weighted
	}
	slices.Sort(ids)
	return ids
}

// IsHealthSwitchReason reports whether a route switch reason was triggered by a health, balance, or fallback gate.
func IsHealthSwitchReason(reason string) bool {
	return slices.Contains(healthSwitchReasons, reason)
}

// CurrentPreferred returns a defensive copy of the latest model -> selected channel IDs map.
func (s *RouteState) CurrentPreferred() map[string][]int {
	out := make(map[string][]int, len(s.preferred))
	for modelName, ids := range s.preferred {
		out[modelName] = slices.Clone(ids)
	}
	return out
}

func (s *RouteState) RecordSwitches(now int64) error {
	_, _, err := s.PublishRouteDecisionsDetailed(now)
	return err
}

// PublishRouteDecisions reports every model using its manual fallback.
func (s *RouteState) PublishRouteDecisions(now int64) ([]string, error) {
	fallback, _, err := s.PublishRouteDecisionsDetailed(now)
	return fallback, err
}

// PublishRouteDecisionsDetailed reports every model using its manual fallback along with
// any merged RouteSwitch records newly committed by this node.
func (s *RouteState) PublishRouteDecisionsDetailed(now int64) ([]string, []RouteSwitch, error) {
	members, err := RouteMembers(s.Name)
	if err != nil {
		return nil, nil, err
	}
	old := s.preferred
	since := map[string]int64{}
	names := map[int]string{}
	models := map[string][]Ability{}
	for _, c := range members {
		names[c.ID] = c.Name
		if !c.Enabled {
			continue
		}
		p := int64(c.Priority)
		for _, name := range c.Models {
			models[name] = append(models[name], Ability{Model: name, ChannelId: c.ID, Priority: &p, Weight: uint(c.Weight)})
		}
	}
	label := func(ids []int) string {
		var parts []string
		for _, id := range ids {
			parts = append(parts, fmt.Sprintf("#%d %s", id, names[id]))
		}
		return strings.Join(parts, " · ")
	}
	current := map[string][]int{}
	var events []RouteSwitch
	var fallback []string
	static := *s
	static.Policy.Auto = false
	for name, items := range models {
		view := s.forCandidates(items)
		manual := static.decide(items, false)
		base := manual.selected
		prev, ok := old[name]
		if !ok {
			prev = base
		}
		decision := s.decide(items, false)
		if decision.fallback {
			fallback = append(fallback, name)
		}
		next := decision.selected
		current[name] = next
		if !decision.changed || (!ok && slices.Equal(base, next)) {
			if stamp := s.since[name]; stamp > 0 {
				since[name] = stamp
			} else if !ok && !decision.fallback && s.Policy.Auto {
				since[name] = now
			}
			continue
		}
		since[name] = now
		reason := "ranking"
		if slices.Equal(base, next) {
			reason = "restore"
		}
		order := s.Policy.rankOrder()
		// Identify the first differing key, not merely the first configured one.
		for _, from := range prev {
			if slices.Contains(next, from) || !view.Health[from].Ready {
				continue
			}
			for _, to := range next {
				if slices.Contains(prev, to) {
					continue
				}
				if cmp, key := view.compareRoute(order, manual.levels, to, from); cmp < 0 && key != "" && !(key == "priority" && reason == "restore") {
					reason = "prefer_" + key
					if key == "cost" {
						reason = "cost"
					}
				}
			}
		}
		var detail []string
		if s.Policy.ActivePreset != "" {
			detail = append(detail, s.Policy.ActivePreset)
		}
		for _, id := range prev {
			if slices.Contains(next, id) {
				continue
			}
			h := view.Health[id]
			if h.BalanceLow {
				reason = "balance"
			} else if h.IQLatestBad {
				reason = "iq_latest"
			} else if h.IQBad {
				reason = "iq"
			} else if h.SlowBad {
				reason = "slow"
			} else if h.RateBad && !h.Recovered {
				reason = "rate"
			} else if h.RecoveryPending && !h.LatencyBad {
				reason = "recovering"
			} else if h.Bad {
				reason = "latency"
				if s.Rules[id].Image {
					reason = "duration"
				}
			} else if !h.Ready && !slices.Equal(base, next) {
				reason = "samples"
			}
		}
		if decision.fallback {
			reason = "manual_fallback"
		}
		ids := slices.Concat(prev, next)
		slices.Sort(ids)
		for _, id := range slices.Compact(ids) {
			h := view.Health[id]
			str := fmt.Sprintf("#%d", id)
			if h.ChannelUsers+h.Probes > 0 {
				str += fmt.Sprintf(" %.2f%%", h.Rate)
			}
			if h.SlowTimed > 0 {
				str += fmt.Sprintf(" >%dms %d/%d (%.2f%%, %dmin)", h.SlowMS, h.SlowCount, h.SlowTimed, h.SlowRate, h.SlowWindow)
			}
			if h.TotalMS != nil {
				str += fmt.Sprintf(" total %dms", *h.TotalMS)
			}
			if h.TTFT != nil {
				if h.TTFTSamples > 0 {
					str += fmt.Sprintf(" request P50 (%d requests)", h.TTFTSamples)
				} else {
					str += " histogram P50"
				}
				str += fmt.Sprintf(" %dms", *h.TTFT)
			}
			if cost := s.Rules[id].Cost; cost != nil {
				str += fmt.Sprintf(" ×%g", *cost)
			}
			if h.Balance != nil {
				str += fmt.Sprintf(" · %g %s / %g", *h.Balance, h.BalanceUnit, s.Rules[id].BalanceFloor)
			}
			if h.IQVerdict != "" {
				str += fmt.Sprintf(" IQ %d/%d %.2f%% / %.2f%%", h.IQPassed, h.IQCount, h.IQRate, h.IQSuccess) + " " + h.IQVerdict
			}
			detail = append(detail, str)
		}
		events = append(events, RouteSwitch{RouteGroup: s.Name, Stamp: now, Models: name, Previous: label(prev), Selected: label(next), Reason: reason, Detail: strings.Join(detail, " · ")})
	}
	slices.Sort(fallback)
	raw, err := common.Marshal(current)
	if err != nil {
		return fallback, nil, err
	}
	recovery := ""
	if len(s.recovery) > 0 {
		data, err := common.Marshal(s.recovery)
		if err != nil {
			return fallback, nil, err
		}
		recovery = string(data)
	}
	if string(raw) == s.Decisions && recovery == s.RecoveryState {
		return fallback, nil, nil
	}
	rawSince, err := common.Marshal(since)
	if err != nil {
		return fallback, nil, err
	}
	var committed []RouteSwitch
	err = DB.Transaction(func(tx *gorm.DB) error {
		res := tx.Model(&GroupRoute{}).Where("name = ? AND revision = ? AND decision_version = ?", s.Name, s.Revision, s.DecisionVersion).Updates(map[string]any{"recovery_state": recovery, "decisions": string(raw), "decision_since": string(rawSince), "decision_version": s.DecisionVersion + 1})
		if res.Error != nil || res.RowsAffected == 0 {
			return res.Error
		}
		merged := mergeRouteSwitches(events)
		for i := range merged {
			merged[i].HealthRelated = IsHealthSwitchReason(merged[i].Reason)
			if err := tx.Create(&merged[i]).Error; err != nil {
				return err
			}
		}
		committed = merged
		return nil
	})
	if err == nil && len(committed) > 0 {
		s.Decisions = string(raw)
		s.preferred = current
	}
	return fallback, committed, err
}
