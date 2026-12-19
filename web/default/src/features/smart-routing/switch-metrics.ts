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

import { toIntlLocale } from '../../i18n/languages'

export type SwitchRecord = {
  id: number
  group: string
  interval_seconds?: Record<string, number>
  stamp: number
  models: string
  previous: string
  selected: string
  reason: string
  health_related: boolean
  detail: string
}

// Old history stores a single formatted string, ordered by channel ID.
// Match by ID, never by position. Unrecognized formats remain in the raw record.
function parseMetrics(text: string) {
  const request = text.match(
    /\b(request|histogram) (P\d+) (?:\((\d+) requests?\) )?(\d+)ms/
  )
  const slow = text.match(/>(\d+)ms (\d+\/\d+) \(([\d.]+)%, (\d+)min\)/)
  const iq = text.match(/\bIQ (\d+\/\d+) ([\d.]+)% \/ ([\d.]+)% (\S+)/)
  const balance = text.match(/ · ([\d.e+-]+) ([A-Z]+) \/ ([\d.e+-]+)/)
  return {
    rate: text.match(/^#\d+ ([\d.]+)%/)?.[1],
    latency: request?.[4],
    percentile: request?.[2],
    bucket: request?.[1] === 'histogram',
    samples: request?.[3],
    duration: text.match(/\btotal (\d+)ms/)?.[1],
    slow: slow && {
      ms: slow[1],
      fraction: slow[2],
      rate: slow[3],
      minutes: slow[4],
    },
    iq: iq && { fraction: iq[1], rate: iq[2], limit: iq[3], verdict: iq[4] },
    balance: balance && {
      value: balance[1],
      unit: balance[2],
      floor: balance[3],
    },
    cost: text.match(/×([\d.e+-]+)/)?.[1],
    cache: text.match(/cache P10 ([\d.]+)%/)?.[1],
  }
}

export function switchRows(
  e: Pick<SwitchRecord, 'detail' | 'previous' | 'selected'>
) {
  const metrics = new Map<string, ReturnType<typeof parseMetrics>>()
  for (const part of e.detail.split(/ · (?=#\d+\b)/)) {
    const id = part.match(/^#\d+\b/)?.[0]
    if (id) metrics.set(id, parseMetrics(part))
  }
  const rows = new Map<
    string,
    {
      id: string
      name: string
      before: boolean
      after: boolean
      metrics?: ReturnType<typeof parseMetrics>
    }
  >()
  for (const label of [e.previous, e.selected]) {
    for (const name of label.split(/ · (?=#\d+\b)/)) {
      const id = name.match(/^#\d+\b/)?.[0]
      if (!id) continue
      const before = label === e.previous || rows.has(id)
      const after = label === e.selected
      rows.set(id, {
        id,
        name: name.trim(),
        before,
        after,
        metrics: metrics.get(id),
      })
    }
  }
  return [...rows.values()]
}

export type SwitchRow = ReturnType<typeof switchRows>[number]

export function seconds(ms?: string) {
  return ms == null ? '—' : Number((Number(ms) / 1000).toFixed(3)) + ' s'
}

export function intervalText(totalSeconds: number, locale?: string) {
  let remaining = Math.max(0, Math.floor(totalSeconds))
  const resolved = toIntlLocale(locale)
  const units = [
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
    ['second', 1],
  ] as const
  return units
    .flatMap(([unit, size]) => {
      const count = Math.floor(remaining / size)
      remaining %= size
      return count
        ? [
            new Intl.NumberFormat(resolved, {
              style: 'unit',
              unit,
              unitDisplay: 'narrow',
            }).format(count),
          ]
        : []
    })
    .join(' ')
}

export function switchValue(reason: string, row: SwitchRow) {
  const m = row.metrics
  if (!m) return ''
  switch (reason) {
    case 'slow':
      return m.slow ? m.slow.fraction + ' · ' + Number(m.slow.rate) + '%' : ''
    case 'latency':
    case 'prefer_latency':
      return m.latency
        ? seconds(m.latency)
        : m.duration
          ? seconds(m.duration)
          : ''
    case 'duration':
      return m.duration ? seconds(m.duration) : ''
    case 'cost':
      return m.cost ? '×' + m.cost : ''
    case 'rate':
    case 'prefer_success':
      return m.rate ? Number(m.rate) + '%' : ''
    case 'iq':
    case 'iq_latest':
      return m.iq?.fraction ?? ''
    case 'balance':
      return m.balance
        ? Number(m.balance.value).toFixed(2) + ' ' + m.balance.unit
        : ''
    case 'cache_low':
    case 'prefer_cache':
      return m.cache ? m.cache + '%' : ''
    default:
      return ''
  }
}
