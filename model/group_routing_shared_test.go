package model

import (
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestSharedRoutingCosts(t *testing.T) {
	old, col := DB, commonGroupCol
	t.Cleanup(func() { DB, commonGroupCol = old, col })
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB, commonGroupCol = db, "`group`"
	require.NoError(t, db.AutoMigrate(&Channel{}, &Ability{}, &GroupRoute{}, &RouteChannelSettings{}))
	require.NoError(t, db.Create(&Channel{Id: 42}).Error)
	for _, group := range []string{"a", "b", "c"} {
		require.NoError(t, db.Create(&Ability{ChannelId: 42, Group: group, Model: "chat"}).Error)
	}
	require.NoError(t, db.Create(&GroupRoute{Name: "a", Revision: "old-a", Config: `{"window":5,"interval":1,"minimum":3,"latency":3000,"success":95,"rules":[{"id":42,"priority":7,"cost":0.2}]}`}).Error)
	require.NoError(t, db.Create(&GroupRoute{Name: "b", Revision: "old-b", Config: `{"window":5,"interval":1,"minimum":3,"latency":3000,"success":95,"rules":[{"id":42,"priority":8,"cost":0.5}]}`}).Error)
	a, rev, err := LoadGroupPolicyVersion("a")
	require.NoError(t, err)
	require.Equal(t, 0.5, *a.Rules[0].Cost)
	_, stale, m, err := RouteEditor("c")
	require.NoError(t, err)
	require.Equal(t, 0.5, *m[0].Cost)
	zero := 0.0
	a.Rules[0].Cost = &zero
	require.NoError(t, SaveGroupRule("a", a.Rules[0], rev, true))
	require.ErrorIs(t, SaveGroupRule("c", RouteRule{ID: 42}, stale, true), ErrRouteChanged)
	b, rev, err := LoadGroupPolicyVersion("b")
	require.NoError(t, err)
	require.Equal(t, 8, b.Rules[0].Priority)
	require.Equal(t, 0.0, *b.Rules[0].Cost)
	b.Rules[0].Cost = nil
	require.NoError(t, SaveGroupPolicyVersion("b", b, &rev))
	a, err = LoadGroupPolicy("a")
	require.NoError(t, err)
	require.Nil(t, a.Rules[0].Cost)
	require.Equal(t, 7, a.Rules[0].Priority)
}

func TestSharedRoutingSignals(t *testing.T) {
	old, pending := DB, pendingRoutes
	t.Cleanup(func() { DB, pendingRoutes = old, pending })
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB, pendingRoutes = db, map[routeKey][]RouteDelta{}
	require.NoError(t, db.AutoMigrate(&RouteDelta{}, &RouteProbeLease{}))
	policy := RoutePolicy{Window: 5, Interval: 1, Minimum: 1, Success: 80, Latency: 3000, IQ: true, IQInterval: 1, IQMinimum: 1, Question: "q", Keywords: "yes", Rules: []RouteRule{{ID: 42, Model: "chat"}}}
	state := func(group, model, question string) *RouteState {
		p := policy
		p.Question = question
		p.Rules = []RouteRule{{ID: 42, Model: model}}
		s, e := evaluateRoute(GroupRoute{Name: group, SampleRevision: group}, p, time.Now().Unix())
		require.NoError(t, e)
		return s
	}
	a := state("a", "chat", "q")
	ObserveRouteUser("a", 42, true, 100, true, RouteSample{UserID: 7, Input: 100, Cached: 90})
	ObserveRouteImage("a", 42, false, 100)
	a.Observe(42, true, true, 120, true)
	require.NoError(t, a.ObserveIQ(42, true, 130, true, "pass"))
	require.NoError(t, FlushRoutes())
	b := state("b", "chat", "q")
	h := b.Health[42]
	require.Zero(t, h.Users)
	require.Zero(t, h.LastUserAt)
	require.EqualValues(t, 1, h.ChannelUsers)
	require.EqualValues(t, 2, h.Probes)
	require.EqualValues(t, 1, h.IQPassed)
	require.Equal(t, 90.0, *h.CacheHitRate)
	require.True(t, h.Ready)
	require.EqualValues(t, 3, h.History[0].Total)
	other := state("b", "other", "q")
	require.Zero(t, other.Health[42].Probes)
	require.Zero(t, other.Health[42].IQCount)
	different := state("b", "chat", "different")
	require.Zero(t, different.Health[42].IQCount)
	now := time.Now().Unix()
	claim := func(s *RouteState, iq bool, at int64) func() {
		release, e := s.ClaimProbe(42, iq, at, 90*time.Second)
		require.NoError(t, e)
		return release
	}
	end := claim(a, false, now)
	require.NotNil(t, end)
	require.Nil(t, claim(b, false, now+60))
	end()
	require.Nil(t, claim(b, false, now+59))
	require.NotNil(t, claim(b, false, now+60))
	require.NotNil(t, claim(other, false, now))
	require.NotNil(t, claim(a, true, now))
	require.Nil(t, claim(b, true, now))
	require.NotNil(t, claim(different, true, now))
}

func TestSharedChannelBalanceAcrossActiveAndPassiveGroups(t *testing.T) {
	old, col, table, costs, monitored := DB, commonGroupCol, routes.Load(), channelCosts.Load(), monitoredChannels.Load()
	t.Cleanup(func() {
		DB, commonGroupCol = old, col
		routes.Store(table)
		channelCosts.Store(costs)
		monitoredChannels.Store(monitored)
	})
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB, commonGroupCol = db, "`group`"
	routes.Store(nil)
	require.NoError(t, db.AutoMigrate(&Channel{}, &Ability{}, &GroupRoute{}, &RouteChannelSettings{}, &RouteDelta{}, &RouteActivity{}, &RouteBalance{}))
	require.NoError(t, db.Create(&Channel{Id: 42, Status: 1}).Error)
	for _, group := range []string{"a", "b", "passive"} {
		require.NoError(t, db.Create(&Ability{ChannelId: 42, Group: group, Model: "chat", Enabled: true}).Error)
	}
	// Cost-only installations still have group-local balance settings.
	cost := 0.35
	require.NoError(t, db.Create(&RouteChannelSettings{ChannelID: 42, Cost: &cost}).Error)
	for _, g := range []GroupRoute{
		{Name: "b", Revision: "b1", Config: `{"enabled":true,"window":10,"interval":1,"minimum":3,"latency":3000,"success":95,"rules":[{"id":42,"priority":8,"balance_source":"newapi","balance_currency":"USD","balance_floor":11}]}`},
		{Name: "a", Revision: "a1", Config: `{"enabled":true,"window":5,"interval":1,"minimum":3,"latency":3000,"success":95,"rules":[{"id":42,"priority":7,"balance_source":"billing","balance_currency":"CNY","balance_floor":5}]}`},
	} {
		require.NoError(t, db.Create(&g).Error)
	}
	now := time.Now().Unix()
	for i, amount := range []float64{84, 70} {
		at := now - int64(1-i)*RouteBalanceInterval
		ok, e := ClaimRouteBalance(42, "billing", at)
		require.NoError(t, e)
		require.True(t, ok)
		require.NoError(t, StoreRouteBalance(42, "billing", at, amount, "upstream", true))
	}
	_, err = RefreshRoutes()
	require.NoError(t, err)
	for _, group := range []string{"a", "b"} {
		state := CurrentRoute(group)
		require.Equal(t, "billing", state.Rules[42].BalanceSource)
		require.Equal(t, 10.0, *state.Health[42].Balance)
		require.True(t, state.Health[42].BalanceLow)
		require.Equal(t, 1500.0, *state.Health[42].BalanceSeconds)
	}
	_, rev, m, err := RouteEditor("passive")
	require.NoError(t, err)
	require.Equal(t, "CNY", m[0].BalanceCurrency)
	require.Equal(t, 11.0, m[0].BalanceFloor)
	health, err := PassiveRouteHealth("passive", 5, m)
	require.NoError(t, err)
	require.Equal(t, 10.0, *health[42].Balance)
	rows, err := RouteOverview()
	require.NoError(t, err)
	require.Len(t, rows, 3)
	for _, r := range rows {
		require.Equal(t, "billing", r.BalanceSource)
		require.Equal(t, 11.0, r.BalanceFloor)
		require.Equal(t, 10.0, *r.Health.Balance)
		require.Equal(t, now, r.Health.BalanceAt)
		require.Equal(t, cost, *r.Cost)
	}
	// A delayed poll from an expired lease must not overwrite the balance.
	require.NoError(t, StoreRouteBalance(42, "billing", now-RouteBalanceInterval, 0, "USD", true))
	var stored RouteBalance
	require.NoError(t, db.Where("channel_id = ?", 42).Take(&stored).Error)
	require.Equal(t, now, stored.CheckedAt)
	require.Equal(t, 70.0, stored.Amount)
	b, stale, err := LoadGroupPolicyVersion("b")
	require.NoError(t, err)
	rule := RouteRule{ID: 42, Cost: &cost, BalanceSource: "billing", BalanceCurrency: "USD", BalanceFloor: 8}
	require.ErrorIs(t, SaveGroupRule("passive", rule, rev, false), ErrRouteOperate)
	require.NoError(t, SaveGroupRule("passive", rule, rev, true))
	// The editor may open on a node which has not refreshed its selector yet.
	_, _, freshMembers, err := RouteEditor("a")
	require.NoError(t, err)
	displayed, err := CurrentRoute("a").DisplayMemberHealth(freshMembers)
	require.NoError(t, err)
	require.Equal(t, 70.0, *displayed[42].Balance)
	require.False(t, displayed[42].BalanceLow)
	require.False(t, displayed[42].Bad)
	require.True(t, CurrentRoute("a").Health[42].BalanceLow)
	require.ErrorIs(t, SaveGroupPolicyVersion("b", b, &stale), ErrRouteChanged)
	_, err = RefreshRoutes()
	require.NoError(t, err)
	for _, group := range []string{"a", "b"} {
		h := CurrentRoute(group).Health[42]
		require.Equal(t, 70.0, *h.Balance)
		require.False(t, h.BalanceLow)
	}
	b, rev, err = LoadGroupPolicyVersion("b")
	require.NoError(t, err)
	require.Equal(t, 8, b.Rules[0].Priority)
	b.Rules[0].BalanceSource = "sub2api"
	require.NoError(t, SaveGroupPolicyVersion("b", b, &rev))
	_, err = RefreshRoutes()
	require.NoError(t, err)
	require.Nil(t, CurrentRoute("a").Health[42].Balance, "old provider amount must not leak")
	_, rev, _, err = RouteEditor("passive")
	require.NoError(t, err)
	rule.BalanceSource = ""
	require.ErrorIs(t, SaveGroupRule("passive", rule, rev, false), ErrRouteOperate)
	require.NoError(t, SaveGroupRule("passive", rule, rev, true))
	_, err = RefreshRoutes()
	require.NoError(t, err)
	require.Empty(t, CurrentRoute("b").Rules[42].BalanceSource)
}
