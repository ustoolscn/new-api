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
		h := RouteHealth{Ready: true, CacheSamples: 5, CacheUsers: 1, CacheHitRate: &below}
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
