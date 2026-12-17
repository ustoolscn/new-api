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

func TestGroupRoutingFailoverAndRecovery(t *testing.T) {
	oldDB, oldCol, oldTable := DB, commonGroupCol, routes.Load()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&Channel{}, &Ability{}, &GroupRoute{}, &RouteDelta{}))
	DB, commonGroupCol = db, "`group`"
	t.Cleanup(func() { DB, commonGroupCol = oldDB, oldCol; routes.Store(oldTable) })
	const group = "fast"
	const name = "chat"
	channels := []*Channel{{Id: 1, Name: "A"}, {Id: 2, Name: "B"}, {Id: 3, Name: "C"}, {Id: 4, Name: "D"}}
	setupChannelCacheForRetryTest(t, group, name, channels)
	for _, ch := range channels {
		require.NoError(t, db.Create(ch).Error)
		require.NoError(t, db.Create(&Ability{ChannelId: ch.Id, Group: group, Model: name, Enabled: true}).Error)
	}
	p, err := LoadGroupPolicy(group)
	require.NoError(t, err)
	p.Enabled, p.Auto, p.Minimum = true, true, 2
	p.Rules = []RouteRule{{1, 10, 100, name}, {2, 10, 0, name}, {3, 1, 10, name}, {4, 1, 10, name}}
	require.Error(t, SaveGroupPolicy("other", p))
	require.NoError(t, SaveGroupPolicy(group, p))
	stored, err := LoadGroupPolicy(group)
	require.NoError(t, err)
	require.Equal(t, p, stored)
	_, err = RefreshRoutes()
	require.NoError(t, err)
	s := CurrentRoute(group)
	require.NotNil(t, s)
	require.Nil(t, CurrentRoute("other"))
	check := func(expected, retry int, excluded map[int]bool) {
		t.Helper()
		for _, cache := range []bool{true, false} {
			common.MemoryCacheEnabled = cache
			ch, err := GetRandomSatisfiedChannelExcluding(group, name, retry, "", excluded)
			require.NoError(t, err)
			require.NotNil(t, ch)
			assert.Equal(t, expected, ch.Id, "memory cache %t", cache)
		}
	}
	check(1, 0, nil)
	s.Observe(1, false, true, 8000, true)
	s.Observe(1, true, true, 2000, true)
	s.Observe(2, false, false, 0, false)
	s.Observe(2, true, true, 100, true)
	s.Observe(3, true, true, 200, true)
	s.Observe(4, false, true, 100, true)
	s.Observe(4, false, true, 100, true)
	_, err = RefreshRoutes()
	require.NoError(t, err)
	s = CurrentRoute(group)
	require.NotNil(t, s.Health[1].TTFT)
	assert.Equal(t, int64(6000), *s.Health[1].TTFT)
	assert.Equal(t, float64(50), s.Health[2].Rate)
	assert.True(t, s.Health[1].Bad)
	assert.True(t, s.Health[2].Bad)
	assert.False(t, s.Health[4].Ready)
	check(1, 0, nil)
	s.Observe(3, true, true, 200, true)
	_, err = RefreshRoutes()
	require.NoError(t, err)
	check(3, 0, nil)
	s.Observe(4, true, true, 100, true)
	_, err = RefreshRoutes()
	require.NoError(t, err)
	check(4, 0, nil)
	check(3, 1, map[int]bool{4: true})
	require.NoError(t, db.Model(&RouteDelta{}).Where("channel_id IN ?", []int{3, 4}).Update("last_probe", time.Now().Unix()-200).Error)
	_, err = RefreshRoutes()
	require.NoError(t, err)
	check(1, 0, nil)
	require.NoError(t, db.Model(&RouteDelta{}).Where("channel_id IN ?", []int{1, 2}).Update("stamp", time.Now().Unix()-600).Error)
	s.Observe(3, true, true, 200, true)
	_, err = RefreshRoutes()
	require.NoError(t, err)
	assert.False(t, CurrentRoute(group).Health[1].Bad)
	check(1, 0, nil)
	p.Enabled = false
	require.NoError(t, SaveGroupPolicy(group, p))
	_, err = RefreshRoutes()
	require.NoError(t, err)
	assert.Nil(t, CurrentRoute(group))
}
