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

func (s *RouteState) applyIQ(now int64) error {
	var rows []RouteDelta
	if err := DB.Select("channel_id", "iq_key", "iq_at", "iq_verdict").Where("revision = ? AND stamp > ? AND stamp <= ? AND iq_at > 0 AND iq_verdict IN ?", s.SampleRevision, now-int64(120*s.Policy.IQInterval), now, []string{"pass", "fail"}).Order("id ASC").Find(&rows).Error; err != nil {
		return err
	}
	for _, row := range rows {
		if s.Rules[row.ChannelID].Image || row.IQKey != s.iqKey(row.ChannelID) {
			continue
		}
		h := s.Health[row.ChannelID]
		h.IQAt, h.IQVerdict = row.IQAt, row.IQVerdict
		s.Health[row.ChannelID] = h
	}
	for id, h := range s.Health {
		if s.Rules[id].Image {
			continue
		}
		if h.IQVerdict == "fail" {
			h.Bad = true
			h.Ready = false
		}
		if h.IQVerdict != "pass" {
			h.Ready = false
		}
		s.Health[id] = h
	}
	return nil
}

func (s *RouteState) iqKey(id int) string {
	return viewRevision(s.Policy.Question + "\x00" + s.Policy.Keywords + "\x00" + s.Rules[id].Model)
}
