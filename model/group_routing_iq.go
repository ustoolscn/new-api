package model

import (
	"time"

	"github.com/QuantumNous/new-api/pkg/availability"
)

// An IQ request is exactly one transport sample. Incorrect answers are
// recorded separately so they never distort the availability percentage.
func (s *RouteState) ObserveIQ(id int, ok bool, ms int64, timed bool, verdict string) error {
	if rule, exists := s.Rules[id]; !exists || rule.Image {
		return nil
	}
	now := time.Now().Unix()
	row := RouteDelta{Revision: s.SampleRevision, IQKey: s.iqKey(id), ChannelID: id, Stamp: now, Probes: 1, LastProbe: now, ProbeOK: ok, IQAt: now, IQVerdict: verdict}
	if ok {
		row.Passed = 1
	}
	if timed && ms >= 0 {
		row.Bin = availability.BinIndex(ms) + 1
		row.Timed = 1
	}
	return DB.Create(&row).Error
}

func (s *RouteState) HasRecentIQ(id int, now int64) (bool, error) {
	var count int64
	err := DB.Model(&RouteDelta{}).Where("revision = ? AND channel_id = ? AND stamp > ? AND iq_at > 0", s.SampleRevision, id, now-int64(s.Policy.Interval*60)).Count(&count).Error
	return count > 0, err
}

type RouteCheck struct {
	At      int64  `json:"at"`
	Verdict string `json:"verdict"`
}

func (s *RouteState) applyProbeHistory(now int64) error {
	p := s.Policy
	minimum, threshold := p.IQMinimum, p.IQSuccess
	if minimum == 0 {
		minimum = 3
	}
	if threshold == 0 {
		threshold = 80
	}
	window := p.Window
	if p.IQ {
		window = max(window, max(5, minimum+1)*p.IQInterval)
	}
	var rows []RouteDelta
	if err := DB.Select("channel_id", "stamp", "probes", "passed", "image", "iq_key", "iq_at", "iq_verdict").
		Where("revision = ? AND stamp > ? AND stamp <= ? AND probes > 0 AND (stamp > ? OR iq_verdict <> '')", s.SampleRevision, now-int64(60*window), now, now-int64(60*p.Window)).
		Order("stamp DESC, id DESC").Find(&rows).Error; err != nil {
		return err
	}
	for _, row := range rows {
		rule, ok := s.Rules[row.ChannelID]
		if !ok || row.Image != rule.Image {
			continue
		}
		h := s.Health[row.ChannelID]
		if row.Stamp > now-int64(p.Window*60) {
			h.ProbePassed += row.Passed
			for n := int64(0); n < row.Probes && len(h.ProbeHistory) < 30; n++ {
				verdict := "fail"
				if n < row.Passed {
					verdict = "pass"
				}
				h.ProbeHistory = append(h.ProbeHistory, RouteCheck{row.Stamp, verdict})
			}
		}
		if p.IQ && !rule.Image && row.IQAt > 0 && row.IQVerdict != "" && row.IQKey == s.iqKey(row.ChannelID) {
			if h.IQCount == 0 {
				h.IQAt, h.IQVerdict = row.IQAt, row.IQVerdict
			}
			h.IQCount++
			if row.IQVerdict == "pass" {
				h.IQPassed++
			}
			if len(h.IQHistory) < 30 {
				h.IQHistory = append(h.IQHistory, RouteCheck{row.IQAt, row.IQVerdict})
			}
		}
		s.Health[row.ChannelID] = h
	}
	if !p.IQ {
		return nil
	}
	for id, h := range s.Health {
		if s.Rules[id].Image {
			continue
		}
		h.IQWindow, h.IQMinimum, h.IQSuccess = window, minimum, threshold
		if rate := availability.Percentage(int64(h.IQCount), int64(h.IQPassed)); rate != nil {
			h.IQRate = *rate
		}
		h.IQBad = h.IQCount >= minimum && float64(h.IQPassed)*100 < float64(h.IQCount)*threshold
		h.Bad = h.Bad || h.IQBad
		h.Ready = h.Ready && !h.IQBad && h.IQCount >= minimum && h.IQAt >= now-int64(120*p.IQInterval)
		s.Health[id] = h
	}
	return nil
}

func (s *RouteState) iqKey(id int) string {
	return viewRevision(s.Policy.Question + "\x00" + s.Policy.Keywords + "\x00" + s.Rules[id].Model)
}
