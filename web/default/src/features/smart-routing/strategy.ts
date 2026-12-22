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
import { z } from 'zod'

import { rankKeys, resolveRankOrder, type RankKey } from './rankings'

export const strategy = z
  .object({
    rank_order: z
      .array(z.enum(rankKeys))
      .min(1)
      .max(rankKeys.length)
      .refine((keys) => new Set(keys).size === keys.length),
    cost_band_percent: z.number().min(0).max(100),
    require_latest_iq: z.boolean(),
    hold_minutes: z.number().int().min(1).max(1440),
    recovery_probes: z.number().int().min(1).max(30),
    probe_minimum: z.number().int().min(1).max(100000),
    disable_slow: z.boolean(),
    slow_ms: z.number().int().positive(),
    slow_minimum: z.number().int().min(1).max(100000),
    slow_percent: z.number().min(0.01).max(100),
    slow_window: z.number().int().min(1).max(120),
    parallel: z.boolean(),
    parallel_limit: z.number().int().min(2).max(100),
    iq: z.boolean(),
    iq_minimum: z.number().int().min(1).max(30),
    iq_success: z.number().min(0.01).max(100),
    window: z.number().int().min(1).max(1440),
    minimum: z.number().int().min(1).max(100000),
    success: z.number().positive().max(100),
    short_success: z.number().min(0.01).max(100),
    short_minimum: z.number().int().min(1).max(100000),
    long_days: z.number().int().min(1).max(7),
    long_success: z.number().min(0.01).max(100),
    long_minimum: z.number().int().min(1).max(100000),
    image_latency: z.number().int().min(1).max(600000),
    latency: z.number().int().min(1).max(120000),
  })
  .refine((p) => p.short_success <= p.long_success, { path: ['short_success'] })

export type StrategySettings = z.infer<typeof strategy>

export const schema = strategy.safeExtend({
  enabled: z.boolean(),
  auto: z.boolean(),
  email: z.boolean(),
  rules: z.array(
    z.object({
      id: z.number(),
      image: z.boolean(),
      balance_source: z.enum([
        '',
        'newapi',
        'billing',
        'sub2api',
        'apikeyfan',
        'change2pro',
      ]),
      balance_floor: z.number().min(0).max(1e12),
      balance_currency: z.enum(['USD', 'CNY']),
      cost: z.number().min(0).max(1000000).nullable(),
      weight: z.number().int().min(0).max(1000000),
      priority: z.number().int().min(-1000000).max(1000000),
      model: z.string(),
    })
  ),
})

export type Policy = z.infer<typeof schema>

export type SharedStrategy = {
  id: number
  name: string
  revision: string
  is_default: boolean
  settings: StrategySettings
  groups: string[]
}

export function strategyDefaults(
  policy: Partial<StrategySettings> & { ranking?: RankKey }
): StrategySettings {
  return {
    cost_band_percent: policy.cost_band_percent ?? 0,
    window: policy.window || 10,
    minimum: policy.minimum || 3,
    latency: policy.latency || 3000,
    success: policy.success || 95,
    short_success: policy.short_success || 70,
    short_minimum: policy.short_minimum || 10,
    long_days: policy.long_days || 7,
    long_success: policy.long_success || 90,
    long_minimum: policy.long_minimum || 100,
    image_latency: policy.image_latency || 120000,
    parallel: !!policy.parallel,
    parallel_limit: policy.parallel_limit || 2,
    iq: !!policy.iq,
    iq_minimum: policy.iq_minimum || 3,
    iq_success: policy.iq_success || 95,
    rank_order: resolveRankOrder(policy),
    require_latest_iq: policy.require_latest_iq ?? true,
    hold_minutes: policy.hold_minutes || 10,
    recovery_probes: policy.recovery_probes || 3,
    probe_minimum: policy.probe_minimum || Math.min(5, policy.minimum || 3),
    disable_slow: !!policy.disable_slow,
    slow_ms: policy.slow_ms || 10000,
    slow_minimum: policy.slow_minimum || 3,
    slow_percent: policy.slow_percent || 20,
    slow_window: policy.slow_window || Math.min(3, policy.window || 5),
  }
}

const decisionKeys = strategy.keyof().options

export function sameStrategy(a: StrategySettings, b: StrategySettings) {
  return decisionKeys.every((key) =>
    key === 'rank_order'
      ? a.rank_order.length === b.rank_order.length &&
        a.rank_order.every((k, i) => k === b.rank_order[i])
      : a[key] === b[key]
  )
}

// Balanced routing decision thresholds; channel probe and IQ collection schedules live on each channel.
export function balancedStrategy(): Partial<StrategySettings> {
  return {
    rank_order: ['cost', 'latency', 'success'],
    cost_band_percent: 50,
    window: 10,
    minimum: 10,
    probe_minimum: 3,
    short_success: 70,
    short_minimum: 10,
    long_days: 7,
    long_success: 90,
    long_minimum: 100,
    latency: 10000,
    hold_minutes: 5,
    recovery_probes: 3,
    disable_slow: false,
    slow_window: 3,
    slow_ms: 15000,
    slow_minimum: 3,
    slow_percent: 20,
    iq_minimum: 3,
    iq_success: 90,
    require_latest_iq: true,
  }
}
