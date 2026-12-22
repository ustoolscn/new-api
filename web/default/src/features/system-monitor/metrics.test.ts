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
  latency,
  perSecond,
  trendData,
  type Metrics,
  type Point,
} from './metrics'

const empty: Metrics = {
  requests: 0,
  errors: 0,
  http_4xx: 0,
  http_5xx: 0,
  status_499: 0,
  client: 0,
  upstream: 0,
  gateway: 0,
  unknown: 0,
  in_bytes: 0,
  out_bytes: 0,
  duration: null,
  first_byte: null,
  ttft: null,
}
const point: Point = {
  start: 1000,
  seconds: 10,
  web: empty,
  api: empty,
  all: { ...empty, requests: 20 },
  relay: {
    ...empty,
    requests: 15,
    errors: 2,
    in_bytes: 400,
    out_bytes: 150,
    duration: { samples: 13, p50: 40, p75: 80, p90: 110 },
    ttft: { samples: 1, p50: 0, p75: 0, p90: 0 },
  },
}

test('uses the observed seconds for partial buckets and keeps scopes separate', () => {
  const [relay] = trendData([point], 'relay', 'duration')
  assert.deepEqual(relay, {
    start: 1000,
    cpu: null,
    memory: null,
    disk: null,
    rps: 1.5,
    failed: 0.2,
    inbound: 40,
    outbound: 15,
    p50: 40,
    p75: 80,
    p90: 110,
  })
  assert.equal(trendData([point], 'all', 'duration')[0].rps, 2)
  assert.equal(trendData([point], 'web', 'duration')[0].rps, 0)
  assert.equal(perSecond(4, 0), 0)
})

test('latency series leaves gaps for missing samples and keeps a sub-ms reading', () => {
  const trend = trendData(
    [point, { ...point, start: 1010, relay: empty }],
    'relay',
    'ttft'
  )
  assert.equal(trend[0].p50, 0)
  assert.equal(trend[1].p50, null)
  assert.equal(latency(trend[0].p90), '<1 ms')
  assert.equal(latency(trend[1].p90), '—')
  assert.equal(latency(1210), '1.21 s')
  assert.equal(latency(120000), '2.00 min')
})

test('resource peaks are independent of the selected request type', () => {
  const minute = { ...point, resources: { cpu: 0, memory: 63.5 } }
  const [item] = trendData([minute], 'web', 'duration')
  assert.equal(item.cpu, 0)
  assert.equal(item.memory, 63.5)
  assert.equal(item.disk, null)
})
