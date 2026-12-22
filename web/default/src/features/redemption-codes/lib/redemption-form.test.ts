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

import { createInstance } from 'i18next'

import { formatRedemptionQuota } from '@/lib/format'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { redemptionSchema } from '../types'
import {
  getClaimCountSchema,
  getRedemptionFormSchema,
  REDEMPTION_FORM_DEFAULT_VALUES,
  transformFormDataToPayload,
  transformRedemptionToFormDefaults,
} from './redemption-form'
import { getRedemptionStatus, maskRedemptionKey } from './utils'

const i18n = createInstance()
void i18n.init({ lng: 'en', resources: {}, initAsync: false })
const baseForm = { ...REDEMPTION_FORM_DEFAULT_VALUES, name: 'Bonus' }

describe('redemption code settings', () => {
  test('custom keys are optional, trimmed, never batched and safely masked', () => {
    const schema = getRedemptionFormSchema(i18n.t)
    const custom = { ...baseForm, count: 10, key: '  春节_Gift-88  ' }
    for (const shared of [false, true]) {
      const values = schema.parse({ ...custom, shared, claim_limit: 2 })
      const payload = transformFormDataToPayload(values)
      assert.equal(payload.key, '春节_Gift-88')
      assert.equal(payload.count, 1)
    }
    assert.ok(schema.safeParse({ ...custom, key: '福'.repeat(32) }).success)
    for (const key of ['福'.repeat(33), 'A B', 'A\u200bB', 'A/B']) {
      assert.equal(schema.safeParse({ ...custom, key }).success, false)
    }
    const automatic = transformFormDataToPayload({ ...custom, key: '  ' })
    assert.equal(automatic.key, undefined)
    assert.equal(automatic.count, 10)
    assert.equal(maskRedemptionKey('福'), '******')
    assert.equal(maskRedemptionKey('2027'), '2******7')
    assert.equal(maskRedemptionKey('春节_Gift-88'), '春节******88')
  })

  test('keeps legacy batch and fixed amount semantics when switching back to single-use', () => {
    const payload = transformFormDataToPayload({
      ...baseForm,
      count: 4,
      claim_limit: 72,
      random: true,
      quota_dollars: 1.25,
      min_quota_dollars: 3,
      max_quota_dollars: 5,
    })
    assert.deepEqual(payload, {
      name: 'Bonus',
      shared: false,
      count: 4,
      claim_limit: 0,
      quota: 625_000,
      max_quota: 0,
      expired_time: 0,
    })
    const legacy = redemptionSchema.parse({
      id: 10,
      user_id: 1,
      name: 'Bonus',
      key: 'single',
      status: 1,
      quota: 625_000,
      expired_time: 0,
      created_time: 1,
      redeemed_time: 0,
      used_user_id: 0,
    })
    const values = transformRedemptionToFormDefaults(legacy)
    assert.equal(values.shared, false)
    assert.equal(values.random, false)
    assert.equal(values.quota_dollars, 1.25)
  })

  test('sends exactly one shared code and retains the expiry when editing either award type', () => {
    const form = {
      ...baseForm,
      shared: true,
      random: true,
      count: 50,
      claim_limit: 250,
      min_quota_dollars: 0.01,
      max_quota_dollars: 2.5,
      expired_time: new Date('2099-06-02T12:00:00Z'),
    }
    const payload = transformFormDataToPayload(form)
    assert.equal(payload.count, 1)
    assert.equal(payload.claim_limit, 250)
    assert.equal(payload.quota, 5000)
    assert.equal(payload.max_quota, 1250000)
    assert.equal(payload.expired_time, form.expired_time.getTime() / 1000)
    const code = redemptionSchema.parse({
      ...payload,
      id: 12,
      user_id: 1,
      key: 'shared',
      status: 1,
      created_time: 1,
      redeemed_time: 3,
      used_user_id: 0,
      claim_count: 12,
      claimed_quota: 8000000,
    })
    const values = transformRedemptionToFormDefaults(code)
    assert.deepEqual(transformFormDataToPayload(values), payload)
    const fixed = transformFormDataToPayload({
      ...values,
      random: false,
      quota_dollars: 3,
    })
    assert.deepEqual(fixed, { ...payload, quota: 1500000, max_quota: 0 })
  })

  test('validates the award range after conversion and ignores hidden controls', () => {
    const schema = getRedemptionFormSchema(i18n.t)
    const random = {
      ...baseForm,
      shared: true,
      claim_limit: 5,
      random: true,
      quota_dollars: 0,
      count: 0,
    }
    assert.ok(schema.safeParse(random).success)
    assert.ok(
      schema.safeParse({
        ...baseForm,
        shared: true,
        claim_limit: 2,
        max_quota_dollars: -1,
      }).success
    )
    for (const invalid of [
      { claim_limit: 0 },
      { claim_limit: 2.5 },
      { claim_limit: -1 },
      { claim_limit: 2_147_483_648 },
      { min_quota_dollars: 0 },
      { min_quota_dollars: 0.00000001 },
      { min_quota_dollars: 3, max_quota_dollars: 2 },
      { max_quota_dollars: 1.0000001 },
      { max_quota_dollars: 5000 },
      { expired_time: new Date(0) },
    ]) {
      assert.equal(schema.safeParse({ ...random, ...invalid }).success, false)
    }
    assert.equal(
      schema.safeParse({ ...baseForm, quota_dollars: 0 }).success,
      false
    )
    assert.equal(schema.safeParse({ ...baseForm, count: 2.5 }).success, false)
  })

  test('restocking only increases a shared limit and preserves status precedence', () => {
    const schema = getClaimCountSchema(i18n.t, 20)
    assert.ok(schema.safeParse(25).success)
    for (const count of [0, -1, 1.25, 2_147_483_628]) {
      assert.equal(schema.safeParse(count).success, false)
    }
    const code = redemptionSchema.parse({
      id: 25,
      user_id: 1,
      name: 'Gift',
      key: 'shared',
      status: 1,
      quota: 250,
      created_time: 1,
      redeemed_time: 2,
      used_user_id: 0,
      expired_time: 0,
      shared: true,
      claim_count: 20,
      claim_limit: 20,
    })
    assert.equal(getRedemptionStatus(code).value, 'exhausted')
    assert.equal(getRedemptionStatus({ ...code, claim_limit: 21 }).value, 1)
    assert.equal(
      getRedemptionStatus({ ...code, expired_time: 1 }).value,
      'expired'
    )
    assert.equal(getRedemptionStatus({ ...code, status: 2 }).value, 2)
  })

  test('keeps raw token bounds and receipt amounts unabridged', (context) => {
    const store = useSystemConfigStore.getState()
    context.after(() => useSystemConfigStore.setState(store))
    useSystemConfigStore.setState({
      config: {
        ...store.config,
        currency: { ...DEFAULT_CURRENCY_CONFIG, quotaDisplayType: 'TOKENS' },
      },
    })
    const values = {
      ...baseForm,
      shared: true,
      random: true,
      claim_limit: 5,
      min_quota_dollars: 1001,
      max_quota_dollars: 3000,
    }
    const payload = transformFormDataToPayload(values)
    assert.equal(payload.quota, 1001)
    assert.equal(payload.max_quota, 3000)
    assert.equal(formatRedemptionQuota(1203), '1203')
    const schema = getRedemptionFormSchema(i18n.t)
    assert.equal(
      schema.safeParse({ ...values, min_quota_dollars: 1.5 }).success,
      false
    )
  })
})
