package model

import "github.com/QuantumNous/new-api/pkg/availability"

// RouteLatency is display-only. Keep the decision median and its source
// unchanged, including the legacy image histogram used by routing gates.
type RouteLatency struct {
	TTFT     *availability.Latency `json:"ttft,omitempty"`
	Duration *availability.Latency `json:"duration,omitempty"`
	Image    *availability.Latency `json:"image,omitempty"`
}

type routeLatencySamples struct {
	timings, durations, images []int64
}

func (d *routeLatencySamples) addSample(s RouteSample, image bool) {
	if !image && s.TTFT != nil && *s.TTFT >= 0 {
		d.timings = append(d.timings, *s.TTFT)
	}
	if !s.OK || s.Duration == nil || *s.Duration < 0 {
		return
	}
	if image {
		d.images = append(d.images, *s.Duration)
	} else {
		d.durations = append(d.durations, *s.Duration)
	}
}

func (d *routeLatencySamples) latency() RouteLatency {
	return RouteLatency{TTFT: availability.MeasureLatency(d.timings), Duration: availability.MeasureLatency(d.durations), Image: availability.MeasureLatency(d.images)}
}
