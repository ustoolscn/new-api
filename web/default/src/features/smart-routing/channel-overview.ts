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

import { formatQuotaWithCurrency, getCurrencyLabel } from '@/lib/currency'

import type { Health } from './balance-reading'
import type { RankKey } from './rankings'

export type ChannelRow = {
  traffic_at?: number
  preferred_models?: string[]
  fallback_models?: string[]
  today_cost?: number | null
  today_billed?: number | null
  today_profit?: number | null
  balance_floor: number
  minimum?: number
  probe_minimum?: number
  auto: boolean
  ranking?: RankKey
  rank_order?: RankKey[]
  strategy_id?: number
  strategy_name?: string
  strategy_is_default?: boolean
  active_preset?: string
  group: string
  group_ratio: number
  id: number
  name: string
  enabled: boolean
  managed: boolean
  priority: number
  weight: number
  cost: number | null
  balance_source: string
  window_end: number
  window: number
  health: Health
}

export type ChannelTab = 'health' | 'money' | 'route'

export type RateWindow = {
  total: number
  passed?: number
  probes?: number
  probePassed?: number
  minimum?: number
  threshold?: number
  bad: boolean
}

export function successPercent(passed: number | undefined, total: number) {
  if (!total || passed == null) return '—'
  return `${((100 * passed) / total).toFixed(2)}%`
}

// Probes are a subset of each channel total. Older snapshots without the
// rate_probes field report a user-only rate_total. Do not subtract twice.
export function channelWindows(
  h: Pick<
    Health,
    'channel_users' | 'probes' | 'passed' | 'rate_bad' | 'success_limit'
  > &
    Partial<Health>
) {
  const legacy = h.rate_total == null
  const short: RateWindow = {
    total: h.rate_total ?? h.channel_users + h.probes,
    passed: legacy ? h.passed : h.rate_passed,
    probes: legacy ? h.probes : h.rate_probes,
    probePassed: legacy ? h.probe_passed : h.rate_probe_passed,
    minimum: h.rate_minimum,
    threshold: h.success_limit,
    bad: h.short_bad ?? h.rate_bad,
  }
  const long: RateWindow | undefined = h.long_days
    ? {
        total: h.long_total ?? 0,
        passed: h.long_passed,
        probes: h.long_probes,
        probePassed: h.long_probe_passed,
        minimum: h.long_minimum,
        threshold: h.long_limit,
        bad: !!h.long_bad,
      }
    : undefined
  return { short, long }
}

export function splitSamples(window: RateWindow) {
  const real = window.total - (window.probes ?? 0)
  let realPassed = window.passed
  if (window.probes) {
    realPassed =
      window.passed != null && window.probePassed != null
        ? window.passed - window.probePassed
        : undefined
  }
  return { real, realPassed }
}

export function trafficSource(
  row: { traffic_at?: number; health: Pick<Health, 'users' | 'probes'> },
  short: RateWindow
) {
  // The last 60 seconds can include in-flight requests with no final sample.
  if (row.traffic_at) return { kind: 'live' } as const
  if (row.health.users) return
  const { real } = splitSamples(short)
  if (real > 0) return { kind: 'other', count: real } as const
  if (short.probes || row.health.probes) return { kind: 'probe' } as const
}

export function durationLabel(ms: number | null) {
  if (ms == null) return '—'
  if (ms < 1000) return `${ms} ms`
  return `${(ms / 1000).toFixed(2)} s`
}

export function quotaAmount(value?: number | null, signed = false) {
  if (value == null || !Number.isFinite(value)) return '—'
  const amount = formatQuotaWithCurrency(Math.abs(value), {
    digitsLarge: 2,
    digitsSmall: 4,
    abbreviate: false,
  })
  let sign = value < 0 ? '−' : ''
  if (signed && value > 0) sign = '+'
  return sign + amount + (getCurrencyLabel() === 'Tokens' ? ' Tokens' : '')
}
