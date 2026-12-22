package model

import (
	"errors"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func modelGroupDB(t *testing.T) *gorm.DB {
	t.Helper()
	db := channelRatesDB(t)
	require.NoError(t, db.AutoMigrate(&Option{}))
	oldKey, oldRoutes := commonKeyCol, routes.Load()
	oldMemory, oldOptions := common.MemoryCacheEnabled, common.OptionMap
	oldRatios, oldUsable, oldAuto := ratio_setting.GroupRatio2JSONString(), setting.UserUsableGroups2JSONString(), setting.AutoGroups2JsonString()
	oldGroups, oldChannels, oldConfigs := group2model2channels, channelsIDM, channel2advancedCustomConfig
	oldPricing, oldVendors, oldTime := pricingMap, vendorsList, lastGetPricingTime
	t.Cleanup(func() {
		commonKeyCol, common.MemoryCacheEnabled, common.OptionMap = oldKey, oldMemory, oldOptions
		group2model2channels, channelsIDM, channel2advancedCustomConfig = oldGroups, oldChannels, oldConfigs
		pricingMap, vendorsList, lastGetPricingTime = oldPricing, oldVendors, oldTime
		routes.Store(oldRoutes)
		assert.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(oldRatios))
		assert.NoError(t, setting.UpdateUserUsableGroupsByJSONString(oldUsable))
		assert.NoError(t, setting.UpdateAutoGroupsByJsonString(oldAuto))
	})
	commonKeyCol = "`key`"
	common.MemoryCacheEnabled = true
	common.OptionMap = make(map[string]string)
	require.NoError(t, UpdateOptionsBulk(map[string]string{
		"GroupRatio":       `{"default":1,"特惠_%":0.5,"特惠_%2":2}`,
		"UserUsableGroups": `{"default":"默认","特惠_%":"优惠","only-visible":"自选"}`,
		"AutoGroups":       `["特惠_%","default","特惠_%","特惠_%2"]`,
	}))
	return db
}

func TestDeleteModelGroupDetachesChannelsAndStopsRecovery(t *testing.T) {
	db := modelGroupDB(t)
	const name = "特惠_%"
	channels := []Channel{
		{Id: 1, Group: "default, 特惠_% ,特惠_%2,特惠_%", Models: "a,b", Status: common.ChannelStatusEnabled, Key: "one"},
		{Id: 2, Group: name, Models: "a", Status: common.ChannelStatusEnabled, Key: "two"},
		{Id: 3, Group: "特惠_%2", Models: "b", Status: common.ChannelStatusEnabled},
		{Id: 4, Group: "特惠_%,default", Models: "c", Status: common.ChannelStatusAutoDisabled},
		{Id: 5, Group: " ,特惠_%, ", Models: "b", Status: common.ChannelStatusAutoDisabled},
	}
	for i := range channels {
		require.NoError(t, db.Create(&channels[i]).Error)
		require.NoError(t, channels[i].AddAbilities(db))
	}
	require.NoError(t, db.Create(&Channel{Id: 6, Group: name, Status: common.ChannelStatusEnabled}).Error)
	require.NoError(t, db.Create(&Ability{Group: name, ChannelId: 999, Model: "stale", Enabled: true}).Error)
	require.NoError(t, db.Create(&GroupRoute{Name: name, Revision: "old"}).Error)
	require.NoError(t, db.Create(&GroupRoute{Name: "default", Revision: "keep"}).Error)
	require.NoError(t, db.Create(&RouteDelta{ChannelID: 2, Stamp: 1}).Error)
	routes.Store(&routeTable{name: {}, "default": {}})
	InitChannelCache()
	inFlight, _, err := ChannelProbeTarget(5, "b", 1, true)
	require.NoError(t, err)
	require.NotNil(t, inFlight)
	// Another node has saved a price since the local options were last loaded.
	require.NoError(t, db.Model(&Option{}).Where(Option{Key: "GroupRatio"}).Update("value", `{"default":1,"特惠_%":0.5,"特惠_%2":2,"later":4}`).Error)
	require.NoError(t, DeleteModelGroup(name))

	assert.JSONEq(t, `{"default":1,"特惠_%2":2,"later":4}`, ratio_setting.GroupRatio2JSONString())
	assert.JSONEq(t, `{"default":"默认","only-visible":"自选"}`, setting.UserUsableGroups2JSONString())
	assert.Equal(t, []string{"default", "特惠_%2"}, setting.GetAutoGroups())
	assert.Nil(t, CurrentRoute(name))
	assert.NotNil(t, CurrentRoute("default"))
	var policies []GroupRoute
	require.NoError(t, db.Find(&policies).Error)
	require.Len(t, policies, 1)
	assert.Equal(t, "default", policies[0].Name)
	var n int64
	require.NoError(t, db.Model(&RouteDelta{}).Count(&n).Error)
	assert.EqualValues(t, 1, n)
	var saved []Channel
	require.NoError(t, db.Order("id").Find(&saved).Error)
	require.Len(t, saved, 6)
	assert.Equal(t, "default,特惠_%2", saved[0].Group)
	assert.Equal(t, common.ChannelStatusEnabled, saved[0].Status)
	assert.Equal(t, "one", saved[0].Key)
	assert.Equal(t, "two", saved[1].Key)
	assert.Equal(t, "特惠_%2", saved[2].Group)
	assert.Equal(t, "default", saved[3].Group)
	assert.Equal(t, common.ChannelStatusAutoDisabled, saved[3].Status)
	for _, i := range []int{1, 4, 5} {
		assert.Empty(t, saved[i].Group)
		assert.Equal(t, common.ChannelStatusManuallyDisabled, saved[i].Status)
		require.NoError(t, saved[i].UpdateAbilities(db))
		require.NoError(t, db.Model(&Ability{}).Where("channel_id = ?", saved[i].Id).Count(&n).Error)
		assert.Zero(t, n)
	}
	assert.Empty(t, GetGroupEnabledModels(name))
	assert.ElementsMatch(t, []string{"a", "b"}, GetGroupEnabledModels("default"))
	cached, err := CacheGetChannel(2)
	require.NoError(t, err)
	assert.Empty(t, cached.Group)
	assert.Equal(t, common.ChannelStatusManuallyDisabled, cached.Status)
	selected, err := GetRandomSatisfiedChannel(name, "a", 0, "")
	require.NoError(t, err)
	assert.Nil(t, selected)
	probe, _, err := ChannelProbeTarget(2, "a", 1, true)
	require.NoError(t, err)
	assert.Nil(t, probe)
	changed, err := reenableChannelByProbe(5, inFlight, "b", 1)
	require.NoError(t, err)
	assert.False(t, changed)
}

func TestDeleteModelGroupRejectsProtectedOrMissingGroup(t *testing.T) {
	db := modelGroupDB(t)
	for _, name := range []string{"", "default", "auto", " default ", "a,b"} {
		assert.ErrorIs(t, DeleteModelGroup(name), ErrInvalidModelGroup)
	}
	require.NoError(t, db.Create(&Channel{Id: 1, Group: "missing", Status: common.ChannelStatusEnabled}).Error)
	assert.ErrorIs(t, DeleteModelGroup("missing"), ErrModelGroupNotFound)
	require.NoError(t, DeleteModelGroup("only-visible"))
	assert.NotContains(t, setting.GetUserUsableGroupsCopy(), "only-visible")
	var ch Channel
	require.NoError(t, db.First(&ch, 1).Error)
	assert.Equal(t, "missing", ch.Group)
	assert.Equal(t, common.ChannelStatusEnabled, ch.Status)
}

func TestDeleteModelGroupRollsBackIfAbilitiesCannotBeRemoved(t *testing.T) {
	db := modelGroupDB(t)
	const name = "特惠_%"
	ch := Channel{Id: 1, Group: "default,特惠_%", Models: "chat", Status: common.ChannelStatusEnabled}
	require.NoError(t, db.Create(&ch).Error)
	require.NoError(t, ch.AddAbilities(db))
	require.NoError(t, db.Create(&GroupRoute{Name: name}).Error)
	fail := errors.New("unable to remove bindings")
	require.NoError(t, db.Callback().Delete().Before("gorm:delete").Register("test:fail_group_delete", func(tx *gorm.DB) {
		if tx.Statement.Table == "abilities" {
			tx.AddError(fail)
		}
	}))
	require.ErrorIs(t, DeleteModelGroup(name), fail)
	assert.True(t, ratio_setting.ContainsGroupRatio(name))
	assert.Contains(t, setting.GetUserUsableGroupsCopy(), name)
	assert.Contains(t, setting.GetAutoGroups(), name)
	var stored Channel
	require.NoError(t, db.First(&stored, ch.Id).Error)
	assert.Equal(t, ch.Group, stored.Group)
	assert.Equal(t, ch.Status, stored.Status)
	var row GroupRoute
	require.NoError(t, db.Where("name = ?", name).First(&row).Error)
	var options []Option
	require.NoError(t, db.Find(&options).Error)
	require.Len(t, options, 3)
	for _, option := range options {
		assert.JSONEq(t, common.OptionMap[option.Key], option.Value)
	}
	assert.Equal(t, []string{"chat"}, GetGroupEnabledModels(name))
}

func TestDeleteLegacyModelGroupShownOnlyByChannelBindings(t *testing.T) {
	db := modelGroupDB(t)
	channel := Channel{Id: 8, Group: "default, old_%! ", Models: "chat", Status: common.ChannelStatusEnabled}
	require.NoError(t, db.Create(&channel).Error)
	require.NoError(t, db.Create(&[]Ability{
		{ChannelId: 8, Group: "default", Model: "chat", Enabled: true},
		{ChannelId: 8, Group: " old_%! ", Model: "chat", Enabled: true},
	}).Error)
	require.NoError(t, DeleteModelGroup("old_%!"))
	var saved Channel
	require.NoError(t, db.First(&saved, 8).Error)
	assert.Equal(t, "default", saved.Group)
	assert.Equal(t, common.ChannelStatusEnabled, saved.Status)
	assert.Empty(t, GetGroupEnabledModels(" old_%! "))
	assert.Equal(t, []string{"chat"}, GetGroupEnabledModels("default"))
	assert.ErrorIs(t, DeleteModelGroup("old_%!"), ErrModelGroupNotFound)
}
