package model

import (
	"errors"
	"fmt"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// User traffic and ordinary probes carry operational metadata only. IQReply
// belongs exclusively to a completed, dedicated routing question.
type RouteSample struct {
	// Cache eligibility only. Neither the saved sample nor the details API contains an account ID.
	UserID        int  `json:"-"`
	CacheMeasured bool `json:"cache_measured,omitempty"`

	Key       string        `json:"key,omitempty"`
	At        int64         `json:"at"`
	Model     string        `json:"model"`
	RequestID string        `json:"request_id,omitempty"`
	Probe     bool          `json:"probe,omitempty"`
	Image     bool          `json:"image,omitempty"`
	Stream    bool          `json:"stream"`
	OK        bool          `json:"ok"`
	TTFT      *int64        `json:"ttft,omitempty"`
	Duration  *int64        `json:"duration,omitempty"`
	Verdict   string        `json:"verdict,omitempty"`
	IQReply   *RouteIQReply `json:"iq_reply,omitempty"`
	Input     int64         `json:"input,omitempty"`
	Output    int64         `json:"output,omitempty"`
	Cached    int64         `json:"cached,omitempty"`
}

func (d *RouteDelta) encodeSamples() {
	if len(d.samples) == 0 {
		return
	}
	raw, err := common.Marshal(d.samples)
	if err == nil {
		d.SampleData = string(raw)
	}
}

type RouteSamplesPage struct {
	Items []RouteSample `json:"items"`
	Next  int64         `json:"next"`
}

func PruneRouteSamples(now int64) error {
	return DB.Where("stamp <= ?", now-RouteSampleRetentionSeconds).Delete(&RouteDelta{}).Error
}

// The upper strip uses the same (from, until] seconds as the rolling histogram.
func RouteSamples(group string, id int, from, until, before int64) (RouteSamplesPage, error) {
	page := RouteSamplesPage{Items: []RouteSample{}}
	now := time.Now().Unix()
	if group == "" || id <= 0 || from < now-RouteSampleRetentionSeconds || until > now+30 || from >= until || until-from > 2880 || before < 0 {
		return page, errors.New("invalid routing interval")
	}
	q := DB.Model(&RouteDelta{}).Select("id", "sample_data").Where("channel_id = ? AND stamp > ? AND stamp <= ? AND sample_data <> ''", id, from, until)
	var r RouteRule
	var revision string
	if s := CurrentRoute(group); s != nil {
		r = s.Rules[id]
		if r.ID != 0 {
			revision = s.SampleRevision
			q = q.Where("image = ?", r.Image)
		}
	}
	if r.ID == 0 {
		cfg, rules, err := storedRouteRules(group)
		if err != nil {
			return page, err
		}
		revision, r = cfg.SampleRevision, rules[id]
		// Only share channel-owned probe samples with an actual binding.
		bound := DB.Model(&Ability{}).Select("channel_id").Where(map[string]any{"group": group, "channel_id": id})
		var settings RouteChannelSettings
		if err := DB.Select("probe_configured", "probe_model", "probe_image").Where("channel_id IN (?)", bound).Find(&settings).Error; err != nil {
			return page, err
		}
		if settings.ProbeConfigured {
			r.Model, r.Image = settings.ProbeModel, settings.ProbeImage
		}
	}
	model := ""
	if r.Model != "" {
		model = viewRevision(r.Model)
	}
	q = q.Where("(probes = 0 OR ((probe_model IS NULL OR probe_model = '') AND revision = ?) OR (probe_model <> '' AND probe_model = ? AND image = ?))", revision, model, r.Image)
	return routeSamplesPage(q, before)
}

// RouteChannelSamples is the channel archive, including earlier probe
// targets and both text and image requests. A group must still be bound
// to the channel. The archive never changes the group's eligibility.
func RouteChannelSamples(group string, id int, from, until, before int64, source string) (RouteSamplesPage, error) {
	now := time.Now().Unix()
	from = max(from, now-RouteSampleRetentionSeconds)
	if group == "" || id <= 0 || until > now+30 || from >= until || before < 0 {
		return RouteSamplesPage{}, errors.New("invalid channel history interval")
	}
	bound := DB.Model(&Ability{}).Select("channel_id").Where(map[string]any{"group": group, "channel_id": id})
	q := DB.Model(&RouteDelta{}).Select("id", "sample_data").
		Where("channel_id IN (?) AND stamp > ? AND stamp <= ? AND sample_data <> ''", bound, from, min(until, now))
	switch source {
	case "all":
	case "user":
		q = q.Where("requests > 0 AND probes = 0")
	case "probe":
		q = q.Where("probes > 0 AND (iq_key = '' OR iq_key IS NULL)")
	case "iq":
		q = q.Where("probes > 0 AND iq_key <> ''")
	default:
		return RouteSamplesPage{}, errors.New("invalid channel sample source")
	}
	return routeSamplesPage(q, before)
}

func routeSamplesPage(q *gorm.DB, before int64) (RouteSamplesPage, error) {
	page := RouteSamplesPage{Items: []RouteSample{}}
	if before > 0 {
		q = q.Where("id < ?", before)
	}
	var rows []RouteDelta
	if err := q.Order("id DESC").Limit(26).Find(&rows).Error; err != nil {
		return page, err
	}
	if len(rows) > 25 {
		rows = rows[:25]
		page.Next = rows[24].ID
	}
	for _, row := range rows {
		var samples []RouteSample
		if err := common.UnmarshalJsonStr(row.SampleData, &samples); err != nil {
			return page, err
		}
		for i := range samples {
			// Legacy IQ requests with transport errors are still availability
			// samples, but did not produce an answer to grade.
			if samples[i].Verdict == "error" {
				samples[i].Verdict = ""
			}
			samples[i].Key = fmt.Sprintf("%d-%d", row.ID, i)
		}
		page.Items = append(page.Items, samples...)
	}
	return page, nil
}
