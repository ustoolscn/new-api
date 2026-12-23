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
import { describe, expect, it } from 'vitest'

import { formatUseTime, logDurationMs } from './format-time'

describe('usage log timing', () => {
  it('preserves measured milliseconds including sub-second and zero totals', () => {
    expect(logDurationMs(11, 11583)).toBe(11583)
    expect(logDurationMs(1, 0)).toBe(0)
    expect(formatUseTime(logDurationMs(0, 84) / 1000)).toBe('84ms')
    expect(formatUseTime(11.583)).toBe('11.583s')
    expect(formatUseTime(61.007)).toBe('1m 1.007s')
  })

  it('uses legacy seconds when the precise measurement is absent or invalid', () => {
    expect(logDurationMs(8)).toBe(8000)
    expect(logDurationMs(8, -1)).toBe(8000)
    expect(logDurationMs(8, Number.NaN)).toBe(8000)
  })
})
