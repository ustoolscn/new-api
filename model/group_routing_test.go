package model

import (
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/availability"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestGroupRoutingFailoverAndRecovery(t *testing.T) {
	oldDB, oldCol, oldTable := DB, commonGroupCol, routes.Load()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&Channel{}, &Ability{}, &RouteChannelSettings{}, &GroupRoute{}, &RouteDelta{}))
	DB, commonGroupCol = db, "`group`"
	t.Cleanup(func() { DB, commonGroupCol = oldDB, oldCol; routes.Store(oldTable) })
	const group = "fast"
	const name = "chat"
	channels := []*Channel{{Id: 1, Name: "A"}, {Id: 2, Name: "B"}, {Id: 3, Name: "C"}, {Id: 4, Name: "D"}}
	setupChannelCacheForRetryTest(t, group, name, channels)
	for _, ch := range channels {
		require.NoError(t, db.Create(ch).Error)
		require.NoError(t, db.Create(&Ability{ChannelId: ch.Id, Group: group, Model: name, Enabled: true}).Error)
	}
	p, err := LoadGroupPolicy(group)
	require.NoError(t, err)
	p.Enabled, p.Auto, p.Minimum = true, true, 2
	p.ShortMinimum = 2
	p.Rules = []RouteRule{{ID: 1, Priority: 10, Weight: 100, Model: name}, {ID: 2, Priority: 10, Model: name}, {ID: 3, Priority: 1, Weight: 10, Model: name}, {ID: 4, Priority: 1, Weight: 10, Model: name}}
	require.Error(t, SaveGroupPolicy("other", p))
	require.NoError(t, SaveGroupPolicy(group, p))
	stored, err := LoadGroupPolicy(group)
	require.NoError(t, err)
	require.Equal(t, p, stored)
	_, err = RefreshRoutes()
	require.NoError(t, err)
	s := CurrentRoute(group)
	require.NotNil(t, s)
	require.Nil(t, CurrentRoute("other"))
	check := func(expected, retry int, excluded map[int]bool) {
		t.Helper()
		for _, cache := range []bool{true, false} {
			common.MemoryCacheEnabled = cache
			ch, err := GetRandomSatisfiedChannelExcluding(group, name, retry, "", excluded)
			require.NoError(t, err)
			require.NotNil(t, ch)
			assert.Equal(t, expected, ch.Id, "memory cache %t", cache)
		}
	}
	check(1, 0, nil)
	s.Observe(1, false, true, 8000, true)
	s.Observe(1, false, true, 8000, true)
	s.Observe(1, true, true, 2000, true)
	s.Observe(2, false, false, 0, false)
	s.Observe(2, false, false, 0, false)
	s.Observe(2, true, true, 100, true)
	s.Observe(3, true, true, 200, true)
	s.Observe(4, false, true, 100, true)
	s.Observe(4, false, true, 100, true)
	_, err = RefreshRoutes()
	require.NoError(t, err)
	s = CurrentRoute(group)
	require.NotNil(t, s.Health[1].TTFT)
	assert.Equal(t, int64(8000), *s.Health[1].TTFT)
	assert.Equal(t, 33.33, s.Health[2].Rate)
	assert.EqualValues(t, 3, s.Health[2].RateTotal)
	assert.True(t, s.Health[1].Bad)
	assert.True(t, s.Health[2].Bad)
	assert.True(t, s.Health[4].Ready)
	check(4, 0, nil)
	s.Observe(3, true, true, 200, true)
	_, err = RefreshRoutes()
	require.NoError(t, err)
	check(4, 0, nil)
	s.Observe(4, true, true, 100, true)
	_, err = RefreshRoutes()
	require.NoError(t, err)
	check(4, 0, nil)
	check(3, 1, map[int]bool{4: true})
	require.NoError(t, db.Model(&RouteDelta{}).Where("channel_id IN ?", []int{3, 4}).Updates(map[string]any{"last_probe": time.Now().Unix() - 200, "last_stream": time.Now().Unix() - 200}).Error)
	_, err = RefreshRoutes()
	require.NoError(t, err)
	check(1, 0, nil)
	require.NoError(t, db.Model(&RouteDelta{}).Where("channel_id IN ?", []int{1, 2}).Update("stamp", time.Now().Unix()-600).Error)
	s.Observe(3, true, true, 200, true)
	_, err = RefreshRoutes()
	require.NoError(t, err)
	assert.False(t, CurrentRoute(group).Health[1].Bad)
	check(1, 0, nil)
	p.Enabled = false
	require.NoError(t, SaveGroupPolicy(group, p))
	_, err = RefreshRoutes()
	require.NoError(t, err)
	assert.Nil(t, CurrentRoute(group))
}

func TestRoutingOverviewAndProbeActivity(t *testing.T) {
	oldDB, oldCol, oldTable := DB, commonGroupCol, routes.Load()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&Channel{}, &Ability{}, &RouteChannelSettings{}, &GroupRoute{}, &RouteDelta{}, &RouteActivity{}))
	DB, commonGroupCol = db, "`group`"
	routes.Store(nil)
	t.Cleanup(func() { DB, commonGroupCol = oldDB, oldCol; routes.Store(oldTable) })
	for _, id := range []int{1, 2} {
		require.NoError(t, db.Create(&Channel{Id: id, Name: "demo", Status: common.ChannelStatusEnabled}).Error)
		for _, group := range []string{"a", "b"} {
			for _, name := range []string{"chat", "code"} {
				require.NoError(t, db.Create(&Ability{ChannelId: id, Group: group, Model: name, Enabled: true}).Error)
			}
		}
	}
	ObserveRouteUser("a", 1, true, 100, true)
	ObserveRouteUser("b", 1, false, 0, false)
	require.NoError(t, db.Create(&RouteDelta{Revision: viewRevision("a"), ChannelID: 2, Stamp: time.Now().Unix() - 735, Requests: 11, Passed: 9}).Error)
	require.NoError(t, FlushRoutes())
	rows, err := RouteOverview()
	require.NoError(t, err)
	require.Len(t, rows, 4)
	assert.Positive(t, rows[0].TrafficAt)
	assert.Zero(t, rows[1].TrafficAt)
	assert.Equal(t, []string{"chat", "code"}, rows[0].PreferredModels)
	assert.Equal(t, []string{"chat", "code"}, rows[1].PreferredModels)
	assert.Equal(t, float64(50), rows[0].Health.Rate)
	assert.NotNil(t, rows[0].Health.TTFT)
	assert.Zero(t, rows[1].Health.Users)
	require.Len(t, rows[1].Health.History, 30)
	assert.Equal(t, int64(11), rows[1].Health.History[12].Total)
	assert.Equal(t, 30, rows[1].Health.HistoryMinutes)
	assert.Equal(t, int64(1), rows[2].Health.Users)
	assert.Equal(t, 50.0, rows[2].Health.Rate)
	assert.Nil(t, CurrentRoute("a"))
	p, err := LoadGroupPolicy("a")
	require.NoError(t, err)
	cost := 0.3
	p.Enabled = true
	p.Rules = []RouteRule{{ID: 1, Model: "chat", Cost: &cost}, {ID: 2, Model: "chat"}}
	require.NoError(t, SaveGroupPolicy("a", p))
	_, err = RefreshRoutes()
	require.NoError(t, err)
	s := CurrentRoute("a")
	now := time.Now().Unix()
	require.NoError(t, saveRouteActivity("b", 2, now))
	require.NoError(t, saveRouteActivity("a", 1, now-59))
	require.NoError(t, saveRouteActivity("a", 1, now-100))
	busy, err := s.HasRouteActivity(1, now)
	require.NoError(t, err)
	assert.True(t, busy)
	busy, err = s.HasRouteActivity(2, now)
	require.NoError(t, err)
	assert.True(t, busy)
	busy, err = s.HasRouteActivity(1, now+1)
	require.NoError(t, err)
	assert.False(t, busy)
	ObserveRouteUser("a", 1, true, 100, true)
	s.Observe(2, true, true, 200, true)
	_, err = RefreshRoutes()
	require.NoError(t, err)
	rows, err = RouteOverview()
	require.NoError(t, err)
	assert.True(t, rows[0].Managed)
	assert.Equal(t, &cost, rows[0].Cost)
	assert.Equal(t, &cost, rows[2].Cost)
	assert.EqualValues(t, 3, rows[0].Health.ChannelUsers)
	assert.EqualValues(t, 3, rows[2].Health.ChannelUsers)
	assert.Equal(t, int64(2), rows[0].Health.Users)
	assert.Equal(t, int64(1), rows[1].Health.Probes)
	assert.Equal(t, int64(9), rows[1].Health.History[12].Passed)
	assert.Zero(t, rows[1].Health.Users)
	assert.False(t, rows[2].Managed)
	assert.Zero(t, rows[1].TrafficAt, "probe alone is not traffic")
	stamp := time.Now().Unix()
	require.NoError(t, saveRouteActivity("a", 2, stamp))
	require.NoError(t, db.Model(&Ability{}).Where(commonGroupCol+" = ? AND channel_id = ? AND model = ?", "a", 2, "code").Update("enabled", false).Error)
	rows, err = RouteOverview()
	require.NoError(t, err)
	assert.Equal(t, stamp, rows[1].TrafficAt)
	assert.Equal(t, now, rows[3].TrafficAt)
	assert.NotContains(t, rows[1].PreferredModels, "code")
}
func TestRoutingCostRanking(t *testing.T) {
	expensive, cheap := 1.2, 0.3
	fast, slow := int64(100), int64(950)
	s := RouteState{GroupRatio: 1.5, Policy: RoutePolicy{Auto: true, Latency: 1000}, refreshed: time.Now().Unix(),
		Rules:  map[int]RouteRule{1: {Priority: 10, Cost: &expensive}, 2: {Priority: 5, Cost: &cheap}},
		Health: map[int]RouteHealth{1: {Ready: true, Rate: 100, TTFT: &fast}, 2: {Ready: true, Rate: 98, TTFT: &slow}}}
	levels := func() map[int]int { return s.priorities([]Ability{{ChannelId: 1}, {ChannelId: 2}}) }
	assert.Greater(t, levels()[2], levels()[1])
	for _, mode := range []string{"success", "latency"} {
		s.Policy.Ranking = mode
		assert.Greater(t, levels()[1], levels()[2])
	}
	s.Policy.Ranking = "cost"
	cheap = 1.19
	assert.Greater(t, levels()[2], levels()[1])
	s.Policy.Ranking = "priority"
	assert.Greater(t, levels()[1], levels()[2])
	s.Policy.Ranking = ""
	cheap = 0.3
	s.Policy.Auto = false
	assert.Equal(t, 10, levels()[1])
	s.Policy.Auto = true
	s.Health[2] = RouteHealth{Bad: true, Rate: 50, TTFT: &slow}
	assert.Greater(t, levels()[1], levels()[2])
	s.Health[2] = RouteHealth{Ready: true, Rate: 98, TTFT: &slow}
	s.Rules[2] = RouteRule{Priority: 5}
	assert.Greater(t, levels()[1], levels()[2], "unknown cost ranks behind a known cost")
}

func TestRollingRoutingIQAndHistory(t *testing.T) {
	oldDB, oldCol, oldTable := DB, commonGroupCol, routes.Load()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&Channel{}, &Ability{}, &RouteChannelSettings{}, &GroupRoute{}, &RouteDelta{}, &RouteSwitch{}))
	DB, commonGroupCol = db, "`group`"
	routes.Store(nil)
	t.Cleanup(func() { DB, commonGroupCol = oldDB, oldCol; routes.Store(oldTable) })
	const group = "rolling"
	p, err := LoadGroupPolicy(group)
	require.NoError(t, err)
	p.Enabled, p.Auto, p.Minimum = true, true, 1
	add := func(id int, priority int) {
		require.NoError(t, db.Create(&Channel{Id: id, Name: "demo", Status: common.ChannelStatusEnabled}).Error)
		require.NoError(t, db.Create(&Ability{ChannelId: id, Group: group, Model: "chat", Enabled: true}).Error)
		p.Rules = append(p.Rules, RouteRule{ID: id, Model: "chat", Priority: priority, Weight: 10})
	}
	add(1, 10)
	require.NoError(t, SaveGroupPolicy(group, p))
	at := time.Date(2020, 12, 17, 1, 26, 0, 0, time.UTC).Unix()
	refresh := func(now int64) *RouteState {
		_, e := refreshRoutesAt(now)
		require.NoError(t, e)
		return CurrentRoute(group)
	}
	s := refresh(at)
	for _, age := range []int64{0, 30, 250, 420, 1780, 1900} {
		require.NoError(t, db.Create(&RouteDelta{Revision: viewRevision(group), ChannelID: 1, Stamp: at - age, Requests: 1, Passed: 1}).Error)
	}
	require.NoError(t, db.Create(&RouteDelta{Revision: s.SampleRevision, ChannelID: 1, Stamp: at - 600, Probes: 1, Passed: 1}).Error)
	assert.Equal(t, int64(3), refresh(at).Health[1].Users)
	assert.Equal(t, int64(2), refresh(at + 60).Health[1].Users)
	p.Window = 30
	add(2, 5)
	add(3, 4)
	require.NoError(t, SaveGroupPolicy(group, p))
	s = refresh(at + 60)
	assert.Equal(t, int64(4), s.Health[1].Users)
	assert.Equal(t, int64(1), s.Health[1].Probes)
	assert.Zero(t, s.Health[2].Users)
	p.IQMinimum, p.IQSuccess = 1, 50
	p.IQ, p.IQInterval, p.Question, p.Keywords = true, 5, "test", "9#"
	require.NoError(t, SaveGroupPolicy(group, p))
	now := time.Now().Unix()
	s = refresh(now)
	require.NoError(t, s.ObserveIQ(1, true, 100, true, "fail"))
	require.NoError(t, s.ObserveIQ(2, true, 200, true, "pass"))
	require.NoError(t, s.ObserveIQ(3, true, 300, true, "pass"))
	now = time.Now().Unix()
	s = refresh(now)
	assert.Equal(t, s.Health[1].Probes, s.Health[1].RateTotal)
	assert.Equal(t, 100.0, s.Health[1].Rate, "an incorrect answer still completed its upstream call")
	assert.Equal(t, s.Health[1].Probes, s.Health[1].ProbePassed)
	assert.True(t, s.Health[1].Bad)
	assert.True(t, s.Health[2].Ready)
	recent, err := s.HasRecentIQ(1, now)
	require.NoError(t, err)
	assert.True(t, recent)
	recent, err = s.HasRecentIQ(1, now+61)
	require.NoError(t, err)
	assert.False(t, recent)
	require.NoError(t, s.RecordSwitches(now))
	require.NoError(t, s.RecordSwitches(now))
	history, err := RouteHistory(group)
	require.NoError(t, err)
	require.Len(t, history, 1)
	assert.Equal(t, "iq_latest", history[0].Reason)
	assert.Equal(t, "#2 demo", history[0].Selected)
	// A change in ranking cannot displace a healthy winner during the hold.
	s = refresh(now)
	require.Equal(t, now, s.since["chat"])
	require.Equal(t, []int{2}, s.preferred["chat"])
	expireHold := func() {
		raw, err := common.Marshal(map[string]int64{"chat": now - 600})
		require.NoError(t, err)
		require.NoError(t, db.Model(&GroupRoute{}).Where("name = ?", group).Update("decision_since", string(raw)).Error)
	}
	expireHold()
	p.Parallel, p.ParallelLimit = true, 2
	require.NoError(t, SaveGroupPolicy(group, p))
	s = refresh(now)
	require.NoError(t, s.RecordSwitches(now))
	history, err = RouteHistory(group)
	require.NoError(t, err)
	require.Len(t, history, 2)
	assert.Equal(t, "#2 demo · #3 demo", history[0].Selected)
	s.Observe(1, true, true, 100, true)
	s = refresh(time.Now().Unix())
	assert.Equal(t, "fail", s.Health[1].IQVerdict)
	require.NoError(t, s.ObserveIQ(1, true, 100, true, "pass"))
	now = time.Now().Unix()
	s = refresh(now)
	require.NoError(t, s.RecordSwitches(now))
	history, err = RouteHistory(group)
	require.NoError(t, err)
	require.Len(t, history, 2, "do not restore the old top channel during a healthy hold")
	expireHold()
	s = refresh(now)
	require.True(t, s.Health[1].RecoveryPending, "one IQ pass cannot undo a recorded failure")
	for i := 1; i <= 3; i++ {
		now += 60
		require.NoError(t, db.Create(&RouteDelta{Revision: s.SampleRevision, ChannelID: 1, Stamp: now, LastProbe: now, Probes: 1, Passed: 1, ProbeOK: true, Bin: availability.BinIndex(100) + 1, Timed: 1}).Error)
		s = refresh(now)
	}
	require.True(t, s.Health[1].Ready)
	// An unconfirmed incumbent is not evicted merely because its samples
	// aged out. Restore ranking when both of the serving channels are fresh.
	for _, id := range []int{2, 3} {
		require.NoError(t, db.Create(&RouteDelta{Revision: s.SampleRevision, ChannelID: id, Stamp: now, LastProbe: now, Probes: 1, Passed: 1, ProbeOK: true, Bin: availability.BinIndex(200) + 1, Timed: 1}).Error)
	}
	s = refresh(now)
	require.NoError(t, s.RecordSwitches(now))
	history, err = RouteHistory(group)
	require.NoError(t, err)
	require.Len(t, history, 3)
	assert.Equal(t, "restore", history[0].Reason)
	assert.Equal(t, "#1 demo", history[0].Selected)
}

func TestIQRollingThresholdsAndHistory(t *testing.T) {
	old := DB
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB = db
	t.Cleanup(func() { DB = old })
	require.NoError(t, db.AutoMigrate(&RouteDelta{}))
	s := RouteState{GroupRoute: GroupRoute{SampleRevision: "group-iq"}, Policy: RoutePolicy{Window: 5, IQ: true, IQInterval: 5, Question: "q", Keywords: "yes"}, Rules: map[int]RouteRule{1: {Model: "m"}}}
	now := time.Now().Unix()
	check := func() RouteHealth {
		s.Health = map[int]RouteHealth{1: {Ready: true}}
		require.NoError(t, s.applyProbeHistory(now))
		return s.Health[1]
	}
	for i := 0; i < 4; i++ {
		require.NoError(t, s.ObserveIQ(1, true, 10, true, "pass"))
	}
	require.NoError(t, s.ObserveIQ(1, true, 10, true, "fail"))
	require.NoError(t, s.ObserveIQ(1, true, 10, true, ""))
	now = time.Now().Unix()
	h := check()
	require.Equal(t, 5, h.IQCount)
	require.Equal(t, 4, h.IQPassed)
	require.Equal(t, 80.0, h.IQRate)
	require.Equal(t, "fail", h.IQVerdict)
	s.Policy.IQSuccess = 80
	require.True(t, check().IQLatestBad)
	require.False(t, check().Ready)
	requireLatest := false
	s.Policy.RequireLatestIQ = &requireLatest
	h = check()
	require.True(t, h.Ready)
	require.False(t, h.Bad)

	require.Len(t, h.IQHistory, 5)
	require.Equal(t, "fail", h.IQHistory[0].Verdict)
	s.Policy.IQSuccess = 81
	require.True(t, check().IQBad)
	s.Policy.IQMinimum = 6
	h = check()
	require.False(t, h.Bad)
	require.False(t, h.Ready)
	require.NoError(t, s.ObserveIQ(1, false, 0, false, "error"))
	now = time.Now().Unix()
	assert.Equal(t, h, check(), "a failed request must not add a sixth answer")
	s.Policy.Keywords = "other"
	require.Zero(t, check().IQCount)
	s.Policy.Keywords = "yes"
	for i := 0; i < 31; i++ {
		require.NoError(t, s.ObserveIQ(1, true, 10, true, "pass"))
	}
	now = time.Now().Unix()
	h = check()
	require.Len(t, h.IQHistory, 30)
	require.Equal(t, 36, h.IQCount)
	now += int64(h.IQWindow * 60)
	require.Zero(t, check().IQCount)
}

func TestIQTransportFailuresDoNotReplaceLatestAnswer(t *testing.T) {
	old := DB
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB = db
	t.Cleanup(func() { DB = old })
	require.NoError(t, db.AutoMigrate(&RouteDelta{}, &GroupRoute{}, &Ability{}, &RouteChannelSettings{}))
	g := GroupRoute{Name: "transport-iq", SampleRevision: "transport", Config: `{"rules":[{"id":1,"model":"m"}]}`}
	require.NoError(t, db.Create(&g).Error)
	p := RoutePolicy{Window: 10, Interval: 1, Minimum: 1, Success: 20, Latency: 5000, IQ: true, IQInterval: 1, IQMinimum: 1, Keywords: "yes", Rules: []RouteRule{{ID: 1, Model: "m"}}}
	s := RouteState{GroupRoute: g, Policy: p, Rules: map[int]RouteRule{1: p.Rules[0]}}
	reply := &RouteIQReply{Text: "YES\n答案", Keywords: "yes", Matched: "yes"}
	require.NoError(t, s.ObserveIQ(1, true, 110, true, "pass", RouteSample{IQReply: reply}))
	// A stream interrupted after matching text is still a failed request.
	require.NoError(t, s.ObserveIQ(1, false, 123, true, "pass", RouteSample{IQReply: reply}))
	now := time.Now().Unix()
	legacy := RouteDelta{Revision: g.SampleRevision, ChannelID: 1, Probes: 1, Stamp: now, IQAt: now, IQKey: s.iqKey(1), IQVerdict: "error"}
	legacy.samples = []RouteSample{{At: now, Probe: true, Verdict: "error"}}
	legacy.encodeSamples()
	require.NoError(t, db.Create(&legacy).Error)
	state, err := evaluateRoute(g, p, now)
	require.NoError(t, err)
	h := state.Health[1]
	assert.Equal(t, int64(3), h.Probes)
	assert.Equal(t, int64(1), h.Passed)
	assert.Equal(t, 1, h.IQCount)
	assert.Equal(t, 100.0, h.IQRate)
	assert.Equal(t, "pass", h.IQVerdict)
	assert.False(t, h.IQBad)
	assert.False(t, h.IQLatestBad)
	require.Len(t, h.IQHistory, 1)
	require.NotNil(t, h.IQHistory[0].Sample)
	assert.Equal(t, reply, h.IQHistory[0].Sample.IQReply)
	page, err := RouteSamples(g.Name, 1, now-60, now, 0)
	require.NoError(t, err)
	require.Len(t, page.Items, 3)
	for _, failed := range page.Items[:2] {
		assert.False(t, failed.OK)
		assert.Empty(t, failed.Verdict)
		assert.Nil(t, failed.IQReply)
	}
	require.NotNil(t, page.Items[1].TTFT)
	assert.Equal(t, int64(123), *page.Items[1].TTFT)
}

func TestMergedRouteHistory(t *testing.T) {
	old := DB
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB = db
	t.Cleanup(func() { DB = old })
	require.NoError(t, db.AutoMigrate(&RouteDelta{}))
	now := int64(1720000000)
	for _, row := range []RouteDelta{
		{Revision: "users", ChannelID: 1, Stamp: now, Requests: 5, Passed: 4, Bin: 2, Timed: 4},
		{Revision: "probe", ChannelID: 1, Stamp: now - 9, Probes: 1, Passed: 1, Bin: 4, Timed: 1},
		{Revision: "probe", ChannelID: 1, Stamp: now - 10, Probes: 1},
		{Revision: "users", ChannelID: 1, Stamp: now - 299, Requests: 2, Passed: 2},
		{Revision: "users", ChannelID: 1, Stamp: now - 300, Requests: 99},
		{Revision: "users", ChannelID: 1, Stamp: now - 9, Requests: 3, Passed: 2, Image: true},
	} {
		require.NoError(t, db.Create(&row).Error)
	}
	totals, err := loadRouteTotals(routeScopes{1: {{group: "g", users: "users", revision: "probe"}}}, 5, now)
	require.NoError(t, err)
	h := totals[routeKey{revision: "g", id: 1}].health(RoutePolicy{}, now)
	require.Len(t, h.History, 30)
	require.Equal(t, RouteCheck{From: now - 60, Until: now, At: now, Total: 7, Passed: 5}, h.History[0])
	require.Equal(t, int64(2), h.History[4].Passed)
	require.Equal(t, int64(99), h.History[5].Total, "the left boundary is history only")
	require.Equal(t, 77.78, h.Rate)
	require.EqualValues(t, 7, h.RatePassed)
	require.EqualValues(t, 9, h.RateTotal)
	require.EqualValues(t, 1, h.ProbePassed)
	require.Equal(t, int64(7), h.Passed)
	require.Equal(t, int64(10), *h.TTFT)
	passive := passiveHealth(totals, "g", 1, now)
	require.Equal(t, int64(10), passive.History[0].Total)
	require.Equal(t, int64(99), passive.History[5].Total)
	require.Equal(t, int64(9), passive.Passed)
	require.Equal(t, 75.0, passive.Rate)
}

func TestRoutingDisplaySeparatesHistoryFromEligibility(t *testing.T) {
	old := DB
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB = db
	t.Cleanup(func() { DB = old })
	require.NoError(t, db.AutoMigrate(&RouteDelta{}, &GroupRoute{}, &Ability{}, &RouteChannelSettings{}))
	now := time.Now().Unix()
	row := GroupRoute{Name: "display", SampleRevision: "persistent"}
	require.NoError(t, db.Create(&row).Error)
	p := RoutePolicy{Window: 10, Minimum: 3, Success: 95, LongMinimum: 234, Interval: 1, Latency: 10000, IQ: true, IQInterval: 1, Question: "q", Keywords: "yes",
		Rules: []RouteRule{{ID: 1, Model: "m"}, {ID: 2, Model: "m"}, {ID: 3, Image: true}}}
	seed := RouteState{Policy: p, Rules: map[int]RouteRule{1: p.Rules[0], 2: p.Rules[1]}}
	for i := 0; i < 32; i++ {
		at := now - int64(i)*60
		verdict := "pass"
		if i == 10 || i == 29 {
			verdict = "fail"
		}
		ms := int64(345)
		d := RouteDelta{Revision: row.SampleRevision, ChannelID: 1, Stamp: at, Probes: 1, Passed: 1, Timed: 1, Bin: availability.BinIndex(ms) + 1, LastProbe: at, ProbeOK: true, IQAt: at, IQKey: seed.iqKey(1), IQVerdict: verdict}
		d.samples = []RouteSample{{At: at, Model: "m", Probe: true, Stream: true, OK: true, TTFT: &ms, Verdict: verdict}}
		if i == 29 {
			d.samples[0].IQReply = &RouteIQReply{Text: "Nine", Keywords: "yes"}
		}
		d.encodeSamples()
		require.NoError(t, db.Create(&d).Error)
	}
	// A burst at exactly the left boundary, an older inactive channel with
	// gaps and a changed question, and an image-only result.
	for _, d := range []RouteDelta{
		{Revision: viewRevision(row.Name), ChannelID: 1, Stamp: now - 600, Requests: 200},
		{Revision: row.SampleRevision, ChannelID: 1, Stamp: now - 905, IQAt: now - 905, IQKey: seed.iqKey(1), IQVerdict: "error", Probes: 1},
		{Revision: row.SampleRevision, ChannelID: 2, Stamp: now - 701, IQAt: now - 701, IQKey: "different", IQVerdict: "fail", Probes: 1, Passed: 1},
		{Revision: row.SampleRevision, ChannelID: 2, Stamp: now - 800, IQAt: now - 800, IQKey: seed.iqKey(2), IQVerdict: "fail", Probes: 1},
		{Revision: row.SampleRevision, ChannelID: 2, Stamp: now - 3600, IQAt: now - 3600, IQKey: seed.iqKey(2), IQVerdict: "pass", Probes: 1, Passed: 1},
		{Revision: row.SampleRevision, ChannelID: 2, Stamp: now - RouteIQRetentionSeconds, IQAt: now - RouteIQRetentionSeconds, IQKey: seed.iqKey(2), IQVerdict: "pass"},
		{Revision: row.SampleRevision, ChannelID: 3, Image: true, Stamp: now - 1799, Probes: 1, Passed: 1},
		{Revision: viewRevision(row.Name), ChannelID: 3, Stamp: now - 1799, Requests: 20},
	} {
		require.NoError(t, db.Create(&d).Error)
	}
	s, err := evaluateRoute(row, p, now)
	require.NoError(t, err)
	display, err := s.DisplayHealth()
	require.NoError(t, err)
	h := display[1]
	require.Len(t, h.IQHistory, 30)
	require.Equal(t, "fail", h.IQHistory[10].Verdict)
	require.Equal(t, now-29*60, h.IQHistory[29].At)
	require.NotNil(t, h.IQHistory[29].Sample)
	require.Equal(t, int64(345), *h.IQHistory[29].Sample.TTFT)
	assert.Equal(t, &RouteIQReply{Text: "Nine", Keywords: "yes"}, h.IQHistory[29].Sample.IQReply)
	older := h.History[29]
	page, err := RouteSamples(row.Name, 1, older.From, older.Until, 0)
	require.NoError(t, err)
	require.Len(t, page.Items, 1)
	require.Equal(t, h.IQHistory[29].At, page.Items[0].At)
	require.Equal(t, "fail", page.Items[0].Verdict)
	require.Equal(t, 10, h.IQCount)
	require.Equal(t, 10, h.IQPassed)
	require.Equal(t, 100.0, h.IQRate)
	require.Zero(t, h.ChannelUsers, "IQ checks do not create real user traffic")
	require.EqualValues(t, 10, h.RateTotal)
	require.EqualValues(t, 10, h.RatePassed)
	require.EqualValues(t, 233, h.LongTotal)
	require.EqualValues(t, 33, h.LongProbes)
	require.EqualValues(t, 32, h.LongPassed)
	require.False(t, h.LongBad)
	require.Equal(t, 30, h.HistoryMinutes)
	require.True(t, h.Ready)
	require.False(t, h.Bad)
	require.Zero(t, h.Users)
	require.Equal(t, int64(10), h.Probes)
	require.Len(t, h.History, 30)
	require.Equal(t, RouteCheck{From: now - 660, Until: now - 600, At: now - 600, Total: 201, Passed: 1}, h.History[10])
	require.Equal(t, int64(1), h.History[29].Total)
	require.Len(t, s.Health[1].IQHistory, 10)
	require.Zero(t, s.Health[1].History[10].Total)
	again, err := s.DisplayHealth()
	require.NoError(t, err)
	require.Equal(t, display, again)
	idle := display[2]
	require.Len(t, idle.IQHistory, 2)
	require.Equal(t, "fail", idle.IQHistory[0].Verdict)
	require.Zero(t, idle.IQCount)
	require.Zero(t, idle.IQAt)
	require.Empty(t, idle.IQVerdict)
	require.False(t, idle.IQBad)
	require.False(t, idle.Ready)
	require.Zero(t, idle.Probes)
	require.Equal(t, int64(1), idle.History[11].Passed, "a different question still measures availability")
	require.Equal(t, int64(1), idle.History[13].Total)
	require.Equal(t, int64(1), display[3].History[29].Total)
	require.Empty(t, display[3].IQHistory)
	require.Zero(t, display[3].Probes)
	// Changing the window recomputes the threshold without clearing history.
	p.Window = 20
	s, err = evaluateRoute(row, p, now)
	require.NoError(t, err)
	display, err = s.DisplayHealth()
	require.NoError(t, err)
	require.Equal(t, 20, display[1].IQCount)
	require.Equal(t, 19, display[1].IQPassed)
	require.Equal(t, int64(200), display[1].Users)
	require.True(t, display[1].RateBad)
	require.Equal(t, h.IQHistory, display[1].IQHistory)
	require.Equal(t, h.History, display[1].History)
	p.Window = 60
	s, err = evaluateRoute(row, p, now)
	require.NoError(t, err)
	display, err = s.DisplayHealth()
	require.NoError(t, err)
	require.Equal(t, 60, display[1].HistoryMinutes)
	require.Equal(t, now-120, display[1].History[0].From)
	require.Equal(t, 32, display[1].IQCount)
	require.Len(t, display[1].IQHistory, 30)
}

func TestCostFirstAndSlowTail(t *testing.T) {
	old := DB
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB = db
	t.Cleanup(func() { DB = old })
	require.NoError(t, db.AutoMigrate(&RouteDelta{}))
	now := time.Now().Unix()
	row := GroupRoute{Name: "tail", SampleRevision: "testtail"}
	cheap, next, expensive := 0.11, 0.12, 1.5
	p := RoutePolicy{Auto: true, Parallel: true, ParallelLimit: 3, Interval: 1, Window: 10, Minimum: 20, Success: 95, Latency: 10000, Rules: []RouteRule{
		{ID: 1, Cost: &cheap, Priority: 200}, {ID: 2, Cost: &next, Priority: 50}, {ID: 3, Cost: &expensive, Priority: 100}, {ID: 4, Priority: 500}}}
	members := []Ability{{ChannelId: 1}, {ChannelId: 2}, {ChannelId: 3}, {ChannelId: 4}}
	add := func(id int, probe bool, n, ms, age int) {
		d := RouteDelta{Revision: viewRevision(row.Name), ChannelID: id, Stamp: now - int64(age), Passed: int64(n), Timed: int64(n), Bin: availability.BinIndex(int64(ms)) + 1}
		if probe {
			d.Revision = row.SampleRevision
			d.LastProbe = d.Stamp
			d.Probes = int64(n)
			d.ProbeOK = true
		} else {
			d.Requests = int64(n)
			d.LastStream = d.Stamp
		}
		require.NoError(t, db.Create(&d).Error)
	}
	add(1, false, 16, 1000, 5)
	add(1, false, 2, 11000, 30)
	add(1, true, 2, 20000, 60)
	add(1, false, 2, 20000, 180)
	add(2, true, 5, 8000, 10)
	add(3, true, 10, 100, 4)
	add(4, true, 10, 50, 3)
	get := func() *RouteState { state, err := evaluateRoute(row, p, now); require.NoError(t, err); return state }
	s := get()
	require.Equal(t, int64(1000), *s.Health[1].TTFT)
	require.Equal(t, int64(4), s.Health[1].SlowCount)
	require.Equal(t, 20.0, s.Health[1].SlowRate)
	require.True(t, s.Health[1].SlowBad)
	require.True(t, s.Health[2].Ready)
	require.Equal(t, []int{2}, s.firstTier(members, s.priorities(members)))
	require.Equal(t, 3, s.pick(members, 1, map[int]bool{2: true}))
	p.SlowMinimum = 5
	require.Equal(t, 1, get().pick(members, 0, nil))
	p.SlowMinimum = 3
	p.ProbeMinimum = 6
	require.Equal(t, 3, get().pick(members, 0, nil))
	p.ProbeMinimum = 5
	p.SlowPercent = 21
	require.Equal(t, 1, get().pick(members, 0, nil))
	p.SlowWindow = 4
	require.Equal(t, 2, get().pick(members, 0, nil))
	p.SlowMS = 20000
	require.Equal(t, 1, get().pick(members, 0, nil))
	p.SlowMS = 10000
	p.DisableSlow = true
	require.Equal(t, 1, get().pick(members, 0, nil))
	p.DisableSlow = false
	p.Rules[2].Cost = &next
	s = get()
	require.Equal(t, []int{2, 3}, s.firstTier(members, s.priorities(members)))
}

func TestSavedRouteStrategies(t *testing.T) {
	oldDB, oldCol, oldTable, oldCosts := DB, commonGroupCol, routes.Load(), channelCosts.Load()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&Channel{}, &Ability{}, &RouteChannelSettings{}, &GroupRoute{}, &RouteDelta{}))
	DB, commonGroupCol = db, "`group`"
	t.Cleanup(func() { DB, commonGroupCol = oldDB, oldCol; routes.Store(oldTable); channelCosts.Store(oldCosts) })
	require.NoError(t, db.Create(&Channel{Id: 1, Name: "A", Status: common.ChannelStatusEnabled}).Error)
	require.NoError(t, db.Create(&Ability{Group: "saved", Model: "text", ChannelId: 1, Enabled: true}).Error)
	price := 0.12
	p, err := LoadGroupPolicy("saved")
	require.NoError(t, err)
	cost, fast := p, p
	cost.Ranking = "cost"
	fast.Ranking, fast.Window, fast.SlowPercent = "latency", 30, 10
	p.Enabled, p.Auto, p.Email = true, true, true
	p.Rules = []RouteRule{{ID: 1, Model: "text", Cost: &price, Weight: 10}}
	p.Presets = []RoutePreset{{Name: "economy", Settings: cost}, {Name: "fast", Settings: fast}}
	p.ActivePreset = "economy"
	require.NoError(t, SaveGroupPolicy("saved", p))
	_, err = RefreshRoutes()
	require.NoError(t, err)
	route := CurrentRoute("saved")
	route.Observe(1, true, true, 100, true)
	p, err = LoadGroupPolicy("saved")
	require.NoError(t, err)
	require.Equal(t, "cost", p.Ranking)
	p.ActivePreset = "fast"
	require.NoError(t, SaveGroupPolicy("saved", p))
	_, err = RefreshRoutes()
	require.NoError(t, err)
	next := CurrentRoute("saved")
	require.Equal(t, route.SampleRevision, next.SampleRevision)
	require.Equal(t, int64(1), next.Health[1].Probes)
	require.Equal(t, 30, next.Policy.Window)
	require.Equal(t, "latency", next.Policy.Ranking)
	require.True(t, next.Policy.Enabled && next.Policy.Auto && next.Policy.Email)
	require.Equal(t, price, *next.Rules[1].Cost)
	p.ActivePreset = "missing"
	require.Error(t, SaveGroupPolicy("saved", p))
	p.ActivePreset = "fast"
	p.Presets[0].Settings.Auto = true
	require.Error(t, SaveGroupPolicy("saved", p))
	p.Presets[0].Settings.Auto = false
	p.Presets[0].Name = "fast"
	require.Error(t, SaveGroupPolicy("saved", p))
}

func TestHoldByModelAndFailover(t *testing.T) {
	now := time.Now().Unix()
	a, b := 0.4, 0.2
	s := RouteState{Policy: RoutePolicy{Auto: true, HoldMinutes: 10}, refreshed: now,
		preferred: map[string][]int{"chat": {1}}, since: map[string]int64{"chat": now - 599},
		Rules: map[int]RouteRule{1: {Cost: &a}, 2: {Cost: &b}}, Health: map[int]RouteHealth{1: {Ready: true}, 2: {Ready: true}}}
	items := []Ability{{ChannelId: 1, Model: "chat"}, {ChannelId: 2, Model: "chat"}}
	s.Health[2] = RouteHealth{Ready: true, Recovered: true, RateBad: true}
	require.False(t, s.decide(items, false).changed, "a cheaper recovered candidate cannot override a healthy hold")
	require.Equal(t, 1, s.pick(items, 0, nil))
	require.Equal(t, 2, s.pick(items, 1, map[int]bool{1: true}))
	require.Equal(t, 2, s.pick(items[1:], 0, nil))
	other := []Ability{{ChannelId: 1, Model: "other"}, {ChannelId: 2, Model: "other"}}
	require.Equal(t, 2, s.pick(other, 0, nil))
	s.Health[1] = RouteHealth{Bad: true}
	require.Equal(t, 2, s.pick(items, 0, nil))
	s.Health[1] = RouteHealth{Ready: true}
	s.since["chat"] = now - 600
	require.Equal(t, 2, s.pick(items, 0, nil))
	s.DecisionVersion = 1
	decision := s.decide(items, false)
	require.True(t, decision.changed)
	require.Equal(t, []int{2}, decision.selected)
	require.Equal(t, 1, s.pick(items, 0, nil), "replica waits for publication")
	s.preferred["chat"] = decision.selected
	require.Equal(t, 2, s.pick(items, 0, nil))
}

func TestBurstFailureRecovery(t *testing.T) {
	old := DB
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&RouteDelta{}))
	DB = db
	t.Cleanup(func() { DB = old })
	now := time.Now().Unix()
	p := RoutePolicy{Auto: true, Interval: 1, Minimum: 10, Success: 95, Window: 10, Latency: 10000}
	health := func() RouteHealth {
		totals, e := loadTimedRouteTotals(routeScopes{1: {{group: "g", users: "rev", revision: "rev"}}}, p, now)
		require.NoError(t, e)
		return totals[routeKey{revision: "g", id: 1}].health(p, now)
	}
	add := func(age int64, failed int64) {
		d := RouteDelta{Revision: "rev", ChannelID: 1, Stamp: now - age, Requests: failed}
		if failed == 0 {
			d.Probes = 1
			d.Passed = 1
			d.Timed = 1
			d.Bin = availability.BinIndex(500) + 1
			d.LastProbe = d.Stamp
			d.ProbeOK = true
		}
		require.NoError(t, db.Create(&d).Error)
	}
	add(250, 200)
	add(140, 0)
	add(80, 0)
	add(79, 0)
	require.True(t, health().Bad, "duplicate probe cannot establish a third cycle")
	add(20, 0)
	h := health()
	require.True(t, h.Bad && !h.Recovered && !h.Ready, "four passing probes are insufficient after 200 failures")
	require.Equal(t, int64(200), h.Users)
	require.Equal(t, 1.96, h.Rate)
	p.RecoveryProbes = 4
	require.True(t, health().Bad)
	p.RecoveryProbes = 3
	add(10, 1)
	require.True(t, health().Bad)
}

func TestEditSingleGroupRule(t *testing.T) {
	oldDB, oldCol := DB, commonGroupCol
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB, commonGroupCol = db, "`group`"
	t.Cleanup(func() { DB, commonGroupCol = oldDB, oldCol })
	require.NoError(t, db.AutoMigrate(&Channel{}, &Ability{}, &RouteChannelSettings{}, &GroupRoute{}))
	const group = "solo"
	for _, id := range []int{1, 2} {
		require.NoError(t, db.Create(&Channel{Id: id, Status: common.ChannelStatusEnabled}).Error)
		require.NoError(t, db.Create(&Ability{ChannelId: id, Group: group, Model: "chat", Enabled: true}).Error)
	}
	rule := RouteRule{ID: 1, Weight: 5, Model: "chat"}
	require.NoError(t, SaveGroupRule(group, rule, "", true))
	p, err := LoadGroupPolicy(group)
	require.NoError(t, err)
	require.False(t, p.Enabled)
	require.Len(t, p.Rules, 1)
	p.Rules = append(p.Rules, RouteRule{ID: 2, Model: "chat", Weight: 40, Priority: 3})
	p.Auto, p.Enabled, p.Window = true, true, 17
	require.NoError(t, SaveGroupPolicy(group, p))
	old, rev, err := LoadGroupPolicyVersion(group)
	require.NoError(t, err)
	var before, after GroupRoute
	require.NoError(t, db.First(&before).Error)
	cost := 0.23
	rule.Cost = &cost
	rule.Priority = 77
	require.Error(t, SaveGroupRule(group, rule, rev, false))
	require.NoError(t, SaveGroupRule(group, rule, rev, true))
	require.ErrorIs(t, SaveGroupRule(group, rule, rev, true), ErrRouteChanged)
	require.ErrorIs(t, SaveGroupPolicyVersion(group, old, &rev), ErrRouteChanged)
	got, err := LoadGroupPolicy(group)
	require.NoError(t, err)
	old.Rules[0] = rule
	require.Equal(t, old, got)
	require.NoError(t, db.First(&after).Error)
	require.Equal(t, before.SampleRevision, after.SampleRevision)
	require.NotEqual(t, before.Revision, after.Revision)
}

func TestRouteHistoryMergesOnlyMatchingSwitches(t *testing.T) {
	a := RouteSwitch{ID: 26, RouteGroup: "g", Stamp: 100, Models: "f, e", Previous: "#220", Selected: "#330", Reason: "slow", Detail: "5/23"}
	b := a
	b.ID, b.Models = 25, "c, b, d, a, e"
	rows := []RouteSwitch{a, b}
	for _, field := range []string{"time", "group", "detail", "reason", "target", "source"} {
		different := b
		switch field {
		case "time":
			different.Stamp--
		case "group":
			different.RouteGroup = "other"
		case "detail":
			different.Detail = "6/23"
		case "reason":
			different.Reason = "rate"
		case "target":
			different.Selected = "#182"
		case "source":
			different.Previous = "#364"
		}
		rows = append(rows, different)
	}
	got := mergeRouteSwitches(rows)
	require.Len(t, got, 7)
	require.Equal(t, int64(26), got[0].ID)
	require.Equal(t, "a, b, c, d, e, f", got[0].Models)
	require.Equal(t, got, mergeRouteSwitches(got))
}

func TestRouteDetailsAndProfits(t *testing.T) {
	old, cache, table := DB, CacheQuotaData, routes.Load()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB = db
	CacheQuotaData = map[string]*QuotaData{}
	routes.Store(nil)
	t.Cleanup(func() { DB, CacheQuotaData = old, cache; routes.Store(table) })
	require.NoError(t, db.AutoMigrate(&GroupRoute{}, &RouteDelta{}, &QuotaData{}, &Ability{}, &RouteChannelSettings{}))
	const group = "detail"
	require.NoError(t, db.Create(&GroupRoute{Name: group, SampleRevision: "test-detail", Config: `{"rules":[{"id":7,"model":"iq-model"}]}`}).Error)
	s := RouteState{GroupRoute: GroupRoute{Name: group, SampleRevision: "test-detail"}, Rules: map[int]RouteRule{7: {Model: "iq-model"}}}
	duration := int64(1010)
	require.NoError(t, s.ObserveIQ(7, true, 341, true, "pass", RouteSample{Duration: &duration}))
	for i := 0; i < 21; i++ {
		ObserveRouteUser(group, 7, true, 712, true, RouteSample{Model: "chat", RequestID: "id", Stream: true})
	}
	ObserveRouteUser("other", 7, true, 825, true)
	require.NoError(t, FlushRoutes())
	now := time.Now()
	page, err := RouteSamples(group, 7, now.Unix()-30, now.Unix(), 0)
	require.NoError(t, err)
	require.Len(t, page.Items, 23)
	for _, sample := range page.Items {
		if sample.Probe {
			require.Equal(t, int64(341), *sample.TTFT)
			require.Equal(t, "pass", sample.Verdict)
			require.Equal(t, int64(1010), *sample.Duration)
		} else {
			if *sample.TTFT == 825 {
				continue
			}
			require.Equal(t, int64(712), *sample.TTFT)
			require.Equal(t, "chat", sample.Model)
		}
	}
	_, err = RouteSamples(group, 7, now.Unix()-900, now.Unix(), 0)
	require.NoError(t, err)
	_, err = RouteSamples(group, 7, now.Unix()-2881, now.Unix(), 0)
	require.Error(t, err)
	for _, g := range []string{group, "other"} {
		require.NoError(t, db.Create(&QuotaData{CreatedAt: now.Unix(), ChannelID: 7, UseGroup: g, ChannelMargin: ChannelMargin{CostedCount: 1, CostedQuota: 20, CostQuota: 5}}).Error)
	}
	LogQuotaData(QuotaDataLogParams{CreatedAt: now.Unix(), UseGroup: group, ChannelID: 7, Margin: ChannelMargin{CostedCount: 1, CostQuota: 30}})
	rows := []RouteOverviewRow{{Group: group, ID: 7}, {Group: "other", ID: 7}, {Group: group, ID: 8}}
	require.NoError(t, AddRouteProfits(rows, now))
	require.Equal(t, -15.0, *rows[0].TodayProfit)
	require.Equal(t, int64(20), *rows[0].TodayBilled)
	require.Equal(t, 35.0, *rows[0].TodayCost)
	require.Equal(t, 15.0, *rows[1].TodayProfit)
	require.Nil(t, rows[2].TodayProfit)
}

func TestSwitchHealthFilterPrecedesLimitAndUsesRecordedReason(t *testing.T) {
	old := DB
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB = db
	t.Cleanup(func() { DB = old })
	require.NoError(t, db.AutoMigrate(&RouteSwitch{}))
	add := func(group, reason string, stamp int64) {
		require.NoError(t, db.Create(&RouteSwitch{RouteGroup: group, Models: "chat", Reason: reason, Stamp: stamp, Detail: "#182 100.00% request P50 (13 requests) 6679ms"}).Error)
	}
	for i, r := range []string{"latency", "duration", "slow", "rate", "iq_latest", "iq", "manual_fallback", "balance", "cache_low"} {
		add("g", r, int64(i))
	}
	for i := 0; i < 101; i++ {
		add("g", "cost", int64(i))
	}
	for _, r := range []string{"prefer_latency", "prefer_success", "prefer_cache", "ranking", "samples", "restore", "reenabled", "unknown"} {
		add("g", r, 120)
	}
	add("other", "slow", 130)
	rows, err := FilteredRouteHistory("g", true)
	require.NoError(t, err)
	require.Len(t, rows, 9)
	for _, e := range rows {
		require.True(t, e.HealthRelated)
		require.Equal(t, "g", e.RouteGroup)
	}
	all, err := RouteHistory("")
	require.NoError(t, err)
	require.Len(t, all, 100)
	require.True(t, all[0].HealthRelated)
	for _, e := range all[1:] {
		require.False(t, e.HealthRelated)
	}
}

func TestRouteHistoryIntervalsByModel(t *testing.T) {
	old := DB
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB = db
	t.Cleanup(func() { DB = old })
	require.NoError(t, db.AutoMigrate(&RouteSwitch{}))
	events := []RouteSwitch{
		{RouteGroup: "g", Stamp: 10, Models: "a, b", Reason: "rate"},
		{RouteGroup: "g", Stamp: 70, Models: "b", Reason: "cost"},
		{RouteGroup: "other", Stamp: 80, Models: "a", Reason: "slow"},
		{RouteGroup: "g", Stamp: 90, Models: "a", Reason: "reenabled"},
		{RouteGroup: "g", Stamp: 100, Models: "a, b, c", Reason: "slow"},
	}
	require.NoError(t, db.Create(&events).Error)
	rows, err := FilteredRouteHistory("g", true)
	require.NoError(t, err)
	require.Len(t, rows, 2)
	require.Equal(t, map[string]int64{"a": 90, "b": 30}, rows[0].Intervals)
	require.Empty(t, rows[1].Intervals)
}
