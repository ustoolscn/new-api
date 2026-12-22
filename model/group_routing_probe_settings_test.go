package model

import (
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestNewChannelJoinsLiveGroupsWithoutSavingPolicy(t *testing.T) {
	db := setupStrategyTestDB(t)
	oldCosts, oldMonitored := channelCosts.Load(), monitoredChannels.Load()
	t.Cleanup(func() {
		channelCosts.Store(oldCosts)
		monitoredChannels.Store(oldMonitored)
	})
	priority, weight := int64(17), uint(8)
	original := Channel{Id: 1, Name: "original", Group: "managed", Models: "chat", Status: common.ChannelStatusEnabled, Priority: &priority, Weight: &weight}
	require.NoError(t, original.Insert())
	strategy, err := SaveRouteStrategy(RouteStrategy{
		Name: "IQ gate", Settings: RoutePolicy{Ranking: "cost", Window: 5, Minimum: 1, Success: 90, Latency: 5000, IQ: true, IQMinimum: 2, IQSuccess: 80},
	})
	require.NoError(t, err)
	require.NoError(t, SaveGroupPolicyPreservingChannels("managed", RoutePolicy{
		Enabled: true, Auto: true, StrategyID: strategy.ID,
		Rules: []RouteRule{{ID: 1, Priority: 0, Weight: 0}},
	}, nil, false))
	var before GroupRoute
	require.NoError(t, db.First(&before).Error)
	_, err = RefreshRoutes()
	require.NoError(t, err)
	require.Len(t, CurrentRoute("managed").Rules, 1)

	ch := Channel{Id: 405, Name: "added", Group: "managed,passive", Models: "chat,code", Status: common.ChannelStatusEnabled, Priority: &priority, Weight: &weight}
	require.NoError(t, ch.Insert())
	cost := 0.4
	req := ChannelProbeUpdateRequest{Cost: &cost, ProbeModel: "chat", ProbeInterval: 3, IQEnabled: true, IQInterval: 1, IQQuestion: "6 * 7?", IQKeywords: "42"}
	require.NoError(t, SaveChannelProbeSettings(ch.Id, req, true))
	// Include an earlier answer outside the decision window for the history strip.
	now := time.Now().Unix()
	require.NoError(t, db.Create(&RouteDelta{
		ChannelID: ch.Id, Stamp: now - 900, IQAt: now - 900, IQVerdict: "pass", IQKey: ChannelIQKey(req.IQQuestion, req.IQKeywords, req.ProbeModel),
	}).Error)
	for _, verdict := range []string{"pass", "fail"} {
		require.NoError(t, ObserveChannelIQ(ch.Id, req.ProbeModel, req.IQQuestion, req.IQKeywords, true, 90, true, verdict))
	}
	states, err := RefreshRoutes()
	require.NoError(t, err)
	require.Len(t, states, 1)
	s := CurrentRoute("managed")
	require.NotNil(t, s)
	require.Nil(t, CurrentRoute("passive"))
	require.Len(t, s.Policy.Rules, 2)
	require.Zero(t, s.Rules[1].Priority)
	require.Zero(t, s.Rules[1].Weight)
	require.Equal(t, 17, s.Rules[ch.Id].Priority)
	require.Equal(t, 8, s.Rules[ch.Id].Weight)
	require.Equal(t, req.Cost, s.Rules[ch.Id].Cost)
	require.True(t, s.Rules[ch.Id].IQEnabled)
	require.True(t, s.ModelHealth(ch.Id, "code").IQBad)
	require.False(t, s.ModelHealth(ch.Id, "chat").Ready)
	schedules, err := LoadChannelProbeSchedules(states)
	require.NoError(t, err)
	require.Len(t, schedules, 1)
	require.Equal(t, ch.Id, schedules[0].ChannelID)

	rows, err := RouteOverview()
	require.NoError(t, err)
	require.Len(t, rows, 3)
	for _, row := range rows {
		if row.ID != ch.Id {
			continue
		}
		managed := row.Group == "managed"
		require.Equal(t, managed, row.Managed)
		require.Equal(t, managed, row.Auto)
		require.Equal(t, managed, row.Health.IQBad)
		require.Equal(t, 2, row.Health.IQCount)
		require.Equal(t, 1, row.Health.IQPassed)
		require.Equal(t, "fail", row.Health.IQVerdict)
		require.Len(t, row.Health.IQHistory, 3)
		require.Equal(t, "pass", row.Health.IQHistory[2].Verdict)
		samples, err := RouteSamples(row.Group, ch.Id, now-60, time.Now().Unix(), 0)
		require.NoError(t, err)
		require.Len(t, samples.Items, 2)
	}
	p, _, members, err := RouteEditor("passive")
	require.NoError(t, err)
	require.False(t, p.Enabled)
	h, err := PassiveRouteHealth("passive", p.Window, members)
	require.NoError(t, err)
	require.Len(t, h[ch.Id].IQHistory, 3)
	require.False(t, h[ch.Id].Bad)
	unbound, err := RouteSamples("unrelated", ch.Id, now-60, time.Now().Unix(), 0)
	require.NoError(t, err)
	require.Empty(t, unbound.Items)

	p, rev, members, err := RouteEditor("managed")
	require.NoError(t, err)
	require.Len(t, members, 2)
	require.Equal(t, s.Policy.Rules, p.Rules)
	var after GroupRoute
	require.NoError(t, db.First(&after).Error)
	require.Equal(t, before, after, "membership refresh must not write group configuration or reset samples")
	require.NoError(t, SaveGroupRulePreservingChannel("managed", RouteRule{ID: ch.Id, Priority: 42, Weight: 2}, rev, false))
	_, err = RefreshRoutes()
	require.NoError(t, err)
	require.Equal(t, 42, CurrentRoute("managed").Rules[ch.Id].Priority)
	require.Equal(t, 2, CurrentRoute("managed").Health[ch.Id].IQCount)

	ch.Group = "passive"
	require.NoError(t, ch.UpdateAbilities(nil))
	_, err = RefreshRoutes()
	require.NoError(t, err)
	require.NotContains(t, CurrentRoute("managed").Rules, ch.Id)
	require.NotContains(t, CurrentRoute("managed").Health, ch.Id)
}

func TestJoinedChannelKeepsDisabledSchedules(t *testing.T) {
	db := setupStrategyTestDB(t)
	ch := Channel{Id: 5, Group: "legacy", Models: "chat", Status: common.ChannelStatusEnabled}
	require.NoError(t, ch.Insert())
	require.NoError(t, db.Create(&RouteChannelSettings{ChannelID: ch.Id, ProbeConfigured: true, ProbeModel: "chat"}).Error)
	p := RoutePolicy{Enabled: true, Auto: true, Interval: 1, IQ: true, Question: "old", Keywords: "old"}
	members, err := RouteMembers(ch.Group)
	require.NoError(t, err)
	p.bindMembers(members)
	settings, err := readRouteSettings(db, nil)
	require.NoError(t, err)
	settings.apply(p)
	require.Len(t, p.Rules, 1)
	s := &RouteState{Policy: p, Rules: map[int]RouteRule{ch.Id: p.Rules[0]}}
	require.False(t, s.channelIQConfigured(ch.Id))
	schedules, err := LoadChannelProbeSchedules([]*RouteState{s})
	require.NoError(t, err)
	require.Empty(t, schedules)
}

func TestChannelProbeSettingsUnifiedAcrossGroups(t *testing.T) {
	db, err := gorm.Open(sqlite.Open("file:channel_probe_unified?mode=memory&cache=shared"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&Channel{}, &Ability{}, &GroupRoute{}, &RouteChannelSettings{}, &RouteDelta{}, &RouteBalance{}, &RouteActivity{}))

	oldDB, oldCol := DB, commonGroupCol
	DB, commonGroupCol = db, "`group`"
	t.Cleanup(func() { DB, commonGroupCol = oldDB, oldCol })

	ch := Channel{
		Id:     11,
		Name:   "Unified Probe Channel",
		Status: common.ChannelStatusEnabled,
		Models: "claude-sonnet-4-6,gpt-5",
		Group:  "default,pro",
	}
	require.NoError(t, db.Create(&ch).Error)
	require.NoError(t, db.Create(&GroupRoute{
		Name:   "default",
		Config: `{"enabled":true,"auto":true,"rules":[{"id":11,"priority":100,"weight":10,"model":"gpt-5"}]}`,
	}).Error)
	require.NoError(t, db.Create(&GroupRoute{
		Name:   "pro",
		Config: `{"enabled":true,"auto":false,"rules":[{"id":11,"priority":80,"weight":5,"model":""}]}`,
	}).Error)

	// Without operate permission, enabling probe model / balance must fail.
	cost := 0.72
	err = SaveChannelProbeSettings(11, ChannelProbeUpdateRequest{
		Cost:            &cost,
		ProbeModel:      "claude-sonnet-4-6",
		ProbeImage:      false,
		BalanceSource:   "newapi",
		BalanceCurrency: "USD",
		BalanceFloor:    20,
	}, false)
	require.ErrorIs(t, err, ErrRouteOperate)

	// With operate permission, updates route_channel_costs and propagates to both groups.
	err = SaveChannelProbeSettings(11, ChannelProbeUpdateRequest{
		Cost:            &cost,
		ProbeModel:      "claude-sonnet-4-6",
		ProbeImage:      false,
		BalanceSource:   "newapi",
		BalanceCurrency: "USD",
		BalanceFloor:    20,
	}, true)
	require.NoError(t, err)

	snap, err := GetChannelProbeSettings(11)
	require.NoError(t, err)
	require.Equal(t, "claude-sonnet-4-6", snap.ProbeModel)
	require.Equal(t, "newapi", snap.BalanceSource)
	require.InDelta(t, 0.72, *snap.Cost, 1e-9)

	for _, groupName := range []string{"default", "pro"} {
		var row GroupRoute
		require.NoError(t, db.Where("name = ?", groupName).First(&row).Error)
		var p RoutePolicy
		require.NoError(t, common.UnmarshalJsonStr(row.Config, &p))
		require.Len(t, p.Rules, 1)
		require.Equal(t, "claude-sonnet-4-6", p.Rules[0].Model)
		require.Equal(t, "newapi", p.Rules[0].BalanceSource)
		require.NotNil(t, p.Rules[0].Cost)
		require.InDelta(t, 0.72, *p.Rules[0].Cost, 1e-9)
	}
}

func TestChannelOwnedIQOverridesStrategyAndPreservesOnGroupSave(t *testing.T) {
	db := setupStrategyTestDB(t)
	oldPending := pendingRoutes
	pendingRoutes = map[routeKey][]RouteDelta{}
	t.Cleanup(func() { pendingRoutes = oldPending })

	ch := Channel{
		Id:     21,
		Name:   "Channel IQ Owner",
		Status: common.ChannelStatusEnabled,
		Models: "gpt-5,claude-sonnet-4-6",
		Group:  "gated,ungated",
	}
	require.NoError(t, db.Create(&ch).Error)
	for _, grp := range []string{"gated", "ungated"} {
		require.NoError(t, db.Create(&Ability{ChannelId: 21, Group: grp, Model: "gpt-5", Enabled: true}).Error)
	}

	// Create two strategies: one enforces IQ thresholds (with legacy dummy question), one does not.
	stratGated, err := SaveRouteStrategy(RouteStrategy{
		Name: "iq-gated",
		Settings: RoutePolicy{
			Ranking:    "cost",
			Window:     10,
			Minimum:    1,
			Success:    90,
			Latency:    5000,
			IQ:         true,
			IQMinimum:  2,
			IQSuccess:  80,
			IQInterval: 99,
			Question:   "stale strategy prompt",
			Keywords:   "STALE",
		},
	})
	require.NoError(t, err)
	stratUngated, err := SaveRouteStrategy(RouteStrategy{
		Name: "iq-ungated",
		Settings: RoutePolicy{
			Ranking: "cost",
			Window:  10,
			Minimum: 1,
			Success: 90,
			Latency: 5000,
			IQ:      false,
		},
	})
	require.NoError(t, err)

	// Configure channel-owned probe & IQ settings (single source of truth).
	cost := 0.55
	require.NoError(t, SaveChannelProbeSettings(21, ChannelProbeUpdateRequest{
		Cost:            &cost,
		ProbeModel:      "gpt-5",
		ProbeInterval:   3,
		AutoRecover:     true,
		IQEnabled:       true,
		IQInterval:      2,
		IQQuestion:      "What is 6*7? Reply only 42#",
		IQKeywords:      "42#",
		BalanceSource:   "newapi",
		BalanceCurrency: "USD",
		BalanceFloor:    15,
	}, true))

	// Save both groups preserving channel-owned settings.
	require.NoError(t, SaveGroupPolicyPreservingChannels("gated", RoutePolicy{
		Enabled:    true,
		Auto:       true,
		StrategyID: stratGated.ID,
		Rules:      []RouteRule{{ID: 21, Priority: 50, Weight: 10}},
	}, nil, false))
	require.NoError(t, SaveGroupPolicyPreservingChannels("ungated", RoutePolicy{
		Enabled:    true,
		Auto:       true,
		StrategyID: stratUngated.ID,
		Rules:      []RouteRule{{ID: 21, Priority: 30, Weight: 5}},
	}, nil, false))

	// Verify channel-owned config was not clobbered by group saves and is authoritative after RefreshRoutes.
	_, err = RefreshRoutes()
	require.NoError(t, err)
	sGated := CurrentRoute("gated")
	require.NotNil(t, sGated)
	require.Equal(t, "gpt-5", sGated.Rules[21].Model)
	require.Equal(t, 3, sGated.Rules[21].ProbeInterval)
	require.True(t, sGated.Rules[21].IQEnabled)
	require.Equal(t, 2, sGated.Rules[21].IQInterval)
	require.Equal(t, "What is 6*7? Reply only 42#", sGated.Rules[21].IQQuestion)
	require.Equal(t, "42#", sGated.Rules[21].IQKeywords)
	require.Equal(t, ChannelIQKey("What is 6*7? Reply only 42#", "42#", "gpt-5"), sGated.iqKey(21))

	// Record channel-level IQ results (1 pass, 1 fail -> 50% pass rate, latest fail).
	require.NoError(t, ObserveChannelIQ(21, "gpt-5", "What is 6*7? Reply only 42#", "42#", true, 120, true, "pass"))
	require.NoError(t, ObserveChannelIQ(21, "gpt-5", "What is 6*7? Reply only 42#", "42#", true, 140, true, "fail"))

	_, err = RefreshRoutes()
	require.NoError(t, err)
	hGated := CurrentRoute("gated").Health[21]
	require.Equal(t, 2, hGated.IQCount)
	require.Equal(t, 1, hGated.IQPassed)
	require.True(t, hGated.IQBad)
	require.True(t, hGated.Bad)

	hUngated := CurrentRoute("ungated").Health[21]
	require.Equal(t, 2, hUngated.IQCount)
	require.Equal(t, 1, hUngated.IQPassed)
	require.False(t, hUngated.IQBad)
	require.False(t, hUngated.Bad)

	// Updating only group priority/weight via SaveGroupRulePreservingChannel keeps channel cost/balance/probe untouched.
	_, rev, members, err := RouteEditor("gated")
	require.NoError(t, err)
	require.Len(t, members, 1)
	require.Equal(t, "gpt-5", members[0].ProbeModel)
	require.Equal(t, 3, members[0].ProbeInterval)
	require.True(t, members[0].IQEnabled)
	require.Equal(t, "What is 6*7? Reply only 42#", members[0].IQQuestion)

	require.NoError(t, SaveGroupRulePreservingChannel("gated", RouteRule{ID: 21, Priority: 99, Weight: 25}, rev, false))
	snap, err := GetChannelProbeSettings(21)
	require.NoError(t, err)
	require.Equal(t, "gpt-5", snap.ProbeModel)
	require.Equal(t, "newapi", snap.BalanceSource)
	require.InDelta(t, 0.55, *snap.Cost, 1e-9)
	require.Equal(t, "What is 6*7? Reply only 42#", snap.IQQuestion)

	pAfter, err := LoadGroupPolicy("gated")
	require.NoError(t, err)
	require.Equal(t, 99, pAfter.Rules[0].Priority)
	require.Equal(t, 25, pAfter.Rules[0].Weight)
}

func TestMigrateLegacyChannelProbeSettingsIdempotent(t *testing.T) {
	db := setupStrategyTestDB(t)
	require.NoError(t, db.Create(&Channel{Id: 31, Name: "Legacy Ch", Status: common.ChannelStatusEnabled, Models: "gpt-5", Group: "g1"}).Error)
	require.NoError(t, db.Create(&Channel{Id: 32, Name: "Already Configured Ch", Status: common.ChannelStatusEnabled, Models: "gpt-5", Group: "g1"}).Error)

	// Channel 32 already has channel-owned config; migration must NOT overwrite it.
	require.NoError(t, db.Create(&RouteChannelSettings{
		ChannelID:       32,
		ProbeConfigured: true,
		ProbeModel:      "gpt-5",
		ProbeInterval:   7,
		IQEnabled:       true,
		IQInterval:      10,
		IQQuestion:      "keep me",
		IQKeywords:      "KEEP",
	}).Error)

	legacyStrat, err := SaveRouteStrategy(RouteStrategy{
		Name: "legacy-strat",
		Settings: RoutePolicy{
			Ranking:    "cost",
			Interval:   4,
			Window:     10,
			Minimum:    3,
			Success:    95,
			Latency:    3000,
			IQ:         true,
			IQInterval: 6,
			Question:   "legacy prompt",
			Keywords:   "OK",
		},
	})
	require.NoError(t, err)

	raw, err := common.Marshal(RoutePolicy{
		Enabled:    true,
		Auto:       true,
		StrategyID: legacyStrat.ID,
		Rules: []RouteRule{
			{ID: 31, Model: "gpt-5", Priority: 10, Weight: 1},
			{ID: 32, Model: "gpt-5", Priority: 10, Weight: 1},
		},
	})
	require.NoError(t, err)
	require.NoError(t, db.Create(&GroupRoute{Name: "g1", Revision: "r1", Config: string(raw)}).Error)

	require.NoError(t, MigrateLegacyChannelProbeSettings())

	var c31, c32 RouteChannelSettings
	require.NoError(t, db.Where("channel_id = ?", 31).First(&c31).Error)
	require.True(t, c31.ProbeConfigured)
	require.Equal(t, "gpt-5", c31.ProbeModel)
	require.Equal(t, 4, c31.ProbeInterval)
	require.True(t, c31.AutoRecover)
	require.True(t, c31.IQEnabled)
	require.Equal(t, 6, c31.IQInterval)
	require.Equal(t, "legacy prompt", c31.IQQuestion)
	require.Equal(t, "OK", c31.IQKeywords)

	require.NoError(t, db.Where("channel_id = ?", 32).First(&c32).Error)
	require.Equal(t, 7, c32.ProbeInterval)
	require.Equal(t, "keep me", c32.IQQuestion)
}
