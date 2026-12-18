package model

import (
	"cmp"
	"math"
	"slices"
)

// RouteCacheUsage covers one account over the entire rolling window. Only
// the anonymous middle observation(s) are returned for inspecting the median.
type RouteCacheUsage struct {
	Input    int64 `json:"input"`
	Read     int64 `json:"read"`
	Requests int64 `json:"requests"`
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

func (d *routeTotals) addCache(userID int, usage RouteCacheUsage) {
	if d.cacheByUser == nil {
		d.cacheByUser = make(map[int]RouteCacheUsage)
	}
	u := d.cacheByUser[userID]
	u.Input += usage.Input
	u.Read += usage.Read
	u.Requests += usage.Requests
	d.cacheByUser[userID] = u
}

// A user can span channels, models and request types. Combine their token
// counts before taking a median, including for the group-wide summary.
func (d *routeTotals) combineTraffic(other *routeTotals) {
	d.localRequests += other.localRequests
	d.add(other.RouteDelta)
	for id, usage := range other.cacheByUser {
		d.addCache(id, usage)
	}
}

func (d *routeTotals) applyCacheMedian(h *RouteHealth) {
	n := len(d.cacheByUser)
	if n == 0 {
		return
	}
	users := make([]RouteCacheUsage, 0, n)
	for _, usage := range d.cacheByUser {
		h.InputTokens += usage.Input
		h.CacheReadTokens += usage.Read
		h.CacheSamples += usage.Requests
		users = append(users, usage)
	}
	// Keep equal-rate examples stable across nodes without exposing account IDs.
	slices.SortFunc(users, func(a, b RouteCacheUsage) int {
		return cmp.Or(
			cmp.Compare(a.ratio(), b.ratio()),
			cmp.Compare(a.Input, b.Input),
			cmp.Compare(a.Requests, b.Requests),
			cmp.Compare(a.Read, b.Read),
		)
	})
	lo, hi := (n-1)/2, n/2
	// Round once, after averaging both central rates for an even population.
	median := (users[lo].ratio() + users[hi].ratio()) / 2
	percent := math.Round(median*10000) / 100
	h.CacheHitRate = &percent
	h.CacheUsers = n
	h.CacheMiddle = slices.Clone(users[lo : hi+1])
}
