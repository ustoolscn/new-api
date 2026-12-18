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
    { ranking: 'cache', cache_minimum: 7, iq: true },
    'q'
  )
  const applied = schema.parse({ ...existing, ...settings })
  assert.deepEqual(applied.rules, existing.rules)
  assert.equal(applied.auto, false)
  assert.equal(applied.email, true)
  assert.equal(applied.enabled, true)
  assert.equal(applied.cache_minimum, 7)
  assert.equal(applied.ranking, 'cache')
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
  assert.equal(old.settings.ranking, 'cost')
  assert.equal(copy.settings.cache_minimum, 5)
  assert.equal(groupCopy(item, [old, copy]), copy)
  assert.equal(groupCopy(old, [old]), old)
  assert.equal(
    sameStrategy(item.settings, { ...item.settings, cache_minimum: 7 }),
    false
  )
})
