package model

import (
	"cmp"
	"crypto/sha256"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

const SystemTaskTypePelican = "pelican_test"
const PelicanScheduleKey = "PelicanTestSchedule"

type PelicanTarget struct {
	Group string `json:"group"`
	Model string `json:"model"`
}

type PelicanSchedule struct {
	PelicanTarget
	Enabled         bool   `json:"enabled"`
	Minutes         int    `json:"minutes"`
	Prompt          string `json:"prompt"`
	ReasoningEffort string `json:"reasoning_effort"`
}

var PelicanEfforts = []string{"default", "none", "minimal", "low", "medium", "high", "xhigh", "max"}

func (s PelicanSchedule) Valid() bool {
	return s.Minutes >= 1 && s.Minutes <= 10080 && s.Model != "" && s.Group != "" && len(s.Prompt) <= 16384 && slices.Contains(PelicanEfforts, s.ReasoningEffort)
}

func LoadPelicanSchedules() ([]PelicanSchedule, error) {
	var option Option
	if err := DB.Where(&Option{Key: PelicanScheduleKey}).Limit(1).Find(&option).Error; err != nil {
		return nil, err
	}
	raw := strings.TrimSpace(option.Value)
	schedules := []PelicanSchedule{}
	if strings.HasPrefix(raw, "{") {
		var old PelicanSchedule
		if err := common.UnmarshalJsonStr(raw, &old); err != nil {
			return nil, err
		}
		if old.Group != "" && old.Model != "" {
			old.ReasoningEffort = "default"
			schedules = append(schedules, old)
		}
	} else if raw != "" {
		if err := common.UnmarshalJsonStr(raw, &schedules); err != nil {
			return nil, err
		}
	}
	return schedules, nil
}

type PelicanJob struct {
	PelicanTarget
	Manual bool `json:"manual"`
}

// The job contains only the target. Prompts stay out of system task listings.
func LatestPelicanJobs() (map[PelicanJob]SystemTask, error) {
	ids := DB.Model(&SystemTask{}).Select("MAX(id)").Where("type = ?", SystemTaskTypePelican).Group("payload")
	var rows []SystemTask
	if err := DB.Select("id", "payload", "active_key", "status", "updated_at", "error").Where("id IN (?)", ids).Find(&rows).Error; err != nil {
		return nil, err
	}
	latest := map[PelicanJob]SystemTask{}
	for _, row := range rows {
		var job PelicanJob
		if row.DecodePayload(&job) == nil && job.Group != "" {
			latest[job] = row
		}
	}
	return latest, nil
}

func EnqueuePelicanJob(job PelicanJob) error {
	id, err := GenerateSystemTaskID()
	if err != nil {
		return err
	}
	payload, err := marshalSystemTaskJSON(job)
	if err != nil {
		return err
	}
	state, err := marshalSystemTaskJSON(job.Group)
	if err != nil {
		return err
	}
	key := fmt.Sprintf("pelican:%x", sha256.Sum224([]byte(job.Group+"\x00"+job.Model)))
	task := SystemTask{Type: SystemTaskTypePelican, TaskID: id, Payload: payload, State: state, ActiveKey: &key, Status: SystemTaskStatusPending}
	if err = DB.Create(&task).Error; err != nil {
		var n int64
		if DB.Model(&SystemTask{}).Where("active_key = ?", key).Count(&n).Error == nil && n > 0 {
			return nil
		}
	}
	return err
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
	Hidden          bool   `json:"hidden,omitempty"`
	ReasoningEffort string `json:"reasoning_effort,omitempty"`
	ID              string `json:"id"`
	DurationMS      int64  `json:"duration_ms,omitempty"`
	Group           string `json:"group"`
	Model           string `json:"model"`
	HTML            string `json:"html"`
	TestedAt        int64  `json:"tested_at"`
}

// Public rows use the JSON-encoded group as state. A hidden result is
// excluded before taking the limit. Empty state denotes pre-upgrade rows.
const hiddenPelicanState = `{"hidden":true}`

func pelicanResults() *gorm.DB {
	return DB.Model(&SystemTask{}).Where("type = ? AND status = ? AND result <> ?", SystemTaskTypePelican, SystemTaskStatusSucceeded, "")
}

func pelicanWorks(rows []SystemTask) []PelicanResult {
	works := make([]PelicanResult, 0, len(rows))
	for _, row := range rows {
		var work PelicanResult
		if common.UnmarshalJsonStr(row.Result, &work) != nil || work.HTML == "" {
			continue
		}
		work.ID = strconv.FormatInt(row.ID, 10)
		work.TestedAt = row.UpdatedAt
		work.Hidden = row.State == hiddenPelicanState
		works = append(works, work)
	}
	return works
}

func RecentPelicanResults() ([]PelicanResult, error) {
	var groups []string
	if err := pelicanResults().Where("state <> ? AND state <> ?", hiddenPelicanState, "").Distinct("state").Pluck("state", &groups).Error; err != nil {
		return nil, err
	}
	rows := []SystemTask{}
	for _, group := range groups {
		var batch []SystemTask
		if err := pelicanResults().Select("id", "updated_at", "result").Where("state = ?", group).Order("updated_at DESC, id DESC").Limit(20).Find(&batch).Error; err != nil {
			return nil, err
		}
		rows = append(rows, batch...)
	}
	var legacy []SystemTask
	if err := pelicanResults().Select("id", "updated_at", "result").Where("state = ? OR state IS NULL", "").Order("updated_at DESC, id DESC").Find(&legacy).Error; err != nil {
		return nil, err
	}
	rows = append(rows, legacy...)
	slices.SortFunc(rows, func(a, b SystemTask) int {
		if a.UpdatedAt != b.UpdatedAt {
			return cmp.Compare(b.UpdatedAt, a.UpdatedAt)
		}
		return cmp.Compare(b.ID, a.ID)
	})
	works := pelicanWorks(rows)
	counts := map[string]int{}
	return slices.DeleteFunc(works, func(w PelicanResult) bool { counts[w.Group]++; return counts[w.Group] > 20 }), nil
}

func AdminPelicanResults(before int64) ([]PelicanResult, error) {
	query := pelicanResults()
	if before > 0 {
		query = query.Where("id < ?", before)
	}
	var rows []SystemTask
	err := query.Select("id", "updated_at", "result", "state").Order("id DESC").Limit(21).Find(&rows).Error
	return pelicanWorks(rows), err
}

// Keep the task and its completion time so moderation cannot reschedule a test.
func ModeratePelicanResult(id int64, action string) error {
	var row SystemTask
	if err := pelicanResults().Select("id", "state", "result").Where("id = ?", id).First(&row).Error; err != nil {
		return err
	}
	updates := map[string]any{}
	switch action {
	case "delete":
		updates["result"] = ""
	case "hide":
		updates["state"] = hiddenPelicanState
	case "show":
		var work PelicanResult
		if err := common.UnmarshalJsonStr(row.Result, &work); err != nil {
			return err
		}
		state, err := marshalSystemTaskJSON(work.Group)
		if err != nil {
			return err
		}
		updates["state"] = state
	default:
		return errors.New("invalid result action")
	}
	return pelicanResults().Where("id = ?", id).UpdateColumns(updates).Error
}
