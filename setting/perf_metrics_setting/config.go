package perf_metrics_setting

import (
	"strings"

	"github.com/QuantumNous/new-api/setting/config"
)

type PerfMetricsSetting struct {
	ShowRequestCount       bool   `json:"show_request_count"`
	ShowTtft               bool   `json:"show_ttft"`
	TtftPercentile         string `json:"ttft_percentile"`
	ShowCacheHitRate       bool   `json:"show_cache_hit_rate"`
	CacheHitRatePercentile string `json:"cache_hit_rate_percentile"`
	Enabled                bool   `json:"enabled"`
	FlushInterval          int    `json:"flush_interval"`
	BucketTime             string `json:"bucket_time"`
	RetentionDays          int    `json:"retention_days"`
}

var perfMetricsSetting = PerfMetricsSetting{
	ShowRequestCount:       true,
	ShowTtft:               true,
	TtftPercentile:         "p50",
	ShowCacheHitRate:       true,
	CacheHitRatePercentile: "p10",
	Enabled:                true,
	FlushInterval:          5,
	BucketTime:             "hour",
	RetentionDays:          0,
}

func init() {
	config.GlobalConfig.Register("perf_metrics_setting", &perfMetricsSetting)
}

func GetSetting() PerfMetricsSetting {
	return perfMetricsSetting
}

// NormalizePercentile validates a configured percentile key (e.g. "p50")
// and returns the canonical lowercase key alongside its integer percentile.
func NormalizePercentile(raw string, fallback string) (string, int) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "p10":
		return "p10", 10
	case "p25":
		return "p25", 25
	case "p50":
		return "p50", 50
	case "p75":
		return "p75", 75
	case "p90":
		return "p90", 90
	case "p95":
		return "p95", 95
	case "p99":
		return "p99", 99
	default:
		if fallback != "" && strings.ToLower(strings.TrimSpace(fallback)) != strings.ToLower(strings.TrimSpace(raw)) {
			return NormalizePercentile(fallback, "")
		}
		return "p50", 50
	}
}

func GetTtftPercentile() (string, int) {
	return NormalizePercentile(perfMetricsSetting.TtftPercentile, "p50")
}

func GetCacheHitRatePercentile() (string, int) {
	return NormalizePercentile(perfMetricsSetting.CacheHitRatePercentile, "p10")
}

func GetBucketSeconds() int64 {
	switch perfMetricsSetting.BucketTime {
	case "minute":
		return 60
	case "5min":
		return 300
	case "hour":
		return 3600
	default:
		return 3600
	}
}

func GetFlushIntervalMinutes() int {
	if perfMetricsSetting.FlushInterval < 1 {
		return 1
	}
	return perfMetricsSetting.FlushInterval
}
