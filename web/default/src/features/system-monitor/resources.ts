/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
export type ResourceKind = 'cpu' | 'memory' | 'disk'
export type ResourcePeak = Partial<Record<ResourceKind, number>>

export type NodeResources = {
  sampled_at: number
  logical_cpus: number
  cpu: { usage_percent?: number }
  memory: {
    usage_percent?: number
    used_bytes: number
    total_bytes?: number
    available_bytes: number
  }
  storage: {
    used_percent?: number
    total_bytes: number
    used_bytes: number
    free_bytes: number
  }
  network?: { received_per_sec: number; sent_per_sec: number }
  database?: {
    in_use: number
    idle: number
    limit: number
    waits: number
    wait_ms: number
  }
  process: {
    allocated_bytes: number
    heap_bytes: number
    system_bytes: number
    gc_cycles: number
    goroutines: number
  }
  cache: {
    active_disk_files: number
    current_disk_usage_bytes: number
    active_memory_buffers: number
    current_memory_usage_bytes: number
    disk_cache_hits: number
    memory_cache_hits: number
    disk_cache_max_bytes: number
  }
  disk_cache_enabled: boolean
  guard: Record<ResourceKind, number> & {
    enabled: boolean
    exceeded?: ResourceKind[]
  }
}

export type MonitorNode = {
  id: string
  name?: string
  master: boolean
  started_at: number
  last_seen_at: number
  stale: boolean
  resources?: NodeResources
}

export type NodeReport = {
  as_of: number
  stale_after_seconds: number
  nodes: MonitorNode[]
}

// Multiple gateway processes can be co-located. Summing host counters may
// count the same disk or network traffic twice, so identify each peak node.
export function summarizeNodes(nodes: MonitorNode[]) {
  const live = nodes.filter((node) => !node.stale)
  function peak(read: (resources: NodeResources) => number | undefined) {
    let value: number | undefined
    let owner: MonitorNode | undefined
    for (const node of live) {
      const n = node.resources && read(node.resources)
      if (n != null && Number.isFinite(n) && (value == null || n > value)) {
        value = n
        owner = node
      }
    }
    return { value, owner }
  }
  return {
    online: live.length,
    exceeded: live.filter((node) => node.resources?.guard.exceeded?.length),
    missing: live.filter((node) => !node.resources).length,
    cpu: peak((r) => r.cpu.usage_percent),
    memory: peak((r) => r.memory.usage_percent),
    disk: peak((r) => r.storage.used_percent),
    network: peak(
      (r) => r.network && r.network.received_per_sec + r.network.sent_per_sec
    ),
  }
}

export function resourcePercent(value?: number) {
  if (value == null || !Number.isFinite(value)) return '—'
  return `${value.toLocaleString(undefined, { maximumFractionDigits: 1 })}%`
}

export function resourceBytes(bytes?: number) {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return '—'
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB']
  const index = Math.min(
    Math.floor(Math.log2(Math.max(1, bytes)) / 10),
    units.length - 1
  )
  const n = bytes / 1024 ** index
  return `${n.toLocaleString(undefined, { maximumFractionDigits: index ? 2 : 0 })} ${units[index]}`
}

export function nodeUptime(
  start: number,
  now: number,
  formatDays: (days: number) => string
) {
  if (!start || now < start) return '—'
  const seconds = Math.floor(now - start)
  const days = Math.floor(seconds / 86400)
  const hms = [
    Math.floor(seconds / 3600) % 24,
    Math.floor(seconds / 60) % 60,
    seconds % 60,
  ]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
  return days ? `${formatDays(days)} ${hms}` : hms
}
