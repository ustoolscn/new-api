package perfmetrics

import (
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/perf_metrics_setting"
)

const (
	ServiceStatusGranularityHour = "hour"
	ServiceStatusGranularityDay  = "day"

	serviceStatusHourBucketCount = 24
	serviceStatusDayBucketCount  = 90
	serviceStatusMaxGroups       = 100
)

type ServiceStatusPeriod struct {
	BucketStart int64  `json:"bucket_start"`
	BucketLabel string `json:"bucket_label"`
}

type ServiceStatusPoint struct {
	RequestCount int64    `json:"request_count"`
	SuccessCount int64    `json:"success_count"`
	SuccessRate  *float64 `json:"success_rate"`
	CacheHitRate *float64 `json:"cache_hit_rate"`
	MedianTtftMs *int64   `json:"median_ttft_ms"`
}

type ServiceStatusMetric struct {
	CacheHitRate *float64             `json:"cache_hit_rate"`
	Name         string               `json:"name"`
	RequestCount int64                `json:"request_count"`
	SuccessCount int64                `json:"success_count"`
	SuccessRate  *float64             `json:"success_rate"`
	MedianTtftMs *int64               `json:"median_ttft_ms"`
	Series       []ServiceStatusPoint `json:"series"`
}

type ServiceStatusResult struct {
	ShowCacheHitRate bool                  `json:"show_cache_hit_rate"`
	GeneratedAt      int64                 `json:"generated_at"`
	StartTimestamp   int64                 `json:"start_timestamp"`
	EndTimestamp     int64                 `json:"end_timestamp"`
	Granularity      string                `json:"granularity"`
	IsCurrentPeriod  bool                  `json:"is_current_period"`
	Periods          []ServiceStatusPeriod `json:"periods"`
	Overall          ServiceStatusMetric   `json:"overall"`
	Groups           []ServiceStatusMetric `json:"groups"`
	GroupsTotal      int                   `json:"groups_total"`
	GroupsTruncated  bool                  `json:"groups_truncated"`
}

type serviceStatusAccumulator struct {
	total   counters
	buckets []counters
}

func QueryServiceStatus(granularity string, requestedEndTimestamp int64) (*ServiceStatusResult, error) {
	flushMu.RLock()
	defer flushMu.RUnlock()
	granularity = normalizeServiceStatusGranularity(granularity)
	now := time.Now()
	displaySettings := common.GetPublicDisplaySettings()
	currentEnd := serviceStatusPeriodEnd(now, granularity)
	end := currentEnd
	if requestedEndTimestamp > 0 {
		end = serviceStatusPeriodEnd(time.Unix(requestedEndTimestamp, 0), granularity)
		if end.After(currentEnd) {
			end = currentEnd
		}
	}

	bucketCount := serviceStatusDayBucketCount
	start := end.AddDate(0, 0, -bucketCount)
	if granularity == ServiceStatusGranularityHour {
		bucketCount = serviceStatusHourBucketCount
		start = end.Add(-time.Duration(bucketCount) * time.Hour)
	}

	periods, bucketRanges := serviceStatusPeriods(start, bucketCount, granularity)
	rows, err := model.GetPerfMetricStatusSeries(start.Unix(), end.Unix(), bucketRanges)
	if err != nil {
		return nil, err
	}

	overall := newServiceStatusAccumulator(bucketCount)
	groupAccumulators := make(map[string]*serviceStatusAccumulator)
	for _, row := range rows {
		for index, bucket := range row.Buckets {
			value := counters{
				requestCount:    bucket.RequestCount,
				successCount:    bucket.SuccessCount,
				ttftCount:       bucket.TtftCount,
				inputTokens:     bucket.InputTokens,
				cacheReadTokens: bucket.CacheReadTokens,
			}
			overall.add(index, value)
			getServiceStatusAccumulator(groupAccumulators, row.Group, bucketCount).add(index, value)
		}
	}

	hotBuckets.Range(func(key, value any) bool {
		bucketKey := key.(bucketKey)
		index := serviceStatusBucketIndex(bucketKey.bucketTs, bucketRanges)
		if index < 0 {
			return true
		}
		counts := value.(*atomicBucket).snapshot()
		if counts.requestCount <= 0 {
			return true
		}
		overall.add(index, counts)
		getServiceStatusAccumulator(groupAccumulators, bucketKey.group, bucketCount).add(index, counts)
		return true
	})

	groups := serviceStatusMetrics(groupAccumulators, periods, displaySettings, "group")
	groupsTotal := len(groups)
	groupsTruncated := groupsTotal > serviceStatusMaxGroups
	groupNames := serviceStatusMetricNames(groups, serviceStatusMaxGroups)

	overallTtft, err := model.GetPerfMetricTtftHistogramOverallSeries(start.Unix(), end.Unix(), bucketRanges)
	if err != nil {
		return nil, err
	}
	groupTtft, err := model.GetPerfMetricTtftHistogramGroupSeries(start.Unix(), end.Unix(), bucketRanges, groupNames)
	if err != nil {
		return nil, err
	}
	addServiceStatusHistogramSeries(overall, overallTtft)
	addServiceStatusHistogramSeriesByName(groupAccumulators, groupTtft)

	groups = serviceStatusMetrics(groupAccumulators, periods, displaySettings, "group")
	if groupsTruncated {
		groups = groups[:serviceStatusMaxGroups]
	}

	result := &ServiceStatusResult{
		GeneratedAt:     now.Unix(),
		StartTimestamp:  start.Unix(),
		EndTimestamp:    end.Unix(),
		Granularity:     granularity,
		IsCurrentPeriod: end.Equal(currentEnd),
		Periods:         periods,
		Overall:         serviceStatusMetric("", overall, periods, displaySettings, "overall"),
		Groups:          groups,
		GroupsTotal:     groupsTotal,
		GroupsTruncated: groupsTruncated,
	}
	result.setCacheHitRateVisibility(perf_metrics_setting.GetSetting().ShowCacheHitRate)
	return result, nil
}

// Apply visibility only to the public snapshot. Collection and storage stay active.
func (result *ServiceStatusResult) setCacheHitRateVisibility(show bool) {
	result.ShowCacheHitRate = show
	if show {
		return
	}
	result.Overall.hideCacheHitRate()
	for i := range result.Groups {
		result.Groups[i].hideCacheHitRate()
	}
}

func (metric *ServiceStatusMetric) hideCacheHitRate() {
	metric.CacheHitRate = nil
	for i := range metric.Series {
		metric.Series[i].CacheHitRate = nil
	}
}

func normalizeServiceStatusGranularity(granularity string) string {
	if strings.EqualFold(strings.TrimSpace(granularity), ServiceStatusGranularityDay) {
		return ServiceStatusGranularityDay
	}
	return ServiceStatusGranularityHour
}

func serviceStatusPeriodEnd(value time.Time, granularity string) time.Time {
	if granularity == ServiceStatusGranularityHour {
		start := time.Date(value.Year(), value.Month(), value.Day(), value.Hour(), 0, 0, 0, value.Location())
		if value.After(start) {
			return start.Add(time.Hour)
		}
		return start
	}
	start := time.Date(value.Year(), value.Month(), value.Day(), 0, 0, 0, 0, value.Location())
	if value.After(start) {
		return start.AddDate(0, 0, 1)
	}
	return start
}

func serviceStatusPeriods(start time.Time, count int, granularity string) ([]ServiceStatusPeriod, []model.PerfMetricStatusBucketRange) {
	periods := make([]ServiceStatusPeriod, 0, count)
	ranges := make([]model.PerfMetricStatusBucketRange, 0, count)
	current := start
	for index := 0; index < count; index++ {
		next := current.AddDate(0, 0, 1)
		label := current.Format("2006-01-02")
		if granularity == ServiceStatusGranularityHour {
			next = current.Add(time.Hour)
			label = current.Format("2006-01-02 15:00")
		}
		periods = append(periods, ServiceStatusPeriod{
			BucketStart: current.Unix(),
			BucketLabel: label,
		})
		ranges = append(ranges, model.PerfMetricStatusBucketRange{
			Start: current.Unix(),
			End:   next.Unix(),
		})
		current = next
	}
	return periods, ranges
}

func newServiceStatusAccumulator(bucketCount int) *serviceStatusAccumulator {
	return &serviceStatusAccumulator{buckets: make([]counters, bucketCount)}
}

func getServiceStatusAccumulator(accumulators map[string]*serviceStatusAccumulator, name string, bucketCount int) *serviceStatusAccumulator {
	if accumulator := accumulators[name]; accumulator != nil {
		return accumulator
	}
	accumulator := newServiceStatusAccumulator(bucketCount)
	accumulators[name] = accumulator
	return accumulator
}

func (accumulator *serviceStatusAccumulator) add(index int, value counters) {
	if accumulator == nil || index < 0 || index >= len(accumulator.buckets) || value.requestCount <= 0 {
		return
	}
	if value.successCount < 0 {
		value.successCount = 0
	}
	if value.successCount > value.requestCount {
		value.successCount = value.requestCount
	}
	mergeCounterValues(&accumulator.total, value)
	mergeCounterValues(&accumulator.buckets[index], value)
}

func (accumulator *serviceStatusAccumulator) addTtftBin(bucketIndex int, binIndex int, sampleCount int64) {
	if accumulator == nil || bucketIndex < 0 || bucketIndex >= len(accumulator.buckets) || binIndex < 0 || binIndex >= ttftHistogramBinCount || sampleCount <= 0 {
		return
	}
	accumulator.total.ttftHistogram[binIndex] = serviceStatusSaturatingAdd(accumulator.total.ttftHistogram[binIndex], sampleCount)
	accumulator.buckets[bucketIndex].ttftHistogram[binIndex] = serviceStatusSaturatingAdd(accumulator.buckets[bucketIndex].ttftHistogram[binIndex], sampleCount)
}

func addServiceStatusHistogramSeries(accumulator *serviceStatusAccumulator, series []model.PerfMetricTtftHistogramSeries) {
	for _, item := range series {
		for bucketIndex, sampleCount := range item.Buckets {
			accumulator.addTtftBin(bucketIndex, item.BinIndex, sampleCount)
		}
	}
}

func addServiceStatusHistogramSeriesByName(accumulators map[string]*serviceStatusAccumulator, series []model.PerfMetricTtftHistogramSeries) {
	for _, item := range series {
		accumulator := accumulators[item.Name]
		if accumulator == nil {
			continue
		}
		for bucketIndex, sampleCount := range item.Buckets {
			accumulator.addTtftBin(bucketIndex, item.BinIndex, sampleCount)
		}
	}
}

func serviceStatusBucketIndex(timestamp int64, ranges []model.PerfMetricStatusBucketRange) int {
	for index, bucket := range ranges {
		if timestamp >= bucket.Start && timestamp < bucket.End {
			return index
		}
	}
	return -1
}

func serviceStatusMetrics(accumulators map[string]*serviceStatusAccumulator, periods []ServiceStatusPeriod, settings common.PublicDisplaySettings, dimension string) []ServiceStatusMetric {
	metrics := make([]ServiceStatusMetric, 0, len(accumulators))
	for name, accumulator := range accumulators {
		if strings.TrimSpace(name) == "" || accumulator.total.requestCount <= 0 {
			continue
		}
		metrics = append(metrics, serviceStatusMetric(name, accumulator, periods, settings, dimension))
	}
	sort.Slice(metrics, func(i, j int) bool {
		if metrics[i].RequestCount == metrics[j].RequestCount {
			return metrics[i].Name < metrics[j].Name
		}
		return metrics[i].RequestCount > metrics[j].RequestCount
	})
	return metrics
}

func serviceStatusMetricNames(metrics []ServiceStatusMetric, limit int) []string {
	if limit <= 0 || limit > len(metrics) {
		limit = len(metrics)
	}
	names := make([]string, limit)
	for index := 0; index < limit; index++ {
		names[index] = metrics[index].Name
	}
	return names
}

func serviceStatusMetric(name string, accumulator *serviceStatusAccumulator, periods []ServiceStatusPeriod, settings common.PublicDisplaySettings, dimension string) ServiceStatusMetric {
	metric := ServiceStatusMetric{
		Name:         name,
		SuccessRate:  serviceStatusPercentage(accumulator.total.requestCount, accumulator.total.successCount),
		CacheHitRate: serviceStatusPercentage(accumulator.total.inputTokens, accumulator.total.cacheReadTokens),
		MedianTtftMs: serviceStatusMedianTtft(accumulator.total),
		Series:       make([]ServiceStatusPoint, len(accumulator.buckets)),
	}
	for index, bucket := range accumulator.buckets {
		bucketStart := int64(index)
		if index < len(periods) {
			bucketStart = periods[index].BucketStart
		}
		displayedRequestCount := common.PublicDisplayValue(
			bucket.requestCount,
			settings,
			fmt.Sprintf("service-status:%s:%s:%d", dimension, name, bucketStart),
		)
		displayedSuccessCount := serviceStatusDisplayedSuccessCount(bucket.requestCount, bucket.successCount, displayedRequestCount)
		metric.RequestCount = serviceStatusSaturatingAdd(metric.RequestCount, displayedRequestCount)
		metric.SuccessCount = serviceStatusSaturatingAdd(metric.SuccessCount, displayedSuccessCount)
		metric.Series[index] = ServiceStatusPoint{
			RequestCount: displayedRequestCount,
			SuccessCount: displayedSuccessCount,
			SuccessRate:  serviceStatusPercentage(bucket.requestCount, bucket.successCount),
			CacheHitRate: serviceStatusPercentage(bucket.inputTokens, bucket.cacheReadTokens),
			MedianTtftMs: serviceStatusMedianTtft(bucket),
		}
	}
	return metric
}

func serviceStatusMedianTtft(value counters) *int64 {
	if value.ttftCount <= 0 || ttftHistogramSampleCount(value.ttftHistogram) != value.ttftCount {
		return nil
	}
	return ttftHistogramMedian(value.ttftHistogram)
}

func serviceStatusDisplayedSuccessCount(requestCount int64, successCount int64, displayedRequestCount int64) int64 {
	if requestCount <= 0 || successCount <= 0 || displayedRequestCount <= 0 {
		return 0
	}
	if successCount >= requestCount {
		return displayedRequestCount
	}
	displayed := math.Round(float64(displayedRequestCount) * float64(successCount) / float64(requestCount))
	if displayed <= 0 {
		return 0
	}
	if displayed >= float64(displayedRequestCount) {
		return displayedRequestCount
	}
	return int64(displayed)
}

func serviceStatusSaturatingAdd(total int64, value int64) int64 {
	if value <= 0 {
		return total
	}
	if total >= math.MaxInt64-value {
		return math.MaxInt64
	}
	return total + value
}

func serviceStatusPercentage(total int64, part int64) *float64 {
	if total <= 0 {
		return nil
	}
	rate := float64(part) / float64(total) * 100
	rate = math.Round(rate*100) / 100
	return &rate
}
