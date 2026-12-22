package perfmetrics

import (
	"encoding/binary"
	"errors"
	"maps"
	"math"
	"slices"

	"github.com/QuantumNous/new-api/pkg/availability"
)

// Frequencies of integer milliseconds or eligible cache basis points.
// A flush stores sorted (value delta, count) uvarint pairs, without
// request identities, ordering or any link between timings and cache reads.
type frequencies map[int64]int64

func (f *frequencies) add(value, count int64) {
	if *f == nil {
		*f = make(frequencies)
	}
	(*f)[value] = serviceStatusSaturatingAdd((*f)[value], count)
}

func (f *frequencies) merge(other frequencies) {
	for value, count := range other {
		f.add(value, count)
	}
}

func (f frequencies) encode() []byte {
	var data []byte
	var prev int64
	for _, value := range slices.Sorted(maps.Keys(f)) {
		data = binary.AppendUvarint(data, uint64(value-prev))
		data = binary.AppendUvarint(data, uint64(f[value]))
		prev = value
	}
	return data
}

func decodeFrequencies(data []byte) (frequencies, error) {
	var f frequencies
	var value int64
	for len(data) > 0 {
		delta, n := binary.Uvarint(data)
		if n <= 0 || delta > uint64(math.MaxInt64-value) {
			return nil, errors.New("invalid performance distribution value")
		}
		data = data[n:]
		count, n := binary.Uvarint(data)
		if n <= 0 || count == 0 || count > math.MaxInt64 {
			return nil, errors.New("invalid performance distribution count")
		}
		data = data[n:]
		value += int64(delta)
		f.add(value, int64(count))
	}
	return f, nil
}

func (f frequencies) percentile(rank func(int64) int64) *int64 {
	if len(f) == 0 {
		return nil
	}
	var n int64
	for _, count := range f {
		n = serviceStatusSaturatingAdd(n, count)
	}
	return f.valueAtRank(rank(n))
}

func (f frequencies) valueAtRank(remaining int64) *int64 {
	for _, value := range slices.Sorted(maps.Keys(f)) {
		remaining -= f[value]
		if remaining <= 0 {
			return &value
		}
	}
	return nil
}

// p50 computes the exact sample median matching smart routing's request P50:
// odd populations pick the middle value; even populations average the two middle values.
func (f frequencies) p50() *int64 {
	if len(f) == 0 {
		return nil
	}
	var n int64
	for _, count := range f {
		n = serviceStatusSaturatingAdd(n, count)
	}
	lo := f.valueAtRank((n-1)/2 + 1)
	hi := f.valueAtRank(n/2 + 1)
	if lo == nil || hi == nil {
		return nil
	}
	median := *lo + (*hi-*lo)/2
	return &median
}

func (f frequencies) ttftPercentile(p int) *int64 {
	if p == 50 {
		return f.p50()
	}
	return f.percentile(func(n int64) int64 {
		return availability.PercentileRank(n, p)
	})
}

func (f frequencies) cachePercentile(p int) *float64 {
	var bp *int64
	if p == 50 {
		bp = f.p50()
	} else {
		bp = f.percentile(func(n int64) int64 {
			return availability.PercentileRank(n, p)
		})
	}
	if bp == nil {
		return nil
	}
	rate := float64(*bp) / 100
	return &rate
}

func (f frequencies) cacheP10() *float64 {
	return f.cachePercentile(10)
}
