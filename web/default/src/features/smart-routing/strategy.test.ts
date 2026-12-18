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
  groupCopy,
  sameStrategy,
  schema,
  strategy,
  strategyDefaults,
} from './strategy'

test('selecting a shared cache strategy preserves channel data and group switches', () => {
  const existing = {
    ...strategyDefaults({}, 'q'),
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
  const settings = strategyDefaults(
    {
      rank_order: ['cost', 'cache', 'latency'],
      cache_floor: 72.5,
      cache_minimum: 7,
      iq: true,
    },
    'q'
  )
  const applied = schema.parse({ ...existing, ...settings })
  assert.deepEqual(applied.rules, existing.rules)
  assert.equal(applied.auto, false)
  assert.equal(applied.email, true)
  assert.equal(applied.enabled, true)
  assert.equal(applied.cache_minimum, 7)
  assert.equal(applied.cache_floor, 72.5)
  assert.deepEqual(applied.rank_order, ['cost', 'cache', 'latency'])
  const snapshot = strategy.parse(applied)
  assert.ok(sameStrategy(snapshot, settings))
  assert.equal('rules' in snapshot, false)
  assert.equal('enabled' in snapshot, false)
  assert.equal('auto' in snapshot, false)
  assert.equal('email' in snapshot, false)
})

test('copying a shared strategy never overwrites a different local strategy', () => {
  const old = { name: '通用', settings: strategyDefaults({}, 'q') }
  const item = {
    name: old.name,
    settings: strategyDefaults({ ranking: 'cache' }, 'q'),
  }
  const copy = groupCopy(item, [old])
  assert.equal(copy.name, '通用 (2)')
  assert.equal(old.settings.rank_order[0], 'cost')
  assert.equal(copy.settings.cache_minimum, 5)
  assert.equal(groupCopy(item, [old, copy]), copy)
  assert.equal(groupCopy(old, [old]), old)
  assert.equal(
    sameStrategy(item.settings, { ...item.settings, cache_minimum: 7 }),
    false
  )
})

test('changing one criterion preserves the others and never mutates a stored strategy', () => {
  const old = strategyDefaults({}, 'q')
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
    ['cost', 'cache']
  )
  for (const rank_order of [[], ['cost', 'cost'], ['bad']]) {
    assert.equal(strategy.safeParse({ ...old, rank_order }).success, false)
  }
  for (const cache_floor of [-1, 100.01]) {
    assert.equal(strategy.safeParse({ ...old, cache_floor }).success, false)
  }
})

test('balanced defaults keep explicit zero and reject invalid bands', () => {
  const existing = strategyDefaults({ cost_band_percent: 0 }, 'q')
  assert.equal(existing.cost_band_percent, 0)
  const balanced = strategy.parse({ ...existing, ...balancedStrategy() })
  assert.deepEqual(balanced.rank_order, ['cost', 'latency', 'cache', 'success'])
  assert.equal(balanced.cost_band_percent, 50)
  assert.equal(balanced.slow_ms, 15000)
  assert.equal(balanced.cache_floor, 80)
  assert.equal(balanced.iq, existing.iq)
  assert.ok(!sameStrategy(balanced, { ...balanced, cost_band_percent: 0 }))
  for (const cost_band_percent of [-1, 101]) {
    assert.equal(
      strategy.safeParse({ ...balanced, cost_band_percent }).success,
      false
    )
  }
})
