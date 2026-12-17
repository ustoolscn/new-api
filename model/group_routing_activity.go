package model

import (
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

func MarkRouteActivity(group string, id int) {
	if group == "" {
		group = "default"
	}
	s := CurrentRoute(group)
	if s == nil {
		return
	}
	a := s.activity[id]
	if a == nil {
		return
	}
	now := time.Now().Unix()
	old := a.Load()
	if old >= now || !a.CompareAndSwap(old, now) {
		return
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
	cutoff := now - int64(s.Policy.Interval*60)
	if a := s.activity[id]; a != nil && a.Load() > cutoff {
		return true, nil
	}
	var n int64
	err := DB.Model(&RouteActivity{}).Where("route_group = ? AND channel_id = ? AND stamp > ?", s.Name, id, cutoff).Count(&n).Error
	return n > 0, err
}
