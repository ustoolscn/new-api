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

func TestRouteOutageLifecycle(t *testing.T) {
	oldDB, oldCol := DB, commonGroupCol
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB, commonGroupCol = db, "`group`"
	t.Cleanup(func() { DB, commonGroupCol = oldDB, oldCol })
	require.NoError(t, db.AutoMigrate(&Channel{}, &Ability{}, &GroupRoute{}, &RouteSwitch{}))
	for id := 1; id <= 2; id++ {
		require.NoError(t, db.Create(&Channel{Id: id, Name: "demo", Status: common.ChannelStatusEnabled}).Error)
		for _, name := range []string{"live", "idle"} {
			require.NoError(t, db.Create(&Ability{Group: "g", ChannelId: id, Model: name, Enabled: true}).Error)
		}
	}
	require.NoError(t, db.Create(&GroupRoute{Name: "g", Revision: "rev", DecisionVersion: 1, Decisions: `{"idle":[1],"live":[1]}`}).Error)
	now := time.Now().Unix()
	bad := RouteHealth{Bad: true, BalanceLow: true, LastUserAt: now}
	good := RouteHealth{Ready: true, LastUserAt: now}
	load := func(first, second RouteHealth) *RouteState {
		t.Helper()
		var row GroupRoute
		require.NoError(t, db.Take(&row).Error)
		s := &RouteState{
			GroupRoute: row, refreshed: now,
			Policy:   RoutePolicy{Enabled: true, Auto: true, Email: true, RankOrder: []string{"priority"}},
			Rules:    map[int]RouteRule{1: {Priority: 10}, 2: {Priority: 1}},
			Health:   map[int]RouteHealth{1: first, 2: second},
			modelUse: map[int]map[string]int64{1: {"live": first.LastUserAt}, 2: {"live": second.LastUserAt}},
		}
		require.NoError(t, common.UnmarshalJsonStr(row.Decisions, &s.preferred))
		if row.DecisionSince != "" {
			require.NoError(t, common.UnmarshalJsonStr(row.DecisionSince, &s.since))
		}
		return s
	}
	publish := func(s *RouteState) RoutePublication {
		t.Helper()
		p, e := s.PublishRouteChanges(now)
		require.NoError(t, e)
		return p
	}
	// Even with no selection change, publish once for the live model. The
	// other model has identical pooled health, but no local request.
	s := load(bad, bad)
	peer := *s
	first := publish(s)
	require.Empty(t, first.Switches)
	require.Equal(t, []RouteAlert{{Model: "live", ChannelID: 1, Channel: "demo", Reason: "balance"}}, first.Alerts)
	require.Empty(t, publish(&peer).Alerts)
	history, err := RouteHistory("g")
	require.NoError(t, err)
	require.Empty(t, history)
	// Reload from the DB as a new master, even after the old cooldown elapsed.
	now += 3600
	assert.Empty(t, publish(load(bad, bad)).Alerts)
	assert.Empty(t, publish(load(bad, RouteHealth{})).Alerts)
	assert.Empty(t, publish(load(bad, bad)).Alerts)
	assert.NotEmpty(t, load(bad, bad).OpenOutages)
	// Recovery on a different channel must not be mailed as a fresh failure.
	recovered := publish(load(bad, good))
	assert.NotEmpty(t, recovered.Switches)
	assert.Empty(t, recovered.Alerts)
	assert.Empty(t, load(bad, good).OpenOutages)
	now += 10
	bad.LastUserAt = now
	again := publish(load(bad, bad))
	require.Len(t, again.Alerts, 1)
	assert.Equal(t, 2, again.Alerts[0].ChannelID)
	assert.Empty(t, again.Alerts[0].Selected)

	// All bindings disabled: no fake successful switch. Persist this outage
	// even after the model disappears from the preferred selection.
	assert.Empty(t, publish(load(good, good)).Alerts)
	now += 10
	good.LastUserAt = now
	require.NoError(t, db.Model(&Channel{}).Where("id IN ?", []int{1, 2}).Update("status", common.ChannelStatusAutoDisabled).Error)
	down := publish(load(good, good))
	require.Len(t, down.Alerts, 1)
	assert.Equal(t, "disabled", down.Alerts[0].Reason)
	assert.Empty(t, down.Alerts[0].Selected)
	assert.Empty(t, down.Switches)
	assert.Empty(t, publish(load(good, good)).Alerts)
	require.NoError(t, db.Model(&Channel{}).Where("id = ?", 1).Update("status", common.ChannelStatusEnabled).Error)
	assert.Empty(t, publish(load(good, good)).Alerts)
	assert.Empty(t, load(good, good).OpenOutages)
}

func TestRouteAlertRequiresFaultOnServingChannel(t *testing.T) {
	healthy := RouteHealth{Ready: true, LastUserAt: 20}
	bad := RouteHealth{Bad: true, RateBad: true, LastUserAt: 20}
	s := &RouteState{
		Policy:    RoutePolicy{Enabled: true, Auto: true, Email: true},
		preferred: map[string][]int{"m": {1, 2}}, since: map[string]int64{"m": 10},
		Health:   map[int]RouteHealth{1: healthy, 2: bad},
		modelUse: map[int]map[string]int64{1: {"m": 20}, 2: {"m": 20}},
	}
	members := map[int]RouteMember{
		1: {ID: 1, Enabled: true, Models: []string{"m"}},
		2: {ID: 2, Enabled: true, Models: []string{"m"}},
		3: {ID: 3, Enabled: true, Models: []string{"m"}},
	}
	selectHealthy := routeDecision{selected: []int{1, 3}, levels: map[int]int{1: 10, 2: 0, 3: 10}, changed: true}
	collect := func() []RouteAlert {
		p, err := newRouteAlertPlan("")
		require.NoError(t, err)
		p.observe(s, "m", members, selectHealthy, true, func([]int) string { return "#1 · #3" })
		return p.alerts
	}
	alerts := collect()
	require.Len(t, alerts, 1)
	assert.Equal(t, 2, alerts[0].ChannelID)
	s.Health[2] = healthy
	assert.Empty(t, collect(), "cost changes are silent")
	members[2] = RouteMember{ID: 2, Models: []string{"m"}}
	assert.Empty(t, collect(), "manual rotation is silent")
	members[2] = RouteMember{ID: 2, Models: []string{"m"}, autoDisabled: true}
	alerts = collect()
	require.Len(t, alerts, 1)
	assert.Equal(t, "disabled", alerts[0].Reason)
	s.since["m"] = 21
	assert.Empty(t, collect(), "activity from a previous tenure does not count")
}
