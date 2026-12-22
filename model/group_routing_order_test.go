package model

import (
	"fmt"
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
		Policy:    RoutePolicy{Auto: true, RankOrder: []string{"cost", "cache", "success", "latency", "priority"}, HoldMinutes: 10},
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
	assert.Equal(t, []int{2}, first(), "success breaks the cost tie")
	h := s.Health[2]
	h.CacheSamples = 4
	s.Health[2] = h
	assert.Equal(t, []int{2}, first(), "sample count has no effect")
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
	s.Policy.RankOrder = []string{"cache", "cost"}
	require.Equal(t, []int{3}, first(), "cache cannot break a healthy hold")
	s.since["chat"] = now - 600
	require.Equal(t, []int{1}, first(), "legacy cache order is ignored")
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
	s := &RouteState{
		GroupRoute: row, refreshed: now,
		Policy: RoutePolicy{Auto: true, RankOrder: []string{"cost", "cache"}},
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
		s.Health[id] = RouteHealth{Ready: id == 3, Bad: id != 3, RateBad: id != 3}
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
	assert.Equal(t, "rate", history[0].Reason)
	assert.Equal(t, "#3 demo", history[0].Selected)
	require.NoError(t, db.First(&s.GroupRoute).Error)
	require.NoError(t, common.UnmarshalJsonStr(s.Decisions, &s.preferred))
	fallback, err = s.PublishRouteDecisions(now + 10)
	require.NoError(t, err)
	assert.Equal(t, []string{"fallback-only"}, fallback, "fallback remains visible even without a change of channel")
	s.Health[1] = RouteHealth{}
	assert.False(t, s.decide(items, false).fallback, "an unmeasured channel is not known bad")
	s.Policy.Auto = false
	assert.False(t, s.decide(items, false).fallback)
}

func TestRouteFailoverOnlyOnCommittedServingChange(t *testing.T) {
	old, col, pending := DB, commonGroupCol, pendingRoutes
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB, commonGroupCol, pendingRoutes = db, "`group`", map[routeKey][]RouteDelta{}
	t.Cleanup(func() { DB, commonGroupCol, pendingRoutes = old, col, pending })
	require.NoError(t, db.AutoMigrate(&Channel{}, &Ability{}, &GroupRoute{}, &RouteSwitch{}, &RouteDelta{}))
	for id := 1; id <= 2; id++ {
		require.NoError(t, db.Create(&Channel{Id: id, Name: "demo", Status: common.ChannelStatusEnabled}).Error)
	}
	for _, image := range []bool{false, true} {
		group := "text"
		if image {
			group = "image"
		}
		t.Run(group, func(t *testing.T) {
			preferred := map[string][]int{}
			stamps := map[string]int64{}
			start := time.Now().Unix() - 15
			for _, name := range []string{"live", "idle", "other-group", "new", "stale"} {
				for id := 1; id <= 2; id++ {
					require.NoError(t, db.Create(&Ability{Group: group, ChannelId: id, Model: name, Enabled: true}).Error)
				}
				if name != "new" {
					preferred[name], stamps[name] = []int{1}, start
				}
			}
			choices, e := common.Marshal(preferred)
			require.NoError(t, e)
			since, e := common.Marshal(stamps)
			require.NoError(t, e)
			row := GroupRoute{Name: group, Revision: group, SampleRevision: group, Decisions: string(choices), DecisionSince: string(since), DecisionVersion: 3}
			require.NoError(t, db.Create(&row).Error)
			p := RoutePolicy{Enabled: true, Auto: true, Email: true, Minimum: 3, ShortMinimum: 3, Interval: 1, Window: 5, Latency: 10000, Success: 95, RankOrder: []string{"priority"},
				Rules: []RouteRule{{ID: 1, Model: "probe", Image: image, Priority: 9}, {ID: 2, Model: "probe", Image: image, Priority: 1}}}
			for i := 0; i < 3; i++ {
				observeRouteDelta(group, 1, true, false, 0, false, image, RouteSample{Model: "probe"})
				observeRouteDelta(group, 2, true, true, 500, true, image, RouteSample{Model: "probe"})
			}
			for _, name := range []string{"live", "new"} {
				observeRouteDelta(viewRevision(group), 1, false, false, 0, false, image, RouteSample{Model: name})
			}
			observeRouteDelta(viewRevision("another"), 1, false, false, 0, false, image, RouteSample{Model: "other-group"})
			expired := RouteDelta{Revision: viewRevision(group), ChannelID: 1, Stamp: start - 1, Image: image, Requests: 1,
				samples: []RouteSample{{At: start - 1, Model: "stale", Image: image}}}
			expired.encodeSamples()
			require.NoError(t, db.Create(&expired).Error)
			require.NoError(t, FlushRoutes())
			now := time.Now().Unix()
			s, e := evaluateRoute(row, p, now)
			require.NoError(t, e)
			peer := *s
			require.True(t, s.ModelHealth(1, "live").RateBad)
			require.True(t, s.ModelHealth(2, "live").Ready)
			publication, e := s.PublishRouteChanges(now)
			require.NoError(t, e)
			require.NotEmpty(t, publication.Switches)
			require.Equal(t, []RouteAlert{{ChannelID: 1, Channel: "demo", Model: "live", Reason: "rate", Selected: "#2 demo"}}, publication.Alerts)
			duplicate, e := peer.PublishRouteChanges(now)
			require.NoError(t, e)
			assert.Empty(t, duplicate.Alerts, "concurrent publisher lost the decision version")
			assert.Empty(t, duplicate.Switches)
			history, e := RouteHistory(group)
			require.NoError(t, e)
			require.Len(t, history, len(publication.Switches))
			require.NoError(t, db.Where("name = ?", group).Take(&row).Error)
			s, e = evaluateRoute(row, p, now+10)
			require.NoError(t, e)
			unchanged, e := s.PublishRouteChanges(now + 10)
			require.NoError(t, e)
			assert.Empty(t, unchanged.Alerts, "standby is still failing")
			assert.Empty(t, unchanged.Switches)
		})
	}
}

func TestRouteFailoverGates(t *testing.T) {
	old, col := DB, commonGroupCol
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB, commonGroupCol = db, "`group`"
	t.Cleanup(func() { DB, commonGroupCol = old, col })
	require.NoError(t, db.AutoMigrate(&Channel{}, &Ability{}, &GroupRoute{}, &RouteSwitch{}))
	for id := 1; id <= 2; id++ {
		require.NoError(t, db.Create(&Channel{Id: id, Name: "demo", Status: common.ChannelStatusEnabled}).Error)
	}
	good := RouteHealth{Ready: true}
	bad := RouteHealth{Bad: true, RateBad: true}
	for _, tc := range []struct {
		name           string
		from, to       RouteHealth
		reason, notify string
	}{
		{"rate", bad, good, "rate", "rate"},
		{"slow", RouteHealth{Bad: true, SlowBad: true}, good, "slow", "slow"},
		{"latency", RouteHealth{Bad: true, LatencyBad: true}, good, "latency", "latency"},
		{"iq", RouteHealth{Bad: true, RouteIQHealth: RouteIQHealth{IQBad: true}}, good, "iq", "iq"},
		{"latest", RouteHealth{Bad: true, RouteIQHealth: RouteIQHealth{IQBad: true, IQLatestBad: true}}, good, "iq_latest", "iq_latest"},
		{"balance", RouteHealth{Bad: true, BalanceLow: true}, good, "balance", "balance"},
		{"recovery", RouteHealth{Bad: true, RecoveryPending: true}, good, "recovering", ""},
		{"fallback", bad, bad, "manual_fallback", "rate"},
		{"no-ready", bad, RouteHealth{}, "rate", ""},
		{"not-restored", RouteHealth{}, RouteHealth{}, "", ""},
		{"restore", good, good, "restore", ""},
		{"disabled-mail", bad, good, "rate", ""},
		{"manual", bad, good, "", ""},
		{"manual-outage", bad, bad, "", "rate"},
		{"unbound", bad, good, "rate", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			now := time.Now().Unix()
			row := GroupRoute{Name: tc.name, Revision: "r", DecisionVersion: 1, Decisions: `{"m":[1]}`, DecisionSince: fmt.Sprintf(`{"m":%d}`, now-10)}
			require.NoError(t, db.Create(&row).Error)
			for id := 1; id <= 2; id++ {
				if id == 1 && tc.name == "unbound" {
					continue
				}
				require.NoError(t, db.Create(&Ability{Group: tc.name, ChannelId: id, Model: "m", Enabled: true}).Error)
			}
			from := tc.from
			from.LastUserAt = now - 1
			s := &RouteState{GroupRoute: row, refreshed: now, preferred: map[string][]int{"m": {1}}, since: map[string]int64{"m": now - 10},
				Policy: RoutePolicy{Enabled: true, Auto: tc.name != "manual" && tc.name != "manual-outage", Email: tc.name != "disabled-mail", RankOrder: []string{"priority"}},
				Rules:  map[int]RouteRule{1: {Priority: 1}, 2: {Priority: 9}}, Health: map[int]RouteHealth{1: from, 2: tc.to},
				modelUse: map[int]map[string]int64{1: {"m": from.LastUserAt}, 2: {"m": tc.to.LastUserAt}},
			}
			publication, e := s.PublishRouteChanges(now)
			require.NoError(t, e)
			if tc.reason == "" {
				require.Empty(t, publication.Switches)
				var after GroupRoute
				require.NoError(t, db.Where("name = ?", tc.name).Take(&after).Error)
				require.Equal(t, row.Decisions, after.Decisions)
				require.Equal(t, row.DecisionSince, after.DecisionSince)
			} else {
				require.Len(t, publication.Switches, 1)
				assert.Equal(t, tc.reason, publication.Switches[0].Reason)
			}
			if tc.notify == "" {
				assert.Empty(t, publication.Alerts)
			} else {
				require.Len(t, publication.Alerts, 1)
				assert.Equal(t, tc.notify, publication.Alerts[0].Reason)
				assert.Equal(t, tc.name == "fallback" || tc.name == "manual-outage", publication.Alerts[0].Selected == "")
			}
		})
	}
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

func TestRouteMixedModelBatchesShareOneDecision(t *testing.T) {
	now := time.Now().Unix()
	p := RoutePolicy{Auto: true, Minimum: 3, Latency: 10000, Interval: 1, Window: 5, Success: 95, SlowWindow: 3, SlowMS: 15000, SlowMinimum: 3, SlowPercent: 20, RankOrder: []string{"latency"}}
	s := RouteState{GroupRoute: GroupRoute{Name: "group"}, refreshed: now, Policy: p, Rules: map[int]RouteRule{1: {}, 2: {}}, Health: map[int]RouteHealth{}}
	for id := 1; id <= 2; id++ {
		a := routeTotals{}
		for i := 0; i < 10; i++ {
			ms, other := int64(id*3000), int64(1000)
			if id == 1 && i < 3 {
				ms = 16000
			}
			d := RouteDelta{Stamp: now, LastStream: now, Requests: 2, Passed: 2, Timed: 2, samples: []RouteSample{{Model: "a", OK: true, TTFT: &ms}, {Model: "b", OK: true, TTFT: &other}}}
			if id == 2 && i == 0 {
				d.samples[1].OK = false
				d.Passed--
			}
			a.merge(d)
			a.addSlowSamples(d, p.SlowMS)
		}
		s.Health[id] = a.health(p, now)
	}
	for _, name := range []string{"a", "b", "unseen"} {
		h := s.ModelHealth(1, name)
		require.False(t, h.SlowBad, "three slow calls out of twenty do not meet the channel's 20%% limit")
		require.EqualValues(t, 3, h.SlowCount)
		require.EqualValues(t, 20, h.SlowTimed)
		require.EqualValues(t, 2000, *h.TTFT)
		require.True(t, h.Ready)
		require.False(t, s.ModelHealth(2, name).RateBad)
		require.Equal(t, 95.0, s.ModelHealth(2, name).Rate)
		items := []Ability{{Model: name, ChannelId: 1}, {Model: name, ChannelId: 2}}
		require.Equal(t, []int{1}, s.decide(items, false).selected)
	}
}

func TestModelDecisionsMergeTimedProbesAndAttempts(t *testing.T) {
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
	require.False(t, s.ModelHealth(1, "busy").RateBad, "six requests and three probes are below the minimum of ten")
	require.Equal(t, 66.67, s.ModelHealth(1, "busy").Rate)
	require.Equal(t, 66.67, s.ModelHealth(1, "fast").Rate)
	require.Equal(t, 6, s.ModelHealth(1, "busy").TTFTSamples)
	require.True(t, s.ModelHealth(1, "fast").Ready)
	require.Equal(t, 6, s.ModelHealth(1, "fast").TTFTSamples)
	require.EqualValues(t, 2000, *s.ModelHealth(1, "fast").TTFT)
	require.True(t, s.ModelHealth(1, "unused").Ready)
	require.EqualValues(t, 9, s.ModelHealth(1, "unused").RateTotal)
	require.Zero(t, s.lastModelUse(1, "unused"))
}
