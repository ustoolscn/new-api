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
  channelWindows,
  splitSamples,
  successPercent,
  trafficSource,
  durationLabel,
} from './channel-overview'

const snapshot = {
  channel_users: 291,
  probes: 10,
  probe_passed: 10,
  passed: 301,
  success_limit: 50,
  rate_bad: false,
}

test('each window shows the request and probe fractions that contribute to its success rate', () => {
  const { short, long } = channelWindows({
    ...snapshot,
    rate_total: 301,
    rate_passed: 301,
    rate_probes: 10,
    rate_probe_passed: 10,
    long_total: 6136,
    long_passed: 6128,
    long_probes: 1687,
    long_probe_passed: 1686,
    long_days: 7,
  })
  assert.deepEqual(splitSamples(short), { real: 291, realPassed: 291 })
  assert.equal(successPercent(short.passed, short.total), '100.00%')
  assert.ok(long)
  assert.deepEqual(splitSamples(long), { real: 4449, realPassed: 4442 })
  assert.equal(successPercent(long.passed, long.total), '99.87%')
})

test('a failed probe counts once and only the failing window is highlighted', () => {
  const { short, long } = channelWindows({
    ...snapshot,
    rate_total: 11,
    rate_passed: 10,
    rate_probes: 10,
    rate_probe_passed: 9,
    short_bad: false,
    long_bad: true,
    rate_bad: true,
    long_days: 5,
    long_total: 100,
    long_passed: 82,
    long_probes: 50,
    long_probe_passed: 40,
  })
  assert.deepEqual(splitSamples(short), { real: 1, realPassed: 1 })
  assert.equal(successPercent(short.passed, short.total), '90.91%')
  assert.equal(short.bad, false)
  assert.equal(long?.bad, true)
})

test('older snapshots retain their original user-only or combined denominator', () => {
  const old = channelWindows({ ...snapshot, rate_total: 291, rate_passed: 290 })
  assert.deepEqual(splitSamples(old.short), { real: 291, realPassed: 290 })
  assert.equal(old.long, undefined)
  const legacy = channelWindows(snapshot)
  assert.equal(legacy.short.total, 301)
  assert.deepEqual(splitSamples(legacy.short), { real: 291, realPassed: 291 })
  assert.equal(
    splitSamples({ ...legacy.short, probePassed: undefined }).realPassed,
    undefined
  )
})

test('live dispatch takes precedence, and only real traffic outside the group gets a cross-group badge', () => {
  const probeOnly = { total: 10, probes: 10, bad: false }
  const quiet = { health: { users: 0, probes: 10 } }
  assert.equal(
    trafficSource({ ...quiet, traffic_at: 123 }, probeOnly)?.kind,
    'live'
  )
  assert.equal(trafficSource(quiet, probeOnly)?.kind, 'probe')
  const oneRequest = { ...probeOnly, total: 11 }
  assert.deepEqual(trafficSource(quiet, oneRequest), {
    kind: 'other',
    count: 1,
  })
  assert.equal(
    trafficSource({ health: { users: 1, probes: 10 } }, oneRequest),
    undefined
  )
  assert.equal(
    trafficSource(
      { health: { users: 0, probes: 0 } },
      { total: 0, bad: false }
    ),
    undefined
  )
})

test('no samples, zero successes, subsecond and multi-second timings remain distinguishable', () => {
  assert.equal(successPercent(0, 0), '—')
  assert.equal(successPercent(0, 10), '0.00%')
  assert.equal(durationLabel(null), '—')
  assert.equal(durationLabel(240), '240 ms')
  assert.equal(durationLabel(3375), '3.38 s')
})
