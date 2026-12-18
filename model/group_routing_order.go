package model

import (
	"cmp"
	"slices"
)

// Legacy strategies specified a single key with implicit tie-breakers.
// A saved list is authoritative. Missing keys are deliberately not compared.
func (p RoutePolicy) rankOrder() []string {
	if len(p.RankOrder) > 0 {
		return p.RankOrder
	}
	switch p.Ranking {
	case "cache":
		return []string{"cache", "priority", "success", "latency"}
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
	if len(keys) == 0 || len(keys) > 5 {
		return false
	}
	for i, key := range keys {
		switch key {
		case "cost", "cache", "success", "latency", "priority":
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
		if cost := s.Rules[id].Cost; cost != nil {
			return *cost, true
		}
	case "cache":
		if h.measuredCache(s.Policy.CacheMinimum) {
			return -*h.CacheHitRate, true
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
