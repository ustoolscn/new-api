package perfmetrics

import (
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/availability"
	"github.com/QuantumNous/new-api/setting/config"
	"github.com/QuantumNous/new-api/setting/perf_metrics_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestFlushPersistsCurrentBucketExactlyOnce(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	conn, err := db.DB()
	require.NoError(t, err)
	defer conn.Close()
	require.NoError(t, db.AutoMigrate(&model.PerfMetric{}))
	old := model.DB
	model.DB = db
	defer func() { model.DB = old }()
	k := bucketKey{model: "test", group: "test", bucketTs: bucketStart(time.Now().Unix())}
	b := &atomicBucket{}
	hotBuckets.Store(k, b)
	defer hotBuckets.Delete(k)
	sample := Sample{Success: true, InputTokens: 100, CacheReadTokens: 35, HasTtft: true, TtftMs: 123}
	b.add(sample)
	// Missing histogram table forces a rollback after the counter upsert.
	Flush()
	require.Equal(t, int64(1), b.snapshot().requestCount)
	require.Equal(t, int64(1), availability.SampleCount(b.snapshot().ttftHistogram))
	require.Equal(t, frequencies{123: 1}, b.snapshot().timings)
	require.NoError(t, db.AutoMigrate(&model.PerfMetricTtftBin{}, &model.PerfMetricDistribution{}))
	Flush()
	require.Zero(t, b.snapshot().requestCount)
	b.add(sample)
	b.add(Sample{})
	Flush()
	Flush()
	var rows []model.PerfMetric
	require.NoError(t, db.Find(&rows).Error)
	require.Len(t, rows, 1)
	assert.Equal(t, int64(3), rows[0].RequestCount)
	assert.Equal(t, int64(2), rows[0].SuccessCount)
	require.Equal(t, int64(200), rows[0].InputTokens)
	require.Equal(t, int64(70), rows[0].CacheReadTokens)
	var bins []model.PerfMetricTtftBin
	require.NoError(t, db.Find(&bins).Error)
	require.Len(t, bins, 1)
	assert.Equal(t, int64(2), bins[0].SampleCount)
}

func TestConcurrentDrainKeepsSamplesWhole(t *testing.T) {
	var b atomicBucket
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		for i := 0; i < 10000; i++ {
			b.add(Sample{Success: true, HasTtft: true, TtftMs: 100})
		}
	}()
	var total counters
	for i := 0; i < 1000; i++ {
		v := b.drain()
		assert.Equal(t, v.requestCount, v.successCount)
		assert.Equal(t, v.requestCount, availability.SampleCount(v.ttftHistogram))
		mergeCounterValues(&total, v)
	}
	wg.Wait()
	mergeCounterValues(&total, b.drain())
	assert.Equal(t, int64(10000), total.requestCount)
	assert.EqualValues(t, 10000, total.timings[100])
}

func TestStatusPercentilesSurviveFlushAndCombineWithHotRequests(t *testing.T) {
	previous := ratio_setting.GroupRatio2JSONString()
	t.Cleanup(func() { require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(previous)) })
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"primary":1}`))
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.PerfMetric{}, &model.PerfMetricTtftBin{}, &model.PerfMetricDistribution{}))
	oldDB := model.DB
	model.DB = db
	settings := config.GlobalConfig.Get("perf_metrics_setting").(*perf_metrics_setting.PerfMetricsSetting)
	original := *settings
	settings.ShowCacheHitRate = true
	ts := time.Now().Add(-2 * time.Hour).Truncate(time.Hour).Unix()
	key := bucketKey{model: "m", group: "primary", bucketTs: ts}
	b := &atomicBucket{}
	hotBuckets.Store(key, b)
	t.Cleanup(func() {
		hotBuckets.Delete(key)
		*settings = original
		model.DB = oldDB
		conn, _ := db.DB()
		conn.Close()
	})
	add := func(ms, read int64) {
		b.add(Sample{Success: true, HasTtft: true, TtftMs: ms, InputTokens: 100, CacheReadTokens: read})
	}
	add(1511, 49)
	add(1512, 50)
	Flush()
	for i := int64(3); i <= 10; i++ {
		add(1510+i, 90)
	}
	Flush()
	add(1521, 91)
	add(1522, 92)
	// Archived measurements and unflushed traffic must never bring back
	// a removed group, even when it dwarfs the visible group's traffic.
	removed := bucketKey{model: "m", group: "retired", bucketTs: ts}
	obsolete := &atomicBucket{}
	obsolete.add(Sample{Success: false, HasTtft: true, TtftMs: 42000})
	hotBuckets.Store(removed, obsolete)
	t.Cleanup(func() { hotBuckets.Delete(removed) })
	require.NoError(t, model.FlushPerfMetric(&model.PerfMetric{
		ModelName: "m", Group: "retired", BucketTs: ts, RequestCount: 500, SuccessCount: 0, TtftCount: 500,
	}, []model.PerfMetricTtftBin{{ModelName: "m", Group: "retired", BucketTs: ts, BinIndex: availability.BinIndex(42000), SampleCount: 500}},
		model.PerfMetricDistribution{Timings: frequencies{42000: 500}.encode(), CacheRates: frequencies{5000: 500}.encode()}))
	check := func(granularity string, show bool) {
		settings.ShowCacheHitRate = show
		result, err := QueryServiceStatus(granularity, 0)
		require.NoError(t, err)
		require.Len(t, result.Groups, 1)
		require.Equal(t, "primary", result.Groups[0].Name)
		require.Equal(t, 1, result.GroupsTotal)
		require.Equal(t, result.Groups[0].RequestCount, result.Overall.RequestCount)
		for _, m := range []ServiceStatusMetric{result.Overall, result.Groups[0]} {
			require.EqualValues(t, 1519, *m.P75TtftMs)
			if show {
				require.Equal(t, 90.0, *m.CacheHitRate)
			} else {
				require.Nil(t, m.CacheHitRate)
			}
			points := 0
			for _, point := range m.Series {
				if point.P75TtftMs == nil {
					require.Nil(t, point.CacheHitRate)
					continue
				}
				points++
				require.EqualValues(t, 1519, *point.P75TtftMs)
				if show {
					require.Equal(t, 90.0, *point.CacheHitRate)
				} else {
					require.Nil(t, point.CacheHitRate)
				}
			}
			require.Equal(t, 1, points)
		}
	}
	check("hour", true)
	check("day", false)
	Flush()
	check("day", true)
	// Another model and an earlier day with much higher volume must dominate
	// the whole-period ranks without changing today's point.
	prior := time.Unix(ts, 0).AddDate(0, 0, -60).Unix()
	require.NoError(t, model.FlushPerfMetric(&model.PerfMetric{ModelName: "other", Group: key.group, BucketTs: prior, RequestCount: 200, SuccessCount: 200, TtftCount: 200}, nil, model.PerfMetricDistribution{
		Timings: frequencies{999: 200}.encode(), CacheRates: frequencies{9750: 200}.encode(),
	}))
	daily, err := QueryServiceStatus("day", 0)
	require.NoError(t, err)
	require.Len(t, daily.Groups, 1)
	for _, m := range []ServiceStatusMetric{daily.Overall, daily.Groups[0]} {
		require.EqualValues(t, 999, *m.P75TtftMs)
		require.Equal(t, 97.5, *m.CacheHitRate)
		var values []int64
		for _, point := range m.Series {
			if point.P75TtftMs != nil {
				values = append(values, *point.P75TtftMs)
			}
		}
		require.Equal(t, []int64{999, 1519}, values)
	}
	require.NoError(t, model.DeletePerfMetricsBefore(ts+1))
	var remaining int64
	require.NoError(t, db.Model(&model.PerfMetricDistribution{}).Count(&remaining).Error)
	require.Zero(t, remaining)
}

func TestDistributionRoundTrip(t *testing.T) {
	f := frequencies{0: 1, 1511: 5000, 1593: 2, 1234567: 99}
	got, err := decodeFrequencies(f.encode())
	require.NoError(t, err)
	require.Equal(t, f, got)
	_, err = decodeFrequencies([]byte{0x80})
	require.Error(t, err)
}
