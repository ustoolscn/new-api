package model

import (
	"testing"
	"time"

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
		ObserveRouteUser(row.Name, id, ok, 100, true, RouteSample{Input: input, Cached: cached})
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
	ObserveRouteUser("other", 1, true, 100, true, RouteSample{Input: 1000, Cached: 900})
	observeRouteDelta(row.SampleRevision, 1, true, true, 100, true, false, RouteSample{Input: 10000, Cached: 10000})
	require.NoError(t, FlushRoutes())
	now := time.Now().Unix()
	require.NoError(t, db.Create(&RouteDelta{Revision: viewRevision(row.Name), Stamp: now - 300, ChannelID: 1, Requests: 1, Passed: 1, CacheSamples: 1, InputTokens: 5000, CacheReadTokens: 5000}).Error)
	s, err := evaluateRoute(row, p, now)
	require.NoError(t, err)
	h := s.Health[1]
	require.NotNil(t, h.CacheHitRate)
	assert.Equal(t, 10.0, *h.CacheHitRate)
	assert.Equal(t, int64(2), h.CacheSamples)
	assert.Equal(t, int64(100), h.CacheReadTokens)
	assert.Equal(t, int64(1000), h.InputTokens)
	assert.Equal(t, []int{2}, s.decide(items, false).selected, "the single 100%% sample must not outrank 40%%")
	s.Policy.CacheMinimum = 3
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
	assert.Equal(t, 85.0, *wider.Health[1].CacheHitRate)
	assert.Nil(t, (routeTotals{}).health(p, now).CacheHitRate)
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
		require.NoError(t, s.applyBalances(now))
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
