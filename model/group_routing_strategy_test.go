package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestRouteStrategyLibrary(t *testing.T) {
	old := DB
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB = db
	t.Cleanup(func() { DB = old })
	require.NoError(t, db.AutoMigrate(&GroupRoute{}, &RouteStrategy{}))
	// Strategies can exist before any channel or group is configured.
	settings := RoutePolicy{Ranking: "cost", Interval: 1, Window: 10, Minimum: 3, Success: 95, Latency: 7500, IQ: true, IQInterval: 2, Question: "q", Keywords: "9#"}
	initial := RouteStrategy{Name: "cost first", Settings: settings}
	saved, err := SaveRouteStrategy(initial)
	require.NoError(t, err)
	require.Positive(t, saved.ID)
	require.NotEmpty(t, saved.Revision)
	_, err = SaveRouteStrategy(initial)
	assert.ErrorIs(t, err, ErrStrategyNameTaken)
	library, err := LoadRouteStrategies(false)
	require.NoError(t, err)
	require.Len(t, library.Items, 1)
	assert.Equal(t, settings, library.Items[0].Settings)
	assert.Empty(t, library.Sources)

	// A group applies a snapshot. The library never owns its switches,
	// member configuration, health history or held decisions.
	policy := RoutePolicy{Enabled: true, Auto: true, Email: true, Rules: []RouteRule{{ID: 9, Model: "model", Weight: 3}}, ActivePreset: saved.Name,
		Presets: []RoutePreset{{Name: saved.Name, Settings: saved.Settings}}}
	require.NoError(t, policy.resolvePreset())
	assert.True(t, policy.Enabled && policy.Auto && policy.Email)
	assert.Equal(t, 3, policy.Rules[0].Weight)
	assert.Equal(t, settings.Latency, policy.Latency)
	raw, err := common.Marshal(policy)
	require.NoError(t, err)
	group := GroupRoute{Name: "group A", Config: string(raw), Revision: "live", SampleRevision: "rolling", Decisions: "held"}
	require.NoError(t, DB.Create(&group).Error)
	library, err = LoadRouteStrategies(true)
	require.NoError(t, err)
	require.Len(t, library.Sources, 2)
	assert.Equal(t, RouteStrategySource{Group: group.Name, RoutePreset: RoutePreset{Settings: settings}}, library.Sources[0])
	assert.Equal(t, RouteStrategySource{Group: group.Name, RoutePreset: policy.Presets[0]}, library.Sources[1])
	edit := saved
	edit.Name, edit.Settings.RankOrder = "ordered", []string{"latency", "cost", "cache"}
	updated, err := SaveRouteStrategy(edit)
	require.NoError(t, err)
	assert.NotEqual(t, saved.Revision, updated.Revision)
	_, err = SaveRouteStrategy(saved)
	assert.ErrorIs(t, err, ErrStrategyChanged)
	assert.ErrorIs(t, DeleteRouteStrategy(saved.ID, saved.Revision), ErrStrategyChanged)
	library, err = LoadRouteStrategies(false)
	require.NoError(t, err)
	require.Len(t, library.Items, 1)
	assert.Equal(t, "latency", library.Items[0].Settings.Ranking)
	assert.Equal(t, []string{"latency", "cost"}, library.Items[0].Settings.RankOrder)
	assert.Equal(t, []string{"latency", "cost", "cache"}, edit.Settings.RankOrder)
	assert.Empty(t, library.Sources)
	require.NoError(t, DeleteRouteStrategy(updated.ID, updated.Revision))
	library, err = LoadRouteStrategies(true)
	require.NoError(t, err)
	assert.Empty(t, library.Items)
	var current GroupRoute
	require.NoError(t, DB.First(&current).Error)
	assert.Equal(t, group, current)
}

func TestRouteStrategyRejectsInvalidOrGroupSpecificSettings(t *testing.T) {
	for _, change := range []func(*RoutePolicy){
		func(p *RoutePolicy) { p.Auto = true },
		func(p *RoutePolicy) { p.Enabled = true },
		func(p *RoutePolicy) { p.Email = true },
		func(p *RoutePolicy) { p.Rules = []RouteRule{{ID: 7}} },
		func(p *RoutePolicy) { p.Presets = []RoutePreset{{Name: "nested"}} },
		func(p *RoutePolicy) { p.ActivePreset = "nested" },
		func(p *RoutePolicy) { p.Window = 0 },
		func(p *RoutePolicy) { p.IQ = true },
		func(p *RoutePolicy) { p.RankOrder = []string{} },
		func(p *RoutePolicy) { p.RankOrder = []string{"cost", "cost"} },
		func(p *RoutePolicy) { p.RankOrder = []string{"bogus"} },
		func(p *RoutePolicy) { p.CostBandPercent = -0.1 },
		func(p *RoutePolicy) { p.CostBandPercent = 100.01 },
	} {
		p := RoutePolicy{Interval: 1, Window: 10, Minimum: 3, Success: 95, Latency: 7500}
		change(&p)
		assert.Error(t, validateRoutePreset("test", p))
	}
}
