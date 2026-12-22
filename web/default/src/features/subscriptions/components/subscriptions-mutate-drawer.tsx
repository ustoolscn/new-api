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
  ChevronDown,
  Filter,
  Gauge,
  Plus,
  RefreshCw,
  Settings2,
  Shield,
  Trash2,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useFieldArray, useForm, type Resolver } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  SideDrawerSection,
  sideDrawerContentClassName,
  sideDrawerFooterClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
  sideDrawerSwitchItemClassName,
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
  getModelScopeModeOptions,
  getStackModeOptions,
  getWindowModeOptions,
  getWindowPeriodOptions,
  SUBSCRIPTION_MODEL_TYPES,
} from '../constants'
import {
  fixedAllowance,
  formValuesToPlanPayload,
  getPlanFormSchema,
  PLAN_FORM_DEFAULTS,
  planToFormValues,
  type PlanFormValues,
} from '../lib'
import type { PlanRecord, SubscriptionBillingUnit } from '../types'
import { useSubscriptions } from './subscriptions-provider'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  currentRow?: PlanRecord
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
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [userGroupOptions, setUserGroupOptions] = useState<string[]>([])
  const [routingGroupOptions, setRoutingGroupOptions] = useState<string[]>([])
  const [availableModels, setAvailableModels] = useState<string[]>([])
  const [modelInput, setModelInput] = useState('')
  const [advancedOpen, setAdvancedOpen] = useState(false)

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
      if (currentRow?.plan) {
        const vals = planToFormValues(currentRow.plan)
        form.reset(vals)
        setAdvancedOpen(!!(vals.upgrade_group || vals.downgrade_group))
      } else {
        form.reset(PLAN_FORM_DEFAULTS)
        setAdvancedOpen(false)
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
  const unitLocked = Boolean(
    currentRow?.stats?.total_orders ||
    currentRow?.stats?.active_count ||
    currentRow?.stats?.scheduled_count
  )
  const unitLabels = {
    quota: t('By amount'),
    tokens: t('By tokens'),
    requests: t('Per Request'),
  }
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

  const allowedGroups = form.watch('allowed_groups') || []
  const modelScopeMode = form.watch('model_scope_mode') || 'all'
  const modelRules = form.watch('model_rules')
  const allowedModelTypes = form.watch('allowed_model_types') || []

  const filteredModelSuggestions = useMemo(() => {
    const q = modelInput.trim().toLowerCase()
    const selected = new Set(modelRules.map((m) => m.toLowerCase()))
    return availableModels
      .filter((m) => !selected.has(m.toLowerCase()))
      .filter((m) => (!q ? true : m.toLowerCase().includes(q)))
      .slice(0, 12)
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

  const durationUnitOpts = getDurationUnitOptions(t)
  const windowModeOpts = getWindowModeOptions(t)
  const windowPeriodOpts = getWindowPeriodOptions(t)
  const modelScopeOpts = getModelScopeModeOptions(t)
  const stackModeOpts = getStackModeOptions(t)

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
      <SheetContent className={sideDrawerContentClassName('sm:max-w-[700px]')}>
        <SheetHeader className={sideDrawerHeaderClassName()}>
          <SheetTitle>
            {isEdit ? t('Update plan info') : t('Create new subscription plan')}
          </SheetTitle>
          <SheetDescription>
            {isEdit
              ? t('Modify existing subscription plan configuration')
              : t(
                  'Configure billing durations, multi-window quota limits, and group/model scope'
                )}
          </SheetDescription>
        </SheetHeader>
        <Form {...form}>
          <form
            id='subscription-form'
            onSubmit={form.handleSubmit(onSubmit)}
            className={sideDrawerFormClassName()}
          >
            {/* 1. Basic Info */}
            <SideDrawerSection>
              <h3 className='flex items-center gap-2 text-sm font-medium'>
                <IconBadge tone='info' size='xs'>
                  <Settings2 />
                </IconBadge>
                {t('Basic Info')}
              </h3>

              <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                <FormField
                  control={form.control}
                  name='title'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Plan Title')}</FormLabel>
                      <FormControl>
                        <Input {...field} placeholder={t('e.g. Pro Plan')} />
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
                      <FormLabel>{t('Plan Subtitle')}</FormLabel>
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

              <div className='grid grid-cols-1 gap-3 sm:grid-cols-3'>
                <FormField
                  control={form.control}
                  name='stack_mode'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Repurchase Behavior')}</FormLabel>
                      <Select
                        items={stackModeOpts}
                        value={field.value}
                        onValueChange={(v) => v && field.onChange(v)}
                      >
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent alignItemWithTrigger={false}>
                          <SelectGroup>
                            {stackModeOpts.map((o) => (
                              <SelectItem key={o.value} value={o.value}>
                                {o.label}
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
                  name='max_active_per_user'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Max Active Limit')}</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          type='number'
                          min={0}
                          onChange={(e) =>
                            field.onChange(
                              Number.parseInt(e.target.value, 10) || 0
                            )
                          }
                        />
                      </FormControl>
                      <FormDescription>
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
                      <FormLabel>{t('Lifetime Purchase Limit')}</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          type='number'
                          min={0}
                          onChange={(e) =>
                            field.onChange(
                              Number.parseInt(e.target.value, 10) || 0
                            )
                          }
                        />
                      </FormControl>
                      <FormDescription>
                        {t('0 means unlimited')}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                <FormField
                  control={form.control}
                  name='sort_order'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Sort Order')}</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          type='number'
                          onChange={(e) =>
                            field.onChange(
                              Number.parseInt(e.target.value, 10) || 0
                            )
                          }
                        />
                      </FormControl>
                      <FormDescription>
                        {t('Higher priority displays first and deducts first')}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <div className='flex flex-col justify-center gap-2 pt-1'>
                  <FormField
                    control={form.control}
                    name='enabled'
                    render={({ field }) => (
                      <FormItem className={sideDrawerSwitchItemClassName()}>
                        <FormLabel className='!mt-0'>
                          {t('Enabled Status')}
                        </FormLabel>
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
                      <FormItem className={sideDrawerSwitchItemClassName()}>
                        <FormLabel className='!mt-0'>
                          {t('Allow balance redemption')}
                        </FormLabel>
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
            </SideDrawerSection>

            {/* 2. Billing Durations & Pricing (SKUs) */}
            <SideDrawerSection>
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <h3 className='flex items-center gap-2 text-sm font-medium'>
                  <IconBadge tone='chart-4' size='xs'>
                    <CalendarClock />
                  </IconBadge>
                  {t('Billing Durations & Pricing')}
                </h3>
                <div className='flex items-center gap-1.5'>
                  <Button
                    type='button'
                    variant='outline'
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

              <p className='text-muted-foreground text-xs'>
                {t(
                  'Configure one-time purchase durations under this plan (e.g. Monthly, Quarterly, Yearly).'
                )}
              </p>

              <div className='space-y-2.5'>
                {billingOptionsField.fields.map((item, idx) => {
                  const unit = form.watch(
                    `billing_options.${idx}.duration_unit`
                  )
                  return (
                    <div
                      key={item.id}
                      className='bg-muted/30 space-y-2.5 rounded-lg border p-3'
                    >
                      <div className='flex items-center justify-between gap-2'>
                        <span className='text-muted-foreground text-xs font-medium'>
                          {t('Option #{{index}}', { index: idx + 1 })}
                        </span>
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
                              onClick={() => billingOptionsField.remove(idx)}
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
                                  className='h-8 text-xs'
                                  onChange={(e) =>
                                    field.onChange(
                                      Number.parseFloat(e.target.value) || 0
                                    )
                                  }
                                />
                              </FormControl>
                            </FormItem>
                          )}
                        />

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
                                onValueChange={(v) => v && field.onChange(v)}
                              >
                                <FormControl>
                                  <SelectTrigger className='h-8 text-xs'>
                                    <SelectValue />
                                  </SelectTrigger>
                                </FormControl>
                                <SelectContent alignItemWithTrigger={false}>
                                  <SelectGroup>
                                    {durationUnitOpts.map((o) => (
                                      <SelectItem key={o.value} value={o.value}>
                                        {o.label}
                                      </SelectItem>
                                    ))}
                                  </SelectGroup>
                                </SelectContent>
                              </Select>
                            </FormItem>
                          )}
                        />

                        {unit === 'custom' ? (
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
                                    className='h-8 text-xs'
                                    onChange={(e) =>
                                      field.onChange(
                                        Number.parseInt(e.target.value, 10) || 0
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
                                    className='h-8 text-xs'
                                    onChange={(e) =>
                                      field.onChange(
                                        Number.parseInt(e.target.value, 10) || 1
                                      )
                                    }
                                  />
                                </FormControl>
                              </FormItem>
                            )}
                          />
                        )}
                      </div>

                      <div className='grid grid-cols-1 gap-2.5 sm:grid-cols-2'>
                        <FormField
                          control={form.control}
                          name={`billing_options.${idx}.discount_badge`}
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel className='text-xs'>
                                {t('Discount Tag')}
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
                              <FormLabel className='text-xs'>
                                Stripe Price ID ({t('Optional')})
                              </FormLabel>
                              <FormControl>
                                <Input
                                  {...field}
                                  className='h-8 text-xs'
                                  placeholder='price_...'
                                />
                              </FormControl>
                            </FormItem>
                          )}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>
            </SideDrawerSection>

            {/* 3. Multi-Window Quota Rules */}
            <SideDrawerSection>
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <h3 className='flex items-center gap-2 text-sm font-medium'>
                  <IconBadge tone='success' size='xs'>
                    <RefreshCw />
                  </IconBadge>
                  {t('Quota Windows')}
                  <FieldHelpTooltip ariaLabel={t('Quota Windows')}>
                    {unit === 'quota'
                      ? t(
                          'All windows apply simultaneously (strictest wins). Empty means unlimited quota. When a window hits 0, remaining cost automatically falls back to wallet balance.'
                        )
                      : t(
                          'All limits apply together. After plans run out, the wallet covers any remainder.'
                        )}
                  </FieldHelpTooltip>
                </h3>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  className='h-7 text-xs'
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

              <fieldset className='space-y-2'>
                <legend className='flex items-center gap-1 text-sm font-medium'>
                  {t('Billing Mode')}
                  {unitLocked && (
                    <FieldHelpTooltip ariaLabel={t('Billing Mode')}>
                      {t(
                        'Create a new plan to change the billing mode after issuance.'
                      )}
                    </FieldHelpTooltip>
                  )}
                </legend>
                <div className='bg-muted grid grid-cols-3 gap-1 rounded-lg p-1'>
                  {(['quota', 'tokens', 'requests'] as const).map((choice) => (
                    <label
                      key={choice}
                      className={cn(
                        'relative flex min-h-8 items-center justify-center rounded-md px-1 text-center text-sm font-medium has-focus-visible:ring-2 has-focus-visible:ring-ring',
                        unit === choice
                          ? 'bg-background text-foreground shadow-sm'
                          : 'text-muted-foreground',
                        !unitLocked && 'cursor-pointer'
                      )}
                    >
                      <input
                        type='radio'
                        disabled={unitLocked}
                        name='billing_unit'
                        value={choice}
                        checked={unit === choice}
                        onChange={() => switchUnit(choice)}
                        className='sr-only'
                      />
                      {unitLabels[choice]}
                    </label>
                  ))}
                </div>
              </fieldset>

              <div className='flex flex-wrap items-center gap-1.5'>
                <span className='text-muted-foreground text-xs'>
                  {t('Quick presets')}:
                </span>
                <Button
                  type='button'
                  variant='secondary'
                  size='sm'
                  className='h-6 px-2 text-xs'
                  onClick={applyWindowPresetOfficialDual}
                >
                  {t('5h + Weekly (Official Style)')}
                </Button>
                <Button
                  type='button'
                  variant='secondary'
                  size='sm'
                  className='h-6 px-2 text-xs'
                  onClick={applyWindowPresetDaily}
                >
                  {t('Daily Refresh')}
                </Button>
                <Button
                  type='button'
                  variant='secondary'
                  size='sm'
                  className='h-6 px-2 text-xs'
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
                <div className='text-muted-foreground rounded-lg border border-dashed p-3 text-center text-xs'>
                  {t('No quota windows configured (Unlimited quota)')}
                </div>
              ) : (
                <div className='space-y-2.5'>
                  {quotaWindowsField.fields.map((item, idx) => {
                    const mode = form.watch(`quota_windows.${idx}.mode`)
                    const period = form.watch(`quota_windows.${idx}.period`)
                    const filteredPeriodOpts =
                      mode === 'calendar'
                        ? windowPeriodOpts.filter((p) =>
                            ['day', 'week', 'month'].includes(p.value)
                          )
                        : windowPeriodOpts.filter((p) => p.value !== 'lifetime')

                    return (
                      <div
                        key={item.id}
                        className='bg-muted/30 space-y-2.5 rounded-lg border p-3'
                      >
                        <div className='flex items-center justify-between gap-2'>
                          <span className='text-muted-foreground text-xs font-medium'>
                            {t('Window #{{index}}', { index: idx + 1 })}
                          </span>
                          <Button
                            type='button'
                            variant='ghost'
                            size='icon-sm'
                            className='text-destructive hover:text-destructive h-7 w-7'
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
                                        !['day', 'week', 'month'].includes(curP)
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
                                  <SelectContent alignItemWithTrigger={false}>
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
                          {mode !== 'lifetime' && (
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
                                    <SelectContent alignItemWithTrigger={false}>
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

                          {mode !== 'lifetime' &&
                            mode !== 'calendar' &&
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
                                        className='h-8 text-xs'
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

                          {mode !== 'lifetime' && period === 'custom' && (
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
                                      className='h-8 text-xs'
                                      onChange={(e) =>
                                        field.onChange(
                                          Number.parseInt(e.target.value, 10) ||
                                            0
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
                              <FormItem>
                                <FormLabel className='text-xs'>
                                  {limitLabels[unit]}
                                  {unit !== 'quota' && (
                                    <FieldHelpTooltip
                                      ariaLabel={limitLabels[unit]}
                                    >
                                      {unit === 'requests'
                                        ? t(
                                            'Each matching request counts once on success, even when streamed.'
                                          )
                                        : t(
                                            'All input and output tokens count equally. Cached input counts once.'
                                          )}
                                    </FieldHelpTooltip>
                                  )}
                                </FormLabel>
                                <FormControl>
                                  <Input
                                    {...field}
                                    type='number'
                                    min={unit === 'quota' ? 0 : 1}
                                    step={
                                      unit !== 'quota' || tokensOnly ? 1 : 0.01
                                    }
                                    className='h-8 text-xs'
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

                          {unit !== 'requests' && (
                            <FormField
                              control={form.control}
                              name={`quota_windows.${idx}.request_limit`}
                              render={({ field }) => (
                                <FormItem>
                                  <FormLabel className='text-xs'>
                                    {t('Max Requests')}
                                  </FormLabel>
                                  <FormControl>
                                    <Input
                                      {...field}
                                      type='number'
                                      min={0}
                                      className='h-8 text-xs'
                                      placeholder='0'
                                      onChange={(e) =>
                                        field.onChange(
                                          Number.parseInt(e.target.value, 10) ||
                                            0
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
            </SideDrawerSection>

            {/* 4. Applicable Scope (Groups & Models) */}
            <SideDrawerSection>
              <h3 className='flex items-center gap-2 text-sm font-medium'>
                <IconBadge tone='warning' size='xs'>
                  <Filter />
                </IconBadge>
                {t('Applicable Scope (Groups & Models)')}
              </h3>

              {/* Allowed Routing Groups */}
              <div className='space-y-2'>
                <div className='flex items-center justify-between'>
                  <FormLabel>{t('Applicable Groups')}</FormLabel>
                  {allowedGroups.length > 0 && (
                    <Button
                      type='button'
                      variant='ghost'
                      size='sm'
                      className='h-6 px-2 text-xs'
                      onClick={() => form.setValue('allowed_groups', [])}
                    >
                      {t('Clear')}
                    </Button>
                  )}
                </div>
                <p className='text-muted-foreground text-xs'>
                  {t(
                    'Only requests routed through the selected groups deduct from this plan. Leave empty to apply to all groups. Requests outside selected groups are billed from wallet balance.'
                  )}
                </p>
                <div className='flex flex-wrap gap-1.5 rounded-lg border p-2.5'>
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
                            'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                            selected
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-border bg-background text-muted-foreground hover:bg-muted'
                          )}
                        >
                          {g}
                        </button>
                      )
                    })
                  )}
                </div>
              </div>

              {allowedGroups.length > 0 && (
                <FormField
                  control={form.control}
                  name='grant_group_access'
                  render={({ field }) => (
                    <FormItem className={sideDrawerSwitchItemClassName()}>
                      <div className='space-y-0.5'>
                        <FormLabel className='!mt-0'>
                          {t('Auto-grant access to selected groups')}
                        </FormLabel>
                        <FormDescription className='text-xs'>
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

              {/* Model Type Filter */}
              <div className='space-y-2'>
                <FormLabel>{t('Allowed Model Types')}</FormLabel>
                <p className='text-muted-foreground text-xs'>
                  {t(
                    'Leave empty to allow all types, or select specific types (e.g. LLM only to exclude video/image).'
                  )}
                </p>
                <div className='flex flex-wrap gap-1.5'>
                  {SUBSCRIPTION_MODEL_TYPES.map((mt) => {
                    const selected = allowedModelTypes.includes(mt.value)
                    return (
                      <button
                        key={mt.value}
                        type='button'
                        onClick={() => toggleModelType(mt.value)}
                        className={cn(
                          'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                          selected
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border bg-background text-muted-foreground hover:bg-muted'
                        )}
                      >
                        {t(mt.labelKey)}
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Model Scope Mode & Rules */}
              <FormField
                control={form.control}
                name='model_scope_mode'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Model Restriction Mode')}</FormLabel>
                    <Select
                      items={modelScopeOpts}
                      value={field.value}
                      onValueChange={(v) => v && field.onChange(v)}
                    >
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent alignItemWithTrigger={false}>
                        <SelectGroup>
                          {modelScopeOpts.map((o) => (
                            <SelectItem key={o.value} value={o.value}>
                              {o.label}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {modelScopeMode !== 'all' && (
                <div className='space-y-2'>
                  <FormLabel>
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
                      className='h-8 text-xs'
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
                    <div className='flex flex-wrap gap-1.5 rounded-md border p-2'>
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
                    <div className='space-y-1'>
                      <span className='text-muted-foreground text-[11px]'>
                        {t('Quick pick from enabled models')}:
                      </span>
                      <div className='flex max-h-24 flex-wrap gap-1 overflow-y-auto'>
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
            </SideDrawerSection>

            {/* 5. Optional Anti-Abuse Limits */}
            <SideDrawerSection>
              <h3 className='flex items-center gap-2 text-sm font-medium'>
                <IconBadge tone='destructive' size='xs'>
                  <Gauge />
                </IconBadge>
                {t('Rate & Concurrency Limits')} ({t('Optional')})
              </h3>
              <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                <FormField
                  control={form.control}
                  name='max_concurrency'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Max Concurrency')}</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          type='number'
                          min={0}
                          onChange={(e) =>
                            field.onChange(
                              Number.parseInt(e.target.value, 10) || 0
                            )
                          }
                        />
                      </FormControl>
                      <FormDescription>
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
                      <FormLabel>{t('RPM Limit')}</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          type='number'
                          min={0}
                          onChange={(e) =>
                            field.onChange(
                              Number.parseInt(e.target.value, 10) || 0
                            )
                          }
                        />
                      </FormControl>
                      <FormDescription>
                        {t('Max requests per minute (0 = unlimited)')}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
            </SideDrawerSection>

            {/* 6. Legacy Default Group Mutation (Collapsible) */}
            <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
              <SideDrawerSection>
                <CollapsibleTrigger className='flex w-full items-center justify-between text-sm font-medium'>
                  <span className='flex items-center gap-2'>
                    <IconBadge tone='neutral' size='xs'>
                      <Shield />
                    </IconBadge>
                    {t('Advanced: User Default Group Override')}
                  </span>
                  <ChevronDown
                    className={cn(
                      'text-muted-foreground h-4 w-4 transition-transform',
                      advancedOpen && 'rotate-180'
                    )}
                  />
                </CollapsibleTrigger>
                <CollapsibleContent className='pt-2'>
                  <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                    <FormField
                      control={form.control}
                      name='upgrade_group'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('Upgrade Group')}</FormLabel>
                          <Select
                            items={[
                              { value: '__none__', label: t('No Upgrade') },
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
                              <SelectTrigger>
                                <SelectValue placeholder={t('No Upgrade')} />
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
                          <FormLabel>{t('Downgrade Group')}</FormLabel>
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
                              <SelectTrigger>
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
                          <FormDescription>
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
              </SideDrawerSection>
            </Collapsible>
          </form>
        </Form>
        <SheetFooter className={sideDrawerFooterClassName()}>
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
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
