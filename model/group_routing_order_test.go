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

func TestOrderedRouteUsesOnlyTheFirstDifference(t *testing.T) {
	now := time.Now().Unix()
	cheap, expensive := 0.30, 0.31
	low, high := 70.0, 99.0
	slow, fast := int64(7500), int64(500)
	s := RouteState{
		Policy:    RoutePolicy{Auto: true, RankOrder: []string{"cost", "cache", "success", "latency", "priority"}, CacheMinimum: 5, CacheFloor: 65, HoldMinutes: 10},
		refreshed: now,
		Rules:     map[int]RouteRule{1: {Cost: &cheap, Priority: 1}, 2: {Cost: &expensive, Priority: 2}, 3: {Priority: 3}},
		Health: map[int]RouteHealth{
			1: {Ready: true, Rate: 97, TTFT: &slow, CacheSamples: 8, CacheHitRate: &low},
			2: {Ready: true, Rate: 98, TTFT: &fast, CacheSamples: 8, CacheHitRate: &high},
			3: {Ready: true, Rate: 100, TTFT: &fast, CacheSamples: 8, CacheHitRate: &high},
		},
	}
	items := []Ability{{ChannelId: 3, Model: "chat"}, {ChannelId: 2, Model: "chat"}, {ChannelId: 1, Model: "chat"}}
	first := func() []int { return s.decide(items, false).selected }
	assert.Equal(t, []int{1}, first(), "cost wins even with a much lower qualifying hit rate")
	assert.Equal(t, 2, s.pick(items, 1, map[int]bool{1: true}))
	expensive = cheap
	assert.Equal(t, []int{2}, first(), "cache is used only when the costs match")
	h := s.Health[2]
	h.CacheSamples = 4
	s.Health[2] = h
	assert.Equal(t, []int{1}, first(), "under-sampled cache usage is unknown")
	h.CacheSamples, h.CacheHitRate = 8, &low
	s.Health[2] = h
	assert.Equal(t, []int{2}, first(), "success breaks a double tie")
	h.Rate = 97
	s.Health[2] = h
	assert.Equal(t, []int{2}, first(), "latency breaks a triple tie")
	h.TTFT = &slow
	s.Health[2] = h
	assert.Equal(t, []int{2}, first(), "last criterion can also decide")
	s.Policy.RankOrder = []string{"cost"}
	assert.Equal(t, []int{1}, first(), "omitted metrics do not silently break a tie")
	s.Policy.RankOrder = []string{"priority", "cost"}
	assert.Equal(t, []int{3}, first())
	s.Policy.RankOrder = []string{"cost", "cache", "priority"}
	s.Policy.Parallel, s.Policy.ParallelLimit = true, 3
	assert.Equal(t, []int{1, 2}, first())
	expensive = 0.31
	assert.Equal(t, []int{1}, first(), "parallel cannot spill to higher costs")
	s.Policy.Parallel = false
	s.preferred, s.since = map[string][]int{"chat": {3}}, map[string]int64{"chat": now - 20}
	assert.Equal(t, []int{3}, first())
	assert.Equal(t, 1, s.pick(items, 1, map[int]bool{3: true}), "a hold must not replace the retry order with manual priority")
	h = s.Health[3]
	h.Recovered, h.CacheHitRate = true, &low
	s.Policy.CacheFloor = 75
	h.applyCacheThreshold(s.Policy)
	s.Health[3] = h
	h = s.Health[1]
	h.applyCacheThreshold(s.Policy)
	s.Health[1] = h
	h = s.Health[2]
	h.CacheHitRate = &high
	s.Health[2] = h
	assert.Equal(t, []int{2}, first(), "a breached threshold breaks a hold even after probe recovery")
	s.Policy.RankOrder = []string{"cache", "cost"}
	s.Policy.CacheFloor = 0
	s.Health[1] = RouteHealth{Ready: true, CacheSamples: 8, CacheHitRate: &low}
	assert.Equal(t, []int{2}, first(), "an administrator may reorder the keys")
}

func TestManualFallbackIsModelScopedAndDoesNotRequireASwitch(t *testing.T) {
	oldDB, oldCol := DB, commonGroupCol
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB, commonGroupCol = db, "`group`"
	t.Cleanup(func() { DB, commonGroupCol = oldDB, oldCol })
	require.NoError(t, db.AutoMigrate(&Channel{}, &Ability{}, &GroupRoute{}, &RouteSwitch{}))
	now := time.Now().Unix()
	row := GroupRoute{Name: "fallback", Revision: "r"}
	require.NoError(t, db.Create(&row).Error)
	below, above := 60.0, 95.0
	s := &RouteState{
		GroupRoute: row, refreshed: now,
		Policy: RoutePolicy{Auto: true, RankOrder: []string{"cost", "cache"}, CacheMinimum: 1, CacheFloor: 80},
		Rules:  map[int]RouteRule{1: {Priority: 9, Weight: 0}, 2: {Priority: 9, Weight: 10}, 3: {Priority: 2, Weight: 100}},
		Health: map[int]RouteHealth{},
	}
	var items []Ability
	for id := 1; id <= 3; id++ {
		require.NoError(t, db.Create(&Channel{Id: id, Status: common.ChannelStatusEnabled, Name: "demo"}).Error)
		a := Ability{Group: row.Name, ChannelId: id, Enabled: true, Model: "shared", Weight: 10}
		require.NoError(t, db.Create(&a).Error)
		if id != 3 {
			a.Model = "fallback-only"
			require.NoError(t, db.Create(&a).Error)
			items = append(items, a)
		}
		h := RouteHealth{Ready: true, CacheSamples: 5, CacheHitRate: &below}
		if id == 3 {
			h.CacheHitRate = &above
		}
		h.applyCacheThreshold(s.Policy)
		s.Health[id] = h
	}
	assert.True(t, s.decide(items, false).fallback)
	assert.Equal(t, []int{2}, s.decide(items, true).selected)
	assert.Equal(t, 2, s.pick(items, 0, nil), "manual weights decide among equal priorities")
	assert.Equal(t, 9, s.priorities(items)[1])
	fallback, err := s.PublishRouteDecisions(now)
	require.NoError(t, err)
	assert.Equal(t, []string{"fallback-only"}, fallback)
	history, err := RouteHistory(row.Name)
	require.NoError(t, err)
	require.Len(t, history, 1)
	assert.Equal(t, "shared", history[0].Models)
	assert.Equal(t, "cache_low", history[0].Reason)
	assert.Contains(t, history[0].Detail, "< 80.00%")
	assert.Equal(t, "#3 demo", history[0].Selected)
	require.NoError(t, db.First(&s.GroupRoute).Error)
	require.NoError(t, common.UnmarshalJsonStr(s.Decisions, &s.preferred))
	fallback, err = s.PublishRouteDecisions(now + 10)
	require.NoError(t, err)
	assert.Equal(t, []string{"fallback-only"}, fallback, "the alert is independent of a change of channel")
	s.Health[1] = RouteHealth{}
	assert.False(t, s.decide(items, false).fallback, "an unmeasured channel is not known bad")
	s.Policy.Auto = false
	assert.False(t, s.decide(items, false).fallback)
}

func TestCostBandIsAnchoredToCheapestHealthyAndBypassesHoldOnFailure(t *testing.T) {
	now := time.Now().Unix()
	s := RouteState{Policy: RoutePolicy{Auto: true, CostBandPercent: 50, RankOrder: []string{"cost", "latency", "cache", "success"}, HoldMinutes: 5}, refreshed: now, Rules: map[int]RouteRule{}, Health: map[int]RouteHealth{}}
	var items []Ability
	for i, c := range []float64{0.1, 0.15, 0.2, 0.3, 0.4, 0.01} {
		id := i + 1
		ms := int64(7000 - 1000*i)
		s.Rules[id] = RouteRule{Cost: &c}
		s.Health[id] = RouteHealth{Ready: id != 6, Bad: id == 6, TTFT: &ms}
		items = append(items, Ability{Model: "m", ChannelId: id})
	}
	first := func() []int { return s.decide(items, false).selected }
	require.Equal(t, []int{2}, first())
	s.Policy.Parallel = true
	s.Policy.ParallelLimit = 5
	require.Equal(t, []int{1, 2}, first())
	s.Policy.Parallel = false
	s.Policy.CostBandPercent = 0
	require.Equal(t, []int{1}, first())
	s.Policy.CostBandPercent = 50
	s.preferred = map[string][]int{"m": {1}}
	s.since = map[string]int64{"m": now - 299}
	require.Equal(t, []int{1}, first())
	s.since["m"] = now - 300
	require.Equal(t, []int{2}, first())
	s.since["m"] = now - 1
	s.Health[1] = RouteHealth{Bad: true}
	require.Equal(t, []int{3}, first())
	require.Nil(t, s.costBands)
}

func TestRouteMixedModelBatchesAndFailureIsolation(t *testing.T) {
	now := time.Now().Unix()
	p := RoutePolicy{Auto: true, Minimum: 3, Latency: 10000, Interval: 1, Window: 5, Success: 95, SlowWindow: 3, SlowMS: 15000, SlowMinimum: 3, SlowPercent: 20, RankOrder: []string{"latency"}}
	s := RouteState{GroupRoute: GroupRoute{Name: "group"}, refreshed: now, Policy: p, Rules: map[int]RouteRule{1: {}, 2: {}}, Health: map[int]RouteHealth{}}
	totals := map[routeKey]routeTotals{}
	for id := 1; id <= 2; id++ {
		a := routeTotals{}
		for i := 0; i < 10; i++ {
			ms := int64(id * 3000)
			other := int64(1000)
			if id == 1 && i < 3 {
				ms = 16000
			}
			if id == 2 && i == 0 {
				other = 0
			}
			a.collectModels(RouteDelta{Stamp: now, LastStream: now, Requests: 2, samples: []RouteSample{{Model: "a", OK: true, TTFT: &ms}, {Model: "b", OK: other > 0, TTFT: &other}}}, routeScope{}, p, now-180)
		}
		totals[routeKey{revision: "group", id: id}] = a
	}
	s.buildModelHealth(totals, now)
	require.True(t, s.ModelHealth(1, "a").SlowBad)
	require.EqualValues(t, 3000, *s.ModelHealth(1, "a").TTFT)
	require.True(t, s.ModelHealth(2, "b").RateBad)
	for name, want := range map[string]int{"a": 2, "b": 1} {
		items := []Ability{{Model: name, ChannelId: 1}, {Model: name, ChannelId: 2}}
		require.Equal(t, []int{want}, s.decide(items, false).selected)
	}
	require.False(t, s.ModelHealth(1, "unseen").Ready)
}

func TestModelDecisionsUseUntimedAttemptsWithProbeFallback(t *testing.T) {
	old, pending := DB, pendingRoutes
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB, pendingRoutes = db, map[routeKey][]RouteDelta{}
	t.Cleanup(func() { DB, pendingRoutes = old, pending })
	require.NoError(t, db.AutoMigrate(&RouteDelta{}))
	row := GroupRoute{Name: "live", SampleRevision: "rev"}
	p := RoutePolicy{Auto: true, Minimum: 3, Interval: 1, Window: 5, Latency: 10000, Success: 95, CostBandPercent: 50, RankOrder: []string{"cost", "latency"}, Rules: []RouteRule{{ID: 1, Model: "test"}}}
	for i := 0; i < 3; i++ {
		ObserveRouteUser(row.Name, 1, false, 0, false, RouteSample{Model: "busy"})
		ObserveRouteUser(row.Name, 1, true, 3500, true, RouteSample{Model: "fast"})
		observeRouteDelta("rev", 1, true, true, 500, true, false, RouteSample{Model: "test"})
	}
	require.NoError(t, FlushRoutes())
	s, err := evaluateRoute(row, p, time.Now().Unix())
	require.NoError(t, err)
	require.True(t, s.ModelHealth(1, "busy").RateBad)
	require.Zero(t, s.ModelHealth(1, "busy").TTFTSamples)
	require.True(t, s.ModelHealth(1, "fast").Ready)
	require.EqualValues(t, 3500, *s.ModelHealth(1, "fast").TTFT)
	require.True(t, s.ModelHealth(1, "unused").Ready)
	require.Zero(t, s.ModelHealth(1, "unused").ChannelUsers)
}
