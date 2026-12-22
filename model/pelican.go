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
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/samber/hot"
	"github.com/tidwall/gjson"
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

const (
	pelicanGroupLimit = 20
	PelicanPageSize   = 3
)

// Older successful tasks can contain truncated HTML. Results are immutable
// per task ID. Cache only completeness, never visibility or the source HTML.
var pelicanCompleteness = hot.NewHotCache[string, bool](hot.LRU, 4096).Build()

func completePelicanRows(rows []SystemTask) ([]SystemTask, error) {
	if len(rows) == 0 {
		return rows, nil
	}
	ids := make([]string, len(rows))
	for i, row := range rows {
		ids[i] = row.TaskID
	}
	complete, _, err := pelicanCompleteness.GetManyWithLoaders(ids, func(missing []string) (map[string]bool, error) {
		// The full gallery and legacy rows already have the payload. The
		// lightweight index only needs to fetch previously unseen results.
		payloads := rows
		if rows[0].Result == "" {
			payloads = nil
			if err := pelicanResults().Select("task_id", "result").Where("task_id IN ?", missing).Find(&payloads).Error; err != nil {
				return nil, err
			}
		}
		sources := make(map[string]string, len(payloads))
		for _, row := range payloads {
			sources[row.TaskID] = row.Result
		}
		checked := make(map[string]bool, len(missing))
		for _, id := range missing {
			if result, ok := sources[id]; ok {
				checked[id] = PelicanHTMLComplete(gjson.Get(result, "html").Str)
			}
		}
		return checked, nil
	})
	if err != nil {
		return nil, err
	}
	return slices.DeleteFunc(rows, func(row SystemTask) bool { return !complete[row.TaskID] }), nil
}

// Read past interrupted works so a failed run cannot replace the last
// complete preview or consume one of the group's public history slots.
func recentGroupPelicanRows(state string, withHTML bool) ([]SystemTask, error) {
	fields := []string{"id", "task_id", "updated_at", "state"}
	if withHTML {
		fields = append(fields, "result")
	}
	var rows []SystemTask
	var cursor SystemTask
	for len(rows) < pelicanGroupLimit {
		query := pelicanResults().Select(fields).Where("state = ?", state)
		if cursor.ID != 0 {
			query = query.Where("updated_at < ? OR (updated_at = ? AND id < ?)", cursor.UpdatedAt, cursor.UpdatedAt, cursor.ID)
		}
		var batch []SystemTask
		if err := query.Order("updated_at DESC, id DESC").Limit(pelicanGroupLimit).Find(&batch).Error; err != nil {
			return nil, err
		}
		if len(batch) == 0 {
			break
		}
		cursor = batch[len(batch)-1]
		complete, err := completePelicanRows(batch)
		if err != nil {
			return nil, err
		}
		rows = append(rows, complete[:min(len(complete), pelicanGroupLimit-len(rows))]...)
		if len(batch) < pelicanGroupLimit {
			break
		}
	}
	return rows, nil
}

func recentPelicanRows(group *string, withHTML bool, current map[string]float64) ([]SystemTask, error) {
	var groups []string
	if group != nil {
		if _, ok := current[*group]; !ok || *group == "" {
			return nil, nil
		}
		state, err := marshalSystemTaskJSON(*group)
		if err != nil {
			return nil, err
		}
		groups = []string{state}
	} else if err := pelicanResults().Where("state <> ? AND state <> ?", hiddenPelicanState, "").Distinct("state").Pluck("state", &groups).Error; err != nil {
		return nil, err
	}
	rows := []SystemTask{}
	for _, state := range groups {
		var name string
		if common.UnmarshalJsonStr(state, &name) != nil || name == "" {
			continue
		}
		if _, ok := current[name]; !ok {
			continue
		}
		batch, err := recentGroupPelicanRows(state, withHTML)
		if err != nil {
			return nil, err
		}
		rows = append(rows, batch...)
	}
	var legacy []SystemTask
	if err := pelicanResults().Select("id", "task_id", "updated_at", "result").Where("state = ? OR state IS NULL", "").Order("updated_at DESC, id DESC").Find(&legacy).Error; err != nil {
		return nil, err
	}
	legacy, err := completePelicanRows(legacy)
	if err != nil {
		return nil, err
	}
	rows = append(rows, legacy...)
	slices.SortFunc(rows, func(a, b SystemTask) int {
		if a.UpdatedAt != b.UpdatedAt {
			return cmp.Compare(b.UpdatedAt, a.UpdatedAt)
		}
		return cmp.Compare(b.ID, a.ID)
	})
	return rows, nil
}

func RecentPelicanResults() ([]PelicanResult, error) {
	current := ratio_setting.GetGroupRatioCopy()
	rows, err := recentPelicanRows(nil, true, current)
	if err != nil {
		return nil, err
	}
	works := pelicanWorks(rows)
	counts := map[string]int{}
	return slices.DeleteFunc(works, func(w PelicanResult) bool {
		if _, ok := current[w.Group]; !ok || w.Group == "" {
			return true
		}
		counts[w.Group]++
		return counts[w.Group] > pelicanGroupLimit
	}), nil
}

type PelicanIndexEntry struct {
	ID       int64  `json:"id,string"`
	Group    string `json:"group"`
	TestedAt int64  `json:"tested_at"`
}

func RecentPelicanIndex(group *string) ([]PelicanIndexEntry, error) {
	current := ratio_setting.GetGroupRatioCopy()
	rows, err := recentPelicanRows(group, false, current)
	if err != nil {
		return nil, err
	}
	entries := make([]PelicanIndexEntry, 0, len(rows))
	counts := map[string]int{}
	for _, row := range rows {
		entry := PelicanIndexEntry{ID: row.ID, TestedAt: row.UpdatedAt}
		if row.State == "" {
			var work PelicanResult
			if common.UnmarshalJsonStr(row.Result, &work) != nil || work.HTML == "" {
				continue
			}
			entry.Group = work.Group
		} else if common.UnmarshalJsonStr(row.State, &entry.Group) != nil {
			continue
		}
		if _, ok := current[entry.Group]; !ok || entry.Group == "" || (group != nil && entry.Group != *group) || counts[entry.Group] >= pelicanGroupLimit {
			continue
		}
		counts[entry.Group]++
		entries = append(entries, entry)
	}
	return entries, nil
}

// IDs keep page turns stable when a newer test completes. Never let a
// caller retrieve a task outside the current public gallery by guessing IDs.
func PelicanPage(group string, ids []int64) ([]PelicanResult, error) {
	if len(ids) == 0 || len(ids) > PelicanPageSize {
		return nil, errors.New("invalid gallery page size")
	}
	index, err := RecentPelicanIndex(&group)
	if err != nil {
		return nil, err
	}
	visible := make([]int64, 0, len(ids))
	for _, entry := range index {
		if slices.Contains(ids, entry.ID) {
			visible = append(visible, entry.ID)
		}
	}
	if len(visible) == 0 {
		return []PelicanResult{}, nil
	}
	// Moderation may have hidden or removed a result since the index read.
	var rows []SystemTask
	err = pelicanResults().Select("id", "updated_at", "result").
		Where("id IN ? AND (state <> ? OR state IS NULL)", visible, hiddenPelicanState).
		Order("updated_at DESC, id DESC").Find(&rows).Error
	if err != nil {
		return nil, err
	}
	return slices.DeleteFunc(pelicanWorks(rows), func(w PelicanResult) bool { return w.Group != group }), nil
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
