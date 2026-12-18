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
	remaining := rank(n)
	for _, value := range slices.Sorted(maps.Keys(f)) {
		remaining -= f[value]
		if remaining <= 0 {
			return &value
		}
	}
	return nil
}

func (f frequencies) cacheP10() *float64 {
	bp := f.percentile(availability.P10Rank)
	if bp == nil {
		return nil
	}
	rate := float64(*bp) / 100
	return &rate
}
