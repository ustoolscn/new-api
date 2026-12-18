package model

import (
	"errors"
	"slices"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/availability"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"gorm.io/gorm/clause"
)

type GroupRoute struct {
	Name             string `gorm:"primaryKey;size:64"`
	SampleRevision   string `gorm:"size:40"`
	Revision         string `gorm:"size:40"`
	Config           string `gorm:"type:text"`
	NextProbe        int64
	NextAlert        int64
	NextBalanceAlert int64  `gorm:"default:0"`
	NextIQ           int64  `gorm:"default:0"`
	Decisions        string `gorm:"type:text"`
	DecisionSince    string `gorm:"type:text"`
	DecisionVersion  int64  `gorm:"default:0"`
}

type RouteRule struct {
	Image           bool     `json:"image"`
	BalanceSource   string   `json:"balance_source"`
	BalanceCurrency string   `json:"balance_currency,omitempty"`
	BalanceFloor    float64  `json:"balance_floor"`
	Cost            *float64 `json:"cost"`
	ID              int      `json:"id"`
	Priority        int      `json:"priority"`
	Weight          int      `json:"weight"`
	Model           string   `json:"model"`
}

// Presets contain only decision settings. Group switches and channel bindings stay live.
type RoutePreset struct {
	Name     string      `json:"name"`
	Settings RoutePolicy `json:"settings"`
}

type RoutePolicy struct {
	Presets         []RoutePreset `json:"presets,omitempty"`
	ActivePreset    string        `json:"active_preset,omitempty"`
	HoldMinutes     int           `json:"hold_minutes"`
	RecoveryProbes  int           `json:"recovery_probes"`
	ProbeMinimum    int           `json:"probe_minimum"`
	SlowWindow      int           `json:"slow_window"`
	SlowMS          int           `json:"slow_ms"`
	SlowPercent     float64       `json:"slow_percent"`
	SlowMinimum     int           `json:"slow_minimum"`
	DisableSlow     bool          `json:"disable_slow"`
	Ranking         string        `json:"ranking"`
	CacheMinimum    int           `json:"cache_minimum"`
	RequireLatestIQ *bool         `json:"require_latest_iq"`
	IQMinimum       int           `json:"iq_minimum"`
	IQSuccess       float64       `json:"iq_success"`
	ImageLatency    int           `json:"image_latency"`
	Parallel        bool          `json:"parallel"`
	ParallelLimit   int           `json:"parallel_limit"`
	IQ              bool          `json:"iq"`
	IQInterval      int           `json:"iq_interval"`
	Question        string        `json:"question"`
	Keywords        string        `json:"keywords"`
	Enabled         bool          `json:"enabled"`
	Auto            bool          `json:"auto"`
	Email           bool          `json:"email"`
	Interval        int           `json:"interval"`
	Window          int           `json:"window"`
	Minimum         int           `json:"minimum"`
	Success         float64       `json:"success"`
	Latency         int           `json:"latency"`
	Rules           []RouteRule   `json:"rules"`
}

type RouteMember struct {
	ID       int      `json:"id"`
	Name     string   `json:"name"`
	Models   []string `json:"models"`
	Enabled  bool     `json:"enabled"`
	Priority int      `json:"priority"`
	Weight   int      `json:"weight"`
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
		} else {
			m.Enabled = false
		}
	}
	return members, nil
}

func LoadGroupPolicy(group string) (RoutePolicy, error) {
	p, _, err := LoadGroupPolicyVersion(group)
	return p, err
}

func LoadGroupPolicyVersion(group string) (RoutePolicy, string, error) {
	var row GroupRoute
	var p RoutePolicy
	if err := DB.Where("name = ?", group).Find(&row).Error; err != nil {
		return p, row.Revision, err
	}
	if row.Config == "" {
		return RoutePolicy{Interval: 1, Window: 5, Minimum: 3, Success: 95, Latency: 3000, Rules: []RouteRule{}}, "", nil
	}
	err := common.UnmarshalJsonStr(row.Config, &p)
	return p, row.Revision, err
}

func validateRouteThresholds(p RoutePolicy) error {
	switch p.Ranking {
	case "", "cost", "latency", "success", "priority", "cache":
	default:
		return errors.New("invalid channel ranking")
	}
	if p.CacheMinimum < 0 || p.CacheMinimum > 100000 {
		return errors.New("invalid cache sample count")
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
	if p.ImageLatency < 0 || p.ImageLatency > 600000 || p.Interval < 1 || p.Interval > 60 || p.Window < p.Interval || p.Window > 120 || p.Minimum < 1 || p.Minimum > 100000 || p.Success <= 0 || p.Success > 100 || p.Latency < 1 || p.Latency > 120000 {
		return errors.New("invalid group routing thresholds")
	}
	if p.Parallel && (p.ParallelLimit < 2 || p.ParallelLimit > 100) {
		return errors.New("parallel channel limit must be 2–100")
	}
	if len(p.Question) > 4096 || len(p.Keywords) > 1024 || (p.IQ && (p.IQInterval < 1 || p.IQInterval > 60 || strings.TrimSpace(p.Question) == "" || strings.Trim(p.Keywords, " ,，\r\n\t") == "")) {
		return errors.New("IQ checks require a probe model, question, keywords and an interval of 1–60 minutes")
	}
	return nil
}

func validateRoutePreset(name string, settings RoutePolicy) error {
	if name == "" || len(name) > 160 || name != strings.TrimSpace(name) {
		return errors.New("invalid strategy name")
	}
	if len(settings.Presets) > 0 || settings.ActivePreset != "" || len(settings.Rules) > 0 || settings.Enabled || settings.Auto || settings.Email {
		return errors.New("strategies may only contain decision settings")
	}
	return validateRouteThresholds(settings)
}

func (p *RoutePolicy) resolvePreset() error {
	seen := map[string]bool{}
	for _, preset := range p.Presets {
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

var ErrRouteChanged = errors.New("routing settings changed, reload before saving")

// A channel edit never accepts group settings or other channels from the client.
func SaveGroupRule(group string, rule RouteRule, revision string, operate bool) error {
	p, current, err := LoadGroupPolicyVersion(group)
	if err != nil {
		return err
	}
	if current != revision {
		return ErrRouteChanged
	}
	if p.Enabled && (rule.BalanceSource != "" || (p.Auto && rule.Model != "")) && !operate {
		return errors.New("channel operation permission required")
	}
	idx := slices.IndexFunc(p.Rules, func(r RouteRule) bool { return r.ID == rule.ID })
	if idx < 0 {
		p.Rules = append(p.Rules, rule)
	} else {
		p.Rules[idx] = rule
	}
	return SaveGroupPolicyVersion(group, p, &revision)
}

func SaveGroupPolicyVersion(group string, p RoutePolicy, expected *string) error {
	if group == "" {
		return errors.New("group required")
	}
	if err := p.resolvePreset(); err != nil {
		return err
	}
	if p.IQ && !slices.ContainsFunc(p.Rules, func(r RouteRule) bool { return !r.Image && r.Model != "" }) {
		return errors.New("IQ checks require a text probe model")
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
	for _, r := range p.Rules {
		if r.BalanceCurrency != "" && r.BalanceCurrency != "USD" && r.BalanceCurrency != "CNY" {
			return errors.New("balance currency must be USD or CNY")
		}
		if !validBalanceSource(r.BalanceSource) || r.BalanceFloor < 0 || r.BalanceFloor > 1e12 {
			return errors.New("invalid balance source or threshold")
		}
		if r.Cost != nil && (*r.Cost < 0 || *r.Cost > 1000000) {
			return errors.New("invalid channel cost multiplier")
		}
		if models[r.ID] == nil || r.Priority < -1000000 || r.Priority > 1000000 || r.Weight < 0 || r.Weight > 1000000 || (r.Model != "" && !models[r.ID][r.Model]) {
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
	var prior GroupRoute
	if err := DB.Select("revision", "sample_revision", "config").Where("name = ?", group).Find(&prior).Error; err != nil {
		return err
	}
	row.SampleRevision = prior.SampleRevision
	if row.SampleRevision == "" {
		row.SampleRevision = prior.Revision
	}
	if row.SampleRevision == "" {
		row.SampleRevision = row.Revision
	}
	// Give user traffic the first interval before scheduling a paid probe.
	if p.Enabled {
		row.NextProbe = time.Now().Unix() + int64(p.Interval*60)
	}
	// Preserve running schedules, the previous selection and alert cooldown across edits.
	var old RoutePolicy
	if prior.Config != "" {
		if err := common.UnmarshalJsonStr(prior.Config, &old); err != nil {
			return err
		}
	}
	columns := []string{"config", "revision", "sample_revision"}
	if !old.Enabled || !p.Enabled || old.Interval != p.Interval {
		columns = append(columns, "next_probe")
	}
	if !old.Enabled || !old.IQ || !p.IQ || p.IQInterval != old.IQInterval || p.Question != old.Question || p.Keywords != old.Keywords {
		columns = append(columns, "next_iq")
	}
	if !old.Enabled || !old.Auto || !p.Auto || !p.Enabled {
		columns = append(columns, "decisions", "decision_version", "decision_since")
	}
	if expected != nil {
		if prior.Revision != *expected {
			return ErrRouteChanged
		}
		if *expected == "" {
			return DB.Create(&row).Error
		}
		result := DB.Model(&GroupRoute{}).Where("name = ? AND revision = ?", group, *expected).Select(columns).Updates(&row)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrRouteChanged
		}
		return nil
	}
	return DB.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "name"}}, DoUpdates: clause.AssignmentColumns(columns)}).Create(&row).Error
}

// One delta per group/channel/TTFT bin per second, shared by all nodes.
type RouteDelta struct {
	SampleData                                 string `gorm:"type:text" json:"-"`
	samples                                    []RouteSample
	Image                                      bool   `gorm:"default:false"`
	ID                                         int64  `gorm:"primaryKey"`
	Revision                                   string `gorm:"size:40;index:idx_route_window,priority:1"`
	ChannelID                                  int
	Stamp                                      int64 `gorm:"index;index:idx_route_window,priority:2"`
	Requests, Probes, Passed, Timed            int64
	InputTokens, CacheReadTokens, CacheSamples int64 `gorm:"default:0"`
	Bin                                        int   `gorm:"default:0"` // 0 means no timing, 1..BinCount are the status histogram bins.
	LastProbe, LastStream                      int64
	ProbeOK                                    bool
	IQAt                                       int64
	IQKey                                      string `gorm:"size:40"`
	IQVerdict                                  string `gorm:"size:12"`
}

type RouteHealth struct {
	BalanceRaw      *float64     `json:"balance_raw,omitempty"`
	CacheHitRate    *float64     `json:"cache_hit_rate"`
	CacheSamples    int64        `json:"cache_samples"`
	InputTokens     int64        `json:"input_tokens"`
	CacheReadTokens int64        `json:"cache_read_tokens"`
	LastUserAt      int64        `json:"last_user_at,omitempty"`
	BalanceSeconds  *float64     `json:"balance_seconds"`
	LatencyBad      bool         `json:"latency_bad"`
	LatencyLimit    int          `json:"latency_limit"`
	SuccessLimit    float64      `json:"success_limit"`
	SlowLimit       float64      `json:"slow_limit"`
	Recovered       bool         `json:"recovered"`
	RecoveryCount   int          `json:"recovery_count"`
	SlowCount       int64        `json:"slow_count"`
	SlowTimed       int64        `json:"slow_timed"`
	SlowRate        float64      `json:"slow_rate"`
	SlowWindow      int          `json:"slow_window"`
	SlowMS          int          `json:"slow_ms"`
	SlowBad         bool         `json:"slow_bad"`
	IQLatestBad     bool         `json:"iq_latest_bad"`
	Enough          bool         `json:"enough"`
	History         []RouteCheck `json:"history,omitempty"`
	HistoryMinutes  int          `json:"history_minutes,omitempty"`
	Passed          int64        `json:"passed"`
	IQHistory       []RouteCheck `json:"iq_history,omitempty"`
	IQCount         int          `json:"iq_count"`
	IQPassed        int          `json:"iq_passed"`
	IQRate          float64      `json:"iq_rate"`
	IQBad           bool         `json:"iq_bad"`
	IQWindow        int          `json:"iq_window"`
	IQMinimum       int          `json:"iq_minimum"`
	IQSuccess       float64      `json:"iq_success"`
	TotalMS         *int64       `json:"total_ms"`
	Balance         *float64     `json:"balance"`
	BalanceAt       int64        `json:"balance_at"`
	BalanceUnit     string       `json:"balance_unit"`
	BalanceLow      bool         `json:"balance_low"`
	RateBad         bool         `json:"rate_bad"`
	IQAt            int64        `json:"iq_at"`
	IQVerdict       string       `json:"iq_verdict"`
	Users           int64        `json:"users"`
	Probes          int64        `json:"probes"`
	Rate            float64      `json:"rate"`
	TTFT            *int64       `json:"ttft"`
	LastProbe       int64        `json:"last_probe"`
	ProbeOK         bool         `json:"probe_ok"`
	Bad             bool         `json:"bad"`
	Ready           bool         `json:"ready"`
}

func (d *RouteDelta) add(s RouteDelta) {
	d.InputTokens += s.InputTokens
	d.CacheReadTokens += s.CacheReadTokens
	d.CacheSamples += s.CacheSamples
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
	if row.Bin > 0 && row.Bin <= len(d.histogram) {
		d.histogram[row.Bin-1] += row.Timed
	}
}

func (p RoutePolicy) thresholds() RoutePolicy {
	if p.CacheMinimum == 0 {
		p.CacheMinimum = 5
	}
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
	h := RouteHealth{LastUserAt: d.lastUserAt, Passed: d.Passed, History: d.history, Users: d.Requests, Probes: d.Probes, LastProbe: d.LastProbe, ProbeOK: d.ProbeOK}
	h.InputTokens, h.CacheReadTokens, h.CacheSamples = d.InputTokens, d.CacheReadTokens, d.CacheSamples
	h.CacheHitRate = availability.Percentage(d.InputTokens, d.CacheReadTokens)
	total := d.Requests + d.Probes
	if rate := availability.Percentage(total, d.Passed); rate != nil {
		h.Rate = *rate
	}
	h.TTFT = availability.MedianTTFT(d.histogram, d.Timed)
	p = p.thresholds()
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
	h.RateBad = enough && h.Rate < p.Success
	if h.RateBad && p.Auto && d.lastFailure > 0 && p.Interval > 0 {
		// Distinct successful checks after the last failure, never concurrent duplicates.
		slices.Sort(d.probeTimes)
		var last int64
		interval := int64(p.Interval) * 60
		for _, at := range d.probeTimes {
			if at <= d.lastFailure || at-last < interval/2 {
				continue
			}
			if at-last > 2*interval {
				h.RecoveryCount = 0
			}
			h.RecoveryCount++
			last = at
		}
		h.Recovered = h.RecoveryCount >= p.RecoveryProbes && last > 0 && max(last, d.LastStream) >= now-2*interval
	}
	h.LatencyLimit, h.SuccessLimit, h.SlowLimit = p.Latency, p.Success, p.SlowPercent
	h.LatencyBad = enough && h.TTFT != nil && *h.TTFT > int64(p.Latency)
	h.Bad = h.SlowBad || (h.RateBad && !h.Recovered) || h.LatencyBad
	recent := now - int64(p.Interval*120)
	h.Ready = enough && !h.Bad && h.TTFT != nil && ((h.ProbeOK && h.LastProbe >= recent) || (d.LastStream > h.LastProbe && d.LastStream >= recent))
	return h
}

type RouteState struct {
	preferred  map[string][]int
	since      map[string]int64
	GroupRatio float64
	GroupRoute
	Policy    RoutePolicy
	Rules     map[int]RouteRule
	Health    map[int]RouteHealth
	Overall   RouteHealth
	refreshed int64
	activity  map[int]*atomic.Int64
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
	image    bool
	revision string
	id       int
	bin      int
	stamp    int64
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
	k := routeKey{image, revision, id, bin, now}
	deltaMu.Lock()
	defer deltaMu.Unlock()
	// Keep individual samples together within the existing per-second batch.
	batch := pendingRoutes[k]
	if len(batch) == 0 || len(batch[len(batch)-1].samples) >= 16 {
		batch = append(batch, RouteDelta{})
	}
	d := &batch[len(batch)-1]
	var sample RouteSample
	if len(meta) > 0 {
		sample = meta[0]
	}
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
		d.Probes++
		d.LastProbe = now
		d.ProbeOK = ok
	} else {
		d.Requests++
		if ok && availability.ValidInputUsage(sample.Input, sample.Cached) {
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
	costs := channelCostTable{}
	list := []*RouteState{}
	for _, row := range rows {
		if row.SampleRevision == "" {
			row.SampleRevision = row.Revision
		}
		var p RoutePolicy
		if err := common.UnmarshalJsonStr(row.Config, &p); err != nil {
			return nil, err
		}
		for _, rule := range p.Rules {
			if rule.Cost != nil {
				if costs[row.Name] == nil {
					costs[row.Name] = map[int]float64{}
				}
				costs[row.Name][rule.ID] = *rule.Cost
			}
		}
		if !p.Enabled {
			continue
		}
		s, err := evaluateRoute(row, p, now)
		if err != nil {
			return nil, err
		}
		table[row.Name] = s
		list = append(list, s)
	}
	routes.Store(&table)
	channelCosts.Store(&costs)
	return list, nil
}

func (p RoutePolicy) ImageLimit() int {
	if p.ImageLatency > 0 {
		return p.ImageLatency
	}
	return 120000
}

func (s *RouteState) latencyRatio(id int) float64 {
	h := s.Health[id]
	if h.TotalMS != nil {
		return float64(*h.TotalMS) / float64(s.Policy.ImageLimit())
	}
	return float64(*h.TTFT) / float64(s.Policy.Latency)
}

func (p RoutePolicy) cheapestFirst() bool { return p.Ranking == "" || p.Ranking == "cost" }

// Unknown or under-sampled channels stay eligible for failover, but a real
// measurement wins under cache ranking. No cache data means static priority.
func (p RoutePolicy) cacheRank(h RouteHealth) float64 {
	if h.CacheHitRate == nil || h.CacheSamples < int64(p.CacheMinimum) {
		return -1
	}
	return *h.CacheHitRate
}

type routeDecision struct {
	levels   map[int]int
	selected []int
	changed  bool
}

// The sole selection path for request routing, preview, history and disabled probes.
// Only the master publishes a new ranking. Serving nodes keep a usable published
// choice until the next snapshot, but can bypass an unavailable one for safety.
func (s *RouteState) decide(items []Ability, serving bool) routeDecision {
	levels := s.rankCandidates(items, serving)
	selected := s.firstTier(items, levels)
	var previous []int
	if len(items) > 0 {
		previous = s.preferred[items[0].Model]
	}
	return routeDecision{levels: levels, selected: selected, changed: !slices.Equal(previous, selected)}
}

func (s *RouteState) priorities(items []Ability) map[int]int {
	return s.decide(items, false).levels
}

// Without a viable alternative all original priorities remain available.
func (s *RouteState) rankCandidates(items []Ability, serving bool) map[int]int {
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
	if !s.Policy.Auto || time.Now().Unix()-s.refreshed > 30 {
		return levels
	}
	// Hold the whole preferred set only while every member remains eligible.
	// Missing members (including request-path exclusions) must never be reintroduced.
	if len(items) > 0 {
		name := items[0].Model
		ids, since := s.preferred[name], s.since[name]
		holding := len(ids) > 0 && ((serving && s.DecisionVersion > 0) || (since > 0 && s.refreshed-since < int64(s.Policy.HoldMinutes)*60))
		for _, id := range ids {
			_, present := levels[id]
			if !present || !s.Health[id].Ready || s.Health[id].Bad {
				holding = false
				break
			}
		}
		if holding {
			for _, id := range ids {
				levels[id] = top + 1
			}
			return levels
		}
	}
	var healthy []int
	priced := false
	cacheReady := false
	impaired := false
	for id, level := range levels {
		h := s.Health[id]
		if level == top && (h.Bad || (s.Policy.IQ && !h.Ready)) {
			impaired = true
		}
		if h.Ready && !h.Bad {
			healthy = append(healthy, id)
			priced = priced || s.Rules[id].Cost != nil
			cacheReady = cacheReady || (s.Policy.Ranking == "cache" && s.Policy.cacheRank(h) >= 0)
		}
	}
	compareCosts := priced && s.Policy.cheapestFirst()
	performance := s.Policy.Ranking == "latency" || s.Policy.Ranking == "success" || cacheReady
	if len(healthy) == 0 || (!compareCosts && !performance && !impaired) {
		return levels
	}
	// Health is a gate, never a premium that can outweigh a cheaper qualified channel.
	better := func(a, b int) bool {
		if compareCosts {
			x, y := s.Rules[a].Cost, s.Rules[b].Cost
			if x == nil || y == nil {
				if x != y {
					return x != nil
				}
			} else if *x != *y {
				return *x < *y
			}
		}
		if s.Policy.Ranking == "latency" && s.latencyRatio(a) != s.latencyRatio(b) {
			return s.latencyRatio(a) < s.latencyRatio(b)
		}
		if s.Policy.Ranking == "success" && s.Health[a].Rate != s.Health[b].Rate {
			return s.Health[a].Rate > s.Health[b].Rate
		}
		if cacheReady {
			x, y := s.Policy.cacheRank(s.Health[a]), s.Policy.cacheRank(s.Health[b])
			if x != y {
				return x > y
			}
		}
		if levels[a] != levels[b] {
			return levels[a] > levels[b]
		}
		x, y := s.Health[a], s.Health[b]
		if x.Rate != y.Rate {
			return x.Rate > y.Rate
		}
		return s.latencyRatio(a) < s.latencyRatio(b)
	}
	sort.Slice(healthy, func(i, j int) bool {
		a, b := healthy[i], healthy[j]
		if better(a, b) {
			return true
		}
		if better(b, a) {
			return false
		}
		return a < b
	})
	limit := 1
	if s.Policy.Parallel {
		limit = min(len(healthy), max(2, s.Policy.ParallelLimit))
		if compareCosts {
			cheapest := *s.Rules[healthy[0]].Cost
			for i, id := range healthy[:limit] {
				if c := s.Rules[id].Cost; c == nil || *c != cheapest {
					limit = i
					break
				}
			}
		}
	}
	rank := top + 1
	for i := len(healthy) - 1; i >= 0; i-- {
		id := healthy[i]
		nextTier := i >= limit
		levels[id] = rank
		if nextTier {
			rank++
		}
	}
	return levels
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

func loadRouteTotals(groups map[string]string, window int, now int64) (map[routeKey]routeTotals, error) {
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

func loadTimedRouteTotals(groups map[string]string, policy RoutePolicy, now int64) (map[routeKey]routeTotals, error) {
	policy = policy.thresholds()
	window := policy.Window
	cutoff := now - int64(policy.SlowWindow)*60
	if policy.DisableSlow {
		cutoff = now
	}
	revisions := make([]string, 0, len(groups))
	for revision := range groups {
		revisions = append(revisions, revision)
	}
	// Aggregate traffic by bin and time slot. Keep probe seconds distinct even in long windows.
	var deltas []struct {
		RouteDelta
		LastFailure int64
		LastUserAt  int64
		LastSuccess int64
		RecentTimed int64
		RouteSlot   int64
		LastAt      int64
	}
	// The selection query only sees the policy window. Short windows use
	// minute-wide bars so the dashboard can prepend whole minutes of history.
	// Modulo keeps interval boundaries identical on SQLite, MySQL and PostgreSQL.
	width := int64(max(routeHistorySize, window) * 60 / routeHistorySize)
	if err := DB.Model(&RouteDelta{}).Select(`revision,channel_id, image, bin, (? - stamp) - ((? - stamp) % ?) AS route_slot, SUM(CASE WHEN stamp > ? THEN timed ELSE 0 END) AS recent_timed, MAX(stamp) AS last_at, MAX(CASE WHEN requests > 0 THEN stamp ELSE 0 END) AS last_user_at, SUM(requests) AS requests,
 SUM(probes) AS probes, SUM(passed) AS passed, SUM(timed) AS timed,
 SUM(input_tokens) AS input_tokens, SUM(cache_read_tokens) AS cache_read_tokens, SUM(cache_samples) AS cache_samples,
 MAX(CASE WHEN requests + probes > passed OR (probes > 0 AND bin = 0) THEN stamp ELSE 0 END) AS last_failure, MAX(last_probe) AS last_probe, MAX(last_stream) AS last_stream,
 MAX(CASE WHEN probe_ok THEN last_probe ELSE 0 END) AS last_success`, now, now, width, cutoff).
		Where("revision IN ? AND stamp > ? AND stamp <= ?", revisions, now-int64(window*60), now).
		Group("revision, channel_id, image, bin, route_slot, CASE WHEN probes > 0 THEN stamp ELSE 0 END").Scan(&deltas).Error; err != nil {
		return nil, err
	}
	totals := map[routeKey]routeTotals{}

	for _, d := range deltas {
		d.ProbeOK = d.LastProbe > 0 && d.LastSuccess == d.LastProbe
		key := routeKey{image: d.Image, revision: groups[d.Revision], id: d.ChannelID}
		t := totals[key]
		t.merge(d.RouteDelta)
		t.lastUserAt = max(t.lastUserAt, d.LastUserAt)
		t.lastFailure = max(t.lastFailure, d.LastFailure)
		limit := policy.Latency
		if d.Image {
			limit = policy.ImageLimit()
		}
		if d.LastSuccess > 0 && d.Bin > availability.BinIndex(int64(limit))+1 {
			t.lastFailure = max(t.lastFailure, d.LastSuccess)
		} else if d.LastSuccess > 0 && d.Bin > 0 {
			t.probeTimes = append(t.probeTimes, d.LastSuccess)
		}
		if !d.Image {
			t.slowTimed += d.RecentTimed
			if d.Bin > availability.BinIndex(int64(policy.SlowMS))+1 {
				t.slowCount += d.RecentTimed
			}
		}
		if t.history == nil {
			t.history = make([]RouteCheck, routeHistorySize)
		}
		slot := &t.history[d.RouteSlot/width]
		slot.Until = now - d.RouteSlot
		slot.From = slot.Until - width
		slot.At = max(slot.At, d.LastAt)
		slot.Total += d.Requests + d.Probes
		slot.Passed += d.Passed
		totals[key] = t
	}

	return totals, nil
}

func evaluateRoute(row GroupRoute, p RoutePolicy, now int64) (*RouteState, error) {
	p = p.thresholds()
	prev := CurrentRoute(row.Name)
	s := &RouteState{GroupRatio: ratio_setting.GetGroupRatio(row.Name), activity: map[int]*atomic.Int64{}, refreshed: now, GroupRoute: row, Policy: p, Rules: map[int]RouteRule{}, Health: map[int]RouteHealth{}}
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
	totals, err := loadTimedRouteTotals(map[string]string{row.SampleRevision: row.Name, viewRevision(row.Name): row.Name}, p, now)
	if err != nil {
		return nil, err
	}
	var all, images routeTotals
	for _, r := range p.Rules {
		s.Rules[r.ID] = r
		if r.Model != "" {
			a := new(atomic.Int64)
			if prev != nil && prev.activity[r.ID] != nil {
				a = prev.activity[r.ID]
			}
			s.activity[r.ID] = a
		}
		total := totals[routeKey{image: r.Image, revision: row.Name, id: r.ID}]
		cfg, agg := p, &all
		if r.Image {
			cfg.DisableSlow = true
			cfg.Latency = p.ImageLimit()
			agg = &images
		}
		agg.add(total.RouteDelta)
		agg.slowTimed += total.slowTimed
		agg.slowCount += total.slowCount
		for j, count := range total.histogram {
			agg.histogram[j] += count
		}
		h := total.health(cfg, now)
		if r.Image {
			h.TotalMS, h.TTFT = h.TTFT, nil
		}
		s.Health[r.ID] = h
	}
	if err := s.applyProbeHistory(now); err != nil {
		return nil, err
	}
	if err := s.applyBalances(now); err != nil {
		return nil, err
	}
	text := all.health(p, now)
	imagePolicy := p
	imagePolicy.DisableSlow = true
	imagePolicy.Latency = p.ImageLimit()
	image := images.health(imagePolicy, now)
	all.add(images.RouteDelta)
	s.Overall = all.health(p, now)
	s.Overall.TTFT, s.Overall.TotalMS = text.TTFT, image.TTFT
	s.Overall.Bad = s.Overall.RateBad || text.Bad || image.Bad
	s.Overall.Ready = !s.Overall.Bad && (text.Ready || image.Ready)

	return s, nil
}
