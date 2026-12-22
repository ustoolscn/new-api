package common

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestNetworkMeterHandlesStartupAndReset(t *testing.T) {
	var m networkMeter
	now := time.Now()
	assert.Nil(t, m.observe(now, 11000, 22000))
	r := m.observe(now.Add(5*time.Second), 16000, 23000)
	require.NotNil(t, r)
	assert.Equal(t, float64(1000), r.ReceivedPerSec)
	assert.Equal(t, float64(200), r.SentPerSec)
	assert.Nil(t, m.observe(now.Add(6*time.Second), 2000, 0))
	r = m.observe(now.Add(8*time.Second), 2000, 0)
	require.NotNil(t, r)
	assert.Zero(t, r.ReceivedPerSec)
	assert.Zero(t, r.SentPerSec)
}

func TestSystemMonitorKeepsAdmissionThresholdsIndependent(t *testing.T) {
	s := SystemStatus{CPUUsage: 92, MemoryUsage: 91, DiskUsage: 95}
	limits := PerformanceMonitorConfig{CPUThreshold: 90, MemoryThreshold: 90, DiskThreshold: 90}
	assert.Empty(t, s.OverloadedResource(limits))
	limits.Enabled = true
	assert.Equal(t, []string{"cpu", "memory", "disk"}, s.OverloadedResources(limits))
	assert.Equal(t, "cpu", s.OverloadedResource(limits))
	s.CPUUsage = 90.9
	assert.Equal(t, "memory", s.OverloadedResource(limits))
	limits.MemoryThreshold = 0
	assert.Equal(t, []string{"disk"}, s.OverloadedResources(limits))
	assert.Equal(t, "disk", s.OverloadedResource(limits))
	limits.DiskThreshold = 95
	assert.Empty(t, s.OverloadedResource(limits))
}
