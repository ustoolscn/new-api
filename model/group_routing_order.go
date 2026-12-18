package model

import (
	"cmp"
	"maps"
	"math"
	"slices"
)

// Legacy strategies specified a single key with implicit tie-breakers.
// A saved list is authoritative. Missing keys are deliberately not compared.
func (p RoutePolicy) rankOrder() []string {
	if len(p.RankOrder) > 0 {
		p.syncRankOrder()
		return p.RankOrder
	}
	switch p.Ranking {
	case "cache":
		return []string{"priority", "success", "latency"}
	case "success":
		return []string{"success", "priority", "latency"}
	case "latency":
		return []string{"latency", "priority", "success"}
	case "priority":
		return []string{"priority", "success", "latency"}
	default:
		return []string{"cost", "priority", "success", "latency"}
	}
}

func (p *RoutePolicy) syncRankOrder() {
	// Old presets may still request cache ordering. Never mutate a shared slice.
	if slices.Contains(p.RankOrder, "cache") {
		p.RankOrder = slices.DeleteFunc(slices.Clone(p.RankOrder), func(k string) bool { return k == "cache" })
		if len(p.RankOrder) == 0 {
			p.RankOrder = []string{"priority", "success", "latency"}
		}
	}
	if p.Ranking == "cache" {
		p.Ranking = "priority"
	}

	if len(p.RankOrder) > 0 {
		p.Ranking = p.RankOrder[0]
	}
}

func (p RoutePolicy) validRankOrder() bool {
	if p.RankOrder == nil && p.Ranking == "" {
		return true
	}
	keys := p.RankOrder
	if keys == nil {
		keys = []string{p.Ranking}
	}
	if len(keys) == 0 || len(keys) > 4 {
		return false
	}
	for i, key := range keys {
		switch key {
		case "cost", "success", "latency", "priority":
		default:
			return false
		}
		if slices.Contains(keys[:i], key) {
			return false
		}
	}
	return true
}

// Lower scores sort first. Every key orders missing data after known values.
// Two missing observations tie, which keeps the ordering transitive.
func (s *RouteState) rankValue(key string, id, priority int) (float64, bool) {
	h := s.Health[id]
	switch key {
	case "priority":
		return -float64(priority), true
	case "cost":
		if band, ok := s.costBands[id]; ok {
			return band, true
		}
		if cost := s.Rules[id].Cost; cost != nil {
			return *cost, true
		}
	case "success":
		return -h.Rate, true
	case "latency":
		if h.TotalMS != nil {
			return float64(*h.TotalMS) / float64(s.Policy.ImageLimit()), true
		}
		if h.TTFT != nil {
			return float64(*h.TTFT) / float64(max(1, s.Policy.Latency)), true
		}
	}
	return 0, false
}

// Return the deciding key as well as the order, so history and selection
// cannot disagree about which criterion broke a tie.
func (s *RouteState) compareRoute(order []string, priority map[int]int, a, b int) (int, string) {
	for _, key := range order {
		x, hasX := s.rankValue(key, a, priority[a])
		y, hasY := s.rankValue(key, b, priority[b])
		switch {
		case hasX && !hasY:
			return -1, key
		case hasY && !hasX:
			return 1, key
		case x != y:
			return cmp.Compare(x, y), key
		}
	}
	return cmp.Compare(a, b), ""
}

// Use a private view. Never mutate the shared serving snapshot. Assign bands
// before sorting so a chain of overlapping pairs cannot break transitivity.
func (s *RouteState) forCandidates(items []Ability) *RouteState {
	if len(items) == 0 || !s.Policy.Auto {
		return s
	}
	band := s.Policy.CostBandPercent
	if s.Policy.rankOrder()[0] != "cost" {
		band = 0
	}
	if len(s.modelHealth) == 0 && band == 0 {
		return s
	}
	v := *s
	if len(s.modelHealth) > 0 {
		v.Health = maps.Clone(s.Health)
		for _, a := range items {
			v.Health[a.ChannelId] = s.ModelHealth(a.ChannelId, a.Model)
		}
	}
	if band == 0 {
		return &v
	}
	ids := make([]int, 0, len(items))
	for _, a := range items {
		id := a.ChannelId
		if h := v.Health[id]; h.Ready && !h.Bad && s.Rules[id].Cost != nil {
			ids = append(ids, id)
		}
	}
	slices.SortFunc(ids, func(a, b int) int { return cmp.Compare(*s.Rules[a].Cost, *s.Rules[b].Cost) })
	v.costBands = make(map[int]float64, len(ids))
	var anchor, limit float64
	for i, id := range ids {
		c := *s.Rules[id].Cost
		if i == 0 || c > limit {
			anchor = c
			limit = c
			if c > 0 {
				limit = math.Nextafter(c*(1+band/100), math.Inf(1))
			}
		}
		v.costBands[id] = anchor
	}
	return &v
}
