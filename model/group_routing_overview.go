package model

import (
	"crypto/sha256"
	"encoding/hex"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
)

// Separate from policy revisions so observation alone can never change routing.
func viewRevision(group string) string {
	hash := sha256.Sum256([]byte(group))
	return "view-" + hex.EncodeToString(hash[:16])
}

type RouteOverviewRow struct {
	Cost       *float64    `json:"cost"`
	GroupRatio float64     `json:"group_ratio"`
	Group      string      `json:"group"`
	ID         int         `json:"id"`
	Name       string      `json:"name"`
	Enabled    bool        `json:"enabled"`
	Managed    bool        `json:"managed"`
	Priority   int         `json:"priority"`
	Weight     int         `json:"weight"`
	Window     int         `json:"window"`
	Health     RouteHealth `json:"health"`
}

func RouteOverview() ([]RouteOverviewRow, error) {
	var bindings []struct {
		RouteGroup        string
		ChannelID, Active int
	}
	cols := commonGroupCol + ", channel_id"
	if err := DB.Model(&Ability{}).Select(commonGroupCol + " AS route_group, channel_id, MAX(CASE WHEN enabled THEN 1 ELSE 0 END) AS active").Group(cols).Order(cols).Scan(&bindings).Error; err != nil {
		return nil, err
	}
	var channels []Channel
	if err := DB.Select("id", "name", "priority", "weight", "status").Find(&channels).Error; err != nil {
		return nil, err
	}
	byID := map[int]*Channel{}
	for i := range channels {
		byID[channels[i].Id] = &channels[i]
	}
	const window = 5
	now := time.Now().Unix()
	var deltas []RouteDelta
	if err := DB.Model(&RouteDelta{}).Select("revision,channel_id,bin,SUM(requests) AS requests,SUM(passed) AS passed,SUM(timed) AS timed").Where("stamp > ? AND revision LIKE ?", now-window*60, "view-%").Group("revision,channel_id,bin").Scan(&deltas).Error; err != nil {
		return nil, err
	}
	totals := map[routeKey]routeTotals{}
	for _, d := range deltas {
		k := routeKey{revision: d.Revision, id: d.ChannelID}
		v := totals[k]
		v.merge(d)
		totals[k] = v
	}
	ratios := ratio_setting.GetGroupRatioCopy()
	var configs []GroupRoute
	if err := DB.Select("name", "config").Find(&configs).Error; err != nil {
		return nil, err
	}
	saved := map[string]map[int]*float64{}
	for _, cfg := range configs {
		var p RoutePolicy
		if err := common.UnmarshalJsonStr(cfg.Config, &p); err != nil {
			return nil, err
		}
		saved[cfg.Name] = map[int]*float64{}
		for _, r := range p.Rules {
			saved[cfg.Name][r.ID] = r.Cost
		}
	}
	rows := make([]RouteOverviewRow, 0, len(bindings))
	for _, b := range bindings {
		c := byID[b.ChannelID]
		if c == nil {
			continue
		}
		ratio, ok := ratios[b.RouteGroup]
		if !ok {
			ratio = 1
		}
		row := RouteOverviewRow{GroupRatio: ratio, Cost: saved[b.RouteGroup][c.Id], Group: b.RouteGroup, ID: c.Id, Name: c.Name, Enabled: b.Active != 0 && c.Status == common.ChannelStatusEnabled, Priority: int(c.GetPriority()), Weight: c.GetWeight(), Window: window}
		if s := CurrentRoute(b.RouteGroup); s != nil {
			if rule, ok := s.Rules[c.Id]; ok {
				row.Managed = true
				row.Priority, row.Weight, row.Window = rule.Priority, rule.Weight, s.Policy.Window
				row.Health = s.Health[c.Id]
			}
		}
		if !row.Managed {
			total := totals[routeKey{revision: viewRevision(b.RouteGroup), id: c.Id}]
			row.Health = total.health(RoutePolicy{}, now)
			row.Health.Bad, row.Health.Ready = false, false
		}
		rows = append(rows, row)
	}
	return rows, nil
}
