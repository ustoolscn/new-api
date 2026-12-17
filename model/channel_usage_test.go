package model

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func resetQuotaDataCacheForTest(t *testing.T) {
	t.Helper()
	CacheQuotaDataLock.Lock()
	oldCache := CacheQuotaData
	CacheQuotaData = make(map[string]*QuotaData)
	CacheQuotaDataLock.Unlock()
	t.Cleanup(func() {
		CacheQuotaDataLock.Lock()
		CacheQuotaData = oldCache
		CacheQuotaDataLock.Unlock()
	})
}

func TestGetChannelUsageReportAggregatesDBAndCacheAndRespectsHalfOpenRange(t *testing.T) {
	truncateTables(t)
	resetQuotaDataCacheForTest(t)

	tagA := "prod-openai"
	require.NoError(t, DB.Create(&[]Channel{
		{Id: 301, Name: "primary-openai", Key: "sk-1", UsedQuota: 99999, Tag: &tagA},
		{Id: 302, Name: "secondary-openai", Key: "sk-2", UsedQuota: 12345, Tag: &tagA},
	}).Error)

	const (
		hour0 = int64(1735689600) // 2025-01-01 00:00:00 UTC
		hour1 = hour0 + 3600
		hour2 = hour0 + 7200
		day1  = hour0 + 86400
	)

	require.NoError(t, DB.Create(&[]QuotaData{
		// In range for channel 301, hour0
		{UserID: 1, Username: "alice", ModelName: "gpt-4o", CreatedAt: hour0, ChannelID: 301, Quota: 1500000000, Count: 2, TokenUsed: 1200},
		{UserID: 2, Username: "bob", ModelName: "gpt-4o", CreatedAt: hour0, ChannelID: 301, Quota: 1500000000, Count: 3, TokenUsed: 800},
		{UserID: 1, Username: "alice", ModelName: "gpt-4o-mini", CreatedAt: hour1, ChannelID: 301, Quota: 500, Count: 4, TokenUsed: 600},
		// Other channel in same range (excluded from single channel report)
		{UserID: 1, Username: "alice", ModelName: "gpt-4o", CreatedAt: hour0, ChannelID: 302, Quota: 777, Count: 1, TokenUsed: 100},
		// Before start (excluded)
		{UserID: 1, Username: "alice", ModelName: "gpt-4o", CreatedAt: hour0 - 3600, ChannelID: 301, Quota: 999, Count: 5, TokenUsed: 500},
		// Equal to end (exclusive)
		{UserID: 1, Username: "alice", ModelName: "gpt-4o", CreatedAt: day1, ChannelID: 301, Quota: 888, Count: 6, TokenUsed: 600},
	}).Error)

	// Add unflushed in-memory cache records for channel 301
	LogQuotaData(QuotaDataLogParams{
		UserID:    3,
		Username:  "carol",
		ModelName: "gpt-4o",
		CreatedAt: hour1 + 123, // aligns to hour1
		ChannelID: 301,
		Quota:     250,
		TokenUsed: 300,
	})
	LogQuotaData(QuotaDataLogParams{
		UserID:    3,
		Username:  "carol",
		ModelName: "o3-mini",
		CreatedAt: hour2 + 45, // aligns to hour2
		ChannelID: 301,
		Quota:     100,
		TokenUsed: 50,
	})
	// Cached record outside [hour0, day1) should be ignored
	LogQuotaData(QuotaDataLogParams{
		UserID:    3,
		Username:  "carol",
		ModelName: "o3-mini",
		CreatedAt: day1 + 10,
		ChannelID: 301,
		Quota:     555,
		TokenUsed: 55,
	})

	report, err := GetChannelUsageReport(301, hour0, day1)
	require.NoError(t, err)
	assert.Equal(t, ChannelUsageScopeChannel, report.Scope)
	assert.Equal(t, 301, report.ChannelID)
	assert.Equal(t, "primary-openai", report.ChannelName)
	assert.Equal(t, 1, report.ChannelCount)
	assert.Equal(t, int64(99999), report.LifetimeUsedQuota)
	assert.Equal(t, int64(3000000850), report.TotalQuota)
	assert.Equal(t, int64(11), report.TotalRequests)
	assert.Equal(t, int64(2950), report.TotalTokens)
	assert.Equal(t, []ChannelUsageBucket{
		{Timestamp: hour0, Quota: 3000000000, RequestCount: 5, TokenUsed: 2000},
		{Timestamp: hour1, Quota: 750, RequestCount: 5, TokenUsed: 900},
		{Timestamp: hour2, Quota: 100, RequestCount: 1, TokenUsed: 50},
	}, report.HourlyBuckets)
	assert.Equal(t, []ChannelModelUsage{
		{ModelName: "gpt-4o", Quota: 3000000250, RequestCount: 6, TokenUsed: 2300},
		{ModelName: "gpt-4o-mini", Quota: 500, RequestCount: 4, TokenUsed: 600},
		{ModelName: "o3-mini", Quota: 100, RequestCount: 1, TokenUsed: 50},
	}, report.Models)
	assert.Nil(t, report.Channels)
}

func TestGetTagChannelUsageReportAggregatesChannelsAndIncludesZeroUsageMembers(t *testing.T) {
	truncateTables(t)
	resetQuotaDataCacheForTest(t)

	tagA := "claude-pool"
	tagB := "other-pool"
	require.NoError(t, DB.Create(&[]Channel{
		{Id: 401, Name: "claude-a", Key: "sk-a", UsedQuota: 1000, Tag: &tagA},
		{Id: 402, Name: "claude-b", Key: "sk-b", UsedQuota: 2000, Tag: &tagA},
		{Id: 403, Name: "claude-idle", Key: "sk-c", UsedQuota: 300, Tag: &tagA},
		{Id: 404, Name: "other-ch", Key: "sk-d", UsedQuota: 5000, Tag: &tagB},
	}).Error)

	const (
		hour0 = int64(1735689600)
		hour1 = hour0 + 3600
		day1  = hour0 + 86400
	)
	require.NoError(t, DB.Create(&[]QuotaData{
		{UserID: 1, ModelName: "claude-sonnet", CreatedAt: hour0, ChannelID: 401, Quota: 400, Count: 2, TokenUsed: 1000},
		{UserID: 1, ModelName: "claude-opus", CreatedAt: hour0, ChannelID: 402, Quota: 900, Count: 3, TokenUsed: 2500},
		{UserID: 1, ModelName: "claude-sonnet", CreatedAt: hour1, ChannelID: 402, Quota: 300, Count: 1, TokenUsed: 500},
		{UserID: 1, ModelName: "claude-opus", CreatedAt: hour0, ChannelID: 404, Quota: 9999, Count: 9, TokenUsed: 9999},
	}).Error)

	// Unflushed cache for channel 401
	LogQuotaData(QuotaDataLogParams{
		UserID:    2,
		ModelName: "claude-sonnet",
		CreatedAt: hour1 + 30,
		ChannelID: 401,
		Quota:     200,
		TokenUsed: 400,
	})

	report, err := GetTagChannelUsageReport(tagA, hour0, day1)
	require.NoError(t, err)
	assert.Equal(t, ChannelUsageScopeTag, report.Scope)
	assert.Equal(t, tagA, report.Tag)
	assert.Equal(t, 3, report.ChannelCount)
	assert.Equal(t, int64(3300), report.LifetimeUsedQuota)
	assert.Equal(t, int64(1800), report.TotalQuota)
	assert.Equal(t, int64(7), report.TotalRequests)
	assert.Equal(t, int64(4400), report.TotalTokens)
	assert.Equal(t, []ChannelUsageBucket{
		{Timestamp: hour0, Quota: 1300, RequestCount: 5, TokenUsed: 3500},
		{Timestamp: hour1, Quota: 500, RequestCount: 2, TokenUsed: 900},
	}, report.HourlyBuckets)
	assert.Equal(t, []ChannelModelUsage{
		{ModelName: "claude-sonnet", Quota: 900, RequestCount: 4, TokenUsed: 1900},
		{ModelName: "claude-opus", Quota: 900, RequestCount: 3, TokenUsed: 2500},
	}, report.Models)
	assert.Equal(t, []ChannelUsageChannelSummary{
		{ChannelID: 402, ChannelName: "claude-b", Quota: 1200, RequestCount: 4, TokenUsed: 3000},
		{ChannelID: 401, ChannelName: "claude-a", Quota: 600, RequestCount: 3, TokenUsed: 1400},
		{ChannelID: 403, ChannelName: "claude-idle", Quota: 0, RequestCount: 0, TokenUsed: 0},
	}, report.Channels)

	// Non-existent tag returns empty zero report
	emptyReport, err := GetTagChannelUsageReport("missing-tag", hour0, day1)
	require.NoError(t, err)
	assert.Equal(t, 0, emptyReport.ChannelCount)
	assert.Equal(t, int64(0), emptyReport.TotalQuota)
	assert.Empty(t, emptyReport.HourlyBuckets)
	assert.Empty(t, emptyReport.Models)
	assert.Empty(t, emptyReport.Channels)
}

func TestChannelUsageValidationErrors(t *testing.T) {
	truncateTables(t)
	resetQuotaDataCacheForTest(t)

	_, err := GetChannelUsageReport(0, 1000, 2000)
	require.Error(t, err)

	_, err = GetChannelUsageReport(99999, 1000, 2000)
	require.EqualError(t, err, "channel not found")

	_, err = GetTagChannelUsageReport("   ", 1000, 2000)
	require.EqualError(t, err, "tag is required")

	for _, tt := range []struct {
		name  string
		start int64
		end   int64
	}{
		{"zero start", 0, 2000},
		{"negative start", -10, 2000},
		{"equal start and end", 2000, 2000},
		{"reversed", 3000, 2000},
		{"over 366 days", 1000, 1000 + MaxChannelUsageRangeSeconds + 1},
	} {
		t.Run(tt.name, func(t *testing.T) {
			require.Error(t, ValidateChannelUsageRange(tt.start, tt.end))
		})
	}
}

func TestChannelUsageMarginSnapshots(t *testing.T) {
	truncateTables(t)
	resetQuotaDataCacheForTest(t)
	old := channelCosts.Load()
	t.Cleanup(func() { channelCosts.Store(old) })
	tag := "margins"
	require.NoError(t, DB.Create(&Channel{Id: 601, Name: "A", Key: "mock", Tag: &tag}).Error)
	const hour = int64(1735689600)
	record := func(cost float64, group string, quota int, test bool) {
		channelCosts.Store(&channelCostTable{"pro": {601: cost}})
		m := channelMargin(group, 601, quota, map[string]any{"group_ratio": 1.5}, test)
		LogQuotaData(QuotaDataLogParams{ChannelID: 601, UseGroup: group, CreatedAt: hour, ModelName: "img", Quota: quota, Margin: m})
	}
	record(0.3, "pro", 150, false)
	record(0.3, "other", 700, false)
	SaveQuotaDataCache()
	record(0.6, "pro", 150, true)
	SaveQuotaDataCache()
	record(1.8, "pro", 150, false)
	report, err := GetTagChannelUsageReport(tag, hour, hour+3600)
	require.NoError(t, err)
	want := ChannelMargin{CostedCount: 3, CostedQuota: 300, CostQuota: 270}
	require.Equal(t, int64(4), report.TotalRequests)
	require.Equal(t, want, report.ChannelMargin)
	require.Equal(t, want, report.Models[0].ChannelMargin)
	require.Equal(t, want, report.Channels[0].ChannelMargin)
	require.Equal(t, want, report.HourlyBuckets[0].ChannelMargin)
	SaveQuotaDataCache()
	single, err := GetChannelUsageReport(601, hour, hour+3600)
	require.NoError(t, err)
	require.Equal(t, want, single.ChannelMargin)
}
