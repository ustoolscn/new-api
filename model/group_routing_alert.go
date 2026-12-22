package model

import (
	"slices"

	"github.com/QuantumNous/new-api/common"
)

// RouteAlert is emitted only by the node that commits the decision. A model
// with no usable channel can raise an alert without creating a fake switch.
type RouteAlert struct {
	Model, Channel, Reason string
	ChannelID              int
	Selected               string // Empty when the group has no healthy channel for this model.
}

type RoutePublication struct {
	Fallback []string
	Switches []RouteSwitch
	Alerts   []RouteAlert
}

func (h RouteHealth) performanceFailure(image bool) string {
	switch {
	case h.IQLatestBad:
		return "iq_latest"
	case h.IQBad:
		return "iq"
	case h.SlowBad:
		return "slow"
	case h.LongBad && !h.ShortBad:
		return "long_rate"
	case h.RateBad && !h.Recovered:
		return "rate"
	case h.LatencyBad && image:
		return "duration"
	case h.LatencyBad:
		return "latency"
	}
	return ""
}

// Never infer local use from pooled health or another group's requests.
func (s *RouteState) lastModelUse(id int, name string) int64 {
	return s.modelUse[id][name]
}

// A model may have served traffic before the first published selection, or
// on a retry outside the preferred tier. For a total outage, use the most
// recent local attempt in the window and report this model only once.
func (s *RouteState) lastServingChannel(name string, members map[int]RouteMember) int {
	var id int
	var last int64
	for candidate, member := range members {
		at := s.lastModelUse(candidate, name)
		if at == 0 || at < last || !slices.Contains(member.Models, name) {
			continue
		}
		if at == last {
			// Request batches have second precision. Prefer the serving tier
			// for a tie, then the lowest ID for deterministic mail.
			current := slices.Contains(s.preferred[name], id)
			next := slices.Contains(s.preferred[name], candidate)
			if (current && !next) || (current == next && candidate > id) {
				continue
			}
		}
		id, last = candidate, at
	}
	return id
}

// Track unresolved outages in the same transaction as the routing decision.
// An unmeasured candidate is neither a confirmed failure nor a recovery.
type routeAlertPlan struct {
	prior, open map[string]bool
	alerts      []RouteAlert
}

func newRouteAlertPlan(saved string) (*routeAlertPlan, error) {
	p := &routeAlertPlan{open: map[string]bool{}}
	if saved != "" {
		if err := common.UnmarshalJsonStr(saved, &p.prior); err != nil {
			return nil, err
		}
	}
	return p, nil
}

func (p *routeAlertPlan) encode() (string, error) {
	if len(p.open) == 0 {
		return "", nil
	}
	data, err := common.Marshal(p.open)
	return string(data), err
}

func (p *routeAlertPlan) observe(s *RouteState, name string, members map[int]RouteMember, decision routeDecision, ready bool, label func([]int) string) {
	if p.prior[name] {
		if !ready {
			p.open[name] = true
		}
		// A healthy selection after an outage is a recovery, not a second warning.
		return
	}
	if !s.Policy.Email {
		return
	}
	unavailable := decision.fallback || len(decision.levels) == 0
	if !unavailable && (!s.Policy.Auto || !decision.changed || !ready) {
		return
	}
	previous := s.preferred[name]
	if unavailable {
		id := s.lastServingChannel(name, members)
		if id == 0 {
			return
		}
		previous = []int{id}
	}
	for _, id := range previous {
		if !unavailable {
			last := s.lastModelUse(id, name)
			if last == 0 || last < s.since[name] || slices.Contains(decision.selected, id) {
				continue
			}
		}
		member, bound := members[id]
		if !bound || !slices.Contains(member.Models, name) {
			continue
		}
		h := s.ModelHealth(id, name)
		cause := ""
		switch {
		case !member.Enabled && (member.autoDisabled || unavailable):
			cause = "disabled"
		case !member.Enabled:
			continue
		case h.BalanceLow:
			cause = "balance"
		case h.Bad:
			cause = h.performanceFailure(s.Rules[id].Image)
			if cause == "" && unavailable && h.RecoveryPending {
				cause = "recovering"
			}
		}
		if cause == "" {
			continue
		}
		a := RouteAlert{ChannelID: id, Channel: member.Name, Model: name, Reason: cause}
		if unavailable {
			p.open[name] = true
		} else {
			a.Selected = label(decision.selected)
		}
		p.alerts = append(p.alerts, a)
	}
}
