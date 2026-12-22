package model

import (
	"reflect"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/availability"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const channelProbeRevisionName = "channel"

// MigrateLegacyChannelProbeSettings idempotently copies legacy group-level probe
// and IQ collection settings onto channel-owned route_channel_costs rows for any
// channel that has not yet been explicitly configured at the channel level.
func MigrateLegacyChannelProbeSettings() error {
	if DB == nil || !DB.Migrator().HasTable(&GroupRoute{}) || !DB.Migrator().HasTable(&RouteChannelSettings{}) {
		return nil
	}
	var rows []GroupRoute
	if err := DB.Select("name", "config").Order("name").Find(&rows).Error; err != nil {
		return err
	}
	if len(rows) == 0 {
		return nil
	}
	var strategies []RouteStrategy
	var defaultStrategy RouteStrategy
	useLibrary := hasRouteStrategyTable(DB)
	if useLibrary {
		var err error
		strategies, defaultStrategy, err = loadAllRouteStrategies(DB)
		if err != nil {
			return err
		}
	}
	var existingRows []RouteChannelSettings
	if err := DB.Find(&existingRows).Error; err != nil {
		return err
	}
	existing := make(map[int]RouteChannelSettings, len(existingRows))
	for _, item := range existingRows {
		existing[item.ChannelID] = item
	}

	type legacyCandidate struct {
		enabled  bool
		settings RouteChannelSettings
	}
	candidates := map[int]legacyCandidate{}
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
			if cur, ok := existing[r.ID]; ok && cur.ProbeConfigured {
				continue
			}
			probeModel := strings.TrimSpace(r.Model)
			if probeModel == "" && !r.Image {
				continue
			}
			prev, seen := candidates[r.ID]
			if seen && prev.enabled && !p.Enabled {
				continue
			}
			base := existing[r.ID]
			next := RouteChannelSettings{
				ChannelID:          r.ID,
				Cost:               base.Cost,
				BalanceConfigured:  base.BalanceConfigured,
				RouteBalanceConfig: base.RouteBalanceConfig,
				ProbeConfigured:    true,
				ProbeModel:         probeModel,
				ProbeImage:         r.Image,
				ProbeInterval:      0,
				AutoRecover:        p.Auto,
			}
			if !base.BalanceConfigured && r.BalanceSource != "" {
				next.RouteBalanceConfig = r.balanceConfig()
				next.BalanceConfigured = true
			}
			if next.Cost == nil && r.Cost != nil {
				c := *r.Cost
				next.Cost = &c
			}
			if probeModel != "" && p.Enabled && p.Interval > 0 {
				next.ProbeInterval = min(p.Interval, 1440)
			}
			if p.Enabled && p.IQ && !r.Image && probeModel != "" &&
				strings.TrimSpace(p.Question) != "" &&
				strings.Trim(p.Keywords, " ,，\r\n\t") != "" {
				next.IQEnabled = true
				next.IQInterval = max(1, min(p.IQInterval, 1440))
				next.IQQuestion = strings.TrimSpace(p.Question)
				next.IQKeywords = strings.TrimSpace(p.Keywords)
			}
			// Prefer a candidate that has active IQ or active probe when both are enabled
			if seen && prev.enabled == p.Enabled {
				if prev.settings.HasActiveIQ() && !next.HasActiveIQ() {
					continue
				}
				if prev.settings.HasActiveProbe() && !next.HasActiveProbe() && !next.HasActiveIQ() {
					continue
				}
			}
			candidates[r.ID] = legacyCandidate{enabled: p.Enabled, settings: next}
		}
	}
	if len(candidates) == 0 {
		return nil
	}
	toSave := make([]RouteChannelSettings, 0, len(candidates))
	for _, cand := range candidates {
		toSave = append(toSave, cand.settings)
	}
	slices.SortFunc(toSave, func(a, b RouteChannelSettings) int { return a.ChannelID - b.ChannelID })
	return DB.Clauses(clause.OnConflict{
		Columns: []clause.Column{{Name: "channel_id"}},
		DoUpdates: clause.AssignmentColumns([]string{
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
	}).CreateInBatches(&toSave, 100).Error
}

// LoadChannelProbeSchedules returns the deduplicated list of channel-level probe
// and IQ schedules to execute independently of group boundaries.
func LoadChannelProbeSchedules(states []*RouteState) ([]RouteChannelSettings, error) {
	byID := map[int]RouteChannelSettings{}
	if DB != nil && DB.Migrator().HasTable(&RouteChannelSettings{}) {
		var rows []RouteChannelSettings
		if err := DB.Find(&rows).Error; err != nil {
			return nil, err
		}
		for _, r := range rows {
			if r.ProbeConfigured && (r.HasActiveProbe() || r.HasActiveIQ()) {
				byID[r.ChannelID] = r
			}
		}
	}
	// Fallback for channels referenced by active route states whose ProbeConfigured
	// flag is still false (e.g., in-memory tests or pre-migration rows).
	for _, s := range states {
		if !s.Policy.Enabled {
			continue
		}
		for _, r := range s.Policy.Rules {
			if _, exists := byID[r.ID]; exists || r.probeConfigured {
				continue
			}
			probeModel := strings.TrimSpace(r.Model)
			if probeModel == "" {
				continue
			}
			cand := RouteChannelSettings{
				ChannelID:       r.ID,
				ProbeConfigured: true,
				ProbeModel:      probeModel,
				ProbeImage:      r.Image,
				ProbeInterval:   r.ProbeInterval,
				AutoRecover:     r.AutoRecover || s.Policy.Auto,
				IQEnabled:       r.IQEnabled,
				IQInterval:      r.IQInterval,
				IQQuestion:      r.IQQuestion,
				IQKeywords:      r.IQKeywords,
			}
			if cand.ProbeInterval <= 0 && s.Policy.Interval > 0 {
				cand.ProbeInterval = s.Policy.Interval
			}
			if !cand.IQEnabled && s.Policy.IQ && !r.Image &&
				strings.TrimSpace(s.Policy.Question) != "" &&
				strings.Trim(s.Policy.Keywords, " ,，\r\n\t") != "" {
				cand.IQEnabled = true
				cand.IQInterval = max(1, s.Policy.IQInterval)
				cand.IQQuestion = strings.TrimSpace(s.Policy.Question)
				cand.IQKeywords = strings.TrimSpace(s.Policy.Keywords)
			}
			if cand.HasActiveProbe() || cand.HasActiveIQ() {
				byID[r.ID] = cand
			}
		}
	}
	list := make([]RouteChannelSettings, 0, len(byID))
	for _, item := range byID {
		list = append(list, item)
	}
	slices.SortFunc(list, func(a, b RouteChannelSettings) int { return a.ChannelID - b.ChannelID })
	return list, nil
}

// LoadChannelBalanceSchedules returns all channels that have an upstream balance
// source configured in route_channel_costs, enabling balance polling even for
// channels not yet bound to an enabled group routing policy.
func LoadChannelBalanceSchedules() ([]RouteChannelSettings, error) {
	if DB == nil || !DB.Migrator().HasTable(&RouteChannelSettings{}) {
		return nil, nil
	}
	var rows []RouteChannelSettings
	if err := DB.Where("balance_source <> ''").Order("channel_id").Find(&rows).Error; err != nil {
		return nil, err
	}
	return rows, nil
}

// ObserveChannelProbe records a channel-level active probe result shared across
// all groups referencing this channel and probe model.
func ObserveChannelProbe(channelID int, probeModel string, image, ok bool, ms int64, hasTTFT bool, meta ...RouteSample) {
	if channelID <= 0 || strings.TrimSpace(probeModel) == "" {
		return
	}
	sample := RouteSample{Stream: !image}
	if len(meta) > 0 {
		sample = meta[0]
	}
	sample.Model = probeModel
	observeRouteDelta(viewRevision(channelProbeRevisionName), channelID, true, ok, ms, hasTTFT, image, sample)
}

// ObserveChannelIQ records a channel-level IQ check result shared across all
// groups referencing this channel.
func ObserveChannelIQ(channelID int, probeModel, question, keywords string, ok bool, ms int64, timed bool, verdict string, details ...RouteSample) error {
	probeModel = strings.TrimSpace(probeModel)
	if channelID <= 0 || probeModel == "" {
		return nil
	}
	if !ok || verdict == "error" {
		verdict = ""
	}
	now := time.Now().Unix()
	row := RouteDelta{
		Revision:   viewRevision(channelProbeRevisionName),
		ProbeModel: viewRevision(probeModel),
		IQKey:      ChannelIQKey(question, keywords, probeModel),
		ChannelID:  channelID,
		Stamp:      now,
		Probes:     1,
		LastProbe:  now,
		ProbeOK:    ok,
		IQAt:       now,
		IQVerdict:  verdict,
	}
	if ok {
		row.Passed = 1
	}
	if timed && ms >= 0 {
		row.Bin = availability.BinIndex(ms) + 1
		row.Timed = 1
	}
	sample := RouteSample{At: now, Probe: true, Stream: true, Model: probeModel, OK: ok, Verdict: verdict}
	if row.Timed > 0 {
		sample.TTFT = &ms
	}
	if len(details) > 0 {
		sample.Duration = details[0].Duration
		if verdict != "" {
			sample.IQReply = details[0].IQReply
		}
	}
	row.samples = []RouteSample{sample}
	row.encodeSamples()
	return DB.Create(&row).Error
}

// ClaimChannelProbe acquires a cluster-wide DB lease for either an ordinary
// channel probe or a channel IQ check based on the channel's own interval.
func ClaimChannelProbe(channelID int, probeModel string, image, iq bool, iqKey string, intervalMinutes int, now int64, timeout time.Duration) (func(), error) {
	if channelID <= 0 || intervalMinutes <= 0 {
		return nil, nil
	}
	key := strconv.Itoa(channelID) + "|" + strconv.FormatBool(image) + "|"
	if iq {
		if iqKey == "" {
			return nil, nil
		}
		key += "iq|" + iqKey
	} else {
		key += "model|" + probeModel
	}
	row := RouteProbeLease{ProbeKey: viewRevision(key)}
	if err := DB.Clauses(clause.OnConflict{DoNothing: true}).Create(&row).Error; err != nil {
		return nil, err
	}
	result := DB.Model(&row).Where("started <= ? AND lease_until <= ?", now-int64(intervalMinutes)*60, now).
		Updates(map[string]any{"started": now, "lease_until": now + int64(timeout/time.Second) + 5})
	if result.Error != nil || result.RowsAffected != 1 {
		return nil, result.Error
	}
	return func() {
		if err := DB.Model(&row).Where("started = ?", now).Update("lease_until", 0).Error; err != nil {
			common.SysError("release channel probe lease: " + err.Error())
		}
	}, nil
}

// HasChannelActivity reports whether any group dispatched real user traffic to
// this channel within the channel's probe interval.
func HasChannelActivity(channelID int, intervalMinutes int, now int64) (bool, error) {
	if channelID <= 0 || intervalMinutes <= 0 {
		return false, nil
	}
	cutoff := now - int64(intervalMinutes)*60
	if at, ok := recentDispatch.Load(channelID); ok && at.(*atomic.Int64).Load() > cutoff {
		return true, nil
	}
	var n int64
	err := DB.Model(&RouteActivity{}).Where("channel_id = ? AND stamp > ?", channelID, cutoff).Count(&n).Error
	return n > 0, err
}

// HasRecentChannelIQ reports whether a graded/availability IQ check for the same
// probe model already ran within the channel's probe interval.
func HasRecentChannelIQ(channelID int, probeModel string, intervalMinutes int, now int64) (bool, error) {
	if channelID <= 0 || probeModel == "" || intervalMinutes <= 0 {
		return false, nil
	}
	var count int64
	err := DB.Model(&RouteDelta{}).
		Where("channel_id = ? AND probe_model = ? AND stamp > ? AND iq_at > 0", channelID, viewRevision(probeModel), now-int64(intervalMinutes)*60).
		Count(&count).Error
	return count > 0, err
}

// ChannelProbeTarget loads an isolated channel copy for probing without exposing
// disabled keys to live routing.
func ChannelProbeTarget(channelID int, probeModel string, intervalMinutes int, allowDisabled bool) (*RouteProbe, string, error) {
	probeModel = strings.TrimSpace(probeModel)
	if channelID <= 0 || probeModel == "" {
		return nil, "", nil
	}
	ch, err := GetChannelById(channelID, true)
	if err != nil {
		return nil, "", err
	}
	switch ch.Status {
	case common.ChannelStatusEnabled:
	case common.ChannelStatusAutoDisabled, common.ChannelStatusManuallyDisabled:
		if !allowDisabled {
			return nil, "", nil
		}
	default:
		return nil, "", nil
	}

	hasModel := false
	for _, m := range ch.GetModels() {
		if strings.TrimSpace(m) == probeModel {
			hasModel = true
			break
		}
	}
	if !hasModel {
		return nil, "", nil
	}

	groups := ch.GetGroups()
	if len(groups) == 0 {
		// Removing the final group parks the channel until it is reassigned.
		return nil, "", nil
	}
	usedGroup := groups[0]

	target := &RouteProbe{Channel: ch, original: *ch, keyIndex: -1}
	if ch.Status == common.ChannelStatusEnabled || !ch.ChannelInfo.IsMultiKey {
		return target, usedGroup, nil
	}
	keys := ch.GetKeys()
	var enabled, automatic []int
	for i, k := range keys {
		if k == "" {
			continue
		}
		status, set := ch.ChannelInfo.MultiKeyStatusList[i]
		if !set || status == common.ChannelStatusEnabled {
			enabled = append(enabled, i)
		} else if status == common.ChannelStatusAutoDisabled {
			automatic = append(automatic, i)
		}
	}
	if len(enabled) == 0 {
		enabled = automatic
	}
	if len(enabled) == 0 {
		return nil, "", nil
	}
	index := enabled[time.Now().Unix()/int64(max(1, intervalMinutes)*60)%int64(len(enabled))]
	target.keyIndex = index
	ch.Key = keys[index]
	ch.Keys = nil
	ch.ChannelInfo = ChannelInfo{}
	return target, usedGroup, nil
}

// RecoverChannelProbes evaluates disabled channels that passed a channel-level
// probe across all automatic group policies, and falls back to standalone
// channel auto-recovery for channels with AutoRecover enabled that are not
// governed by any automatic group policy.
func RecoverChannelProbes(targets map[int]*RouteProbe, configs map[int]RouteChannelSettings) (bool, error) {
	if len(targets) == 0 {
		return false, nil
	}
	changed := false
	governedByAutoGroup := map[int]bool{}

	if table := routes.Load(); table != nil {
		for _, state := range *table {
			if !state.Policy.Auto {
				continue
			}
			matched := map[int]*RouteProbe{}
			for id, target := range targets {
				r, ok := state.Rules[id]
				cfg := configs[id]
				if !ok || r.Model == "" || cfg.ProbeModel != r.Model || cfg.ProbeImage != r.Image {
					continue
				}
				governedByAutoGroup[id] = true
				limit := state.Policy.Latency
				if r.Image {
					limit = state.Policy.ImageLimit()
				}
				if target.MeasuredMS <= int64(limit) {
					matched[id] = target
				}
			}
			if len(matched) == 0 {
				continue
			}
			ok, err := state.RecoverProbes(matched)
			changed = changed || ok
			if err != nil {
				return changed, err
			}
		}
	}

	// Standalone channel auto-recovery when channel AutoRecover is enabled and
	// no automatic group route governs this channel.
	if err := FlushRoutes(); err != nil {
		return changed, err
	}
	now := time.Now().Unix()
	for id, target := range targets {
		if governedByAutoGroup[id] {
			continue
		}
		cfg := configs[id]
		if !cfg.AutoRecover || target == nil || target.original.Status == common.ChannelStatusEnabled {
			continue
		}
		interval := max(1, cfg.ProbeInterval)
		// Require 3 consecutive successful probes within recent windows.
		var rows []RouteDelta
		if err := DB.Select("probe_ok", "passed", "probes", "stamp").
			Where("channel_id = ? AND probe_model = ? AND probes > 0 AND stamp > ?", id, viewRevision(cfg.ProbeModel), now-int64(interval*60*6)).
			Order("stamp DESC, id DESC").Limit(3).Find(&rows).Error; err != nil {
			return changed, err
		}
		if len(rows) < 3 {
			continue
		}
		allOK := true
		for _, row := range rows {
			if !row.ProbeOK || row.Passed < row.Probes {
				allOK = false
				break
			}
		}
		if !allOK {
			continue
		}
		reenabled, err := reenableChannelByProbe(id, target, cfg.ProbeModel, now)
		if err != nil {
			return changed, err
		}
		changed = changed || reenabled
	}
	return changed, nil
}

func reenableChannelByProbe(id int, target *RouteProbe, probeModel string, now int64) (bool, error) {
	changed := false
	err := DB.Transaction(func(tx *gorm.DB) error {
		var c Channel
		lock := clause.Locking{Strength: "UPDATE"}
		if err := tx.Clauses(lock).Where("id = ?", id).Take(&c).Error; err != nil {
			return err
		}
		before := target.original
		if len(c.GetGroups()) == 0 || c.Status != before.Status || c.Key != before.Key || c.Type != before.Type ||
			c.GetBaseURL() != before.GetBaseURL() || c.GetModelMapping() != before.GetModelMapping() ||
			c.Group != before.Group || c.Models != before.Models || c.OtherInfo != before.OtherInfo ||
			!reflect.DeepEqual(c.ChannelInfo, before.ChannelInfo) {
			return nil
		}
		updates := map[string]any{"status": common.ChannelStatusEnabled}
		if c.ChannelInfo.IsMultiKey {
			if target.keyIndex < 0 {
				return nil
			}
			delete(c.ChannelInfo.MultiKeyStatusList, target.keyIndex)
			delete(c.ChannelInfo.MultiKeyDisabledReason, target.keyIndex)
			delete(c.ChannelInfo.MultiKeyDisabledTime, target.keyIndex)
			updates["channel_info"] = c.ChannelInfo
		}
		info := c.GetOtherInfo()
		if info == nil {
			info = map[string]any{}
		}
		info["status_reason"] = "Channel probe auto-recovery: " + probeModel
		info["status_time"] = now
		c.SetOtherInfo(info)
		updates["other_info"] = c.OtherInfo
		res := tx.Model(&Channel{}).Where("id = ? AND status = ?", id, before.Status).Updates(updates)
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return nil
		}
		if err := tx.Model(&Ability{}).Where("channel_id = ?", id).Update("enabled", true).Error; err != nil {
			return err
		}
		changed = true
		return nil
	})
	return changed && err == nil, err
}
