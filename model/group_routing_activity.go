package model

import (
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Traffic is recorded at dispatch, separately from final availability samples.
// One shared row per binding covers in-flight streams and retries on other nodes.
type RouteActivity struct {
	RouteGroup string `gorm:"primaryKey;size:64"`
	ChannelID  int    `gorm:"primaryKey;autoIncrement:false"`
	Stamp      int64
}

// A group without an enabled policy may still use a monitored channel.
var monitoredChannels atomic.Pointer[map[int]bool]
var dispatchTimes, recentDispatch sync.Map

func MarkRouteActivity(group string, id int) {
	if group == "" {
		group = "default"
	}
	monitored := monitoredChannels.Load()
	if monitored == nil || !(*monitored)[id] {
		return
	}
	key := RouteActivity{RouteGroup: group, ChannelID: id}
	slot, _ := dispatchTimes.LoadOrStore(key, new(atomic.Int64))
	a := slot.(*atomic.Int64)
	now := time.Now().Unix()
	old := a.Load()
	if old >= now || !a.CompareAndSwap(old, now) {
		return
	}
	shared, _ := recentDispatch.LoadOrStore(id, new(atomic.Int64))
	latest := shared.(*atomic.Int64)
	for at := latest.Load(); at < now && !latest.CompareAndSwap(at, now); at = latest.Load() {
	}
	// Keep shared writes off the relay path and coalesce bursts within a second.
	go func() {
		if err := saveRouteActivity(group, id, now); err != nil {
			common.SysError("group routing activity: " + err.Error())
		}
	}()
}

func saveRouteActivity(group string, id int, now int64) error {
	return DB.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "route_group"}, {Name: "channel_id"}},
		DoUpdates: clause.Assignments(map[string]any{"stamp": gorm.Expr("CASE WHEN route_activities.stamp < ? THEN ? ELSE route_activities.stamp END", now, now)}),
	}).Create(&RouteActivity{RouteGroup: group, ChannelID: id, Stamp: now}).Error
}

func (s *RouteState) HasRouteActivity(id int, now int64) (bool, error) {
	cutoff := now - int64(s.channelProbeInterval(id)*60)
	if at, ok := recentDispatch.Load(id); ok && at.(*atomic.Int64).Load() > cutoff {
		return true, nil
	}
	var n int64
	err := DB.Model(&RouteActivity{}).Where("channel_id = ? AND stamp > ?", id, cutoff).Count(&n).Error
	return n > 0, err
}

// Each caller checks its own cadence against the last dispatch. The lease also
// protects long-running image probes across workers and expires after a crash.
type RouteProbeLease struct {
	ProbeKey   string `gorm:"primaryKey;size:40"`
	Started    int64
	LeaseUntil int64
}

func (s *RouteState) ClaimProbe(id int, iq bool, now int64, timeout time.Duration) (func(), error) {
	r := s.Rules[id]
	key := strconv.Itoa(id) + "|" + strconv.FormatBool(r.Image) + "|"
	interval := s.channelProbeInterval(id)
	if iq {
		configured, iqInterval, iqKey := s.channelIQMeta(id)
		if !configured {
			return nil, nil
		}
		key += "iq|" + iqKey
		interval = iqInterval
	} else {
		key += "model|" + r.Model
	}
	row := RouteProbeLease{ProbeKey: viewRevision(key)}
	if err := DB.Clauses(clause.OnConflict{DoNothing: true}).Create(&row).Error; err != nil {
		return nil, err
	}
	result := DB.Model(&row).Where("started <= ? AND lease_until <= ?", now-int64(interval)*60, now).Updates(map[string]any{"started": now, "lease_until": now + int64(timeout/time.Second) + 5})
	if result.Error != nil || result.RowsAffected != 1 {
		return nil, result.Error
	}
	return func() {
		if err := DB.Model(&row).Where("started = ?", now).Update("lease_until", 0).Error; err != nil {
			common.SysError("release routing probe: " + err.Error())
		}
	}, nil
}
