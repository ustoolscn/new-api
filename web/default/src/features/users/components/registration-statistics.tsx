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
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { BarChart3, RefreshCw, UserPlus } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts'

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
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import dayjs from '@/lib/dayjs'
import { cn } from '@/lib/utils'

import { getUserRegistrationStatistics } from '../api'
import type { UserRegistrationStatsGranularity } from '../types'

type RangePreset = 7 | 30 | 90

const DATE_FORMAT = 'YYYY-MM-DD'
const RANGE_PRESETS: Array<{ days: RangePreset; labelKey: string }> = [
  { days: 7, labelKey: 'Last 7 Days' },
  { days: 30, labelKey: 'Last 30 Days' },
  { days: 90, labelKey: 'Last 90 Days' },
]
const GRANULARITY_OPTIONS: Array<{
  value: UserRegistrationStatsGranularity
  labelKey: string
}> = [
  { value: 'day', labelKey: 'Daily' },
  { value: 'month', labelKey: 'Monthly' },
  { value: 'year', labelKey: 'Yearly' },
]

function getPresetRange(days: RangePreset) {
  const end = dayjs()
  return {
    start: end.subtract(days - 1, 'day').format(DATE_FORMAT),
    end: end.format(DATE_FORMAT),
  }
}

export function RegistrationStatistics({ compact = false }: { compact?: boolean } = {}) {
  const { t } = useTranslation()
  const initialRange = getPresetRange(30)
  const [startDate, setStartDate] = useState(initialRange.start)
  const [endDate, setEndDate] = useState(initialRange.end)
  const [activePreset, setActivePreset] = useState<RangePreset | null>(30)
  const [granularity, setGranularity] =
    useState<UserRegistrationStatsGranularity>('day')

  const startTimestamp = dayjs(startDate).startOf('day').unix()
  const endTimestamp = dayjs(endDate).add(1, 'day').startOf('day').unix()
  const rangeValid =
    Number.isFinite(startTimestamp) &&
    Number.isFinite(endTimestamp) &&
    endTimestamp > startTimestamp

  const statisticsQuery = useQuery({
    queryKey: [
      'user-registration-statistics',
      startTimestamp,
      endTimestamp,
      granularity,
    ],
    queryFn: async () => {
      const response = await getUserRegistrationStatistics({
        start_timestamp: startTimestamp,
        end_timestamp: endTimestamp,
        granularity,
      })
      if (!response.success || !response.data) {
        throw new Error(
          response.message || t('Failed to load registration statistics')
        )
      }
      return response.data
    },
    enabled: rangeValid,
    placeholderData: keepPreviousData,
  })

  const chartConfig = useMemo(
    () =>
      ({
        registration_count: {
          label: t('New registrations'),
          color: 'var(--chart-1)',
        },
      }) satisfies ChartConfig,
    [t]
  )

  const applyPreset = (days: RangePreset) => {
    const range = getPresetRange(days)
    setStartDate(range.start)
    setEndDate(range.end)
    setActivePreset(days)
  }

  const items = statisticsQuery.data?.items ?? []
  const totalRegistrations = statisticsQuery.data?.total_registrations ?? 0

  const chartHeightClass = compact ? 'h-[108px]' : 'h-80'
  const chartInitialHeight = compact ? 108 : 320

  let chartContent: ReactNode
  if (statisticsQuery.isLoading) {
    chartContent = <Skeleton className={cn(chartHeightClass, 'w-full')} />
  } else if (statisticsQuery.isError) {
    chartContent = (
      <div
        className={cn(
          'text-destructive flex items-center justify-center rounded-lg border border-dashed text-xs',
          chartHeightClass
        )}
      >
        {statisticsQuery.error.message}
      </div>
    )
  } else if (totalRegistrations === 0) {
    chartContent = (
      <div
        className={cn(
          'text-muted-foreground flex items-center justify-center rounded-lg border border-dashed text-xs',
          chartHeightClass
        )}
      >
        {t('No registration data')}
      </div>
    )
  } else {
    chartContent = (
      <ChartContainer
        config={chartConfig}
        className={cn('aspect-auto w-full', chartHeightClass)}
        initialDimension={{ width: compact ? 560 : 800, height: chartInitialHeight }}
      >
        <BarChart
          data={items}
          margin={compact ? { top: 4, right: 4, left: 0, bottom: 0 } : { top: 8, right: 8, left: 8 }}
        >
          <CartesianGrid vertical={false} strokeDasharray='3 3' opacity={0.45} />
          <XAxis
            dataKey='bucket_label'
            tickLine={false}
            axisLine={false}
            tickMargin={compact ? 4 : 8}
            minTickGap={compact ? 22 : 16}
            fontSize={compact ? 10 : 12}
          />
          <YAxis
            allowDecimals={false}
            tickLine={false}
            axisLine={false}
            tickMargin={compact ? 4 : 8}
            width={compact ? 28 : 44}
            fontSize={compact ? 10 : 12}
          />
          <ChartTooltip cursor={false} content={<ChartTooltipContent />} />
          <Bar
            dataKey='registration_count'
            fill='var(--color-registration_count)'
            radius={[3, 3, 0, 0]}
            maxBarSize={compact ? 14 : 36}
          />
        </BarChart>
      </ChartContainer>
    )
  }

  if (compact) {
    return (
      <section
        data-hairline-surface=''
        className='border-border/70 bg-card/70 flex flex-col overflow-hidden rounded-xl border'
      >
        <div className='border-border/60 flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2'>
          <div className='flex items-center gap-2'>
            <UserPlus className='text-primary size-3.5 shrink-0' />
            <span className='text-xs font-semibold'>
              {t('Registration Trend')}
            </span>
            {statisticsQuery.isLoading ? (
              <Skeleton className='h-4 w-10' />
            ) : (
              <span className='text-primary font-mono text-xs font-semibold tabular-nums'>
                +{totalRegistrations.toLocaleString()}
              </span>
            )}
          </div>

          <div className='flex items-center gap-1.5'>
            <div className='bg-muted/60 inline-flex items-center rounded-md border p-0.5'>
              {RANGE_PRESETS.map((preset) => (
                <button
                  key={preset.days}
                  type='button'
                  onClick={() => applyPreset(preset.days)}
                  className={cn(
                    'rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors',
                    activePreset === preset.days
                      ? 'bg-background text-foreground shadow-2xs'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {t(preset.labelKey)}
                </button>
              ))}
            </div>

            <Button
              type='button'
              size='icon-sm'
              variant='ghost'
              className='text-muted-foreground hover:text-foreground size-6'
              aria-label={t('Refresh')}
              disabled={!rangeValid || statisticsQuery.isFetching}
              onClick={() => statisticsQuery.refetch()}
            >
              <RefreshCw
                className={cn(
                  'size-3',
                  statisticsQuery.isFetching && 'animate-spin'
                )}
              />
            </Button>
          </div>
        </div>

        <div className='px-3 py-2'>{chartContent}</div>
      </section>
    )
  }

  return (
    <div className='space-y-4 pb-4'>
      <Card>
        <CardHeader>
          <CardTitle>{t('Registration Statistics')}</CardTitle>
          <CardDescription>
            {t('Track new user registrations by time period')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className='grid gap-4 lg:grid-cols-[180px_180px_1fr_180px_auto] lg:items-end'>
            <div className='space-y-2'>
              <Label htmlFor='registration-stats-start-date'>
                {t('Start Date')}
              </Label>
              <Input
                id='registration-stats-start-date'
                type='date'
                required
                value={startDate}
                onChange={(event) => {
                  setStartDate(event.target.value)
                  setActivePreset(null)
                }}
              />
            </div>
            <div className='space-y-2'>
              <Label htmlFor='registration-stats-end-date'>
                {t('End Date')}
              </Label>
              <Input
                id='registration-stats-end-date'
                type='date'
                required
                value={endDate}
                onChange={(event) => {
                  setEndDate(event.target.value)
                  setActivePreset(null)
                }}
              />
            </div>
            <div className='flex flex-wrap gap-2'>
              {RANGE_PRESETS.map((preset) => (
                <Button
                  key={preset.days}
                  type='button'
                  variant={activePreset === preset.days ? 'default' : 'outline'}
                  onClick={() => applyPreset(preset.days)}
                >
                  {t(preset.labelKey)}
                </Button>
              ))}
            </div>
            <div className='space-y-2'>
              <Label>{t('Granularity')}</Label>
              <Select
                items={GRANULARITY_OPTIONS.map((option) => ({
                  value: option.value,
                  label: t(option.labelKey),
                }))}
                value={granularity}
                onValueChange={(value) =>
                  value &&
                  setGranularity(value as UserRegistrationStatsGranularity)
                }
              >
                <SelectTrigger>
                  <SelectValue placeholder={t('Granularity')} />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    {GRANULARITY_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {t(option.labelKey)}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
            <Button
              type='button'
              variant='outline'
              disabled={!rangeValid || statisticsQuery.isFetching}
              onClick={() => statisticsQuery.refetch()}
            >
              <RefreshCw
                className={cn(
                  'size-4',
                  statisticsQuery.isFetching && 'animate-spin'
                )}
              />
              {t('Refresh')}
            </Button>
          </div>
          {!rangeValid ? (
            <p className='text-destructive mt-3 text-sm'>
              {t('End date must not be before start date')}
            </p>
          ) : null}
        </CardContent>
      </Card>

      <div className='grid gap-4 lg:grid-cols-[240px_1fr]'>
        <Card size='sm'>
          <CardContent className='flex min-h-32 flex-col justify-between gap-4'>
            <div className='flex items-center justify-between gap-3'>
              <span className='text-muted-foreground text-sm font-medium'>
                {t('Total registrations')}
              </span>
              <UserPlus className='size-5 text-blue-600' />
            </div>
            <div>
              {statisticsQuery.isLoading ? (
                <Skeleton className='h-9 w-24' />
              ) : (
                <div className='font-mono text-3xl font-semibold tabular-nums'>
                  {totalRegistrations.toLocaleString()}
                </div>
              )}
              <p className='text-muted-foreground mt-1 text-xs'>
                {t('Total registrations in the selected range')}
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className='flex items-center gap-2'>
              <BarChart3 className='text-muted-foreground size-5' />
              <CardTitle>{t('Registration Trend')}</CardTitle>
            </div>
            <CardDescription>
              {t('Registration count by selected granularity')}
            </CardDescription>
          </CardHeader>
          <CardContent>{chartContent}</CardContent>
        </Card>
      </div>
    </div>
  )
}
