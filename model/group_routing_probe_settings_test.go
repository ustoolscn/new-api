package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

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
