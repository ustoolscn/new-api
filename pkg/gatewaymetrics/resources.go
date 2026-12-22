package gatewaymetrics

import (
	"time"

	"github.com/QuantumNous/new-api/common"
)

// ResourcePeak is a per-interval maximum across reporting processes. It
// deliberately contains no host identifiers, paths or operating system data.
type ResourcePeak struct {
	CPU    *float64 `json:"cpu,omitempty"`
	Memory *float64 `json:"memory,omitempty"`
	Disk   *float64 `json:"disk,omitempty"`
}

func higher(a, b *float64) *float64 {
	if a == nil || (b != nil && *b > *a) {
		return b
	}
	return a
}

func (p *ResourcePeak) merge(other ResourcePeak) {
	p.CPU = higher(p.CPU, other.CPU)
	p.Memory = higher(p.Memory, other.Memory)
	p.Disk = higher(p.Disk, other.Disk)
}

func (p *ResourcePeak) observe(s common.SystemStatus) {
	if s.CPUAvailable {
		p.CPU = higher(p.CPU, &s.CPUUsage)
	}
	if s.MemoryTotal > 0 {
		p.Memory = higher(p.Memory, &s.MemoryUsage)
	}
	if s.Disk.Total > 0 {
		p.Disk = higher(p.Disk, &s.DiskUsage)
	}
}

func ObserveResources(status common.SystemStatus) {
	current.mu.Lock()
	defer current.mu.Unlock()
	now := time.Now().Unix()
	m := current.minuteLocked(now)
	m.Resources.observe(status)
	m.Updated = now
}
