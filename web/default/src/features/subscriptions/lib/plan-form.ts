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
import type { TFunction } from 'i18next'
import { z } from 'zod'

import { parseQuotaFromDollars, quotaUnitsToDollars } from '@/lib/format'

import type { PlanPayload, SubscriptionPlan } from '../types'

export function getPlanFormSchema(t: TFunction) {
  const billingOptionItemSchema = z.object({
    key: z.string().min(1),
    label: z.string().optional().default(''),
    price_amount: z.coerce.number().min(0, t('Please enter amount')),
    duration_unit: z.enum(['year', 'month', 'day', 'hour', 'custom']),
    duration_value: z.coerce.number().min(1),
    custom_seconds: z.coerce.number().min(0).optional().default(0),
    stripe_price_id: z.string().optional().default(''),
    discount_badge: z.string().optional().default(''),
    enabled: z.boolean().default(true),
    sort_order: z.coerce.number().optional().default(0),
  })

  const quotaWindowItemSchema = z.object({
    key: z.string().min(1),
    label: z.string().optional().default(''),
    mode: z.enum(['rolling_on_use', 'fixed_interval', 'calendar', 'lifetime']),
    period: z.enum(['hour', 'day', 'week', 'month', 'custom', 'lifetime']),
    period_value: z.coerce.number().min(0).default(1),
    duration_seconds: z.coerce.number().min(0).optional().default(0),
    quota_limit_dollars: z.coerce.number().min(0).default(0),
    request_limit: z.coerce.number().min(0).optional().default(0),
  })

  return z.object({
    title: z.string().min(1, t('Please enter plan title')),
    subtitle: z.string().optional().default(''),
    enabled: z.boolean().default(true),
    sort_order: z.coerce.number().default(0),
    allow_balance_pay: z.boolean().default(true),
    max_purchase_per_user: z.coerce.number().min(0).default(0),
    max_active_per_user: z.coerce.number().min(0).default(0),
    stack_mode: z.enum(['extend', 'stack']).default('extend'),
    billing_options: z
      .array(billingOptionItemSchema)
      .min(1, t('At least one billing option is required')),
    quota_windows: z.array(quotaWindowItemSchema).default([]),
    allowed_groups: z.array(z.string()).default([]),
    grant_group_access: z.boolean().default(true),
    model_scope_mode: z.enum(['all', 'allowlist', 'denylist']).default('all'),
    model_rules: z.array(z.string()).default([]),
    allowed_model_types: z.array(z.string()).default([]),
    max_concurrency: z.coerce.number().min(0).default(0),
    rpm_limit: z.coerce.number().min(0).default(0),
    upgrade_group: z.string().optional().default(''),
    downgrade_group: z.string().optional().default(''),
  })
}

export type PlanFormValues = z.infer<ReturnType<typeof getPlanFormSchema>>

export const PLAN_FORM_DEFAULTS: PlanFormValues = {
  title: '',
  subtitle: '',
  enabled: true,
  sort_order: 0,
  allow_balance_pay: true,
  max_purchase_per_user: 0,
  max_active_per_user: 0,
  stack_mode: 'extend',
  billing_options: [
    {
      key: 'monthly',
      label: '',
      price_amount: 20,
      duration_unit: 'month',
      duration_value: 1,
      custom_seconds: 0,
      stripe_price_id: '',
      discount_badge: '',
      enabled: true,
      sort_order: 0,
    },
  ],
  quota_windows: [
    {
      key: 'win_5h',
      label: '',
      mode: 'rolling_on_use',
      period: 'hour',
      period_value: 5,
      duration_seconds: 5 * 3600,
      quota_limit_dollars: 15,
      request_limit: 0,
    },
    {
      key: 'win_7d',
      label: '',
      mode: 'fixed_interval',
      period: 'week',
      period_value: 1,
      duration_seconds: 7 * 86400,
      quota_limit_dollars: 80,
      request_limit: 0,
    },
  ],
  allowed_groups: [],
  grant_group_access: true,
  model_scope_mode: 'all',
  model_rules: [],
  allowed_model_types: [],
  max_concurrency: 0,
  rpm_limit: 0,
  upgrade_group: '',
  downgrade_group: '',
}

export function planToFormValues(plan: SubscriptionPlan): PlanFormValues {
  const billingOptions =
    plan.billing_options && plan.billing_options.length > 0
      ? plan.billing_options.map((opt, idx) => ({
          key: opt.key || `opt_${idx + 1}`,
          label: opt.label || '',
          price_amount: Number(opt.price_amount || 0),
          duration_unit: opt.duration_unit || 'month',
          duration_value: Number(opt.duration_value || 1),
          custom_seconds: Number(opt.custom_seconds || 0),
          stripe_price_id: opt.stripe_price_id || '',
          discount_badge: opt.discount_badge || '',
          enabled: opt.enabled !== false,
          sort_order: Number(opt.sort_order ?? idx),
        }))
      : [
          {
            key: 'default',
            label: '',
            price_amount: Number(plan.price_amount || 0),
            duration_unit: plan.duration_unit || 'month',
            duration_value: Number(plan.duration_value || 1),
            custom_seconds: Number(plan.custom_seconds || 0),
            stripe_price_id: plan.stripe_price_id || '',
            discount_badge: '',
            enabled: true,
            sort_order: 0,
          },
        ]

  const quotaWindows =
    plan.quota_windows && plan.quota_windows.length > 0
      ? plan.quota_windows.map((w, idx) => ({
          key: w.key || `win_${idx + 1}`,
          label: w.label || '',
          mode: w.mode || 'lifetime',
          period: w.period || 'lifetime',
          period_value: Number(w.period_value || 1),
          duration_seconds: Number(w.duration_seconds || 0),
          quota_limit_dollars: quotaUnitsToDollars(Number(w.quota_limit || 0)),
          request_limit: Number(w.request_limit || 0),
        }))
      : Number(plan.total_amount || 0) > 0
        ? [
            {
              key: 'legacy',
              label: '',
              mode:
                plan.quota_reset_period === 'never'
                  ? ('lifetime' as const)
                  : plan.quota_reset_period === 'custom'
                    ? ('fixed_interval' as const)
                    : ('calendar' as const),
              period:
                plan.quota_reset_period === 'daily'
                  ? ('day' as const)
                  : plan.quota_reset_period === 'weekly'
                    ? ('week' as const)
                    : plan.quota_reset_period === 'monthly'
                      ? ('month' as const)
                      : plan.quota_reset_period === 'custom'
                        ? ('custom' as const)
                        : ('lifetime' as const),
              period_value: 1,
              duration_seconds: Number(plan.quota_reset_custom_seconds || 0),
              quota_limit_dollars: quotaUnitsToDollars(
                Number(plan.total_amount || 0)
              ),
              request_limit: 0,
            },
          ]
        : []

  return {
    title: plan.title || '',
    subtitle: plan.subtitle || '',
    enabled: plan.enabled !== false,
    sort_order: Number(plan.sort_order || 0),
    allow_balance_pay: plan.allow_balance_pay !== false,
    max_purchase_per_user: Number(plan.max_purchase_per_user || 0),
    max_active_per_user: Number(plan.max_active_per_user || 0),
    stack_mode: plan.stack_mode === 'stack' ? 'stack' : 'extend',
    billing_options: billingOptions,
    quota_windows: quotaWindows,
    allowed_groups: plan.allowed_groups || [],
    grant_group_access: plan.grant_group_access !== false,
    model_scope_mode: plan.model_scope_mode || 'all',
    model_rules: plan.model_rules || [],
    allowed_model_types: plan.allowed_model_types || [],
    max_concurrency: Number(plan.max_concurrency || 0),
    rpm_limit: Number(plan.rpm_limit || 0),
    upgrade_group: plan.upgrade_group || '',
    downgrade_group: plan.downgrade_group || '',
  }
}

export function formValuesToPlanPayload(values: PlanFormValues): PlanPayload {
  const options = values.billing_options.map((opt, idx) => ({
    key: opt.key.trim() || `opt_${idx + 1}`,
    label: opt.label?.trim() || '',
    price_amount: Number(opt.price_amount || 0),
    duration_unit: opt.duration_unit,
    duration_value:
      opt.duration_unit === 'custom' ? 1 : Number(opt.duration_value || 1),
    custom_seconds:
      opt.duration_unit === 'custom' ? Number(opt.custom_seconds || 0) : 0,
    stripe_price_id: opt.stripe_price_id?.trim() || '',
    discount_badge: opt.discount_badge?.trim() || '',
    enabled: opt.enabled !== false,
    sort_order: idx,
  }))
  const primary = options.find((o) => o.enabled) || options[0]

  const windows = values.quota_windows.map((w, idx) => ({
    key: w.key.trim() || `win_${idx + 1}`,
    label: w.label?.trim() || '',
    mode: w.mode,
    period: w.mode === 'lifetime' ? ('lifetime' as const) : w.period,
    period_value:
      w.mode === 'lifetime' || w.period === 'custom'
        ? 0
        : Number(w.period_value || 1),
    duration_seconds:
      w.period === 'custom' ? Number(w.duration_seconds || 0) : 0,
    quota_limit: parseQuotaFromDollars(Number(w.quota_limit_dollars || 0)),
    request_limit: Number(w.request_limit || 0),
  }))

  const maxQuota = windows.reduce(
    (acc, w) => (w.quota_limit > acc ? w.quota_limit : acc),
    0
  )

  return {
    plan: {
      title: values.title.trim(),
      subtitle: values.subtitle?.trim() || '',
      price_amount: primary?.price_amount ?? 0,
      currency: 'USD',
      duration_unit: primary?.duration_unit ?? 'month',
      duration_value: primary?.duration_value ?? 1,
      custom_seconds: primary?.custom_seconds ?? 0,
      stripe_price_id: primary?.stripe_price_id ?? '',
      enabled: values.enabled,
      sort_order: Number(values.sort_order || 0),
      allow_balance_pay: values.allow_balance_pay,
      max_purchase_per_user: Number(values.max_purchase_per_user || 0),
      max_active_per_user: Number(values.max_active_per_user || 0),
      stack_mode: values.stack_mode,
      billing_options: options,
      quota_windows: windows,
      allowed_groups: values.allowed_groups,
      grant_group_access: values.grant_group_access,
      model_scope_mode: values.model_scope_mode,
      model_rules: values.model_scope_mode === 'all' ? [] : values.model_rules,
      allowed_model_types: values.allowed_model_types,
      max_concurrency: Number(values.max_concurrency || 0),
      rpm_limit: Number(values.rpm_limit || 0),
      total_amount: maxQuota,
      quota_reset_period: 'never',
      quota_reset_custom_seconds: 0,
      upgrade_group: values.upgrade_group || '',
      downgrade_group: values.downgrade_group || '',
    },
  }
}
