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
import { Check, Clock, Crown, RefreshCw, Sparkles } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { GroupBadge } from '@/components/group-badge'
import {
  StatusBadge,
  dotColorMap,
  textColorMap,
} from '@/components/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { TitledCard } from '@/components/ui/titled-card'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  getPublicPlans,
  getSelfSubscriptionFull,
} from '@/features/subscriptions/api'
import { SubscriptionPurchaseDialog } from '@/features/subscriptions/components/dialogs/subscription-purchase-dialog'
import {
  formatBillingOptionLabel,
  formatDurationParts,
  formatRelativeReset,
  formatAllowance,
  formatWindowRuleSummary,
  formatWindowTitle,
  getEffectiveBillingOptions,
} from '@/features/subscriptions/lib'
import type {
  PlanRecord,
  UserSubscriptionRecord,
} from '@/features/subscriptions/types'
import { formatBillingCurrencyFromUSD } from '@/lib/currency'
import { cn } from '@/lib/utils'

import type { PaymentMethod, TopupInfo } from '../types'

interface SubscriptionPlansCardProps {
  topupInfo: TopupInfo | null
  onAvailabilityChange?: (available: boolean) => void
  userQuota?: number
  onPurchaseSuccess?: () => void | Promise<void>
}

function getEpayMethods(payMethods: PaymentMethod[] = []): PaymentMethod[] {
  return payMethods.filter(
    (m) =>
      m?.type &&
      m.type !== 'stripe' &&
      m.type !== 'creem' &&
      m.type !== 'waffo' &&
      m.type !== 'waffo_pancake'
  )
}

export function SubscriptionPlansCard({
  topupInfo,
  onAvailabilityChange,
  userQuota,
  onPurchaseSuccess,
}: SubscriptionPlansCardProps) {
  const { t, i18n } = useTranslation()

  const [plans, setPlans] = useState<PlanRecord[]>([])
  const [activeSubscriptions, setActiveSubscriptions] = useState<
    UserSubscriptionRecord[]
  >([])
  const [allSubscriptions, setAllSubscriptions] = useState<
    UserSubscriptionRecord[]
  >([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)

  // Selected billing option key per plan card
  const [selectedOptions, setSelectedOptions] = useState<
    Record<number, string>
  >({})

  const [purchaseOpen, setPurchaseOpen] = useState(false)
  const [selectedPlan, setSelectedPlan] = useState<PlanRecord | null>(null)
  const [selectedPurchaseOptionKey, setSelectedPurchaseOptionKey] = useState('')

  const enableStripe = !!topupInfo?.enable_stripe_topup
  const enableOnlineTopUp = !!topupInfo?.enable_online_topup
  const epayMethods = useMemo(
    () => getEpayMethods(topupInfo?.pay_methods),
    [topupInfo?.pay_methods]
  )

  const fetchPlans = useCallback(async () => {
    try {
      const res = await getPublicPlans()
      if (res.success) {
        setPlans(res.data || [])
      }
    } catch {
      setPlans([])
    }
  }, [])

  const fetchSelfSubscription = useCallback(async () => {
    try {
      const res = await getSelfSubscriptionFull()
      if (res.success && res.data) {
        setActiveSubscriptions(res.data.subscriptions || [])
        setAllSubscriptions(res.data.all_subscriptions || [])
      }
    } catch {
      // ignore
    }
  }, [])

  useEffect(() => {
    const init = async () => {
      setLoading(true)
      await Promise.all([fetchPlans(), fetchSelfSubscription()])
      setLoading(false)
    }
    init()
  }, [fetchPlans, fetchSelfSubscription, i18n.resolvedLanguage])

  const handleRefresh = async () => {
    setRefreshing(true)
    try {
      await fetchSelfSubscription()
    } finally {
      setRefreshing(false)
    }
  }

  const nowSec = Date.now() / 1000
  const scheduledSubscriptions = useMemo(
    () =>
      allSubscriptions.filter(
        (s) =>
          s.subscription?.status === 'scheduled' &&
          (s.subscription?.end_time || 0) > nowSec
      ),
    [allSubscriptions, nowSec]
  )

  const hasActive = activeSubscriptions.length > 0
  const hasAny = allSubscriptions.length > 0
  const isAvailable = loading || plans.length > 0 || hasAny

  const planPurchaseCountMap = useMemo(() => {
    const map = new Map<number, number>()
    for (const sub of allSubscriptions) {
      const planId = sub?.subscription?.plan_id
      if (!planId) continue
      map.set(planId, (map.get(planId) || 0) + 1)
    }
    return map
  }, [allSubscriptions])

  const planActiveCountMap = useMemo(() => {
    const map = new Map<number, number>()
    for (const sub of allSubscriptions) {
      const s = sub?.subscription
      if (!s?.plan_id) continue
      if (
        (s.status === 'active' || s.status === 'scheduled') &&
        (s.end_time || 0) > nowSec
      ) {
        map.set(s.plan_id, (map.get(s.plan_id) || 0) + 1)
      }
    }
    return map
  }, [allSubscriptions, nowSec])

  useEffect(() => {
    onAvailabilityChange?.(isAvailable)
  }, [isAvailable, onAvailabilityChange])

  const planTitleMap = useMemo(() => {
    const map = new Map<number, string>()
    for (const p of plans) {
      if (p?.plan?.id) {
        map.set(p.plan.id, p.plan.title || '')
      }
    }
    return map
  }, [plans])

  const getRemainingDays = (sub: UserSubscriptionRecord) => {
    const endTime = sub?.subscription?.end_time || 0
    if (!endTime) return 0
    return Math.max(0, Math.ceil((endTime - Date.now() / 1000) / 86400))
  }

  if (loading) {
    return (
      <Card data-card-hover='false' className='gap-0 overflow-hidden py-0'>
        <CardHeader className='border-b p-3 !pb-3 sm:p-5 sm:!pb-5'>
          <Skeleton className='h-6 w-32' />
        </CardHeader>
        <CardContent className='space-y-4 p-3 sm:p-5'>
          <Skeleton className='h-20 w-full' />
          <div className='grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3'>
            {['first', 'second', 'third'].map((key) => (
              <Skeleton key={key} className='h-48 w-full' />
            ))}
          </div>
        </CardContent>
      </Card>
    )
  }

  if (plans.length === 0 && !hasAny) {
    return null
  }

  return (
    <>
      <TitledCard
        title={t('Subscription Plans')}
        description={t(
          'Matching requests automatically deduct from your subscription first; any remainder falls back to wallet balance.'
        )}
        icon={<Crown className='h-4 w-4' />}
        iconTone='warning'
        disableHoverEffect
        contentClassName='space-y-4 sm:space-y-5'
      >
        {/* My subscriptions */}
        <div className='rounded-xl border p-3 sm:p-4'>
          <div className='flex flex-wrap items-center justify-between gap-2.5 sm:gap-3'>
            <div className='flex min-w-0 flex-wrap items-center gap-2'>
              <span className='text-sm font-medium'>
                {t('My Subscriptions')}
              </span>
              <span className='flex items-center gap-1.5 text-xs font-medium'>
                <span
                  className={cn(
                    'size-1.5 shrink-0 rounded-full',
                    hasActive ? dotColorMap.success : dotColorMap.neutral
                  )}
                  aria-hidden='true'
                />
                {hasActive ? (
                  <span className={cn(textColorMap.success)}>
                    {activeSubscriptions.length} {t('active')}
                  </span>
                ) : (
                  <span className='text-muted-foreground'>
                    {t('No Active')}
                  </span>
                )}
                {scheduledSubscriptions.length > 0 && (
                  <>
                    <span className='text-muted-foreground/30'>·</span>
                    <span className='text-sky-600 dark:text-sky-400'>
                      {scheduledSubscriptions.length} {t('queued')}
                    </span>
                  </>
                )}
                {allSubscriptions.length >
                  activeSubscriptions.length +
                    scheduledSubscriptions.length && (
                  <>
                    <span className='text-muted-foreground/30'>·</span>
                    <span className='text-muted-foreground'>
                      {allSubscriptions.length -
                        activeSubscriptions.length -
                        scheduledSubscriptions.length}{' '}
                      {t('expired')}
                    </span>
                  </>
                )}
              </span>
            </div>
            <Button
              variant='ghost'
              size='icon'
              className='h-8 w-8'
              onClick={handleRefresh}
              disabled={refreshing}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
              />
            </Button>
          </div>

          {hasAny && (
            <>
              <Separator className='my-3' />
              <div className='max-h-80 space-y-3 overflow-y-auto pr-1'>
                {allSubscriptions.map((sub) => {
                  const subscription = sub.subscription
                  const windows = subscription?.windows || []
                  const totalAmount = Number(subscription?.amount_total || 0)
                  const usedAmount = Number(subscription?.amount_used || 0)
                  const remainAmount =
                    totalAmount > 0 ? Math.max(0, totalAmount - usedAmount) : 0
                  const planTitle =
                    sub.plan_title ||
                    planTitleMap.get(subscription?.plan_id) ||
                    ''
                  const remainDays = getRemainingDays(sub)
                  const now = Date.now() / 1000
                  const isExpired = (subscription?.end_time || 0) < now
                  const isCancelled = subscription?.status === 'cancelled'
                  const isScheduled =
                    subscription?.status === 'scheduled' && !isExpired
                  const isActive =
                    subscription?.status === 'active' && !isExpired
                  const allowedGroups = subscription?.allowed_groups || []
                  const modelRules = subscription?.model_rules || []
                  const modelScopeMode = subscription?.model_scope_mode || 'all'
                  const modelTypes = subscription?.allowed_model_types || []

                  let statusBadge = (
                    <StatusBadge
                      label={t('Expired')}
                      variant='neutral'
                      copyable={false}
                    />
                  )
                  if (isActive) {
                    statusBadge = (
                      <StatusBadge
                        label={t('Active')}
                        variant='success'
                        copyable={false}
                      />
                    )
                  } else if (isScheduled) {
                    statusBadge = (
                      <StatusBadge
                        label={t('Scheduled')}
                        variant='info'
                        copyable={false}
                      />
                    )
                  } else if (
                    subscription?.status === 'refunded' ||
                    subscription?.status === 'refund_pending'
                  ) {
                    statusBadge = (
                      <StatusBadge
                        label={
                          subscription.status === 'refunded'
                            ? t('Refunded')
                            : t('Refund pending')
                        }
                        variant={
                          subscription.status === 'refunded'
                            ? 'info'
                            : 'warning'
                        }
                        copyable={false}
                      />
                    )
                  } else if (isCancelled) {
                    statusBadge = (
                      <StatusBadge
                        label={t('Cancelled')}
                        variant='neutral'
                        copyable={false}
                      />
                    )
                  }

                  let endTimeLabel = t('Expired at')
                  if (isActive) {
                    endTimeLabel = t('Until')
                  } else if (isScheduled) {
                    endTimeLabel = t('Activates at')
                  } else if (subscription?.status === 'refunded') {
                    endTimeLabel = t('End')
                  } else if (subscription?.status === 'refund_pending') {
                    endTimeLabel = t('Until')
                  } else if (isCancelled) {
                    endTimeLabel = t('Cancelled at')
                  }

                  return (
                    <div
                      key={subscription?.id}
                      className='bg-background space-y-2 rounded-md border p-3 text-xs'
                    >
                      <div className='flex flex-wrap items-center justify-between gap-2'>
                        <div className='flex flex-wrap items-center gap-2'>
                          <span className='font-medium'>
                            {planTitle
                              ? `${planTitle} · #${subscription?.id}`
                              : `${t('Subscription')} #${subscription?.id}`}
                          </span>
                          {statusBadge}
                          {subscription?.billing_option_label && (
                            <Badge
                              variant='outline'
                              className='h-5 px-1.5 text-[10px]'
                            >
                              {subscription.billing_option_label}
                            </Badge>
                          )}
                        </div>
                        {isActive && (
                          <span className='text-muted-foreground'>
                            {t('{{count}} days remaining', {
                              count: remainDays,
                            })}
                          </span>
                        )}
                      </div>

                      <div className='text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1'>
                        <span>
                          {endTimeLabel}{' '}
                          {new Date(
                            ((isScheduled
                              ? subscription?.start_time
                              : subscription?.end_time) || 0) * 1000
                          ).toLocaleString()}
                        </span>
                        {isScheduled && subscription?.end_time > 0 && (
                          <span>
                            →{' '}
                            {new Date(
                              subscription.end_time * 1000
                            ).toLocaleString()}
                          </span>
                        )}
                      </div>

                      {/* Scope badges */}
                      {(allowedGroups.length > 0 ||
                        (modelScopeMode !== 'all' && modelRules.length > 0) ||
                        modelTypes.length > 0) && (
                        <div className='flex flex-wrap items-center gap-1.5'>
                          {allowedGroups.map((g) => (
                            <GroupBadge key={g} group={g} />
                          ))}
                          {modelScopeMode !== 'all' &&
                            modelRules.length > 0 && (
                              <Badge
                                variant='secondary'
                                className='h-5 px-1.5 text-[10px]'
                              >
                                {modelScopeMode === 'allowlist'
                                  ? t('Models: {{count}} allowed', {
                                      count: modelRules.length,
                                    })
                                  : t('Models: {{count}} excluded', {
                                      count: modelRules.length,
                                    })}
                              </Badge>
                            )}
                          {modelTypes.length > 0 && (
                            <Badge
                              variant='outline'
                              className='h-5 px-1.5 text-[10px]'
                            >
                              {modelTypes
                                .map((mt) => mt.toUpperCase())
                                .join(' / ')}
                            </Badge>
                          )}
                        </div>
                      )}

                      {/* Multi-window live progress bars */}
                      {windows.length > 0 ? (
                        <div className='space-y-2 pt-1'>
                          {windows.map((w) => {
                            const limit = Number(w.quota_limit || 0)
                            const used = Number(w.quota_used || 0)
                            const remain =
                              limit > 0 ? Math.max(0, limit - used) : 0
                            const pct =
                              limit > 0
                                ? Math.min(
                                    100,
                                    Math.round((used / limit) * 100)
                                  )
                                : 0
                            const isIdleRolling =
                              w.mode === 'rolling_on_use' &&
                              (!w.window_end || w.window_end <= 0)
                            return (
                              <div key={w.window_key} className='space-y-1'>
                                <div className='flex flex-wrap items-center justify-between gap-2 tabular-nums'>
                                  <span className='font-medium'>
                                    {formatWindowTitle(w, t)}
                                  </span>
                                  <div className='text-muted-foreground flex items-center gap-2'>
                                    {limit > 0 ? (
                                      <Tooltip>
                                        <TooltipTrigger
                                          render={
                                            <span className='cursor-help' />
                                          }
                                        >
                                          {formatAllowance(
                                            used,
                                            subscription?.billing_unit,
                                            t
                                          )}{' '}
                                          /{' '}
                                          {formatAllowance(
                                            limit,
                                            subscription?.billing_unit,
                                            t
                                          )}{' '}
                                          · {t('Remaining')}{' '}
                                          {formatAllowance(
                                            remain,
                                            subscription?.billing_unit,
                                            t
                                          )}
                                        </TooltipTrigger>
                                        <TooltipContent>
                                          {t('Raw Quota')}: {used}/{limit} ·{' '}
                                          {t('Remaining')} {remain}
                                        </TooltipContent>
                                      </Tooltip>
                                    ) : (
                                      <span>{t('Unlimited')}</span>
                                    )}
                                    {(w.request_limit || 0) > 0 && (
                                      <span>
                                        ({w.request_used || 0}/{w.request_limit}{' '}
                                        {t('reqs')})
                                      </span>
                                    )}
                                    {isActive && isIdleRolling && (
                                      <span className='text-muted-foreground inline-flex items-center gap-0.5'>
                                        <Clock className='h-3 w-3' />
                                        {t('Starts on first request')}
                                      </span>
                                    )}
                                    {isActive &&
                                      !isIdleRolling &&
                                      w.window_end > 0 &&
                                      w.mode !== 'lifetime' && (
                                        <span className='text-muted-foreground inline-flex items-center gap-0.5'>
                                          <Clock className='h-3 w-3' />
                                          {t('Resets in {{time}}', {
                                            time: formatRelativeReset(
                                              w.window_end,
                                              t
                                            ),
                                          })}
                                        </span>
                                      )}
                                  </div>
                                </div>
                                {limit > 0 && isActive && (
                                  <Progress value={pct} className='h-1.5' />
                                )}
                              </div>
                            )
                          })}
                        </div>
                      ) : (
                        <div className='space-y-1'>
                          <div className='text-muted-foreground'>
                            {t('Total Quota')}:{' '}
                            {totalAmount > 0
                              ? `${formatAllowance(usedAmount, subscription?.billing_unit, t)} / ${formatAllowance(totalAmount, subscription?.billing_unit, t)} · ${t('Remaining')} ${formatAllowance(remainAmount, subscription?.billing_unit, t)}`
                              : t('Unlimited')}
                          </div>
                          {totalAmount > 0 && isActive && (
                            <Progress
                              value={Math.min(
                                100,
                                Math.round((usedAmount / totalAmount) * 100)
                              )}
                              className='h-1.5'
                            />
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </>
          )}

          {!hasAny && (
            <p className='text-muted-foreground mt-2 text-xs'>
              {t('Subscribe to a plan for model access')}
            </p>
          )}
        </div>

        {/* Available plans grid */}
        {plans.length > 0 ? (
          <div className='grid grid-cols-1 gap-3 2xl:grid-cols-2 2xl:gap-4'>
            {plans.map((p, index) => {
              const plan = p?.plan
              if (!plan) return null
              const options = getEffectiveBillingOptions(plan)
              if (!options.length) return null
              const selectedKey = selectedOptions[plan.id] || options[0]?.key
              const activeOpt =
                options.find((o) => o.key === selectedKey) || options[0]
              const price = formatBillingCurrencyFromUSD(
                activeOpt?.price_amount ?? plan.price_amount
              )
              const isPopular = index === 0 && plans.length > 1
              const lifetimeLimit = Number(plan.max_purchase_per_user || 0)
              const activeLimit = Number(plan.max_active_per_user || 0)
              const lifetimeCount = planPurchaseCountMap.get(plan.id) || 0
              const activeCount = planActiveCountMap.get(plan.id) || 0
              const reached =
                (lifetimeLimit > 0 && lifetimeCount >= lifetimeLimit) ||
                (activeLimit > 0 && activeCount >= activeLimit)
              const quotaWindows = plan.quota_windows || []
              const allowedGroups = plan.allowed_groups || []
              const modelRules = plan.model_rules || []
              const modelTypes = plan.allowed_model_types || []
              let modelScopeLabel = ''
              if (plan.model_scope_mode === 'allowlist') {
                modelScopeLabel = t('Applicable Models')
              } else if (plan.model_scope_mode === 'denylist') {
                modelScopeLabel = t('Excluded Models')
              }

              const benefits: string[] = [
                `${t('Validity Period')}: ${formatDurationParts(
                  activeOpt?.duration_unit,
                  activeOpt?.duration_value,
                  activeOpt?.custom_seconds,
                  t
                )}`,
                ...(quotaWindows.length > 0
                  ? quotaWindows.map((w) =>
                      formatWindowRuleSummary(w, t, plan.billing_unit)
                    )
                  : [
                      Number(plan.total_amount || 0) > 0
                        ? `${t('Total Quota')}: ${formatAllowance(Number(plan.total_amount), plan.billing_unit, t)}`
                        : `${t('Total Quota')}: ${t('Unlimited')}`,
                    ]),
                modelScopeLabel && modelRules.length > 0
                  ? `${modelScopeLabel}: ${modelRules.slice(0, 3).join(', ')}${modelRules.length > 3 ? ` +${modelRules.length - 3}` : ''}`
                  : '',
                modelTypes.length > 0
                  ? `${t('Model Types')}: ${modelTypes.map((mt) => mt.toUpperCase()).join(' / ')}`
                  : '',
                (plan.max_concurrency || 0) > 0
                  ? t('Concurrency limit: {{count}}', {
                      count: plan.max_concurrency,
                    })
                  : '',
                (plan.rpm_limit || 0) > 0
                  ? t('Rate limit: {{count}} RPM', { count: plan.rpm_limit })
                  : '',
                plan.stack_mode === 'extend'
                  ? t('Repurchasing extends validity seamlessly')
                  : '',
              ].filter(Boolean)

              return (
                <Card
                  key={plan.id}
                  data-card-hover='false'
                  className={cn(isPopular && 'border-primary/70 shadow-sm')}
                >
                  <CardContent className='flex h-full flex-col p-3.5 sm:p-4'>
                    <div className='mb-2 flex items-start justify-between gap-3'>
                      <div className='min-w-0'>
                        <h4 className='truncate font-semibold'>
                          {plan.title || t('Subscription Plans')}
                        </h4>
                        {plan.subtitle && (
                          <p className='text-muted-foreground truncate text-xs'>
                            {plan.subtitle}
                          </p>
                        )}
                      </div>
                      {isPopular && (
                        <StatusBadge
                          variant='info'
                          copyable={false}
                          className='shrink-0'
                        >
                          <Sparkles className='h-3 w-3' />
                          {t('Recommended')}
                        </StatusBadge>
                      )}
                    </div>

                    {/* Multi-cycle SKU switcher */}
                    {options.length > 1 && (
                      <div className='mb-2 flex flex-wrap gap-1.5'>
                        {options.map((opt) => {
                          const isSelected = opt.key === activeOpt?.key
                          return (
                            <button
                              key={opt.key}
                              type='button'
                              onClick={() =>
                                setSelectedOptions((prev) => ({
                                  ...prev,
                                  [plan.id]: opt.key,
                                }))
                              }
                              className={cn(
                                'inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors',
                                isSelected
                                  ? 'border-primary bg-primary text-primary-foreground'
                                  : 'border-border bg-muted/40 text-muted-foreground hover:bg-muted'
                              )}
                            >
                              <span>{formatBillingOptionLabel(opt, t)}</span>
                              {opt.discount_badge && (
                                <span
                                  className={cn(
                                    'rounded px-1 text-[10px]',
                                    isSelected
                                      ? 'bg-primary-foreground/20 text-primary-foreground'
                                      : 'bg-primary/10 text-primary'
                                  )}
                                >
                                  {opt.discount_badge}
                                </span>
                              )}
                            </button>
                          )
                        })}
                      </div>
                    )}

                    <div className='py-1.5'>
                      <span className='text-primary text-2xl font-bold tabular-nums'>
                        {price}
                      </span>
                    </div>

                    {/* Applicable groups preview */}
                    {allowedGroups.length > 0 && (
                      <div className='mb-2 flex flex-wrap items-center gap-1'>
                        <span className='text-muted-foreground mr-0.5 text-xs'>
                          {t('Groups')}:
                        </span>
                        {allowedGroups.map((g) => (
                          <GroupBadge key={g} group={g} />
                        ))}
                      </div>
                    )}

                    <div className='flex-1 space-y-1.5 pb-3'>
                      {benefits.map((label) => (
                        <div
                          key={label}
                          className='text-muted-foreground flex items-start gap-2 text-xs'
                        >
                          <Check className='text-primary mt-0.5 h-3 w-3 shrink-0' />
                          <span>{label}</span>
                        </div>
                      ))}
                    </div>

                    <Separator className='mb-3' />

                    {reached ? (
                      <Button variant='outline' className='w-full' disabled>
                        {t('Limit Reached')}
                      </Button>
                    ) : (
                      <Button
                        variant='outline'
                        className='w-full'
                        onClick={() => {
                          setSelectedPlan(p)
                          setSelectedPurchaseOptionKey(activeOpt?.key || '')
                          setPurchaseOpen(true)
                        }}
                      >
                        {activeCount > 0 && plan.stack_mode === 'extend'
                          ? t('Renew / Extend')
                          : t('Subscribe Now')}
                      </Button>
                    )}
                  </CardContent>
                </Card>
              )
            })}
          </div>
        ) : (
          <p className='text-muted-foreground py-4 text-center text-sm'>
            {t('No plans available')}
          </p>
        )}
      </TitledCard>

      <SubscriptionPurchaseDialog
        open={purchaseOpen}
        onOpenChange={(open) => {
          setPurchaseOpen(open)
          if (!open) {
            fetchSelfSubscription()
          }
        }}
        plan={selectedPlan}
        initialOptionKey={selectedPurchaseOptionKey}
        enableStripe={enableStripe}
        enableOnlineTopUp={enableOnlineTopUp}
        epayMethods={epayMethods}
        userQuota={userQuota}
        onPurchaseSuccess={onPurchaseSuccess}
        purchaseLimit={
          selectedPlan?.plan?.max_purchase_per_user
            ? Number(selectedPlan.plan.max_purchase_per_user)
            : undefined
        }
        purchaseCount={
          selectedPlan?.plan?.id
            ? planPurchaseCountMap.get(selectedPlan.plan.id)
            : undefined
        }
        activeLimit={
          selectedPlan?.plan?.max_active_per_user
            ? Number(selectedPlan.plan.max_active_per_user)
            : undefined
        }
        activeCount={
          selectedPlan?.plan?.id
            ? planActiveCountMap.get(selectedPlan.plan.id)
            : undefined
        }
      />
    </>
  )
}
