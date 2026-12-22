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

import { intervalText, switchRows, switchValue } from './switch-metrics'

test('switches follow the route direction even with a preset and lower destination ID', () => {
  const [from, to] = switchRows({
    previous: '#364 天马',
    selected: '#220 EBondAI',
    detail:
      'GPT特惠 (2) · #220 100.00% >30000ms 0/3 (0.00%, 3min) histogram P50 3000ms ×0.02857 · 11.724 USD / 10 IQ 5/5 100.00% / 90.00% pass · #364 100.00% >30000ms 0/4 (0.00%, 3min) request P50 (4 requests) 15187ms ×0.01714 · 120.23 USD / 10 IQ 5/5 100.00% / 90.00% pass',
  })
  assert.equal(switchValue('latency', from), '15.187 s')
  assert.equal(from.metrics?.samples, '4')
  assert.equal(to.metrics?.bucket, true)
  assert.equal(to.metrics?.balance?.unit, 'USD')
  assert.equal(switchValue('cost', to), '×0.02857')
  assert.equal(to.metrics?.iq?.fraction, '5/5')
})
test('slow burst is distinct from median, parallel changes and unknown formats are preserved', () => {
  const rows = switchRows({
    previous: '#182 APIKEY · #2 B',
    selected: '#2 B · #330 米醋',
    detail:
      '#182 100.00% >15000ms 3/13 (23.08%, 3min) request P50 (13 requests) 6679ms · #330 100.00%',
  })
  assert.equal(switchValue('slow', rows[0]), '3/13 · 23.08%')
  assert.equal(rows.length, 3)
  assert.ok(rows[1].before && rows[1].after)
  assert.equal(switchValue('latency', rows[1]), '')
  assert.deepEqual(
    switchRows({ previous: '—', selected: 'legacy', detail: '' }),
    []
  )
})

test('historical channel rates retain both denominators and ignore probe totals', () => {
  const [old, replacement] = switchRows({
    previous: '#404 A',
    selected: '#364 B',
    detail:
      'GPT · #364 real 0/0 10min >=70% min 10 long 0/0 7d >=90% min 100 probes 10/10 · #404 real 318/325 10min >=70% min 10 long 890/1000 7d >=90% min 100 probes 9/10 request P50 (200 requests) 725ms',
  })
  assert.equal(switchValue('rate', old), '97.85%')
  assert.equal(switchValue('long_rate', old), '89%')
  assert.equal(old.metrics?.short?.window, 10)
  assert.equal(old.metrics?.short?.threshold, 70)
  assert.equal(old.metrics?.long?.minimum, 100)
  assert.equal(old.metrics?.probes, '9/10')
  assert.equal(old.metrics?.includesProbes, false)
  assert.equal(old.metrics?.longProbes, undefined)
  assert.equal(old.metrics?.latency, '725')
  assert.equal(switchValue('rate', replacement), '')
  assert.equal(replacement.metrics?.long?.enough, false)
})

test('combined success rates use the stored fractions without adding probes twice', () => {
  const [old, replacement] = switchRows({
    previous: '#404 A',
    selected: '#364 B',
    detail:
      'GPT · #364 combined 10/10 10min >=50% min 10 long 100/100 7d >=95% min 100 probes 10/10 long_probes 100/100 · #404 combined 327/335 10min >=50% min 10 long 921/940 7d >=95% min 100 probes 9/10 long_probes 310/315',
  })
  assert.equal(switchValue('rate', old), '97.61%')
  assert.equal(switchValue('long_rate', old), '97.98%')
  assert.equal(old.metrics?.includesProbes, true)
  assert.equal(old.metrics?.probes, '9/10')
  assert.equal(old.metrics?.longProbes, '310/315')
  assert.equal(old.metrics?.short?.threshold, 50)
  assert.equal(switchValue('rate', replacement), '100%')
  assert.equal(replacement.metrics?.long?.enough, true)
})

test('intervalText handles non-BCP47 i18next codes like zhCN and zhTW without throwing', () => {
  for (const locale of [
    'zhCN',
    'zhTW',
    'en',
    'ja',
    'invalid_code',
    undefined,
  ]) {
    const formatted = intervalText(3665, locale)
    assert.ok(
      formatted.length > 0,
      `expected non-empty output for ${String(locale)}`
    )
  }
  assert.equal(intervalText(90, 'en'), '1m 30s')
})
