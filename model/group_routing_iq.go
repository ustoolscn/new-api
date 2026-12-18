package model

import (
	"maps"
	"slices"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/availability"
)

type RouteIQReply struct {
	Text      string `json:"text"`
	Keywords  string `json:"keywords"`
	Matched   string `json:"matched,omitempty"`
	Truncated bool   `json:"truncated,omitempty"`
}

// Exclude legacy "error" rows before counting, picking the latest answer or
// limiting historical results. Failed requests remain availability samples.
const gradedIQFilter = "iq_at > 0 AND iq_verdict IN ('pass', 'fail', 'empty')"

// IQAt tracks the paid request for probe deduplication. Only a completed
// keyword check has a verdict. Gallery requests are availability-only.
func (s *RouteState) ObserveIQ(id int, ok bool, ms int64, timed bool, verdict string, details ...RouteSample) error {
	if rule, exists := s.Rules[id]; !exists || rule.Image {
		return nil
	}
	if !ok || verdict == "error" {
		verdict = ""
	}
	now := time.Now().Unix()
	row := RouteDelta{Revision: s.SampleRevision, ProbeModel: viewRevision(s.Rules[id].Model), IQKey: s.iqKey(id), ChannelID: id, Stamp: now, Probes: 1, LastProbe: now, ProbeOK: ok, IQAt: now, IQVerdict: verdict}
	if ok {
		row.Passed = 1
	}
	if timed && ms >= 0 {
		row.Bin = availability.BinIndex(ms) + 1
		row.Timed = 1
	}
	sample := RouteSample{At: now, Probe: true, Stream: true, Model: s.Rules[id].Model, OK: ok, Verdict: verdict}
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

func (s *RouteState) HasRecentIQ(id int, now int64) (bool, error) {
	var count int64
	err := DB.Model(&RouteDelta{}).Where("channel_id = ? AND (probe_model = ? OR ((probe_model IS NULL OR probe_model = '') AND revision = ?)) AND stamp > ? AND iq_at > 0", id, viewRevision(s.Rules[id].Model), s.SampleRevision, now-int64(s.Policy.Interval*60)).Count(&count).Error
	return count > 0, err
}

type RouteCheck struct {
	From    int64        `json:"from,omitempty"`
	Until   int64        `json:"until,omitempty"`
	Sample  *RouteSample `json:"sample,omitempty"`
	At      int64        `json:"at"`
	Verdict string       `json:"verdict,omitempty"`
	Total   int64        `json:"total,omitempty"`
	Passed  int64        `json:"passed,omitempty"`
}

func (row *RouteDelta) iqCheck() RouteCheck {
	check := RouteCheck{At: row.IQAt, Verdict: row.IQVerdict}
	var samples []RouteSample
	if row.SampleData != "" && common.UnmarshalJsonStr(row.SampleData, &samples) == nil && len(samples) > 0 {
		check.Sample = &samples[0]
	}
	return check
}

func (s *RouteState) applyProbeHistory(now int64) error {
	p := s.Policy
	minimum, threshold := p.IQMinimum, p.IQSuccess
	if minimum == 0 {
		minimum = 3
	}
	if threshold == 0 {
		threshold = 95
	}
	if !p.IQ {
		return nil
	}
	window := max(p.Window, max(5, minimum+1)*p.IQInterval)
	var rows []RouteDelta
	if err := DB.Select("channel_id", "iq_key", "iq_at", "iq_verdict", "sample_data").
		Where("channel_id IN ? AND stamp > ? AND stamp <= ?", slices.Collect(maps.Keys(s.Rules)), now-int64(60*window), now).
		Where(gradedIQFilter).
		Order("stamp DESC, id DESC").Find(&rows).Error; err != nil {
		return err
	}
	for _, row := range rows {
		rule, ok := s.Rules[row.ChannelID]
		if !ok || rule.Image || row.IQKey != s.iqKey(row.ChannelID) {
			continue
		}
		h := s.Health[row.ChannelID]
		if h.IQCount == 0 {
			h.IQAt, h.IQVerdict = row.IQAt, row.IQVerdict
		}
		h.IQCount++
		if row.IQVerdict == "pass" {
			h.IQPassed++
		}
		if len(h.IQHistory) < routeHistorySize {
			h.IQHistory = append(h.IQHistory, row.iqCheck())
		}
		s.Health[row.ChannelID] = h
	}
	for id, h := range s.Health {
		if s.Rules[id].Image {
			continue
		}
		h.IQWindow, h.IQMinimum, h.IQSuccess = window, minimum, threshold
		if rate := availability.Percentage(int64(h.IQCount), int64(h.IQPassed)); rate != nil {
			h.IQRate = *rate
		}
		h.IQLatestBad = (p.RequireLatestIQ == nil || *p.RequireLatestIQ) && h.IQCount > 0 && h.IQVerdict != "pass"
		h.IQBad = h.IQLatestBad || h.IQCount >= minimum && float64(h.IQPassed)*100 < float64(h.IQCount)*threshold
		h.Bad = h.Bad || h.IQBad
		h.Ready = h.Ready && !h.IQBad && h.IQCount >= minimum && h.IQAt >= now-int64(120*p.IQInterval)
		s.Health[id] = h
	}
	return nil
}

func (s *RouteState) iqKey(id int) string {
	return viewRevision(s.Policy.Question + "\x00" + s.Policy.Keywords + "\x00" + s.Rules[id].Model)
}
