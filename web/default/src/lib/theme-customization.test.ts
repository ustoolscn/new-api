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

import { siteDefaultPresetForHomeStyle } from './theme-customization'

describe('theme-customization', () => {
  test('maps HomePageStyle to site-wide default preset', () => {
    assert.equal(siteDefaultPresetForHomeStyle('whale'), 'whale-abyss')
    assert.equal(siteDefaultPresetForHomeStyle('bulls'), 'bulls-ember')
    assert.equal(siteDefaultPresetForHomeStyle('standard'), 'default')
    assert.equal(siteDefaultPresetForHomeStyle(''), 'default')
    assert.equal(siteDefaultPresetForHomeStyle(undefined), 'default')
  })
})
