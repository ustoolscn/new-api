package model

import (
	"errors"
	"sort"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

const (
	ChannelUsageScopeChannel = "channel"
	ChannelUsageScopeTag     = "tag"

	MaxChannelUsageRangeSeconds int64 = 366 * 24 * 60 * 60
	channelUsageIDChunkSize           = 500
)

type ChannelUsageBucket struct {
	ChannelMargin
	Timestamp    int64 `json:"timestamp"`
	Quota        int64 `json:"quota"`
	RequestCount int64 `json:"request_count"`
	TokenUsed    int64 `json:"token_used"`
}

type ChannelModelUsage struct {
	ChannelMargin
	ModelName    string `json:"model_name"`
	Quota        int64  `json:"quota"`
	RequestCount int64  `json:"request_count"`
	TokenUsed    int64  `json:"token_used"`
}

type ChannelUsageChannelSummary struct {
	ChannelMargin
	ChannelID    int    `json:"channel_id"`
	ChannelName  string `json:"channel_name"`
	Quota        int64  `json:"quota"`
	RequestCount int64  `json:"request_count"`
	TokenUsed    int64  `json:"token_used"`
}

type ChannelUsageReport struct {
	ChannelMargin
	Scope                     string                       `json:"scope"`
	ChannelID                 int                          `json:"channel_id,omitempty"`
	ChannelName               string                       `json:"channel_name,omitempty"`
	Tag                       string                       `json:"tag,omitempty"`
	ChannelCount              int                          `json:"channel_count"`
	LifetimeUsedQuota         int64                        `json:"lifetime_used_quota"`
	StartTimestamp            int64                        `json:"start_timestamp"`
	EndTimestamp              int64                        `json:"end_timestamp"`
	DataExportEnabled         bool                         `json:"data_export_enabled"`
	DataExportIntervalMinutes int                          `json:"data_export_interval_minutes"`
	TotalQuota                int64                        `json:"total_quota"`
	TotalRequests             int64                        `json:"total_requests"`
	TotalTokens               int64                        `json:"total_tokens"`
	HourlyBuckets             []ChannelUsageBucket         `json:"hourly_buckets"`
	Models                    []ChannelModelUsage          `json:"models"`
	Channels                  []ChannelUsageChannelSummary `json:"channels,omitempty"`
}

type channelUsageTarget struct {
	ID        int    `gorm:"column:id"`
	Name      string `gorm:"column:name"`
	UsedQuota int64  `gorm:"column:used_quota"`
}

func ValidateChannelUsageRange(startTimestamp, endTimestamp int64) error {
	if startTimestamp <= 0 || endTimestamp <= 0 {
		return errors.New("start_timestamp and end_timestamp must be positive")
	}
	if endTimestamp <= startTimestamp {
		return errors.New("end_timestamp must be greater than start_timestamp")
	}
	if endTimestamp-startTimestamp > MaxChannelUsageRangeSeconds {
		return errors.New("time range exceeds maximum allowed window of 366 days")
	}
	return nil
}

func GetChannelUsageReport(channelID int, startTimestamp, endTimestamp int64) (*ChannelUsageReport, error) {
	if channelID <= 0 {
		return nil, errors.New("invalid channel id")
	}
	if err := ValidateChannelUsageRange(startTimestamp, endTimestamp); err != nil {
		return nil, err
	}

	var target channelUsageTarget
	err := DB.Model(&Channel{}).
		Select("id, name, used_quota").
		Where("id = ?", channelID).
		First(&target).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, errors.New("channel not found")
		}
		return nil, err
	}

	report, err := aggregateChannelUsage([]channelUsageTarget{target}, startTimestamp, endTimestamp, false)
	if err != nil {
		return nil, err
	}
	report.Scope = ChannelUsageScopeChannel
	report.ChannelID = target.ID
	report.ChannelName = target.Name
	report.ChannelCount = 1
	report.LifetimeUsedQuota = target.UsedQuota
	return report, nil
}

func GetTagChannelUsageReport(tag string, startTimestamp, endTimestamp int64) (*ChannelUsageReport, error) {
	tag = strings.TrimSpace(tag)
	if tag == "" {
		return nil, errors.New("tag is required")
	}
	if err := ValidateChannelUsageRange(startTimestamp, endTimestamp); err != nil {
		return nil, err
	}

	var targets []channelUsageTarget
	if err := DB.Model(&Channel{}).
		Select("id, name, used_quota").
		Where("tag = ?", tag).
		Order("id ASC").
		Find(&targets).Error; err != nil {
		return nil, err
	}

	var lifetimeUsedQuota int64
	for _, target := range targets {
		lifetimeUsedQuota += target.UsedQuota
	}

	report, err := aggregateChannelUsage(targets, startTimestamp, endTimestamp, true)
	if err != nil {
		return nil, err
	}
	report.Scope = ChannelUsageScopeTag
	report.Tag = tag
	report.ChannelCount = len(targets)
	report.LifetimeUsedQuota = lifetimeUsedQuota
	return report, nil
}

func aggregateChannelUsage(targets []channelUsageTarget, startTimestamp, endTimestamp int64, includeChannels bool) (*ChannelUsageReport, error) {
	report := &ChannelUsageReport{
		StartTimestamp:            startTimestamp,
		EndTimestamp:              endTimestamp,
		DataExportEnabled:         common.DataExportEnabled,
		DataExportIntervalMinutes: common.DataExportInterval,
		HourlyBuckets:             make([]ChannelUsageBucket, 0),
		Models:                    make([]ChannelModelUsage, 0),
	}
	if includeChannels {
		report.Channels = make([]ChannelUsageChannelSummary, 0, len(targets))
	}
	if len(targets) == 0 {
		return report, nil
	}

	channelIDs := make([]int, 0, len(targets))
	channelIDSet := make(map[int]struct{}, len(targets))
	channelMap := make(map[int]*ChannelUsageChannelSummary, len(targets))
	for _, target := range targets {
		channelIDs = append(channelIDs, target.ID)
		channelIDSet[target.ID] = struct{}{}
		if includeChannels {
			channelMap[target.ID] = &ChannelUsageChannelSummary{
				ChannelID:   target.ID,
				ChannelName: target.Name,
			}
		}
	}

	hourlyMap := make(map[int64]*ChannelUsageBucket)
	modelMap := make(map[string]*ChannelModelUsage)

	for start := 0; start < len(channelIDs); start += channelUsageIDChunkSize {
		end := min(start+channelUsageIDChunkSize, len(channelIDs))
		chunk := channelIDs[start:end]

		var bucketRows []struct {
			ChannelMargin
			CreatedAt    int64 `gorm:"column:created_at"`
			Quota        int64 `gorm:"column:quota"`
			RequestCount int64 `gorm:"column:request_count"`
			TokenUsed    int64 `gorm:"column:token_used"`
		}
		if err := DB.Table("quota_data").
			Select("created_at, COALESCE(SUM(quota), 0) AS quota, COALESCE(SUM(count), 0) AS request_count, COALESCE(SUM(token_used), 0) AS token_used, COALESCE(SUM(costed_count),0) AS costed_count, COALESCE(SUM(costed_quota),0) AS costed_quota, COALESCE(SUM(cost_quota),0) AS cost_quota").
			Where("channel_id IN ? AND created_at >= ? AND created_at < ?", chunk, startTimestamp, endTimestamp).
			Group("created_at").
			Scan(&bucketRows).Error; err != nil {
			return nil, err
		}
		for _, row := range bucketRows {
			bucket := hourlyMap[row.CreatedAt]
			if bucket == nil {
				bucket = &ChannelUsageBucket{Timestamp: row.CreatedAt}
				hourlyMap[row.CreatedAt] = bucket
			}
			bucket.ChannelMargin.add(row.ChannelMargin)
			bucket.Quota += row.Quota
			bucket.RequestCount += row.RequestCount
			bucket.TokenUsed += row.TokenUsed
		}

		var modelRows []struct {
			ChannelMargin
			ModelName    string `gorm:"column:model_name"`
			Quota        int64  `gorm:"column:quota"`
			RequestCount int64  `gorm:"column:request_count"`
			TokenUsed    int64  `gorm:"column:token_used"`
		}
		if err := DB.Table("quota_data").
			Select("model_name, COALESCE(SUM(quota), 0) AS quota, COALESCE(SUM(count), 0) AS request_count, COALESCE(SUM(token_used), 0) AS token_used, COALESCE(SUM(costed_count),0) AS costed_count, COALESCE(SUM(costed_quota),0) AS costed_quota, COALESCE(SUM(cost_quota),0) AS cost_quota").
			Where("channel_id IN ? AND created_at >= ? AND created_at < ?", chunk, startTimestamp, endTimestamp).
			Group("model_name").
			Scan(&modelRows).Error; err != nil {
			return nil, err
		}
		for _, row := range modelRows {
			item := modelMap[row.ModelName]
			if item == nil {
				item = &ChannelModelUsage{ModelName: row.ModelName}
				modelMap[row.ModelName] = item
			}
			item.ChannelMargin.add(row.ChannelMargin)
			item.Quota += row.Quota
			item.RequestCount += row.RequestCount
			item.TokenUsed += row.TokenUsed
		}

		if includeChannels {
			var channelRows []struct {
				ChannelMargin
				ChannelID    int   `gorm:"column:channel_id"`
				Quota        int64 `gorm:"column:quota"`
				RequestCount int64 `gorm:"column:request_count"`
				TokenUsed    int64 `gorm:"column:token_used"`
			}
			if err := DB.Table("quota_data").
				Select("channel_id, COALESCE(SUM(quota), 0) AS quota, COALESCE(SUM(count), 0) AS request_count, COALESCE(SUM(token_used), 0) AS token_used, COALESCE(SUM(costed_count),0) AS costed_count, COALESCE(SUM(costed_quota),0) AS costed_quota, COALESCE(SUM(cost_quota),0) AS cost_quota").
				Where("channel_id IN ? AND created_at >= ? AND created_at < ?", chunk, startTimestamp, endTimestamp).
				Group("channel_id").
				Scan(&channelRows).Error; err != nil {
				return nil, err
			}
			for _, row := range channelRows {
				if summary := channelMap[row.ChannelID]; summary != nil {
					summary.ChannelMargin.add(row.ChannelMargin)
					summary.Quota += row.Quota
					summary.RequestCount += row.RequestCount
					summary.TokenUsed += row.TokenUsed
				}
			}
		}
	}

	// Merge in-memory unflushed quota_data entries on this node so recent traffic
	// appears immediately without waiting for the periodic export tick.
	CacheQuotaDataLock.Lock()
	for _, cached := range CacheQuotaData {
		if cached == nil {
			continue
		}
		if _, ok := channelIDSet[cached.ChannelID]; !ok {
			continue
		}
		if cached.CreatedAt < startTimestamp || cached.CreatedAt >= endTimestamp {
			continue
		}
		quota := int64(cached.Quota)
		count := int64(cached.Count)
		tokens := int64(cached.TokenUsed)

		bucket := hourlyMap[cached.CreatedAt]
		if bucket == nil {
			bucket = &ChannelUsageBucket{Timestamp: cached.CreatedAt}
			hourlyMap[cached.CreatedAt] = bucket
		}
		bucket.ChannelMargin.add(cached.ChannelMargin)
		bucket.Quota += quota
		bucket.RequestCount += count
		bucket.TokenUsed += tokens

		modelItem := modelMap[cached.ModelName]
		if modelItem == nil {
			modelItem = &ChannelModelUsage{ModelName: cached.ModelName}
			modelMap[cached.ModelName] = modelItem
		}
		modelItem.ChannelMargin.add(cached.ChannelMargin)
		modelItem.Quota += quota
		modelItem.RequestCount += count
		modelItem.TokenUsed += tokens

		if includeChannels {
			if summary := channelMap[cached.ChannelID]; summary != nil {
				summary.ChannelMargin.add(cached.ChannelMargin)
				summary.Quota += quota
				summary.RequestCount += count
				summary.TokenUsed += tokens
			}
		}
	}
	CacheQuotaDataLock.Unlock()

	for _, bucket := range hourlyMap {
		report.ChannelMargin.add(bucket.ChannelMargin)
		report.TotalQuota += bucket.Quota
		report.TotalRequests += bucket.RequestCount
		report.TotalTokens += bucket.TokenUsed
		report.HourlyBuckets = append(report.HourlyBuckets, *bucket)
	}
	sort.Slice(report.HourlyBuckets, func(i, j int) bool {
		return report.HourlyBuckets[i].Timestamp < report.HourlyBuckets[j].Timestamp
	})

	for _, item := range modelMap {
		report.Models = append(report.Models, *item)
	}
	sort.Slice(report.Models, func(i, j int) bool {
		if report.Models[i].Quota != report.Models[j].Quota {
			return report.Models[i].Quota > report.Models[j].Quota
		}
		if report.Models[i].RequestCount != report.Models[j].RequestCount {
			return report.Models[i].RequestCount > report.Models[j].RequestCount
		}
		return report.Models[i].ModelName < report.Models[j].ModelName
	})

	if includeChannels {
		for _, summary := range channelMap {
			report.Channels = append(report.Channels, *summary)
		}
		sort.Slice(report.Channels, func(i, j int) bool {
			if report.Channels[i].Quota != report.Channels[j].Quota {
				return report.Channels[i].Quota > report.Channels[j].Quota
			}
			if report.Channels[i].RequestCount != report.Channels[j].RequestCount {
				return report.Channels[i].RequestCount > report.Channels[j].RequestCount
			}
			return report.Channels[i].ChannelID < report.Channels[j].ChannelID
		})
	}

	return report, nil
}
