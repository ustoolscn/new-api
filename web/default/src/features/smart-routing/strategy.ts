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

export const strategy = z.object({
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
  iq_interval: z.number().int().min(1).max(60),
  question: z.string(),
  keywords: z.string(),
  interval: z.number().int().min(1).max(60),
  window: z.number().int().min(1).max(120),
  minimum: z.number().int().min(1).max(100000),
  success: z.number().positive().max(100),
  image_latency: z.number().int().min(1).max(600000),
  latency: z.number().int().min(1).max(120000),
})
export type Preset = {
  strategy_id?: number
  strategy_revision?: string
  local?: boolean
  name: string
  settings: z.infer<typeof strategy>
}
export const schema = strategy
  .extend({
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
  .refine((p) => p.window >= p.interval)
export type Policy = z.infer<typeof schema>

export type SharedStrategy = Preset & { id: number; revision: string }
export type StrategySource = Preset & { group: string }

export function strategyDefaults(
  policy: Partial<Preset['settings']> & { ranking?: RankKey },
  defaultQuestion: string
): Preset['settings'] {
  return {
    cost_band_percent: policy.cost_band_percent ?? 0,
    interval: policy.interval || 1,
    window: policy.window || 5,
    minimum: policy.minimum || 3,
    latency: policy.latency || 3000,
    success: policy.success || 95,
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
    iq_interval: policy.iq_interval || 5,
    question: policy.question || defaultQuestion,
    keywords: policy.keywords || '9#',
  }
}

const decisionKeys = strategy.keyof().options

export function sameStrategy(a: Preset['settings'], b: Preset['settings']) {
  return decisionKeys.every((key) =>
    key === 'rank_order'
      ? a.rank_order.length === b.rank_order.length &&
        a.rank_order.every((k, i) => k === b.rank_order[i])
      : a[key] === b[key]
  )
}

// Reuse the link, even when a local name collision required a suffix.
export function groupCopy(item: SharedStrategy, presets: Preset[]): Preset {
  const linked = presets.find((p) => p.strategy_id === item.id)
  if (linked && linked.strategy_revision === item.revision) return linked
  let name = linked?.name ?? item.name
  for (let i = 2; ; i++) {
    const existing = presets.find((preset) => preset.name === name)
    if (
      !existing ||
      existing === linked ||
      (!existing.local &&
        !existing.strategy_id &&
        sameStrategy(existing.settings, item.settings))
    ) {
      return {
        name,
        settings: item.settings,
        strategy_id: item.id,
        strategy_revision: item.revision,
      }
    }
    const suffix = ` (${i})`
    name = [...item.name].slice(0, 40 - suffix.length).join('') + suffix
  }
}

// Preserve opt-in probes, billing settings and group-specific IQ prompts.
export function balancedStrategy(): Partial<Preset['settings']> {
  return {
    rank_order: ['cost', 'latency', 'success'],
    cost_band_percent: 50,
    window: 5,
    minimum: 10,
    probe_minimum: 3,
    success: 95,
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
    interval: 1,
    iq_interval: 1,
  }
}
