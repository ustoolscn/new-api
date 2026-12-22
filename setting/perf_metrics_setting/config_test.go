package perf_metrics_setting

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestNormalizePercentile(t *testing.T) {
	tests := []struct {
		raw      string
		fallback string
		wantKey  string
		wantVal  int
	}{
		{"p10", "p50", "p10", 10},
		{"P25", "p50", "p25", 25},
		{" p50 ", "p10", "p50", 50},
		{"p75", "p50", "p75", 75},
		{"P90", "p50", "p90", 90},
		{"p95", "p50", "p95", 95},
		{"p99", "p50", "p99", 99},
		{"invalid", "p10", "p10", 10},
		{"", "p50", "p50", 50},
		{"invalid", "also-invalid", "p50", 50},
	}

	for _, tt := range tests {
		key, val := NormalizePercentile(tt.raw, tt.fallback)
		assert.Equal(t, tt.wantKey, key)
		assert.Equal(t, tt.wantVal, val)
	}
}

func TestDefaultPerfMetricsSetting(t *testing.T) {
	setting := GetSetting()
	assert.True(t, setting.Enabled)
	assert.True(t, setting.ShowRequestCount)
	assert.True(t, setting.ShowTtft)
	assert.Equal(t, "p50", setting.TtftPercentile)
	assert.True(t, setting.ShowCacheHitRate)
	assert.Equal(t, "p10", setting.CacheHitRatePercentile)
}
