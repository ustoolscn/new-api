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
	p := RoutePolicy{Auto: true, Window: 5, Interval: 1, Latency: 3000, Success: 50, Minimum: 1, Ranking: "cache", CacheMinimum: 2,
		Rules: []RouteRule{{ID: 1, Priority: 9}, {ID: 2, Priority: 5}, {ID: 3, Priority: 1}}}
	items := []Ability{{ChannelId: 1, Model: "chat"}, {ChannelId: 2, Model: "chat"}, {ChannelId: 3, Model: "chat"}}
	add := func(id int, ok bool, input, cached int64) {
		ObserveRouteUser(row.Name, id, ok, 100, true, RouteSample{UserID: 17, Input: input, Cached: cached})
	}
	// Token weighting gives 10%, while averaging request percentages would give 50%.
	add(1, true, 100, 100)
	add(1, true, 900, 0)
	add(1, true, 0, 0)
	add(1, true, 100, 101)
	add(1, true, 100, -1)
	add(1, false, 1000, 1000)
	add(2, true, 500, 200)
	add(2, true, 500, 200)
	add(3, true, 100, 100)
	ObserveRouteUser("other", 1, true, 100, true, RouteSample{UserID: 17, Input: 1000, Cached: 100})
	observeRouteDelta(row.SampleRevision, 1, true, true, 100, true, false, RouteSample{UserID: 18, Input: 10000, Cached: 10000})
	require.NoError(t, FlushRoutes())
	now := time.Now().Unix()
	require.NoError(t, db.Create(&RouteDelta{Revision: viewRevision(row.Name), Stamp: now - 300, ChannelID: 1, Requests: 1, Passed: 1, CacheUserID: 17, CacheSamples: 1, InputTokens: 5000, CacheReadTokens: 5000}).Error)
	s, err := evaluateRoute(row, p, now)
	require.NoError(t, err)
	h := s.Health[1]
	require.NotNil(t, h.CacheHitRate)
	assert.Equal(t, 10.0, *h.CacheHitRate)
	assert.Equal(t, 1, h.CacheUsers)
	assert.Equal(t, int64(3), h.CacheSamples)
	assert.Equal(t, int64(200), h.CacheReadTokens)
	assert.Equal(t, int64(2000), h.InputTokens)
	assert.Equal(t, []int{2}, s.decide(items, false).selected, "the single 100%% sample must not outrank 40%%")
	s.Policy.CacheMinimum = 4
	assert.Equal(t, []int{1}, s.decide(items, false).selected, "no qualified samples preserves configured priority")
	s.Policy.CacheMinimum = 1
	assert.Equal(t, []int{3}, s.decide(items, false).selected)
	s.preferred = map[string][]int{"chat": {1}}
	s.since = map[string]int64{"chat": now - 599}
	assert.Equal(t, []int{1}, s.decide(items, false).selected, "cache cannot override the hold")
	s.since["chat"] = now - 600
	s.Health[3] = RouteHealth{Bad: true, CacheHitRate: s.Health[3].CacheHitRate, CacheSamples: 10}
	assert.Equal(t, []int{2}, s.decide(items, false).selected, "cache cannot override health")
	s.Policy.Ranking = "priority"
	assert.Equal(t, []int{1}, s.decide(items, false).selected)
	p.Window = 6
	wider, err := evaluateRoute(row, p, now)
	require.NoError(t, err)
	assert.Equal(t, 74.29, *wider.Health[1].CacheHitRate)
	assert.Nil(t, (routeTotals{}).health(p, now).CacheHitRate)
}

func TestRouteUsesMedianOfTenAccountsAcrossBatchesAndModels(t *testing.T) {
	old, pending := DB, pendingRoutes
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB, pendingRoutes = db, map[routeKey][]RouteDelta{}
	t.Cleanup(func() { DB, pendingRoutes = old, pending })
	require.NoError(t, db.AutoMigrate(&RouteDelta{}, &GroupRoute{}))
	row := GroupRoute{Name: "median", SampleRevision: "stable"}
	p := RoutePolicy{Auto: true, Window: 10, Interval: 1, Latency: 3000, Minimum: 1, Ranking: "cache", CacheMinimum: 1,
		Rules: []RouteRule{{ID: 1, Priority: 2}, {ID: 2, Priority: 1}}}
	// A single large account would push the pooled rate above 99%.
	// The middle two users instead have 40% and 60%.
	for i, read := range []int64{0, 10, 20, 30, 0, 60, 70, 80, 90, 100} {
		input := int64(100)
		if i == 9 {
			input, read = 1000000, 1000000
		}
		ObserveRouteUser(row.Name, 1, true, 100, true, RouteSample{UserID: 10001 + i, Input: input, Cached: read, Model: "a"})
	}
	require.NoError(t, FlushRoutes())
	// Same account after a separate flush, two latency bins and multiple models.
	ObserveRouteUser(row.Name, 1, true, 600, true, RouteSample{UserID: 10005, Input: 150, Cached: 100, Model: "b"})
	ObserveRouteUser(row.Name, 2, true, 100, true, RouteSample{UserID: 10005, Input: 100, Cached: 55})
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
	assert.Equal(t, 10, h.CacheUsers)
	assert.Equal(t, int64(11), h.CacheSamples)
	require.NotNil(t, h.CacheHitRate)
	assert.Equal(t, 50.0, *h.CacheHitRate)
	assert.Equal(t, []RouteCacheUsage{{Input: 250, Read: 100, Requests: 2}, {Input: 100, Read: 60, Requests: 1}}, h.CacheMiddle)
	assert.Equal(t, []int{2}, s.decide([]Ability{{ChannelId: 1}, {ChannelId: 2}}, false).selected)
	assert.Equal(t, 10, s.Overall.CacheUsers)
	require.NotNil(t, s.Overall.CacheHitRate)
	assert.Equal(t, 52.14, *s.Overall.CacheHitRate) // (155/350 + 60/100) / 2
	totals, err := loadRouteTotals(policyScopes(row, p.Rules), p.Window, now)
	require.NoError(t, err)
	passive := passiveHealth(totals, row.Name, 1, now)
	assert.Equal(t, h.CacheHitRate, passive.CacheHitRate)
	assert.Equal(t, h.CacheMiddle, passive.CacheMiddle)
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

func TestRouteCacheMedianMergesUsersAcrossModalitiesOnlyForPassiveAndOverall(t *testing.T) {
	var text, image routeTotals
	text.merge(RouteDelta{Requests: 2, Passed: 2, CacheUserID: 1, InputTokens: 300, CacheReadTokens: 0, CacheSamples: 2})
	image.merge(RouteDelta{Requests: 1, Passed: 1, CacheUserID: 1, InputTokens: 100, CacheReadTokens: 100, CacheSamples: 1})
	image.merge(RouteDelta{Requests: 1, Passed: 1, CacheUserID: 2, InputTokens: 100, CacheReadTokens: 80, CacheSamples: 1})
	image.merge(RouteDelta{Requests: 1, Passed: 1, CacheUserID: 3, InputTokens: 100, CacheReadTokens: 60, CacheSamples: 1})
	totals := map[routeKey]routeTotals{{id: 1}: text, {id: 1, image: true}: image}
	h := passiveHealth(totals, "", 1, 0)
	assert.Equal(t, 3, h.CacheUsers)
	assert.Equal(t, int64(5), h.CacheSamples)
	require.NotNil(t, h.CacheHitRate)
	assert.Equal(t, 60.0, *h.CacheHitRate)
	assert.Equal(t, []RouteCacheUsage{{Read: 60, Input: 100, Requests: 1}}, h.CacheMiddle)
	// Reading the combined view must not modify the separate channel aggregates.
	zero := text.health(RoutePolicy{}, 0)
	require.NotNil(t, zero.CacheHitRate)
	assert.Zero(t, *zero.CacheHitRate)
	assert.Equal(t, 1, zero.CacheUsers)
}

func TestRouteProbesCannotSupplyCacheRateOrTriggerCacheThreshold(t *testing.T) {
	old, pending := DB, pendingRoutes
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB, pendingRoutes = db, map[routeKey][]RouteDelta{}
	t.Cleanup(func() { DB, pendingRoutes = old, pending })
	require.NoError(t, db.AutoMigrate(&RouteDelta{}))
	row := GroupRoute{Name: "probes", SampleRevision: "monitor"}
	p := RoutePolicy{Window: 10, Interval: 1, Minimum: 1, Latency: 3000, RankOrder: []string{"cost", "cache"}, CacheFloor: 80, CacheMinimum: 2,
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
		assert.Zero(t, h.CacheUsers)
		assert.Zero(t, h.CacheSamples)
		assert.Zero(t, h.InputTokens)
		assert.Zero(t, h.CacheReadTokens)
		assert.Empty(t, h.CacheMiddle)
		assert.False(t, h.CacheBad)
	}
	ObserveRouteUser(row.Name, 1, true, 40, true, RouteSample{UserID: 1, Input: 200, Cached: 50})
	require.NoError(t, FlushRoutes())
	state, err = evaluateRoute(row, p, time.Now().Unix())
	require.NoError(t, err)
	for _, h := range []RouteHealth{state.Health[1], state.Overall} {
		require.NotNil(t, h.CacheHitRate)
		assert.Equal(t, 25.0, *h.CacheHitRate)
		assert.EqualValues(t, 1, h.CacheSamples)
		assert.Equal(t, 1, h.CacheUsers)
		assert.EqualValues(t, 200, h.InputTokens)
		assert.EqualValues(t, 50, h.CacheReadTokens)
		assert.False(t, h.measuredCache(p.CacheMinimum), "probes cannot satisfy a two-request minimum")
		assert.False(t, h.CacheBad)
	}
	ObserveRouteUser(row.Name, 1, true, 40, true, RouteSample{UserID: 1, Input: 200, Cached: 150})
	require.NoError(t, FlushRoutes())
	state, err = evaluateRoute(row, p, time.Now().Unix())
	require.NoError(t, err)
	assert.True(t, state.Health[1].CacheBad)
	assert.True(t, state.Health[1].Bad)
	assert.False(t, state.Health[1].Ready)
	assert.False(t, state.Overall.CacheBad, "only individual channels are gated")
	p.CacheFloor = 50
	state, err = evaluateRoute(row, p, time.Now().Unix())
	require.NoError(t, err)
	assert.False(t, state.Health[1].CacheBad, "equality qualifies")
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
