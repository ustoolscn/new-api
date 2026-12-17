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

import dayjs from '@/lib/dayjs'

import {
  buildChannelUsageSeries,
  getChannelUsagePresetRange,
  resolveChannelUsageDateRange,
} from './channel-usage'

test('computes preset date ranges accurately', () => {
  assert.deepEqual(getChannelUsagePresetRange('today', '2026-05-15'), {
    startDate: '2026-05-15',
    endDate: '2026-05-15',
  })
  assert.deepEqual(getChannelUsagePresetRange('last_7_days', '2026-05-15'), {
    startDate: '2026-05-09',
    endDate: '2026-05-15',
  })
  assert.deepEqual(getChannelUsagePresetRange('this_month', '2026-05-15'), {
    startDate: '2026-05-01',
    endDate: '2026-05-15',
  })
  assert.deepEqual(getChannelUsagePresetRange('last_30_days', '2026-05-15'), {
    startDate: '2026-04-16',
    endDate: '2026-05-15',
  })
  assert.deepEqual(getChannelUsagePresetRange('last_90_days', '2026-05-15'), {
    startDate: '2026-02-15',
    endDate: '2026-05-15',
  })
})

test('validates date ranges and enforces 366-day max window', () => {
  const valid = resolveChannelUsageDateRange('2026-05-01', '2026-05-07')
  assert.equal(valid.valid, true)
  assert.equal(valid.dayCount, 7)
  assert.equal(valid.supportsHourly, true)

  const eightDays = resolveChannelUsageDateRange('2026-05-01', '2026-05-08')
  assert.equal(eightDays.valid, true)
  assert.equal(eightDays.supportsHourly, false)

  const reversed = resolveChannelUsageDateRange('2026-05-10', '2026-05-01')
  assert.equal(reversed.valid, false)
  assert.equal(reversed.errorReason, 'reversed')

  const tooLarge = resolveChannelUsageDateRange('2025-01-01', '2026-01-05')
  assert.equal(tooLarge.valid, false)
  assert.equal(tooLarge.errorReason, 'too_large')

  const badDate = resolveChannelUsageDateRange('2026-02-30', '2026-03-01')
  assert.equal(badDate.valid, false)
  assert.equal(badDate.errorReason, 'invalid')
})

test('aggregates hourly buckets into zero-filled daily series', () => {
  const day1Hour2 = dayjs('2026-05-01').startOf('day').add(2, 'hour').unix()
  const day1Hour14 = dayjs('2026-05-01').startOf('day').add(14, 'hour').unix()
  const day3Hour9 = dayjs('2026-05-03').startOf('day').add(9, 'hour').unix()
  const outOfRange = dayjs('2026-05-04').startOf('day').unix()

  const series = buildChannelUsageSeries(
    [
      { timestamp: day1Hour2, quota: 100, request_count: 2, token_used: 500 },
      { timestamp: day1Hour14, quota: 250, request_count: 3, token_used: 900 },
      { timestamp: day3Hour9, quota: 400, request_count: 5, token_used: 1200 },
      { timestamp: outOfRange, quota: 999, request_count: 9, token_used: 9999 },
    ],
    '2026-05-01',
    '2026-05-03',
    'day'
  )

  assert.equal(series.length, 3)
  assert.equal(series[0].key, '2026-05-01')
  assert.equal(series[0].label, '05-01')
  assert.equal(series[0].quota, 350)
  assert.equal(series[0].request_count, 5)
  assert.equal(series[0].token_used, 1400)

  assert.equal(series[1].key, '2026-05-02')
  assert.equal(series[1].quota, 0)
  assert.equal(series[1].request_count, 0)
  assert.equal(series[1].token_used, 0)

  assert.equal(series[2].key, '2026-05-03')
  assert.equal(series[2].quota, 400)
  assert.equal(series[2].request_count, 5)
  assert.equal(series[2].token_used, 1200)
})

test('builds zero-filled hourly series for short ranges and falls back to daily above 7 days', () => {
  const startOfDay = dayjs('2026-05-01').startOf('day').unix()
  const hour5 = startOfDay + 5 * 3600

  const hourly = buildChannelUsageSeries(
    [{ timestamp: hour5, quota: 600, request_count: 4, token_used: 2000 }],
    '2026-05-01',
    '2026-05-01',
    'hour'
  )
  assert.equal(hourly.length, 24)
  assert.equal(hourly[5].label, '05:00')
  assert.equal(hourly[5].quota, 600)
  assert.equal(hourly[5].request_count, 4)
  assert.equal(hourly[5].token_used, 2000)
  assert.equal(hourly[0].quota, 0)

  const fallbackDaily = buildChannelUsageSeries(
    [{ timestamp: hour5, quota: 600, request_count: 4, token_used: 2000 }],
    '2026-05-01',
    '2026-05-10',
    'hour'
  )
  assert.equal(fallbackDaily.length, 10)
  assert.equal(fallbackDaily[0].key, '2026-05-01')
  assert.equal(fallbackDaily[0].quota, 600)
})

test('keeps legacy usage outside profit and combines losses with profitable hours', () => {
  const timestamp = dayjs('2026-05-01').startOf('day').unix()
  const bucket = { timestamp, quota: 150, request_count: 1, token_used: 10 }
  const rows = [
    bucket,
    { ...bucket, costed_count: 1, costed_quota: 150, cost_quota: 30 },
    {
      ...bucket,
      timestamp: timestamp + 3600,
      costed_count: 1,
      costed_quota: 150,
      cost_quota: 180,
    },
  ]
  const day = buildChannelUsageSeries(
    rows,
    '2026-05-01',
    '2026-05-01',
    'day'
  )[0]
  assert.equal(day.costed_count, 2)
  assert.equal(day.quota, 450)
  assert.equal(day.costed_quota - day.cost_quota, 90)
  const hour = buildChannelUsageSeries(rows, '2026-05-01', '2026-05-01', 'hour')
  assert.equal(hour[0].costed_quota - hour[0].cost_quota, 120)
  assert.equal(hour[1].costed_quota - hour[1].cost_quota, -30)
})
