package model

import (
	"encoding/json"
	"errors"
	"slices"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/model_setting"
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
// balance or probe disablement. A null cost is an explicit clear.
type RouteChannelSettings struct {
	ChannelID          int `gorm:"primaryKey;autoIncrement:false"`
	Cost               *float64
	BalanceConfigured  bool `gorm:"default:false"`
	RouteBalanceConfig `gorm:"embedded"`
	ProbeConfigured    bool   `gorm:"default:false"`
	ProbeModel         string `gorm:"size:128"`
	ProbeImage         bool   `gorm:"default:false"`
	ProbeInterval      int    `gorm:"default:0"` // minutes: 0 = passive only, >0 = periodic probe interval
	AutoRecover        bool   `gorm:"default:false"`
	IQEnabled          bool   `gorm:"default:false"`
	IQInterval         int    `gorm:"default:0"` // minutes
	IQQuestion         string `gorm:"type:text"`
	IQKeywords         string `gorm:"size:1024"`
}

func (RouteChannelSettings) TableName() string { return "route_channel_costs" }

func ChannelIQKey(question, keywords, modelName string) string {
	q := strings.TrimSpace(question)
	kw := strings.TrimSpace(keywords)
	m := strings.TrimSpace(modelName)
	if q == "" || strings.Trim(kw, " ,，\r\n\t") == "" || m == "" {
		return ""
	}
	return viewRevision(q + "\x00" + kw + "\x00" + m)
}

func (c RouteChannelSettings) HasActiveProbe() bool {
	return strings.TrimSpace(c.ProbeModel) != "" && c.ProbeInterval > 0
}

func (c RouteChannelSettings) HasActiveIQ() bool {
	return c.IQEnabled &&
		!c.ProbeImage &&
		strings.TrimSpace(c.ProbeModel) != "" &&
		c.IQInterval > 0 &&
		strings.TrimSpace(c.IQQuestion) != "" &&
		strings.Trim(c.IQKeywords, " ,，\r\n\t") != ""
}

func (c RouteChannelSettings) IQKey() string {
	if !c.HasActiveIQ() {
		return ""
	}
	return ChannelIQKey(c.IQQuestion, c.IQKeywords, c.ProbeModel)
}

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

func (v RouteChannelSettings) applyToRule(r *RouteRule) {
	r.Cost = v.Cost
	r.BalanceSource = v.BalanceSource
	r.BalanceCurrency = v.BalanceCurrency
	r.BalanceFloor = v.BalanceFloor
	if v.ProbeConfigured {
		r.probeConfigured = true
		r.Model = v.ProbeModel
		r.Image = v.ProbeImage
		r.ProbeInterval = v.ProbeInterval
		r.AutoRecover = v.AutoRecover
		r.IQEnabled = v.IQEnabled
		r.IQInterval = v.IQInterval
		r.IQQuestion = v.IQQuestion
		r.IQKeywords = v.IQKeywords
	}
}

func (settings routeSettings) apply(p RoutePolicy) {
	for i, r := range p.Rules {
		settings[r.ID].applyToRule(&p.Rules[i])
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
	if hasRouteStrategyTable(DB) {
		items, def, err := loadAllRouteStrategies(DB)
		if err != nil {
			return p, "", nil, err
		}
		if row.Config == "" {
			p = RoutePolicy{Rules: []RouteRule{}}
			applyRouteStrategy(&p, def)
		} else {
			if err := common.UnmarshalJsonStr(row.Config, &p); err != nil {
				return p, "", nil, err
			}
			applyRouteStrategy(&p, resolveGroupStrategy(p, items, def))
		}
	} else {
		if row.Config == "" {
			p = RoutePolicy{Interval: 1, Window: 5, Minimum: 3, Success: 95, Latency: 3000, Rules: []RouteRule{}}
		} else if err := common.UnmarshalJsonStr(row.Config, &p); err != nil {
			return p, "", nil, err
		}
		p.syncRankOrder()
		for i := range p.Presets {
			p.Presets[i].Settings.syncRankOrder()
		}
	}
	members, err := RouteMembers(group)
	if err != nil {
		return p, "", nil, err
	}
	settings, err := readRouteSettings(DB, nil)
	if err != nil {
		return p, "", nil, err
	}
	if p.Enabled {
		p.bindMembers(members)
	}
	settings.apply(p)
	ruleByID := make(map[int]RouteRule, len(p.Rules))
	for _, r := range p.Rules {
		ruleByID[r.ID] = r
	}
	for i, m := range members {
		v := settings[m.ID]
		members[i].Cost = v.Cost
		members[i].RouteBalanceConfig = v.RouteBalanceConfig
		members[i].ProbeConfigured = v.ProbeConfigured
		if v.ProbeConfigured {
			members[i].ProbeModel = v.ProbeModel
			members[i].ProbeImage = v.ProbeImage
			members[i].ProbeInterval = v.ProbeInterval
			members[i].AutoRecover = v.AutoRecover
			members[i].IQEnabled = v.IQEnabled
			members[i].IQInterval = v.IQInterval
			members[i].IQQuestion = v.IQQuestion
			members[i].IQKeywords = v.IQKeywords
		} else if r, ok := ruleByID[m.ID]; ok {
			members[i].ProbeModel = r.Model
			members[i].ProbeImage = r.Image
			members[i].ProbeInterval = r.ProbeInterval
			members[i].AutoRecover = r.AutoRecover
			members[i].IQEnabled = r.IQEnabled
			members[i].IQInterval = r.IQInterval
			members[i].IQQuestion = r.IQQuestion
			members[i].IQKeywords = r.IQKeywords
		}
	}
	return p, settings.revision(row.Revision, members), members, nil
}

type ChannelProbeGroupBinding struct {
	Group        string `json:"group"`
	Auto         bool   `json:"auto"`
	Managed      bool   `json:"managed"`
	StrategyName string `json:"strategy_name,omitempty"`
	Users        int64  `json:"users"`
}

type ChannelProbeSnapshot struct {
	ChannelID               int                        `json:"channel_id"`
	ChannelType             int                        `json:"channel_type"`
	ClaudeCodeMimic         bool                       `json:"claude_code_mimic"`
	ClaudeCodeCLIVersion    string                     `json:"claude_code_cli_version,omitempty"`
	ClaudeCodeProfileSource string                     `json:"claude_code_profile_source,omitempty"`
	Name                    string                     `json:"name"`
	Enabled         bool                       `json:"enabled"`
	Models          []string                   `json:"models"`
	Groups          []string                   `json:"groups"`
	Cost            *float64                   `json:"cost"`
	ProbeModel      string                     `json:"probe_model"`
	ProbeImage      bool                       `json:"probe_image"`
	ProbeInterval   int                        `json:"probe_interval"`
	AutoRecover     bool                       `json:"auto_recover"`
	IQEnabled       bool                       `json:"iq_enabled"`
	IQInterval      int                        `json:"iq_interval"`
	IQQuestion      string                     `json:"iq_question"`
	IQKeywords      string                     `json:"iq_keywords"`
	BalanceSource   string                     `json:"balance_source"`
	BalanceCurrency string                     `json:"balance_currency"`
	BalanceFloor    float64                    `json:"balance_floor"`
	Health          *RouteHealth               `json:"health,omitempty"`
	Bindings        []ChannelProbeGroupBinding `json:"bindings"`
}

type ChannelProbeUpdateRequest struct {
	Cost            *float64 `json:"cost"`
	ProbeModel      string   `json:"probe_model"`
	ProbeImage      bool     `json:"probe_image"`
	ProbeInterval   int      `json:"probe_interval"`
	AutoRecover     bool     `json:"auto_recover"`
	IQEnabled       bool     `json:"iq_enabled"`
	IQInterval      int      `json:"iq_interval"`
	IQQuestion      string   `json:"iq_question"`
	IQKeywords      string   `json:"iq_keywords"`
	BalanceSource   string   `json:"balance_source"`
	BalanceCurrency string   `json:"balance_currency"`
	BalanceFloor    float64  `json:"balance_floor"`
}

func GetChannelProbeSettings(channelID int) (*ChannelProbeSnapshot, error) {
	var ch Channel
	if err := DB.Select("id", "name", "type", "status", "models", "group", "settings").Where("id = ?", channelID).First(&ch).Error; err != nil {
		return nil, err
	}

	models := make([]string, 0)
	for _, m := range strings.Split(ch.Models, ",") {
		if trimmed := strings.TrimSpace(m); trimmed != "" {
			models = append(models, trimmed)
		}
	}
	slices.Sort(models)
	models = slices.Compact(models)

	groups := make([]string, 0)
	for _, g := range strings.Split(ch.Group, ",") {
		if trimmed := strings.TrimSpace(g); trimmed != "" {
			groups = append(groups, trimmed)
		}
	}

	var rows []GroupRoute
	if err := DB.Select("name", "config").Find(&rows).Error; err != nil {
		return nil, err
	}
	settings, err := readRouteSettings(DB, rows)
	if err != nil {
		return nil, err
	}
	shared := settings[channelID]
	probeModel := shared.ProbeModel
	probeImage := shared.ProbeImage
	probeInterval := shared.ProbeInterval
	autoRecover := shared.AutoRecover
	iqEnabled := shared.IQEnabled
	iqInterval := shared.IQInterval
	iqQuestion := shared.IQQuestion
	iqKeywords := shared.IQKeywords
	if !shared.ProbeConfigured {
		var strategies []RouteStrategy
		var defaultStrategy RouteStrategy
		useLibrary := hasRouteStrategyTable(DB)
		if useLibrary {
			if items, def, lErr := loadAllRouteStrategies(DB); lErr == nil {
				strategies, defaultStrategy = items, def
			} else {
				useLibrary = false
			}
		}
		for _, row := range rows {
			if row.Config == "" {
				continue
			}
			var p RoutePolicy
			if err := common.UnmarshalJsonStr(row.Config, &p); err != nil {
				continue
			}
			if useLibrary {
				applyRouteStrategy(&p, resolveGroupStrategy(p, strategies, defaultStrategy))
			}
			for _, r := range p.Rules {
				if r.ID != channelID {
					continue
				}
				if r.Model != "" || r.Image {
					if probeModel == "" {
						probeModel = r.Model
					}
					probeImage = probeImage || r.Image
					if probeInterval == 0 && p.Enabled && p.Interval > 0 {
						probeInterval = p.Interval
					}
					autoRecover = autoRecover || p.Auto
					if !iqEnabled && p.Enabled && p.IQ && !r.Image && r.Model != "" &&
						strings.TrimSpace(p.Question) != "" && strings.Trim(p.Keywords, " ,，\r\n\t") != "" {
						iqEnabled = true
						iqInterval = max(1, p.IQInterval)
						iqQuestion = strings.TrimSpace(p.Question)
						iqKeywords = strings.TrimSpace(p.Keywords)
					}
				}
			}
		}
	}

	currency := shared.BalanceCurrency
	if currency == "" {
		currency = "USD"
	}

	bindings := make([]ChannelProbeGroupBinding, 0, len(groups))
	var sharedHealth *RouteHealth
	if overview, err := RouteOverview(); err == nil {
		for _, item := range overview {
			if item.ID != channelID {
				continue
			}
			bindings = append(bindings, ChannelProbeGroupBinding{
				Group:        item.Group,
				Auto:         item.Auto,
				Managed:      item.Managed,
				StrategyName: item.StrategyName,
				Users:        item.Health.Users,
			})
			if sharedHealth == nil || (item.Health.ChannelUsers+item.Health.Probes) > (sharedHealth.ChannelUsers+sharedHealth.Probes) {
				h := item.Health
				sharedHealth = &h
			}
		}
	}

	ccProfile := model_setting.GetClaudeCodeClientProfile()
	return &ChannelProbeSnapshot{
		ChannelID:               ch.Id,
		ChannelType:             ch.Type,
		ClaudeCodeMimic:         ch.GetOtherSettings().ClaudeCodeMimic,
		ClaudeCodeCLIVersion:    ccProfile.CLIVersion,
		ClaudeCodeProfileSource: ccProfile.Source,
		Name:                    ch.Name,
		Enabled:         ch.Status == common.ChannelStatusEnabled,
		Models:          models,
		Groups:          groups,
		Cost:            shared.Cost,
		ProbeModel:      probeModel,
		ProbeImage:      probeImage,
		ProbeInterval:   probeInterval,
		AutoRecover:     autoRecover,
		IQEnabled:       iqEnabled,
		IQInterval:      iqInterval,
		IQQuestion:      iqQuestion,
		IQKeywords:      iqKeywords,
		BalanceSource:   shared.BalanceSource,
		BalanceCurrency: currency,
		BalanceFloor:    shared.BalanceFloor,
		Health:          sharedHealth,
		Bindings:        bindings,
	}, nil
}

func SaveChannelProbeSettings(channelID int, req ChannelProbeUpdateRequest, operate bool) error {
	if channelID <= 0 {
		return errors.New("invalid channel id")
	}
	var ch Channel
	if err := DB.Select("id", "models", "group").Where("id = ?", channelID).First(&ch).Error; err != nil {
		return err
	}

	probeModel := strings.TrimSpace(req.ProbeModel)
	if probeModel != "" {
		hasModel := false
		for _, m := range strings.Split(ch.Models, ",") {
			if strings.TrimSpace(m) == probeModel {
				hasModel = true
				break
			}
		}
		if !hasModel {
			return errors.New("probe model is not configured on this channel")
		}
	}

	if req.Cost != nil && *req.Cost < 0 {
		return errors.New("cost must be non-negative")
	}
	if req.BalanceFloor < 0 {
		return errors.New("balance floor must be non-negative")
	}
	if req.ProbeInterval < 0 || req.ProbeInterval > 1440 {
		return errors.New("probe interval must be between 0 and 1440 minutes")
	}
	if req.IQInterval < 0 || req.IQInterval > 1440 {
		return errors.New("iq interval must be between 0 and 1440 minutes")
	}
	iqQuestion := strings.TrimSpace(req.IQQuestion)
	iqKeywords := strings.TrimSpace(req.IQKeywords)
	iqEnabled := req.IQEnabled && !req.ProbeImage
	if iqEnabled {
		if probeModel == "" {
			return errors.New("IQ checks require an active probe model")
		}
		if req.IQInterval < 1 || req.IQInterval > 1440 {
			return errors.New("iq interval must be between 1 and 1440 minutes")
		}
		if iqQuestion == "" || strings.Trim(iqKeywords, " ,，\r\n\t") == "" {
			return errors.New("IQ checks require a question and at least one keyword")
		}
	}

	balCfg := RouteRule{
		BalanceSource:   strings.TrimSpace(req.BalanceSource),
		BalanceCurrency: strings.TrimSpace(req.BalanceCurrency),
		BalanceFloor:    req.BalanceFloor,
	}.balanceConfig()
	if !ValidBalanceSource(balCfg.BalanceSource) || (balCfg.BalanceCurrency != "" && balCfg.BalanceCurrency != "USD" && balCfg.BalanceCurrency != "CNY") {
		return errors.New("invalid balance source or currency")
	}

	return DB.Transaction(func(tx *gorm.DB) error {
		var rows []GroupRoute
		if err := tx.Find(&rows).Error; err != nil {
			return err
		}
		settings, err := readRouteSettings(tx, rows)
		if err != nil {
			return err
		}
		prev := settings[channelID]
		balanceChanged := balCfg != prev.RouteBalanceConfig
		probeChanged := !prev.ProbeConfigured ||
			probeModel != prev.ProbeModel ||
			req.ProbeImage != prev.ProbeImage ||
			req.ProbeInterval != prev.ProbeInterval ||
			req.AutoRecover != prev.AutoRecover ||
			iqEnabled != prev.IQEnabled ||
			req.IQInterval != prev.IQInterval ||
			iqQuestion != prev.IQQuestion ||
			iqKeywords != prev.IQKeywords
		if (balanceChanged || (probeChanged && (probeModel != "" || req.AutoRecover || iqEnabled))) && !operate {
			return ErrRouteOperate
		}

		next := RouteChannelSettings{
			ChannelID:          channelID,
			Cost:               req.Cost,
			BalanceConfigured:  true,
			RouteBalanceConfig: balCfg,
			ProbeConfigured:    true,
			ProbeModel:         probeModel,
			ProbeImage:         req.ProbeImage,
			ProbeInterval:      req.ProbeInterval,
			AutoRecover:        req.AutoRecover,
			IQEnabled:          iqEnabled,
			IQInterval:         req.IQInterval,
			IQQuestion:         iqQuestion,
			IQKeywords:         iqKeywords,
		}
		if err := tx.Clauses(clause.OnConflict{
			Columns: []clause.Column{{Name: "channel_id"}},
			DoUpdates: clause.AssignmentColumns([]string{
				"cost",
				"balance_configured",
				"balance_source",
				"balance_currency",
				"balance_floor",
				"probe_configured",
				"probe_model",
				"probe_image",
				"probe_interval",
				"auto_recover",
				"iq_enabled",
				"iq_interval",
				"iq_question",
				"iq_keywords",
			}),
		}).Create(&next).Error; err != nil {
			return err
		}

		// Mirror channel-owned cost, balance, and probe target onto existing group rules
		// without touching group-level threshold or strategy fields.
		for _, row := range rows {
			if row.Config == "" {
				continue
			}
			var p RoutePolicy
			if err := common.UnmarshalJsonStr(row.Config, &p); err != nil {
				continue
			}
			touched := false
			for i := range p.Rules {
				if p.Rules[i].ID != channelID {
					continue
				}
				p.Rules[i].Cost = req.Cost
				p.Rules[i].BalanceSource = balCfg.BalanceSource
				p.Rules[i].BalanceCurrency = balCfg.BalanceCurrency
				p.Rules[i].BalanceFloor = balCfg.BalanceFloor
				p.Rules[i].Model = probeModel
				p.Rules[i].Image = req.ProbeImage
				touched = true
			}
			if !touched {
				continue
			}
			raw, err := json.Marshal(p)
			if err != nil {
				return err
			}
			if err := tx.Model(&GroupRoute{}).Where("name = ?", row.Name).Update("config", string(raw)).Error; err != nil {
				return err
			}
		}
		return nil
	})
}
