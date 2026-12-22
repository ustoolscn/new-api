package model

import (
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestRoutingCacheHitRateAndSelection(t *testing.T) {
	old, pending := DB, pendingRoutes
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB, pendingRoutes = db, map[routeKey][]RouteDelta{}
	t.Cleanup(func() { DB, pendingRoutes = old, pending })
	require.NoError(t, db.AutoMigrate(&RouteDelta{}))
	row := GroupRoute{Name: "cache", SampleRevision: "stable"}
	p := RoutePolicy{Auto: true, Window: 5, Interval: 1, Latency: 3000, Success: 50, Minimum: 1, Ranking: "cache",
		Rules: []RouteRule{{ID: 1, Priority: 9}, {ID: 2, Priority: 5}, {ID: 3, Priority: 1}}}
	items := []Ability{{ChannelId: 1, Model: "chat"}, {ChannelId: 2, Model: "chat"}, {ChannelId: 3, Model: "chat"}}
	add := func(id int, ok bool, input, cached int64) {
		ObserveRouteUser(row.Name, id, ok, 100, true, RouteSample{UserID: 17, Input: input, Cached: cached})
	}
	// Keep each measurement of at least 50% as a separate request.
	add(1, true, 100, 100)
	add(1, true, 900, 450)
	add(1, true, 101, 50)
	add(1, true, 100, 0)
	add(1, true, 0, 0)
	add(1, true, 100, 101)
	add(1, true, 100, -1)
	add(1, false, 1000, 1000)
	add(2, true, 500, 300)
	add(2, true, 500, 300)
	add(3, true, 100, 100)
	ObserveRouteUser("other", 1, true, 100, true, RouteSample{UserID: 17, Input: 1000, Cached: 500})
	observeRouteDelta(row.SampleRevision, 1, true, true, 100, true, false, RouteSample{UserID: 18, Input: 10000, Cached: 10000})
	require.NoError(t, FlushRoutes())
	now := time.Now().Unix()
	require.NoError(t, db.Create(&RouteDelta{Revision: viewRevision(row.Name), Stamp: now - 300, ChannelID: 1, Requests: 1, Passed: 1, CacheUserID: 17, CacheSamples: 1, InputTokens: 5000, CacheReadTokens: 5000}).Error)
	s, err := evaluateRoute(row, p, now)
	require.NoError(t, err)
	h := s.Health[1]
	require.NotNil(t, h.CacheHitRate)
	assert.Equal(t, 50.0, *h.CacheHitRate)
	assert.Equal(t, int64(3), h.CacheSamples)
	assert.EqualValues(t, 2, h.CacheIgnored)
	assert.EqualValues(t, 1050, h.CacheReadTokens)
	assert.Equal(t, int64(2000), h.InputTokens)
	require.Equal(t, []int{1}, s.decide(items, false).selected, "higher cache cannot override priority")
	require.True(t, h.Ready)
	p.Window = 6
	wider, err := evaluateRoute(row, p, now)
	require.NoError(t, err)
	assert.Equal(t, 50.0, *wider.Health[1].CacheHitRate)
	assert.Nil(t, (routeTotals{}).health(p, now).CacheHitRate)
}

func TestRouteUsesRequestP10AcrossBatchesAndModels(t *testing.T) {
	old, pending := DB, pendingRoutes
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB, pendingRoutes = db, map[routeKey][]RouteDelta{}
	t.Cleanup(func() { DB, pendingRoutes = old, pending })
	require.NoError(t, db.AutoMigrate(&RouteDelta{}, &GroupRoute{}, &Ability{}, &RouteChannelSettings{}))
	row := GroupRoute{Name: "median", SampleRevision: "stable"}
	p := RoutePolicy{Auto: true, Window: 10, Interval: 1, Latency: 3000, Minimum: 1, Ranking: "cache",
		Rules: []RouteRule{{ID: 1, Priority: 2}, {ID: 2, Priority: 1}}}
	// A single large account would push the pooled rate above 99%.
	// P10 selects the second of eleven requests.
	for i, read := range []int64{50, 55, 58, 59, 60, 61, 70, 80, 90, 100} {
		input := int64(100)
		if i == 9 {
			input, read = 1000000, 1000000
		}
		ObserveRouteUser(row.Name, 1, true, 100, true, RouteSample{UserID: 10001 + i, Input: input, Cached: read, Model: "a"})
	}
	require.NoError(t, FlushRoutes())
	// Same account after a separate flush, two latency bins and multiple models.
	ObserveRouteUser(row.Name, 1, true, 600, true, RouteSample{UserID: 10005, Input: 150, Cached: 100, Model: "b"})
	ObserveRouteUser(row.Name, 2, true, 100, true, RouteSample{UserID: 10005, Input: 100, Cached: 56})
	ObserveRouteUser(row.Name, 1, true, 100, true, RouteSample{Input: 100000, Cached: 100000})
	ObserveRouteUser(row.Name, 1, false, 100, false, RouteSample{UserID: 10011, Input: 100, Cached: 100})
	require.NoError(t, FlushRoutes())
	now := time.Now().Unix()
	// Old rows have no identity and still count towards availability.
	require.NoError(t, db.Create(&RouteDelta{Revision: viewRevision(row.Name), ChannelID: 1, Stamp: now - 30, Requests: 3, Passed: 3, CacheSamples: 3, InputTokens: 1000, CacheReadTokens: 1000}).Error)
	s, err := evaluateRoute(row, p, now)
	require.NoError(t, err)
	h := s.Health[1]
	assert.Equal(t, int64(16), h.Users)
	assert.Equal(t, int64(15), h.Passed)
	assert.Equal(t, int64(11), h.CacheSamples)
	require.NotNil(t, h.CacheHitRate)
	assert.Equal(t, 55.0, *h.CacheHitRate)
	assert.Equal(t, &RouteCacheUsage{Input: 100, Read: 55}, h.CacheP10)
	assert.Equal(t, []int{1}, s.decide([]Ability{{ChannelId: 1}, {ChannelId: 2}}, false).selected)
	require.NotNil(t, s.Overall.CacheHitRate)
	assert.Equal(t, 55.0, *s.Overall.CacheHitRate)
	totals, err := loadRouteTotals(policyScopes(row, p.Rules), p.Window, now)
	require.NoError(t, err)
	passive := passiveHealth(totals, row.Name, 1, now)
	assert.Equal(t, h.CacheHitRate, passive.CacheHitRate)
	assert.Equal(t, h.CacheP10, passive.CacheP10)
	// The median of twelve timed requests takes 100 ms.
	assert.Equal(t, 12, passive.TTFTSamples)
	assert.Equal(t, h.TTFT, passive.TTFT)
	require.NotNil(t, passive.TTFT)
	assert.EqualValues(t, 100, *passive.TTFT)
	assert.Equal(t, 13, s.Overall.TTFTSamples)
	page, err := RouteSamples(row.Name, 1, now-60, now, 0)
	require.NoError(t, err)
	require.Len(t, page.Items, 13)
	for _, sample := range page.Items {
		assert.Zero(t, sample.UserID)
	}
	raw, err := common.Marshal([]any{h, page, RouteSample{UserID: 10005}, RouteDelta{CacheUserID: 10005}})
	require.NoError(t, err)
	assert.NotContains(t, string(raw), "10005")
}

func TestRouteCacheP10CombinesRequestsAcrossModalitiesOnlyForPassiveAndOverall(t *testing.T) {
	var text, image routeTotals
	text.merge(RouteDelta{Requests: 2, Passed: 2, CacheUserID: 1, samples: []RouteSample{{OK: true, CacheMeasured: true, Input: 100, Cached: 50}, {OK: true, CacheMeasured: true, Input: 200, Cached: 100}}})
	image.merge(RouteDelta{Requests: 1, Passed: 1, CacheUserID: 1, InputTokens: 100, CacheReadTokens: 100, CacheSamples: 1})
	image.merge(RouteDelta{Requests: 1, Passed: 1, CacheUserID: 2, InputTokens: 100, CacheReadTokens: 80, CacheSamples: 1})
	image.merge(RouteDelta{Requests: 1, Passed: 1, CacheUserID: 3, InputTokens: 100, CacheReadTokens: 70, CacheSamples: 1})
	totals := map[routeKey]routeTotals{{id: 1}: text, {id: 1, image: true}: image}
	h := passiveHealth(totals, "", 1, 0)
	assert.Equal(t, int64(5), h.CacheSamples)
	require.NotNil(t, h.CacheHitRate)
	assert.Equal(t, 50.0, *h.CacheHitRate)
	assert.Equal(t, &RouteCacheUsage{Read: 50, Input: 100}, h.CacheP10)
	// Reading the combined view must not modify the separate channel aggregates.
	single := text.health(RoutePolicy{}, 0)
	require.NotNil(t, single.CacheHitRate)
	assert.Equal(t, 50.0, *single.CacheHitRate)
}

func TestRouteCacheIsDisplayOnlyAndExcludesProbes(t *testing.T) {
	old, pending := DB, pendingRoutes
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB, pendingRoutes = db, map[routeKey][]RouteDelta{}
	t.Cleanup(func() { DB, pendingRoutes = old, pending })
	require.NoError(t, db.AutoMigrate(&RouteDelta{}))
	row := GroupRoute{Name: "probes", SampleRevision: "monitor"}
	p := RoutePolicy{Window: 10, Interval: 1, Minimum: 1, Latency: 3000, RankOrder: []string{"cost", "cache"},
		Rules: []RouteRule{{ID: 1, Model: "chat"}, {ID: 2, Image: true, Model: "image"}}}
	state, err := evaluateRoute(row, p, time.Now().Unix())
	require.NoError(t, err)
	// A root-owned test may carry a real account ID and a perfect cache read.
	probe := RouteSample{UserID: 1, Input: 100000, Cached: 100000}
	state.Observe(1, true, true, 50, true, probe)
	state.Observe(2, true, true, 500, true, probe)
	require.NoError(t, state.ObserveIQ(1, true, 70, true, "pass", probe))
	require.NoError(t, state.ObserveIQ(1, true, 80, true, "", probe)) // gallery
	require.NoError(t, FlushRoutes())
	state, err = evaluateRoute(row, p, time.Now().Unix())
	require.NoError(t, err)
	assert.EqualValues(t, 4, state.Overall.Probes)
	for _, h := range []RouteHealth{state.Health[1], state.Health[2], state.Overall} {
		assert.Nil(t, h.CacheHitRate)
		assert.Zero(t, h.CacheSamples)
		assert.Zero(t, h.InputTokens)
		assert.Zero(t, h.CacheReadTokens)
		assert.Empty(t, h.CacheP10)
	}
	ObserveRouteUser(row.Name, 1, true, 40, true, RouteSample{UserID: 1, Input: 200, Cached: 50})
	require.NoError(t, FlushRoutes())
	state, err = evaluateRoute(row, p, time.Now().Unix())
	require.NoError(t, err)
	for _, h := range []RouteHealth{state.Health[1], state.Overall} {
		assert.Nil(t, h.CacheHitRate)
		assert.EqualValues(t, 1, h.CacheIgnored)
		assert.Zero(t, h.CacheSamples)
		assert.EqualValues(t, 60, *h.TTFT) // median of user 40, ordinary 50, IQ 70 and gallery 80
		assert.Equal(t, 4, h.TTFTSamples)
	}
	ObserveRouteUser(row.Name, 1, true, 40, true, RouteSample{UserID: 1, Input: 200, Cached: 125})
	require.NoError(t, FlushRoutes())
	state, err = evaluateRoute(row, p, time.Now().Unix())
	require.NoError(t, err)
	for _, h := range []RouteHealth{state.Health[1], state.Overall} {
		require.NotNil(t, h.CacheHitRate)
		assert.Equal(t, 62.5, *h.CacheHitRate)
		assert.EqualValues(t, 1, h.CacheSamples)
		assert.EqualValues(t, 200, h.InputTokens)
		assert.EqualValues(t, 125, h.CacheReadTokens)
	}
	ObserveRouteUser(row.Name, 1, true, 40, true, RouteSample{UserID: 1, Input: 200, Cached: 150})
	require.NoError(t, FlushRoutes())
	state, err = evaluateRoute(row, p, time.Now().Unix())
	require.NoError(t, err)
	require.Equal(t, 62.5, *state.Health[1].CacheHitRate)
	require.False(t, state.Health[1].Bad)
	assert.True(t, state.Health[1].Ready)
}

func TestBalanceCurrencyUsesSharedRawAmount(t *testing.T) {
	old := DB
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB = db
	t.Cleanup(func() { DB = old })
	require.NoError(t, db.AutoMigrate(&RouteBalance{}))
	now := time.Now().Unix()
	for i, amount := range []float64{84, 70} {
		at := now - int64(1-i)*RouteBalanceInterval
		claimed, err := ClaimRouteBalance(1, "billing", at)
		require.NoError(t, err)
		require.True(t, claimed)
		require.NoError(t, StoreRouteBalance(1, "billing", at, amount, "upstream", true))
	}
	read := func(currency string, floor float64) RouteHealth {
		s := RouteState{Health: map[int]RouteHealth{1: {Ready: true}}, Rules: map[int]RouteRule{1: {ID: 1, BalanceSource: "billing", BalanceCurrency: currency, BalanceFloor: floor}}}
		balances, e := loadRouteBalances(map[int]string{1: "billing"})
		require.NoError(t, e)
		s.applyBalanceSnapshot(balances, now)
		return s.Health[1]
	}
	cny := read("CNY", 11)
	require.NotNil(t, cny.Balance)
	assert.Equal(t, 10.0, *cny.Balance)
	assert.Equal(t, "USD", cny.BalanceUnit)
	assert.True(t, cny.BalanceLow && cny.Bad && !cny.Ready)
	assert.True(t, read("CNY", 10).Ready)
	require.NotNil(t, cny.BalanceSeconds)
	assert.Equal(t, 1500.0, *cny.BalanceSeconds)
	for _, currency := range []string{"USD", ""} {
		usd := read(currency, 11)
		assert.Equal(t, 70.0, *usd.Balance)
		assert.Equal(t, "USD", usd.BalanceUnit)
		assert.True(t, usd.Ready)
		assert.Equal(t, cny.BalanceSeconds, usd.BalanceSeconds)
	}
	require.NoError(t, StoreRouteBalance(1, "billing", now, 0, "unlimited", true))
	unlimited := read("CNY", 11)
	assert.Equal(t, "unlimited", unlimited.BalanceUnit)
	assert.True(t, unlimited.Ready)
	assert.False(t, unlimited.BalanceLow)
}

func TestRouteRequestRanksWithinOneBatch(t *testing.T) {
	var totals routeTotals
	batch := RouteDelta{Requests: 10, Passed: 10, Timed: 10}
	for i := int64(0); i < 10; i++ {
		ms := 1510 + (9 - i)
		batch.samples = append(batch.samples, RouteSample{UserID: 1, OK: true, TTFT: &ms, CacheMeasured: true, Input: 100, Cached: 50 + i})
	}
	totals.merge(batch)
	h := totals.health(RoutePolicy{}, 0)
	require.Equal(t, 10, h.TTFTSamples)
	require.EqualValues(t, 1514, *h.TTFT)
	require.EqualValues(t, 10, h.CacheSamples)
	require.Equal(t, 50.0, *h.CacheHitRate)
}

func TestUntimedProbesCannotInflateMedianSampleCount(t *testing.T) {
	now := time.Now().Unix()
	p := RoutePolicy{Minimum: 10, ProbeMinimum: 3, Interval: 1, Latency: 10000, Success: 95}
	a := routeTotals{probePassed: 5, RouteDelta: RouteDelta{Probes: 5, Passed: 5, LastProbe: now, ProbeOK: true}}
	for n := 1; n <= 3; n++ {
		a.timings = append(a.timings, 10065)
		a.Requests++
		a.Passed++
		h := a.health(p, now)
		require.EqualValues(t, 10065, *h.TTFT)
		require.Equal(t, n >= 3, h.LatencyBad)
		require.False(t, h.Ready, "insufficient timings or a high median cannot promote a channel")
	}
	a.timings = a.timings[:1]
	a.Passed--
	require.False(t, a.health(p, now).RateBad)
	p.ShortMinimum, p.ShortSuccess = 8, 90
	require.True(t, a.health(p, now).RateBad)
	p.Minimum = 1
	require.True(t, a.health(p, now).LatencyBad)
}

func TestLegacyCachePolicyCannotAffectHealthOrSelection(t *testing.T) {
	var policy RoutePolicy
	require.NoError(t, common.UnmarshalJsonStr(`{"auto":true,"window":5,"interval":1,"minimum":3,"latency":10000,"success":95,"cache_minimum":10,"cache_floor":99,"ranking":"cache","rank_order":["cache","latency","success"]}`, &policy))
	policy = policy.thresholds()
	require.Equal(t, []string{"latency", "success"}, policy.rankOrder())
	require.Equal(t, "latency", policy.Ranking)
	now := time.Now().Unix()
	s := RouteState{Policy: policy, refreshed: now, Health: map[int]RouteHealth{}}
	items := []Ability{{ChannelId: 1, Model: "chat"}, {ChannelId: 2, Model: "chat"}}
	for _, read := range []int64{50, 0, 100} {
		for id := 1; id <= 2; id++ {
			totals := routeTotals{RouteDelta: RouteDelta{Requests: 12, Passed: 12, LastStream: now}}
			for i := 0; i < 12; i++ {
				totals.timings = append(totals.timings, int64(1000*id))
				if id == 1 {
					totals.addCache(100, read)
				} else {
					totals.addCache(100, 100)
				}
			}
			h := totals.health(policy, now)
			require.True(t, h.Ready)
			require.False(t, h.Bad)
			s.Health[id] = h
		}
		require.Equal(t, []int{1}, s.decide(items, false).selected)
	}
	raw, err := common.Marshal(policy)
	require.NoError(t, err)
	require.NotContains(t, string(raw), "cache")
}

func TestRouteChannelLatencyPoolsRequestsAndMatchingProbes(t *testing.T) {
	old, pending := DB, pendingRoutes
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB, pendingRoutes = db, map[routeKey][]RouteDelta{}
	t.Cleanup(func() { DB, pendingRoutes = old, pending })
	require.NoError(t, db.AutoMigrate(&RouteDelta{}, &GroupRoute{}, &Ability{}, &RouteChannelSettings{}))
	row := GroupRoute{Name: "g1", SampleRevision: "paid-probe"}
	p := RoutePolicy{Auto: true, Window: 10, Interval: 1, Latency: 3000, Minimum: 1, Rules: []RouteRule{{ID: 1}, {ID: 2}, {ID: 3, Image: true}}}
	for i, ms := range []int64{10, 20, 30, 40, 50, 60, 70, 80, 90, 100} {
		id := 1
		if i == 9 {
			id = 2
		}
		elapsed := ms + 300
		ObserveRouteUser("g1", id, true, ms, true, RouteSample{Duration: &elapsed})
	}
	ObserveRouteUser("g2", 1, true, 700, true)
	observeRouteDelta("paid-probe", 1, true, true, 950, true, false)
	ObserveRouteImage("g1", 3, true, 2321)
	ObserveRouteImage("g1", 3, false, 25000)
	require.NoError(t, FlushRoutes())
	now := time.Now().Unix()
	state, err := evaluateRoute(row, p, now)
	require.NoError(t, err)
	totals, err := loadRouteTotals(policyScopes(row, p.Rules), p.Window, now)
	require.NoError(t, err)
	assert.Empty(t, state.Overall.Latency)
	assert.NotContains(t, common.GetJsonString(state.Overall), `"latency":`)
	for _, h := range []RouteHealth{state.Health[1], passiveHealth(totals, "g1", 1, now)} {
		require.NotNil(t, h.Latency.TTFT)
		assert.EqualValues(t, 11, h.Latency.TTFT.Samples)
		assert.EqualValues(t, 60, h.Latency.TTFT.P50)
		assert.EqualValues(t, 90, h.Latency.TTFT.P75)
		assert.EqualValues(t, 700, h.Latency.TTFT.P90)
		assert.Equal(t, *h.TTFT, h.Latency.TTFT.P50)
		assert.False(t, h.LatencyBad)
		assert.EqualValues(t, 10, h.Latency.TTFT.P5)
		assert.EqualValues(t, 80, h.Latency.TTFT.P70)
		require.NotNil(t, h.Latency.Duration)
		assert.EqualValues(t, 390, h.Latency.Duration.P90)
	}
	require.NotNil(t, state.Health[3].Latency.Image)
	assert.Nil(t, state.Health[3].Latency.TTFT)
	assert.EqualValues(t, 2321, state.Health[3].Latency.Image.P90)
	assert.EqualValues(t, 1, state.Health[3].Latency.Image.Samples)
	var legacy routeTotals
	legacy.merge(RouteDelta{Requests: 10, Passed: 10, Timed: 10, Bin: 2})
	h := legacy.health(p, now)
	require.NotNil(t, h.Latency.TTFT)
	assert.True(t, h.Latency.TTFT.Bucketed)
	assert.EqualValues(t, 10, h.Latency.TTFT.P90)
	legacy.merge(RouteDelta{Requests: 1, Timed: 1})
	assert.Nil(t, legacy.health(p, now).Latency.TTFT)
}
