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

import { moveRank, resolveRankOrder } from './rankings'
import {
  balancedStrategy,
  sameStrategy,
  schema,
  strategy,
  strategyDefaults,
} from './strategy'

test('selecting a library strategy preserves channel data and group switches', () => {
  const existing = {
    ...strategyDefaults({}),
    enabled: true,
    auto: false,
    email: true,
    rules: [
      {
        id: 7,
        weight: 12,
        priority: 10,
        cost: 0.15,
        model: 'chat',
        image: false,
        balance_source: 'sub2api',
        balance_currency: 'CNY',
        balance_floor: 9,
      },
    ],
  }
  const settings = strategyDefaults({
    rank_order: ['cost', 'latency'],
    iq: true,
  })
  const applied = schema.parse({ ...existing, ...settings })
  assert.deepEqual(applied.rules, existing.rules)
  assert.equal(applied.auto, false)
  assert.equal(applied.email, true)
  assert.equal(applied.enabled, true)
  assert.deepEqual(applied.rank_order, ['cost', 'latency'])
  const snapshot = strategy.parse(applied)
  assert.ok(sameStrategy(snapshot, settings))
  assert.equal('rules' in snapshot, false)
  assert.equal('enabled' in snapshot, false)
  assert.equal('auto' in snapshot, false)
  assert.equal('email' in snapshot, false)
})

test('changing one criterion preserves the others and never mutates a stored strategy', () => {
  const old = strategyDefaults({})
  const moved = moveRank(old.rank_order, 3, 1)
  assert.deepEqual(moved, ['cost', 'latency', 'priority', 'success'])
  assert.deepEqual(old.rank_order, ['cost', 'priority', 'success', 'latency'])
  assert.ok(!sameStrategy(old, { ...old, rank_order: moved }))
  assert.ok(sameStrategy(old, { ...old, rank_order: [...old.rank_order] }))
  assert.deepEqual(resolveRankOrder({ ranking: 'success' }), [
    'success',
    'priority',
    'latency',
  ])
  assert.deepEqual(
    resolveRankOrder({ ranking: 'cache', rank_order: ['cost', 'cache'] }),
    ['cost']
  )
  for (const rank_order of [[], ['cost', 'cost'], ['bad']]) {
    assert.equal(strategy.safeParse({ ...old, rank_order }).success, false)
  }
  assert.deepEqual(resolveRankOrder({ rank_order: ['cache'] }), [
    'priority',
    'success',
    'latency',
  ])
  assert.equal(
    strategy.safeParse({ ...old, rank_order: ['cache'] }).success,
    false
  )
})

test('legacy windows survive the change to independent channel success thresholds', () => {
  const p = strategyDefaults({ window: 30, success: 95 })
  assert.equal(p.window, 30)
  assert.equal(p.short_success, 70)
  assert.equal(p.short_minimum, 10)
  assert.equal(p.long_days, 7)
  assert.equal(p.long_success, 90)
  assert.equal(p.long_minimum, 100)
  assert.ok(strategy.safeParse(p).success)
  assert.ok(!sameStrategy(p, { ...p, short_success: 68 }))
  for (const bad of [
    { long_days: 8 },
    { short_success: 91 },
    { long_minimum: 0 },
    { short_minimum: 1.5 },
  ]) {
    assert.equal(strategy.safeParse({ ...p, ...bad }).success, false)
  }
})

test('balanced defaults keep explicit zero and reject invalid bands', () => {
  const existing = strategyDefaults({ cost_band_percent: 0 })
  assert.equal(existing.cost_band_percent, 0)
  const balanced = strategy.parse({ ...existing, ...balancedStrategy() })
  assert.deepEqual(balanced.rank_order, ['cost', 'latency', 'success'])
  assert.equal(balanced.cost_band_percent, 50)
  assert.equal(balanced.slow_ms, 15000)
  assert.equal('cache_floor' in balanced, false)
  assert.equal('cache_minimum' in balanced, false)
  assert.equal(balanced.iq, existing.iq)
  assert.ok(!sameStrategy(balanced, { ...balanced, cost_band_percent: 0 }))
  for (const cost_band_percent of [-1, 101]) {
    assert.equal(
      strategy.safeParse({ ...balanced, cost_band_percent }).success,
      false
    )
  }
})
