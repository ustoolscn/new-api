package model

import (
	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
	"testing"
	"time"
)

func TestRouteDisabledRecoveryAndBalance(t *testing.T) {
	oldDB, oldCol, oldTable := DB, commonGroupCol, routes.Load()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&Channel{}, &Ability{}, &RouteChannelSettings{}, &GroupRoute{}, &RouteDelta{}, &RouteSwitch{}, &RouteBalance{}))
	DB, commonGroupCol = db, "`group`"
	routes.Store(nil)
	t.Cleanup(func() { DB, commonGroupCol = oldDB, oldCol; routes.Store(oldTable) })
	p, err := LoadGroupPolicy("g")
	require.NoError(t, err)
	p.Enabled, p.Auto, p.Minimum = true, true, 1
	for i, status := range []int{common.ChannelStatusEnabled, common.ChannelStatusManuallyDisabled, common.ChannelStatusAutoDisabled} {
		id := i + 1
		ch := Channel{Id: id, Status: status, Key: "one", Models: "chat", Group: "g,other"}
		if id == 3 {
			ch.Key = "one\ntwo"
			ch.ChannelInfo = ChannelInfo{IsMultiKey: true, MultiKeySize: 2, MultiKeyStatusList: map[int]int{0: common.ChannelStatusManuallyDisabled, 1: common.ChannelStatusAutoDisabled}}
		}
		require.NoError(t, db.Create(&ch).Error)
		for _, group := range []string{"g", "other"} {
			require.NoError(t, db.Create(&Ability{ChannelId: id, Group: group, Model: "chat", Enabled: id == 1}).Error)
		}
		p.Rules = append(p.Rules, RouteRule{ID: id, Image: id == 3, Priority: 10 - i, Weight: 100, Model: "chat", BalanceSource: "sub2api", BalanceFloor: 5})
	}
	require.NoError(t, SaveGroupPolicy("g", p))
	refresh := func() *RouteState { _, err := RefreshRoutes(); require.NoError(t, err); return CurrentRoute("g") }
	s := refresh()
	targets := map[int]*RouteProbe{}
	for id := 1; id <= 3; id++ {
		target, err := s.ProbeTarget(id)
		require.NoError(t, err)
		require.NotNil(t, target)
		if id > 1 {
			targets[id] = target
		}
		s.Observe(id, true, true, int64(id*250), true)
	}
	require.Equal(t, "two", targets[3].Channel.Key)
	ch, err := GetChannelById(3, true)
	require.NoError(t, err)
	require.Equal(t, common.ChannelStatusAutoDisabled, ch.Status)
	require.Len(t, ch.ChannelInfo.MultiKeyStatusList, 2)
	changed, err := s.RecoverProbes(targets)
	require.NoError(t, err)
	require.False(t, changed, "unknown balance")
	now := time.Now().Unix()
	store := func(id int, amount float64, available bool) {
		require.NoError(t, StoreRouteBalance(id, "sub2api", now, amount, "USD", available))
	}
	for id := 1; id <= 3; id++ {
		claimed, err := ClaimRouteBalance(id, "sub2api", now)
		require.NoError(t, err)
		require.True(t, claimed)
		claimed, err = ClaimRouteBalance(id, "sub2api", now)
		require.NoError(t, err)
		require.False(t, claimed)
		store(id, 10, true)
	}
	changed, err = s.RecoverProbes(targets)
	require.NoError(t, err)
	require.False(t, changed, "healthy incumbent")
	store(1, 0, true)
	store(2, 3, true)
	store(1, 0, false)
	s = refresh()
	require.True(t, s.Health[1].BalanceLow)
	require.True(t, s.Health[2].BalanceLow)
	require.False(t, s.Health[2].Ready)
	require.True(t, s.Health[3].Ready)
	require.Nil(t, s.Health[3].TTFT)
	require.NotNil(t, s.Health[3].TotalMS)
	// A manual group can win the lease. The automatic group's limits still apply.
	source := RouteState{GroupRoute: GroupRoute{Name: "other"}, Rules: s.Rules}
	targets[3].MeasuredMS = int64(s.Policy.ImageLimit() + 1)
	changed, err = source.RecoverSharedProbes(targets)
	require.NoError(t, err)
	require.False(t, changed)
	targets[3].MeasuredMS = 750
	changed, err = source.RecoverSharedProbes(targets)
	require.NoError(t, err)
	require.True(t, changed)
	ch, err = GetChannelById(3, true)
	require.NoError(t, err)
	require.Equal(t, common.ChannelStatusEnabled, ch.Status)
	require.Equal(t, map[int]int{0: common.ChannelStatusManuallyDisabled}, ch.ChannelInfo.MultiKeyStatusList)
	var n int64
	require.NoError(t, db.Model(&Ability{}).Where("channel_id = ? AND enabled = ?", 3, true).Count(&n).Error)
	require.Equal(t, int64(2), n)
	require.Equal(t, 3, s.pick([]Ability{{ChannelId: 1}, {ChannelId: 3}}, 0, nil))
	store(2, 12, true)
	store(3, 2, true)
	p.Auto = false
	require.NoError(t, SaveGroupPolicy("g", p))
	changed, err = s.RecoverProbes(targets)
	require.NoError(t, err)
	require.False(t, changed, "stale revision")
	changed, err = refresh().RecoverProbes(targets)
	require.NoError(t, err)
	require.False(t, changed, "manual routing")
	p.Auto = true
	require.NoError(t, SaveGroupPolicy("g", p))
	s = refresh()
	changed, err = s.RecoverProbes(map[int]*RouteProbe{2: targets[2]})
	require.NoError(t, err)
	require.True(t, changed)
	ch, err = GetChannelById(2, true)
	require.NoError(t, err)
	require.Equal(t, common.ChannelStatusEnabled, ch.Status)
	rows, err := RouteHistory("g")
	require.NoError(t, err)
	require.Len(t, rows, 2)
	require.Equal(t, "reenabled", rows[0].Reason)
	store(2, 0, false)
	s = refresh()
	require.Nil(t, s.Health[2].Balance)
	require.False(t, s.Health[2].Ready)
	require.False(t, s.Health[2].BalanceLow)
	require.NoError(t, db.Where("channel_id = ?", 2).Delete(&Ability{}).Error)
	target, err := s.ProbeTarget(2)
	require.NoError(t, err)
	require.Nil(t, target)
}

func TestGroupImageLatency(t *testing.T) {
	old := DB
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB = db
	t.Cleanup(func() { DB = old })
	require.NoError(t, db.AutoMigrate(&RouteDelta{}))
	r := RouteRule{ID: 17, Model: "img", Image: true}
	p := RoutePolicy{IQ: true, IQInterval: 1, Rules: []RouteRule{r}, Latency: 3000, Minimum: 2, Success: 95, Interval: 1, Window: 5, ImageLatency: 60000}
	row := GroupRoute{Name: "art", SampleRevision: "img-probe"}
	s := RouteState{GroupRoute: row, Rules: map[int]RouteRule{17: r}}
	s.Observe(17, true, true, 30000, true)
	ObserveRouteImage("art", 17, true, 30000)
	ObserveRouteUser("art", 17, false, 0, false)
	require.NoError(t, FlushRoutes())
	now := time.Now().Unix()
	state, err := evaluateRoute(row, p, now)
	require.NoError(t, err)
	h := state.Health[17]
	require.True(t, h.Ready)
	require.Nil(t, h.TTFT)
	require.Equal(t, int64(30000), *h.TotalMS)
	require.Equal(t, float64(100), h.Rate)
	require.Equal(t, int64(1), h.Users)
	require.Equal(t, int64(1), h.Probes)
	require.Nil(t, state.Overall.TTFT)
	p.ImageLatency = 20000
	state, err = evaluateRoute(row, p, now)
	require.NoError(t, err)
	require.True(t, state.Health[17].Bad)
	require.False(t, state.Health[17].Ready)
}

func TestRouteBalanceForecast(t *testing.T) {
	old := DB
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB = db
	t.Cleanup(func() { DB = old })
	require.NoError(t, db.AutoMigrate(&RouteBalance{}))
	now := time.Now().Unix()
	poll := func(amount float64, unit string, available bool) (*float64, *float64) {
		now += RouteBalanceInterval
		claimed, e := ClaimRouteBalance(22, "billing", now)
		require.NoError(t, e)
		require.True(t, claimed)
		alert, e := StoreBalanceEstimate(22, "billing", now, amount, unit, available)
		require.NoError(t, e)
		var row RouteBalance
		require.NoError(t, db.Take(&row).Error)
		return alert, row.RemainingSeconds
	}
	alert, eta := poll(70, "upstream", true)
	require.Nil(t, eta)
	require.Nil(t, alert)
	alert, eta = poll(60, "upstream", true)
	require.Equal(t, 1800.0, *eta)
	require.Nil(t, alert)
	alert, eta = poll(50, "upstream", true)
	require.Equal(t, 1500.0, *eta)
	require.Equal(t, *eta, *alert)
	alert, eta = poll(40, "upstream", true)
	require.Equal(t, 1200.0, *eta)
	require.Nil(t, alert)
	_, eta = poll(140, "upstream", true)
	require.Nil(t, eta)
	_, eta = poll(140, "upstream", true)
	require.Nil(t, eta)
	_, eta = poll(15, "USD", true)
	require.Nil(t, eta)
	_, eta = poll(0, "", false)
	require.Nil(t, eta)
	_, eta = poll(5, "USD", true)
	require.Nil(t, eta)
	_, eta = poll(0, "unlimited", true)
	require.Nil(t, eta)
}
