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

import dayjs from '@/lib/dayjs'
import { formatQuota } from '@/lib/format'

import type {
  SubscriptionBillingOption,
  SubscriptionBillingUnit,
  SubscriptionPlan,
  SubscriptionQuotaWindowRule,
  UserSubscriptionWindow,
} from '../types'

export function formatSubscriptionPrice(
  amount: number | string | null | undefined,
  currency?: string | null
): string {
  const numeric = typeof amount === 'number' ? amount : Number(amount || 0)
  const formatted = new Intl.NumberFormat(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(numeric) ? numeric : 0)
  const code = currency?.trim().toUpperCase() || 'USD'

  if (code === 'USD') return `$${formatted}`
  if (code === 'CNY' || code === 'RMB') return `¥${formatted}`
  if (code === 'EUR') return `€${formatted}`
  if (code === 'GBP') return `£${formatted}`
  if (code === 'JPY') return `¥${formatted}`

  return `${code} ${formatted}`
}

export function formatDurationParts(
  unit: string | undefined,
  value: number | undefined,
  customSeconds: number | undefined,
  t: TFunction
): string {
  const u = unit || 'month'
  const v = value || 1
  const unitLabels: Record<string, string> = {
    year: t('years'),
    month: t('months'),
    day: t('days'),
    hour: t('hours'),
    custom: t('Custom (seconds)'),
  }
  if (u === 'custom') {
    const seconds = customSeconds || 0
    if (seconds >= 86400) return `${Math.floor(seconds / 86400)} ${t('days')}`
    if (seconds >= 3600) return `${Math.floor(seconds / 3600)} ${t('hours')}`
    return `${seconds} ${t('seconds')}`
  }
  return `${v} ${unitLabels[u] || u}`
}

export function formatDuration(
  plan: Partial<SubscriptionPlan>,
  t: TFunction
): string {
  return formatDurationParts(
    plan?.duration_unit,
    plan?.duration_value,
    plan?.custom_seconds,
    t
  )
}

export function formatBillingOptionLabel(
  option: Partial<SubscriptionBillingOption>,
  t: TFunction
): string {
  if (option.label?.trim()) return option.label.trim()
  return formatDurationParts(
    option.duration_unit,
    option.duration_value,
    option.custom_seconds,
    t
  )
}

export function formatResetPeriod(
  plan: Partial<SubscriptionPlan>,
  t: TFunction
): string {
  const period = plan?.quota_reset_period || 'never'
  if (period === 'daily') return t('Daily')
  if (period === 'weekly') return t('Weekly')
  if (period === 'monthly') return t('Monthly')
  if (period === 'custom') {
    const seconds = Number(plan?.quota_reset_custom_seconds || 0)
    if (seconds >= 86400) return `${Math.floor(seconds / 86400)} ${t('days')}`
    if (seconds >= 3600) return `${Math.floor(seconds / 3600)} ${t('hours')}`
    if (seconds >= 60) return `${Math.floor(seconds / 60)} ${t('minutes')}`
    return `${seconds} ${t('seconds')}`
  }
  return t('No Reset')
}

export function formatWindowTitle(
  win: Pick<
    SubscriptionQuotaWindowRule | UserSubscriptionWindow,
    'label' | 'mode' | 'period' | 'period_value' | 'duration_seconds'
  >,
  t: TFunction
): string {
  if (win.label?.trim()) return win.label.trim()
  if (win.mode === 'lifetime' || win.period === 'lifetime') {
    return t('Total Quota')
  }
  const val = win.period_value || 1
  if (win.mode === 'calendar') {
    if (win.period === 'day') return t('Daily')
    if (win.period === 'week') return t('Weekly')
    if (win.period === 'month') return t('Monthly')
  }
  if (win.period === 'hour') {
    return t('Every {{count}}h', { count: val })
  }
  if (win.period === 'day') {
    return val === 1 ? t('Daily') : t('Every {{count}}d', { count: val })
  }
  if (win.period === 'week') {
    return val === 1 ? t('Weekly') : t('Every {{count}}w', { count: val })
  }
  if (win.period === 'month') {
    return val === 1 ? t('Monthly') : t('Every {{count}}mo', { count: val })
  }
  const sec = Number(win.duration_seconds || 0)
  if (sec >= 86400 && sec % 86400 === 0) {
    return t('Every {{count}}d', { count: sec / 86400 })
  }
  if (sec >= 3600 && sec % 3600 === 0) {
    return t('Every {{count}}h', { count: sec / 3600 })
  }
  return `${sec}s`
}

export function getBillingUnitDetails(
  unit: SubscriptionBillingUnit | undefined,
  t: TFunction
) {
  if (unit === 'tokens') {
    return {
      label: t('By tokens'),
      description: t(
        'All input and output tokens count equally. Cached input counts once.'
      ),
    }
  }
  if (unit === 'requests') {
    return {
      label: t('Per Request'),
      description: t(
        'Each matching request counts once on success, even when streamed.'
      ),
    }
  }
  return {
    label: t('By amount'),
    description: t('Deduct monetary quota across eligible models'),
  }
}

export function formatAllowance(
  value: number,
  unit: SubscriptionBillingUnit | undefined,
  t: TFunction,
  money: (quota: number) => string = formatQuota
): string {
  if (unit === 'requests') {
    if (Math.abs(value) === 1) return t('{{value}} request', { value })
    return t('{{value}} requests', { value: value.toLocaleString() })
  }
  if (unit === 'tokens') {
    if (Math.abs(value) === 1) return t('{{value}} token', { value })
    return t('{{value}} tokens', { value: value.toLocaleString() })
  }
  return money(value)
}

export function formatWindowRuleSummary(
  rule: SubscriptionQuotaWindowRule,
  t: TFunction,
  unit?: SubscriptionBillingUnit
): string {
  const title = formatWindowTitle(rule, t)
  const parts: string[] = []
  if (rule.quota_limit > 0) {
    parts.push(formatAllowance(rule.quota_limit, unit, t))
  }
  if ((rule.request_limit || 0) > 0) {
    parts.push(t('{{count}} reqs', { count: rule.request_limit }))
  }
  return parts.length > 0 ? `${title}: ${parts.join(' / ')}` : title
}

export function formatRelativeReset(windowEnd: number, t: TFunction): string {
  if (!windowEnd) return ''
  const diffSec = Math.max(0, Math.floor(windowEnd - Date.now() / 1000))
  if (diffSec <= 0) return t('Resetting soon')
  const days = Math.floor(diffSec / 86400)
  const hours = Math.floor((diffSec % 86400) / 3600)
  const mins = Math.floor((diffSec % 3600) / 60)
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${mins}m`
  return `${Math.max(1, mins)}m`
}

export function getEffectiveBillingOptions(
  plan: Partial<SubscriptionPlan>
): SubscriptionBillingOption[] {
  if (plan.billing_options?.length) {
    return plan.billing_options.filter((o) => o.enabled !== false)
  }
  return [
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
}

export function formatTimestamp(ts: number): string {
  if (!ts) return '-'
  return dayjs(ts * 1000).format('YYYY-MM-DD HH:mm:ss')
}
