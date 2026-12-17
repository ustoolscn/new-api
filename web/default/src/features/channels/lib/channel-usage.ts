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
import dayjs from '@/lib/dayjs'

import type {
  ChannelMargin,
  ChannelUsageBucket,
  ChannelUsageGranularity,
} from '../types'

export const CHANNEL_USAGE_DATE_FORMAT = 'YYYY-MM-DD'
export const MAX_CHANNEL_USAGE_DAYS = 366
export const MAX_CHANNEL_USAGE_RANGE_SECONDS =
  MAX_CHANNEL_USAGE_DAYS * 24 * 60 * 60
export const MAX_HOURLY_GRANULARITY_DAYS = 7

export type ChannelUsageRangePreset =
  | 'today'
  | 'last_7_days'
  | 'last_30_days'
  | 'this_month'
  | 'last_90_days'

export interface ChannelUsageDateRange {
  startDate: string
  endDate: string
}

export interface ResolvedChannelUsageRange {
  valid: boolean
  errorReason?: 'invalid' | 'reversed' | 'too_large'
  startTimestamp: number
  endTimestamp: number
  dayCount: number
  supportsHourly: boolean
}

export interface ChannelUsageSeriesPoint extends ChannelMargin {
  key: string
  label: string
  fullLabel: string
  timestamp: number
  quota: number
  request_count: number
  token_used: number
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

export function getChannelUsagePresetRange(
  preset: ChannelUsageRangePreset,
  referenceDate?: Date | string | number
): ChannelUsageDateRange {
  const now = referenceDate !== undefined ? dayjs(referenceDate) : dayjs()
  const endDate = now.format(CHANNEL_USAGE_DATE_FORMAT)

  switch (preset) {
    case 'today':
      return { startDate: endDate, endDate }
    case 'last_7_days':
      return {
        startDate: now.subtract(6, 'day').format(CHANNEL_USAGE_DATE_FORMAT),
        endDate,
      }
    case 'this_month':
      return {
        startDate: now.startOf('month').format(CHANNEL_USAGE_DATE_FORMAT),
        endDate,
      }
    case 'last_90_days':
      return {
        startDate: now.subtract(89, 'day').format(CHANNEL_USAGE_DATE_FORMAT),
        endDate,
      }
    case 'last_30_days':
    default:
      return {
        startDate: now.subtract(29, 'day').format(CHANNEL_USAGE_DATE_FORMAT),
        endDate,
      }
  }
}

export function resolveChannelUsageDateRange(
  startDate: string,
  endDate: string
): ResolvedChannelUsageRange {
  if (!DATE_PATTERN.test(startDate) || !DATE_PATTERN.test(endDate)) {
    return {
      valid: false,
      errorReason: 'invalid',
      startTimestamp: 0,
      endTimestamp: 0,
      dayCount: 0,
      supportsHourly: false,
    }
  }

  const start = dayjs(startDate).startOf('day')
  const endDay = dayjs(endDate).startOf('day')
  if (
    !start.isValid() ||
    !endDay.isValid() ||
    start.format(CHANNEL_USAGE_DATE_FORMAT) !== startDate ||
    endDay.format(CHANNEL_USAGE_DATE_FORMAT) !== endDate
  ) {
    return {
      valid: false,
      errorReason: 'invalid',
      startTimestamp: 0,
      endTimestamp: 0,
      dayCount: 0,
      supportsHourly: false,
    }
  }

  const endExclusive = endDay.add(1, 'day').startOf('day')
  const startTimestamp = start.unix()
  const endTimestamp = endExclusive.unix()
  const dayCount = endDay.diff(start, 'day') + 1

  if (dayCount <= 0 || endTimestamp <= startTimestamp) {
    return {
      valid: false,
      errorReason: 'reversed',
      startTimestamp,
      endTimestamp,
      dayCount: 0,
      supportsHourly: false,
    }
  }

  if (
    dayCount > MAX_CHANNEL_USAGE_DAYS ||
    endTimestamp - startTimestamp > MAX_CHANNEL_USAGE_RANGE_SECONDS
  ) {
    return {
      valid: false,
      errorReason: 'too_large',
      startTimestamp,
      endTimestamp,
      dayCount,
      supportsHourly: false,
    }
  }

  return {
    valid: true,
    startTimestamp,
    endTimestamp,
    dayCount,
    supportsHourly: dayCount <= MAX_HOURLY_GRANULARITY_DAYS,
  }
}

export function buildChannelUsageSeries(
  hourlyBuckets: (Omit<ChannelUsageBucket, keyof ChannelMargin> &
    Partial<ChannelMargin>)[],
  startDate: string,
  endDate: string,
  granularity: ChannelUsageGranularity
): ChannelUsageSeriesPoint[] {
  const range = resolveChannelUsageDateRange(startDate, endDate)
  if (!range.valid) {
    return []
  }

  const effectiveGranularity: ChannelUsageGranularity =
    granularity === 'hour' && range.supportsHourly ? 'hour' : 'day'

  if (effectiveGranularity === 'hour') {
    const bucketByTimestamp = new Map<number, ChannelUsageBucket>()
    for (const raw of hourlyBuckets) {
      const bucket = { costed_count: 0, costed_quota: 0, cost_quota: 0, ...raw }
      const existing = bucketByTimestamp.get(bucket.timestamp)
      if (existing) {
        existing.quota += bucket.quota
        existing.costed_count += bucket.costed_count
        existing.costed_quota += bucket.costed_quota
        existing.cost_quota += bucket.cost_quota
        existing.request_count += bucket.request_count
        existing.token_used += bucket.token_used
      } else {
        bucketByTimestamp.set(bucket.timestamp, { ...bucket })
      }
    }

    const points: ChannelUsageSeriesPoint[] = []
    const isSingleDay = range.dayCount === 1
    // Align first bucket to the hour boundary matching quota_data.created_at
    const firstHour =
      range.startTimestamp % 3600 === 0
        ? range.startTimestamp
        : range.startTimestamp + (3600 - (range.startTimestamp % 3600))

    for (let ts = firstHour; ts < range.endTimestamp; ts += 3600) {
      const d = dayjs.unix(ts)
      const hit = bucketByTimestamp.get(ts)
      const fullLabel = d.format('YYYY-MM-DD HH:00')
      points.push({
        key: fullLabel,
        label: isSingleDay ? d.format('HH:00') : d.format('MM-DD HH:00'),
        fullLabel,
        timestamp: ts,
        quota: hit?.quota ?? 0,
        costed_count: hit?.costed_count ?? 0,
        costed_quota: hit?.costed_quota ?? 0,
        cost_quota: hit?.cost_quota ?? 0,
        request_count: hit?.request_count ?? 0,
        token_used: hit?.token_used ?? 0,
      })
    }
    return points
  }

  const dailyTotals = new Map<
    string,
    ChannelMargin & { quota: number; request_count: number; token_used: number }
  >()
  for (const raw of hourlyBuckets) {
    const bucket = { costed_count: 0, costed_quota: 0, cost_quota: 0, ...raw }
    if (
      bucket.timestamp < range.startTimestamp ||
      bucket.timestamp >= range.endTimestamp
    ) {
      continue
    }
    const dayKey = dayjs
      .unix(bucket.timestamp)
      .format(CHANNEL_USAGE_DATE_FORMAT)
    const current = dailyTotals.get(dayKey)
    if (current) {
      current.quota += bucket.quota
      current.costed_count += bucket.costed_count
      current.costed_quota += bucket.costed_quota
      current.cost_quota += bucket.cost_quota
      current.request_count += bucket.request_count
      current.token_used += bucket.token_used
    } else {
      dailyTotals.set(dayKey, {
        quota: bucket.quota,
        costed_count: bucket.costed_count,
        costed_quota: bucket.costed_quota,
        cost_quota: bucket.cost_quota,
        request_count: bucket.request_count,
        token_used: bucket.token_used,
      })
    }
  }

  const start = dayjs(startDate).startOf('day')
  const end = dayjs(endDate).startOf('day')
  const spansMultipleYears = start.year() !== end.year()
  const points: ChannelUsageSeriesPoint[] = []

  let cursor = start
  for (let i = 0; i < range.dayCount; i++) {
    const dayKey = cursor.format(CHANNEL_USAGE_DATE_FORMAT)
    const hit = dailyTotals.get(dayKey)
    points.push({
      key: dayKey,
      label: spansMultipleYears
        ? cursor.format('YY-MM-DD')
        : cursor.format('MM-DD'),
      fullLabel: dayKey,
      timestamp: cursor.unix(),
      quota: hit?.quota ?? 0,
      costed_count: hit?.costed_count ?? 0,
      costed_quota: hit?.costed_quota ?? 0,
      cost_quota: hit?.cost_quota ?? 0,
      request_count: hit?.request_count ?? 0,
      token_used: hit?.token_used ?? 0,
    })
    cursor = cursor.add(1, 'day')
  }

  return points
}
