package perfmetrics

import (
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestNormalizeServiceStatusGranularityDefaultsToHour(t *testing.T) {
	assert.Equal(t, ServiceStatusGranularityHour, normalizeServiceStatusGranularity(""))
	assert.Equal(t, ServiceStatusGranularityHour, normalizeServiceStatusGranularity("invalid"))
	assert.Equal(t, ServiceStatusGranularityDay, normalizeServiceStatusGranularity("DAY"))
}

func TestServiceStatusPointExposesP50AndP75SeparatelyFromLegacyMedian(t *testing.T) {
	payload, err := common.Marshal(ServiceStatusPoint{
		RequestCount: 1,
		SuccessCount: 1,
		MedianTtftMs: int64Pointer(100), P50TtftMs: int64Pointer(101), P75TtftMs: int64Pointer(123),
	})
	require.NoError(t, err)
	assert.JSONEq(t, `{"request_count":1,"success_count":1,"success_rate":null,"cache_hit_rate":null,"median_ttft_ms":100,"p50_ttft_ms":101,"p75_ttft_ms":123}`, string(payload))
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

func TestServiceStatusCacheP10FiltersBeforeRankingRequests(t *testing.T) {
	acc := newServiceStatusAccumulator(3)
	acc.add(0, counters{requestCount: 2, inputTokens: 200, cacheReadTokens: 70})
	var hot atomicBucket
	hot.add(Sample{Success: true, InputTokens: 800, CacheReadTokens: 30})
	hot.add(Sample{Success: false, InputTokens: 200, CacheReadTokens: 200})
	hot.add(Sample{Success: true, InputTokens: 20, CacheReadTokens: 30})
	hot.add(Sample{Success: true, InputTokens: 101, CacheReadTokens: 50})
	hot.add(Sample{Success: true, InputTokens: 100, CacheReadTokens: 51, CacheUnavailable: true})
	hot.add(Sample{Success: true, InputTokens: 100, CacheReadTokens: 50})
	hot.add(Sample{Success: true, InputTokens: 100000, CacheReadTokens: 96000})
	acc.add(1, hot.snapshot())
	acc.add(2, counters{requestCount: 100, cacheRates: frequencies{9300: 100}})
	m := serviceStatusMetric("group", acc, nil, common.PublicDisplaySettings{Multiplier: 5}, "group")
	require.NotNil(t, m.CacheHitRate)
	require.Equal(t, 93.0, *m.CacheHitRate)
	require.Nil(t, m.Series[0].CacheHitRate)
	require.Equal(t, 50.0, *m.Series[1].CacheHitRate)
	require.Equal(t, 93.0, *m.Series[2].CacheHitRate)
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

func TestServiceStatusConfiguredPercentiles(t *testing.T) {
	acc := newServiceStatusAccumulatorWithPercentiles(1, 90, 50)
	acc.add(0, counters{
		requestCount: 10,
		successCount: 10,
		timings: frequencies{
			100: 5,
			200: 4,
			900: 1,
		},
		cacheRates: frequencies{
			5500: 4,
			8000: 6,
		},
	})
	metric := serviceStatusMetric("group-a", acc, nil, common.PublicDisplaySettings{}, "group")
	require.NotNil(t, metric.TtftMs)
	assert.Equal(t, int64(200), *metric.TtftMs)
	require.NotNil(t, metric.P50TtftMs)
	assert.Equal(t, int64(150), *metric.P50TtftMs)
	require.NotNil(t, metric.CacheHitRate)
	assert.Equal(t, 80.0, *metric.CacheHitRate)
}

func groupRoutingFixture(t *testing.T) string {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.GroupRoute{}, &model.RouteChannelSettings{}, &model.RouteDelta{}, &model.Channel{}, &model.Ability{}))
	previous := model.DB
	model.DB = db
	group := t.Name()
	require.NoError(t, db.Create(&model.Channel{Id: 7, Status: common.ChannelStatusEnabled}).Error)
	require.NoError(t, db.Create(&model.Ability{ChannelId: 7, Group: group, Model: "chat", Enabled: true}).Error)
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
	return group
}

func TestRoutingMedianAndPublicRequestP75(t *testing.T) {
	group := groupRoutingFixture(t)
	start := time.Unix(123, 0)
	info := &relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{ChannelId: 7}, UsingGroup: group, OriginModelName: "chat", StartTime: start, IsStream: true, RetryIndex: 2}
	for _, sample := range []struct {
		ms int64
		ok bool
	}{{0, true}, {101, false}, {30000, true}} {
		info.FirstResponseTime = start.Add(time.Duration(sample.ms) * time.Millisecond)
		RecordRelaySample(info, Sample{Success: sample.ok})
	}
	_, err := model.RefreshRoutes()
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
	require.NotNil(t, metric.P50TtftMs)
	require.EqualValues(t, 101, *metric.P50TtftMs)
	require.EqualValues(t, 30000, *metric.P75TtftMs)
	route := model.CurrentRoute(group)
	require.NotNil(t, route)
	for _, health := range []model.RouteHealth{route.Overall, route.Health[7]} {
		assert.Equal(t, int64(3), health.Users)
		assert.Equal(t, *metric.SuccessRate, health.Rate)
		assert.EqualValues(t, 101, *health.TTFT)
		assert.False(t, health.LatencyBad)
	}
	// A non-streaming success contributes only to availability.
	info.IsStream = false
	RecordRelaySample(info, Sample{Success: true})
	route.Observe(7, true, true, 450, true)
	_, err = model.RefreshRoutes()
	require.NoError(t, err)
	mixed := model.CurrentRoute(group).Health[7]
	assert.Equal(t, 80.0, mixed.Rate)
	assert.EqualValues(t, 5, mixed.RateTotal)
	assert.EqualValues(t, 4, mixed.RatePassed)
	assert.EqualValues(t, 4, mixed.Users)
	assert.EqualValues(t, 5, mixed.LongTotal)
	assert.EqualValues(t, 4, mixed.LongPassed)
	// Public status still describes the four user requests only.
	after := newServiceStatusAccumulator(1)
	hotBuckets.Range(func(k, v any) bool {
		if k.(bucketKey).group == group {
			after.add(0, v.(*atomicBucket).snapshot())
		}
		return true
	})
	public := serviceStatusMetric(group, after, []ServiceStatusPeriod{{BucketStart: 123}}, common.PublicDisplaySettings{Multiplier: 1}, "group")
	require.NotNil(t, public.SuccessRate)
	assert.Equal(t, 75.0, *public.SuccessRate)
	assert.EqualValues(t, 1, mixed.ProbePassed)
	require.NotNil(t, mixed.TTFT)
	// Timed probe (450ms) is included in routing P50 alongside {0, 101, 30000} => median (101+450)/2 = 275.
	assert.Equal(t, int64(275), *mixed.TTFT)
}

func TestRouteCacheUsesOriginalReadsPerRequestWithoutChangingPublicUsage(t *testing.T) {
	group := groupRoutingFixture(t)
	info := &relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{ChannelId: 7}, UsingGroup: group, OriginModelName: "chat", StartTime: time.Now(), UserId: 301, TokenId: 11}
	info.UsageAdjustment = &dto.UsageAdjustmentAudit{Status: "applied", Records: map[string]dto.UsageAdjustmentRecord{
		"openai_responses": {Original: dto.MeteredTokens{Input: 1000, CacheRead: 900}, Adjusted: dto.MeteredTokens{Input: 1000, CacheRead: 855}},
	}}
	RecordRelaySample(info, Sample{Success: true, InputTokens: 1000, CacheReadTokens: 855})
	info.TokenId = 12
	info.UsageAdjustment = nil
	RecordRelaySample(info, Sample{Success: true, InputTokens: 500}) // same account, real zero
	info.UserId = 302
	RecordRelaySample(info, Sample{Success: true, InputTokens: 100, CacheReadTokens: 90})
	RecordRelaySample(info, Sample{Success: true, InputTokens: 1000, CacheUnavailable: true})
	info.UserId = 303
	RecordRelaySample(info, Sample{Success: false, InputTokens: 1000, CacheReadTokens: 1000})
	info.IsChannelTest = true
	RecordRelaySample(info, Sample{Success: true, InputTokens: 1000000, CacheReadTokens: 1000000})
	_, err := model.RefreshRoutes()
	require.NoError(t, err)
	state := model.CurrentRoute(group)
	require.NotNil(t, state)
	h := state.Health[7]
	require.NotNil(t, h.CacheHitRate)
	assert.Equal(t, 90.0, *h.CacheHitRate) // The zero-read request is excluded before ranking.
	assert.EqualValues(t, 1, h.CacheIgnored)
	assert.EqualValues(t, 2, h.CacheSamples)
	assert.EqualValues(t, 5, h.Users)
	assert.EqualValues(t, 4, h.Passed)
	assert.EqualValues(t, 990, h.CacheReadTokens)
	assert.EqualValues(t, 1100, h.InputTokens)
	var public counters
	hotBuckets.Range(func(k, v any) bool {
		if k.(bucketKey).group == group {
			mergeCounterValues(&public, v.(*atomicBucket).snapshot())
		}
		return true
	})
	require.Equal(t, *h.CacheHitRate, *public.cacheRates.cacheP10())
	assert.EqualValues(t, 945, public.cacheReadTokens)
	assert.EqualValues(t, 2600, public.inputTokens)
}

func TestRouteSkipsUnreliableCacheAudit(t *testing.T) {
	sample := Sample{Success: true, InputTokens: 100, CacheReadTokens: 50}
	audit := &dto.UsageAdjustmentAudit{Status: "no_upstream_usage"}
	info := &relaycommon.RelayInfo{UserId: 10, UsageAdjustment: audit}
	_, ok := sample.upstreamCacheRead(info)
	assert.False(t, ok)
	audit.Status = "applied"
	audit.Records = map[string]dto.UsageAdjustmentRecord{
		"unmatched": {Adjusted: dto.MeteredTokens{Input: 200, CacheRead: 50}},
	}
	_, ok = sample.upstreamCacheRead(info)
	assert.False(t, ok)
	audit.Records["a"] = dto.UsageAdjustmentRecord{Original: dto.MeteredTokens{Input: 100, CacheRead: 75}, Adjusted: dto.MeteredTokens{Input: 100, CacheRead: 50}}
	read, ok := sample.upstreamCacheRead(info)
	assert.True(t, ok)
	assert.EqualValues(t, 75, read)
	audit.Records["b"] = dto.UsageAdjustmentRecord{Original: dto.MeteredTokens{Input: 100, CacheRead: 80}, Adjusted: dto.MeteredTokens{Input: 100, CacheRead: 50}}
	_, ok = sample.upstreamCacheRead(info)
	assert.False(t, ok, "conflicting matches must not depend on map order")
}

func TestRoutingRequestPercentiles(t *testing.T) {
	group := groupRoutingFixture(t)
	start := time.Now().Add(-time.Minute)
	info := &relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{ChannelId: 7}, UsingGroup: group, OriginModelName: "chat", StartTime: start, IsStream: true}
	record := func(id int, ms int64, sample Sample) {
		info.UserId = id
		info.FirstResponseTime = start.Add(time.Duration(ms)*time.Millisecond + time.Microsecond)
		RecordRelaySample(info, sample)
	}
	// Eleven eligible cache requests. P10 is the second rate.
	for id := 1; id <= 11; id++ {
		info.IsStream = id <= 8
		record(id, int64(id*50), Sample{Success: true, InputTokens: 100, CacheReadTokens: int64(50 + (id-1)*5)})
	}
	info.IsStream = true
	missing := Sample{Success: true, InputTokens: 100, CacheUnavailable: true}
	record(9, 501, missing)
	require.NoError(t, model.FlushRoutes())
	info.OriginModelName = "other"
	record(9, 506, missing)
	// Every request from the tenth user has the same weight as any other.
	for i := 0; i < 32; i++ {
		record(10, 9100, missing)
	}
	record(0, 9999, missing)
	model.CurrentRoute(group).Observe(7, true, true, 10000, true)
	_, err := model.RefreshRoutes()
	require.NoError(t, err)
	state := model.CurrentRoute(group)
	for _, h := range []model.RouteHealth{state.Health[7], state.Overall} {
		require.NotNil(t, h.TTFT)
		// Includes the timed probe observed at 10000ms alongside 43 user samples.
		assert.Equal(t, 44, h.TTFTSamples)
		assert.EqualValues(t, 9100, *h.TTFT)
		require.NotNil(t, h.CacheHitRate)
		assert.EqualValues(t, 11, h.CacheSamples)
		assert.Equal(t, 55.0, *h.CacheHitRate)
	}
	assert.True(t, state.Health[7].LatencyBad)
}

func TestRequestP75IgnoresSingleSlowOutlier(t *testing.T) {
	var b atomicBucket
	for _, ms := range []int64{7488, 5806, 5180, 36999, 7337, 6913, 4936, 9091, 6375} {
		b.add(Sample{Success: true, HasTtft: true, TtftMs: ms})
	}
	acc := newServiceStatusAccumulator(1)
	acc.add(0, b.snapshot())
	m := serviceStatusMetric("group", acc, nil, common.PublicDisplaySettings{Multiplier: 1}, "group")
	require.EqualValues(t, 6913, *m.P50TtftMs)
	require.EqualValues(t, 6913, *m.Series[0].P50TtftMs)
	require.EqualValues(t, 7488, *m.P75TtftMs)
	require.EqualValues(t, 7488, *m.Series[0].P75TtftMs)
}

func TestRetryHasIndependentChannelClocksAndOnePublicOutcome(t *testing.T) {
	group := groupRoutingFixture(t)
	info := &relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{ChannelId: 7}, UsingGroup: group, OriginModelName: "chat", StartTime: time.Now().Add(-61 * time.Second), IsStream: true}
	info.BeginAttempt()
	info.AttemptStart = info.StartTime
	RecordFailedAttempt(info, 7)
	info.ChannelId = 8
	info.BeginAttempt()
	info.AttemptStart = info.StartTime.Add(57 * time.Second)
	info.FirstResponseTime = info.StartTime.Add(61 * time.Second)
	RecordRelaySample(info, Sample{Success: true})
	info.ChannelId = 7
	info.BeginAttempt()
	RecordFailedAttempt(info, 7)
	RecordFinalFailure(info)
	require.NoError(t, model.FlushRoutes())
	var rows []model.RouteDelta
	require.NoError(t, model.DB.Find(&rows).Error)
	var failed, ok int64
	for _, row := range rows {
		if row.ChannelID == 7 {
			failed += row.Requests
			require.Zero(t, row.Passed)
			require.Zero(t, row.Timed)
		}
		if row.ChannelID == 8 {
			ok += row.Passed
			var samples []model.RouteSample
			require.NoError(t, common.UnmarshalJsonStr(row.SampleData, &samples))
			require.EqualValues(t, 4000, *samples[0].TTFT)
		}
	}
	require.EqualValues(t, 2, failed)
	require.EqualValues(t, 1, ok)
	acc := newServiceStatusAccumulator(1)
	hotBuckets.Range(func(k, v any) bool {
		if k.(bucketKey).group == group {
			acc.add(0, v.(*atomicBucket).snapshot())
		}
		return true
	})
	m := serviceStatusMetric(group, acc, []ServiceStatusPeriod{{BucketStart: 123}}, common.PublicDisplaySettings{Multiplier: 1}, "group")
	require.EqualValues(t, 50, *m.SuccessRate)
	require.EqualValues(t, 61000, *m.P50TtftMs)
	require.EqualValues(t, 61000, *m.P75TtftMs)
}

func TestServiceStatusAndRouteMeasureFirstOutputNotStreamCreation(t *testing.T) {
	for name, event := range map[string]string{
		"tool":           `{"type":"response.function_call_arguments.delta","delta":"{"}`,
		"reasoning only": `{"type":"response.reasoning_summary_text.delta","delta":"step"}`,
	} {
		t.Run(name, func(t *testing.T) {
			group := groupRoutingFixture(t)
			info := &relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{ChannelId: 7}, UsingGroup: group, OriginModelName: "chat", IsStream: true, StartTime: time.Now()}
			info.ObserveStreamData(`{"type":"response.created"}`)
			_, timed := info.StreamTTFT()
			require.False(t, timed)
			info.ObserveStreamData(event)
			first := info.FirstResponseTime
			require.False(t, first.IsZero())
			info.StartTime = first.Add(-7143 * time.Millisecond)
			info.AttemptStart = first.Add(-4123 * time.Millisecond)
			info.ResponseEndTime = first.Add(53 * time.Millisecond)
			RecordRelaySample(info, Sample{Success: true})
			require.NoError(t, model.FlushRoutes())
			var row model.RouteDelta
			require.NoError(t, model.DB.Where("channel_id = ?", 7).First(&row).Error)
			var samples []model.RouteSample
			require.NoError(t, common.UnmarshalJsonStr(row.SampleData, &samples))
			require.Len(t, samples, 1)
			require.NotNil(t, samples[0].TTFT)
			require.NotNil(t, samples[0].Duration)
			assert.EqualValues(t, 4123, *samples[0].TTFT)
			assert.EqualValues(t, 4176, *samples[0].Duration)
			acc := newServiceStatusAccumulator(1)
			hotBuckets.Range(func(k, v any) bool {
				if k.(bucketKey).group == group {
					acc.add(0, v.(*atomicBucket).snapshot())
				}
				return true
			})
			m := serviceStatusMetric(group, acc, []ServiceStatusPeriod{{BucketStart: 123}}, common.PublicDisplaySettings{Multiplier: 1}, "group")
			require.NotNil(t, m.P50TtftMs)
			assert.EqualValues(t, 7143, *m.P50TtftMs)
		})
	}
}
