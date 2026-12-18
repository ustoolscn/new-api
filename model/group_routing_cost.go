package model

import (
	"slices"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type RouteBalanceConfig struct {
	BalanceSource   string  `gorm:"size:32" json:"balance_source"`
	BalanceCurrency string  `gorm:"size:3" json:"balance_currency"`
	BalanceFloor    float64 `json:"balance_floor"`
}

func (r RouteRule) balanceConfig() RouteBalanceConfig {
	currency := r.BalanceCurrency
	// Legacy empty currency values mean USD.
	if currency == "" && r.BalanceSource != "" {
		currency = "USD"
	}
	if currency == "USD" && r.BalanceSource == "" {
		currency = ""
	}
	return RouteBalanceConfig{BalanceSource: r.BalanceSource, BalanceCurrency: currency, BalanceFloor: r.BalanceFloor}
}

// Preserve the table and distinguish older cost-only rows from explicit
// balance disablement. A null cost is an explicit clear.
type RouteChannelSettings struct {
	ChannelID          int `gorm:"primaryKey;autoIncrement:false"`
	Cost               *float64
	BalanceConfigured  bool `gorm:"default:false"`
	RouteBalanceConfig `gorm:"embedded"`
}

func (RouteChannelSettings) TableName() string { return "route_channel_costs" }

type routeSettings map[int]RouteChannelSettings

func readRouteSettings(db *gorm.DB, rows []GroupRoute) (routeSettings, error) {
	if rows == nil {
		if err := db.Select("name", "config").Find(&rows).Error; err != nil {
			return nil, err
		}
	}
	// Legacy rules have no edit timestamps. Prefer active bindings, then the
	// first configured source by group name. Keep source and currency paired.
	rows = slices.Clone(rows)
	slices.SortFunc(rows, func(a, b GroupRoute) int { return strings.Compare(a.Name, b.Name) })
	settings := routeSettings{}
	active := map[int]bool{}
	for _, row := range rows {
		if row.Config == "" {
			continue
		}
		var p RoutePolicy
		if err := common.UnmarshalJsonStr(row.Config, &p); err != nil {
			return nil, err
		}
		for _, r := range p.Rules {
			v := settings[r.ID]
			v.ChannelID = r.ID
			if r.Cost != nil && (v.Cost == nil || *v.Cost < *r.Cost) {
				v.Cost = r.Cost
			}
			if p.Enabled && !active[r.ID] {
				active[r.ID] = true
				v.RouteBalanceConfig = RouteBalanceConfig{}
			}
			if p.Enabled == active[r.ID] {
				if v.BalanceSource == "" && r.BalanceSource != "" {
					v.RouteBalanceConfig = r.balanceConfig()
				}
				if r.BalanceSource != "" {
					v.BalanceFloor = max(v.BalanceFloor, r.BalanceFloor)
				}
			}
			settings[r.ID] = v
		}
	}
	var shared []RouteChannelSettings
	if err := db.Find(&shared).Error; err != nil {
		return nil, err
	}
	for _, v := range shared {
		if !v.BalanceConfigured {
			v.RouteBalanceConfig = settings[v.ChannelID].RouteBalanceConfig
		}
		settings[v.ChannelID] = v
	}
	return settings, nil
}

func (settings routeSettings) apply(p RoutePolicy) {
	for i, r := range p.Rules {
		v := settings[r.ID]
		p.Rules[i].Cost = v.Cost
		p.Rules[i].BalanceSource = v.BalanceSource
		p.Rules[i].BalanceCurrency = v.BalanceCurrency
		p.Rules[i].BalanceFloor = v.BalanceFloor
	}
}

func (settings routeSettings) revision(rev string, members []RouteMember) string {
	var buf strings.Builder
	for _, m := range members {
		v := settings[m.ID]
		if v.Cost != nil {
			buf.WriteString(strconv.Itoa(m.ID) + "=" + strconv.FormatFloat(*v.Cost, 'g', -1, 64) + ";")
		}
		if v.RouteBalanceConfig != (RouteBalanceConfig{}) {
			buf.WriteString(strconv.Itoa(m.ID) + "|" + v.BalanceSource + "|" + v.BalanceCurrency + "|" + strconv.FormatFloat(v.BalanceFloor, 'g', -1, 64) + ";")
		}
	}
	if buf.Len() == 0 {
		return rev
	}
	return viewRevision(rev + "|" + buf.String())
}

func (settings routeSettings) save(tx *gorm.DB, rules []RouteRule, operate bool) error {
	var changes []RouteChannelSettings
	for _, r := range rules {
		v := settings[r.ID]
		config := r.balanceConfig()
		if config != v.RouteBalanceConfig && !operate {
			return ErrRouteOperate
		}
		sameCost := v.Cost == r.Cost || (v.Cost != nil && r.Cost != nil && *v.Cost == *r.Cost)
		if sameCost && config == v.RouteBalanceConfig && v.BalanceConfigured {
			continue
		}
		changes = append(changes, RouteChannelSettings{ChannelID: r.ID, Cost: r.Cost, BalanceConfigured: true, RouteBalanceConfig: config})
	}
	if len(changes) == 0 {
		return nil
	}
	return tx.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "channel_id"}}, DoUpdates: clause.AssignmentColumns([]string{"cost", "balance_configured", "balance_source", "balance_currency", "balance_floor"})}).CreateInBatches(&changes, 100).Error
}

func RouteEditor(group string) (RoutePolicy, string, []RouteMember, error) {
	var row GroupRoute
	var p RoutePolicy
	if err := DB.Where("name = ?", group).Find(&row).Error; err != nil {
		return p, "", nil, err
	}
	if row.Config == "" {
		p = RoutePolicy{Interval: 1, Window: 5, Minimum: 3, Success: 95, Latency: 3000, Rules: []RouteRule{}}
	} else if err := common.UnmarshalJsonStr(row.Config, &p); err != nil {
		return p, "", nil, err
	}
	p.syncRankOrder()
	for i := range p.Presets {
		p.Presets[i].Settings.syncRankOrder()
	}
	members, err := RouteMembers(group)
	if err != nil {
		return p, "", nil, err
	}
	settings, err := readRouteSettings(DB, nil)
	if err != nil {
		return p, "", nil, err
	}
	settings.apply(p)
	for i, m := range members {
		members[i].Cost = settings[m.ID].Cost
		members[i].RouteBalanceConfig = settings[m.ID].RouteBalanceConfig
	}
	return p, settings.revision(row.Revision, members), members, nil
}
