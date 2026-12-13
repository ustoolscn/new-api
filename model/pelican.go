package model

import (
	"strconv"
	"time"

	"github.com/QuantumNous/new-api/common"
)

const SystemTaskTypePelican = "pelican_test"
const PelicanScheduleKey = "PelicanTestSchedule"

type PelicanSchedule struct {
	Enabled bool   `json:"enabled"`
	Group   string `json:"group"`
	Model   string `json:"model"`
	Minutes int    `json:"minutes"`
}

func (s PelicanSchedule) Valid() bool {
	return s.Minutes >= 1 && s.Minutes <= 10080 && s.Model != "" && s.Group != ""
}

func CurrentPelicanSchedule() PelicanSchedule {
	common.OptionMapRWMutex.RLock()
	raw := common.OptionMap[PelicanScheduleKey]
	common.OptionMapRWMutex.RUnlock()
	var s PelicanSchedule
	if common.UnmarshalJsonStr(raw, &s) != nil || !s.Valid() {
		return PelicanSchedule{Minutes: 60}
	}
	return s
}

// Read the persisted setting before spending upstream quota, even if this
// worker hasn't received the latest option sync yet.
func LoadPelicanSchedule() (PelicanSchedule, error) {
	var option Option
	if err := DB.Where(&Option{Key: PelicanScheduleKey}).Limit(1).Find(&option).Error; err != nil {
		return PelicanSchedule{}, err
	}
	s := PelicanSchedule{Minutes: 60}
	if option.Value != "" {
		if err := common.UnmarshalJsonStr(option.Value, &s); err != nil {
			return PelicanSchedule{}, err
		}
	}
	return s, nil
}

func PelicanTargets() (map[string][]string, error) {
	var pairs []Ability
	if err := DB.Model(&Ability{}).Distinct(commonGroupCol+", model").Where("enabled = ?", true).Order("model").Find(&pairs).Error; err != nil {
		return nil, err
	}
	targets := map[string][]string{}
	for _, pair := range pairs {
		targets[pair.Group] = append(targets[pair.Group], pair.Model)
	}
	return targets, nil
}

type PelicanResult struct {
	ID         string `json:"id"`
	DurationMS int64  `json:"duration_ms,omitempty"`
	Group      string `json:"group"`
	Model      string `json:"model"`
	HTML       string `json:"html"`
	TestedAt   int64  `json:"tested_at"`
}

func RecentPelicanResults() ([]PelicanResult, error) {
	var rows []SystemTask
	err := DB.Select("id", "result", "updated_at").
		Where("type = ? AND status = ? AND result <> ?", SystemTaskTypePelican, SystemTaskStatusSucceeded, "").
		Order("id DESC").Limit(80).Find(&rows).Error
	if err != nil {
		return nil, err
	}
	results := make([]PelicanResult, 0, len(rows))
	counts := map[string]int{}
	for _, row := range rows {
		var result PelicanResult
		if common.UnmarshalJsonStr(row.Result, &result) != nil || result.HTML == "" {
			continue
		}
		if counts[result.Group] >= 20 {
			continue
		}
		counts[result.Group]++
		result.ID = strconv.FormatInt(row.ID, 10)
		result.TestedAt = row.UpdatedAt
		results = append(results, result)
	}
	return results, nil
}

func (s PelicanSchedule) Interval() time.Duration { return time.Duration(s.Minutes) * time.Minute }
