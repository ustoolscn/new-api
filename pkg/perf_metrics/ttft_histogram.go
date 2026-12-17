package perfmetrics

import "github.com/QuantumNous/new-api/pkg/availability"

const ttftHistogramBinCount = availability.BinCount

func addTtftHistogramSample(histogram *[ttftHistogramBinCount]int64, value int64) {
	availability.AddSample(histogram, value)
}
