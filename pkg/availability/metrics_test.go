package availability

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestPercentileRankMatchesExistingRanks(t *testing.T) {
	for _, n := range []int64{1, 2, 5, 9, 10, 11, 12, 13, 20, 99, 100, 101, 1000, 1000000} {
		assert.Equal(t, P10Rank(n), PercentileRank(n, 10), "P10 mismatch for n=%d", n)
		assert.Equal(t, P75Rank(n), PercentileRank(n, 75), "P75 mismatch for n=%d", n)
		assert.Equal(t, P90Rank(n), PercentileRank(n, 90), "P90 mismatch for n=%d", n)
		assert.Equal(t, P5Rank(n), PercentileRank(n, 5), "P5 mismatch for n=%d", n)
		assert.Equal(t, P70Rank(n), PercentileRank(n, 70), "P70 mismatch for n=%d", n)
	}
	assert.Equal(t, int64(95), PercentileRank(100, 95))
	assert.Equal(t, int64(99), PercentileRank(100, 99))
	assert.Equal(t, int64(25), PercentileRank(100, 25))
}
