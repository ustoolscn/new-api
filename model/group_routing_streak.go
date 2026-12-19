package model

import (
	"slices"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/availability"
)

// Persist the evidence across rolling windows, worker refreshes and restarts.
// The empty model key is the probe-only fallback, distinct from the overview.
type routeRecovery struct {
	Target string
	Image  bool
	Pooled probeStreak
	Models map[string]probeStreak
}

type probeStreak struct {
	Since int64
	Last  int64
	Count int
}

func (d *RouteDelta) goodRecoveryProbe(limit int, p RoutePolicy) bool {
	if !d.ProbeOK || d.Passed < d.Probes || d.Bin == 0 || d.LastProbe <= 0 {
		return false
	}
	if p.IQ && d.IQVerdict != "" && d.IQVerdict != "pass" {
		return false
	}
	if !d.Image && !p.DisableSlow && p.SlowMS > 0 {
		limit = min(limit, p.SlowMS)
	}
	if len(d.samples) == 0 {
		return d.Bin <= availability.BinIndex(int64(limit))+1
	}
	for _, x := range d.samples {
		ms := x.TTFT
		if d.Image {
			ms = x.Duration
		}
		if !x.Probe || !x.OK || ms == nil || *ms < 0 || *ms > int64(limit) {
			return false
		}
	}
	return true
}

func (s *RouteState) loadRecovery() error {
	if !s.Policy.Auto || s.RecoveryState == "" {
		return nil
	}
	if err := common.UnmarshalJsonStr(s.RecoveryState, &s.recovery); err != nil {
		return err
	}
	for id, r := range s.recovery {
		rule, ok := s.Rules[id]
		if !ok || r == nil || rule.Model != r.Target || rule.Image != r.Image {
			delete(s.recovery, id)
		}
	}
	return nil
}

// A previously unhealthy channel needs actual checks even when another
// model or group is still dispatching traffic to it.
func (s *RouteState) NeedsRecoveryProbe(id int) bool { return s.recovery[id] != nil }

func (s *RouteState) applyRecovery(totals map[routeKey]routeTotals, now int64) {
	if !s.Policy.Auto {
		return
	}
	if s.recovery == nil {
		s.recovery = map[int]*routeRecovery{}
	}
	for id, r := range s.Rules {
		// Never enable a paid check on a passive binding.
		if r.Model == "" {
			continue
		}
		state := s.recovery[id]
		if state == nil {
			state = &routeRecovery{Target: r.Model, Image: r.Image}
		}
		t := totals[routeKey{revision: s.Name, id: id, image: r.Image}]
		slices.Sort(t.probeTimes)
		h := s.Health[id]
		state.Pooled = s.advanceRecoveryForChannel(id, &h, state.Pooled, t.lastFailure, t.probeTimes, now)
		fallback := state.Models[""]
		for name, mh := range s.modelHealth[id] {
			a := t.models[name]
			prior := state.Models[name]
			if prior.Since == 0 && fallback.Since > 0 {
				prior = fallback
			}
			streak := s.advanceRecoveryForChannel(id, &mh, prior, a.lastFailure, t.probeTimes, now)
			s.modelHealth[id][name] = mh
			if streak.Since == 0 {
				delete(state.Models, name)
				continue
			}
			if state.Models == nil {
				state.Models = map[string]probeStreak{}
			}
			state.Models[name] = streak
			if name != "" {
				if h.PendingModels == nil {
					h.PendingModels = map[string]int{}
				}
				h.PendingModels[name] = streak.Count
				h.RecoveryRequired = s.Policy.RecoveryProbes
			}
		}
		s.Health[id] = h
		if state.Pooled.Since == 0 && len(state.Models) == 0 {
			delete(s.recovery, id)
		} else {
			s.recovery[id] = state
		}
	}
}

func (s *RouteState) advanceRecovery(h *RouteHealth, streak probeStreak, failure int64, checks []int64, now int64) probeStreak {
	return s.advanceRecoveryForChannel(0, h, streak, failure, checks, now)
}

func (s *RouteState) advanceRecoveryForChannel(id int, h *RouteHealth, streak probeStreak, failure int64, checks []int64, now int64) probeStreak {
	p := s.Policy
	if streak.Since == 0 {
		if !h.LatencyBad && !h.SlowBad && !h.IQBad && (!h.RateBad || h.Recovered) {
			return streak
		}
		// Earlier passes cannot prove recovery from a newly detected incident.
		streak.Since = now
	}
	interval := int64(s.channelProbeInterval(id)) * 60
	if failure > streak.Since {
		streak = probeStreak{Since: failure}
	}
	for _, at := range checks {
		if at <= streak.Since || at-streak.Last < interval/2 {
			continue
		}
		if at-streak.Last > 2*interval {
			streak.Count = 0
		}
		streak.Last = at
		streak.Count = min(streak.Count+1, p.RecoveryProbes)
	}
	if now-streak.Last > 2*interval {
		streak.Count = 0
	}
	h.RecoveryRequired, h.RecoveryCount = p.RecoveryProbes, streak.Count
	if streak.Count >= p.RecoveryProbes && !h.LatencyBad && !h.SlowBad && !h.IQBad && h.Enough && (h.Ready || h.readyBeforeBalance) {
		h.Recovered = true
		return probeStreak{}
	}
	h.Recovered, h.RecoveryPending = false, true
	h.Bad, h.Ready = true, false
	// A dashboard balance refresh must not undo this gate.
	h.badBeforeBalance, h.readyBeforeBalance = true, false
	return streak
}
