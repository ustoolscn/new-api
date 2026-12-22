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
import { useEffect, useMemo, useRef } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import * as z from 'zod'

import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'

import { QuotaCurrencyInput } from '../components/quota-currency-input'
import {
  SettingsCategoryCard,
  SettingsForm,
  SettingsSwitchContent,
  SettingsSwitchItem,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useResetForm } from '../hooks/use-reset-form'
import { useUpdateOption } from '../hooks/use-update-option'
import { safeNumberFieldProps } from '../utils/numeric-field'

const numericString = z.string().refine((value) => {
  const trimmed = value.trim()
  if (!trimmed) return true
  return !Number.isNaN(Number(trimmed)) && Number(trimmed) >= 0
}, 'Enter a non-negative number or leave empty')

const PERCENTILE_VALUES = [
  'p10',
  'p25',
  'p50',
  'p75',
  'p90',
  'p95',
  'p99',
] as const

type ServiceStatusPercentile = (typeof PERCENTILE_VALUES)[number]

const PERCENTILE_OPTIONS: Array<{
  value: ServiceStatusPercentile
  label: string
}> = PERCENTILE_VALUES.map((value) => ({
  value,
  label: value.toUpperCase(),
}))

function normalizePercentile(
  raw: string | undefined,
  fallback: ServiceStatusPercentile
): ServiceStatusPercentile {
  const normalized = (raw ?? '').trim().toLowerCase()
  return (PERCENTILE_VALUES as readonly string[]).includes(normalized)
    ? (normalized as ServiceStatusPercentile)
    : fallback
}

const monitoringSchema = z.object({
  QuotaRemindThreshold: numericString,
  perf_metrics_setting: z.object({
    enabled: z.boolean(),
    show_request_count: z.boolean(),
    show_ttft: z.boolean(),
    ttft_percentile: z.enum(PERCENTILE_VALUES),
    show_cache_hit_rate: z.boolean(),
    cache_hit_rate_percentile: z.enum(PERCENTILE_VALUES),
    flush_interval: z.coerce.number().min(1),
    bucket_time: z.enum(['minute', '5min', 'hour']),
    retention_days: z.coerce.number().min(0),
  }),
})

type MonitoringFormInput = z.input<typeof monitoringSchema>
type MonitoringFormValues = z.output<typeof monitoringSchema>

type FlatMonitoringDefaults = {
  QuotaRemindThreshold: string
  'perf_metrics_setting.enabled': boolean
  'perf_metrics_setting.show_request_count': boolean
  'perf_metrics_setting.show_ttft': boolean
  'perf_metrics_setting.ttft_percentile': ServiceStatusPercentile
  'perf_metrics_setting.show_cache_hit_rate': boolean
  'perf_metrics_setting.cache_hit_rate_percentile': ServiceStatusPercentile
  'perf_metrics_setting.flush_interval': number
  'perf_metrics_setting.bucket_time': 'minute' | '5min' | 'hour'
  'perf_metrics_setting.retention_days': number
}

type MonitoringSettingsSectionProps = {
  defaultValues: FlatMonitoringDefaults
}

const buildFormDefaults = (
  defaults: MonitoringSettingsSectionProps['defaultValues']
): MonitoringFormInput => ({
  QuotaRemindThreshold: defaults.QuotaRemindThreshold ?? '',
  perf_metrics_setting: {
    enabled: defaults['perf_metrics_setting.enabled'],
    show_request_count: defaults['perf_metrics_setting.show_request_count'],
    show_ttft: defaults['perf_metrics_setting.show_ttft'],
    ttft_percentile: normalizePercentile(
      defaults['perf_metrics_setting.ttft_percentile'],
      'p50'
    ),
    show_cache_hit_rate: defaults['perf_metrics_setting.show_cache_hit_rate'],
    cache_hit_rate_percentile: normalizePercentile(
      defaults['perf_metrics_setting.cache_hit_rate_percentile'],
      'p10'
    ),
    flush_interval: defaults['perf_metrics_setting.flush_interval'],
    bucket_time: defaults['perf_metrics_setting.bucket_time'],
    retention_days: defaults['perf_metrics_setting.retention_days'],
  },
})

const normalizeDefaults = (
  defaults: MonitoringSettingsSectionProps['defaultValues']
): FlatMonitoringDefaults => ({
  QuotaRemindThreshold: (defaults.QuotaRemindThreshold ?? '').trim(),
  'perf_metrics_setting.enabled': defaults['perf_metrics_setting.enabled'],
  'perf_metrics_setting.show_request_count':
    defaults['perf_metrics_setting.show_request_count'],
  'perf_metrics_setting.show_ttft': defaults['perf_metrics_setting.show_ttft'],
  'perf_metrics_setting.ttft_percentile': normalizePercentile(
    defaults['perf_metrics_setting.ttft_percentile'],
    'p50'
  ),
  'perf_metrics_setting.show_cache_hit_rate':
    defaults['perf_metrics_setting.show_cache_hit_rate'],
  'perf_metrics_setting.cache_hit_rate_percentile': normalizePercentile(
    defaults['perf_metrics_setting.cache_hit_rate_percentile'],
    'p10'
  ),
  'perf_metrics_setting.flush_interval':
    defaults['perf_metrics_setting.flush_interval'],
  'perf_metrics_setting.bucket_time':
    defaults['perf_metrics_setting.bucket_time'],
  'perf_metrics_setting.retention_days':
    defaults['perf_metrics_setting.retention_days'],
})

const normalizeFormValues = (
  values: MonitoringFormValues
): FlatMonitoringDefaults => ({
  QuotaRemindThreshold: values.QuotaRemindThreshold.trim(),
  'perf_metrics_setting.enabled': values.perf_metrics_setting.enabled,
  'perf_metrics_setting.show_request_count':
    values.perf_metrics_setting.show_request_count,
  'perf_metrics_setting.show_ttft': values.perf_metrics_setting.show_ttft,
  'perf_metrics_setting.ttft_percentile':
    values.perf_metrics_setting.ttft_percentile,
  'perf_metrics_setting.show_cache_hit_rate':
    values.perf_metrics_setting.show_cache_hit_rate,
  'perf_metrics_setting.cache_hit_rate_percentile':
    values.perf_metrics_setting.cache_hit_rate_percentile,
  'perf_metrics_setting.flush_interval':
    values.perf_metrics_setting.flush_interval,
  'perf_metrics_setting.bucket_time': values.perf_metrics_setting.bucket_time,
  'perf_metrics_setting.retention_days':
    values.perf_metrics_setting.retention_days,
})

export function MonitoringSettingsSection({
  defaultValues,
}: MonitoringSettingsSectionProps) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()
  const baselineRef = useRef<FlatMonitoringDefaults>(
    normalizeDefaults(defaultValues)
  )
  const baselineSerializedRef = useRef<string>(
    JSON.stringify(normalizeDefaults(defaultValues))
  )

  const formDefaults = useMemo(
    () => buildFormDefaults(defaultValues),
    [defaultValues]
  )

  const form = useForm<MonitoringFormInput, unknown, MonitoringFormValues>({
    resolver: zodResolver(monitoringSchema),
    defaultValues: formDefaults,
  })

  useResetForm(form, formDefaults)

  useEffect(() => {
    const normalized = normalizeDefaults(defaultValues)
    const serialized = JSON.stringify(normalized)
    if (serialized === baselineSerializedRef.current) return
    baselineRef.current = normalized
    baselineSerializedRef.current = serialized
  }, [defaultValues])

  const perfMetricsEnabled = form.watch('perf_metrics_setting.enabled')
  const showTtft = form.watch('perf_metrics_setting.show_ttft')
  const showCacheHitRate = form.watch('perf_metrics_setting.show_cache_hit_rate')

  const onSubmit = async (values: MonitoringFormValues) => {
    const normalized = normalizeFormValues(values)
    const updates = (
      Object.keys(normalized) as Array<keyof FlatMonitoringDefaults>
    ).filter((key) => normalized[key] !== baselineRef.current[key])

    if (updates.length === 0) {
      toast.info(t('No changes to save'))
      return
    }

    for (const key of updates) {
      await updateOption.mutateAsync({
        key,
        value: normalized[key],
      })
    }

    baselineRef.current = normalized
    baselineSerializedRef.current = JSON.stringify(normalized)
  }

  return (
    <SettingsSection title={t('Monitoring & Alerts')}>
      <Form {...form}>
        <SettingsForm onSubmit={form.handleSubmit(onSubmit)}>
          <SettingsPageFormActions
            onSave={form.handleSubmit(onSubmit)}
            isSaving={updateOption.isPending}
          />
          <SettingsCategoryCard
            title={t('Low Balance Alerts')}
            description={t(
              'Automatically send email reminders when a user account drops below the configured quota threshold.'
            )}
          >
            <FormField
              control={form.control}
              name='QuotaRemindThreshold'
              render={({ field }) => (
                <FormItem className='max-w-sm'>
                  <FormLabel>{t('Low balance alert threshold')}</FormLabel>
                  <FormControl>
                    <QuotaCurrencyInput
                      value={field.value}
                      allowEmpty
                      onChange={(raw) =>
                        field.onChange(raw === '' ? '' : String(raw))
                      }
                      onBlur={field.onBlur}
                      name={field.name}
                    />
                  </FormControl>
                  <FormDescription>
                    {t(
                      'Send an email alert when a user’s remaining balance drops below this amount.'
                    )}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          </SettingsCategoryCard>

          <SettingsCategoryCard
            title={t('Service Status & Square Display')}
            description={t(
              'Reuse passive relay metrics for Service Status and Model Square charts without sending extra upstream probe requests.'
            )}
          >
            <div className='space-y-4'>
              <div className='divide-border/50 divide-y'>
                <FormField
                  control={form.control}
                  name='perf_metrics_setting.enabled'
                  render={({ field }) => (
                    <SettingsSwitchItem className='pt-0'>
                      <SettingsSwitchContent>
                        <FormLabel>
                          {t('Enable model performance metrics')}
                        </FormLabel>
                        <FormDescription>
                          {t(
                            'Collect relay latency and success-rate metrics for the model square.'
                          )}
                        </FormDescription>
                      </SettingsSwitchContent>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                    </SettingsSwitchItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='perf_metrics_setting.show_request_count'
                  render={({ field }) => (
                    <SettingsSwitchItem>
                      <SettingsSwitchContent>
                        <FormLabel>
                          {t('Show request count on Service Status')}
                        </FormLabel>
                        <FormDescription>
                          {t(
                            'Display total and per-group request counts on the public Service Status page.'
                          )}
                        </FormDescription>
                      </SettingsSwitchContent>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                    </SettingsSwitchItem>
                  )}
                />

                <div className='space-y-3 py-3'>
                  <FormField
                    control={form.control}
                    name='perf_metrics_setting.show_ttft'
                    render={({ field }) => (
                      <SettingsSwitchItem className='py-0'>
                        <SettingsSwitchContent>
                          <FormLabel>
                            {t('Show first-token response on Service Status')}
                          </FormLabel>
                          <FormDescription>
                            {t(
                              'Display first-token latency at the selected percentile on the public Service Status page.'
                            )}
                          </FormDescription>
                        </SettingsSwitchContent>
                        <FormControl>
                          <Switch
                            checked={field.value}
                            onCheckedChange={field.onChange}
                          />
                        </FormControl>
                      </SettingsSwitchItem>
                    )}
                  />
                  {showTtft ? (
                    <FormField
                      control={form.control}
                      name='perf_metrics_setting.ttft_percentile'
                      render={({ field }) => (
                        <FormItem className='max-w-xs'>
                          <FormLabel>
                            {t('First-token response percentile')}
                          </FormLabel>
                          <Select
                            items={PERCENTILE_OPTIONS}
                            value={field.value}
                            onValueChange={field.onChange}
                          >
                            <FormControl>
                              <SelectTrigger>
                                <SelectValue />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent alignItemWithTrigger={false}>
                              <SelectGroup>
                                {PERCENTILE_OPTIONS.map((option) => (
                                  <SelectItem
                                    key={option.value}
                                    value={option.value}
                                  >
                                    {option.label}
                                  </SelectItem>
                                ))}
                              </SelectGroup>
                            </SelectContent>
                          </Select>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  ) : null}
                </div>

                <div className='space-y-3 pt-3 pb-0'>
                  <FormField
                    control={form.control}
                    name='perf_metrics_setting.show_cache_hit_rate'
                    render={({ field }) => (
                      <SettingsSwitchItem className='py-0'>
                        <SettingsSwitchContent>
                          <FormLabel>
                            {t('Show cache hit rates on Service Status')}
                          </FormLabel>
                          <FormDescription>
                            {t(
                              'Requests below 50% cache hit rate are excluded from cache percentile and sample count.'
                            )}{' '}
                            {t(
                              'Hiding rates keeps collecting statistics and preserves historical data.'
                            )}
                          </FormDescription>
                        </SettingsSwitchContent>
                        <FormControl>
                          <Switch
                            checked={field.value}
                            onCheckedChange={field.onChange}
                          />
                        </FormControl>
                      </SettingsSwitchItem>
                    )}
                  />
                  {showCacheHitRate ? (
                    <FormField
                      control={form.control}
                      name='perf_metrics_setting.cache_hit_rate_percentile'
                      render={({ field }) => (
                        <FormItem className='max-w-xs'>
                          <FormLabel>
                            {t('Cache hit rate percentile')}
                          </FormLabel>
                          <Select
                            items={PERCENTILE_OPTIONS}
                            value={field.value}
                            onValueChange={field.onChange}
                          >
                            <FormControl>
                              <SelectTrigger>
                                <SelectValue />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent alignItemWithTrigger={false}>
                              <SelectGroup>
                                {PERCENTILE_OPTIONS.map((option) => (
                                  <SelectItem
                                    key={option.value}
                                    value={option.value}
                                  >
                                    {option.label}
                                  </SelectItem>
                                ))}
                              </SelectGroup>
                            </SelectContent>
                          </Select>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  ) : null}
                </div>
              </div>

              {perfMetricsEnabled ? (
                <details className='border-border/60 border-t pt-3'>
                  <summary className='text-muted-foreground hover:text-foreground cursor-pointer text-xs font-medium select-none'>
                    {t('Advanced metrics storage settings')}
                  </summary>
                  <div className='mt-3 grid grid-cols-1 gap-4 md:grid-cols-3'>
                    <FormField
                      control={form.control}
                      name='perf_metrics_setting.flush_interval'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('Flush interval (minutes)')}</FormLabel>
                          <FormControl>
                            <Input
                              type='number'
                              min={1}
                              step={1}
                              {...safeNumberFieldProps(field)}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name='perf_metrics_setting.bucket_time'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('Aggregation bucket')}</FormLabel>
                          <Select
                            items={[
                              { value: 'minute', label: t('1 minute') },
                              { value: '5min', label: t('5 minutes') },
                              { value: 'hour', label: t('1 hour') },
                            ]}
                            value={field.value}
                            onValueChange={field.onChange}
                          >
                            <FormControl>
                              <SelectTrigger>
                                <SelectValue />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent alignItemWithTrigger={false}>
                              <SelectGroup>
                                <SelectItem value='minute'>
                                  {t('1 minute')}
                                </SelectItem>
                                <SelectItem value='5min'>
                                  {t('5 minutes')}
                                </SelectItem>
                                <SelectItem value='hour'>
                                  {t('1 hour')}
                                </SelectItem>
                              </SelectGroup>
                            </SelectContent>
                          </Select>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name='perf_metrics_setting.retention_days'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('Retention days')}</FormLabel>
                          <FormControl>
                            <Input
                              type='number'
                              min={0}
                              step={1}
                              {...safeNumberFieldProps(field)}
                            />
                          </FormControl>
                          <FormDescription>
                            {t('0 means data is kept permanently')}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>
                </details>
              ) : null}
            </div>
          </SettingsCategoryCard>
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
