package gatewaymetrics

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/types"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestReportMergesRequestsAcrossRestartsWithoutDoubleCounting(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	old := model.DB
	model.DB = db
	t.Cleanup(func() { model.DB = old; _ = sqlDB.Close() })
	require.NoError(t, db.AutoMigrate(&model.GatewayMetricMinute{}))
	const now int64 = 1800000000
	first := newCollector("a", now-80)
	second := newCollector("b", now-20)
	first.record(now-80, Sample{Kind: Web, Status: 200, ElapsedMS: 100, HasFirstByte: true, FirstByteMS: 5, OutBytes: 400})
	first.record(now-31, Sample{Kind: API, Status: 200, ElapsedMS: 50, InBytes: 12, OutBytes: 45})
	for _, ms := range []int64{10, 20, 30, 40, 50, 60, 70, 80, 90} {
		first.record(now-12, Sample{Kind: Relay, Status: 200, ElapsedMS: ms, TTFTMS: ms / 2, HasTTFT: true, InBytes: 10, OutBytes: 100})
	}
	first.minuteLocked(now - 20).Resources.observe(common.SystemStatus{CPUAvailable: true, CPUUsage: 92.5, MemoryTotal: 1000, MemoryUsage: 25})
	first.minuteLocked(now - 10).Resources.observe(common.SystemStatus{CPUAvailable: true, CPUUsage: 0, Disk: common.DiskSpaceInfo{Total: 100}, DiskUsage: 13})
	second.minuteLocked(now - 8).Resources.observe(common.SystemStatus{CPUAvailable: true, CPUUsage: 75, MemoryTotal: 500, MemoryUsage: 67})
	first.inFlight.Store(3)
	require.NoError(t, first.flush(now-10))
	require.NoError(t, first.flush(now-9))
	second.record(now-9, Sample{Kind: Relay, Status: 200, ElapsedMS: 110, TTFTMS: 1, HasTTFT: true})
	second.record(now-7, Sample{Kind: Relay, Status: 200, ElapsedMS: 9999, Failure: &types.FailureEvidence{Source: types.FailureGateway, Reason: "stream_timeout"}})
	require.NoError(t, second.flush(now-6))
	second.record(now-5, Sample{Kind: Relay, Status: 502, Failure: &types.FailureEvidence{Source: types.FailureUpstream, Reason: "upstream_http", UpstreamStatus: 499}})
	second.record(now-4, Sample{Kind: Relay, Status: 499, Failure: &types.FailureEvidence{Source: types.FailureClient}})
	second.record(now-3, Sample{Kind: Relay, Status: 429})
	second.inFlight.Store(2)
	result, err := second.report(now-1, 15)
	require.NoError(t, err)
	assert.Equal(t, 2, result.Nodes)
	assert.EqualValues(t, 5, result.Active)
	full := result.Summary
	assert.EqualValues(t, 16, full.All.Requests)
	assert.EqualValues(t, 4, full.All.Errors)
	assert.EqualValues(t, 2, full.All.HTTP4xx)
	assert.EqualValues(t, 1, full.All.HTTP5xx)
	assert.EqualValues(t, 2, full.All.Status499)
	assert.EqualValues(t, 1, full.All.Client)
	assert.EqualValues(t, 1, full.All.Upstream)
	assert.EqualValues(t, 1, full.All.Gateway)
	assert.EqualValues(t, 1, full.All.Unknown)
	assert.EqualValues(t, 102, full.All.InBytes)
	assert.EqualValues(t, 1345, full.All.OutBytes)
	assert.EqualValues(t, 80, full.Seconds)
	require.NotNil(t, full.Relay.Duration)
	assert.EqualValues(t, 10, full.Relay.Duration.Samples)
	assert.EqualValues(t, 55, full.Relay.Duration.P50)
	assert.EqualValues(t, 80, full.Relay.Duration.P75)
	assert.EqualValues(t, 90, full.Relay.Duration.P90)
	require.NotNil(t, full.Relay.TTFT)
	assert.EqualValues(t, 40, full.Relay.TTFT.P90)
	require.NotNil(t, full.Web.FirstByte)
	assert.EqualValues(t, 5, full.Web.FirstByte.P50)
	assert.Nil(t, full.API.TTFT)
	require.Len(t, result.Trend, 2)
	assert.EqualValues(t, 1, result.Trend[0].All.Requests)
	assert.EqualValues(t, 15, result.Trend[1].All.Requests)
	assert.Nil(t, result.Trend[0].Resources.CPU)
	peak := result.Trend[1].Resources
	require.NotNil(t, peak.CPU)
	require.NotNil(t, peak.Memory)
	require.NotNil(t, peak.Disk)
	assert.Equal(t, 92.5, *peak.CPU)
	assert.Equal(t, 67.0, *peak.Memory)
	assert.Equal(t, 13.0, *peak.Disk)

	require.NoError(t, second.flush(now))
	restarted := newCollector("c", now+60)
	after, err := restarted.report(now+90, 60)
	require.NoError(t, err)
	assert.Equal(t, 1, after.Nodes)
	assert.Zero(t, after.Active)
	assert.Equal(t, full.All, after.Summary.All)
	assert.Equal(t, peak, after.Summary.Resources)
	long, err := restarted.report(now+90, 1440)
	require.NoError(t, err)
	assert.Equal(t, peak, long.Trend[len(long.Trend)-1].Resources)
	expired, err := restarted.report(now+16*60, 15)
	require.NoError(t, err)
	assert.Zero(t, expired.Summary.All.Requests)
	assert.Nil(t, expired.Summary.All.Duration)
	_, err = restarted.report(now, 0)
	require.Error(t, err)
}

func TestHistogramBoundsAndMissingData(t *testing.T) {
	var h histogram
	h.observe(-1)
	assert.Nil(t, h.summary())
	for _, ms := range []int64{0, 1, 127, 128, 500, 999, 3001, 60001, 1000000} {
		var one histogram
		one.observe(ms)
		p := one.summary()
		require.NotNil(t, p)
		assert.GreaterOrEqual(t, p.P50, ms)
		assert.LessOrEqual(t, float64(p.P90), float64(ms)*1.0157)
		assert.Equal(t, p.P75, p.P90)
	}
}
