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
import { useQuery } from '@tanstack/react-query'
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  Coins,
  Cpu,
  History,
  RefreshCw,
  Tag,
} from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts'

import {
  sideDrawerContentClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
} from '@/components/drawer-layout'
import { StatusBadge } from '@/components/status-badge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  ChartContainer,
  ChartTooltip,
  type ChartConfig,
} from '@/components/ui/chart'
import { Empty, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { toIntlLocale } from '@/i18n/languages'
import {
  formatCurrencyFromUSD,
  formatQuotaWithCurrency,
  getCurrencyDisplay,
  getCurrencyLabel,
} from '@/lib/currency'
import { cn } from '@/lib/utils'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { getChannelUsage, getTagChannelUsage } from '../../api'
import {
  buildChannelUsageSeries,
  getChannelUsagePresetRange,
  MAX_HOURLY_GRANULARITY_DAYS,
  resolveChannelUsageDateRange,
  type ChannelUsageRangePreset,
  type ChannelUsageSeriesPoint,
} from '../../lib/channel-usage'
import type {
  ChannelMargin,
  ChannelUsageGranularity,
  ChannelUsageMetric,
  ChannelUsageTarget,
} from '../../types'
import { useChannels } from '../channels-provider'

const SENSITIVE_MASK = '••••'

const RANGE_PRESETS: Array<{
  value: ChannelUsageRangePreset
  labelKey: string
}> = [
  { value: 'today', labelKey: 'Today' },
  { value: 'last_7_days', labelKey: 'Last 7 Days' },
  { value: 'last_30_days', labelKey: 'Last 30 Days' },
  { value: 'this_month', labelKey: 'This Month' },
  { value: 'last_90_days', labelKey: 'Last 90 Days' },
]

const METRIC_OPTIONS: Array<{
  value: ChannelUsageMetric
  labelKey: string
}> = [
  { value: 'quota', labelKey: 'Consumption' },
  { value: 'cost', labelKey: 'Estimated cost' },
  { value: 'profit', labelKey: 'Estimated gross profit' },
  { value: 'request_count', labelKey: 'Requests' },
  { value: 'token_used', labelKey: 'Tokens' },
]

const METRIC_DATA_KEY: Record<
  ChannelUsageMetric,
  'chartQuota' | 'chartCost' | 'chartProfit' | 'request_count' | 'token_used'
> = {
  quota: 'chartQuota',
  cost: 'chartCost',
  profit: 'chartProfit',
  request_count: 'request_count',
  token_used: 'token_used',
}

const RANGE_ERROR_KEYS = {
  reversed: 'End date must not be before start date',
  too_large: 'Date range cannot exceed 366 days',
  invalid: 'Please select a valid date range',
} as const

type UsageChartPoint = ChannelUsageSeriesPoint & {
  chartQuota: number
  chartCost: number | null
  chartProfit: number | null
}

interface ChannelUsageDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  target: ChannelUsageTarget | null
  onSelectTarget?: (target: ChannelUsageTarget) => void
}

function ShareBar({ ratio, label }: { ratio: number; label: string }) {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0))
  return (
    <div className='flex items-center justify-end gap-2'>
      <div className='bg-muted hidden h-1.5 w-16 overflow-hidden rounded-full sm:block'>
        <div
          className='bg-primary h-full rounded-full transition-all'
          style={{ width: `${Math.max(clamped * 100, clamped > 0 ? 2 : 0)}%` }}
        />
      </div>
      <span className='w-14 text-right text-xs tabular-nums'>{label}</span>
    </div>
  )
}

export function ChannelUsageDrawer({
  open,
  onOpenChange,
  target,
  onSelectTarget,
}: ChannelUsageDrawerProps) {
  const { t, i18n } = useTranslation()
  const { sensitiveVisible } = useChannels()
  const currencyConfig = useSystemConfigStore((s) => s.config?.currency)

  const initialRange = useMemo(
    () => getChannelUsagePresetRange('last_30_days'),
    []
  )
  const [startDate, setStartDate] = useState(initialRange.startDate)
  const [endDate, setEndDate] = useState(initialRange.endDate)
  const [activePreset, setActivePreset] =
    useState<ChannelUsageRangePreset | null>('last_30_days')
  const [granularity, setGranularity] = useState<ChannelUsageGranularity>('day')
  const [metric, setMetric] = useState<ChannelUsageMetric>('quota')
  const [activeTab, setActiveTab] = useState<
    'timeline' | 'models' | 'channels'
  >('timeline')
  const [hideZeroPeriods, setHideZeroPeriods] = useState(false)
  const [parentTagTarget, setParentTagTarget] =
    useState<ChannelUsageTarget | null>(null)

  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const numberFormat = useMemo(() => new Intl.NumberFormat(locale), [locale])
  const compactNumberFormat = useMemo(
    () =>
      new Intl.NumberFormat(locale, {
        notation: 'compact',
        maximumFractionDigits: 1,
      }),
    [locale]
  )
  const shareFormat = useMemo(
    () =>
      new Intl.NumberFormat(locale, {
        style: 'percent',
        maximumFractionDigits: 2,
      }),
    [locale]
  )

  const resolvedRange = useMemo(
    () => resolveChannelUsageDateRange(startDate, endDate),
    [startDate, endDate]
  )
  const effectiveGranularity: ChannelUsageGranularity =
    granularity === 'hour' && resolvedRange.supportsHourly ? 'hour' : 'day'
  const effectiveTab =
    activeTab === 'channels' && target?.scope !== 'tag' ? 'timeline' : activeTab

  const isTargetValid =
    open &&
    resolvedRange.valid &&
    target !== null &&
    (target.scope === 'channel'
      ? (target.channelId ?? 0) > 0
      : Boolean(target.tag?.trim()))

  const targetKey =
    target?.scope === 'tag'
      ? `tag:${target.tag ?? ''}`
      : `channel:${target?.channelId ?? 0}`

  const usageQuery = useQuery({
    queryKey: [
      'channel-usage',
      targetKey,
      resolvedRange.startTimestamp,
      resolvedRange.endTimestamp,
    ],
    queryFn: async () => {
      if (!target) {
        throw new Error(t('Failed to load usage statistics'))
      }
      const params = {
        start_timestamp: resolvedRange.startTimestamp,
        end_timestamp: resolvedRange.endTimestamp,
      }
      const response =
        target.scope === 'tag'
          ? await getTagChannelUsage(target.tag || '', params)
          : await getChannelUsage(target.channelId || 0, params)

      if (!response.success || !response.data) {
        throw new Error(
          response.message || t('Failed to load usage statistics')
        )
      }
      return response.data
    },
    enabled: isTargetValid,
    placeholderData: (previousData, previousQuery) => {
      if (previousQuery?.queryKey?.[1] === targetKey) {
        return previousData
      }
      return undefined
    },
  })

  const report = usageQuery.data

  const formatQuotaExact = useMemo(() => {
    const currencyLabel = getCurrencyLabel()
    const suffix = currencyLabel === 'Tokens' ? ' Tokens' : ''
    return (quota: number) => {
      const formatted = formatQuotaWithCurrency(quota, {
        digitsLarge: 2,
        digitsSmall: 4,
        abbreviate: false,
        locale,
      })
      return suffix && formatted !== '-' ? `${formatted}${suffix}` : formatted
    }
    // currencyConfig dependency ensures recalculation when currency settings update
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale, currencyConfig])

  const marginValue = (row: ChannelMargin, profit = false) => {
    if (!row.costed_count) {
      return '—'
    }
    const amount = profit ? row.costed_quota - row.cost_quota : row.cost_quota
    return (amount < 0 ? '−' : '') + formatQuotaExact(Math.abs(amount))
  }
  const marginCells = (row: ChannelMargin & { request_count: number }) => (
    <>
      <TableCell className='text-right font-mono text-xs tabular-nums'>
        {marginValue(row)}
      </TableCell>
      <TableCell className='text-right text-xs tabular-nums'>
        <span
          className={cn(
            'font-mono font-medium',
            row.costed_quota < row.cost_quota && 'text-destructive'
          )}
        >
          {marginValue(row, true)}
        </span>
        {row.costed_count > 0 && row.costed_count < row.request_count && (
          <small className='block text-muted-foreground'>
            {t('Costed requests')} {row.costed_count}/{row.request_count}
          </small>
        )}
      </TableCell>
    </>
  )
  const series = useMemo(
    () =>
      buildChannelUsageSeries(
        report?.hourly_buckets ?? [],
        startDate,
        endDate,
        effectiveGranularity
      ),
    [report?.hourly_buckets, startDate, endDate, effectiveGranularity]
  )

  const chartSeries = useMemo<UsageChartPoint[]>(() => {
    const { config, meta } = getCurrencyDisplay()
    const factor =
      meta.kind === 'tokens' ? 1 : meta.exchangeRate / config.quotaPerUnit
    return series.map((point) => {
      const chartQuota =
        meta.kind === 'tokens'
          ? point.quota
          : (point.quota / config.quotaPerUnit) * meta.exchangeRate
      return {
        ...point,
        chartQuota,
        chartCost: point.costed_count ? point.cost_quota * factor : null,
        chartProfit: point.costed_count
          ? (point.costed_quota - point.cost_quota) * factor
          : null,
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series, currencyConfig])

  const chartConfig = useMemo<ChartConfig>(
    () => ({
      chartCost: { label: t('Estimated cost'), color: 'var(--chart-4)' },
      chartProfit: {
        label: t('Estimated gross profit'),
        color: 'var(--chart-2)',
      },
      chartQuota: {
        label: t('Consumption'),
        color: 'var(--chart-1)',
      },
      request_count: {
        label: t('Requests'),
        color: 'var(--chart-2)',
      },
      token_used: {
        label: t('Tokens'),
        color: 'var(--chart-3)',
      },
    }),
    [t]
  )

  const activeDataKey = METRIC_DATA_KEY[metric]

  const formatYAxisTick = useMemo(() => {
    const { meta } = getCurrencyDisplay()
    return (value: number) => {
      if (metric === 'request_count' || metric === 'token_used') {
        return compactNumberFormat.format(value)
      }
      if (meta.kind === 'tokens') {
        return compactNumberFormat.format(value)
      }
      const usdValue = meta.exchangeRate > 0 ? value / meta.exchangeRate : value
      return formatCurrencyFromUSD(usdValue, {
        compact: true,
        locale,
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metric, compactNumberFormat, locale, currencyConfig])

  const timelineRows = useMemo(() => {
    const reversed = [...series].reverse()
    if (!hideZeroPeriods) {
      return reversed
    }
    return reversed.filter(
      (item) => item.quota > 0 || item.request_count > 0 || item.token_used > 0
    )
  }, [series, hideZeroPeriods])

  const applyPreset = (preset: ChannelUsageRangePreset) => {
    const next = getChannelUsagePresetRange(preset)
    setStartDate(next.startDate)
    setEndDate(next.endDate)
    setActivePreset(preset)
    if (preset === 'today') {
      setGranularity('hour')
    } else if (preset !== 'last_7_days') {
      setGranularity('day')
    }
  }

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setParentTagTarget(null)
    }
    onOpenChange(nextOpen)
  }

  const handleDrillDownChannel = (channelId: number, channelName: string) => {
    if (!onSelectTarget) return
    if (target?.scope === 'tag') {
      setParentTagTarget(target)
    }
    onSelectTarget({
      scope: 'channel',
      channelId,
      channelName,
    })
  }

  const handleBackToTag = () => {
    if (!parentTagTarget || !onSelectTarget) return
    const prev = parentTagTarget
    setParentTagTarget(null)
    onSelectTarget(prev)
  }

  const totalQuota = report?.total_quota ?? 0
  const totalRequests = report?.total_requests ?? 0
  const totalTokens = report?.total_tokens ?? 0
  const lifetimeUsedQuota =
    report?.lifetime_used_quota ?? target?.lifetimeUsedQuota ?? 0
  const dayCount = Math.max(resolvedRange.dayCount, 1)
  const avgDailyQuota = totalQuota / dayCount
  const avgDailyRequests = totalRequests / dayCount
  const avgTokensPerRequest =
    totalRequests > 0 ? Math.round(totalTokens / totalRequests) : 0

  const isTagScope = target?.scope === 'tag'
  const rawTitleName = isTagScope
    ? report?.tag || target?.tag || ''
    : report?.channel_name || target?.channelName || ''
  const displayTitleName = sensitiveVisible ? rawTitleName : SENSITIVE_MASK
  const displayChannelId = sensitiveVisible
    ? String(report?.channel_id ?? target?.channelId ?? '')
    : SENSITIVE_MASK
  const channelCount = report?.channel_count ?? target?.channelCount ?? 0

  const rangeErrorText = resolvedRange.errorReason
    ? t(RANGE_ERROR_KEYS[resolvedRange.errorReason])
    : null

  const hasChartData = chartSeries.some((item) =>
    metric === 'cost' || metric === 'profit'
      ? item.costed_count > 0
      : (item[activeDataKey] ?? 0) > 0
  )

  let chartContent: ReactNode
  if (!resolvedRange.valid) {
    chartContent = (
      <div className='text-muted-foreground flex h-64 items-center justify-center rounded-lg border border-dashed text-sm'>
        {rangeErrorText}
      </div>
    )
  } else if (usageQuery.isLoading) {
    chartContent = <Skeleton className='h-64 w-full' />
  } else if (usageQuery.isError) {
    chartContent = (
      <div className='text-destructive flex h-64 flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-4 text-center text-sm'>
        <p>{usageQuery.error.message}</p>
        <Button
          type='button'
          variant='outline'
          size='sm'
          onClick={() => void usageQuery.refetch()}
        >
          {t('Retry')}
        </Button>
      </div>
    )
  } else if (!hasChartData) {
    chartContent = (
      <div className='text-muted-foreground flex h-64 items-center justify-center rounded-lg border border-dashed text-sm'>
        {t('No consumption in this period')}
      </div>
    )
  } else {
    chartContent = (
      <ChartContainer
        config={chartConfig}
        className='aspect-auto h-64 w-full'
        initialDimension={{ width: 720, height: 256 }}
      >
        <BarChart data={chartSeries} margin={{ top: 8, right: 8, left: 4 }}>
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey='label'
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            minTickGap={20}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            width={64}
            tickFormatter={(value) => formatYAxisTick(Number(value))}
          />
          <ChartTooltip
            cursor={{ fill: 'var(--muted)', opacity: 0.35 }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) {
                return null
              }
              const point = payload[0]?.payload as UsageChartPoint | undefined
              if (!point) {
                return null
              }
              return (
                <div className='border-border/60 bg-background grid min-w-44 gap-1.5 rounded-lg border px-3 py-2 text-xs shadow-xl'>
                  <div className='font-medium tabular-nums'>
                    {point.fullLabel}
                  </div>
                  <div className='grid gap-1'>
                    <div className='flex items-center justify-between gap-4'>
                      <span className='text-muted-foreground'>
                        {t('Consumption')}
                      </span>
                      <span className='font-mono font-medium tabular-nums'>
                        {formatQuotaExact(point.quota)}
                      </span>
                    </div>
                    <div className='flex justify-between gap-4'>
                      <span>{t('Estimated cost')}</span>
                      <span>{marginValue(point)}</span>
                    </div>
                    <div className='flex justify-between gap-4'>
                      <span>{t('Estimated gross profit')}</span>
                      <span>{marginValue(point, true)}</span>
                    </div>
                    <div className='flex items-center justify-between gap-4'>
                      <span className='text-muted-foreground'>
                        {t('Requests')}
                      </span>
                      <span className='font-mono font-medium tabular-nums'>
                        {numberFormat.format(point.request_count)}
                      </span>
                    </div>
                    <div className='flex items-center justify-between gap-4'>
                      <span className='text-muted-foreground'>
                        {t('Tokens')}
                      </span>
                      <span className='font-mono font-medium tabular-nums'>
                        {numberFormat.format(point.token_used)}
                      </span>
                    </div>
                  </div>
                </div>
              )
            }}
          />
          <Bar
            dataKey={activeDataKey}
            fill={`var(--color-${activeDataKey})`}
            radius={[4, 4, 0, 0]}
            maxBarSize={42}
          />
        </BarChart>
      </ChartContainer>
    )
  }

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetContent className={sideDrawerContentClassName('sm:max-w-4xl')}>
        <SheetHeader className={sideDrawerHeaderClassName()}>
          <div className='flex items-start justify-between gap-3 pr-7'>
            <div className='min-w-0 flex-1 space-y-1'>
              {parentTagTarget && !isTagScope && (
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  className='-ml-2 h-6 px-2 text-xs'
                  onClick={handleBackToTag}
                >
                  <ArrowLeft className='size-3.5' />
                  {t('Back to Tag')}:{' '}
                  {sensitiveVisible ? parentTagTarget.tag : SENSITIVE_MASK}
                </Button>
              )}
              <div className='flex flex-wrap items-center gap-2'>
                <SheetTitle className='truncate'>
                  {isTagScope
                    ? t('Tag Usage Statistics')
                    : t('Channel Usage Statistics')}
                </SheetTitle>
                {isTagScope ? (
                  <StatusBadge
                    label={t('{{count}} channels', { count: channelCount })}
                    variant='blue'
                    size='sm'
                    copyable={false}
                    showDot={false}
                  />
                ) : (
                  <StatusBadge
                    label={`#${displayChannelId}`}
                    variant='neutral'
                    size='sm'
                    copyable={false}
                    showDot={false}
                  />
                )}
              </div>
              <SheetDescription className='flex items-center gap-1.5 truncate'>
                {isTagScope && <Tag className='size-3.5 shrink-0' />}
                <span className='truncate'>
                  {isTagScope
                    ? `${t('Tag')}: ${displayTitleName}`
                    : displayTitleName}
                </span>
              </SheetDescription>
            </div>
            <Button
              type='button'
              variant='outline'
              size='sm'
              disabled={!isTargetValid || usageQuery.isFetching}
              onClick={() => void usageQuery.refetch()}
            >
              <RefreshCw
                className={cn(
                  'size-3.5',
                  usageQuery.isFetching && 'animate-spin'
                )}
              />
              {t('Refresh')}
            </Button>
          </div>
        </SheetHeader>

        <div className={sideDrawerFormClassName('gap-4')}>
          {/* Date range & granularity controls */}
          <Card size='sm' data-card-hover='false' className='shrink-0'>
            <CardContent className='space-y-3'>
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <div className='flex flex-wrap gap-1.5'>
                  {RANGE_PRESETS.map((preset) => (
                    <Button
                      key={preset.value}
                      type='button'
                      size='sm'
                      variant={
                        activePreset === preset.value ? 'default' : 'outline'
                      }
                      onClick={() => applyPreset(preset.value)}
                    >
                      {t(preset.labelKey)}
                    </Button>
                  ))}
                </div>

                <TooltipProvider>
                  <div className='bg-muted/60 inline-flex h-8 items-center rounded-lg border p-0.5'>
                    <button
                      type='button'
                      onClick={() => setGranularity('day')}
                      className={cn(
                        'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                        effectiveGranularity === 'day'
                          ? 'bg-background text-foreground shadow-sm'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {t('Daily')}
                    </button>
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <button
                            type='button'
                            disabled={!resolvedRange.supportsHourly}
                            onClick={() => setGranularity('hour')}
                            className={cn(
                              'rounded-md px-2.5 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45',
                              effectiveGranularity === 'hour'
                                ? 'bg-background text-foreground shadow-sm'
                                : 'text-muted-foreground hover:text-foreground'
                            )}
                          >
                            {t('Hourly')}
                          </button>
                        }
                      />
                      {!resolvedRange.supportsHourly && (
                        <TooltipContent>
                          {t(
                            'Hourly view is available for ranges up to {{days}} days',
                            { days: MAX_HOURLY_GRANULARITY_DAYS }
                          )}
                        </TooltipContent>
                      )}
                    </Tooltip>
                  </div>
                </TooltipProvider>
              </div>

              <div className='grid gap-3 sm:grid-cols-2'>
                <div className='space-y-1.5'>
                  <Label htmlFor='channel-usage-start-date' className='text-xs'>
                    {t('Start Date')}
                  </Label>
                  <Input
                    id='channel-usage-start-date'
                    type='date'
                    value={startDate}
                    onChange={(event) => {
                      setStartDate(event.target.value)
                      setActivePreset(null)
                    }}
                  />
                </div>
                <div className='space-y-1.5'>
                  <Label htmlFor='channel-usage-end-date' className='text-xs'>
                    {t('End Date')}
                  </Label>
                  <Input
                    id='channel-usage-end-date'
                    type='date'
                    value={endDate}
                    onChange={(event) => {
                      setEndDate(event.target.value)
                      setActivePreset(null)
                    }}
                  />
                </div>
              </div>

              {rangeErrorText && (
                <p className='text-destructive text-xs'>{rangeErrorText}</p>
              )}
            </CardContent>
          </Card>

          {report && !report.data_export_enabled && (
            <Alert className='shrink-0'>
              <AlertTriangle className='size-4' />
              <AlertTitle>{t('Data export is disabled')}</AlertTitle>
              <AlertDescription>
                {t(
                  'Enable dashboard data export in system settings to collect per-channel usage statistics over time.'
                )}
              </AlertDescription>
            </Alert>
          )}

          {/* KPI Summary Cards */}
          <div className='grid shrink-0 grid-cols-2 gap-3 lg:grid-cols-4'>
            <Card size='sm' data-card-hover='false'>
              <CardContent className='space-y-1.5'>
                <div className='flex items-center justify-between gap-2'>
                  <span className='text-muted-foreground text-xs font-medium'>
                    {t('Period consumption')}
                  </span>
                  <Coins className='text-muted-foreground size-4 shrink-0' />
                </div>
                {usageQuery.isLoading ? (
                  <Skeleton className='h-7 w-24' />
                ) : (
                  <div className='truncate font-mono text-lg font-semibold tabular-nums'>
                    {formatQuotaExact(totalQuota)}
                  </div>
                )}
                <p className='text-muted-foreground truncate text-xs tabular-nums'>
                  {t('Daily avg')}: {formatQuotaExact(avgDailyQuota)}
                </p>
              </CardContent>
            </Card>

            <Card size='sm' data-card-hover='false'>
              <CardContent className='space-y-1.5'>
                <div className='flex items-center justify-between gap-2'>
                  <span className='text-muted-foreground text-xs font-medium'>
                    {t('Lifetime used')}
                  </span>
                  <History className='text-muted-foreground size-4 shrink-0' />
                </div>
                {usageQuery.isLoading && target?.lifetimeUsedQuota == null ? (
                  <Skeleton className='h-7 w-24' />
                ) : (
                  <div className='truncate font-mono text-lg font-semibold tabular-nums'>
                    {formatQuotaExact(lifetimeUsedQuota)}
                  </div>
                )}
                <p className='text-muted-foreground truncate text-xs tabular-nums'>
                  {isTagScope
                    ? t('{{count}} channels', { count: channelCount })
                    : t('Selected range: {{days}} day(s)', {
                        days: resolvedRange.valid ? resolvedRange.dayCount : 0,
                      })}
                </p>
              </CardContent>
            </Card>

            <Card size='sm' data-card-hover='false'>
              <CardContent className='space-y-1.5'>
                <div className='flex items-center justify-between gap-2'>
                  <span className='text-muted-foreground text-xs font-medium'>
                    {t('Requests')}
                  </span>
                  <Activity className='text-muted-foreground size-4 shrink-0' />
                </div>
                {usageQuery.isLoading ? (
                  <Skeleton className='h-7 w-20' />
                ) : (
                  <div className='truncate font-mono text-lg font-semibold tabular-nums'>
                    {numberFormat.format(totalRequests)}
                  </div>
                )}
                <p className='text-muted-foreground truncate text-xs tabular-nums'>
                  {t('Daily avg')}:{' '}
                  {numberFormat.format(Math.round(avgDailyRequests))}
                </p>
              </CardContent>
            </Card>

            <Card size='sm' data-card-hover='false'>
              <CardContent className='space-y-1.5'>
                <div className='flex items-center justify-between gap-2'>
                  <span className='text-muted-foreground text-xs font-medium'>
                    {t('Tokens')}
                  </span>
                  <Cpu className='text-muted-foreground size-4 shrink-0' />
                </div>
                {usageQuery.isLoading ? (
                  <Skeleton className='h-7 w-20' />
                ) : (
                  <div
                    className='truncate font-mono text-lg font-semibold tabular-nums'
                    title={numberFormat.format(totalTokens)}
                  >
                    {totalTokens >= 1_000_000
                      ? compactNumberFormat.format(totalTokens)
                      : numberFormat.format(totalTokens)}
                  </div>
                )}
                <p className='text-muted-foreground truncate text-xs tabular-nums'>
                  {t('Avg/request')}: {numberFormat.format(avgTokensPerRequest)}
                </p>
              </CardContent>
            </Card>
          </div>

          {report && (
            <div className='space-y-2 rounded-xl border p-4 text-xs'>
              <div className='grid grid-cols-2 gap-3 sm:grid-cols-4 tabular-nums'>
                <div>
                  {t('Costed requests')}
                  <strong className='block mt-1 text-base'>
                    {numberFormat.format(report.costed_count ?? 0)} /{' '}
                    {numberFormat.format(totalRequests)}
                  </strong>
                </div>
                <div>
                  {t('Matched revenue')}
                  <strong className='block mt-1 text-base'>
                    {report.costed_count
                      ? formatQuotaExact(report.costed_quota)
                      : '—'}
                  </strong>
                </div>
                <div>
                  {t('Estimated cost')}
                  <strong className='block mt-1 text-base'>
                    {marginValue(report)}
                  </strong>
                </div>
                <div>
                  {t('Estimated gross profit')}
                  <strong
                    className={cn(
                      'block mt-1 text-base',
                      report.costed_quota < report.cost_quota &&
                        'text-destructive'
                    )}
                  >
                    {marginValue(report, true)}
                  </strong>
                </div>
              </div>
              <p className='text-muted-foreground'>
                {t(
                  'Profit includes only requests with a recorded cost. Channel tests have zero revenue.'
                )}
              </p>
            </div>
          )}
          {/* Trend Chart */}
          <Card size='sm' data-card-hover='false' className='shrink-0'>
            <CardHeader className='flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between'>
              <div className='min-w-0'>
                <div className='flex items-center gap-2'>
                  <BarChart3 className='text-muted-foreground size-4' />
                  <CardTitle className='text-sm'>
                    {t('Consumption Trend')}
                  </CardTitle>
                </div>
                <CardDescription className='mt-0.5 text-xs tabular-nums'>
                  {startDate} ~ {endDate} ·{' '}
                  {effectiveGranularity === 'hour' ? t('Hourly') : t('Daily')}
                </CardDescription>
              </div>
              <div className='bg-muted/60 inline-flex flex-wrap min-h-8 w-fit items-center rounded-lg border p-0.5'>
                {METRIC_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type='button'
                    onClick={() => setMetric(option.value)}
                    className={cn(
                      'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                      metric === option.value
                        ? 'bg-background text-foreground shadow-sm'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {t(option.labelKey)}
                  </button>
                ))}
              </div>
            </CardHeader>
            <CardContent>{chartContent}</CardContent>
          </Card>

          {/* Breakdown Tabs */}
          <Tabs
            value={effectiveTab}
            onValueChange={(value) => {
              if (
                value === 'timeline' ||
                value === 'models' ||
                value === 'channels'
              ) {
                setActiveTab(value)
              }
            }}
            className='shrink-0'
          >
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <TabsList>
                <TabsTrigger value='timeline'>
                  {effectiveGranularity === 'hour'
                    ? t('Hourly Breakdown')
                    : t('Daily Breakdown')}
                </TabsTrigger>
                <TabsTrigger value='models'>
                  {t('By Model')}
                  {report ? ` (${report.models.length})` : ''}
                </TabsTrigger>
                {isTagScope && (
                  <TabsTrigger value='channels'>
                    {t('By Channel')}
                    {report?.channels ? ` (${report.channels.length})` : ''}
                  </TabsTrigger>
                )}
              </TabsList>

              {effectiveTab === 'timeline' && (
                <label className='text-muted-foreground flex cursor-pointer items-center gap-2 text-xs select-none'>
                  <Switch
                    size='sm'
                    checked={hideZeroPeriods}
                    onCheckedChange={setHideZeroPeriods}
                  />
                  <span>{t('Hide zero-usage periods')}</span>
                </label>
              )}
            </div>

            <TabsContent value='timeline' className='mt-2'>
              <div className='max-h-80 overflow-auto rounded-lg border'>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>
                        {effectiveGranularity === 'hour'
                          ? t('Time')
                          : t('Date')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('Consumption')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('Estimated cost')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('Estimated gross profit')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('Consumption share')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('Requests')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('Tokens')}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {usageQuery.isLoading
                      ? Array.from({ length: 5 }, (_, index) => (
                          <TableRow key={index}>
                            <TableCell colSpan={7}>
                              <Skeleton className='h-5 w-full' />
                            </TableCell>
                          </TableRow>
                        ))
                      : timelineRows.map((row) => {
                          const share =
                            totalQuota > 0 ? row.quota / totalQuota : 0
                          return (
                            <TableRow key={row.key}>
                              <TableCell className='font-mono text-xs tabular-nums'>
                                {row.fullLabel}
                              </TableCell>
                              <TableCell className='text-right font-mono text-xs font-medium tabular-nums'>
                                {formatQuotaExact(row.quota)}
                              </TableCell>
                              {marginCells(row)}
                              <TableCell className='text-right'>
                                <ShareBar
                                  ratio={share}
                                  label={shareFormat.format(share)}
                                />
                              </TableCell>
                              <TableCell className='text-right font-mono text-xs tabular-nums'>
                                {numberFormat.format(row.request_count)}
                              </TableCell>
                              <TableCell className='text-right font-mono text-xs tabular-nums'>
                                {numberFormat.format(row.token_used)}
                              </TableCell>
                            </TableRow>
                          )
                        })}
                  </TableBody>
                </Table>
                {!usageQuery.isLoading && timelineRows.length === 0 && (
                  <Empty className='py-8'>
                    <EmptyHeader>
                      <EmptyTitle>
                        {t('No consumption in this period')}
                      </EmptyTitle>
                    </EmptyHeader>
                  </Empty>
                )}
              </div>
            </TabsContent>

            <TabsContent value='models' className='mt-2'>
              <div className='max-h-80 overflow-auto rounded-lg border'>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('Model')}</TableHead>
                      <TableHead className='text-right'>
                        {t('Consumption')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('Estimated cost')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('Estimated gross profit')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('Consumption share')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('Requests')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('Tokens')}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {usageQuery.isLoading
                      ? Array.from({ length: 4 }, (_, index) => (
                          <TableRow key={index}>
                            <TableCell colSpan={7}>
                              <Skeleton className='h-5 w-full' />
                            </TableCell>
                          </TableRow>
                        ))
                      : (report?.models ?? []).map((item) => {
                          const share =
                            totalQuota > 0 ? item.quota / totalQuota : 0
                          return (
                            <TableRow key={item.model_name || '__unknown__'}>
                              <TableCell
                                className='max-w-60 truncate font-medium'
                                title={item.model_name}
                              >
                                {item.model_name || t('Unknown model')}
                              </TableCell>
                              <TableCell className='text-right font-mono text-xs font-medium tabular-nums'>
                                {formatQuotaExact(item.quota)}
                              </TableCell>
                              {marginCells(item)}
                              <TableCell className='text-right'>
                                <ShareBar
                                  ratio={share}
                                  label={shareFormat.format(share)}
                                />
                              </TableCell>
                              <TableCell className='text-right font-mono text-xs tabular-nums'>
                                {numberFormat.format(item.request_count)}
                              </TableCell>
                              <TableCell className='text-right font-mono text-xs tabular-nums'>
                                {numberFormat.format(item.token_used)}
                              </TableCell>
                            </TableRow>
                          )
                        })}
                  </TableBody>
                </Table>
                {!usageQuery.isLoading &&
                  (report?.models.length ?? 0) === 0 && (
                    <Empty className='py-8'>
                      <EmptyHeader>
                        <EmptyTitle>
                          {t('No consumption in this period')}
                        </EmptyTitle>
                      </EmptyHeader>
                    </Empty>
                  )}
              </div>
            </TabsContent>

            {isTagScope && (
              <TabsContent value='channels' className='mt-2'>
                <div className='max-h-80 overflow-auto rounded-lg border'>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t('Channel')}</TableHead>
                        <TableHead className='text-right'>
                          {t('Consumption')}
                        </TableHead>
                        <TableHead className='text-right'>
                          {t('Estimated cost')}
                        </TableHead>
                        <TableHead className='text-right'>
                          {t('Estimated gross profit')}
                        </TableHead>
                        <TableHead className='text-right'>
                          {t('Consumption share')}
                        </TableHead>
                        <TableHead className='text-right'>
                          {t('Requests')}
                        </TableHead>
                        <TableHead className='text-right'>
                          {t('Tokens')}
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {usageQuery.isLoading
                        ? Array.from({ length: 4 }, (_, index) => (
                            <TableRow key={index}>
                              <TableCell colSpan={7}>
                                <Skeleton className='h-5 w-full' />
                              </TableCell>
                            </TableRow>
                          ))
                        : (report?.channels ?? []).map((item) => {
                            const share =
                              totalQuota > 0 ? item.quota / totalQuota : 0
                            return (
                              <TableRow
                                key={item.channel_id}
                                className={
                                  onSelectTarget ? 'cursor-pointer' : undefined
                                }
                                onClick={() =>
                                  handleDrillDownChannel(
                                    item.channel_id,
                                    item.channel_name
                                  )
                                }
                              >
                                <TableCell className='max-w-60'>
                                  <div className='flex items-center gap-1.5'>
                                    <span className='text-muted-foreground font-mono text-xs'>
                                      #
                                      {sensitiveVisible
                                        ? item.channel_id
                                        : SENSITIVE_MASK}
                                    </span>
                                    <span
                                      className='truncate font-medium'
                                      title={
                                        sensitiveVisible
                                          ? item.channel_name
                                          : undefined
                                      }
                                    >
                                      {sensitiveVisible
                                        ? item.channel_name
                                        : SENSITIVE_MASK}
                                    </span>
                                  </div>
                                </TableCell>
                                <TableCell className='text-right font-mono text-xs font-medium tabular-nums'>
                                  {formatQuotaExact(item.quota)}
                                </TableCell>
                                {marginCells(item)}
                                <TableCell className='text-right'>
                                  <ShareBar
                                    ratio={share}
                                    label={shareFormat.format(share)}
                                  />
                                </TableCell>
                                <TableCell className='text-right font-mono text-xs tabular-nums'>
                                  {numberFormat.format(item.request_count)}
                                </TableCell>
                                <TableCell className='text-right font-mono text-xs tabular-nums'>
                                  {numberFormat.format(item.token_used)}
                                </TableCell>
                              </TableRow>
                            )
                          })}
                    </TableBody>
                  </Table>
                  {!usageQuery.isLoading &&
                    (report?.channels?.length ?? 0) === 0 && (
                      <Empty className='py-8'>
                        <EmptyHeader>
                          <EmptyTitle>
                            {t('No consumption in this period')}
                          </EmptyTitle>
                        </EmptyHeader>
                      </Empty>
                    )}
                </div>
              </TabsContent>
            )}
          </Tabs>

          <p className='text-muted-foreground shrink-0 pb-2 text-xs leading-relaxed'>
            {t(
              'Usage statistics are aggregated from hourly quota data (synced every {{minutes}} min, including unflushed traffic on this node). Minor differences from lifetime used quota may occur for async task refunds or legacy data.',
              { minutes: report?.data_export_interval_minutes ?? 5 }
            )}
          </p>
        </div>
      </SheetContent>
    </Sheet>
  )
}
