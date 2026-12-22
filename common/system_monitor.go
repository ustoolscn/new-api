package common

import (
	"sync"
	"sync/atomic"
	"time"

	"github.com/shirou/gopsutil/cpu"
	"github.com/shirou/gopsutil/mem"
	psnet "github.com/shirou/gopsutil/net"
)

// DiskSpaceInfo 磁盘空间信息
type DiskSpaceInfo struct {
	// 总空间（字节）
	Total uint64 `json:"total"`
	// 可用空间（字节）
	Free uint64 `json:"free"`
	// 已用空间（字节）
	Used uint64 `json:"used"`
	// 使用百分比
	UsedPercent float64 `json:"used_percent"`
}

// SystemStatus 系统状态信息
type SystemStatus struct {
	SampledAt       int64
	CPUUsage        float64
	CPUAvailable    bool
	MemoryUsage     float64
	MemoryTotal     uint64
	MemoryUsed      uint64
	MemoryAvailable uint64
	DiskUsage       float64
	Disk            DiskSpaceInfo
	Network         *NetworkThroughput
}

type NetworkThroughput struct {
	ReceivedPerSec float64 `json:"received_per_sec"`
	SentPerSec     float64 `json:"sent_per_sec"`
}

// Use deltas from the same process and a monotonic clock. No rate exists
// on startup, after an interface reset, or during a sampling error.
type networkMeter struct {
	at             time.Time
	received, sent uint64
}

func (m *networkMeter) observe(now time.Time, received, sent uint64) *NetworkThroughput {
	old := *m
	*m = networkMeter{at: now, received: received, sent: sent}
	seconds := now.Sub(old.at).Seconds()
	if old.at.IsZero() || seconds <= 0 || received < old.received || sent < old.sent {
		return nil
	}
	return &NetworkThroughput{ReceivedPerSec: float64(received-old.received) / seconds, SentPerSec: float64(sent-old.sent) / seconds}
}

var latestSystemStatus atomic.Value
var systemMonitorOnce sync.Once

func init() {
	latestSystemStatus.Store(SystemStatus{})
}

// StartSystemMonitor samples independently of the optional relay overload
// guard. Disabling request shedding must not leave stale hardware readings.
func StartSystemMonitor(observe func(SystemStatus)) {
	systemMonitorOnce.Do(func() {
		go func() {
			var meter networkMeter
			tick := time.NewTicker(5 * time.Second)
			defer tick.Stop()
			for {
				status := sampleSystemStatus(&meter)
				latestSystemStatus.Store(status)
				if observe != nil {
					observe(status)
				}
				<-tick.C
			}
		}()
	})
}

func sampleSystemStatus(meter *networkMeter) SystemStatus {
	var s SystemStatus
	if values, err := cpu.Percent(0, false); err == nil && len(values) > 0 && values[0] >= 0 && values[0] <= 100 {
		s.CPUUsage, s.CPUAvailable = values[0], true
	}
	if info, err := mem.VirtualMemory(); err == nil && info != nil && info.Total > 0 && info.UsedPercent >= 0 && info.UsedPercent <= 100 {
		s.MemoryUsage, s.MemoryTotal, s.MemoryUsed, s.MemoryAvailable = info.UsedPercent, info.Total, info.Used, info.Available
	}
	disk := GetDiskSpaceInfo()
	if disk.Total > 0 && disk.UsedPercent >= 0 && disk.UsedPercent <= 100 {
		s.DiskUsage, s.Disk = disk.UsedPercent, disk
	}
	if counters, err := psnet.IOCounters(false); err == nil && len(counters) > 0 {
		s.Network = meter.observe(time.Now(), counters[0].BytesRecv, counters[0].BytesSent)
	} else {
		*meter = networkMeter{}
	}
	s.SampledAt = time.Now().Unix()
	return s
}

// OverloadedResources reports all matching limits in admission order.
// Keep the existing integer comparison. The common healthy path allocates nothing.
func (s SystemStatus) OverloadedResources(cfg PerformanceMonitorConfig) []string {
	if !cfg.Enabled {
		return nil
	}
	var hits []string
	if cfg.CPUThreshold > 0 && int(s.CPUUsage) > cfg.CPUThreshold {
		hits = append(hits, "cpu")
	}
	if cfg.MemoryThreshold > 0 && int(s.MemoryUsage) > cfg.MemoryThreshold {
		hits = append(hits, "memory")
	}
	if cfg.DiskThreshold > 0 && int(s.DiskUsage) > cfg.DiskThreshold {
		hits = append(hits, "disk")
	}
	return hits
}

func (s SystemStatus) OverloadedResource(cfg PerformanceMonitorConfig) string {
	if hits := s.OverloadedResources(cfg); len(hits) > 0 {
		return hits[0]
	}
	return ""
}

// GetSystemStatus 获取当前系统状态
func GetSystemStatus() SystemStatus {
	return latestSystemStatus.Load().(SystemStatus)
}
