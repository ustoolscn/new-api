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
import type {
  ServiceStatusMetric,
  ServiceStatusPoint,
  ServiceStatusSnapshot,
} from '../types'

const SUPPORTED_PERCENTILES = new Set([
  'p10',
  'p25',
  'p50',
  'p75',
  'p90',
  'p95',
  'p99',
])

export type ServiceStatusDisplayConfig = {
  showRequestCount: boolean
  showTtft: boolean
  ttftPercentileLabel: string
  showCacheHitRate: boolean
  cachePercentileLabel: string
}

function formatPercentileLabel(
  raw: string | undefined,
  fallback: string
): string {
  const normalized = (raw ?? '').trim().toLowerCase()
  if (SUPPORTED_PERCENTILES.has(normalized)) {
    return normalized.toUpperCase()
  }
  return fallback.toUpperCase()
}

export function resolveServiceStatusDisplayConfig(
  snapshot?: ServiceStatusSnapshot
): ServiceStatusDisplayConfig {
  return {
    showRequestCount: snapshot?.show_request_count ?? true,
    showTtft: snapshot?.show_ttft ?? true,
    ttftPercentileLabel: formatPercentileLabel(
      snapshot?.ttft_percentile,
      'p50'
    ),
    showCacheHitRate: snapshot?.show_cache_hit_rate === true,
    cachePercentileLabel: formatPercentileLabel(
      snapshot?.cache_hit_rate_percentile,
      'p10'
    ),
  }
}

export function resolveTtftMs(
  source?: Pick<
    ServiceStatusMetric | ServiceStatusPoint,
    'ttft_ms' | 'p50_ttft_ms' | 'p75_ttft_ms'
  >
): number | null {
  if (!source) return null
  return source.ttft_ms ?? source.p50_ttft_ms ?? source.p75_ttft_ms ?? null
}
