package model

import (
	"fmt"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupStrategyTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	oldDB, oldCol, oldRoutes := DB, commonGroupCol, routes.Load()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB, commonGroupCol = db, "`group`"
	routes.Store(nil)
	t.Cleanup(func() {
		DB, commonGroupCol = oldDB, oldCol
		routes.Store(oldRoutes)
	})
	require.NoError(t, db.AutoMigrate(&Channel{}, &Ability{}, &RouteChannelSettings{}, &GroupRoute{}, &RouteStrategy{}, &RouteDelta{}, &RouteActivity{}, &RouteBalance{}))
	return db
}

func TestRouteStrategyLibraryDefaultAndCrud(t *testing.T) {
	db := setupStrategyTestDB(t)
	// Loading the library always creates and returns the built-in default strategy first.
	library, err := LoadRouteStrategies()
	require.NoError(t, err)
	require.Len(t, library.Items, 1)
	def := library.Items[0]
	require.True(t, def.IsDefault)
	require.Equal(t, DefaultRouteStrategyName, def.Name)
	require.Positive(t, def.ID)
	require.NotEmpty(t, def.Revision)
	assert.ErrorIs(t, DeleteRouteStrategy(def.ID, def.Revision), ErrDefaultStrategyProtected)

	// Unconfigured groups with bound abilities fall back to the default strategy.
	require.NoError(t, db.Create(&Channel{Id: 1, Name: "A", Status: common.ChannelStatusEnabled}).Error)
	require.NoError(t, db.Create(&Ability{ChannelId: 1, Group: "unconfigured", Model: "chat", Enabled: true}).Error)

	// Strategies can exist before any group selects them.
	settings := RoutePolicy{Ranking: "cost", Interval: 1, Window: 10, Minimum: 3, Success: 95, Latency: 7500, IQ: true, IQInterval: 2, Question: "q", Keywords: "9#"}
	initial := RouteStrategy{Name: "cost first", Settings: settings}
	saved, err := SaveRouteStrategy(initial)
	require.NoError(t, err)
	require.Positive(t, saved.ID)
	require.NotEmpty(t, saved.Revision)
	require.False(t, saved.IsDefault)
	_, err = SaveRouteStrategy(initial)
	assert.ErrorIs(t, err, ErrStrategyNameTaken)

	library, err = LoadRouteStrategies()
	require.NoError(t, err)
	require.Len(t, library.Items, 2)
	assert.True(t, library.Items[0].IsDefault)
	assert.Equal(t, []string{"unconfigured"}, library.Items[0].Groups)
	assert.Equal(t, settings, library.Items[1].Settings)
	assert.Empty(t, library.Items[1].Groups)

	// Editing the default strategy updates its settings and keeps its built-in identity and name.
	defEdit := def
	defEdit.Name = "hacked"
	defEdit.Settings.Window = 15
	defEdit.Settings.Latency = 4500
	defUpdated, err := SaveRouteStrategy(defEdit)
	require.NoError(t, err)
	assert.True(t, defUpdated.IsDefault)
	assert.Equal(t, def.Name, defUpdated.Name)
	assert.Equal(t, 15, defUpdated.Settings.Window)
	assert.Equal(t, 4500, defUpdated.Settings.Latency)

	// Unconfigured group inherits the updated default strategy in editor and overview.
	editorPolicy, _, _, err := RouteEditor("unconfigured")
	require.NoError(t, err)
	assert.Equal(t, defUpdated.ID, editorPolicy.StrategyID)
	assert.True(t, editorPolicy.StrategyDefault)
	assert.Equal(t, 15, editorPolicy.Window)
	assert.Equal(t, 4500, editorPolicy.Latency)
	rows, err := RouteOverview()
	require.NoError(t, err)
	require.Len(t, rows, 1)
	assert.Equal(t, defUpdated.ID, rows[0].StrategyID)
	assert.True(t, rows[0].StrategyIsDefault)
	assert.Equal(t, 15, rows[0].Window)

	// Legacy group with a matching preset migrates to the library strategy and cleans up presets on sync.
	legacyPolicy := RoutePolicy{
		Enabled: true, Auto: true, Email: true,
		Rules:        []RouteRule{{ID: 1, Model: "chat", Weight: 3}},
		ActivePreset: saved.Name,
		Presets:      []RoutePreset{{Name: saved.Name, Settings: saved.Settings}},
	}
	require.NoError(t, legacyPolicy.resolvePreset())
	raw, err := common.Marshal(legacyPolicy)
	require.NoError(t, err)
	group := GroupRoute{Name: "group A", Config: string(raw), Revision: "live", SampleRevision: "rolling", Decisions: "held"}
	require.NoError(t, DB.Create(&group).Error)

	edit := saved
	edit.Name, edit.Settings.RankOrder = "ordered", []string{"latency", "cost", "cache"}
	updated, err := SaveRouteStrategy(edit)
	require.NoError(t, err)
	assert.NotEqual(t, saved.Revision, updated.Revision)
	_, err = SaveRouteStrategy(saved)
	assert.ErrorIs(t, err, ErrStrategyChanged)
	assert.ErrorIs(t, DeleteRouteStrategy(saved.ID, saved.Revision), ErrStrategyChanged)

	library, err = LoadRouteStrategies()
	require.NoError(t, err)
	require.Len(t, library.Items, 2)
	assert.Equal(t, "latency", library.Items[1].Settings.Ranking)
	assert.Equal(t, []string{"latency", "cost"}, library.Items[1].Settings.RankOrder)
	assert.Equal(t, []string{"group A"}, library.Items[1].Groups)

	var current GroupRoute
	require.NoError(t, DB.Where("name = ?", "group A").First(&current).Error)
	assert.NotEqual(t, group.Revision, current.Revision)
	assert.Equal(t, group.SampleRevision, current.SampleRevision)
	assert.Equal(t, group.Decisions, current.Decisions)
	var applied RoutePolicy
	require.NoError(t, common.UnmarshalJsonStr(current.Config, &applied))
	assert.Equal(t, updated.ID, applied.StrategyID)
	assert.Equal(t, updated.Revision, applied.StrategyRevision)
	assert.Equal(t, updated.Name, applied.StrategyName)
	assert.Equal(t, updated.Name, applied.ActivePreset)
	assert.Empty(t, applied.Presets)
	assert.Equal(t, updated.Settings.RankOrder, applied.RankOrder)
	assert.True(t, applied.Enabled && applied.Email && applied.Auto)
	assert.Equal(t, legacyPolicy.Rules, applied.Rules)

	// Deleting a custom strategy moves its linked groups back to the built-in default strategy.
	require.NoError(t, DeleteRouteStrategy(updated.ID, updated.Revision))
	library, err = LoadRouteStrategies()
	require.NoError(t, err)
	require.Len(t, library.Items, 1)
	assert.True(t, library.Items[0].IsDefault)
	assert.Equal(t, []string{"group A", "unconfigured"}, library.Items[0].Groups)

	require.NoError(t, DB.Where("name = ?", "group A").First(&current).Error)
	require.NoError(t, common.UnmarshalJsonStr(current.Config, &applied))
	assert.Equal(t, defUpdated.ID, applied.StrategyID)
	assert.True(t, applied.StrategyDefault)
	assert.Equal(t, 15, applied.Window)
	assert.Equal(t, 4500, applied.Latency)
	assert.True(t, applied.Enabled && applied.Email && applied.Auto)
	assert.Equal(t, legacyPolicy.Rules, applied.Rules)
}

func TestRouteStrategyRejectsInvalidOrGroupSpecificSettings(t *testing.T) {
	for _, change := range []func(*RoutePolicy){
		func(p *RoutePolicy) { p.Auto = true },
		func(p *RoutePolicy) { p.Enabled = true },
		func(p *RoutePolicy) { p.Email = true },
		func(p *RoutePolicy) { p.Rules = []RouteRule{{ID: 7}} },
		func(p *RoutePolicy) { p.Presets = []RoutePreset{{Name: "nested"}} },
		func(p *RoutePolicy) { p.ActivePreset = "nested" },
		func(p *RoutePolicy) { p.StrategyID = 1 },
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

func TestStrategySyncAcrossManyGroupsAndRollback(t *testing.T) {
	db := setupStrategyTestDB(t)
	require.NoError(t, db.Create(&Channel{Id: 1, Name: "C1", Status: common.ChannelStatusEnabled}).Error)
	base := RoutePolicy{Interval: 1, Window: 5, Minimum: 3, Success: 95, Latency: 5000}
	promo, err := SaveRouteStrategy(RouteStrategy{Name: "GPT特惠", Settings: base})
	require.NoError(t, err)

	// Bind 10 groups to GPT特惠 (including one legacy suffix group and one image-only group),
	// plus 2 groups using the default strategy.
	for i := 1; i <= 10; i++ {
		name := fmt.Sprintf("promo-%02d", i)
		require.NoError(t, db.Create(&Ability{ChannelId: 1, Group: name, Model: "chat", Enabled: true}).Error)
		rule := RouteRule{ID: 1, Weight: i, Model: "chat"}
		if i == 9 {
			rule = RouteRule{ID: 1, Weight: i, Image: true} // image-only group skips IQ
		}
		p := RoutePolicy{
			Enabled:    true,
			Auto:       true,
			StrategyID: promo.ID,
			Rules:      []RouteRule{rule},
		}
		if i == 10 {
			// Legacy format with collision suffix "(2)"
			p.StrategyID = 0
			p.ActivePreset = "GPT特惠 (2)"
			p.Presets = []RoutePreset{{Name: "GPT特惠 (2)", Settings: base}}
			p.Interval, p.Window, p.Minimum, p.Success, p.Latency = base.Interval, base.Window, base.Minimum, base.Success, base.Latency
			raw, mErr := common.Marshal(p)
			require.NoError(t, mErr)
			require.NoError(t, db.Create(&GroupRoute{Name: name, Revision: "init", Config: string(raw), DecisionSince: `{"chat":123}`}).Error)
			continue
		}
		require.NoError(t, SaveGroupPolicy(name, p))
	}
	// Group without probe model (enabled) bound to promo triggers rollback when IQ is enabled.
	require.NoError(t, db.Create(&Ability{ChannelId: 1, Group: "no-probe", Model: "chat", Enabled: true}).Error)
	require.NoError(t, SaveGroupPolicy("no-probe", RoutePolicy{
		Enabled: true, Auto: true, StrategyID: promo.ID, Rules: []RouteRule{{ID: 1, Weight: 1}},
	}))
	// Disabled group without probe model should NOT block enabling IQ.
	require.NoError(t, db.Create(&Ability{ChannelId: 1, Group: "disabled-no-probe", Model: "chat", Enabled: true}).Error)
	require.NoError(t, SaveGroupPolicy("disabled-no-probe", RoutePolicy{
		Enabled: false, StrategyID: promo.ID, Rules: []RouteRule{{ID: 1, Weight: 1}},
	}))
	// Default-strategy group stays untouched when GPT特惠 is updated.
	require.NoError(t, db.Create(&Ability{ChannelId: 1, Group: "uses-default", Model: "chat", Enabled: true}).Error)
	require.NoError(t, SaveGroupPolicy("uses-default", RoutePolicy{
		Enabled: true, Auto: true, Rules: []RouteRule{{ID: 1, Weight: 9, Model: "chat"}},
	}))

	// Enabling IQ fails and rolls back because "no-probe" is enabled with text channel and no probe model.
	bad := promo
	bad.Settings.IQ, bad.Settings.IQInterval, bad.Settings.Question, bad.Settings.Keywords = true, 1, "Q", "K"
	_, err = SaveRouteStrategy(bad)
	require.Error(t, err)
	require.Contains(t, err.Error(), "no-probe")

	// Give "no-probe" a text probe model; now updating GPT特惠 updates ALL linked groups (including image-only & disabled & legacy).
	pNoProbe, err := LoadGroupPolicy("no-probe")
	require.NoError(t, err)
	pNoProbe.Rules[0].Model = "chat"
	require.NoError(t, SaveGroupPolicy("no-probe", pNoProbe))

	promo.Name = "GPT特惠-新版"
	promo.Settings.Latency = 9000
	promo.Settings.Window = 12
	promo.Settings.IQ, promo.Settings.IQInterval, promo.Settings.Question, promo.Settings.Keywords = true, 2, "Q", "K"
	updated, err := SaveRouteStrategy(promo)
	require.NoError(t, err)

	// Stale strategy revision is rejected when saving a group.
	stale := RoutePolicy{StrategyID: promo.ID, StrategyRevision: promo.Revision, Rules: []RouteRule{{ID: 1, Model: "chat"}}}
	require.ErrorIs(t, SaveGroupPolicy("promo-01", stale), ErrStrategyChanged)

	// Refresh runtime state and verify all 10 + 2 linked groups received the update while default-group did not.
	_, err = RefreshRoutes()
	require.NoError(t, err)
	for i := 1; i <= 10; i++ {
		name := fmt.Sprintf("promo-%02d", i)
		s := CurrentRoute(name)
		require.NotNil(t, s, name)
		assert.Equal(t, updated.ID, s.Policy.StrategyID, name)
		assert.Equal(t, updated.Revision, s.Policy.StrategyRevision, name)
		assert.Equal(t, "GPT特惠-新版", s.Policy.StrategyName, name)
		assert.Equal(t, 9000, s.Policy.Latency, name)
		assert.Equal(t, 12, s.Policy.Window, name)
		assert.True(t, s.Policy.IQ, name)
		assert.Empty(t, s.Policy.Presets, name)
		assert.Equal(t, i, s.Rules[1].Weight, name)
	}
	var legacyRow GroupRoute
	require.NoError(t, db.Where("name = ?", "promo-10").First(&legacyRow).Error)
	assert.Equal(t, `{"chat":123}`, legacyRow.DecisionSince)
	assert.Equal(t, "init", legacyRow.SampleRevision)

	defaultState := CurrentRoute("uses-default")
	require.NotNil(t, defaultState)
	assert.True(t, defaultState.Policy.StrategyDefault)
	assert.Equal(t, 3000, defaultState.Policy.Latency)
	assert.False(t, defaultState.Policy.IQ)

	// Updating the default strategy syncs "uses-default" without affecting "promo-01".
	def, err := EnsureDefaultRouteStrategy()
	require.NoError(t, err)
	def.Settings.Latency = 6666
	def.Settings.Window = 20
	_, err = SaveRouteStrategy(def)
	require.NoError(t, err)
	_, err = RefreshRoutes()
	require.NoError(t, err)
	assert.Equal(t, 6666, CurrentRoute("uses-default").Policy.Latency)
	assert.Equal(t, 20, CurrentRoute("uses-default").Policy.Window)
	assert.Equal(t, 9000, CurrentRoute("promo-01").Policy.Latency)
}
