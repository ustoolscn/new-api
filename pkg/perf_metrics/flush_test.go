package perfmetrics

import (
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/availability"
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
	require.NoError(t, db.AutoMigrate(&model.PerfMetricTtftBin{}))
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
}
