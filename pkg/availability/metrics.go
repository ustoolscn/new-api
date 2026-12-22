package availability

import "math"

const BinCount = 38

func ValidInputUsage(input, cached int64) bool {
	return input > 0 && cached >= 0 && cached <= input
}

var ttftHistogramUpperBoundsMs = [BinCount]int64{
	0, 10, 20, 30, 40, 50, 75, 100, 125, 150,
	200, 250, 300, 400, 500, 750, 1_000, 1_250, 1_500, 2_000,
	2_500, 3_000, 4_000, 5_000, 7_500, 10_000, 15_000, 20_000, 30_000, 45_000,
	60_000, 90_000, 120_000, 180_000, 300_000, 600_000, 900_000, 1_200_000,
}

func BinIndex(value int64) int {
	for index, upperBound := range ttftHistogramUpperBoundsMs {
		if value <= upperBound {
			return index
		}
	}
	return BinCount - 1
}

func AddSample(histogram *[BinCount]int64, value int64) {
	if histogram == nil || value < 0 {
		return
	}
	index := BinIndex(value)
	if histogram[index] < math.MaxInt64 {
		histogram[index]++
	}
}

func Median(histogram [BinCount]int64) *int64 {
	total := SampleCount(histogram)
	if total <= 0 {
		return nil
	}

	lower := ttftHistogramValueAtRank(histogram, (total-1)/2)
	upper := ttftHistogramValueAtRank(histogram, total/2)
	median := lower + (upper-lower)/2
	return &median
}

func SampleCount(histogram [BinCount]int64) int64 {
	total := int64(0)
	for _, count := range histogram {
		if count <= 0 {
			continue
		}
		if total >= math.MaxInt64-count {
			total = math.MaxInt64
			break
		}
		total += count
	}
	return total
}

func ttftHistogramValueAtRank(histogram [BinCount]int64, rank int64) int64 {
	cumulative := int64(0)
	for index, count := range histogram {
		if count <= 0 {
			continue
		}
		if cumulative >= math.MaxInt64-count || cumulative+count > rank {
			return ttftHistogramUpperBoundsMs[index]
		}
		cumulative += count
	}
	return ttftHistogramUpperBoundsMs[BinCount-1]
}

// MedianTTFT requires complete histogram coverage, including zero-ms samples.
func MedianTTFT(histogram [BinCount]int64, count int64) *int64 {
	if count <= 0 || SampleCount(histogram) != count {
		return nil
	}
	return Median(histogram)
}

func Percentage(total int64, part int64) *float64 {
	if total <= 0 {
		return nil
	}
	rate := float64(part) / float64(total) * 100
	rate = math.Round(rate*100) / 100
	return &rate
}

// CacheBasisPoints applies the request cutoff before rounding. Percentiles
// select observed values, so rounding eligible rates to display precision
// before counting preserves the displayed P10.
func CacheBasisPoints(input, read int64) (int64, bool) {
	if !ValidInputUsage(input, read) || read < input-read {
		return 0, false
	}
	return int64(math.Round(float64(read) / float64(input) * 10000)), true
}

// One-based nearest ranks for nonempty request populations.
func P75Rank(n int64) int64 { return n - n/4 }
func P10Rank(n int64) int64 { return (n-1)/10 + 1 }

// PercentileRank returns the 1-based nearest rank for percentile p (1..99)
// without overflowing int64 for large request counts.
func PercentileRank(n int64, p int) int64 {
	if n <= 1 || p <= 0 {
		return 1
	}
	if p >= 100 {
		return n
	}
	q, r := n/100, n%100
	rank := q*int64(p) + (r*int64(p)+99)/100
	if rank < 1 {
		return 1
	}
	if rank > n {
		return n
	}
	return rank
}
