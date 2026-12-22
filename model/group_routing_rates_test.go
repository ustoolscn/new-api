package model

import (
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/availability"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func channelRatesDB(t *testing.T) *gorm.DB {
	t.Helper()
	old, col := DB, commonGroupCol
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&Channel{}, &Ability{}, &RouteDelta{}, &RouteSwitch{}, &GroupRoute{}))
	DB, commonGroupCol = db, "`group`"
	t.Cleanup(func() {
		DB, commonGroupCol = old, col
		sqlDB, _ := db.DB()
		_ = sqlDB.Close()
	})
	return db
}

func TestRouteTwoChannelRateGates(t *testing.T) {
	p := RoutePolicy{Window: 10, Minimum: 3, ProbeMinimum: 3, Success: 95, Latency: 10000, Interval: 1}
	for _, tc := range []struct {
		name                         string
		short, shortOK, long, longOK int64
		shortBad, longBad            bool
	}{
		{"no traffic", 0, 0, 0, 0, false, false},
		{"one failure in ten", 10, 9, 10, 9, false, false},
		{"just below both sample floors", 9, 0, 99, 10, false, false},
		{"both exactly meet their floors", 10, 7, 100, 90, false, false},
		{"short trouble despite great history", 10, 6, 1000, 996, true, false},
		{"long trouble despite short recovery", 10, 10, 100, 89, false, true},
		{"long without short traffic", 0, 0, 100, 89, false, true},
		{"both", 10, 6, 100, 80, true, true},
		{"no extra consecutive failure rule", 310, 300, 10000, 9990, false, false},
		{"rounded short percent does not mask failure", 100000, 69999, 1000000, 950000, true, false},
		{"rounded long percent does not mask failure", 10, 10, 100000, 89999, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			d := routeTotals{rates: &routeChannelRates{
				Short: routeRateCounts{Total: tc.short, Passed: tc.shortOK},
				Long:  routeRateCounts{Total: tc.long, Passed: tc.longOK},
			}}
			h := d.health(p, 1000)
			require.Equal(t, tc.shortBad, h.ShortBad)
			require.Equal(t, tc.longBad, h.LongBad)
			require.Equal(t, tc.shortBad || tc.longBad, h.Bad)
			require.EqualValues(t, tc.short, h.RateTotal)
			require.EqualValues(t, tc.long, h.LongTotal)
			require.Equal(t, 70.0, h.SuccessLimit)
			require.Equal(t, 90.0, h.LongLimit)
		})
	}
}

func TestRouteChannelWindowAndWeek(t *testing.T) {
	db := channelRatesDB(t)
	now := time.Now().Unix()
	base := GroupRoute{Name: "g", SampleRevision: "probe", DecisionVersion: 1, Decisions: `{"active":[404],"quiet":[404]}`}
	p := RoutePolicy{Auto: true, Email: true, Window: 10, Minimum: 10, ProbeMinimum: 3, Success: 95, Latency: 15000, Interval: 1, Rules: []RouteRule{{ID: 404, Model: "probe"}, {ID: 364, Model: "probe"}}}
	ms := int64(700)
	for _, row := range []RouteDelta{
		{Revision: viewRevision("g"), ChannelID: 404, Stamp: now - 12, Requests: 13, Passed: 12, Timed: 12, LastStream: now - 12, Bin: availability.BinIndex(ms) + 1, samples: []RouteSample{{At: now - 12, Model: "active", OK: true, TTFT: &ms, CacheMeasured: true, Input: 100, Cached: 86}}},
		{Revision: viewRevision("other"), ChannelID: 404, Stamp: now - 10, Requests: 312, Passed: 306, Timed: 306, LastStream: now - 10, Bin: availability.BinIndex(ms) + 1, samples: []RouteSample{{At: now - 10, Model: "quiet", OK: true, TTFT: &ms}, {At: now - 10, Model: "other", OK: true, TTFT: &ms}}},
		{Revision: "probe", ChannelID: 404, Stamp: now - 8, Probes: 9, Passed: 9, Timed: 9, Bin: availability.BinIndex(20) + 1, LastProbe: now - 8, ProbeOK: true},
		{Revision: "probe", ChannelID: 404, Stamp: now - 2, Probes: 1, LastProbe: now - 2},
		{ChannelID: 404, Stamp: now - 600, Requests: 101, Passed: 100, Image: true},
		{ChannelID: 404, Stamp: now - 86400*4, Requests: 500, Passed: 490},
		{ChannelID: 404, Stamp: now - RouteSampleRetentionSeconds + 1, Requests: 4, Passed: 4},
		{ChannelID: 404, Stamp: now - RouteSampleRetentionSeconds, Requests: 10000},
		{ChannelID: 404, Stamp: now + 1, Requests: 10000},
		{ChannelID: 999, Stamp: now - 1, Requests: 10000},
		{ChannelID: 364, Revision: "probe", Probes: 3, Passed: 3, Stamp: now - 2, Timed: 3, Bin: availability.BinIndex(200) + 1, LastProbe: now - 2, ProbeOK: true},
	} {
		row.encodeSamples()
		require.NoError(t, db.Create(&row).Error)
	}
	s, err := evaluateRoute(base, p, now)
	require.NoError(t, err)
	s.since = map[string]int64{"active": now - 2000, "quiet": now - 2000}
	for _, name := range []string{"active", "quiet", "unseen"} {
		h := s.ModelHealth(404, name)
		require.Equal(t, 97.61, h.Rate)
		require.EqualValues(t, 335, h.RateTotal)
		require.EqualValues(t, 327, h.RatePassed)
		require.EqualValues(t, 940, h.LongTotal)
		require.EqualValues(t, 921, h.LongPassed)
		require.EqualValues(t, 9, h.ProbePassed)
		require.EqualValues(t, 10, h.RateProbes)
		require.EqualValues(t, 9, h.RateProbePassed)
		require.EqualValues(t, 10, h.LongProbes)
		require.EqualValues(t, 9, h.LongProbePassed)
		require.EqualValues(t, 325, h.ChannelUsers)
		require.EqualValues(t, 10, h.Probes)
		require.Equal(t, 86.0, *h.CacheHitRate)
		require.False(t, h.Bad)
		require.False(t, h.Ready, "a missing fresh confirmation prevents promotion")
		if name != "unseen" {
			for _, serving := range []bool{false, true} {
				d := s.decide([]Ability{{Model: name, ChannelId: 404}, {Model: name, ChannelId: 364}}, serving)
				require.False(t, d.changed)
				require.Equal(t, []int{404}, d.selected)
			}
		}
	}
	require.Equal(t, now-12, s.lastModelUse(404, "active"))
	require.Zero(t, s.lastModelUse(404, "quiet"))
	p.Window = 30
	other, err := evaluateRoute(GroupRoute{Name: "other", SampleRevision: "probe"}, p, now)
	require.NoError(t, err)
	require.EqualValues(t, 436, other.Health[404].RateTotal)
	require.EqualValues(t, 940, other.Health[404].LongTotal)
	require.Zero(t, other.lastModelUse(404, "active"))
	require.Equal(t, now-10, other.lastModelUse(404, "quiet"))
}

func TestChannelRecoveryFromProbesAlone(t *testing.T) {
	for _, tc := range []struct {
		name               string
		age, total, passed int64
		longLimit          float64
		passes             int
	}{
		{"short-70", 0, 10, 6, 90, 4},
		{"week-90", 3600, 100, 89, 90, 10},
		{"week-95", 3600, 100, 94, 95, 20},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db := channelRatesDB(t)
			now := time.Now().Unix()
			p := RoutePolicy{Enabled: true, Auto: true, Email: true, Window: 10, Minimum: 10, ProbeMinimum: 3, RecoveryProbes: 3,
				Interval: 1, Latency: 15000, LongSuccess: tc.longLimit, RankOrder: []string{"priority"}, HoldMinutes: 1,
				Rules: []RouteRule{{ID: 1, Model: "probe", Priority: 10}, {ID: 2, Model: "probe", Priority: 1}}}
			row := GroupRoute{Name: "g", Revision: "v", SampleRevision: "p", DecisionVersion: 1, Decisions: `{"m":[2]}`}
			require.NoError(t, db.Create(&row).Error)
			for _, id := range []int{1, 2} {
				require.NoError(t, db.Create(&Channel{Id: id, Name: "test", Status: common.ChannelStatusEnabled}).Error)
				require.NoError(t, db.Create(&Ability{Group: row.Name, Model: "m", ChannelId: id, Enabled: true}).Error)
			}
			// The failed channel receives no user calls in any group after this.
			require.NoError(t, db.Create(&RouteDelta{ChannelID: 1, Stamp: now - tc.age, Revision: viewRevision("other"), Requests: tc.total, Passed: tc.passed}).Error)
			addProbe := func(id int, at int64) {
				ms := int64(350)
				d := RouteDelta{ChannelID: id, Stamp: at, Revision: "p", ProbeModel: viewRevision("probe"), Probes: 1, Passed: 1, Timed: 1,
					Bin: availability.BinIndex(ms) + 1, LastProbe: at, ProbeOK: true, samples: []RouteSample{{At: at, Model: "probe", TTFT: &ms, Probe: true, OK: true}}}
				d.encodeSamples()
				require.NoError(t, db.Create(&d).Error)
			}
			addProbe(2, now-120)
			addProbe(2, now-60)
			for i := 0; i <= tc.passes; i++ {
				at := now + int64(i*60)
				addProbe(2, at)
				if i > 0 {
					addProbe(1, at)
				}
				var fresh GroupRoute
				require.NoError(t, db.First(&fresh).Error)
				s, err := evaluateRoute(fresh, p, at)
				require.NoError(t, err)
				h := s.Health[1]
				require.EqualValues(t, tc.total+int64(i), h.LongTotal)
				require.EqualValues(t, tc.passed+int64(i), h.LongPassed)
				require.EqualValues(t, i, h.LongProbes)
				require.EqualValues(t, min(10, i), h.RateProbes)
				require.Equal(t, min(3, i), h.RecoveryCount)
				require.Zero(t, h.Users)
				require.Zero(t, h.LastUserAt)
				require.Equal(t, i < tc.passes, h.RecoveryPending)
				require.Equal(t, i < tc.passes, h.RateBad)
				require.Equal(t, i == tc.passes, h.Ready)
				pub, err := s.PublishRouteChanges(at)
				require.NoError(t, err)
				require.Empty(t, pub.Alerts, "probe-only recovery cannot generate an incident email")
				if i == tc.passes {
					require.True(t, h.Recovered)
					if tc.age > 0 {
						require.Equal(t, tc.longLimit, h.LongRate, "exact equality must pass")
					} else {
						require.Equal(t, 71.43, h.Rate)
					}
				}
				var published GroupRoute
				require.NoError(t, db.First(&published).Error)
				served, err := evaluateRoute(published, p, at)
				require.NoError(t, err)
				want := 2
				if i == tc.passes {
					want = 1
				}
				require.Equal(t, want, served.pick([]Ability{{Model: "m", ChannelId: 1}, {Model: "m", ChannelId: 2}}, 0, nil))
			}
		})
	}
}

func TestRouteProbesAcrossTargetsOnlyShareAvailability(t *testing.T) {
	db := channelRatesDB(t)
	now := time.Now().Unix()
	p := RoutePolicy{Auto: true, Window: 10, Minimum: 3, ProbeMinimum: 3, Interval: 1, Latency: 3000, Rules: []RouteRule{{ID: 1, Model: "current"}}}
	for _, row := range []RouteDelta{
		{ChannelID: 1, Stamp: now - 20, ProbeModel: viewRevision("old"), Probes: 7, Passed: 7, Timed: 7, LastProbe: now - 20, ProbeOK: true, Bin: availability.BinIndex(90000) + 1},
		{ChannelID: 1, Stamp: now - 10, ProbeModel: viewRevision("old"), Image: true, Probes: 3, Passed: 2},
		{ChannelID: 1, Stamp: now - 3, ProbeModel: viewRevision("current"), Probes: 1, Passed: 1, Timed: 1, LastProbe: now - 3, ProbeOK: true, Bin: availability.BinIndex(150) + 1, IQVerdict: "fail"},
		{ChannelID: 1, Stamp: now - 2, ProbeModel: viewRevision("current"), Probes: 1, LastProbe: now - 2},
		{ChannelID: 1, Stamp: now - 1, Revision: viewRevision("another"), Requests: 4, Passed: 2, Image: true},
	} {
		require.NoError(t, db.Create(&row).Error)
	}
	for _, group := range []string{"g", "another"} {
		s, err := evaluateRoute(GroupRoute{Name: group, SampleRevision: "rev"}, p, now)
		require.NoError(t, err)
		h := s.Health[1]
		require.EqualValues(t, 16, h.RateTotal)
		require.EqualValues(t, 12, h.RatePassed)
		require.EqualValues(t, 12, h.RateProbes)
		require.EqualValues(t, 10, h.RateProbePassed)
		require.EqualValues(t, 2, h.Probes, "only matching probes can qualify the configured target")
		require.EqualValues(t, 1, h.ProbePassed)
		require.Equal(t, 75.0, h.Rate)
		require.Equal(t, h.Rate, h.LongRate)
		require.Equal(t, h.RateProbes, h.LongProbes)
		require.Equal(t, h.RateProbePassed, h.LongProbePassed)
		require.Equal(t, h.RateTotal, s.Overall.RateTotal)
		require.False(t, h.LatencyBad)
		require.False(t, h.Ready)
	}
}

func TestRouteRateBoundariesAndRebuild(t *testing.T) {
	db := channelRatesDB(t)
	base := time.Now().Unix() / rateBlock * rateBlock
	for _, shift := range []int64{-RouteSampleRetentionSeconds - 1, -RouteSampleRetentionSeconds, -RouteSampleRetentionSeconds + 1, -RouteSampleRetentionSeconds + 599, -RouteSampleRetentionSeconds + 600, -RouteSampleRetentionSeconds + 601, -100000, -1201, -1200, -1199, -601, -600, -599, -1, 0, 1, 598, 599, 600, 601} {
		require.NoError(t, db.Create(&RouteDelta{ChannelID: 5, Stamp: base + shift, Requests: 3, Passed: 2}).Error)
		require.NoError(t, db.Create(&RouteDelta{ChannelID: 5, Stamp: base + shift, Probes: 2, Passed: 1}).Error)
	}
	for _, days := range []int{7, 1, 7} {
		for _, offset := range []int64{0, 1, 250, 599, 600, 601} {
			now := base + offset
			got, err := loadLongRouteRates(db, []int{5, 6}, RoutePolicy{LongDays: days}, now)
			require.NoError(t, err)
			var n int64
			require.NoError(t, db.Model(&RouteDelta{}).Where("stamp > ? AND stamp <= ? AND requests > 0", now-int64(days)*86400, now).Count(&n).Error)
			require.EqualValues(t, 5*n, got[5].Total)
			require.EqualValues(t, 3*n, got[5].Passed)
			require.EqualValues(t, 2*n, got[5].Probes)
			require.EqualValues(t, n, got[5].ProbePassed)
			require.Zero(t, got[6].Total)
		}
	}
}

func TestRouteChannelRatesAtPublication(t *testing.T) {
	for _, tc := range []struct {
		name                                 string
		short, shortOK, previous, previousOK int64
		reason                               string
	}{
		{"one failed attempt", 10, 9, 90, 90, ""},
		{"both exactly at threshold", 10, 7, 90, 83, ""},
		{"no separate streak gate", 310, 300, 990, 990, ""},
		{"insufficient samples", 9, 3, 90, 89, ""},
		{"short only", 10, 6, 990, 990, "rate"},
		{"long only", 10, 10, 90, 79, "long_rate"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db := channelRatesDB(t)
			now := time.Now().Unix()
			ms := int64(500)
			for _, id := range []int{1, 2} {
				require.NoError(t, db.Create(&Channel{Id: id, Status: common.ChannelStatusEnabled, Name: "example"}).Error)
				for _, name := range []string{"active", "idle"} {
					require.NoError(t, db.Create(&Ability{Group: "g", Model: name, ChannelId: id, Enabled: true}).Error)
				}
				// Three of the incumbent's samples are probes. The standby has
				// only probes, so it is eligible but never generates user alerts.
				probes := int64(3)
				if id == 2 {
					probes = 100
				}
				require.NoError(t, db.Create(&RouteDelta{Revision: "probe", ChannelID: id, Stamp: now - 1,
					Probes: probes, Passed: probes, Timed: probes, Bin: availability.BinIndex(ms) + 1, LastProbe: now - 1, ProbeOK: true}).Error)
			}
			recent := RouteDelta{Revision: viewRevision("g"), ChannelID: 1, Stamp: now - 10,
				Requests: tc.short - 3, Passed: tc.shortOK - 3, LastStream: now - 10,
				samples: []RouteSample{{At: now - 10, Model: "active", OK: tc.shortOK > 3}}}
			recent.encodeSamples()
			require.NoError(t, db.Create(&recent).Error)
			require.NoError(t, db.Create(&RouteDelta{Revision: viewRevision("different-group"), ChannelID: 1,
				Stamp: now - 86400, Requests: tc.previous, Passed: tc.previousOK}).Error)
			row := GroupRoute{Name: "g", Revision: "cfg", SampleRevision: "probe", DecisionVersion: 1,
				Decisions: `{"active":[1],"idle":[1]}`}
			require.NoError(t, db.Create(&row).Error)
			policy := RoutePolicy{Enabled: true, Auto: true, Email: true, Window: 10, Minimum: 3, Latency: 15000, Interval: 1,
				RankOrder: []string{"priority"}, Rules: []RouteRule{{ID: 1, Model: "probe", Priority: 10}, {ID: 2, Model: "probe", Priority: 1}}}
			s, err := evaluateRoute(row, policy, now)
			require.NoError(t, err)
			s.since = map[string]int64{"active": now - 30, "idle": now - 30}
			require.Equal(t, tc.short, s.Health[1].RateTotal)
			require.Equal(t, tc.short+tc.previous, s.Health[1].LongTotal)
			pub, err := s.PublishRouteChanges(now)
			require.NoError(t, err)
			if tc.reason == "" {
				require.Empty(t, pub.Switches)
				require.Empty(t, pub.Alerts)
				return
			}
			require.NotEmpty(t, pub.Switches)
			require.Len(t, pub.Alerts, 1)
			require.Equal(t, "active", pub.Alerts[0].Model)
			require.Equal(t, tc.reason, pub.Alerts[0].Reason)
			require.Contains(t, pub.Alerts[0].Selected, "#2 ")
			require.Contains(t, pub.Switches[0].Detail, "#1 combined ")
			require.Contains(t, pub.Switches[0].Detail, "probes 3/3 long_probes 3/3")
			require.Contains(t, pub.Switches[0].Detail, "probes 100/100 long_probes 100/100")
			require.NoError(t, db.Take(&row).Error)
			again, err := evaluateRoute(row, policy, now+10)
			require.NoError(t, err)
			for _, name := range []string{"active", "idle"} {
				require.Equal(t, []int{2}, again.preferred[name])
			}
			pub, err = again.PublishRouteChanges(now + 10)
			require.NoError(t, err)
			require.Empty(t, pub.Alerts)
			require.Empty(t, pub.Switches)
		})
	}
}

func TestPassiveHealthIncludesProbesWithoutApplyingPolicy(t *testing.T) {
	totals := map[routeKey]routeTotals{
		{revision: "g", id: 4}: {RouteDelta: RouteDelta{Requests: 10, Passed: 7, Probes: 5}, probePassed: 5},
	}
	h := passiveHealth(totals, "g", 4, time.Now().Unix())
	require.Equal(t, 46.67, h.Rate)
	require.EqualValues(t, 15, h.RateTotal)
	require.EqualValues(t, 10, h.ChannelUsers)
	require.EqualValues(t, 5, h.RateProbes)
	require.False(t, h.RateBad)
	require.False(t, h.ShortBad)
	require.Zero(t, h.SuccessLimit)
}

func TestSparseChannelRateDoesNotDisplaceServingChannel(t *testing.T) {
	now := time.Now().Unix()
	cost, cheaper := 1.0, 0.5
	s := RouteState{
		refreshed: now,
		Policy:    RoutePolicy{Auto: true, RankOrder: []string{"cost", "success"}, HoldMinutes: 1},
		Rules:     map[int]RouteRule{1: {Cost: &cost}, 2: {Cost: &cost}},
		Health: map[int]RouteHealth{
			1: {Ready: true, Rate: 100, RateTotal: 9, RateMinimum: 10, Probes: 8},
			2: {Ready: true, Rate: 95, RateTotal: 100, RateMinimum: 10},
		},
		preferred: map[string][]int{"chat": {1}},
		since:     map[string]int64{"chat": now - 600},
	}
	items := []Ability{{Model: "chat", ChannelId: 1}, {Model: "chat", ChannelId: 2}}
	require.Equal(t, []int{1}, s.decide(items, false).selected, "partial channel rate alone must not cost an incumbent its place")
	s.Rules[2] = RouteRule{Cost: &cheaper}
	require.Equal(t, []int{2}, s.decide(items, false).selected, "normal cost preference remains active")
	s.Rules[2] = RouteRule{Cost: &cost}
	s.Policy.Parallel, s.Policy.ParallelLimit = true, 2
	s.Rules[3] = RouteRule{Cost: &cost}
	s.Health[3] = RouteHealth{Ready: true, Rate: 98, RateTotal: 100, RateMinimum: 10}
	s.preferred["chat"] = []int{1, 3}
	parallel := s.decide(append(items, Ability{Model: "chat", ChannelId: 3}), false)
	require.ElementsMatch(t, []int{1, 3}, parallel.selected)
	require.Less(t, parallel.levels[2], parallel.levels[1], "unselected channel remains available for retries")
	s.Policy.Parallel = false
	s.preferred["chat"] = []int{1}
	s.Health[1] = RouteHealth{Bad: true, LongBad: true, RateBad: true, RateTotal: 9, RateMinimum: 10}
	require.Equal(t, []int{2}, s.decide(items, false).selected, "a measured long-term fault still disqualifies the incumbent")
}

func TestRouteWeekRetentionIncludesTimingCacheAndProbeDetails(t *testing.T) {
	db := channelRatesDB(t)
	now := time.Now().Unix()
	require.NoError(t, db.Create(&Ability{Group: "bound", ChannelId: 15, Model: "m", Enabled: true}).Error)
	ttft, duration := int64(210), int64(5040)
	for _, at := range []int64{now - RouteSampleRetentionSeconds, now - 6*86400} {
		for _, kind := range []string{"user", "probe", "iq"} {
			d := RouteDelta{ChannelID: 15, Stamp: at, Passed: 1}
			x := RouteSample{Model: "m", At: at, OK: true, Stream: true, TTFT: &ttft, Duration: &duration}
			if kind == "user" {
				d.Requests = 1
				x.CacheMeasured, x.Input, x.Output, x.Cached = true, 100, 15, 87
			} else {
				d.Probes = 1
				d.ProbeModel = viewRevision("previous-target")
				x.Probe = true
				if kind == "iq" {
					d.IQAt, d.IQKey, d.IQVerdict = at, "old-key", "pass"
					x.Verdict = "pass"
					x.IQReply = &RouteIQReply{Text: "ok"}
				}
			}
			d.samples = []RouteSample{x}
			d.encodeSamples()
			require.NoError(t, db.Create(&d).Error)
		}
	}
	require.NoError(t, PruneRouteSamples(now))
	var n int64
	require.NoError(t, db.Model(&RouteDelta{}).Count(&n).Error)
	require.EqualValues(t, 3, n)
	for _, kind := range []string{"all", "user", "probe", "iq"} {
		page, err := RouteChannelSamples("bound", 15, 0, now, 0, kind)
		require.NoError(t, err)
		if kind == "all" {
			require.Len(t, page.Items, 3)
			continue
		}
		require.Len(t, page.Items, 1)
		x := page.Items[0]
		require.Equal(t, ttft, *x.TTFT)
		require.Equal(t, duration, *x.Duration)
		if kind == "user" {
			require.True(t, x.CacheMeasured)
			require.EqualValues(t, 87, x.Cached)
			require.EqualValues(t, 100, x.Input)
		}
		if kind == "iq" {
			require.Equal(t, "ok", x.IQReply.Text)
		}
	}
	page, err := RouteChannelSamples("unbound", 15, 0, now, 0, "all")
	require.NoError(t, err)
	require.Empty(t, page.Items)
	_, err = RouteChannelSamples("bound", 15, 0, now, 0, "invalid")
	require.Error(t, err)
}
