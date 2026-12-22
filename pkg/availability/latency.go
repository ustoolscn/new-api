package availability

import "slices"

// Latency stores milliseconds. P50 uses the existing midpoint convention.
// Other percentiles use nearest ranks and never average channel values.
type Latency struct {
	Samples  int64 `json:"samples"`
	P5       int64 `json:"p5"`
	P50      int64 `json:"p50"`
	P70      int64 `json:"p70"`
	P75      int64 `json:"p75"`
	P90      int64 `json:"p90"`
	Bucketed bool  `json:"bucketed,omitempty"`
}

func P5Rank(n int64) int64  { return (n-1)/20 + 1 }
func P70Rank(n int64) int64 { return n - 3*(n/10) - 3*(n%10)/10 }
func P90Rank(n int64) int64 { return n - n/10 }

// MeasureLatency sorts the supplied non-negative readings in place.
func MeasureLatency(values []int64) *Latency {
	n := int64(len(values))
	if n == 0 {
		return nil
	}
	slices.Sort(values)
	lo, hi := values[(n-1)/2], values[n/2]
	return &Latency{Samples: n, P5: values[P5Rank(n)-1], P50: lo + (hi-lo)/2, P70: values[P70Rank(n)-1], P75: values[P75Rank(n)-1], P90: values[P90Rank(n)-1]}
}

func HistogramLatency(bins [BinCount]int64, n int64) *Latency {
	median := MedianTTFT(bins, n)
	if median == nil {
		return nil
	}
	return &Latency{Samples: n, P5: ttftHistogramValueAtRank(bins, P5Rank(n)-1), P50: *median, P70: ttftHistogramValueAtRank(bins, P70Rank(n)-1), P75: ttftHistogramValueAtRank(bins, P75Rank(n)-1), P90: ttftHistogramValueAtRank(bins, P90Rank(n)-1), Bucketed: true}
}
