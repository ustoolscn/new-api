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
import { zodResolver } from '@hookform/resolvers/zod'
import {
  CalendarClock,
  Check,
  ChevronDown,
  Coins,
  Filter,
  Gauge,
  Hash,
  Layers,
  Plus,
  RefreshCw,
  Settings2,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  useFieldArray,
  useForm,
  type FieldErrors,
  type Resolver,
} from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  sideDrawerContentClassName,
  sideDrawerFooterClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
} from '@/components/drawer-layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { FieldHelpTooltip } from '@/components/ui/field-help-tooltip'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { IconBadge } from '@/components/ui/icon-badge'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { getCurrencyDisplay, getCurrencyLabel } from '@/lib/currency'
import { parseQuotaFromDollars } from '@/lib/format'
import { cn } from '@/lib/utils'

import {
  createPlan,
  getAvailableModels,
  getGroups,
  getRoutingGroups,
  updatePlan,
} from '../api'
import {
  getDurationUnitOptions,
  getWindowModeOptions,
  getWindowPeriodOptions,
  SUBSCRIPTION_MODEL_TYPES,
} from '../constants'
import {
  fixedAllowance,
  formatAllowance,
  formatBillingOptionLabel,
  formatDurationParts,
  formatSubscriptionPrice,
  formatWindowTitle,
  formValuesToPlanPayload,
  getBillingUnitDetails,
  getPlanFormSchema,
  PLAN_FORM_DEFAULTS,
  planToFormValues,
  type PlanFormValues,
} from '../lib'
import type { PlanRecord, SubscriptionBillingUnit } from '../types'
import { useSubscriptions } from './subscriptions-provider'

type DrawerTab = 'basic' | 'quota' | 'scope' | 'advanced'

function PlanChoice(props: {
  label: string
  description: string
  icon?: typeof Coins
  selected: boolean
  disabled?: boolean
  onSelect: () => void
}) {
  const Icon = props.icon
  return (
    <div
      className={cn(
        'relative flex items-center gap-1.5 rounded-lg border px-3 py-2.5 text-xs font-semibold transition-colors',
        props.selected
          ? 'border-primary bg-primary/[0.06] ring-primary/20 ring-1'
          : 'border-border/80 bg-background hover:bg-muted/40'
      )}
    >
      <button
        type='button'
        aria-pressed={props.selected}
        disabled={props.disabled}
        onClick={props.onSelect}
        className='inline-flex items-center gap-1.5 text-left after:absolute after:inset-0 disabled:cursor-not-allowed disabled:opacity-70'
      >
        {Icon && <Icon className='text-primary size-4 shrink-0' />}
        {props.label}
      </button>
      <FieldHelpTooltip className='relative'>
        {props.description}
      </FieldHelpTooltip>
      {props.selected && (
        <Check aria-hidden className='text-primary ml-auto size-4 shrink-0' />
      )}
    </div>
  )
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  currentRow?: PlanRecord
}

const TAB_ORDER: DrawerTab[] = ['basic', 'quota', 'scope', 'advanced']

function revealActiveTab(node: HTMLButtonElement | null) {
  node?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

function getTabErrors(
  errors: FieldErrors<PlanFormValues>
): Record<DrawerTab, boolean> {
  return {
    basic: Boolean(errors.title || errors.subtitle || errors.billing_options),
    quota: Boolean(errors.billing_unit || errors.quota_windows),
    scope: Boolean(
      errors.allowed_groups ||
      errors.model_scope_mode ||
      errors.model_rules ||
      errors.allowed_model_types
    ),
    advanced: Boolean(
      errors.stack_mode ||
      errors.max_active_per_user ||
      errors.max_purchase_per_user ||
      errors.sort_order ||
      errors.max_concurrency ||
      errors.rpm_limit ||
      errors.upgrade_group ||
      errors.downgrade_group
    ),
  }
}

export function SubscriptionsMutateDrawer({
  open,
  onOpenChange,
  currentRow,
}: Props) {
  const { t } = useTranslation()
  const isEdit = !!currentRow?.plan?.id
  const { triggerRefresh } = useSubscriptions()
  const { meta: currencyMeta } = getCurrencyDisplay()
  const tokensOnly = currencyMeta.kind === 'tokens'
  const currencyLabel = getCurrencyLabel()

  const [activeTab, setActiveTab] = useState<DrawerTab>('basic')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [userGroupOptions, setUserGroupOptions] = useState<string[]>([])
  const [routingGroupOptions, setRoutingGroupOptions] = useState<string[]>([])
  const [availableModels, setAvailableModels] = useState<string[]>([])
  const [modelInput, setModelInput] = useState('')
  const [advancedGroupOpen, setAdvancedGroupOpen] = useState(false)

  const schema = getPlanFormSchema(t)
  const form = useForm<PlanFormValues>({
    resolver: zodResolver(schema) as unknown as Resolver<PlanFormValues>,
    defaultValues: PLAN_FORM_DEFAULTS,
  })

  const billingOptionsField = useFieldArray({
    control: form.control,
    name: 'billing_options',
  })

  const quotaWindowsField = useFieldArray({
    control: form.control,
    name: 'quota_windows',
  })

  const savedWindows = useRef<
    Partial<Record<SubscriptionBillingUnit, PlanFormValues['quota_windows']>>
  >({})

  useEffect(() => {
    if (open) {
      savedWindows.current = {}
      setActiveTab('basic')
      if (currentRow?.plan) {
        const vals = planToFormValues(currentRow.plan)
        form.reset(vals)
        setAdvancedGroupOpen(!!(vals.upgrade_group || vals.downgrade_group))
      } else {
        form.reset(PLAN_FORM_DEFAULTS)
        setAdvancedGroupOpen(false)
      }
      setModelInput('')
      let cancelled = false
      const loadOptions = async () => {
        const [userGroupsRes, routingRes, modelsRes] = await Promise.allSettled(
          [getGroups(), getRoutingGroups(), getAvailableModels()]
        )
        if (cancelled) return
        if (
          userGroupsRes.status === 'fulfilled' &&
          userGroupsRes.value.success
        ) {
          setUserGroupOptions(userGroupsRes.value.data || [])
        }
        if (routingRes.status === 'fulfilled' && routingRes.value.success) {
          setRoutingGroupOptions(routingRes.value.data || [])
        }
        if (modelsRes.status === 'fulfilled' && modelsRes.value.success) {
          setAvailableModels(modelsRes.value.data || [])
        }
      }
      void loadOptions()
      return () => {
        cancelled = true
      }
    }
  }, [open, currentRow, form])

  const unit = form.watch('billing_unit')
  const titleValue = form.watch('title')
  const billingOptions = form.watch('billing_options') || []
  const quotaWindows = form.watch('quota_windows') || []
  const allowedGroups = form.watch('allowed_groups') || []
  const modelScopeMode = form.watch('model_scope_mode') || 'all'
  const modelRulesWatched = form.watch('model_rules')
  const modelRules = useMemo(() => modelRulesWatched || [], [modelRulesWatched])
  const allowedModelTypes = form.watch('allowed_model_types') || []
  const maxConcurrency = form.watch('max_concurrency') || 0
  const rpmLimit = form.watch('rpm_limit') || 0

  const unitLocked = Boolean(
    isEdit &&
    (currentRow?.stats?.total_orders ||
      currentRow?.stats?.active_count ||
      currentRow?.stats?.scheduled_count)
  )

  const unitCards = [
    { value: 'quota' as const, icon: Coins },
    { value: 'tokens' as const, icon: Sparkles },
    { value: 'requests' as const, icon: Hash },
  ].map((option) => ({ ...option, ...getBillingUnitDetails(option.value, t) }))

  const limitLabels = {
    quota: t('Quota ({{currency}})', { currency: currencyLabel }),
    tokens: t('Token allowance'),
    requests: t('Included requests'),
  }

  const windowDefaults = {
    quota: [15, 80, 10],
    tokens: [100_000, 500_000, 100_000],
    requests: [50, 250, 50],
  }[unit]

  const switchUnit = (next: SubscriptionBillingUnit) => {
    if (unitLocked || unit === next) return
    savedWindows.current[unit] = form.getValues('quota_windows')
    form.setValue('billing_unit', next, { shouldDirty: true })
    const defaults =
      next === 'quota'
        ? PLAN_FORM_DEFAULTS.quota_windows
        : [fixedAllowance(next)]
    quotaWindowsField.replace(savedWindows.current[next] ?? defaults)
    form.clearErrors('quota_windows')
  }

  const filteredModelSuggestions = useMemo(() => {
    const q = modelInput.trim().toLowerCase()
    const selected = new Set(modelRules.map((m) => m.toLowerCase()))
    return availableModels
      .filter((m) => !selected.has(m.toLowerCase()))
      .filter((m) => (!q ? true : m.toLowerCase().includes(q)))
      .slice(0, 16)
  }, [availableModels, modelInput, modelRules])

  const toggleAllowedGroup = (group: string) => {
    const current = form.getValues('allowed_groups') || []
    if (current.includes(group)) {
      form.setValue(
        'allowed_groups',
        current.filter((g) => g !== group),
        { shouldDirty: true }
      )
    } else {
      form.setValue('allowed_groups', [...current, group], {
        shouldDirty: true,
      })
    }
  }

  const toggleModelType = (mt: string) => {
    const current = form.getValues('allowed_model_types') || []
    if (current.includes(mt)) {
      form.setValue(
        'allowed_model_types',
        current.filter((item) => item !== mt),
        { shouldDirty: true }
      )
    } else {
      form.setValue('allowed_model_types', [...current, mt], {
        shouldDirty: true,
      })
    }
  }

  const addModelRule = (raw: string) => {
    const parts = raw
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean)
    if (parts.length === 0) return
    const current = form.getValues('model_rules') || []
    const existing = new Set(current.map((r) => r.toLowerCase()))
    const next = [...current]
    for (const p of parts) {
      if (!existing.has(p.toLowerCase())) {
        existing.add(p.toLowerCase())
        next.push(p)
      }
    }
    form.setValue('model_rules', next, { shouldDirty: true })
    setModelInput('')
  }

  const removeModelRule = (rule: string) => {
    const current = form.getValues('model_rules') || []
    form.setValue(
      'model_rules',
      current.filter((r) => r !== rule),
      { shouldDirty: true }
    )
  }

  const applyBillingPresetMultiCycle = () => {
    const basePrice = form.getValues('billing_options.0.price_amount') || 20
    billingOptionsField.replace([
      {
        key: 'monthly',
        label: t('Monthly'),
        price_amount: basePrice,
        duration_unit: 'month',
        duration_value: 1,
        custom_seconds: 0,
        stripe_price_id: '',
        discount_badge: '',
        enabled: true,
        sort_order: 0,
      },
      {
        key: 'quarterly',
        label: t('Quarterly'),
        price_amount: Number((basePrice * 3 * 0.9).toFixed(2)),
        duration_unit: 'month',
        duration_value: 3,
        custom_seconds: 0,
        stripe_price_id: '',
        discount_badge: t('10% OFF'),
        enabled: true,
        sort_order: 1,
      },
      {
        key: 'yearly',
        label: t('Yearly'),
        price_amount: Number((basePrice * 12 * 0.8).toFixed(2)),
        duration_unit: 'year',
        duration_value: 1,
        custom_seconds: 0,
        stripe_price_id: '',
        discount_badge: t('20% OFF'),
        enabled: true,
        sort_order: 2,
      },
    ])
  }

  const applyWindowPresetOfficialDual = () => {
    quotaWindowsField.replace([
      {
        key: 'win_5h',
        label: t('Every {{count}}h', { count: 5 }),
        mode: 'rolling_on_use',
        period: 'hour',
        period_value: 5,
        duration_seconds: 5 * 3600,
        limit: windowDefaults[0],
        request_limit: 0,
      },
      {
        key: 'win_7d',
        label: t('Weekly'),
        mode: 'fixed_interval',
        period: 'week',
        period_value: 1,
        duration_seconds: 7 * 86400,
        limit: windowDefaults[1],
        request_limit: 0,
      },
    ])
  }

  const applyWindowPresetDaily = () => {
    quotaWindowsField.replace([
      {
        key: 'win_daily',
        label: t('Daily'),
        mode: 'calendar',
        period: 'day',
        period_value: 1,
        duration_seconds: 0,
        limit: windowDefaults[2],
        request_limit: 0,
      },
    ])
  }

  const applyWindowPresetLifetime = () => {
    quotaWindowsField.replace([fixedAllowance(unit)])
  }

  const onSubmit = async (values: PlanFormValues) => {
    setIsSubmitting(true)
    try {
      const payload = formValuesToPlanPayload(values)
      if (isEdit && currentRow?.plan?.id) {
        const res = await updatePlan(currentRow.plan.id, payload)
        if (res.success) {
          toast.success(t('Update succeeded'))
          onOpenChange(false)
          triggerRefresh()
        }
      } else {
        const res = await createPlan(payload)
        if (res.success) {
          toast.success(t('Create succeeded'))
          onOpenChange(false)
          triggerRefresh()
        }
      }
    } catch {
      toast.error(t('Request failed'))
    } finally {
      setIsSubmitting(false)
    }
  }

  const onInvalid = (errors: FieldErrors<PlanFormValues>) => {
    const tabErrs = getTabErrors(errors)
    const firstTab = TAB_ORDER.find((tab) => tabErrs[tab])
    if (firstTab) {
      setActiveTab(firstTab)
    }
    toast.error(t('Please fix the highlighted fields before saving'))
  }

  const durationUnitOpts = getDurationUnitOptions(t)
  const windowModeOpts = getWindowModeOptions(t)
  const windowPeriodOpts = getWindowPeriodOptions(t)
  const tabErrors = getTabErrors(form.formState.errors)

  // Live summary derivations
  const enabledOptions = billingOptions.filter((o) => o.enabled !== false)
  const minPrice = (
    enabledOptions.length ? enabledOptions : billingOptions
  ).reduce(
    (min, o) => {
      const p = Number(o.price_amount || 0)
      return p < min ? p : min
    },
    Number((enabledOptions[0] ?? billingOptions[0])?.price_amount || 0)
  )

  const formatFormWindowAllowance = (rawLimit: number) => {
    if (rawLimit <= 0) return t('Unlimited')
    if (unit === 'quota') {
      return formatAllowance(parseQuotaFromDollars(rawLimit), 'quota', t)
    }
    return formatAllowance(rawLimit, unit, t)
  }

  const scopeBadgeCount =
    allowedGroups.length +
    allowedModelTypes.length +
    (modelScopeMode !== 'all' ? modelRules.length : 0)

  const advancedCount = (maxConcurrency > 0 ? 1 : 0) + (rpmLimit > 0 ? 1 : 0)

  const tabItems: Array<{
    id: DrawerTab
    label: string
    badge?: string
    icon: typeof Settings2
  }> = [
    {
      id: 'basic',
      label: t('Basic & Pricing'),
      badge: `${billingOptions.length}`,
      icon: CalendarClock,
    },
    {
      id: 'quota',
      label: t('Quota & Windows'),
      badge:
        quotaWindows.length > 0 ? `${quotaWindows.length}` : t('Unlimited'),
      icon: RefreshCw,
    },
    {
      id: 'scope',
      label: t('Scope'),
      badge: scopeBadgeCount > 0 ? `${scopeBadgeCount}` : undefined,
      icon: Filter,
    },
    {
      id: 'advanced',
      label: t('Purchase & Advanced'),
      badge: advancedCount > 0 ? `${advancedCount}` : undefined,
      icon: SlidersHorizontal,
    },
  ]

  const currentTabIndex = TAB_ORDER.indexOf(activeTab)

  const scopeSummaryParts: string[] = []
  if (allowedGroups.length > 0) {
    scopeSummaryParts.push(`${allowedGroups.length} ${t('Groups')}`)
  }
  if (allowedModelTypes.length > 0) {
    scopeSummaryParts.push(
      allowedModelTypes.map((m) => m.toUpperCase()).join('/')
    )
  }
  if (modelScopeMode === 'allowlist' && modelRules.length > 0) {
    scopeSummaryParts.push(
      t('Models: {{count}} allowed', { count: modelRules.length })
    )
  } else if (modelScopeMode === 'denylist' && modelRules.length > 0) {
    scopeSummaryParts.push(
      t('Models: {{count}} excluded', { count: modelRules.length })
    )
  }
  const scopeSummaryText =
    scopeBadgeCount === 0
      ? t('All groups & models')
      : scopeSummaryParts.join(' · ')

  let drawerTitle = t('Create new subscription plan')
  if (isEdit) drawerTitle = t('Update plan info')
  const drawerDescription = isEdit
    ? t('Modify existing subscription plan configuration')
    : t(
        'Configure billing durations, multi-window quota limits, and group/model scope'
      )

  return (
    <Sheet
      open={open}
      onOpenChange={(v) => {
        onOpenChange(v)
        if (!v) {
          form.reset()
        }
      }}
    >
      <SheetContent
        className={sideDrawerContentClassName('sm:max-w-3xl lg:max-w-[840px]')}
      >
        <SheetHeader
          className={sideDrawerHeaderClassName('gap-3 pb-0 sm:pb-0')}
        >
          <div className='flex items-center gap-1.5 pr-8'>
            <SheetTitle>{drawerTitle}</SheetTitle>
            <SheetDescription className='sr-only'>
              {drawerDescription}
            </SheetDescription>
            <FieldHelpTooltip>{drawerDescription}</FieldHelpTooltip>
          </div>

          {/* Live Summary Strip */}
          <div className='bg-muted/40 border-border/60 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border px-3 py-2 text-xs tabular-nums'>
            <span className='text-foreground max-w-[180px] truncate font-semibold'>
              {titleValue.trim() || t('Untitled plan')}
            </span>
            <span className='text-muted-foreground/40'>|</span>
            <Badge variant='secondary' className='h-5 px-1.5 text-[10px]'>
              {unitCards.find((u) => u.value === unit)?.label}
            </Badge>
            <span className='font-mono font-semibold text-emerald-600 dark:text-emerald-400'>
              {formatSubscriptionPrice(minPrice, 'USD')}
              {enabledOptions.length > 1 ? ` ${t('from')}` : ''}
            </span>
            <span className='text-muted-foreground'>
              {quotaWindows.length > 0
                ? quotaWindows
                    .slice(0, 2)
                    .map(
                      (w) =>
                        `${formatWindowTitle(w, t)} ${formatFormWindowAllowance(Number(w.limit || 0))}`
                    )
                    .join(' · ')
                : t('Unlimited')}
              {quotaWindows.length > 2 ? ` +${quotaWindows.length - 2}` : ''}
            </span>
            <span className='text-muted-foreground/40 hidden sm:inline'>·</span>
            <span className='text-muted-foreground hidden sm:inline'>
              {scopeSummaryText}
            </span>
          </div>

          {/* Section Navigation Tabs */}
          <ScrollArea orientation='horizontal' className='-mx-4 sm:-mx-6'>
            <div role='tablist' className='flex w-max gap-1 px-4 sm:px-6'>
              {tabItems.map((tab, idx) => {
                const Icon = tab.icon
                const isActive = activeTab === tab.id
                const hasError = tabErrors[tab.id]
                let stepBadgeClass = 'bg-muted text-muted-foreground'
                if (hasError) {
                  stepBadgeClass = 'bg-destructive text-destructive-foreground'
                } else if (isActive) {
                  stepBadgeClass = 'bg-primary text-primary-foreground'
                }
                return (
                  <button
                    key={tab.id}
                    ref={isActive ? revealActiveTab : undefined}
                    type='button'
                    role='tab'
                    aria-selected={isActive}
                    onClick={() => setActiveTab(tab.id)}
                    className={cn(
                      'relative inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-medium whitespace-nowrap transition-colors',
                      isActive
                        ? 'border-primary text-foreground'
                        : 'text-muted-foreground hover:text-foreground border-transparent'
                    )}
                  >
                    <span
                      className={cn(
                        'inline-flex size-4 items-center justify-center rounded-full font-mono text-[10px] font-semibold',
                        stepBadgeClass
                      )}
                    >
                      {idx + 1}
                    </span>
                    <Icon className='size-3.5 shrink-0' />
                    <span>{tab.label}</span>
                    {tab.badge && (
                      <span className='bg-muted text-muted-foreground py-0.2 rounded-full px-1.5 font-mono text-[10px]'>
                        {tab.badge}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          </ScrollArea>
        </SheetHeader>

        <Form {...form}>
          <form
            key={activeTab}
            id='subscription-form'
            onSubmit={form.handleSubmit(onSubmit, onInvalid)}
            className={sideDrawerFormClassName('gap-0')}
          >
            {/* ================= TAB 1: BASIC & PRICING ================= */}
            {activeTab === 'basic' && (
              <div className='space-y-5'>
                {/* Basic Info Card */}
                <div className='bg-card space-y-4 rounded-xl border p-4'>
                  <div className='flex items-center gap-2'>
                    <IconBadge tone='info' size='xs'>
                      <Settings2 />
                    </IconBadge>
                    <h3 className='text-sm font-semibold'>{t('Basic Info')}</h3>
                  </div>

                  <div className='grid grid-cols-1 gap-3.5 sm:grid-cols-2'>
                    <FormField
                      control={form.control}
                      name='title'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('Plan Title')}</FormLabel>
                          <FormControl>
                            <Input
                              {...field}
                              placeholder={t('e.g. Pro Plan')}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name='subtitle'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>
                            {t('Plan Subtitle')}{' '}
                            <span className='text-muted-foreground font-normal'>
                              ({t('Optional')})
                            </span>
                          </FormLabel>
                          <FormControl>
                            <Input
                              {...field}
                              placeholder={t('e.g. Ideal for daily coding')}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>

                  <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                    <FormField
                      control={form.control}
                      name='enabled'
                      render={({ field }) => (
                        <FormItem className='bg-muted/25 flex flex-row items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5'>
                          <div className='space-y-0.5'>
                            <FormLabel className='!mt-0 text-xs font-medium'>
                              {t('Enabled Status')}
                            </FormLabel>
                            <FormDescription className='text-[11px]'>
                              {t('Visible to users on the subscription store')}
                            </FormDescription>
                          </div>
                          <FormControl>
                            <Switch
                              checked={field.value}
                              onCheckedChange={field.onChange}
                            />
                          </FormControl>
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name='allow_balance_pay'
                      render={({ field }) => (
                        <FormItem className='bg-muted/25 flex flex-row items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5'>
                          <div className='space-y-0.5'>
                            <FormLabel className='!mt-0 text-xs font-medium'>
                              {t('Allow balance redemption')}
                            </FormLabel>
                            <FormDescription className='text-[11px]'>
                              {t('Let users buy this plan with wallet balance')}
                            </FormDescription>
                          </div>
                          <FormControl>
                            <Switch
                              checked={field.value}
                              onCheckedChange={field.onChange}
                            />
                          </FormControl>
                        </FormItem>
                      )}
                    />
                  </div>
                </div>

                {/* Billing Durations & Pricing Card */}
                <div className='bg-card space-y-3.5 rounded-xl border p-4'>
                  <div className='flex flex-wrap items-center justify-between gap-2'>
                    <div className='flex items-center gap-2'>
                      <IconBadge tone='chart-4' size='xs'>
                        <CalendarClock />
                      </IconBadge>
                      <h3 className='text-sm font-semibold'>
                        {t('Billing Durations & Pricing')}
                      </h3>
                      <FieldHelpTooltip>
                        {t(
                          'Configure one-time purchase durations under this plan (e.g. Monthly, Quarterly, Yearly).'
                        )}
                      </FieldHelpTooltip>
                    </div>
                    <div className='flex items-center gap-1.5'>
                      <Button
                        type='button'
                        variant='secondary'
                        size='sm'
                        className='h-7 text-xs'
                        onClick={applyBillingPresetMultiCycle}
                      >
                        {t('Monthly / Quarterly / Yearly')}
                      </Button>
                      <Button
                        type='button'
                        variant='outline'
                        size='sm'
                        className='h-7 text-xs'
                        onClick={() =>
                          billingOptionsField.append({
                            key: `opt_${Date.now().toString(36)}`,
                            label: '',
                            price_amount: 0,
                            duration_unit: 'month',
                            duration_value: 1,
                            custom_seconds: 0,
                            stripe_price_id: '',
                            discount_badge: '',
                            enabled: true,
                            sort_order: billingOptionsField.fields.length,
                          })
                        }
                      >
                        <Plus className='mr-1 h-3.5 w-3.5' />
                        {t('Add Cycle')}
                      </Button>
                    </div>
                  </div>

                  <div className='space-y-2.5'>
                    {billingOptionsField.fields.map((item, idx) => {
                      const opt = billingOptions[idx]
                      const durUnit = opt?.duration_unit ?? 'month'
                      const previewName = opt
                        ? formatBillingOptionLabel(opt, t)
                        : t('Option #{{index}}', { index: idx + 1 })
                      const previewDuration = opt
                        ? formatDurationParts(
                            opt.duration_unit,
                            opt.duration_value,
                            opt.custom_seconds,
                            t
                          )
                        : ''

                      return (
                        <div
                          key={item.id}
                          className={cn(
                            'bg-muted/25 space-y-2.5 rounded-lg border p-3 transition-opacity',
                            opt?.enabled === false && 'opacity-65'
                          )}
                        >
                          <div className='flex items-center justify-between gap-2'>
                            <div className='flex min-w-0 items-center gap-2 text-xs'>
                              <span className='bg-background text-foreground rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium'>
                                #{idx + 1}
                              </span>
                              <span className='truncate font-semibold'>
                                {previewName}
                              </span>
                              <span className='font-mono font-semibold text-emerald-600 dark:text-emerald-400'>
                                {formatSubscriptionPrice(
                                  opt?.price_amount ?? 0,
                                  'USD'
                                )}
                              </span>
                              <span className='text-muted-foreground hidden sm:inline'>
                                / {previewDuration}
                              </span>
                            </div>

                            <div className='flex items-center gap-2'>
                              <FormField
                                control={form.control}
                                name={`billing_options.${idx}.enabled`}
                                render={({ field }) => (
                                  <div className='flex items-center gap-1.5 text-xs'>
                                    <span className='text-muted-foreground'>
                                      {t('Enable')}
                                    </span>
                                    <Switch
                                      checked={field.value}
                                      onCheckedChange={field.onChange}
                                    />
                                  </div>
                                )}
                              />
                              {billingOptionsField.fields.length > 1 && (
                                <Button
                                  type='button'
                                  variant='ghost'
                                  size='icon-sm'
                                  className='text-destructive hover:text-destructive h-7 w-7'
                                  onClick={() =>
                                    billingOptionsField.remove(idx)
                                  }
                                  aria-label={t('Delete')}
                                >
                                  <Trash2 className='h-3.5 w-3.5' />
                                </Button>
                              )}
                            </div>
                          </div>

                          <div className='grid grid-cols-2 gap-2.5 sm:grid-cols-4'>
                            <FormField
                              control={form.control}
                              name={`billing_options.${idx}.label`}
                              render={({ field }) => (
                                <FormItem>
                                  <FormLabel className='text-xs'>
                                    {t('Label')}
                                  </FormLabel>
                                  <FormControl>
                                    <Input
                                      {...field}
                                      className='h-8 text-xs'
                                      placeholder={t('e.g. Monthly')}
                                    />
                                  </FormControl>
                                </FormItem>
                              )}
                            />

                            <FormField
                              control={form.control}
                              name={`billing_options.${idx}.price_amount`}
                              render={({ field }) => (
                                <FormItem>
                                  <FormLabel className='text-xs'>
                                    {t('Price (USD)')}
                                  </FormLabel>
                                  <FormControl>
                                    <Input
                                      {...field}
                                      type='number'
                                      step='0.01'
                                      min={0}
                                      className='h-8 font-mono text-xs'
                                      onChange={(e) =>
                                        field.onChange(
                                          Number.parseFloat(e.target.value) || 0
                                        )
                                      }
                                    />
                                  </FormControl>
                                  <FormMessage />
                                </FormItem>
                              )}
                            />

                            {durUnit === 'custom' ? (
                              <FormField
                                control={form.control}
                                name={`billing_options.${idx}.custom_seconds`}
                                render={({ field }) => (
                                  <FormItem>
                                    <FormLabel className='text-xs'>
                                      {t('Custom Seconds')}
                                    </FormLabel>
                                    <FormControl>
                                      <Input
                                        {...field}
                                        type='number'
                                        min={1}
                                        className='h-8 font-mono text-xs'
                                        onChange={(e) =>
                                          field.onChange(
                                            Number.parseInt(
                                              e.target.value,
                                              10
                                            ) || 0
                                          )
                                        }
                                      />
                                    </FormControl>
                                  </FormItem>
                                )}
                              />
                            ) : (
                              <FormField
                                control={form.control}
                                name={`billing_options.${idx}.duration_value`}
                                render={({ field }) => (
                                  <FormItem>
                                    <FormLabel className='text-xs'>
                                      {t('Duration Value')}
                                    </FormLabel>
                                    <FormControl>
                                      <Input
                                        {...field}
                                        type='number'
                                        min={1}
                                        className='h-8 font-mono text-xs'
                                        onChange={(e) =>
                                          field.onChange(
                                            Number.parseInt(
                                              e.target.value,
                                              10
                                            ) || 1
                                          )
                                        }
                                      />
                                    </FormControl>
                                  </FormItem>
                                )}
                              />
                            )}

                            <FormField
                              control={form.control}
                              name={`billing_options.${idx}.duration_unit`}
                              render={({ field }) => (
                                <FormItem>
                                  <FormLabel className='text-xs'>
                                    {t('Duration Unit')}
                                  </FormLabel>
                                  <Select
                                    items={durationUnitOpts}
                                    value={field.value}
                                    onValueChange={(v) =>
                                      v && field.onChange(v)
                                    }
                                  >
                                    <FormControl>
                                      <SelectTrigger className='h-8 text-xs'>
                                        <SelectValue />
                                      </SelectTrigger>
                                    </FormControl>
                                    <SelectContent alignItemWithTrigger={false}>
                                      <SelectGroup>
                                        {durationUnitOpts.map((o) => (
                                          <SelectItem
                                            key={o.value}
                                            value={o.value}
                                          >
                                            {o.label}
                                          </SelectItem>
                                        ))}
                                      </SelectGroup>
                                    </SelectContent>
                                  </Select>
                                </FormItem>
                              )}
                            />
                          </div>

                          <div className='grid grid-cols-1 gap-2.5 sm:grid-cols-2'>
                            <FormField
                              control={form.control}
                              name={`billing_options.${idx}.discount_badge`}
                              render={({ field }) => (
                                <FormItem>
                                  <FormLabel className='text-muted-foreground text-[11px]'>
                                    {t('Discount Tag')} ({t('Optional')})
                                  </FormLabel>
                                  <FormControl>
                                    <Input
                                      {...field}
                                      className='h-8 text-xs'
                                      placeholder={t('e.g. Save 20%')}
                                    />
                                  </FormControl>
                                </FormItem>
                              )}
                            />
                            <FormField
                              control={form.control}
                              name={`billing_options.${idx}.stripe_price_id`}
                              render={({ field }) => (
                                <FormItem>
                                  <FormLabel className='text-muted-foreground text-[11px]'>
                                    Stripe Price ID ({t('Optional')})
                                  </FormLabel>
                                  <FormControl>
                                    <Input
                                      {...field}
                                      className='h-8 font-mono text-xs'
                                      placeholder='price_...'
                                    />
                                  </FormControl>
                                  <FormDescription>
                                    {t(
                                      'Stripe requires creating a product price on Stripe Dashboard and entering the Price ID'
                                    )}
                                  </FormDescription>
                                </FormItem>
                              )}
                            />
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* ================= TAB 2: QUOTA & WINDOWS ================= */}
            {activeTab === 'quota' && (
              <div className='space-y-5'>
                {/* Billing Mode visual selector */}
                <div className='bg-card space-y-3 rounded-xl border p-4'>
                  <div className='flex flex-wrap items-center justify-between gap-2'>
                    <div className='flex items-center gap-2'>
                      <IconBadge tone='success' size='xs'>
                        <Coins />
                      </IconBadge>
                      <h3 className='text-sm font-semibold'>
                        {t('Billing Mode')}
                      </h3>
                      <FieldHelpTooltip>
                        {unitLocked
                          ? t(
                              'Create a new plan to change the billing mode after issuance.'
                            )
                          : t(
                              'Choose how usage is measured and deducted from this plan.'
                            )}
                      </FieldHelpTooltip>
                    </div>
                  </div>

                  <div className='grid grid-cols-1 gap-2.5 sm:grid-cols-3'>
                    {unitCards.map((choice) => (
                      <PlanChoice
                        key={choice.value}
                        label={choice.label}
                        description={choice.description}
                        icon={choice.icon}
                        selected={unit === choice.value}
                        disabled={unitLocked}
                        onSelect={() => switchUnit(choice.value)}
                      />
                    ))}
                  </div>
                </div>

                {/* Quota Windows Builder */}
                <div className='bg-card space-y-3.5 rounded-xl border p-4'>
                  <div className='flex flex-wrap items-center justify-between gap-2'>
                    <div className='flex items-center gap-2'>
                      <IconBadge tone='info' size='xs'>
                        <RefreshCw />
                      </IconBadge>
                      <h3 className='text-sm font-semibold'>
                        {t('Quota Windows')}
                      </h3>
                      <FieldHelpTooltip>
                        {unit === 'quota'
                          ? t(
                              'All windows apply simultaneously (strictest wins). Empty means unlimited quota. When a window hits 0, remaining cost automatically falls back to wallet balance.'
                            )
                          : t(
                              'All limits apply together. After plans run out, the wallet covers any remainder.'
                            )}
                      </FieldHelpTooltip>
                    </div>
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      className='h-7 shrink-0 text-xs'
                      onClick={() =>
                        quotaWindowsField.append({
                          key: `win_${Date.now().toString(36)}`,
                          label: '',
                          mode: 'rolling_on_use',
                          period: 'hour',
                          period_value: 5,
                          duration_seconds: 5 * 3600,
                          limit: windowDefaults[2],
                          request_limit: 0,
                        })
                      }
                    >
                      <Plus className='mr-1 h-3.5 w-3.5' />
                      {t('Add Window')}
                    </Button>
                  </div>

                  {/* Quick presets */}
                  <div className='bg-muted/30 flex flex-wrap items-center gap-1.5 rounded-lg px-3 py-2'>
                    <span className='text-muted-foreground mr-1 text-xs font-medium'>
                      {t('Quick presets')}:
                    </span>
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      className='bg-background h-6 px-2.5 text-xs'
                      onClick={applyWindowPresetOfficialDual}
                    >
                      {t('5h + Weekly (Official Style)')}
                    </Button>
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      className='bg-background h-6 px-2.5 text-xs'
                      onClick={applyWindowPresetDaily}
                    >
                      {t('Daily Refresh')}
                    </Button>
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      className='bg-background h-6 px-2.5 text-xs'
                      onClick={applyWindowPresetLifetime}
                    >
                      {t('Fixed Total')}
                    </Button>
                    {unit === 'quota' && (
                      <Button
                        type='button'
                        variant='ghost'
                        size='sm'
                        className='h-6 px-2 text-xs'
                        onClick={() => quotaWindowsField.replace([])}
                      >
                        {t('Unlimited')}
                      </Button>
                    )}
                  </div>

                  {quotaWindowsField.fields.length === 0 ? (
                    <div className='text-muted-foreground rounded-lg border border-dashed py-6 text-center text-xs'>
                      {t('No quota windows configured (Unlimited quota)')}
                    </div>
                  ) : (
                    <div className='space-y-3'>
                      {quotaWindowsField.fields.map((item, idx) => {
                        const win = quotaWindows[idx]
                        const winMode = win?.mode ?? 'rolling_on_use'
                        const period = win?.period ?? 'hour'
                        const filteredPeriodOpts =
                          winMode === 'calendar'
                            ? windowPeriodOpts.filter((p) =>
                                ['day', 'week', 'month'].includes(p.value)
                              )
                            : windowPeriodOpts.filter(
                                (p) => p.value !== 'lifetime'
                              )

                        const ruleTitle = win
                          ? formatWindowTitle(win, t)
                          : t('Window #{{index}}', { index: idx + 1 })
                        const ruleLimitText = formatFormWindowAllowance(
                          Number(win?.limit || 0)
                        )
                        const modeLabel =
                          windowModeOpts.find((o) => o.value === winMode)
                            ?.label || ''

                        return (
                          <div
                            key={item.id}
                            className='bg-muted/25 space-y-3 rounded-lg border p-3'
                          >
                            {/* Natural-language preview bar */}
                            <div className='flex items-center justify-between gap-2'>
                              <div className='flex min-w-0 flex-wrap items-center gap-1.5 text-xs'>
                                <span className='bg-background rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium'>
                                  #{idx + 1}
                                </span>
                                <span className='font-semibold'>
                                  {ruleTitle}
                                </span>
                                <span className='text-primary font-mono font-semibold'>
                                  {ruleLimitText}
                                </span>
                                {unit !== 'requests' &&
                                  Number(win?.request_limit || 0) > 0 && (
                                    <span className='text-muted-foreground font-mono'>
                                      · {win.request_limit} {t('reqs')}
                                    </span>
                                  )}
                                <span className='text-muted-foreground hidden text-[11px] sm:inline'>
                                  ({modeLabel})
                                </span>
                              </div>

                              <Button
                                type='button'
                                variant='ghost'
                                size='icon-sm'
                                className='text-destructive hover:text-destructive h-7 w-7 shrink-0'
                                disabled={
                                  unit !== 'quota' &&
                                  quotaWindowsField.fields.length === 1
                                }
                                onClick={() => quotaWindowsField.remove(idx)}
                                aria-label={t('Delete')}
                              >
                                <Trash2 className='h-3.5 w-3.5' />
                              </Button>
                            </div>

                            <div className='grid grid-cols-1 gap-2.5 sm:grid-cols-2'>
                              <FormField
                                control={form.control}
                                name={`quota_windows.${idx}.mode`}
                                render={({ field }) => (
                                  <FormItem>
                                    <FormLabel className='text-xs'>
                                      {t('Timing Mode')}
                                    </FormLabel>
                                    <Select
                                      items={windowModeOpts}
                                      value={field.value}
                                      onValueChange={(v) => {
                                        if (!v) return
                                        field.onChange(v)
                                        if (v === 'lifetime') {
                                          form.setValue(
                                            `quota_windows.${idx}.period`,
                                            'lifetime'
                                          )
                                        } else if (v === 'calendar') {
                                          const curP = form.getValues(
                                            `quota_windows.${idx}.period`
                                          )
                                          if (
                                            !['day', 'week', 'month'].includes(
                                              curP
                                            )
                                          ) {
                                            form.setValue(
                                              `quota_windows.${idx}.period`,
                                              'day'
                                            )
                                          }
                                        } else {
                                          const curP = form.getValues(
                                            `quota_windows.${idx}.period`
                                          )
                                          if (curP === 'lifetime') {
                                            form.setValue(
                                              `quota_windows.${idx}.period`,
                                              'hour'
                                            )
                                            form.setValue(
                                              `quota_windows.${idx}.period_value`,
                                              5
                                            )
                                          }
                                        }
                                      }}
                                    >
                                      <FormControl>
                                        <SelectTrigger className='h-8 text-xs'>
                                          <SelectValue />
                                        </SelectTrigger>
                                      </FormControl>
                                      <SelectContent
                                        alignItemWithTrigger={false}
                                      >
                                        <SelectGroup>
                                          {windowModeOpts.map((o) => (
                                            <SelectItem
                                              key={o.value}
                                              value={o.value}
                                            >
                                              {o.label}
                                            </SelectItem>
                                          ))}
                                        </SelectGroup>
                                      </SelectContent>
                                    </Select>
                                  </FormItem>
                                )}
                              />

                              <FormField
                                control={form.control}
                                name={`quota_windows.${idx}.label`}
                                render={({ field }) => (
                                  <FormItem>
                                    <FormLabel className='text-xs'>
                                      {t('Window Name')} ({t('Optional')})
                                    </FormLabel>
                                    <FormControl>
                                      <Input
                                        {...field}
                                        className='h-8 text-xs'
                                        placeholder={t('e.g. 5-Hour Limit')}
                                      />
                                    </FormControl>
                                  </FormItem>
                                )}
                              />
                            </div>

                            <div className='grid grid-cols-2 gap-2.5 sm:grid-cols-4'>
                              {winMode !== 'lifetime' && (
                                <FormField
                                  control={form.control}
                                  name={`quota_windows.${idx}.period`}
                                  render={({ field }) => (
                                    <FormItem>
                                      <FormLabel className='text-xs'>
                                        {t('Window Unit')}
                                      </FormLabel>
                                      <Select
                                        items={filteredPeriodOpts}
                                        value={field.value}
                                        onValueChange={(v) =>
                                          v && field.onChange(v)
                                        }
                                      >
                                        <FormControl>
                                          <SelectTrigger className='h-8 text-xs'>
                                            <SelectValue />
                                          </SelectTrigger>
                                        </FormControl>
                                        <SelectContent
                                          alignItemWithTrigger={false}
                                        >
                                          <SelectGroup>
                                            {filteredPeriodOpts.map((o) => (
                                              <SelectItem
                                                key={o.value}
                                                value={o.value}
                                              >
                                                {o.label}
                                              </SelectItem>
                                            ))}
                                          </SelectGroup>
                                        </SelectContent>
                                      </Select>
                                    </FormItem>
                                  )}
                                />
                              )}

                              {winMode !== 'lifetime' &&
                                winMode !== 'calendar' &&
                                period !== 'custom' && (
                                  <FormField
                                    control={form.control}
                                    name={`quota_windows.${idx}.period_value`}
                                    render={({ field }) => (
                                      <FormItem>
                                        <FormLabel className='text-xs'>
                                          {t('Window Length')}
                                        </FormLabel>
                                        <FormControl>
                                          <Input
                                            {...field}
                                            type='number'
                                            min={1}
                                            className='h-8 font-mono text-xs'
                                            onChange={(e) =>
                                              field.onChange(
                                                Number.parseInt(
                                                  e.target.value,
                                                  10
                                                ) || 1
                                              )
                                            }
                                          />
                                        </FormControl>
                                      </FormItem>
                                    )}
                                  />
                                )}

                              {winMode !== 'lifetime' &&
                                period === 'custom' && (
                                  <FormField
                                    control={form.control}
                                    name={`quota_windows.${idx}.duration_seconds`}
                                    render={({ field }) => (
                                      <FormItem>
                                        <FormLabel className='text-xs'>
                                          {t('Custom Seconds')}
                                        </FormLabel>
                                        <FormControl>
                                          <Input
                                            {...field}
                                            type='number'
                                            min={60}
                                            className='h-8 font-mono text-xs'
                                            onChange={(e) =>
                                              field.onChange(
                                                Number.parseInt(
                                                  e.target.value,
                                                  10
                                                ) || 0
                                              )
                                            }
                                          />
                                        </FormControl>
                                      </FormItem>
                                    )}
                                  />
                                )}

                              <FormField
                                control={form.control}
                                name={`quota_windows.${idx}.limit`}
                                render={({ field }) => (
                                  <FormItem
                                    className={cn(
                                      winMode === 'lifetime' &&
                                        unit === 'requests' &&
                                        'col-span-2'
                                    )}
                                  >
                                    <FormLabel className='text-xs'>
                                      {limitLabels[unit]}
                                    </FormLabel>
                                    <FormControl>
                                      <Input
                                        {...field}
                                        type='number'
                                        min={unit === 'quota' ? 0 : 1}
                                        step={
                                          unit !== 'quota' || tokensOnly
                                            ? 1
                                            : 0.01
                                        }
                                        className='h-8 font-mono text-xs'
                                        onChange={(e) =>
                                          field.onChange(
                                            Number.parseFloat(e.target.value) ||
                                              0
                                          )
                                        }
                                      />
                                    </FormControl>
                                    <FormMessage />
                                  </FormItem>
                                )}
                              />

                              {unit !== 'requests' && (
                                <FormField
                                  control={form.control}
                                  name={`quota_windows.${idx}.request_limit`}
                                  render={({ field }) => (
                                    <FormItem>
                                      <FormLabel className='text-xs'>
                                        {t('Max Requests')} ({t('Optional')})
                                      </FormLabel>
                                      <FormControl>
                                        <Input
                                          {...field}
                                          type='number'
                                          min={0}
                                          className='h-8 font-mono text-xs'
                                          placeholder='0'
                                          onChange={(e) =>
                                            field.onChange(
                                              Number.parseInt(
                                                e.target.value,
                                                10
                                              ) || 0
                                            )
                                          }
                                        />
                                      </FormControl>
                                    </FormItem>
                                  )}
                                />
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ================= TAB 3: APPLICABLE SCOPE ================= */}
            {activeTab === 'scope' && (
              <div className='space-y-5'>
                {/* Groups Card */}
                <div className='bg-card space-y-3 rounded-xl border p-4'>
                  <div className='flex items-center justify-between gap-2'>
                    <div className='flex items-center gap-2'>
                      <IconBadge tone='warning' size='xs'>
                        <Layers />
                      </IconBadge>
                      <h3 className='text-sm font-semibold'>
                        {t('Applicable Groups')}
                      </h3>
                      <FieldHelpTooltip>
                        {t(
                          'Only requests routed through the selected groups deduct from this plan. Leave empty to apply to all groups. Requests outside selected groups are billed from wallet balance.'
                        )}
                      </FieldHelpTooltip>
                    </div>
                    {allowedGroups.length > 0 && (
                      <Button
                        type='button'
                        variant='ghost'
                        size='sm'
                        className='h-7 shrink-0 px-2 text-xs'
                        onClick={() => form.setValue('allowed_groups', [])}
                      >
                        {t('Clear')}
                      </Button>
                    )}
                  </div>

                  <div className='bg-muted/20 flex flex-wrap gap-1.5 rounded-lg border p-3'>
                    {routingGroupOptions.length === 0 ? (
                      <span className='text-muted-foreground text-xs'>
                        {t('No groups available')}
                      </span>
                    ) : (
                      routingGroupOptions.map((g) => {
                        const selected = allowedGroups.includes(g)
                        return (
                          <button
                            key={g}
                            type='button'
                            onClick={() => toggleAllowedGroup(g)}
                            className={cn(
                              'inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                              selected
                                ? 'border-primary bg-primary text-primary-foreground'
                                : 'border-border bg-background text-muted-foreground hover:bg-muted'
                            )}
                          >
                            {selected && <Check className='size-3' />}
                            {g}
                          </button>
                        )
                      })
                    )}
                  </div>

                  {allowedGroups.length > 0 && (
                    <FormField
                      control={form.control}
                      name='grant_group_access'
                      render={({ field }) => (
                        <FormItem className='bg-muted/25 flex flex-row items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5'>
                          <div className='space-y-0.5'>
                            <FormLabel className='!mt-0 text-xs font-medium'>
                              {t('Auto-grant access to selected groups')}
                            </FormLabel>
                            <FormDescription className='text-[11px]'>
                              {t(
                                'Subscribers can use these groups in API keys and Playground without changing their default group.'
                              )}
                            </FormDescription>
                          </div>
                          <FormControl>
                            <Switch
                              checked={field.value}
                              onCheckedChange={field.onChange}
                            />
                          </FormControl>
                        </FormItem>
                      )}
                    />
                  )}
                </div>

                {/* Model Types & Model Rules Card */}
                <div className='bg-card space-y-4 rounded-xl border p-4'>
                  <div className='flex items-center gap-2'>
                    <IconBadge tone='info' size='xs'>
                      <Filter />
                    </IconBadge>
                    <h3 className='text-sm font-semibold'>
                      {t('Model Restrictions')}
                    </h3>
                  </div>

                  <div className='space-y-2'>
                    <div className='flex items-center justify-between'>
                      <div className='flex items-center gap-1.5 text-xs font-medium'>
                        {t('Allowed Model Types')}
                        <FieldHelpTooltip>
                          {t(
                            'Leave empty to allow all types, or select specific types (e.g. LLM only to exclude video/image).'
                          )}
                        </FieldHelpTooltip>
                      </div>
                      {allowedModelTypes.length > 0 && (
                        <Button
                          type='button'
                          variant='ghost'
                          size='sm'
                          className='h-6 px-2 text-xs'
                          onClick={() =>
                            form.setValue('allowed_model_types', [])
                          }
                        >
                          {t('Clear')}
                        </Button>
                      )}
                    </div>
                    <div className='flex flex-wrap gap-1.5'>
                      {SUBSCRIPTION_MODEL_TYPES.map((mt) => {
                        const selected = allowedModelTypes.includes(mt.value)
                        return (
                          <button
                            key={mt.value}
                            type='button'
                            onClick={() => toggleModelType(mt.value)}
                            className={cn(
                              'inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                              selected
                                ? 'border-primary bg-primary text-primary-foreground'
                                : 'border-border bg-background text-muted-foreground hover:bg-muted'
                            )}
                          >
                            {selected && <Check className='size-3' />}
                            {t(mt.labelKey)}
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  {/* Segmented Model Scope Mode */}
                  <FormField
                    control={form.control}
                    name='model_scope_mode'
                    render={({ field }) => (
                      <FormItem className='space-y-2'>
                        <FormLabel className='text-xs'>
                          {t('Model Restriction Mode')}
                        </FormLabel>
                        <div className='bg-muted grid grid-cols-3 gap-1 rounded-lg p-1'>
                          {(
                            [
                              { value: 'all', label: t('All models') },
                              {
                                value: 'allowlist',
                                label: t('Only selected models'),
                              },
                              {
                                value: 'denylist',
                                label: t('Exclude selected models'),
                              },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.value}
                              type='button'
                              onClick={() => field.onChange(opt.value)}
                              className={cn(
                                'rounded-md px-2 py-1.5 text-xs font-medium transition-all',
                                field.value === opt.value
                                  ? 'bg-background text-foreground shadow-2xs'
                                  : 'text-muted-foreground hover:text-foreground'
                              )}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  {modelScopeMode !== 'all' && (
                    <div className='space-y-2.5'>
                      <FormLabel className='text-xs'>
                        {modelScopeMode === 'allowlist'
                          ? t('Allowed Models (supports * wildcards)')
                          : t('Excluded Models (supports * wildcards)')}
                      </FormLabel>
                      <div className='flex gap-2'>
                        <Input
                          value={modelInput}
                          onChange={(e) => setModelInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              addModelRule(modelInput)
                            }
                          }}
                          placeholder={t('e.g. gpt-5*, claude-sonnet-4-*')}
                          className='h-8 font-mono text-xs'
                        />
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          className='h-8 shrink-0 text-xs'
                          onClick={() => addModelRule(modelInput)}
                        >
                          <Plus className='mr-1 h-3.5 w-3.5' />
                          {t('Add')}
                        </Button>
                      </div>

                      {modelRules.length > 0 && (
                        <div className='bg-muted/20 flex flex-wrap gap-1.5 rounded-lg border p-2.5'>
                          {modelRules.map((rule) => (
                            <Badge
                              key={rule}
                              variant='secondary'
                              className='gap-1 pr-1 font-mono text-xs'
                            >
                              <span>{rule}</span>
                              <button
                                type='button'
                                onClick={() => removeModelRule(rule)}
                                className='hover:text-destructive rounded p-0.5'
                                aria-label={t('Remove')}
                              >
                                <X className='h-3 w-3' />
                              </button>
                            </Badge>
                          ))}
                        </div>
                      )}

                      {filteredModelSuggestions.length > 0 && (
                        <div className='space-y-1.5'>
                          <span className='text-muted-foreground text-[11px]'>
                            {t('Quick pick from enabled models')}:
                          </span>
                          <div className='flex max-h-28 flex-wrap gap-1 overflow-y-auto'>
                            {filteredModelSuggestions.map((m) => (
                              <button
                                key={m}
                                type='button'
                                onClick={() => addModelRule(m)}
                                className='bg-muted/60 hover:bg-muted rounded px-2 py-0.5 font-mono text-[11px] transition-colors'
                              >
                                + {m}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ================= TAB 4: PURCHASE & ADVANCED ================= */}
            {activeTab === 'advanced' && (
              <div className='space-y-5'>
                {/* Purchase Behavior & Caps */}
                <div className='bg-card space-y-4 rounded-xl border p-4'>
                  <div className='flex items-center gap-2'>
                    <IconBadge tone='info' size='xs'>
                      <SlidersHorizontal />
                    </IconBadge>
                    <h3 className='text-sm font-semibold'>
                      {t('Purchase Rules')}
                    </h3>
                  </div>

                  <FormField
                    control={form.control}
                    name='stack_mode'
                    render={({ field }) => (
                      <FormItem className='space-y-2'>
                        <FormLabel className='text-xs'>
                          {t('Repurchase Behavior')}
                        </FormLabel>
                        <div className='grid grid-cols-1 gap-2.5 sm:grid-cols-2'>
                          {(
                            [
                              {
                                value: 'extend',
                                label: t('Extend validity (queue)'),
                                desc: t(
                                  'New purchase queues after current plan ends'
                                ),
                              },
                              {
                                value: 'stack',
                                label: t('Stack concurrently'),
                                desc: t(
                                  'Multiple purchases run in parallel and combine quotas'
                                ),
                              },
                            ] as const
                          ).map((opt) => (
                            <PlanChoice
                              key={opt.value}
                              label={opt.label}
                              description={opt.desc}
                              selected={field.value === opt.value}
                              onSelect={() => field.onChange(opt.value)}
                            />
                          ))}
                        </div>
                      </FormItem>
                    )}
                  />

                  <div className='grid grid-cols-1 gap-3 sm:grid-cols-3'>
                    <FormField
                      control={form.control}
                      name='max_active_per_user'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className='text-xs'>
                            {t('Max Active Limit')}
                          </FormLabel>
                          <FormControl>
                            <Input
                              {...field}
                              type='number'
                              min={0}
                              className='h-8 font-mono text-xs'
                              onChange={(e) =>
                                field.onChange(
                                  Number.parseInt(e.target.value, 10) || 0
                                )
                              }
                            />
                          </FormControl>
                          <FormDescription className='text-[11px]'>
                            {t('0 means unlimited')}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name='max_purchase_per_user'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className='text-xs'>
                            {t('Lifetime Purchase Limit')}
                          </FormLabel>
                          <FormControl>
                            <Input
                              {...field}
                              type='number'
                              min={0}
                              className='h-8 font-mono text-xs'
                              onChange={(e) =>
                                field.onChange(
                                  Number.parseInt(e.target.value, 10) || 0
                                )
                              }
                            />
                          </FormControl>
                          <FormDescription className='text-[11px]'>
                            {t('0 means unlimited')}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name='sort_order'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className='text-xs'>
                            {t('Sort Order')}
                          </FormLabel>
                          <FormControl>
                            <Input
                              {...field}
                              type='number'
                              className='h-8 font-mono text-xs'
                              onChange={(e) =>
                                field.onChange(
                                  Number.parseInt(e.target.value, 10) || 0
                                )
                              }
                            />
                          </FormControl>
                          <FormDescription className='text-[11px]'>
                            {t(
                              'Higher priority displays first and deducts first'
                            )}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>
                </div>

                {/* Anti-abuse limits */}
                <div className='bg-card space-y-3.5 rounded-xl border p-4'>
                  <div className='flex items-center gap-2'>
                    <IconBadge tone='destructive' size='xs'>
                      <Gauge />
                    </IconBadge>
                    <h3 className='text-sm font-semibold'>
                      {t('Rate & Concurrency Limits')} ({t('Optional')})
                    </h3>
                  </div>

                  <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                    <FormField
                      control={form.control}
                      name='max_concurrency'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className='text-xs'>
                            {t('Max Concurrency')}
                          </FormLabel>
                          <FormControl>
                            <Input
                              {...field}
                              type='number'
                              min={0}
                              className='h-8 font-mono text-xs'
                              onChange={(e) =>
                                field.onChange(
                                  Number.parseInt(e.target.value, 10) || 0
                                )
                              }
                            />
                          </FormControl>
                          <FormDescription className='text-[11px]'>
                            {t(
                              'Max simultaneous requests per subscription (0 = unlimited)'
                            )}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name='rpm_limit'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className='text-xs'>
                            {t('RPM Limit')}
                          </FormLabel>
                          <FormControl>
                            <Input
                              {...field}
                              type='number'
                              min={0}
                              className='h-8 font-mono text-xs'
                              onChange={(e) =>
                                field.onChange(
                                  Number.parseInt(e.target.value, 10) || 0
                                )
                              }
                            />
                          </FormControl>
                          <FormDescription className='text-[11px]'>
                            {t('Max requests per minute (0 = unlimited)')}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>
                </div>

                {/* Legacy Default Group Override (Collapsible) */}
                <Collapsible
                  open={advancedGroupOpen}
                  onOpenChange={setAdvancedGroupOpen}
                >
                  <div className='bg-card rounded-xl border p-4'>
                    <CollapsibleTrigger className='flex w-full items-center justify-between text-left text-sm font-semibold'>
                      <span className='flex items-center gap-2'>
                        <IconBadge tone='neutral' size='xs'>
                          <Shield />
                        </IconBadge>
                        {t('Advanced: User Default Group Override')}
                      </span>
                      <ChevronDown
                        className={cn(
                          'text-muted-foreground h-4 w-4 transition-transform',
                          advancedGroupOpen && 'rotate-180'
                        )}
                      />
                    </CollapsibleTrigger>
                    <CollapsibleContent className='pt-3.5'>
                      <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                        <FormField
                          control={form.control}
                          name='upgrade_group'
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel className='text-xs'>
                                {t('Upgrade Group')}
                              </FormLabel>
                              <Select
                                items={[
                                  {
                                    value: '__none__',
                                    label: t('No Upgrade'),
                                  },
                                  ...userGroupOptions.map((g) => ({
                                    value: g,
                                    label: g,
                                  })),
                                ]}
                                onValueChange={(v) =>
                                  field.onChange(v === '__none__' ? '' : v)
                                }
                                value={field.value || ''}
                              >
                                <FormControl>
                                  <SelectTrigger className='h-8 text-xs'>
                                    <SelectValue
                                      placeholder={t('No Upgrade')}
                                    />
                                  </SelectTrigger>
                                </FormControl>
                                <SelectContent alignItemWithTrigger={false}>
                                  <SelectGroup>
                                    <SelectItem value='__none__'>
                                      {t('No Upgrade')}
                                    </SelectItem>
                                    {userGroupOptions.map((g) => (
                                      <SelectItem key={g} value={g}>
                                        {g}
                                      </SelectItem>
                                    ))}
                                  </SelectGroup>
                                </SelectContent>
                              </Select>
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        <FormField
                          control={form.control}
                          name='downgrade_group'
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel className='text-xs'>
                                {t('Downgrade Group')}
                              </FormLabel>
                              <Select
                                items={[
                                  {
                                    value: '__none__',
                                    label: t('Downgrade to pre-purchase group'),
                                  },
                                  ...userGroupOptions.map((g) => ({
                                    value: g,
                                    label: g,
                                  })),
                                ]}
                                onValueChange={(v) =>
                                  field.onChange(v === '__none__' ? '' : v)
                                }
                                value={field.value || ''}
                              >
                                <FormControl>
                                  <SelectTrigger className='h-8 text-xs'>
                                    <SelectValue
                                      placeholder={t(
                                        'Downgrade to pre-purchase group'
                                      )}
                                    />
                                  </SelectTrigger>
                                </FormControl>
                                <SelectContent alignItemWithTrigger={false}>
                                  <SelectGroup>
                                    <SelectItem value='__none__'>
                                      {t('Downgrade to pre-purchase group')}
                                    </SelectItem>
                                    {userGroupOptions.map((g) => (
                                      <SelectItem key={g} value={g}>
                                        {g}
                                      </SelectItem>
                                    ))}
                                  </SelectGroup>
                                </SelectContent>
                              </Select>
                              <FormDescription className='text-[11px]'>
                                {t(
                                  'Downgrade to this group after the subscription expires'
                                )}
                              </FormDescription>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </div>
                    </CollapsibleContent>
                  </div>
                </Collapsible>
              </div>
            )}
          </form>
        </Form>

        <SheetFooter
          className={sideDrawerFooterClassName(
            'sm:flex sm:items-center sm:justify-between'
          )}
        >
          <div className='hidden items-center gap-1.5 sm:flex'>
            <Button
              type='button'
              variant='ghost'
              size='sm'
              disabled={currentTabIndex <= 0}
              onClick={() =>
                setActiveTab(TAB_ORDER[Math.max(0, currentTabIndex - 1)])
              }
            >
              {t('Previous')}
            </Button>
            <Button
              type='button'
              variant='ghost'
              size='sm'
              disabled={currentTabIndex >= TAB_ORDER.length - 1}
              onClick={() =>
                setActiveTab(
                  TAB_ORDER[Math.min(TAB_ORDER.length - 1, currentTabIndex + 1)]
                )
              }
            >
              {t('Next')}
            </Button>
          </div>
          <div className='col-span-2 grid grid-cols-2 gap-2 sm:flex sm:items-center'>
            <SheetClose render={<Button variant='outline' />}>
              {t('Close')}
            </SheetClose>
            <Button
              form='subscription-form'
              type='submit'
              disabled={isSubmitting}
            >
              {isSubmitting ? t('Saving...') : t('Save changes')}
            </Button>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
