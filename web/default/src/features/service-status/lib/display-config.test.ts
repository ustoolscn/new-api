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
import { describe, test } from 'node:test'

import type { ServiceStatusSnapshot } from '../types'
import {
  resolveServiceStatusDisplayConfig,
  resolveTtftMs,
} from './display-config'

function makeSnapshot(
  overrides: Partial<ServiceStatusSnapshot> = {}
): ServiceStatusSnapshot {
  return {
    show_cache_hit_rate: true,
    generated_at: 0,
    start_timestamp: 0,
    end_timestamp: 0,
    granularity: 'hour',
    is_current_period: true,
    periods: [],
    overall: {
      name: 'overall',
      request_count: 100,
      success_count: 99,
      success_rate: 99,
      cache_hit_rate: 60,
      p50_ttft_ms: 1200,
      series: [],
    },
    groups: [],
    groups_total: 0,
    groups_truncated: false,
    ...overrides,
  }
}

describe('resolveServiceStatusDisplayConfig', () => {
  test('defaults to showing requests and P50 TTFT with P10 cache fallback', () => {
    const config = resolveServiceStatusDisplayConfig(makeSnapshot())
    assert.deepEqual(config, {
      showRequestCount: true,
      showTtft: true,
      ttftPercentileLabel: 'P50',
      showCacheHitRate: true,
      cachePercentileLabel: 'P10',
    })
  })

  test('respects admin visibility toggles and configured percentiles', () => {
    const config = resolveServiceStatusDisplayConfig(
      makeSnapshot({
        show_request_count: false,
        show_ttft: true,
        ttft_percentile: 'p90',
        show_cache_hit_rate: true,
        cache_hit_rate_percentile: 'p75',
      })
    )
    assert.deepEqual(config, {
      showRequestCount: false,
      showTtft: true,
      ttftPercentileLabel: 'P90',
      showCacheHitRate: true,
      cachePercentileLabel: 'P75',
    })
  })

  test('falls back safely on invalid percentile strings', () => {
    const config = resolveServiceStatusDisplayConfig(
      makeSnapshot({
        ttft_percentile: 'p999',
        cache_hit_rate_percentile: '',
      })
    )
    assert.equal(config.ttftPercentileLabel, 'P50')
    assert.equal(config.cachePercentileLabel, 'P10')
  })
})

describe('resolveTtftMs', () => {
  test('prefers configured ttft_ms and falls back to legacy p50/p75 fields', () => {
    assert.equal(
      resolveTtftMs({ ttft_ms: 2100, p50_ttft_ms: 1200, p75_ttft_ms: 1600 }),
      2100
    )
    assert.equal(resolveTtftMs({ p50_ttft_ms: 1200, p75_ttft_ms: 1600 }), 1200)
    assert.equal(resolveTtftMs({ p50_ttft_ms: null, p75_ttft_ms: 1600 }), 1600)
    assert.equal(resolveTtftMs({ p50_ttft_ms: null, p75_ttft_ms: null }), null)
  })
})
