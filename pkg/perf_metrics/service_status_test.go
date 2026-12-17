package perfmetrics

import (
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestNormalizeServiceStatusGranularityDefaultsToHour(t *testing.T) {
	assert.Equal(t, ServiceStatusGranularityHour, normalizeServiceStatusGranularity(""))
	assert.Equal(t, ServiceStatusGranularityHour, normalizeServiceStatusGranularity("invalid"))
	assert.Equal(t, ServiceStatusGranularityDay, normalizeServiceStatusGranularity("DAY"))
}

func TestServiceStatusPointUsesMedianTtftResponseField(t *testing.T) {
	payload, err := common.Marshal(ServiceStatusPoint{
		RequestCount: 1,
		SuccessCount: 1,
		MedianTtftMs: int64Pointer(100),
	})
	require.NoError(t, err)
	assert.JSONEq(t, `{"request_count":1,"success_count":1,"success_rate":null,"cache_hit_rate":null,"median_ttft_ms":100}`, string(payload))
}

func TestServiceStatusMetricUsesPublicRequestDisplaySettings(t *testing.T) {
	accumulator := newServiceStatusAccumulator(1)
	value := counters{requestCount: 10, successCount: 8, ttftCount: 3}
	addTtftHistogramSample(&value.ttftHistogram, 100)
	addTtftHistogramSample(&value.ttftHistogram, 200)
	addTtftHistogramSample(&value.ttftHistogram, 300)
	accumulator.add(0, value)

	metric := serviceStatusMetric(
		"model-a",
		accumulator,
		[]ServiceStatusPeriod{{BucketStart: 123}},
		common.PublicDisplaySettings{Multiplier: 2},
		"model",
	)

	assert.Equal(t, int64(20), metric.RequestCount)
	assert.Equal(t, int64(16), metric.SuccessCount)
	require.NotNil(t, metric.SuccessRate)
	assert.Equal(t, 80.0, *metric.SuccessRate)
	require.NotNil(t, metric.MedianTtftMs)
	assert.Equal(t, int64(200), *metric.MedianTtftMs)
}

func TestServiceStatusMedianTtft(t *testing.T) {
	tests := []struct {
		name     string
		value    counters
		expected *int64
	}{
		{name: "no samples", value: counters{}, expected: nil},
		{name: "one sample", value: countersWithTtftSamples(100), expected: int64Pointer(100)},
		{name: "odd samples", value: countersWithTtftSamples(10, 100, 500), expected: int64Pointer(100)},
		{name: "even samples", value: countersWithTtftSamples(100, 200), expected: int64Pointer(150)},
		{name: "legacy aggregate without histogram", value: counters{ttftSumMs: 300, ttftCount: 2}, expected: nil},
		{name: "partial histogram coverage", value: counters{ttftCount: 3, ttftHistogram: histogramWithSamples(100, 200)}, expected: nil},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			actual := serviceStatusMedianTtft(tt.value)
			if tt.expected == nil {
				assert.Nil(t, actual)
				return
			}
			require.NotNil(t, actual)
			assert.Equal(t, *tt.expected, *actual)
		})
	}
}

func countersWithTtftSamples(values ...int64) counters {
	return counters{
		ttftCount:     int64(len(values)),
		ttftHistogram: histogramWithSamples(values...),
	}
}

func histogramWithSamples(values ...int64) [ttftHistogramBinCount]int64 {
	histogram := [ttftHistogramBinCount]int64{}
	for _, value := range values {
		addTtftHistogramSample(&histogram, value)
	}
	return histogram
}

func int64Pointer(value int64) *int64 {
	return &value
}

func TestServiceStatusCacheRateWeightsInputsAcrossBuckets(t *testing.T) {
	acc := newServiceStatusAccumulator(3)
	acc.add(0, counters{requestCount: 2, inputTokens: 200, cacheReadTokens: 70})
	var hot atomicBucket
	hot.add(Sample{Success: true, InputTokens: 800, CacheReadTokens: 30})
	hot.add(Sample{Success: false, InputTokens: 200, CacheReadTokens: 200})
	hot.add(Sample{Success: true, InputTokens: 20, CacheReadTokens: 30})
	acc.add(1, hot.snapshot())
	acc.add(2, counters{requestCount: 100})
	m := serviceStatusMetric("group", acc, nil, common.PublicDisplaySettings{Multiplier: 5}, "group")
	require.NotNil(t, m.CacheHitRate)
	require.Equal(t, 10.0, *m.CacheHitRate)
	require.Equal(t, 35.0, *m.Series[0].CacheHitRate)
	require.Equal(t, 3.75, *m.Series[1].CacheHitRate)
	require.Nil(t, m.Series[2].CacheHitRate)
	require.Equal(t, 0.0, *serviceStatusPercentage(100, 0))
}

func TestCacheHitRateVisibility(t *testing.T) {
	rate := 85.5
	metric := func() ServiceStatusMetric {
		return ServiceStatusMetric{CacheHitRate: &rate, SuccessRate: &rate, Series: []ServiceStatusPoint{{CacheHitRate: &rate, SuccessRate: &rate}}}
	}
	result := ServiceStatusResult{Overall: metric(), Groups: []ServiceStatusMetric{metric(), metric()}}
	for _, show := range []bool{true, false} {
		result.setCacheHitRateVisibility(show)
		require.Equal(t, show, result.ShowCacheHitRate)
		for _, m := range append(result.Groups, result.Overall) {
			require.Equal(t, show, m.CacheHitRate != nil)
			require.Equal(t, show, m.Series[0].CacheHitRate != nil)
			require.Equal(t, &rate, m.SuccessRate)
			require.Equal(t, &rate, m.Series[0].SuccessRate)
		}
	}
}

func TestGroupRoutingMatchesServiceStatusFinalSamples(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.GroupRoute{}, &model.RouteDelta{}))
	previous := model.DB
	model.DB = db
	group := t.Name()
	t.Cleanup(func() {
		db.Where("name = ?", group).Delete(&model.GroupRoute{})
		_, _ = model.RefreshRoutes()
		model.DB = previous
		hotBuckets.Range(func(k, v any) bool {
			if k.(bucketKey).group == group {
				hotBuckets.Delete(k)
			}
			return true
		})
	})
	raw, err := common.Marshal(model.RoutePolicy{Enabled: true, Window: 5, Minimum: 3, Latency: 500, Success: 65, Rules: []model.RouteRule{{ID: 7}}})
	require.NoError(t, err)
	require.NoError(t, db.Create(&model.GroupRoute{Name: group, Config: string(raw), Revision: "revision"}).Error)
	_, err = model.RefreshRoutes()
	require.NoError(t, err)
	start := time.Unix(123, 0)
	info := &relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{ChannelId: 7}, UsingGroup: group, OriginModelName: "chat", StartTime: start, IsStream: true, RetryIndex: 2}
	for _, sample := range []struct {
		ms int64
		ok bool
	}{{0, true}, {101, false}, {30000, true}} {
		info.FirstResponseTime = start.Add(time.Duration(sample.ms)*time.Millisecond + time.Microsecond)
		RecordRelaySample(info, Sample{Success: sample.ok})
	}
	_, err = model.RefreshRoutes()
	require.NoError(t, err)
	acc := newServiceStatusAccumulator(1)
	hotBuckets.Range(func(k, v any) bool {
		if k.(bucketKey).group == group {
			acc.add(0, v.(*atomicBucket).snapshot())
		}
		return true
	})
	metric := serviceStatusMetric(group, acc, []ServiceStatusPeriod{{BucketStart: 123}}, common.PublicDisplaySettings{Multiplier: 1}, "group")
	require.NotNil(t, metric.SuccessRate)
	require.NotNil(t, metric.MedianTtftMs)
	assert.Equal(t, 66.67, *metric.SuccessRate)
	assert.Equal(t, int64(125), *metric.MedianTtftMs)
	route := model.CurrentRoute(group)
	require.NotNil(t, route)
	for _, health := range []model.RouteHealth{route.Overall, route.Health[7]} {
		assert.Equal(t, int64(3), health.Users)
		assert.Equal(t, *metric.SuccessRate, health.Rate)
		assert.Equal(t, metric.MedianTtftMs, health.TTFT)
		assert.False(t, health.Bad)
	}
	// A non-streaming success contributes only to availability.
	info.IsStream = false
	RecordRelaySample(info, Sample{Success: true})
	route.Observe(7, true, true, 450, true)
	_, err = model.RefreshRoutes()
	require.NoError(t, err)
	mixed := model.CurrentRoute(group).Health[7]
	assert.Equal(t, 80.0, mixed.Rate)
	require.NotNil(t, mixed.TTFT)
	assert.Equal(t, int64(312), *mixed.TTFT)
}
