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

import { formatWalletUSD } from './format'

test('wallet refunds show the currency and preserve the exact ledger amount', () => {
  assert.equal(formatWalletUSD('100'), '$100.00')
  assert.equal(formatWalletUSD('89.1'), '$89.10')
  assert.equal(formatWalletUSD('0.000002'), '$0.000002')
  assert.equal(formatWalletUSD('0'), '$0.00')
  assert.equal(formatWalletUSD(undefined), '—')
})
