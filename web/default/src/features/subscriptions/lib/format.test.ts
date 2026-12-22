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

import { billingOptionSchema } from '../types'
import { getEffectiveBillingOptions } from './format'

const annual = billingOptionSchema.parse({
  key: 'annual',
  price_amount: 192,
  duration_unit: 'year',
  duration_value: 1,
})

test('legacy plans keep their single Stripe price', () => {
  const [option] = getEffectiveBillingOptions({
    price_amount: 20,
    stripe_price_id: 'price_month',
  })
  assert.equal(option.key, 'default')
  assert.equal(option.stripe_price_id, 'price_month')
  assert.equal(option.price_amount, 20)
})

test('explicit options never inherit the primary Stripe price', () => {
  const options = getEffectiveBillingOptions({
    stripe_price_id: 'price_month',
    billing_options: [annual],
  })
  assert.equal(options.length, 1)
  assert.equal(options[0].key, 'annual')
  assert.equal(options[0].stripe_price_id, '')
})

test('disabled options cannot be bought through a synthetic default', () => {
  assert.deepEqual(
    getEffectiveBillingOptions({
      price_amount: 20,
      billing_options: [{ ...annual, enabled: false }],
    }),
    []
  )
})
