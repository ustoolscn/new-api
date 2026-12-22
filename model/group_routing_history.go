package model

import (
	"fmt"
	"maps"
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
	"latency", "duration", "slow", "rate", "long_rate", "iq", "iq_latest", "balance",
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

func (s *RouteState) channelHistoryDetail(id int, h RouteHealth) string {
	str := fmt.Sprintf("#%d", id)
	if h.RateWindow > 0 {
		str += fmt.Sprintf(" combined %d/%d %dmin >=%g%% min %d long %d/%d %dd >=%g%% min %d probes %d/%d long_probes %d/%d",
			h.RatePassed, h.RateTotal, h.RateWindow, h.SuccessLimit, h.RateMinimum,
			h.LongPassed, h.LongTotal, h.LongDays, h.LongLimit, h.LongMinimum,
			h.RateProbePassed, h.RateProbes, h.LongProbePassed, h.LongProbes)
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
	return str
}

// PublishRouteDecisionsDetailed preserves the history API for callers that
// need the merged switches but do not deliver notifications.
func (s *RouteState) PublishRouteDecisionsDetailed(now int64) ([]string, []RouteSwitch, error) {
	result, err := s.PublishRouteChanges(now)
	return result.Fallback, result.Switches, err
}

// PublishRouteChanges returns new alerts only to the publisher that won the
// decision version and committed the entire transaction.
func (s *RouteState) PublishRouteChanges(now int64) (RoutePublication, error) {
	var result RoutePublication
	members, err := RouteMembers(s.Name)
	if err != nil {
		return result, err
	}
	plan, err := newRouteAlertPlan(s.OpenOutages)
	if err != nil {
		return result, err
	}
	old := s.preferred
	since := map[string]int64{}
	byID := map[int]RouteMember{}
	models := map[string][]Ability{}
	for _, c := range members {
		byID[c.ID] = c
		p := int64(c.Priority)
		for _, name := range c.Models {
			if !c.Enabled {
				// Keep the model visible to outage tracking when even the last
				// channel was disabled. Never route requests to that binding.
				if _, exists := models[name]; !exists {
					models[name] = nil
				}
				continue
			}
			models[name] = append(models[name], Ability{Model: name, ChannelId: c.ID, Priority: &p, Weight: uint(c.Weight)})
		}
	}
	label := func(ids []int) string {
		var parts []string
		for _, id := range ids {
			parts = append(parts, fmt.Sprintf("#%d %s", id, byID[id].Name))
		}
		return strings.Join(parts, " · ")
	}
	current := map[string][]int{}
	var events []RouteSwitch
	var fallback []string
	static := *s
	static.Policy.Auto = false
	for name, items := range models {
		if len(items) == 0 {
			plan.observe(s, name, byID, routeDecision{}, false, label)
			continue
		}
		manual := static.decide(items, false)
		if !s.Policy.Auto {
			// An email-only group can still lose every serving channel.
			// Observe eligibility without publishing any route or switch.
			manual.fallback = true
			ready := false
			for _, item := range items {
				h := s.ModelHealth(item.ChannelId, name)
				manual.fallback = manual.fallback && h.Bad
				ready = ready || (h.Ready && !h.Bad)
			}
			plan.observe(s, name, byID, manual, ready, label)
			continue
		}
		view := s.forCandidates(items)
		base := manual.selected
		prev, published := old[name]
		if !published {
			prev = base
		}
		decision := s.decide(items, false)
		if decision.fallback {
			fallback = append(fallback, name)
		}
		next := decision.selected
		current[name] = next
		// A manual fallback with missing or stale samples cannot prove recovery.
		ready := len(next) > 0 && !decision.fallback && !slices.ContainsFunc(next, func(id int) bool {
			h := view.Health[id]
			return !h.Ready || h.Bad
		})
		plan.observe(s, name, byID, decision, ready, label)
		if !decision.changed || (!published && slices.Equal(base, next)) {
			if stamp := s.since[name]; stamp > 0 {
				since[name] = stamp
			} else if ready && s.Policy.Auto {
				since[name] = now
			}
			continue
		}
		if ready {
			since[name] = now
		}
		reason := "ranking"
		if slices.Equal(base, next) {
			reason = "samples"
			if ready {
				reason = "restore"
			}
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
			} else if cause := h.performanceFailure(s.Rules[id].Image); cause != "" {
				reason = cause
			} else if h.RecoveryPending {
				reason = "recovering"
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
			detail = append(detail, s.channelHistoryDetail(id, view.Health[id]))
		}
		events = append(events, RouteSwitch{
			RouteGroup: s.Name, Stamp: now, Models: name, Previous: label(prev), Selected: label(next),
			Reason: reason, Detail: strings.Join(detail, " · "),
		})
	}
	slices.Sort(fallback)
	result.Fallback = fallback
	outages, err := plan.encode()
	if err != nil {
		return result, err
	}
	updated := *s
	updated.OpenOutages = outages
	updated.DecisionVersion++
	columns := []string{"decision_version", "open_outages"}
	if s.Policy.Auto {
		raw, err := common.Marshal(current)
		if err != nil {
			return result, err
		}
		updated.Decisions, updated.RecoveryState = string(raw), ""
		if len(s.recovery) > 0 {
			data, err := common.Marshal(s.recovery)
			if err != nil {
				return result, err
			}
			updated.RecoveryState = string(data)
		}
		updated.preferred, updated.since = current, since
	}
	if updated.Decisions == s.Decisions && updated.RecoveryState == s.RecoveryState && outages == s.OpenOutages {
		return result, nil
	}
	if s.Policy.Auto {
		rawSince, err := common.Marshal(since)
		if err != nil {
			return result, err
		}
		updated.DecisionSince = string(rawSince)
		columns = append(columns, "decisions", "recovery_state", "decision_since")
	}
	var committed bool
	var merged []RouteSwitch
	err = DB.Transaction(func(tx *gorm.DB) error {
		res := tx.Model(&GroupRoute{}).
			Where("name = ? AND revision = ? AND decision_version = ?", s.Name, s.Revision, s.DecisionVersion).
			Select(columns).Updates(&updated.GroupRoute)
		if res.Error != nil || res.RowsAffected == 0 {
			return res.Error
		}
		merged = mergeRouteSwitches(events)
		for i := range merged {
			merged[i].HealthRelated = IsHealthSwitchReason(merged[i].Reason)
			if err := tx.Create(&merged[i]).Error; err != nil {
				return err
			}
		}
		committed = true
		return nil
	})
	if err != nil || !committed {
		return result, err
	}
	result.Switches, result.Alerts = merged, plan.alerts
	// Keep the published snapshot immutable for concurrent requests. A
	// refresh that has already replaced this group must not be overwritten.
	if table := routes.Load(); table != nil && (*table)[s.Name] == s {
		fresh := maps.Clone(*table)
		fresh[s.Name] = &updated
		routes.CompareAndSwap(table, &fresh)
	}
	return result, nil
}
