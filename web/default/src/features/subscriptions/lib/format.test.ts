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

import { createInstance } from 'i18next'

import { billingOptionSchema, subscriptionPlanSchema } from '../types'
import { formatAllowance, getEffectiveBillingOptions } from './format'
import {
  fixedAllowance,
  formValuesToPlanPayload,
  getPlanFormSchema,
  planToFormValues,
  PLAN_FORM_DEFAULTS,
} from './plan-form'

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

test('request and token allowances survive editing without currency conversion', async () => {
  const i18n = createInstance()
  await i18n.init({ lng: 'en', resources: {} })
  const t = i18n.t.bind(i18n)
  for (const unit of ['requests', 'tokens'] as const) {
    const count = unit === 'requests' ? 500 : 1_000_000
    const form = {
      ...PLAN_FORM_DEFAULTS,
      title: 'Pack',
      billing_unit: unit,
      quota_windows: [fixedAllowance(unit)],
    }
    const payload = formValuesToPlanPayload(form).plan
    assert.equal(payload.billing_unit, unit)
    assert.equal(payload.price_amount, 20)
    assert.equal(payload.quota_windows?.[0].quota_limit, count)
    const plan = subscriptionPlanSchema.parse({ ...payload, id: 1 })
    const reopened = planToFormValues(plan)
    assert.equal(reopened.quota_windows[0].limit, count)
    assert.equal(formValuesToPlanPayload(reopened).plan.total_amount, count)
    assert.equal(
      formatAllowance(count, unit, t),
      `${count.toLocaleString()} ${unit}`
    )
    const schema = getPlanFormSchema(t)
    for (const limit of [0, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      assert.equal(
        schema.safeParse({
          ...form,
          quota_windows: [{ ...form.quota_windows[0], limit }],
        }).success,
        false
      )
    }
    assert.equal(schema.safeParse(form).success, true)
  }
  assert.equal(formatAllowance(1, 'requests', t), '1 request')
})

test('legacy monetary plans retain currency conversion and an optional request cap', () => {
  const form = {
    ...PLAN_FORM_DEFAULTS,
    title: 'Legacy',
    quota_windows: [{ ...fixedAllowance('quota'), request_limit: 500 }],
  }
  const { billing_unit, ...legacy } = formValuesToPlanPayload(form).plan
  assert.equal(billing_unit, 'quota')
  const restored = planToFormValues(
    subscriptionPlanSchema.parse({ ...legacy, id: 1 })
  )
  assert.equal(restored.billing_unit, 'quota')
  assert.equal(restored.quota_windows[0].limit, 50)
  assert.equal(restored.quota_windows[0].request_limit, 500)
})
