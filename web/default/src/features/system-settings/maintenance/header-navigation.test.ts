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
import { describe, test } from 'node:test'

import {
  getModuleAccessFromStatus,
  parseHeaderNavModulesFromStatus,
  visibleHeaderNavKeys,
} from '@/lib/nav-modules'

import { parseHeaderNavModules, serializeHeaderNavModules } from './config'

describe('header navigation settings and public links', () => {
  const legacy = {
    console: false,
    docs: '0',
    about: 0,
    pricing: true,
    rankings: { enabled: '1', requireAuth: 'true' },
  }

  test('shows service status before rankings for existing sites without an order', () => {
    const modules = parseHeaderNavModulesFromStatus({
      HeaderNavModules: JSON.stringify(legacy),
    })
    assert.deepEqual(visibleHeaderNavKeys(modules), [
      'home',
      'pricing',
      'serviceStatus',
      'rankings',
    ])
  })

  test('round-trips order through settings, retaining hidden links and login rules', () => {
    const config = parseHeaderNavModules(JSON.stringify(legacy))
    config.order = [
      'rankings',
      'docs',
      'pricing',
      'home',
      'serviceStatus',
      'about',
      'console',
    ]
    const status = { HeaderNavModules: serializeHeaderNavModules(config) }
    const saved = parseHeaderNavModulesFromStatus(status)
    assert.deepEqual(visibleHeaderNavKeys(saved), [
      'rankings',
      'pricing',
      'home',
      'serviceStatus',
    ])
    assert.deepEqual(getModuleAccessFromStatus(status, 'rankings'), {
      enabled: true,
      requireAuth: true,
    })
    saved.docs = true
    saved.pricing.enabled = false
    assert.deepEqual(visibleHeaderNavKeys(saved), [
      'rankings',
      'docs',
      'home',
      'serviceStatus',
    ])
  })

  test('ignores invalid and repeated entries and restores missing modules once', () => {
    const config = parseHeaderNavModules({
      ...legacy,
      order: ['pricing', 'unknown', 'pricing', null, 42, 'home'],
    })
    assert.deepEqual(visibleHeaderNavKeys(config), [
      'pricing',
      'home',
      'serviceStatus',
      'rankings',
    ])
    assert.deepEqual(
      parseHeaderNavModules({ order: 'pricing' }).order,
      parseHeaderNavModules(null).order
    )
  })
})
