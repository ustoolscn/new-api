package model

import (
	"crypto/sha256"
	"encoding/hex"
	"sort"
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
	FallbackModels    []string    `json:"fallback_models,omitempty"`
	PreferredModels   []string    `json:"preferred_models,omitempty"`
	TrafficAt         int64       `json:"traffic_at,omitempty"`
	TodayCost         *float64    `json:"today_cost"`
	TodayBilled       *int64      `json:"today_billed"`
	TodayProfit       *float64    `json:"today_profit"`
	Minimum           int         `json:"minimum,omitempty"`
	ProbeMinimum      int         `json:"probe_minimum,omitempty"`
	StrategyID        int         `json:"strategy_id,omitempty"`
	StrategyName      string      `json:"strategy_name,omitempty"`
	StrategyIsDefault bool        `json:"strategy_is_default,omitempty"`
	ActivePreset      string      `json:"active_preset,omitempty"`
	Ranking           string      `json:"ranking,omitempty"`
	RankOrder         []string    `json:"rank_order,omitempty"`
	Auto              bool        `json:"auto"`
	BalanceCurrency   string      `json:"balance_currency"`
	BalanceSource     string      `json:"balance_source"`
	BalanceFloor      float64     `json:"balance_floor"`
	WindowEnd         int64       `json:"window_end"`
	Cost              *float64    `json:"cost"`
	GroupRatio        float64     `json:"group_ratio"`
	Group             string      `json:"group"`
	ID                int         `json:"id"`
	Name              string      `json:"name"`
	Enabled           bool        `json:"enabled"`
	Managed           bool        `json:"managed"`
	Priority          int         `json:"priority"`
	Weight            int         `json:"weight"`
	Window            int         `json:"window"`
	Health            RouteHealth `json:"health"`
}

func passiveHealth(totals map[routeKey]routeTotals, group string, id int, now int64) RouteHealth {
	text := totals[routeKey{revision: group, id: id}]
	images := totals[routeKey{revision: group, id: id, image: true}]
	h := text.health(RoutePolicy{}, now)
	ih := images.health(RoutePolicy{}, now)
	var traffic routeTotals
	traffic.combineTraffic(&text)
	traffic.combineTraffic(&images)
	if text.history == nil {
		text.history = images.history
	} else if images.history != nil {
		merged := append([]RouteCheck(nil), text.history...)
		for i, slot := range images.history {
			if slot.At > 0 {
				merged[i].From, merged[i].Until = slot.From, slot.Until
			}
			merged[i].At = max(merged[i].At, slot.At)
			merged[i].Total += slot.Total
			merged[i].Passed += slot.Passed
		}
		text.history = merged
	}
	traffic.history = text.history
	combined := traffic.health(RoutePolicy{}, now)
	combined.TTFTSamples = h.TTFTSamples
	combined.TTFT, combined.TotalMS = h.TTFT, ih.TTFT
	combined.Latency = h.Latency
	combined.Latency.Image = ih.Latency.Image
	combined.LastUserAt = max(text.lastUserAt, images.lastUserAt)
	// A display-only interval has no health policy or threshold to breach.
	combined.SuccessLimit, combined.RateMinimum = 0, 0
	combined.ShortBad, combined.RateBad = false, false
	combined.Bad, combined.Ready = false, false
	return combined
}

// Passive groups display the same paid IQ answers without making routing
// decisions. Collect once per channel and window, even for multiple groups.
func passiveIQHistory(groups routeScopes, settings routeSettings, window int, now int64) (map[int]RouteHealth, error) {
	s := RouteState{
		Policy:    RoutePolicy{Window: window},
		Rules:     make(map[int]RouteRule),
		Health:    make(map[int]RouteHealth),
		refreshed: now,
	}
	for id := range groups {
		v := settings[id]
		if !v.ProbeConfigured || !v.HasActiveIQ() {
			continue
		}
		r := RouteRule{ID: id}
		v.applyToRule(&r)
		s.Rules[id] = r
	}
	if err := s.applyProbeHistory(now); err != nil {
		return nil, err
	}
	return s.Health, s.extendIQHistory(s.Health)
}

func RouteOverview() ([]RouteOverviewRow, error) {
	var abilities []Ability
	if err := DB.Select(commonGroupCol + ", channel_id, model, enabled, priority, weight").Order(commonGroupCol + ", channel_id, model").Find(&abilities).Error; err != nil {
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
	type binding struct {
		RouteGroup string
		ChannelID  int
	}
	type target struct{ group, model string }
	states := map[string]*RouteState{}
	var bindings []binding
	active := map[binding]bool{}
	candidates := map[target][]Ability{}
	for _, a := range abilities {
		b := binding{a.Group, a.ChannelId}
		if _, seen := active[b]; !seen {
			bindings = append(bindings, b)
			active[b] = false
		}
		if _, seen := states[a.Group]; !seen {
			states[a.Group] = CurrentRoute(a.Group)
		}
		if c := byID[a.ChannelId]; a.Enabled && c != nil && c.Status == common.ChannelStatusEnabled {
			active[b] = true
			k := target{a.Group, a.Model}
			candidates[k] = append(candidates[k], a)
		}
	}
	// Ask the serving selector for the first tier before per-request retries.
	preferred := map[binding][]string{}
	fallback := map[binding][]string{}
	for k, items := range candidates {
		state := states[k.group]
		if state == nil {
			state = &RouteState{}
		}
		decision := state.decide(items, true)
		for _, id := range decision.selected {
			b := binding{k.group, id}
			preferred[b] = append(preferred[b], k.model)
			if decision.fallback {
				fallback[b] = append(fallback[b], k.model)
			}
		}
	}
	window := 5
	var strategies []RouteStrategy
	var defaultStrategy RouteStrategy
	useLibrary := hasRouteStrategyTable(DB)
	if useLibrary {
		var err error
		strategies, defaultStrategy, err = loadAllRouteStrategies(DB)
		if err != nil {
			return nil, err
		}
		if defaultStrategy.Settings.Window > 0 {
			window = defaultStrategy.Settings.Window
		}
	}
	now := time.Now().Unix()
	var recent []RouteActivity
	if err := DB.Where("stamp > ? AND stamp <= ?", now-60, now).Find(&recent).Error; err != nil {
		return nil, err
	}
	dispatched := map[binding]int64{}
	for _, a := range recent {
		dispatched[binding{a.RouteGroup, a.ChannelID}] = a.Stamp
	}
	ratios := ratio_setting.GetGroupRatioCopy()
	var configs []GroupRoute
	if err := DB.Select("name", "config", "revision", "sample_revision").Find(&configs).Error; err != nil {
		return nil, err
	}
	settings, err := readRouteSettings(DB, configs)
	if err != nil {
		return nil, err
	}
	balances, err := settings.balances()
	if err != nil {
		return nil, err
	}
	windows := map[string]int{}
	revisions := map[string]string{}
	saved := map[string]map[int]RouteRule{}
	groupStrategies := map[string]RouteStrategy{}
	for _, cfg := range configs {
		if cfg.Config == "" {
			if useLibrary {
				groupStrategies[cfg.Name] = defaultStrategy
				windows[cfg.Name] = window
			}
			continue
		}
		var p RoutePolicy
		if err := common.UnmarshalJsonStr(cfg.Config, &p); err != nil {
			return nil, err
		}
		if useLibrary {
			matched := resolveGroupStrategy(p, strategies, defaultStrategy)
			groupStrategies[cfg.Name] = matched
			windows[cfg.Name] = matched.Settings.Window
		} else {
			windows[cfg.Name] = p.Window
		}
		revisions[cfg.Name] = cfg.SampleRevision
		if cfg.SampleRevision == "" {
			revisions[cfg.Name] = cfg.Revision
		}
		saved[cfg.Name] = map[int]RouteRule{}
		for _, r := range p.Rules {
			saved[cfg.Name][r.ID] = r
		}
	}
	passive := map[int]routeScopes{}
	display := map[string]map[int]RouteHealth{}
	for group, s := range states {
		if s != nil {
			health, err := s.DisplayHealth()
			if err != nil {
				return nil, err
			}
			display[group] = health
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
		row := RouteOverviewRow{WindowEnd: now, GroupRatio: ratio, Cost: settings[c.Id].Cost, Group: b.RouteGroup, ID: c.Id, Name: c.Name, Enabled: active[b], PreferredModels: preferred[b], TrafficAt: dispatched[b], Priority: int(c.GetPriority()), Weight: c.GetWeight(), Window: window}
		sort.Strings(row.PreferredModels)
		row.FallbackModels = fallback[b]
		sort.Strings(row.FallbackModels)
		if useLibrary {
			matched, ok := groupStrategies[b.RouteGroup]
			if !ok {
				matched = defaultStrategy
			}
			row.StrategyID = matched.ID
			row.StrategyName = matched.Name
			row.StrategyIsDefault = matched.IsDefault
			row.ActivePreset = matched.Name
		}
		if s := states[b.RouteGroup]; s != nil {
			if s.Policy.StrategyID > 0 {
				row.StrategyID = s.Policy.StrategyID
				row.StrategyName = s.Policy.StrategyName
				row.StrategyIsDefault = s.Policy.StrategyDefault
			}
			row.ActivePreset, row.Ranking, row.Auto = s.Policy.ActivePreset, s.Policy.Ranking, s.Policy.Auto
			row.RankOrder = s.Policy.rankOrder()
			if rule, ok := s.Rules[c.Id]; ok {
				row.Managed = true
				row.Minimum, row.ProbeMinimum = s.Policy.Minimum, s.Policy.ProbeMinimum
				row.WindowEnd = s.refreshed
				row.Priority, row.Weight, row.Window = rule.Priority, rule.Weight, s.Policy.Window
				row.Health = display[b.RouteGroup][c.Id]
			}
		}
		if !row.Managed {
			if windows[b.RouteGroup] > 0 {
				row.Window = windows[b.RouteGroup]
			}
			if passive[row.Window] == nil {
				passive[row.Window] = routeScopes{}
			}
			r := saved[b.RouteGroup][c.Id]
			r.ID = c.Id
			if v := settings[c.Id]; v.ProbeConfigured {
				r.Model = v.ProbeModel
				r.Image = v.ProbeImage
			}
			passive[row.Window].add(b.RouteGroup, revisions[b.RouteGroup], r)
		}
		rows = append(rows, row)
	}
	for minutes, groups := range passive {
		totals, err := loadRouteTotals(groups, minutes, now)
		if err != nil {
			return nil, err
		}
		iq, err := passiveIQHistory(groups, settings, minutes, now)
		if err != nil {
			return nil, err
		}
		for i := range rows {
			row := &rows[i]
			if row.Managed || row.Window != minutes {
				continue
			}
			row.Health = passiveHealth(totals, row.Group, row.ID, now)
			row.Health.RouteIQHealth = iq[row.ID].RouteIQHealth
			row.Health.HistoryMinutes = max(routeHistorySize, minutes)
		}
	}
	// Dispatch includes in-flight requests and retries. Final user samples also
	// cover groups without an active probe schedule. Never count a probe.
	for i := range rows {
		r := &rows[i]
		v := settings[r.ID]
		r.BalanceSource, r.BalanceCurrency, r.BalanceFloor = v.BalanceSource, v.BalanceCurrency, v.BalanceFloor
		r.Health = balances[r.ID].apply(r.Health, v.RouteBalanceConfig, now)
		if at := r.Health.LastUserAt; at > now-60 && at <= now {
			r.TrafficAt = max(at, r.TrafficAt)
		}
	}
	return rows, nil
}

func PassiveRouteHealth(group string, window int, members []RouteMember) (map[int]RouteHealth, error) {
	cfg, rules, err := storedRouteRules(group)
	if err != nil {
		return nil, err
	}
	settings, err := readRouteSettings(DB, nil)
	if err != nil {
		return nil, err
	}
	revisions := routeScopes{}
	for _, m := range members {
		r := rules[m.ID]
		r.ID = m.ID
		if v := settings[m.ID]; v.ProbeConfigured {
			r.Model = v.ProbeModel
			r.Image = v.ProbeImage
		}
		revisions.add(group, cfg.SampleRevision, r)
	}
	now := time.Now().Unix()
	totals, err := loadRouteTotals(revisions, window, now)
	if err != nil {
		return nil, err
	}
	iq, err := passiveIQHistory(revisions, settings, window, now)
	if err != nil {
		return nil, err
	}
	health := map[int]RouteHealth{}
	for _, m := range members {
		h := passiveHealth(totals, group, m.ID, now)
		h.RouteIQHealth = iq[m.ID].RouteIQHealth
		h.HistoryMinutes = max(routeHistorySize, window)
		health[m.ID] = h
	}
	return memberBalances(health, members, now)
}

// Use the same recorded, cost-covered quota as channel usage, scoped to the binding.
func AddRouteProfits(rows []RouteOverviewRow, now time.Time) error {
	if len(rows) == 0 {
		return nil
	}
	start := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location()).Unix()
	type binding struct {
		Group string
		ID    int
	}
	totals := map[binding]ChannelMargin{}
	var records []struct {
		ChannelMargin
		ChannelID int
		UseGroup  string
	}
	err := DB.Table("quota_data").Select("use_group,channel_id,SUM(costed_quota) AS costed_quota,SUM(cost_quota) AS cost_quota,SUM(costed_count) AS costed_count").Where("created_at >= ? AND created_at <= ? AND costed_count > 0", start, now.Unix()).Group("use_group,channel_id").Scan(&records).Error
	if err != nil {
		return err
	}
	for _, row := range records {
		totals[binding{row.UseGroup, row.ChannelID}] = row.ChannelMargin
	}
	CacheQuotaDataLock.Lock()
	for _, item := range CacheQuotaData {
		if item == nil || item.CreatedAt < start || item.CreatedAt > now.Unix() || item.CostedCount == 0 {
			continue
		}
		k := binding{item.UseGroup, item.ChannelID}
		m := totals[k]
		m.add(item.ChannelMargin)
		totals[k] = m
	}
	CacheQuotaDataLock.Unlock()
	for i, r := range rows {
		m := totals[binding{r.Group, r.ID}]
		if m.CostedCount > 0 {
			profit := float64(m.CostedQuota) - m.CostQuota
			rows[i].TodayProfit = &profit
			rows[i].TodayCost = &m.CostQuota
			rows[i].TodayBilled = &m.CostedQuota
		}
	}
	return nil
}
