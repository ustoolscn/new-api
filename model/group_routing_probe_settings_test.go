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
