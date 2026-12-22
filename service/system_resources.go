package service

import (
	"runtime"
	"runtime/metrics"
	"sort"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
)

// These are the only fields shared with the read-only monitor. Never forward
// the full instance Info, host details, cache path or option map.
type SystemInstanceResources struct {
	SampledAt        int64                        `json:"sampled_at"`
	CPU              SystemInstanceResourceUsage  `json:"cpu"`
	LogicalCPUs      int                          `json:"logical_cpus"`
	Memory           SystemInstanceResourceUsage  `json:"memory"`
	Storage          SystemInstanceStorageMetrics `json:"storage"`
	Network          *common.NetworkThroughput    `json:"network,omitempty"`
	Database         *SystemDatabasePool          `json:"database,omitempty"`
	Process          SystemProcessUsage           `json:"process"`
	Cache            common.DiskCacheStats        `json:"cache"`
	DiskCacheEnabled bool                         `json:"disk_cache_enabled"`
	Guard            SystemGuard                  `json:"guard"`
}

type SystemInstanceResourceUsage struct {
	UsagePercent   *float64 `json:"usage_percent,omitempty"`
	TotalBytes     uint64   `json:"total_bytes,omitempty"`
	UsedBytes      uint64   `json:"used_bytes"`
	AvailableBytes uint64   `json:"available_bytes"`
}

type SystemInstanceStorageMetrics struct {
	TotalBytes  uint64   `json:"total_bytes"`
	UsedBytes   uint64   `json:"used_bytes"`
	FreeBytes   uint64   `json:"free_bytes"`
	UsedPercent *float64 `json:"used_percent,omitempty"`
}

// Only pool pressure is needed here. Never collect the DSN, hosts, driver
// configuration or the queries themselves.
type SystemDatabasePool struct {
	InUse  int   `json:"in_use"`
	Limit  int   `json:"limit"`
	Idle   int   `json:"idle"`
	Waits  int64 `json:"waits"`
	WaitMS int64 `json:"wait_ms"`
}

type SystemProcessUsage struct {
	AllocatedBytes uint64 `json:"allocated_bytes"`
	HeapBytes      uint64 `json:"heap_bytes"`
	SystemBytes    uint64 `json:"system_bytes"`
	GCCycles       uint64 `json:"gc_cycles"`
	Goroutines     int    `json:"goroutines"`
}

type SystemGuard struct {
	Enabled  bool     `json:"enabled"`
	CPU      int      `json:"cpu"`
	Memory   int      `json:"memory"`
	Disk     int      `json:"disk"`
	Exceeded []string `json:"exceeded,omitempty"`
}

func currentInstanceResources() SystemInstanceResources {
	status := common.GetSystemStatus()
	limits := common.GetPerformanceMonitorConfig()
	// Read only the counters we need, without a full ReadMemStats
	// or a scan of the cache directory on each dashboard refresh.
	samples := []metrics.Sample{
		{Name: "/memory/classes/heap/objects:bytes"},
		{Name: "/memory/classes/total:bytes"},
		{Name: "/gc/cycles/total:gc-cycles"},
		{Name: "/gc/heap/allocs:bytes"},
	}
	metrics.Read(samples)
	r := SystemInstanceResources{
		SampledAt:   status.SampledAt,
		LogicalCPUs: runtime.NumCPU(),
		Network:     status.Network,
		Process: SystemProcessUsage{
			HeapBytes: samples[0].Value.Uint64(), SystemBytes: samples[1].Value.Uint64(),
			GCCycles: samples[2].Value.Uint64(), Goroutines: runtime.NumGoroutine(),
			AllocatedBytes: samples[3].Value.Uint64(),
		},
		Cache: common.GetDiskCacheStats(), DiskCacheEnabled: common.IsDiskCacheEnabled(),
		Guard: SystemGuard{Enabled: limits.Enabled, CPU: limits.CPUThreshold, Memory: limits.MemoryThreshold, Disk: limits.DiskThreshold, Exceeded: status.OverloadedResources(limits)},
	}
	// Stats reads in-process counters, without borrowing a DB connection.
	if model.DB != nil {
		if db, err := model.DB.DB(); err == nil {
			pool := db.Stats()
			r.Database = &SystemDatabasePool{
				InUse: pool.InUse, Limit: pool.MaxOpenConnections, Idle: pool.Idle,
				Waits: pool.WaitCount, WaitMS: pool.WaitDuration.Milliseconds(),
			}
		}
	}
	if status.CPUAvailable {
		r.CPU.UsagePercent = &status.CPUUsage
	}
	if status.MemoryTotal > 0 {
		r.Memory = SystemInstanceResourceUsage{
			UsagePercent: &status.MemoryUsage, TotalBytes: status.MemoryTotal,
			UsedBytes: status.MemoryUsed, AvailableBytes: status.MemoryAvailable,
		}
	}
	if status.Disk.Total > 0 {
		r.Storage = SystemInstanceStorageMetrics{
			UsedPercent: &status.DiskUsage, TotalBytes: status.Disk.Total,
			UsedBytes: status.Disk.Used, FreeBytes: status.Disk.Free,
		}
	}
	return r
}

type MonitorNode struct {
	ID        string                   `json:"id"`
	Name      string                   `json:"name,omitempty"`
	Master    bool                     `json:"master"`
	StartedAt int64                    `json:"started_at"`
	LastSeen  int64                    `json:"last_seen_at"`
	Stale     bool                     `json:"stale"`
	Resources *SystemInstanceResources `json:"resources,omitempty"`
}

type MonitorNodes struct {
	AsOf       int64         `json:"as_of"`
	StaleAfter int64         `json:"stale_after_seconds"`
	Nodes      []MonitorNode `json:"nodes"`
}

func MonitorSystemResources(showNames bool) (*MonitorNodes, error) {
	instances, err := model.ListSystemInstances()
	if err != nil {
		return nil, err
	}
	identity, _, err := systemInstanceIdentity()
	if err != nil {
		return nil, err
	}
	return monitorNodes(instances, identity.Name, currentInstanceResources(), showNames, common.GetTimestamp()), nil
}

func monitorNodes(rows []*model.SystemInstance, localName string, local SystemInstanceResources, showNames bool, now int64) *MonitorNodes {
	out := &MonitorNodes{AsOf: now, StaleAfter: model.SystemInstanceStaleAfterSeconds}
	add := func(name string, master bool, started, seen int64, resources *SystemInstanceResources) {
		node := MonitorNode{
			ID: common.GenerateHMAC("monitor-node:" + name)[:12], Master: master,
			StartedAt: started, LastSeen: seen, Stale: now-seen > out.StaleAfter,
		}
		if showNames {
			node.Name = name
		}
		// Old nodes may report zeroes when protection is off. Require the
		// new sample timestamp instead of treating those as live readings.
		if !node.Stale && resources != nil && resources.SampledAt > 0 && now-resources.SampledAt <= out.StaleAfter {
			node.Resources = resources
		}
		out.Nodes = append(out.Nodes, node)
	}
	add(localName, common.IsMasterNode, common.StartTime, now, &local)
	for _, row := range rows {
		if row == nil || row.NodeName == localName {
			continue
		}
		var fields struct {
			Role      SystemInstanceRoleInfo   `json:"role"`
			Resources *SystemInstanceResources `json:"resources"`
		}
		if common.UnmarshalJsonStr(row.Info, &fields) != nil {
			fields.Resources = nil
		}
		add(row.NodeName, fields.Role.IsMaster, row.StartedAt, row.LastSeenAt, fields.Resources)
	}
	sort.Slice(out.Nodes, func(i, j int) bool {
		a, b := out.Nodes[i], out.Nodes[j]
		if a.Stale != b.Stale {
			return !a.Stale
		}
		if a.Name != b.Name {
			return a.Name < b.Name
		}
		return a.ID < b.ID
	})
	return out
}
