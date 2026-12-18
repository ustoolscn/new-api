package model

import (
	"cmp"

	"slices"

	"github.com/QuantumNous/new-api/pkg/availability"
)

// RouteCacheUsage represents a single measured request.
type RouteCacheUsage struct {
	Input int64 `json:"input"`
	Read  int64 `json:"read"`
}

func (u RouteCacheUsage) ratio() float64 {
	return float64(u.Read) / float64(u.Input)
}

func (h RouteHealth) measuredCache(minimum int) bool {
	if minimum == 0 {
		minimum = 5
	}
	return h.CacheHitRate != nil && h.CacheSamples >= int64(minimum)
}

func (h *RouteHealth) applyCacheThreshold(p RoutePolicy) {
	if p.CacheFloor > 0 || slices.Contains(p.rankOrder(), "cache") {
		h.CacheFloor, h.CacheMinimum = p.CacheFloor, p.CacheMinimum
	}
	if p.CacheFloor > 0 && h.measuredCache(p.CacheMinimum) && *h.CacheHitRate < p.CacheFloor {
		h.CacheBad, h.Bad, h.Ready = true, true, false
	}
}

func (d *routeTotals) addCache(input, read int64) {
	if !availability.ValidInputUsage(input, read) {
		return
	}
	// Compare before rounding, without doubling large token counts.
	if _, eligible := availability.CacheBasisPoints(input, read); !eligible {
		d.cacheIgnored++
		return
	}
	d.cacheRates = append(d.cacheRates, RouteCacheUsage{Input: input, Read: read})
}

func (d *routeTotals) combineTraffic(other *routeTotals) {
	d.localRequests += other.localRequests
	d.cacheIgnored += other.cacheIgnored
	d.add(other.RouteDelta)
	d.cacheRates = append(d.cacheRates, other.cacheRates...)
}

func (d *routeTotals) applyCacheP10(h *RouteHealth) {
	h.CacheIgnored = d.cacheIgnored
	n := len(d.cacheRates)
	if n == 0 {
		return
	}
	h.CacheSamples = int64(n)
	for _, usage := range d.cacheRates {
		h.InputTokens += usage.Input
		h.CacheReadTokens += usage.Read
	}
	slices.SortFunc(d.cacheRates, func(a, b RouteCacheUsage) int {
		return cmp.Or(cmp.Compare(a.ratio(), b.ratio()), cmp.Compare(a.Input, b.Input), cmp.Compare(a.Read, b.Read))
	})
	selected := d.cacheRates[availability.P10Rank(int64(n))-1]
	bp, _ := availability.CacheBasisPoints(selected.Input, selected.Read)
	percent := float64(bp) / 100
	h.CacheHitRate = &percent
	h.CacheP10 = &selected
}
