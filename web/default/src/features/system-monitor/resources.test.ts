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
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  nodeUptime,
  resourceBytes,
  resourcePercent,
  summarizeNodes,
  type MonitorNode,
  type NodeResources,
} from './resources'

function node(id: string, overrides: Partial<NodeResources> = {}): MonitorNode {
  return {
    id,
    master: false,
    started_at: 20,
    last_seen_at: 42,
    stale: false,
    resources: {
      sampled_at: 42,
      logical_cpus: 2,
      cpu: { usage_percent: 0 },
      memory: { used_bytes: 0, available_bytes: 0 },
      storage: { total_bytes: 0, used_bytes: 0, free_bytes: 0 },
      process: {
        allocated_bytes: 0,
        heap_bytes: 0,
        system_bytes: 0,
        gc_cycles: 0,
        goroutines: 1,
      },
      cache: {
        active_disk_files: 0,
        current_disk_usage_bytes: 0,
        active_memory_buffers: 0,
        current_memory_usage_bytes: 0,
        disk_cache_hits: 0,
        memory_cache_hits: 0,
        disk_cache_max_bytes: 0,
      },
      disk_cache_enabled: false,
      guard: { enabled: false, cpu: 0, memory: 0, disk: 0 },
      ...overrides,
    },
  }
}

test('each resource reports the busiest online node and both network rates share an owner', () => {
  const a = node('a', {
    cpu: { usage_percent: 81 },
    network: { received_per_sec: 120, sent_per_sec: 20 },
    guard: {
      enabled: true,
      cpu: 80,
      memory: 0,
      disk: 0,
      exceeded: ['cpu', 'memory'],
    },
  })
  const b = node('b', {
    memory: {
      usage_percent: 73,
      used_bytes: 73,
      available_bytes: 27,
      total_bytes: 100,
    },
    network: { received_per_sec: 60, sent_per_sec: 90 },
  })
  const c = node('c', {
    storage: {
      total_bytes: 100,
      used_bytes: 31,
      free_bytes: 69,
      used_percent: 31,
    },
  })
  const s = summarizeNodes([
    a,
    b,
    c,
    { ...node('d', { cpu: { usage_percent: 99 } }), stale: true },
  ])
  assert.equal(s.online, 3)
  assert.equal(s.cpu.owner, a)
  assert.equal(s.memory.owner, b)
  assert.equal(s.disk.owner, c)
  assert.equal(s.network.owner, b)
  assert.equal(s.network.value, 150)
  assert.deepEqual(s.exceeded, [a])
})

test('unknown samples do not replace real zeroes or invent resource owners', () => {
  const s = summarizeNodes([
    node('idle'),
    { ...node('legacy'), resources: undefined },
    node('n/a', { cpu: { usage_percent: Number.NaN } }),
  ])
  assert.equal(s.missing, 1)
  assert.equal(s.cpu.value, 0)
  assert.equal(s.cpu.owner?.id, 'idle')
  assert.equal(s.memory.owner, undefined)
  assert.equal(s.network.value, undefined)
  assert.equal(summarizeNodes([]).online, 0)
})

test('byte and uptime labels distinguish missing values from zero', () => {
  assert.equal(resourcePercent(undefined), '—')
  assert.equal(resourcePercent(0), '0%')
  assert.equal(resourceBytes(0), '0 B')
  assert.equal(resourceBytes(1024 ** 3), '1 GiB')
  assert.equal(resourceBytes(-1), '—')
  const formatDays = (days: number) => `${days}d`
  assert.equal(nodeUptime(2, 1, formatDays), '—')
  assert.equal(nodeUptime(10, 10, formatDays), '00:00:00')
  assert.equal(nodeUptime(100, 86400 + 3761, formatDays), '1d 01:01:01')
})
