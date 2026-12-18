package perfmetrics

import (
	"maps"
	"math"
	"sync"

	"github.com/QuantumNous/new-api/pkg/availability"
)

type Store interface {
	Record(sample Sample)
	Query(params QueryParams) (QueryResult, error)
}

type Sample struct {
	Model           string
	Group           string
	LatencyMs       int64
	TtftMs          int64
	HasTtft         bool
	Success         bool
	InputTokens     int64
	CacheReadTokens int64
	OutputTokens    int64
	GenerationMs    int64

	// Exclude estimates and unreported reads from both request percentiles.
	originalCacheRead *int64
	channelTest       bool
	CacheUnavailable  bool
}

func (sample Sample) hasInputUsage() bool {
	return availability.ValidInputUsage(sample.InputTokens, sample.CacheReadTokens)
}

type QueryParams struct {
	Model string
	Group string
	Hours int
}

type BucketPoint struct {
	Ts           int64   `json:"ts"`
	AvgTtftMs    int64   `json:"avg_ttft_ms"`
	AvgLatencyMs int64   `json:"avg_latency_ms"`
	SuccessRate  float64 `json:"success_rate"`
	AvgTps       float64 `json:"avg_tps"`
}

type GroupResult struct {
	Group        string        `json:"group"`
	AvgTtftMs    int64         `json:"avg_ttft_ms"`
	AvgLatencyMs int64         `json:"avg_latency_ms"`
	SuccessRate  float64       `json:"success_rate"`
	AvgTps       float64       `json:"avg_tps"`
	Series       []BucketPoint `json:"series"`
}

type QueryResult struct {
	ModelName    string        `json:"model_name"`
	SeriesSchema string        `json:"series_schema"`
	Groups       []GroupResult `json:"groups"`
}

type ModelSummary struct {
	ModelName          string    `json:"model_name"`
	AvgLatencyMs       int64     `json:"avg_latency_ms"`
	SuccessRate        float64   `json:"success_rate"`
	AvgTps             float64   `json:"avg_tps"`
	RecentSuccessRates []float64 `json:"recent_success_rates,omitempty"`
	RequestCount       int64     `json:"-"`
}

type SummaryAllResult struct {
	Models []ModelSummary `json:"models"`
}

type bucketKey struct {
	model    string
	group    string
	bucketTs int64
}

type counters struct {
	timings         frequencies
	cacheRates      frequencies
	requestCount    int64
	successCount    int64
	totalLatencyMs  int64
	ttftSumMs       int64
	ttftCount       int64
	ttftHistogram   [ttftHistogramBinCount]int64
	inputTokens     int64
	cacheReadTokens int64
	outputTokens    int64
	generationMs    int64
}

// Each sample must be drained as a unit, including its latency histogram.
type atomicBucket struct {
	mu     sync.Mutex
	values counters
}

func (b *atomicBucket) add(sample Sample) {
	b.mu.Lock()
	defer b.mu.Unlock()
	v := &b.values
	v.requestCount++
	if sample.Success {
		v.successCount++
		if sample.hasInputUsage() {
			v.inputTokens += sample.InputTokens
			v.cacheReadTokens += sample.CacheReadTokens
			read := sample.CacheReadTokens
			if sample.originalCacheRead != nil {
				read = *sample.originalCacheRead
			}
			if bp, ok := availability.CacheBasisPoints(sample.InputTokens, read); ok && !sample.CacheUnavailable && !sample.channelTest {
				v.cacheRates.add(bp, 1)
			}
		}
	}
	if sample.LatencyMs > 0 {
		v.totalLatencyMs += sample.LatencyMs
	}
	if sample.HasTtft && sample.TtftMs >= 0 {
		v.ttftSumMs += sample.TtftMs
		v.ttftCount++
		if !sample.channelTest {
			v.timings.add(sample.TtftMs, 1)
		}
		addTtftHistogramSample(&v.ttftHistogram, sample.TtftMs)
	}
	if sample.OutputTokens > 0 && sample.GenerationMs > 0 {
		v.outputTokens += sample.OutputTokens
		v.generationMs += sample.GenerationMs
	}
}

func (b *atomicBucket) snapshot() counters {
	b.mu.Lock()
	defer b.mu.Unlock()
	v := b.values
	v.timings = maps.Clone(v.timings)
	v.cacheRates = maps.Clone(v.cacheRates)
	return v
}

// Other performance endpoints only need aggregates.
func (b *atomicBucket) totals() counters {
	b.mu.Lock()
	defer b.mu.Unlock()
	v := b.values
	v.timings, v.cacheRates = nil, nil
	return v
}

func (b *atomicBucket) drain() counters {
	b.mu.Lock()
	defer b.mu.Unlock()
	v := b.values
	b.values = counters{}
	return v
}

func (b *atomicBucket) addCounters(c counters) {
	b.mu.Lock()
	defer b.mu.Unlock()
	mergeCounterValues(&b.values, c)
}

func mergeCounterValues(current *counters, value counters) {
	if current == nil {
		return
	}
	current.timings.merge(value.timings)
	current.cacheRates.merge(value.cacheRates)
	current.requestCount += value.requestCount
	current.successCount += value.successCount
	current.totalLatencyMs += value.totalLatencyMs
	current.ttftSumMs += value.ttftSumMs
	current.ttftCount += value.ttftCount
	current.inputTokens += value.inputTokens
	current.cacheReadTokens += value.cacheReadTokens
	current.outputTokens += value.outputTokens
	current.generationMs += value.generationMs
	for index, count := range value.ttftHistogram {
		if count <= 0 {
			continue
		}
		if current.ttftHistogram[index] >= math.MaxInt64-count {
			current.ttftHistogram[index] = math.MaxInt64
			continue
		}
		current.ttftHistogram[index] += count
	}
}
