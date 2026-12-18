package model

import (
	"testing"
	"time"

	"github.com/QuantumNous/new-api/pkg/availability"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestRouteRecoverySurvivesSamplesExpiringAndReload(t *testing.T) {
	old, col := DB, commonGroupCol
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB, commonGroupCol = db, "`group`"
	t.Cleanup(func() { DB, commonGroupCol = old, col })
	require.NoError(t, db.AutoMigrate(&GroupRoute{}, &Channel{}, &Ability{}, &RouteSwitch{}, &RouteDelta{}))
	row := GroupRoute{Name: "test", Revision: "v", SampleRevision: "x"}
	require.NoError(t, db.Create(&row).Error)
	p := RoutePolicy{Enabled: true, Auto: true, Window: 2, Interval: 1, Minimum: 2, ProbeMinimum: 2, Success: 95, Latency: 15000, SlowMS: 30000, Rules: []RouteRule{{ID: 1, Model: "probe"}}}
	now := time.Now().Unix()
	add := func(offset, ms int64, model string, probe bool) {
		at := now + offset
		d := RouteDelta{ChannelID: 1, Stamp: at, Revision: viewRevision("test"), Timed: 1, Bin: availability.BinIndex(ms) + 1, Passed: 1}
		if probe {
			d.ProbeModel = viewRevision(model)
			d.LastProbe = at
			d.ProbeOK = true
			d.Probes = 1
		} else {
			d.LastStream = at
			d.Requests = 1
		}
		d.samples = []RouteSample{{At: at, TTFT: &ms, OK: true, Model: model, Probe: probe}}
		d.encodeSamples()
		require.NoError(t, db.Create(&d).Error)
	}
	snapshot := func(offset int64) *RouteState {
		var fresh GroupRoute
		require.NoError(t, db.First(&fresh).Error)
		s, err := evaluateRoute(fresh, p, now+offset)
		require.NoError(t, err)
		require.NoError(t, s.RecordSwitches(now+offset))
		return s
	}
	add(-118, 20000, "a", false)
	add(-117, 21000, "a", false)
	add(-110, 1200, "probe", true)
	add(-12, 1500, "b", false)
	add(-10, 2000, "b", false)
	s := snapshot(0)
	require.True(t, s.ModelHealth(1, "a").LatencyBad)
	require.True(t, s.ModelHealth(1, "b").Ready)
	require.True(t, s.NeedsRecoveryProbe(1))
	add(5, 1000, "other", true)
	s = snapshot(12)
	require.True(t, s.ModelHealth(1, "a").RecoveryPending)
	require.False(t, s.ModelHealth(1, "a").Ready)
	require.Zero(t, s.ModelHealth(1, "a").RecoveryCount)
	add(20, 1200, "probe", true)
	add(21, 1400, "probe", true)
	for _, offset := range []int64{22, 30} {
		h := snapshot(offset).ModelHealth(1, "a")
		require.Equal(t, 1, h.RecoveryCount)
		require.True(t, h.Bad && !h.Ready)
	}
	add(75, 15001, "probe", true)
	require.Zero(t, snapshot(75).ModelHealth(1, "a").RecoveryCount)
	for i := 1; i <= 3; i++ {
		offset := int64(75 + 60*i)
		add(offset, 1234, "probe", true)
		h := snapshot(offset).ModelHealth(1, "a")
		require.Equal(t, i, h.RecoveryCount)
		require.Equal(t, i < 3, h.RecoveryPending)
		require.Equal(t, i == 3, h.Ready)
	}
	require.False(t, snapshot(260).NeedsRecoveryProbe(1))
}

func TestRecoveryStreakDoesNotOverrideHealthGates(t *testing.T) {
	s := RouteState{Policy: RoutePolicy{Interval: 1, RecoveryProbes: 3}}
	h := RouteHealth{SlowBad: true, Bad: true, Enough: true}
	streak := s.advanceRecovery(&h, probeStreak{}, 0, []int64{100, 160, 220}, 250)
	require.Zero(t, h.RecoveryCount)
	streak = s.advanceRecovery(&h, streak, 0, []int64{300, 360, 420}, 420)
	require.True(t, h.RecoveryPending && h.Bad && !h.Ready)
	h = RouteHealth{Ready: true, Enough: true}
	streak = s.advanceRecovery(&h, streak, 430, []int64{440}, 440)
	require.Equal(t, 1, h.RecoveryCount)
	h = RouteHealth{Ready: true, Enough: true}
	s.advanceRecovery(&h, streak, 430, []int64{600}, 600)
	require.Equal(t, 1, h.RecoveryCount)
	require.False(t, h.Ready)
}

func TestRouteCombinedMedianExactProbeTimings(t *testing.T) {
	p := RoutePolicy{Auto: true, Window: 5, Interval: 1, Minimum: 10, ProbeMinimum: 3, Latency: 15000, Success: 95, SlowMS: 30000}.thresholds()
	totals := routeTotals{}
	const now = 1000
	for i, value := range []int64{24918, 24501, 2012, 2041, 1744, 1998, 1834} {
		ms := value
		d := RouteDelta{ChannelID: 1, Stamp: now - int64(i), Passed: 1, Bin: availability.BinIndex(ms) + 1, Timed: 1}
		if i < 2 {
			d.Requests = 1
		} else {
			d.Probes = 1
			d.LastProbe = d.Stamp
			d.ProbeOK = true
		}
		d.samples = []RouteSample{{Model: "chat", Probe: i >= 2, OK: true, TTFT: &ms}}
		totals.merge(d)
		totals.collectModels(d, routeScope{}, p, now-180)
	}
	s := RouteState{Policy: p, Rules: map[int]RouteRule{1: {ID: 1, Model: "probe"}}, Health: map[int]RouteHealth{1: totals.health(p, now)}}
	s.buildModelHealth(map[routeKey]routeTotals{{id: 1}: totals}, now)
	for _, h := range []RouteHealth{s.Health[1], s.ModelHealth(1, "chat")} {
		require.Equal(t, 7, h.TTFTSamples)
		require.EqualValues(t, 2012, *h.TTFT)
		require.True(t, h.Ready)
	}
	require.Equal(t, 5, s.ModelHealth(1, "other").TTFTSamples)
}
