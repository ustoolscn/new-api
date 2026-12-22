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

import type { PricingModel } from '../types'
import {
  buildComparisonGroups,
  describeRequestRuleGroup,
  formatCompactRatioLabel,
  formatTierConditionsSummary,
  formatVsOfficialLabel,
  getGroupDescription,
  getGroupDiscountMeta,
  isConditionRedundantWithLabel,
} from './pricing-comparison'

function makeModel(overrides: Partial<PricingModel>): PricingModel {
  return {
    id: 1,
    model_name: 'claude-sonnet-4',
    quota_type: 0,
    model_ratio: 1.5,
    completion_ratio: 5,
    enable_groups: ['default', 'vip', 'official'],
    ...overrides,
  }
}

const zhDict: Record<string, string> = {
  Input: '输入',
  Output: '输出',
  Context: '上下文',
  'Free of charge': '免费',
  'Official rate': '官方同价',
  '{{fold}} fold discount': '{{fold}} 折',
  'Official {{fold}} fold discount': '官方 {{fold}} 折',
  '{{percent}}% off official': '比官方省 {{percent}}%',
  '{{ratio}}x multiple': '{{ratio}} 倍',
  '{{ratio}}x official': '官方 {{ratio}} 倍',
  'Daily {{start}} – {{end}}': '每天 {{start}} – {{end}}',
  'Daily {{start}} – next day {{end}}': '每天 {{start}} – 次日 {{end}}',
  'local time': '当地时间',
  ' and ': ' 且 ',
  '{{path}} enabled': '开启 {{path}}',
}

function makeT(dict: Record<string, string>) {
  return (key: string, options?: Record<string, unknown>) => {
    let text = dict[key] ?? key
    if (options) {
      for (const [k, v] of Object.entries(options)) {
        text = text.replaceAll(`{{${k}}}`, String(v))
      }
    }
    return text
  }
}

test('computes group discount metadata cleanly across ratio ranges', () => {
  assert.deepEqual(getGroupDiscountMeta(0), {
    kind: 'free',
    ratio: 0,
    multipleLabel: '0',
    ratioLabel: '0x',
    foldLabel: null,
    offPercentLabel: null,
  })

  assert.deepEqual(getGroupDiscountMeta(0.2), {
    kind: 'discount',
    ratio: 0.2,
    multipleLabel: '0.2',
    ratioLabel: '0.2x',
    foldLabel: '2',
    offPercentLabel: '80',
  })

  assert.deepEqual(getGroupDiscountMeta(0.25), {
    kind: 'discount',
    ratio: 0.25,
    multipleLabel: '0.25',
    ratioLabel: '0.25x',
    foldLabel: '2.5',
    offPercentLabel: '75',
  })

  assert.deepEqual(getGroupDiscountMeta(0.125), {
    kind: 'discount',
    ratio: 0.125,
    multipleLabel: '0.125',
    ratioLabel: '0.125x',
    foldLabel: '1.25',
    offPercentLabel: '87.5',
  })

  assert.deepEqual(getGroupDiscountMeta(0.3333), {
    kind: 'discount',
    ratio: 0.3333,
    multipleLabel: '0.3333',
    ratioLabel: '0.3333x',
    foldLabel: '3.3',
    offPercentLabel: '66.7',
  })

  assert.deepEqual(getGroupDiscountMeta(1), {
    kind: 'official',
    ratio: 1,
    multipleLabel: '1',
    ratioLabel: '1x',
    foldLabel: null,
    offPercentLabel: null,
  })

  assert.deepEqual(getGroupDiscountMeta(1.5), {
    kind: 'premium',
    ratio: 1.5,
    multipleLabel: '1.5',
    ratioLabel: '1.5x',
    foldLabel: null,
    offPercentLabel: null,
  })
})

test('formats ratios strictly as fold discount or multiple in Chinese', () => {
  const tZh = makeT(zhDict)
  assert.equal(formatCompactRatioLabel(0, tZh, 'zh'), '免费')
  assert.equal(formatCompactRatioLabel(0.5, tZh, 'zh'), '5 折')
  assert.equal(formatCompactRatioLabel(0.25, tZh, 'zh'), '2.5 折')
  assert.equal(formatCompactRatioLabel(1, tZh, 'zh'), '官方同价')
  assert.equal(formatCompactRatioLabel(1.2, tZh, 'zh'), '1.2 倍')
  assert.equal(
    formatVsOfficialLabel(getGroupDiscountMeta(0.2), tZh, 'zh'),
    '官方 2 折'
  )
  assert.equal(
    formatVsOfficialLabel(getGroupDiscountMeta(1.5), tZh, 'zh'),
    '官方 1.5 倍'
  )
})

test('converts server timezone hour conditions into user local timezone cleanly', () => {
  const tZh = makeT(zhDict)
  const summerDate = new Date('2026-06-15T12:00:00Z')
  const winterDate = new Date('2026-01-15T12:00:00Z')
  const nightRule = {
    conditions: [
      {
        source: 'time' as const,
        timeFunc: 'hour' as const,
        timezone: 'Asia/Shanghai',
        mode: 'gte',
        value: '0',
        rangeStart: '',
        rangeEnd: '',
      },
      {
        source: 'time' as const,
        timeFunc: 'hour' as const,
        timezone: 'Asia/Shanghai',
        mode: 'lt',
        value: '8',
        rangeStart: '',
        rangeEnd: '',
      },
    ],
    multiplier: '0.5',
  }

  // Same timezone (Shanghai -> Shanghai): shows directly without extra timezone noise
  assert.equal(
    describeRequestRuleGroup(nightRule, tZh, {
      userTimeZone: 'Asia/Shanghai',
      referenceDate: summerDate,
    }),
    '每天 00:00 – 08:00'
  )

  // Shanghai -> New York (EDT, UTC-4 -> -12h offset)
  assert.equal(
    describeRequestRuleGroup(nightRule, tZh, {
      userTimeZone: 'America/New_York',
      referenceDate: summerDate,
    }),
    '每天 12:00 – 20:00 (当地时间)'
  )

  // Shanghai -> London (GMT, UTC+0 -> -8h offset, crosses midnight to 00:00)
  assert.equal(
    describeRequestRuleGroup(nightRule, tZh, {
      userTimeZone: 'Europe/London',
      referenceDate: winterDate,
    }),
    '每天 16:00 – 次日 00:00 (当地时间)'
  )

  // Shanghai -> Kolkata (IST, UTC+5:30 -> -2h30m offset, crosses midnight)
  assert.equal(
    describeRequestRuleGroup(nightRule, tZh, {
      userTimeZone: 'Asia/Kolkata',
      referenceDate: summerDate,
    }),
    '每天 21:30 – 次日 05:30 (当地时间)'
  )

  // Combined time + param condition uses natural connector instead of "&&"
  const comboRule = {
    conditions: [
      ...nightRule.conditions,
      {
        source: 'param' as const,
        path: 'thinking',
        mode: 'eq',
        value: 'true',
      },
    ],
    multiplier: '1.5',
  }
  assert.equal(
    describeRequestRuleGroup(comboRule, tZh, {
      userTimeZone: 'Asia/Shanghai',
      referenceDate: summerDate,
    }),
    '每天 00:00 – 08:00 且 开启 thinking'
  )
})

test('sorts comparison groups by ratio ascending and marks lowest discount group', () => {
  const model = makeModel({
    enable_groups: ['official', 'default', 'vip', 'promo'],
  })
  const usableGroup = {
    official: '官方直连',
    default: '默认分组',
    vip: { desc: 'VIP 专属高速', ratio: 0.2 },
    promo: 'promo',
  }
  const groupRatio = {
    official: 1,
    default: 0.5,
    vip: 0.2,
    promo: 0.2,
  }

  const groups = buildComparisonGroups(model, usableGroup, groupRatio)

  assert.deepEqual(
    groups.map((g) => g.group),
    ['vip', 'promo', 'default', 'official']
  )
  assert.equal(groups[0].isLowest, true)
  assert.equal(groups[0].description, 'VIP 专属高速')
  assert.equal(groups[1].isLowest, true)
  assert.equal(groups[1].description, null)
  assert.equal(groups[2].isLowest, false)
  assert.equal(groups[2].description, '默认分组')
  assert.equal(groups[3].isLowest, false)
  assert.equal(groups[3].discount.kind, 'official')
})

test('reads group descriptions from both string and object formats', () => {
  assert.equal(getGroupDescription({ vip: '官转高稳' }, 'vip'), '官转高稳')
  assert.equal(
    getGroupDescription({ vip: { desc: '高稳通道', ratio: 0.5 } }, 'vip'),
    '高稳通道'
  )
  assert.equal(getGroupDescription({ vip: 'VIP' }, 'vip'), null)
})

test('formats tier conditions cleanly and detects redundancy with tier labels', () => {
  const tZh = makeT(zhDict)

  assert.equal(
    formatTierConditionsSummary([{ var: 'len', op: '<=', value: 200000 }], tZh),
    '上下文 ≤ 200K'
  )
  assert.equal(
    isConditionRedundantWithLabel('≤ 200K', [
      { var: 'len', op: '<=', value: 200000 },
    ]),
    true
  )
  assert.equal(
    isConditionRedundantWithLabel('标准档', [
      { var: 'len', op: '<=', value: 200000 },
    ]),
    false
  )
})
