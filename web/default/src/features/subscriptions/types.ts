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

// ============================================================================
// Subscription Plan Schema & Types
// ============================================================================

export const billingOptionSchema = z.object({
  key: z.string(),
  label: z.string().optional().default(''),
  price_amount: z.number(),
  duration_unit: z.enum(['year', 'month', 'day', 'hour', 'custom']),
  duration_value: z.number(),
  custom_seconds: z.number().optional().default(0),
  stripe_price_id: z.string().optional().default(''),
  discount_badge: z.string().optional().default(''),
  enabled: z.boolean().default(true),
  sort_order: z.number().optional().default(0),
})

export type SubscriptionBillingOption = z.infer<typeof billingOptionSchema>

export const quotaWindowRuleSchema = z.object({
  key: z.string(),
  label: z.string().optional().default(''),
  mode: z.enum(['rolling_on_use', 'fixed_interval', 'calendar', 'lifetime']),
  period: z.enum(['hour', 'day', 'week', 'month', 'custom', 'lifetime']),
  period_value: z.number().default(1),
  duration_seconds: z.number().optional().default(0),
  quota_limit: z.number().default(0),
  request_limit: z.number().optional().default(0),
})

export type SubscriptionQuotaWindowRule = z.infer<typeof quotaWindowRuleSchema>

export const billingUnitSchema = z
  .enum(['quota', 'tokens', 'requests'])
  .default('quota')
export type SubscriptionBillingUnit = z.infer<typeof billingUnitSchema>

export const subscriptionPlanSchema = z.object({
  billing_unit: billingUnitSchema,
  id: z.number(),
  title: z.string(),
  subtitle: z.string().optional(),
  price_amount: z.number(),
  currency: z.string().default('USD'),
  duration_unit: z.enum(['year', 'month', 'day', 'hour', 'custom']),
  duration_value: z.number(),
  custom_seconds: z.number().optional(),
  quota_reset_period: z.enum(['never', 'daily', 'weekly', 'monthly', 'custom']),
  quota_reset_custom_seconds: z.number().optional(),
  enabled: z.boolean(),
  sort_order: z.number(),
  allow_balance_pay: z.boolean().optional().default(true),
  max_purchase_per_user: z.number(),
  max_active_per_user: z.number().optional().default(0),
  stack_mode: z.enum(['extend', 'stack']).optional().default('extend'),
  billing_options: z.array(billingOptionSchema).optional().default([]),
  quota_windows: z.array(quotaWindowRuleSchema).optional().default([]),
  allowed_groups: z.array(z.string()).optional().default([]),
  grant_group_access: z.boolean().optional().default(true),
  model_scope_mode: z
    .enum(['all', 'allowlist', 'denylist'])
    .optional()
    .default('all'),
  model_rules: z.array(z.string()).optional().default([]),
  allowed_model_types: z.array(z.string()).optional().default([]),
  max_concurrency: z.number().optional().default(0),
  rpm_limit: z.number().optional().default(0),
  total_amount: z.number(),
  upgrade_group: z.string().optional(),
  downgrade_group: z.string().optional(),
  stripe_price_id: z.string().optional(),
})

export type SubscriptionPlan = z.infer<typeof subscriptionPlanSchema>

export interface SubscriptionPlanStats {
  plan_id: number
  active_count: number
  scheduled_count: number
  total_orders: number
  total_revenue_usd: number
  total_consumed_quota: number
}

export interface PlanRecord {
  plan: SubscriptionPlan
  stats?: SubscriptionPlanStats
}

// ============================================================================
// User Subscription Schema & Types
// ============================================================================

export const userSubscriptionWindowSchema = z.object({
  id: z.number().optional(),
  user_subscription_id: z.number().optional(),
  window_key: z.string(),
  label: z.string().optional().default(''),
  mode: z.string(),
  period: z.string(),
  period_value: z.number().optional().default(1),
  duration_seconds: z.number().optional().default(0),
  quota_limit: z.number().default(0),
  quota_used: z.number().default(0),
  request_limit: z.number().optional().default(0),
  request_used: z.number().optional().default(0),
  window_start: z.number().optional().default(0),
  window_end: z.number().optional().default(0),
  usage_cycle: z.number().optional().default(0),
  sort_order: z.number().optional().default(0),
})

export type UserSubscriptionWindow = z.infer<
  typeof userSubscriptionWindowSchema
>

export const userSubscriptionSchema = z.object({
  billing_unit: billingUnitSchema,
  id: z.number(),
  user_id: z.number(),
  plan_id: z.number(),
  billing_option_key: z.string().optional(),
  billing_option_label: z.string().optional(),
  status: z.string(),
  source: z.string().optional(),
  start_time: z.number(),
  end_time: z.number(),
  amount_total: z.number(),
  amount_used: z.number(),
  lifetime_used: z.number().optional(),
  purchased_units: z.number().optional(),
  usage_tracked: z.boolean().optional(),
  next_reset_time: z.number().optional(),
  allowed_groups: z.array(z.string()).optional(),
  grant_group_access: z.boolean().optional(),
  model_scope_mode: z.string().optional(),
  model_rules: z.array(z.string()).optional(),
  allowed_model_types: z.array(z.string()).optional(),
  max_concurrency: z.number().optional(),
  rpm_limit: z.number().optional(),
  windows: z.array(userSubscriptionWindowSchema).optional(),
})

export type UserSubscription = z.infer<typeof userSubscriptionSchema>

export interface UserSubscriptionRecord {
  subscription: UserSubscription
  plan_title?: string
}

// ============================================================================
// API Request/Response Types
// ============================================================================

export interface ApiResponse<T = unknown> {
  success: boolean
  message?: string
  data?: T
}

export interface PlanPayload {
  plan: Partial<SubscriptionPlan>
}

export interface SubscriptionPayRequest {
  plan_id: number
  billing_option_key?: string
  payment_method?: string
}

export interface SubscriptionPayResponse {
  success: boolean
  message?: string
  data?: {
    pay_link?: string
    checkout_url?: string
  }
  url?: string
}

export interface CreateUserSubscriptionRequest {
  plan_id: number
  billing_option_key?: string
}

export interface ResetUserSubscriptionsRequest {
  plan_id: number
  advance_reset_time: boolean
}

export interface ResetPlanSubscriptionsRequest {
  advance_reset_time: boolean
}

export interface SubscriptionResetResult {
  plan_id: number
  matched_count: number
  reset_count: number
  user_count: number
  advance_reset_time: boolean
}

// ============================================================================
// Self Subscription Data (user-facing)
// ============================================================================

export interface SelfSubscriptionData {
  subscriptions: UserSubscriptionRecord[]
  all_subscriptions: UserSubscriptionRecord[]
}

// ============================================================================
// Dialog Types
// ============================================================================

export type SubscriptionsDialogType =
  | 'create'
  | 'update'
  | 'toggle-status'
  | 'reset-subscriptions'
