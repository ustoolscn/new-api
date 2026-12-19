package controller

import (
	"testing"

	"github.com/QuantumNous/new-api/model"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestBuildRouteAlertEmailIncludesChannelNamesSwitchTargetAndOmitsCache(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.Exec(`CREATE TABLE channels (id INTEGER PRIMARY KEY, name TEXT, status INTEGER, base_url TEXT)`).Error)
	require.NoError(t, db.Exec(`INSERT INTO channels (id, name, status, base_url) VALUES (10, '主渠道-华东专线', 1, 'https://a.example.com'), (20, '备用渠道-美西直连', 1, 'https://b.example.com')`).Error)
	oldDB := model.DB
	t.Cleanup(func() { model.DB = oldDB })
	model.DB = db

	ttftBad := int64(8200)
	ttftGood := int64(640)
	balLow := 2.5
	balGood := 120.0
	cacheRate := 68.42
	s := &model.RouteState{
		GroupRoute: model.GroupRoute{Name: "claude-pro"},
		Policy: model.RoutePolicy{
			Auto:    true,
			Email:   true,
			Window:  10,
			Success: 95,
			Latency: 3000,
			Rules: []model.RouteRule{
				{ID: 10, Priority: 10, Weight: 5, BalanceFloor: 10, BalanceSource: "newapi"},
				{ID: 20, Priority: 5, Weight: 5, BalanceFloor: 10, BalanceSource: "newapi"},
			},
		},
		Overall: model.RouteHealth{Rate: 88.5, TTFT: &ttftBad, Bad: true},
		Health: map[int]model.RouteHealth{
			10: {
				Bad:          true,
				RateBad:      true,
				LatencyBad:   true,
				BalanceLow:   true,
				Rate:         72.0,
				TTFT:         &ttftBad,
				TTFTSamples:  18,
				Balance:      &balLow,
				BalanceUnit:  "USD",
				CacheHitRate: &cacheRate,
				Users:        20,
				Probes:       5,
			},
			20: {
				Rate:        99.5,
				TTFT:        &ttftGood,
				TTFTSamples: 25,
				Balance:     &balGood,
				BalanceUnit: "USD",
			},
		},
	}

	switches := []model.RouteSwitch{{
		RouteGroup:    "claude-pro",
		Models:        "claude-sonnet-4-6, claude-opus-4-6",
		Previous:      "#10 主渠道-华东专线",
		Selected:      "#20 备用渠道-美西直连",
		Reason:        "balance",
		HealthRelated: true,
	}}

	subject, body := buildRouteAlertEmail(s, "switch", nil, switches)
	assert.Contains(t, subject, "claude-pro")
	assert.Contains(t, subject, "#10 主渠道-华东专线")
	assert.Contains(t, subject, "#20 备用渠道-美西直连")
	assert.Contains(t, subject, "余额低于预警下限")
	assert.Contains(t, body, `data-email-card="v2"`)
	assert.Contains(t, body, "#10 主渠道-华东专线")
	assert.Contains(t, body, "#20 备用渠道-美西直连")
	assert.Contains(t, body, "$2.5 USD")
	assert.Contains(t, body, "8200 ms")
	assert.Contains(t, body, "640 ms")
	assert.NotContains(t, body, "68.42%")
	assert.NotContains(t, body, "缓存")
}

func TestBuildBalanceAlertEmailDetails(t *testing.T) {
	mins := 14.5
	subject, body := buildBalanceAlertEmail([]routeBalanceAlertItem{{
		ChannelID:        33,
		ChannelName:      "官方直连-美西池",
		BalanceUSD:       4.25,
		RawAmount:        29.75,
		RawUnit:          "CNY",
		FloorUSD:         20,
		EstimatedMinutes: &mins,
		Source:           "newapi",
		Groups:           []string{"default", "vip-gpt"},
		RouteTakeover:    "分组「vip-gpt」已自动转至 #44 备用高速池",
		Kind:             "lifetime",
	}})
	assert.Contains(t, subject, "#33 官方直连-美西池")
	assert.Contains(t, subject, "4.25")
	assert.Contains(t, subject, "14.5 分钟")
	assert.Contains(t, body, "#33 官方直连-美西池")
	assert.Contains(t, body, "¥29.75 CNY")
	assert.Contains(t, body, "$4.25 USD")
	assert.Contains(t, body, "预警下限：$20 USD")
	assert.Contains(t, body, "#44 备用高速池")
}
