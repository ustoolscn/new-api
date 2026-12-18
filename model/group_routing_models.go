package model

import "github.com/QuantumNous/new-api/pkg/availability"

// A per-second batch may contain several models. Split only the decision
// counters, retaining pooled traffic and history for the channel overview.
func (t *routeTotals) collectModels(d RouteDelta, scope routeScope, p RoutePolicy, cutoff int64) {
	if d.Probes > 0 {
		if t.probesOnly == nil {
			t.probesOnly = &routeTotals{}
		}
		t.probesOnly.merge(d)
		if d.Passed < d.Probes || d.Bin == 0 || d.Bin > availability.BinIndex(int64(p.Latency))+1 {
			t.probesOnly.lastFailure = max(t.probesOnly.lastFailure, d.Stamp)
		}
		return
	}
	for _, x := range d.samples {
		if x.Probe || x.Model == "" {
			continue
		}
		if t.models == nil {
			t.models = map[string]*routeTotals{}
		}
		a := t.models[x.Model]
		if a == nil {
			a = &routeTotals{}
			t.models[x.Model] = a
		}
		a.Requests++
		if d.Revision == scope.users {
			a.localRequests++
			a.lastUserAt = max(a.lastUserAt, d.Stamp)
		}
		if x.OK {
			a.Passed++
			if x.CacheMeasured {
				a.addCache(x.Input, x.Cached)
			}
		} else {
			a.lastFailure = max(a.lastFailure, d.Stamp)
		}
		if x.TTFT == nil || *x.TTFT < 0 {
			continue
		}
		a.timings = append(a.timings, *x.TTFT)
		if x.OK {
			a.LastStream = max(a.LastStream, d.LastStream)
		}
		if d.Stamp > cutoff {
			a.slowTimed++
			if *x.TTFT > int64(p.SlowMS) {
				a.slowCount++
			}
		}
	}
}

// Probe-only fallback is shared by idle models. When a model has real
// attempts, other models' latency, errors and cache rates do not enter it.
func (s *RouteState) buildModelHealth(totals map[routeKey]routeTotals, now int64) {
	s.modelHealth = map[int]map[string]RouteHealth{}
	for id, r := range s.Rules {
		if r.Image {
			continue
		}
		t := totals[routeKey{revision: s.Name, id: id}]
		if len(t.models) == 0 {
			continue
		}
		base := s.Health[id]
		probes := t.probesOnly
		if probes == nil {
			probes = &routeTotals{}
		}
		result := map[string]RouteHealth{}
		t.models[""] = &routeTotals{}
		for name, a := range t.models {
			// Retain the configured probe as a readiness signal and fallback timing.
			a.add(probes.RouteDelta)
			a.histogram = probes.histogram
			a.probeTimes = t.probeTimes
			a.lastFailure = max(a.lastFailure, probes.lastFailure)
			h := a.health(s.Policy, now)
			h.applyCacheThreshold(s.Policy)
			h.IQBad, h.IQLatestBad, h.BalanceLow = base.IQBad, base.IQLatestBad, base.BalanceLow
			h.IQCount, h.IQPassed, h.IQRate, h.IQSuccess, h.IQVerdict = base.IQCount, base.IQPassed, base.IQRate, base.IQSuccess, base.IQVerdict
			h.Balance, h.BalanceUnit = base.Balance, base.BalanceUnit
			h.Bad = h.Bad || base.IQBad || base.BalanceLow
			h.Ready = h.Ready && !h.Bad && (!s.Policy.IQ || (base.IQCount >= base.IQMinimum && base.IQAt >= now-int64(120*s.Policy.IQInterval)))
			result[name] = h
		}
		s.modelHealth[id] = result
	}
}

// ModelHealth returns the decision metrics for a requested model, or pooled data for the overview.
func (s *RouteState) ModelHealth(id int, name string) RouteHealth {
	if m := s.modelHealth[id]; name != "" && m != nil {
		if h, ok := m[name]; ok {
			return h
		}
		return m[""]
	}
	return s.Health[id]
}
