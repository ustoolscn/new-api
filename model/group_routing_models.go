package model

// Model names determine eligibility and actual local use, never a separate
// performance threshold. The overview, preview, serving path and alerts
// all consume the same channel health for a given group.
func (s *RouteState) ModelHealth(id int, _ string) RouteHealth {
	return s.Health[id]
}

func (t *routeTotals) recordModelUse(d RouteDelta) {
	for _, sample := range d.samples {
		if sample.Probe || sample.Model == "" {
			continue
		}
		if t.modelUse == nil {
			t.modelUse = map[string]int64{}
		}
		t.modelUse[sample.Model] = max(t.modelUse[sample.Model], d.Stamp)
	}
}

func (s *RouteState) keepModelUse(id int, measurements ...routeTotals) {
	for _, t := range measurements {
		if len(t.modelUse) == 0 {
			continue
		}
		if s.modelUse == nil {
			s.modelUse = map[int]map[string]int64{}
		}
		if s.modelUse[id] == nil {
			s.modelUse[id] = t.modelUse
			continue
		}
		for name, at := range t.modelUse {
			s.modelUse[id][name] = max(s.modelUse[id][name], at)
		}
	}
}
