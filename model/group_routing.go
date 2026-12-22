package model

import (
	"errors"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/availability"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type GroupRoute struct {
	Name           string `gorm:"primaryKey;size:64"`
	SampleRevision string `gorm:"size:40"`
	Revision       string `gorm:"size:40"`
	Config         string `gorm:"type:text"`
	NextProbe      int64
	// Retain the old cooldown columns for rollback.
	NextAlert         int64
	NextFallbackAlert int64  `gorm:"default:0"`
	NextBalanceAlert  int64  `gorm:"default:0"`
	NextIQ            int64  `gorm:"default:0"`
	Decisions         string `gorm:"type:text"`
	RecoveryState     string `gorm:"type:text" json:"-"`
	OpenOutages       string `gorm:"type:text" json:"-"`
	DecisionSince     string `gorm:"type:text"`
	DecisionVersion   int64  `gorm:"default:0"`
}

type RouteRule struct {
	probeConfigured bool
	Image           bool     `json:"image"`
	BalanceSource   string   `json:"balance_source"`
	BalanceCurrency string   `json:"balance_currency,omitempty"`
	BalanceFloor    float64  `json:"balance_floor"`
	Cost            *float64 `json:"cost"`
	ID              int      `json:"id"`
	Priority        int      `json:"priority"`
	Weight          int      `json:"weight"`
	Model           string   `json:"model"`
	ProbeInterval   int      `json:"probe_interval,omitempty"`
	AutoRecover     bool     `json:"auto_recover,omitempty"`
	IQEnabled       bool     `json:"iq_enabled,omitempty"`
	IQInterval      int      `json:"iq_interval,omitempty"`
	IQQuestion      string   `json:"iq_question,omitempty"`
	IQKeywords      string   `json:"iq_keywords,omitempty"`
}

// Presets contain only decision settings. Group switches and channel bindings stay live.
type RoutePreset struct {
	StrategyID       int         `json:"strategy_id,omitempty"`
	StrategyRevision string      `json:"strategy_revision,omitempty"`
	Local            bool        `json:"local,omitempty"`
	Name             string      `json:"name"`
	Settings         RoutePolicy `json:"settings"`
}

type RoutePolicy struct {
	StrategyID       int           `json:"strategy_id,omitempty"`
	StrategyRevision string        `json:"strategy_revision,omitempty"`
	StrategyName     string        `json:"strategy_name,omitempty"`
	StrategyDefault  bool          `json:"strategy_is_default,omitempty"`
	Presets          []RoutePreset `json:"presets,omitempty"`
	ActivePreset     string        `json:"active_preset,omitempty"`
	HoldMinutes      int           `json:"hold_minutes"`
	RecoveryProbes   int           `json:"recovery_probes"`
	ProbeMinimum     int           `json:"probe_minimum"`
	SlowWindow       int           `json:"slow_window"`
	SlowMS           int           `json:"slow_ms"`
	SlowPercent      float64       `json:"slow_percent"`
	SlowMinimum      int           `json:"slow_minimum"`
	DisableSlow      bool          `json:"disable_slow"`
	Ranking          string        `json:"ranking"` // First criterion for readers of the single-field format.
	CostBandPercent  float64       `json:"cost_band_percent"`
	RankOrder        []string      `json:"rank_order,omitempty"`
	RequireLatestIQ  *bool         `json:"require_latest_iq"`
	IQMinimum        int           `json:"iq_minimum"`
	IQSuccess        float64       `json:"iq_success"`
	ImageLatency     int           `json:"image_latency"`
	Parallel         bool          `json:"parallel"`
	ParallelLimit    int           `json:"parallel_limit"`
	IQ               bool          `json:"iq"`
	IQInterval       int           `json:"iq_interval"`
	Question         string        `json:"question"`
	Keywords         string        `json:"keywords"`
	Enabled          bool          `json:"enabled"`
	Auto             bool          `json:"auto"`
	Email            bool          `json:"email"`
	Interval         int           `json:"interval"`
	Window           int           `json:"window"`
	Minimum          int           `json:"minimum"`
	Success          float64       `json:"success"` // Legacy mixed-rate policy, retained for rollback.
	ShortMinimum     int           `json:"short_minimum"`
	ShortSuccess     float64       `json:"short_success"`
	LongDays         int           `json:"long_days"`
	LongMinimum      int           `json:"long_minimum"`
	LongSuccess      float64       `json:"long_success"`
	Latency          int           `json:"latency"`
	Rules            []RouteRule   `json:"rules"`
}

type RouteMember struct {
	RouteBalanceConfig
	autoDisabled    bool
	Cost            *float64 `json:"cost"`
	ID              int      `json:"id"`
	Name            string   `json:"name"`
	Models          []string `json:"models"`
	Enabled         bool     `json:"enabled"`
	Priority        int      `json:"priority"`
	Weight          int      `json:"weight"`
	ProbeConfigured bool     `json:"probe_configured,omitempty"`
	ProbeModel      string   `json:"probe_model,omitempty"`
	ProbeImage      bool     `json:"probe_image,omitempty"`
	ProbeInterval   int      `json:"probe_interval,omitempty"`
	AutoRecover     bool     `json:"auto_recover,omitempty"`
	IQEnabled       bool     `json:"iq_enabled,omitempty"`
	IQInterval      int      `json:"iq_interval,omitempty"`
	IQQuestion      string   `json:"iq_question,omitempty"`
	IQKeywords      string   `json:"iq_keywords,omitempty"`
}

func RouteMembers(group string) ([]RouteMember, error) {
	var abilities []Ability
	if err := DB.Where(commonGroupCol+" = ?", group).Order("channel_id, model").Find(&abilities).Error; err != nil {
		return nil, err
	}
	members := []RouteMember{}
	ids := []int{}
	for _, a := range abilities {
		if len(ids) == 0 || ids[len(ids)-1] != a.ChannelId {
			ids = append(ids, a.ChannelId)
			members = append(members, RouteMember{ID: a.ChannelId})
		}
		m := &members[len(members)-1]
		m.Models = append(m.Models, a.Model)
		m.Enabled = m.Enabled || a.Enabled
	}
	if len(ids) == 0 {
		return members, nil
	}
	var channels []Channel
	if err := DB.Select("id", "name", "priority", "weight", "status").Where("id IN ?", ids).Order("id").Find(&channels).Error; err != nil {
		return nil, err
	}
	byID := map[int]*Channel{}
	for i := range channels {
		byID[channels[i].Id] = &channels[i]
	}
	for i := range members {
		m := &members[i]
		if c := byID[m.ID]; c != nil {
			m.Name = c.Name
			m.Priority = int(c.GetPriority())
			m.Weight = c.GetWeight()
			m.Enabled = m.Enabled && c.Status == common.ChannelStatusEnabled
			m.autoDisabled = c.Status == common.ChannelStatusAutoDisabled
		} else {
			m.Enabled = false
		}
	}
	return members, nil
}

// Abilities determine membership. Saved rules override the channel's defaults,
// including explicit zeroes, but never keep a removed binding in the snapshot.
func (p *RoutePolicy) bindMembers(members []RouteMember) {
	saved := make(map[int]RouteRule, len(p.Rules))
	for _, rule := range p.Rules {
		saved[rule.ID] = rule
	}
	p.Rules = make([]RouteRule, 0, len(members))
	for _, member := range members {
		rule, ok := saved[member.ID]
		if !ok {
			rule = RouteRule{ID: member.ID, Priority: member.Priority, Weight: member.Weight}
		}
		p.Rules = append(p.Rules, rule)
	}
}

// Read all configured groups in one query per refresh, not per group or
// model. Include disabled bindings for health display and recovery. The
// serving selector still takes only enabled abilities as candidates.
func routeBindings(rows []GroupRoute) (map[string][]RouteMember, error) {
	members := make(map[string][]RouteMember)
	var names []string
	for _, row := range rows {
		if row.Config != "" {
			names = append(names, row.Name)
		}
	}
	if len(names) == 0 {
		return members, nil
	}
	var bindings []struct {
		RouteGroup           string
		ID, Priority, Weight int
	}
	groupCol := DB.Statement.Quote("abilities.group")
	err := DB.Table("abilities").
		Select("DISTINCT "+groupCol+" AS route_group, abilities.channel_id AS id, channels.priority, channels.weight").
		Joins("JOIN channels ON channels.id = abilities.channel_id").
		Where(groupCol+" IN ?", names).
		Order("route_group, abilities.channel_id").Scan(&bindings).Error
	if err != nil {
		return nil, err
	}
	for _, b := range bindings {
		members[b.RouteGroup] = append(members[b.RouteGroup], RouteMember{ID: b.ID, Priority: b.Priority, Weight: b.Weight})
	}
	return members, nil
}

func LoadGroupPolicy(group string) (RoutePolicy, error) {
	p, _, err := LoadGroupPolicyVersion(group)
	return p, err
}

func LoadGroupPolicyVersion(group string) (RoutePolicy, string, error) {
	p, revision, _, err := RouteEditor(group)
	return p, revision, err
}

func validateRouteThresholds(p RoutePolicy) error {
	if err := p.validateChannelRates(); err != nil {
		return err
	}
	if !(p.CostBandPercent >= 0 && p.CostBandPercent <= 100) {
		return errors.New("invalid cost band percentage")
	}
	if !p.validRankOrder() {
		return errors.New("invalid or duplicate routing criterion")
	}
	if p.HoldMinutes < 0 || p.HoldMinutes > 1440 || p.RecoveryProbes < 0 || p.RecoveryProbes > 30 {
		return errors.New("invalid hold time or recovery probe count")
	}
	if p.ProbeMinimum < 0 || p.ProbeMinimum > 100000 || p.SlowWindow < 0 || p.SlowWindow > 120 || p.SlowMinimum < 0 || p.SlowMinimum > 100000 || p.SlowPercent < 0 || p.SlowPercent > 100 || (p.SlowMS != 0 && !slices.Contains([]int{1000, 1500, 2000, 2500, 3000, 4000, 5000, 7500, 10000, 15000, 20000, 30000, 45000, 60000, 90000, 120000}, p.SlowMS)) {
		return errors.New("invalid slow-response or probe thresholds")
	}
	if p.IQMinimum < 0 || p.IQMinimum > 30 || p.IQSuccess < 0 || p.IQSuccess > 100 {
		return errors.New("invalid IQ thresholds")
	}
	if p.ImageLatency < 0 || p.ImageLatency > 600000 || p.Interval < 0 || p.Interval > 1440 || p.Window < 1 || p.Window > 1440 || p.Minimum < 1 || p.Minimum > 100000 || p.Success <= 0 || p.Success > 100 || p.Latency < 1 || p.Latency > 120000 {
		return errors.New("invalid group routing thresholds")
	}
	if p.Parallel && (p.ParallelLimit < 2 || p.ParallelLimit > 100) {
		return errors.New("parallel channel limit must be 2–100")
	}
	if len(p.Question) > 4096 || len(p.Keywords) > 1024 || p.IQInterval < 0 || p.IQInterval > 1440 {
		return errors.New("invalid IQ settings")
	}
	return nil
}

func validateRoutePreset(name string, settings RoutePolicy) error {
	if name == "" || len(name) > 160 || name != strings.TrimSpace(name) {
		return errors.New("invalid strategy name")
	}
	if settings.StrategyID != 0 || settings.StrategyRevision != "" || settings.StrategyName != "" || settings.StrategyDefault ||
		len(settings.Presets) > 0 || settings.ActivePreset != "" || len(settings.Rules) > 0 || settings.Enabled || settings.Auto || settings.Email {
		return errors.New("strategies may only contain decision settings")
	}
	return validateRouteThresholds(settings)
}

func (p *RoutePolicy) resolvePreset() error {
	p.syncRankOrder()
	seen := map[string]bool{}
	for i := range p.Presets {
		preset := &p.Presets[i]
		preset.Settings.syncRankOrder()
		name, settings := preset.Name, preset.Settings
		if seen[name] {
			return errors.New("invalid or duplicate strategy name")
		}
		seen[name] = true
		if err := validateRoutePreset(name, settings); err != nil {
			return err
		}
		if name == p.ActivePreset {
			settings.Enabled, settings.Auto, settings.Email = p.Enabled, p.Auto, p.Email
			settings.Rules, settings.Presets, settings.ActivePreset = p.Rules, p.Presets, name
			*p = settings
		}
	}
	if p.ActivePreset != "" && !seen[p.ActivePreset] {
		return errors.New("unknown strategy")
	}
	return validateRouteThresholds(*p)
}

func SaveGroupPolicy(group string, p RoutePolicy) error { return SaveGroupPolicyVersion(group, p, nil) }

var ErrRouteOperate = errors.New("channel operation permission required")
var ErrRouteChanged = errors.New("routing settings changed, reload before saving")

// A channel edit never accepts group settings or other channels from the client.
func SaveGroupRule(group string, rule RouteRule, revision string, operate bool) error {
	return saveGroupRuleInternal(group, rule, revision, operate, false)
}

// SaveGroupRulePreservingChannel updates only the group-scoped priority and
// weight for a single channel, preserving channel-owned cost, balance, and
// probe/IQ settings from route_channel_costs.
func SaveGroupRulePreservingChannel(group string, rule RouteRule, revision string, operate bool) error {
	return saveGroupRuleInternal(group, rule, revision, operate, true)
}

func saveGroupRuleInternal(group string, rule RouteRule, revision string, operate, preserveChannel bool) error {
	p, current, err := LoadGroupPolicyVersion(group)
	if err != nil {
		return err
	}
	if current != revision {
		if !preserveChannel {
			return ErrRouteChanged
		}
		var rawRow GroupRoute
		if qErr := DB.Select("revision").Where("name = ?", group).Find(&rawRow).Error; qErr != nil || rawRow.Revision != revision {
			return ErrRouteChanged
		}
	}
	if !preserveChannel && p.Enabled && (rule.BalanceSource != "" || (p.Auto && rule.Model != "")) && !operate {
		return ErrRouteOperate
	}
	idx := slices.IndexFunc(p.Rules, func(r RouteRule) bool { return r.ID == rule.ID })
	if idx < 0 {
		if preserveChannel {
			rule = RouteRule{ID: rule.ID, Priority: rule.Priority, Weight: rule.Weight}
		}
		p.Rules = append(p.Rules, rule)
	} else if preserveChannel {
		p.Rules[idx].Priority = rule.Priority
		p.Rules[idx].Weight = rule.Weight
	} else {
		p.Rules[idx] = rule
	}
	return saveGroupPolicyInternal(group, p, &current, operate, preserveChannel)
}

func SaveGroupPolicyVersion(group string, p RoutePolicy, expected *string) error {
	return SaveGroupPolicyAs(group, p, expected, true)
}

func SaveGroupPolicyAs(group string, p RoutePolicy, expected *string, operate bool) error {
	return saveGroupPolicyInternal(group, p, expected, operate, false)
}

// SaveGroupPolicyPreservingChannels updates group-level switches, strategy
// binding, and per-group channel priority/weight while keeping channel-owned
// cost, balance, and probe/IQ configuration authoritative in route_channel_costs.
func SaveGroupPolicyPreservingChannels(group string, p RoutePolicy, expected *string, operate bool) error {
	return saveGroupPolicyInternal(group, p, expected, operate, true)
}

func saveGroupPolicyInternal(group string, p RoutePolicy, expected *string, operate, preserveChannel bool) error {
	if group == "" {
		return errors.New("group required")
	}
	useLibrary := hasRouteStrategyTable(DB)
	if useLibrary {
		if err := bindGroupPolicyStrategy(DB, &p, false); err != nil {
			return err
		}
		if err := validateRouteThresholds(p); err != nil {
			return err
		}
	} else if err := p.resolvePreset(); err != nil {
		return err
	}
	members, err := RouteMembers(group)
	if err != nil {
		return err
	}
	models := map[int]map[string]bool{}
	for _, m := range members {
		models[m.ID] = map[string]bool{}
		for _, name := range m.Models {
			models[m.ID][name] = true
		}
	}
	var prior GroupRoute
	if err := DB.Select("revision", "sample_revision", "config").Where("name = ?", group).Find(&prior).Error; err != nil {
		return err
	}
	var old RoutePolicy
	if prior.Config != "" {
		if err := common.UnmarshalJsonStr(prior.Config, &old); err != nil {
			return err
		}
	}
	if preserveChannel {
		curSettings, err := readRouteSettings(DB, nil)
		if err != nil {
			return err
		}
		oldRuleByID := make(map[int]RouteRule, len(old.Rules))
		for _, r := range old.Rules {
			oldRuleByID[r.ID] = r
		}
		for i, r := range p.Rules {
			v := curSettings[r.ID]
			prevRule := oldRuleByID[r.ID]
			p.Rules[i].Cost = v.Cost
			p.Rules[i].BalanceSource = v.BalanceSource
			p.Rules[i].BalanceCurrency = v.BalanceCurrency
			p.Rules[i].BalanceFloor = v.BalanceFloor
			if v.ProbeConfigured {
				p.Rules[i].Model = v.ProbeModel
				p.Rules[i].Image = v.ProbeImage
			} else {
				p.Rules[i].Model = prevRule.Model
				p.Rules[i].Image = prevRule.Image
			}
			// Clear runtime-hydrated fields so group_routes.config stays clean.
			p.Rules[i].ProbeInterval = 0
			p.Rules[i].AutoRecover = false
			p.Rules[i].IQEnabled = false
			p.Rules[i].IQInterval = 0
			p.Rules[i].IQQuestion = ""
			p.Rules[i].IQKeywords = ""
		}
	}
	for _, r := range p.Rules {
		if r.BalanceCurrency != "" && r.BalanceCurrency != "USD" && r.BalanceCurrency != "CNY" {
			return errors.New("balance currency must be USD or CNY")
		}
		if !ValidBalanceSource(r.BalanceSource) || r.BalanceFloor < 0 || r.BalanceFloor > 1e12 {
			return errors.New("invalid balance source or threshold")
		}
		if r.Cost != nil && (*r.Cost < 0 || *r.Cost > 1000000) {
			return errors.New("invalid channel cost multiplier")
		}
		if models[r.ID] == nil || r.Priority < -1000000 || r.Priority > 1000000 || r.Weight < 0 || r.Weight > 1000000 || (!preserveChannel && r.Model != "" && !models[r.ID][r.Model]) {
			return errors.New("invalid channel, probe model, priority or weight")
		}
		delete(models, r.ID)
	}
	if p.Enabled && (len(models) > 0 || len(p.Rules) == 0) {
		return errors.New("group membership changed, reload channels")
	}
	raw, err := common.Marshal(p)
	if err != nil {
		return err
	}
	if len(raw) > 65535 {
		return errors.New("group policy exceeds 65535 bytes")
	}
	row := GroupRoute{Name: group, Config: string(raw), Revision: common.GetUUID()}
	row.SampleRevision = prior.SampleRevision
	if row.SampleRevision == "" {
		row.SampleRevision = prior.Revision
	}
	if row.SampleRevision == "" {
		row.SampleRevision = row.Revision
	}
	// Give user traffic the first interval before scheduling a paid probe.
	if p.Enabled && p.Interval > 0 {
		row.NextProbe = time.Now().Unix() + int64(p.Interval*60)
	}
	// Preserve running schedules and the previous selection across edits.
	columns := []string{"config", "revision", "sample_revision"}
	if !old.Enabled || !p.Enabled || old.Interval != p.Interval {
		columns = append(columns, "next_probe")
	}
	if !old.Enabled || !old.IQ || !p.IQ || p.IQInterval != old.IQInterval || p.Question != old.Question || p.Keywords != old.Keywords {
		columns = append(columns, "next_iq")
	}
	if !old.Enabled || !old.Auto || !p.Auto || !p.Enabled {
		columns = append(columns, "decisions", "decision_version", "decision_since", "recovery_state")
	}
	if !old.Enabled || !p.Enabled {
		columns = append(columns, "open_outages")
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		// A strategy can change between loading its canonical settings and saving.
		if useLibrary {
			if err := bindGroupPolicyStrategy(tx, &p, true); err != nil {
				return err
			}
		}
		// Serialize edits across groups that share channels, including first-time costs.
		ids := make([]int, 0, len(members))
		for _, m := range members {
			ids = append(ids, m.ID)
		}
		var locked []int
		if err := tx.Model(&Channel{}).Clauses(clause.Locking{Strength: "UPDATE"}).Where("id IN ?", ids).Order("id").Pluck("id", &locked).Error; err != nil {
			return err
		}
		settings, err := readRouteSettings(tx, nil)
		if err != nil {
			return err
		}
		if expected != nil {
			curRev := settings.revision(prior.Revision, members)
			if curRev != *expected && !(preserveChannel && prior.Revision == *expected) {
				return ErrRouteChanged
			}
		}
		if preserveChannel {
			// Re-hydrate channel-owned fields from the locked transaction snapshot before writing.
			oldRuleByID := make(map[int]RouteRule, len(old.Rules))
			for _, r := range old.Rules {
				oldRuleByID[r.ID] = r
			}
			for i, r := range p.Rules {
				v := settings[r.ID]
				prevRule := oldRuleByID[r.ID]
				p.Rules[i].Cost = v.Cost
				p.Rules[i].BalanceSource = v.BalanceSource
				p.Rules[i].BalanceCurrency = v.BalanceCurrency
				p.Rules[i].BalanceFloor = v.BalanceFloor
				if v.ProbeConfigured {
					p.Rules[i].Model = v.ProbeModel
					p.Rules[i].Image = v.ProbeImage
				} else {
					p.Rules[i].Model = prevRule.Model
					p.Rules[i].Image = prevRule.Image
				}
				p.Rules[i].ProbeInterval = 0
				p.Rules[i].AutoRecover = false
				p.Rules[i].IQEnabled = false
				p.Rules[i].IQInterval = 0
				p.Rules[i].IQQuestion = ""
				p.Rules[i].IQKeywords = ""
			}
			marshaled, mErr := common.Marshal(p)
			if mErr != nil {
				return mErr
			}
			row.Config = string(marshaled)
		}
		if prior.Revision == "" {
			if err := tx.Create(&row).Error; err != nil {
				return err
			}
		} else {
			result := tx.Model(&GroupRoute{}).Where("name = ? AND revision = ?", group, prior.Revision).Select(columns).Updates(&row)
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return ErrRouteChanged
			}
		}
		if preserveChannel {
			return nil
		}
		return settings.save(tx, p.Rules, operate)
	})
}

// Batch by second, group, channel and latency bin. SampleData preserves
// the individual observations needed for request percentiles.
type RouteDelta struct {
	ProbeModel                                 string `gorm:"size:40" json:"-"`
	SampleData                                 string `gorm:"type:text" json:"-"`
	samples                                    []RouteSample
	Image                                      bool   `gorm:"default:false"`
	ID                                         int64  `gorm:"primaryKey"`
	Revision                                   string `gorm:"size:40;index:idx_route_window,priority:1"`
	ChannelID                                  int    `gorm:"index:idx_route_channel_time,priority:1"`
	Stamp                                      int64  `gorm:"index;index:idx_route_channel_time,priority:2;index:idx_route_window,priority:2"`
	Requests, Probes, Passed, Timed            int64
	CacheUserID                                int   `gorm:"default:0" json:"-"`
	InputTokens, CacheReadTokens, CacheSamples int64 `gorm:"default:0"`
	Bin                                        int   `gorm:"default:0"` // 0 means no timing, 1..BinCount are the status histogram bins.
	LastProbe, LastStream                      int64
	ProbeOK                                    bool
	IQAt                                       int64
	IQKey                                      string `gorm:"size:40"`
	IQVerdict                                  string `gorm:"size:12"`
}

// IQ observations are channel-scoped. Only an active strategy may gate routing on them.
type RouteIQHealth struct {
	IQLatestBad bool         `json:"iq_latest_bad"`
	IQHistory   []RouteCheck `json:"iq_history,omitempty"`
	IQCount     int          `json:"iq_count"`
	IQPassed    int          `json:"iq_passed"`
	IQRate      float64      `json:"iq_rate"`
	IQBad       bool         `json:"iq_bad"`
	IQWindow    int          `json:"iq_window"`
	IQMinimum   int          `json:"iq_minimum"`
	IQSuccess   float64      `json:"iq_success"`
	IQAt        int64        `json:"iq_at"`
	IQVerdict   string       `json:"iq_verdict"`
}

type RouteHealth struct {
	RouteIQHealth
	Latency RouteLatency `json:"latency,omitzero"`
	// A dashboard read may have a newer poll than the routing snapshot.
	balanceApplied, badBeforeBalance, readyBeforeBalance bool
	ChannelUsers                                         int64 `json:"channel_users"`
	// Percentile observations are anonymous. Input and read totals remain available
	// to existing clients but their ratio is not the per-request P10.
	CacheP10 *RouteCacheUsage `json:"cache_p10,omitempty"`

	BalanceRaw       *float64     `json:"balance_raw,omitempty"`
	CacheHitRate     *float64     `json:"cache_hit_rate"`
	CacheIgnored     int64        `json:"cache_ignored"`
	CacheSamples     int64        `json:"cache_samples"`
	InputTokens      int64        `json:"input_tokens"`
	CacheReadTokens  int64        `json:"cache_read_tokens"`
	LastUserAt       int64        `json:"last_user_at,omitempty"`
	BalanceSeconds   *float64     `json:"balance_seconds"`
	LatencyBad       bool         `json:"latency_bad"`
	LatencyLimit     int          `json:"latency_limit"`
	SuccessLimit     float64      `json:"success_limit"`
	SlowLimit        float64      `json:"slow_limit"`
	Recovered        bool         `json:"recovered"`
	RecoveryPending  bool         `json:"recovery_pending"`
	RecoveryRequired int          `json:"recovery_required"`
	RecoveryCount    int          `json:"recovery_count"`
	SlowCount        int64        `json:"slow_count"`
	SlowTimed        int64        `json:"slow_timed"`
	SlowRate         float64      `json:"slow_rate"`
	SlowWindow       int          `json:"slow_window"`
	SlowMS           int          `json:"slow_ms"`
	SlowBad          bool         `json:"slow_bad"`
	Enough           bool         `json:"enough"`
	History          []RouteCheck `json:"history,omitempty"`
	HistoryMinutes   int          `json:"history_minutes,omitempty"`
	Passed           int64        `json:"passed"`
	TotalMS          *int64       `json:"total_ms"`
	Balance          *float64     `json:"balance"`
	BalanceAt        int64        `json:"balance_at"`
	BalanceUnit      string       `json:"balance_unit"`
	BalanceLow       bool         `json:"balance_low"`
	RateBad          bool         `json:"rate_bad"`
	ShortBad         bool         `json:"short_bad"`
	RatePassed       int64        `json:"rate_passed"`
	RateTotal        int64        `json:"rate_total"`
	RateProbes       int64        `json:"rate_probes"`
	RateProbePassed  int64        `json:"rate_probe_passed"`
	RateMinimum      int          `json:"rate_minimum"`
	RateWindow       int          `json:"rate_window"`
	LongBad          bool         `json:"long_bad"`
	LongPassed       int64        `json:"long_passed"`
	LongTotal        int64        `json:"long_total"`
	LongProbes       int64        `json:"long_probes"`
	LongProbePassed  int64        `json:"long_probe_passed"`
	LongRate         float64      `json:"long_rate"`
	LongMinimum      int          `json:"long_minimum"`
	LongDays         int          `json:"long_days"`
	LongLimit        float64      `json:"long_limit"`
	ProbePassed      int64        `json:"probe_passed"`
	Users            int64        `json:"users"`
	Probes           int64        `json:"probes"`
	Rate             float64      `json:"rate"`
	TTFTSamples      int          `json:"ttft_samples"`
	TTFT             *int64       `json:"ttft"`
	LastProbe        int64        `json:"last_probe"`
	ProbeOK          bool         `json:"probe_ok"`
	Bad              bool         `json:"bad"`
	Ready            bool         `json:"ready"`
}

func (d *RouteDelta) add(s RouteDelta) {
	d.LastStream = max(d.LastStream, s.LastStream)
	d.Requests += s.Requests
	d.Probes += s.Probes
	d.Passed += s.Passed
	d.Timed += s.Timed
	if s.LastProbe > d.LastProbe {
		d.LastProbe = s.LastProbe
		d.ProbeOK = s.ProbeOK
	}
}

type routeTotals struct {
	rates           *routeChannelRates
	otherProbeRates routeRateCounts
	probePassed     int64
	modelUse        map[string]int64
	localRequests   int64
	routeLatencySamples
	cacheIgnored         int64
	cacheRates           []RouteCacheUsage
	lastUserAt           int64
	lastFailure          int64
	probeTimes           []int64
	slowCount, slowTimed int64
	RouteDelta
	histogram [availability.BinCount]int64
	history   []RouteCheck
}

func (d *routeTotals) merge(row RouteDelta) {
	d.add(row)
	d.Image = row.Image
	if row.Probes > 0 {
		d.probePassed += min(row.Probes, row.Passed)
	}
	for _, sample := range row.samples {
		d.routeLatencySamples.addSample(sample, row.Image)
		if row.Probes == 0 && !sample.Probe && sample.OK && sample.CacheMeasured {
			d.addCache(sample.Input, sample.Cached)
		}
	}
	if row.Probes == 0 && row.Requests > 0 {
		// A legacy single measurement is unambiguous. Never treat a batch
		// average as an individual request.
		if len(row.samples) == 0 && row.CacheSamples == 1 && row.Passed > 0 && row.CacheUserID > 0 {
			d.addCache(row.InputTokens, row.CacheReadTokens)
		}
	}
	if row.Bin > 0 && row.Bin <= len(d.histogram) {
		d.histogram[row.Bin-1] += row.Timed
	}
}

// Use the original millisecond readings whenever the batch contains them.
// Only older rows without individual timings need the histogram fallback.
func (d *routeTotals) addSlowSamples(row RouteDelta, limit int) {
	var measured int64
	for _, sample := range row.samples {
		if sample.TTFT != nil && *sample.TTFT >= 0 {
			measured++
			if *sample.TTFT > int64(limit) {
				d.slowCount++
			}
		}
	}
	d.slowTimed += max(measured, row.Timed)
	if row.Timed > measured && row.Bin > availability.BinIndex(int64(limit))+1 {
		d.slowCount += row.Timed - measured
	}
}

func (p RoutePolicy) thresholds() RoutePolicy {
	p.defaultChannelRates()
	p.syncRankOrder()
	if p.HoldMinutes == 0 {
		p.HoldMinutes = 10
	}
	if p.RecoveryProbes == 0 {
		p.RecoveryProbes = 3
	}
	if p.ProbeMinimum == 0 {
		p.ProbeMinimum = min(5, p.Minimum)
	}
	if p.SlowWindow == 0 {
		p.SlowWindow = 3
	}
	p.SlowWindow = min(p.Window, p.SlowWindow)
	if p.SlowMS == 0 {
		p.SlowMS = 10000
	}
	if p.SlowMinimum == 0 {
		p.SlowMinimum = 3
	}
	if p.SlowPercent == 0 {
		p.SlowPercent = 20
	}
	return p
}

func (d routeTotals) health(p RoutePolicy, now int64) RouteHealth {
	h := RouteHealth{LastUserAt: d.lastUserAt, Passed: d.Passed, History: d.history, ChannelUsers: d.Requests, Users: d.localRequests, Probes: d.Probes, LastProbe: d.LastProbe, ProbeOK: d.ProbeOK}
	d.applyCacheP10(&h)
	total := d.Requests + d.Probes
	h.ProbePassed = d.probePassed
	h.Latency = d.latency()
	h.TTFTSamples = len(d.timings)
	if h.Latency.TTFT != nil {
		median := h.Latency.TTFT.P50
		h.TTFT = &median
	} else if bins := availability.HistogramLatency(d.histogram, d.Timed); bins != nil {
		median := bins.P50
		h.TTFT = &median
		if d.Image {
			if h.Latency.Image == nil {
				h.Latency.Image = bins
			}
		} else {
			h.Latency.TTFT = bins
		}
	}
	p = p.thresholds()
	d.applyChannelRates(&h, p)
	enough := total >= int64(p.Minimum) || (p.ProbeMinimum > 0 && d.Probes >= int64(p.ProbeMinimum))
	h.Enough = enough
	if !p.DisableSlow && p.SlowWindow > 0 {
		h.SlowWindow, h.SlowMS = p.SlowWindow, p.SlowMS
		h.SlowCount, h.SlowTimed = d.slowCount, d.slowTimed
		if rate := availability.Percentage(d.slowTimed, d.slowCount); rate != nil {
			h.SlowRate = *rate
			h.SlowBad = d.slowCount >= int64(p.SlowMinimum) && float64(d.slowCount)*100 >= float64(d.slowTimed)*p.SlowPercent
		}
	}
	h.LatencyLimit, h.SlowLimit = p.Latency, p.SlowPercent
	// Count real and probe timings together. Untimed attempts only affect availability.
	latencyEnough := h.TTFTSamples == 0 || h.TTFTSamples >= min(3, p.Minimum)
	h.LatencyBad = enough && latencyEnough && h.TTFT != nil && *h.TTFT > int64(p.Latency)
	h.Bad = h.SlowBad || h.RateBad || h.LatencyBad
	recent := now - int64(p.Interval*120)
	h.Ready = enough && latencyEnough && !h.Bad && h.TTFT != nil && ((h.ProbeOK && h.LastProbe >= recent) || (d.LastStream > h.LastProbe && d.LastStream >= recent))
	return h
}

type RouteState struct {
	recovery   map[int]*routeRecovery
	modelUse   map[int]map[string]int64
	costBands  map[int]float64
	preferred  map[string][]int
	since      map[string]int64
	GroupRatio float64
	GroupRoute
	Policy    RoutePolicy
	Rules     map[int]RouteRule
	Health    map[int]RouteHealth
	Overall   RouteHealth
	refreshed int64
}

type routeTable map[string]*RouteState

var routes atomic.Pointer[routeTable]

func CurrentRoute(group string) *RouteState {
	if table := routes.Load(); table != nil {
		return (*table)[group]
	}
	return nil
}

type routeKey struct {
	probeModel string
	image      bool
	revision   string
	id         int
	bin        int
	stamp      int64
}

var deltaMu, refreshMu sync.Mutex
var pendingRoutes = map[routeKey][]RouteDelta{}

func (s *RouteState) Observe(id int, probe, ok bool, ms int64, hasTTFT bool, meta ...RouteSample) {
	if s == nil {
		return
	}
	if _, found := s.Rules[id]; !found {
		return
	}
	revision := s.SampleRevision
	if !probe {
		revision = viewRevision(s.Name)
	}
	sample := RouteSample{Stream: !s.Rules[id].Image}
	if len(meta) > 0 {
		sample = meta[0]
	}
	sample.Model = s.Rules[id].Model
	observeRouteDelta(revision, id, probe, ok, ms, hasTTFT, s.Rules[id].Image, sample)
}

func ObserveRouteUser(group string, id int, ok bool, ms int64, hasTTFT bool, meta ...RouteSample) {
	if id <= 0 {
		return
	}
	observeRouteDelta(viewRevision(group), id, false, ok, ms, hasTTFT, false, meta...)
}

func ObserveRouteImage(group string, id int, ok bool, ms int64, meta ...RouteSample) {
	if id > 0 {
		observeRouteDelta(viewRevision(group), id, false, ok, ms, ok, true, meta...)
	}
}

func observeRouteDelta(revision string, id int, probe, ok bool, ms int64, hasTTFT, image bool, meta ...RouteSample) {
	now := time.Now().Unix()
	bin := 0
	if hasTTFT && ms >= 0 {
		bin = availability.BinIndex(ms) + 1
	}
	var sample RouteSample
	if len(meta) > 0 {
		sample = meta[0]
	}
	k := routeKey{image: image, revision: revision, id: id, bin: bin, stamp: now}
	if probe && sample.Model != "" {
		k.probeModel = viewRevision(sample.Model)
	}
	sample.CacheMeasured = ok && !probe && sample.UserID > 0 && availability.ValidInputUsage(sample.Input, sample.Cached)
	if !sample.CacheMeasured {
		sample.Cached = 0
	}
	deltaMu.Lock()
	defer deltaMu.Unlock()
	// Keep individual samples together within the existing per-second batch.
	batch := pendingRoutes[k]
	if len(batch) == 0 || len(batch[len(batch)-1].samples) >= 16 {
		batch = append(batch, RouteDelta{})
	}
	d := &batch[len(batch)-1]
	sample.At, sample.Probe, sample.OK, sample.Image = now, probe, ok, image
	if len(sample.Model) > 384 {
		sample.Model = ""
	}
	if len(sample.RequestID) > 128 {
		sample.RequestID = ""
	}
	if image {
		sample.Duration = &ms
	} else if bin > 0 {
		sample.TTFT = &ms
	}
	d.samples = append(d.samples, sample)
	d.Image = image
	d.Stamp = now
	d.Revision = revision
	d.ChannelID = id
	if probe {
		d.ProbeModel = k.probeModel
		d.Probes++
		d.LastProbe = now
		d.ProbeOK = ok
	} else {
		d.Requests++
		if sample.CacheMeasured {
			d.InputTokens += sample.Input
			d.CacheReadTokens += sample.Cached
			d.CacheSamples++
		}
		if ok && bin > 0 {
			d.LastStream = now
		}
	}
	if ok {
		d.Passed++
	}
	d.Bin = bin
	if bin > 0 {
		d.Timed++
	}
	pendingRoutes[k] = batch
}

func FlushRoutes() error {
	deltaMu.Lock()
	batch := pendingRoutes
	pendingRoutes = map[routeKey][]RouteDelta{}
	deltaMu.Unlock()
	if len(batch) == 0 {
		return nil
	}
	rows := make([]RouteDelta, 0, len(batch))
	for _, part := range batch {
		for _, d := range part {
			d.encodeSamples()
			rows = append(rows, d)
		}
	}
	if err := DB.CreateInBatches(&rows, 50).Error; err != nil {
		deltaMu.Lock()
		defer deltaMu.Unlock()
		for k, part := range batch {
			pendingRoutes[k] = append(part, pendingRoutes[k]...)
		}
		return err
	}
	return nil
}

func RefreshRoutes() ([]*RouteState, error) {
	return refreshRoutesAt(0)
}

func refreshRoutesAt(now int64) ([]*RouteState, error) {
	refreshMu.Lock()
	defer refreshMu.Unlock()
	if err := FlushRoutes(); err != nil {
		return nil, err
	}
	if now == 0 {
		now = time.Now().Unix()
	}
	var rows []GroupRoute
	if err := DB.Find(&rows).Error; err != nil {
		return nil, err
	}
	table := routeTable{}
	bindings, err := routeBindings(rows)
	if err != nil {
		return nil, err
	}
	settings, err := readRouteSettings(DB, rows)
	if err != nil {
		return nil, err
	}
	balances, err := settings.balances()
	if err != nil {
		return nil, err
	}
	var strategies []RouteStrategy
	var defaultStrategy RouteStrategy
	useLibrary := hasRouteStrategyTable(DB)
	if useLibrary {
		strategies, defaultStrategy, err = loadAllRouteStrategies(DB)
		if err != nil {
			return nil, err
		}
	}
	list := []*RouteState{}
	for _, row := range rows {
		if row.Config == "" {
			continue
		}
		if row.SampleRevision == "" {
			row.SampleRevision = row.Revision
		}
		var p RoutePolicy
		if err := common.UnmarshalJsonStr(row.Config, &p); err != nil {
			return nil, err
		}
		if useLibrary {
			applyRouteStrategy(&p, resolveGroupStrategy(p, strategies, defaultStrategy))
		}
		if !p.Enabled {
			continue
		}
		p.bindMembers(bindings[row.Name])
		settings.apply(p)
		s, err := evaluateRouteWithBalances(row, p, now, balances)
		if err != nil {
			return nil, err
		}
		table[row.Name] = s
		list = append(list, s)
	}
	monitored := map[int]bool{}
	for _, s := range list {
		for _, r := range s.Rules {
			if r.Model != "" {
				monitored[r.ID] = true
			}
		}
	}
	for id, v := range settings {
		if v.HasActiveProbe() || v.HasActiveIQ() {
			monitored[id] = true
		}
	}
	monitoredChannels.Store(&monitored)
	routes.Store(&table)
	costs := channelCostTable{}
	for id, v := range settings {
		costs[id] = v.Cost
	}
	channelCosts.Store(&costs)
	return list, nil
}

func (s *RouteState) channelProbeInterval(id int) int {
	if r, ok := s.Rules[id]; ok && r.ProbeInterval > 0 {
		return r.ProbeInterval
	}
	if s.Policy.Interval > 0 {
		return s.Policy.Interval
	}
	return 1
}

func (p RoutePolicy) ImageLimit() int {
	if p.ImageLatency > 0 {
		return p.ImageLatency
	}
	return 120000
}

type routeDecision struct {
	levels   map[int]int
	selected []int
	changed  bool
	fallback bool
}

// The sole selection path for request routing, preview, history and disabled probes.
// Only the master publishes a new ranking. Serving nodes keep a usable published
// choice until the next snapshot, but can bypass an unavailable one for safety.
func (s *RouteState) decide(items []Ability, serving bool) routeDecision {
	s = s.forCandidates(items)
	levels, fallback := s.rankCandidates(items, serving)
	selected := s.firstTier(items, levels)
	var previous []int
	if len(items) > 0 {
		previous = s.preferred[items[0].Model]
	}
	return routeDecision{levels: levels, selected: selected, fallback: fallback, changed: !slices.Equal(previous, selected)}
}

func (s *RouteState) priorities(items []Ability) map[int]int {
	return s.decide(items, false).levels
}

// Without a viable alternative all original priorities remain available.
func (s *RouteState) rankCandidates(items []Ability, serving bool) (map[int]int, bool) {
	levels := map[int]int{}
	var top int
	for i, a := range items {
		v := 0
		if a.Priority != nil {
			v = int(*a.Priority)
		}
		if r, ok := s.Rules[a.ChannelId]; ok {
			v = r.Priority
		}
		levels[a.ChannelId] = v
		if i == 0 || v > top {
			top = v
		}
	}
	if !s.Policy.Auto || time.Now().Unix()-s.refreshed > 30 || len(levels) == 0 {
		return levels, false
	}
	var healthy []int
	order := s.Policy.rankOrder()
	allBad, impaired, measured := true, false, false
	for id, level := range levels {
		h := s.Health[id]
		allBad = allBad && h.Bad
		if level == top && (h.Bad || (s.Policy.IQ && s.channelIQConfigured(id) && !h.Ready)) {
			impaired = true
		}
		if h.Ready && !h.Bad {
			healthy = append(healthy, id)
			_, known := s.rankValue(order[0], id, level)
			measured = measured || known
		}
	}
	// A lack of fresh timings can prevent promotion. On its own it must
	// never evict an established tier. A binding change or a positive
	// health failure still breaks the hold immediately.
	var held, incumbents []int
	name := items[0].Model
	ids, since := s.preferred[name], s.since[name]
	if len(ids) > 0 {
		eligible, unconfirmed, active := true, false, since > 0
		for _, id := range ids {
			h := s.Health[id]
			if _, present := levels[id]; !present || h.Bad {
				eligible = false
				break
			}
			unconfirmed = unconfirmed || !h.Ready
			active = active || h.LastUserAt > 0
		}
		if eligible && ((serving && s.DecisionVersion > 0) || (since > 0 && s.refreshed-since < int64(s.Policy.HoldMinutes)*60) || (unconfirmed && active)) {
			held = ids
		} else if eligible && active {
			incumbents = ids
		}
	}
	if len(healthy) == 0 {
		for _, id := range held {
			levels[id] = top + 1
		}
		return levels, allBad
	}
	// Preserve existing manual tiers on legacy policies without a usable
	// primary metric. Explicit orders always continue to their next key.
	if len(s.Policy.RankOrder) == 0 && !impaired && (!measured || order[0] == "priority") {
		for _, id := range held {
			levels[id] = top + 1
		}
		return levels, false
	}
	slices.SortFunc(healthy, func(a, b int) int {
		result, _ := s.compareRoute(order, levels, a, b)
		return result
	})
	limit := 1
	if s.Policy.Parallel {
		limit = min(len(healthy), max(2, s.Policy.ParallelLimit))
		if order[0] == "cost" && measured {
			cheapest, _ := s.rankValue("cost", healthy[0], 0)
			for i, id := range healthy[:limit] {
				if c, ok := s.rankValue("cost", id, 0); !ok || c != cheapest {
					limit = i
					break
				}
			}
		}
	}
	if len(held) == 0 {
		held = healthy[:limit]
		if len(incumbents) > 0 {
			held = s.keepSparseIncumbents(order, levels, incumbents, held)
		}
	}
	rank := top + 1
	for i := len(healthy) - 1; i >= 0; i-- {
		id := healthy[i]
		if !slices.Contains(held, id) {
			levels[id] = rank
			rank++
		}
	}
	for _, id := range held {
		levels[id] = rank
	}
	return levels, false
}

func (s *RouteState) Preview(members []RouteMember, modelName string) map[int]int {
	var items []Ability
	for _, m := range members {
		if !m.Enabled || !slices.Contains(m.Models, modelName) {
			continue
		}
		priority := int64(m.Priority)
		items = append(items, Ability{Model: modelName, ChannelId: m.ID, Priority: &priority})
	}
	return s.decide(items, true).levels
}

func (s *RouteState) pick(items []Ability, retry int, excluded map[int]bool) int {
	levels := s.decide(items, true).levels
	all, available := map[int]bool{}, map[int]bool{}
	for id, v := range levels {
		all[v] = true
		if !excluded[id] {
			available[v] = true
		}
	}
	tier := selectTargetPriority(sortedDescendingPriorities(all), sortedDescendingPriorities(available), retry)
	var choices []Ability
	sum := 0
	for _, a := range items {
		if excluded[a.ChannelId] || levels[a.ChannelId] != tier {
			continue
		}
		if r, ok := s.Rules[a.ChannelId]; ok {
			a.Weight = uint(r.Weight)
		}
		choices = append(choices, a)
		sum += int(a.Weight)
	}
	if len(choices) == 0 {
		return 0
	}
	if sum == 0 {
		return choices[common.GetRandomInt(len(choices))].ChannelId
	}
	n := common.GetRandomInt(sum)
	for _, a := range choices {
		n -= int(a.Weight)
		if n < 0 {
			return a.ChannelId
		}
	}
	return 0
}

func loadRouteTotals(groups routeScopes, window int, now int64) (map[routeKey]routeTotals, error) {
	totals, err := loadTimedRouteTotals(groups, RoutePolicy{Window: window, DisableSlow: true}, now)
	if err != nil {
		return nil, err
	}
	earlier, err := earlierRouteHistory(groups, window, now)
	if err != nil {
		return nil, err
	}
	for key, bars := range earlier {
		t := totals[key]
		t.history = mergeRouteHistory(t.history, bars, window)
		totals[key] = t
	}
	return totals, nil
}

func loadTimedRouteTotals(groups routeScopes, policy RoutePolicy, now int64) (map[routeKey]routeTotals, error) {
	policy = policy.thresholds()
	window := policy.Window
	cutoff := now - int64(policy.SlowWindow)*60
	if policy.DisableSlow {
		cutoff = now
	}
	if len(groups) == 0 {
		return map[routeKey]routeTotals{}, nil
	}
	// Stream batches so request metadata is decoded once per row and never
	// retained across the window. Read the measured probe times, not their bin bounds.
	width := int64(max(routeHistorySize, window) * 60 / routeHistorySize)
	rows, err := DB.Model(&RouteDelta{}).Select(`revision, probe_model, channel_id, image, bin, stamp, requests, probes, passed, timed,
        last_probe, last_stream, probe_ok, cache_user_id, input_tokens, cache_read_tokens, cache_samples,
        iq_verdict, sample_data`).
		Where("channel_id IN ? AND stamp > ? AND stamp <= ?", groups.ids(), now-int64(window*60), now).Rows()
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	totals := map[routeKey]routeTotals{}
	for rows.Next() {
		var d RouteDelta
		if err := DB.ScanRows(rows, &d); err != nil {
			return nil, err
		}
		if d.SampleData != "" {
			if err := common.UnmarshalJsonStr(d.SampleData, &d.samples); err != nil {
				d.samples = nil
			}
		}
		slotIndex := (now - d.Stamp) / width
		for _, scope := range groups[d.ChannelID] {
			key := routeKey{image: d.Image, revision: scope.group, id: d.ChannelID}
			t := totals[key]
			if !scope.includes(d.Revision, d.ProbeModel, d.Probes, d.Image) {
				// A different probe target still tested this channel. Include its
				// outcome in both rates without treating it as a timing, IQ result
				// or recovery confirmation for the current target.
				t.otherProbeRates.add(routeRateCounts{Total: d.Probes, Passed: d.Passed, Probes: d.Probes, ProbePassed: d.Passed})
				totals[key] = t
				continue
			}
			t.merge(d)
			if d.Revision == scope.users {
				t.localRequests += d.Requests
				if d.Requests > 0 {
					t.lastUserAt = max(t.lastUserAt, d.Stamp)
					if policy.Email {
						t.recordModelUse(d)
					}
				}
			}
			if d.Requests+d.Probes > d.Passed || (d.Probes > 0 && d.Bin == 0) {
				t.lastFailure = max(t.lastFailure, d.Stamp)
			}
			limit := policy.Latency
			if d.Image {
				limit = policy.ImageLimit()
			}
			if d.Probes > 0 && !d.goodRecoveryProbe(limit, policy) {
				t.lastFailure = max(t.lastFailure, d.Stamp, d.LastProbe)
			} else if d.ProbeOK && d.LastProbe > 0 && d.Bin > 0 {
				t.probeTimes = append(t.probeTimes, d.LastProbe)
			}
			if !d.Image && d.Stamp > cutoff {
				t.addSlowSamples(d, policy.SlowMS)
			}
			if t.history == nil {
				t.history = make([]RouteCheck, routeHistorySize)
			}
			slot := &t.history[slotIndex]
			slot.Until = now - slotIndex*width
			slot.From = slot.Until - width
			slot.At = max(slot.At, d.Stamp)
			slot.Total += d.Requests + d.Probes
			slot.Passed += d.Passed
			totals[key] = t
		}
	}

	return totals, rows.Err()
}

func evaluateRoute(row GroupRoute, p RoutePolicy, now int64) (*RouteState, error) {
	sources := map[int]string{}
	for _, r := range p.Rules {
		sources[r.ID] = r.BalanceSource
	}
	balances, err := loadRouteBalances(sources)
	if err != nil {
		return nil, err
	}
	return evaluateRouteWithBalances(row, p, now, balances)
}

func evaluateRouteWithBalances(row GroupRoute, p RoutePolicy, now int64, balances routeBalances) (*RouteState, error) {
	p = p.thresholds()
	s := &RouteState{GroupRatio: ratio_setting.GetGroupRatio(row.Name), refreshed: now, GroupRoute: row, Policy: p, Rules: map[int]RouteRule{}, Health: map[int]RouteHealth{}}
	if row.Decisions != "" {
		if err := common.UnmarshalJsonStr(row.Decisions, &s.preferred); err != nil {
			return nil, err
		}
	}
	if row.DecisionSince != "" {
		if err := common.UnmarshalJsonStr(row.DecisionSince, &s.since); err != nil {
			return nil, err
		}
	}
	scopes := policyScopes(row, p.Rules)
	totals, err := loadTimedRouteTotals(scopes, p, now)
	if err != nil {
		return nil, err
	}
	longRates, err := loadLongRouteRates(DB, scopes.ids(), p, now)
	if err != nil {
		return nil, err
	}
	var all, images routeTotals
	for _, r := range p.Rules {
		s.Rules[r.ID] = r
		key := routeKey{image: r.Image, revision: row.Name, id: r.ID}
		total := totals[key]
		other := totals[routeKey{image: !r.Image, revision: row.Name, id: r.ID}]
		short := total.windowCounts()
		short.add(other.windowCounts())
		total.rates = &routeChannelRates{Short: short, Long: longRates[r.ID]}
		totals[key] = total
		cfg, agg := p, &all
		cfg.Interval = s.channelProbeInterval(r.ID)
		if r.Image {
			cfg.DisableSlow = true
			cfg.Latency = p.ImageLimit()
			agg = &images
		}
		agg.combineTraffic(&total)
		agg.timings = append(agg.timings, total.timings...)
		agg.slowTimed += total.slowTimed
		agg.slowCount += total.slowCount
		for j, count := range total.histogram {
			agg.histogram[j] += count
		}
		h := total.health(cfg, now)
		if r.Image {
			h.TotalMS, h.TTFT = h.TTFT, nil
		}
		s.keepModelUse(r.ID, total, other)
		s.Health[r.ID] = h
	}
	if err := s.applyProbeHistory(now); err != nil {
		return nil, err
	}
	s.applyBalanceSnapshot(balances, now)
	if err := s.loadRecovery(); err != nil {
		return nil, err
	}
	s.applyRecovery(totals, now)
	text := all.health(p, now)
	imagePolicy := p
	imagePolicy.DisableSlow = true
	imagePolicy.Latency = p.ImageLimit()
	image := images.health(imagePolicy, now)
	all.timings = nil
	all.combineTraffic(&images)
	s.Overall = all.health(p, now)
	// Additional percentiles belong only to channel rows. Preserve the
	// existing flag and P50 fields consumed by group health checks.
	s.Overall.Latency = RouteLatency{}
	s.Overall.LatencyBad = text.LatencyBad || image.LatencyBad
	s.Overall.TTFTSamples = text.TTFTSamples
	s.Overall.TTFT, s.Overall.TotalMS = text.TTFT, image.TTFT
	s.Overall.Bad = s.Overall.RateBad || text.Bad || image.Bad
	s.Overall.Ready = !s.Overall.Bad && (text.Ready || image.Ready)

	return s, nil
}
