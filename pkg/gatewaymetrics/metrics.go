// Package gatewaymetrics measures completed requests at the Gin boundary.
// It never collects URLs, models, identities, request bodies or credentials.
package gatewaymetrics

import (
	"math/bits"
	"slices"

	"github.com/QuantumNous/new-api/pkg/availability"
	"github.com/QuantumNous/new-api/types"
)

type Kind int

const (
	API Kind = iota
	Web
	Relay
	kindCount
)

type Sample struct {
	Kind                           Kind
	Status                         int
	Failure                        *types.FailureEvidence
	InBytes, OutBytes              int64
	ElapsedMS, FirstByteMS, TTFTMS int64
	HasFirstByte, HasTTFT          bool
}

type Counts struct {
	Requests  int64 `json:"requests"`
	Errors    int64 `json:"errors"`
	HTTP4xx   int64 `json:"http_4xx"`
	HTTP5xx   int64 `json:"http_5xx"`
	Status499 int64 `json:"status_499"`
	Client    int64 `json:"client"`
	Upstream  int64 `json:"upstream"`
	Gateway   int64 `json:"gateway"`
	Unknown   int64 `json:"unknown"`
	InBytes   int64 `json:"in_bytes"`
	OutBytes  int64 `json:"out_bytes"`
}

func (c *Counts) merge(b Counts) {
	c.Requests += b.Requests
	c.Errors += b.Errors
	c.HTTP4xx += b.HTTP4xx
	c.HTTP5xx += b.HTTP5xx
	c.Status499 += b.Status499
	c.Client += b.Client
	c.Upstream += b.Upstream
	c.Gateway += b.Gateway
	c.Unknown += b.Unknown
	c.InBytes += b.InBytes
	c.OutBytes += b.OutBytes
}

type histogram map[int64]int64

// Store exact small durations and 64 steps per power of two beyond
// 128 ms. Upper bounds differ from readings by less than 1.57%.
// This bounds memory even for very long generations and high request rates.
func (h *histogram) observe(ms int64) {
	if ms < 0 {
		return
	}
	if *h == nil {
		*h = make(histogram)
	}
	shift := max(bits.Len64(uint64(ms))-7, 0)
	upper := ms | (int64(1)<<shift - 1)
	(*h)[upper]++
}

func (h *histogram) merge(other histogram) {
	if len(other) == 0 {
		return
	}
	if *h == nil {
		*h = make(histogram, len(other))
	}
	for ms, n := range other {
		(*h)[ms] += n
	}
}

func (h histogram) summary() *availability.Latency {
	var n int64
	keys := make([]int64, 0, len(h))
	for ms, count := range h {
		if count > 0 && ms >= 0 {
			n += count
			keys = append(keys, ms)
		}
	}
	if n <= 0 {
		return nil
	}
	slices.Sort(keys)
	at := func(rank int64) int64 {
		for _, ms := range keys {
			rank -= h[ms]
			if rank <= 0 {
				return ms
			}
		}
		return keys[len(keys)-1]
	}
	lo, hi := at((n-1)/2+1), at(n/2+1)
	return &availability.Latency{Samples: n, P5: at(availability.P5Rank(n)), P50: lo + (hi-lo)/2, P70: at(availability.P70Rank(n)), P75: at(availability.P75Rank(n)), P90: at(availability.P90Rank(n)), Bucketed: true}
}

type measurements struct {
	Counts
	Duration  histogram `json:"d,omitempty"`
	FirstByte histogram `json:"f,omitempty"`
	TTFT      histogram `json:"t,omitempty"`
}

func (m *measurements) record(s Sample) {
	m.Requests++
	m.InBytes += max(s.InBytes, 0)
	m.OutBytes += max(s.OutBytes, 0)
	if s.Status >= 500 {
		m.HTTP5xx++
	} else if s.Status >= 400 {
		m.HTTP4xx++
	}
	if s.Status == 499 || (s.Failure != nil && s.Failure.UpstreamStatus == 499) {
		m.Status499++
	}
	if s.Status >= 400 || s.Failure != nil {
		m.Errors++
		source := types.FailureUnknown
		if s.Failure != nil {
			source = s.Failure.Source
		}
		switch source {
		case types.FailureUpstream:
			m.Upstream++
		case types.FailureClient:
			m.Client++
		case types.FailureGateway:
			m.Gateway++
		default:
			m.Unknown++
		}
		return
	}
	m.Duration.observe(s.ElapsedMS)
	if s.HasFirstByte {
		m.FirstByte.observe(s.FirstByteMS)
	}
	if s.HasTTFT && s.Kind == Relay {
		m.TTFT.observe(s.TTFTMS)
	}
}

func (m *measurements) merge(other measurements) {
	m.Counts.merge(other.Counts)
	m.Duration.merge(other.Duration)
	m.FirstByte.merge(other.FirstByte)
	m.TTFT.merge(other.TTFT)
}

type Metrics struct {
	Counts
	Duration  *availability.Latency `json:"duration"`
	FirstByte *availability.Latency `json:"first_byte"`
	TTFT      *availability.Latency `json:"ttft"`
}

func (m *measurements) metrics() Metrics {
	return Metrics{Counts: m.Counts, Duration: m.Duration.summary(), FirstByte: m.FirstByte.summary(), TTFT: m.TTFT.summary()}
}

type classes [kindCount]measurements

func (c *classes) merge(other classes) {
	for i := range other {
		c[i].merge(other[i])
	}
}

type Point struct {
	Resources ResourcePeak `json:"resources,omitzero"`
	Start     int64        `json:"start"`
	Seconds   int64        `json:"seconds"`
	All       Metrics      `json:"all"`
	API       Metrics      `json:"api"`
	Web       Metrics      `json:"web"`
	Relay     Metrics      `json:"relay"`
}

func (c *classes) point(start, seconds int64) Point {
	var all measurements
	for _, m := range c {
		all.merge(m)
	}
	return Point{Start: start, Seconds: seconds, All: all.metrics(), API: c[API].metrics(), Web: c[Web].metrics(), Relay: c[Relay].metrics()}
}
