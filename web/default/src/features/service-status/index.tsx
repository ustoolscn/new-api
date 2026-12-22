/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { PublicLayout } from '@/components/layout'
import { PageTransition } from '@/components/page-transition'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useThemeCustomization } from '@/context/theme-customization-provider'
import { getResults } from '@/features/iq-test/api'
import { Coast } from '@/features/iq-test/coast'
import dayjs from '@/lib/dayjs'
import { formatCompactNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import { StatusSection } from './components/status-section'
import { StatusTimeline } from './components/status-timeline'
import { useServiceStatus } from './hooks/use-service-status'
import type { ServiceStatusGranularity, ServiceStatusSnapshot } from './types'

type HealthState = 'operational' | 'degraded' | 'outage' | 'unknown'

function getHealthState(snapshot: ServiceStatusSnapshot): HealthState {
  if (snapshot.overall.success_rate == null) return 'unknown'
  if (snapshot.overall.success_rate >= 99) return 'operational'
  if (snapshot.overall.success_rate >= 95) return 'degraded'
  return 'outage'
}

export function ServiceStatus() {
  const { t } = useTranslation()
  const { customization } = useThemeCustomization()
  const isBulls = customization.preset === 'bulls-ember'
  const search = useSearch({ from: '/service-status/' })
  const navigate = useNavigate()
  const granularity: ServiceStatusGranularity =
    search.granularity === 'day' ? 'day' : 'hour'
  const statusQuery = useServiceStatus(granularity, search.end)
  const gallery = useQuery({
    queryKey: ['iq-test'],
    queryFn: getResults,
    staleTime: 60000,
    refetchInterval: 60000,
    retry: 1,
  })
  const refreshing = statusQuery.isFetching || gallery.isFetching
  const snapshot = statusQuery.data?.data

  const updateSearch = (next: {
    granularity?: ServiceStatusGranularity
    end?: number
  }) => {
    navigate({
      to: '/service-status',
      search: (previous) => ({ ...previous, ...next }),
    })
  }

  const selectGranularity = (next: ServiceStatusGranularity) => {
    updateSearch({ granularity: next, end: undefined })
  }

  const movePeriod = (direction: 'previous' | 'next') => {
    if (!snapshot) return
    if (direction === 'previous') {
      updateSearch({ end: snapshot.start_timestamp })
      return
    }
    const duration = snapshot.end_timestamp - snapshot.start_timestamp
    updateSearch({ end: snapshot.end_timestamp + duration })
  }

  let statusContent: React.ReactNode = <ServiceStatusLoading />
  if (!statusQuery.isLoading) {
    statusContent = snapshot ? (
      <ServiceStatusContent snapshot={snapshot} />
    ) : (
      <ServiceStatusError onRetry={() => statusQuery.refetch()} />
    )
  }

  return (
    <PublicLayout showMainContainer={false}>
      <main className='pt-[3.875rem]'>
        <PageTransition className='mx-auto w-full max-w-[1440px] space-y-2 px-2.5 pb-6 sm:px-6 lg:px-8'>
          <header
            data-hairline-surface=''
            className='border-border/70 bg-card/65 relative isolate grid grid-cols-[minmax(0,1fr)_auto] items-center gap-y-1 overflow-hidden rounded-xl border px-3 py-1.5 sm:block sm:px-4 lg:flex lg:items-center lg:justify-between lg:gap-4'
          >
            {!isBulls && (
              <div className='absolute inset-0 -z-10 hidden sm:block sm:max-lg:bottom-10 lg:right-[30rem] lg:[mask-image:linear-gradient(to_left,transparent,black_5rem)] lg:max-xl:hidden'>
                <Coast />
              </div>
            )}
            <div className='flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5'>
              <h1 className='text-foreground text-lg font-semibold tracking-tight sm:text-xl'>
                {t('Service Status')}
              </h1>
              <p className='text-muted-foreground hidden truncate text-xs sm:block sm:text-sm'>
                {t(
                  'Service health based on request success rates and first-token response.'
                )}
              </p>
            </div>
            <div className='lg:bg-background/65 contents flex-wrap items-center justify-between gap-1.5 sm:mt-1 sm:flex lg:mt-0 lg:shrink-0 lg:gap-4 lg:rounded-xl lg:p-1'>
              <div className='bg-muted inline-flex w-fit rounded-lg p-0.5'>
                {(['hour', 'day'] as const).map((value) => (
                  <Button
                    key={value}
                    type='button'
                    variant={granularity === value ? 'outline' : 'ghost'}
                    size='sm'
                    className={cn(
                      'h-7 px-1.5 text-xs sm:px-3',
                      granularity === value && 'bg-background shadow-sm'
                    )}
                    onClick={() => selectGranularity(value)}
                  >
                    {value === 'hour' ? t('Hourly') : t('Daily')}
                  </Button>
                ))}
              </div>

              <div className='col-span-full flex items-center justify-between gap-0.5 sm:gap-2'>
                <Button
                  type='button'
                  variant='outline'
                  size='icon-sm'
                  aria-label={t('Previous period')}
                  onClick={() => movePeriod('previous')}
                  disabled={!snapshot}
                >
                  <ChevronLeft />
                </Button>
                <div className='text-center text-[11px] tabular-nums sm:min-w-48 sm:text-sm'>
                  {snapshot ? formatPeriodRange(snapshot) : '—'}
                </div>
                <Button
                  type='button'
                  variant='outline'
                  size='icon-sm'
                  aria-label={t('Next period')}
                  onClick={() => movePeriod('next')}
                  disabled={!snapshot || snapshot.is_current_period}
                >
                  <ChevronRight />
                </Button>
                <Button
                  type='button'
                  variant='ghost'
                  size='icon-sm'
                  aria-label={t('Refresh')}
                  onClick={() => {
                    void statusQuery.refetch()
                    void gallery.refetch()
                  }}
                  disabled={refreshing}
                >
                  <RefreshCw className={cn(refreshing && 'animate-spin')} />
                </Button>
              </div>
            </div>
          </header>
          {statusContent}
          {!statusQuery.isLoading && (
            <StatusSection
              snapshot={snapshot}
              results={gallery.data}
              failed={gallery.isError}
            />
          )}
          {snapshot && (
            <p className='text-muted-foreground text-center text-xs'>
              {t('Updated every minute')} ·{' '}
              {dayjs.unix(snapshot.generated_at).format('YYYY-MM-DD HH:mm:ss')}
            </p>
          )}
        </PageTransition>
      </main>
    </PublicLayout>
  )
}

function ServiceStatusContent(props: { snapshot: ServiceStatusSnapshot }) {
  const { t } = useTranslation()
  const health = getHealthState(props.snapshot)
  const statusConfig = {
    operational: {
      icon: CheckCircle2,
      title: t('All systems operational'),
      description: t('All requests are being processed normally.'),
      className: 'text-emerald-600 dark:text-emerald-400',
      panelClassName:
        'border-emerald-200/70 bg-emerald-50/70 dark:border-emerald-900 dark:bg-emerald-950/30',
    },
    degraded: {
      icon: Activity,
      title: t('Degraded performance recently'),
      description: t('Some requests failed during this period.'),
      className: 'text-amber-600 dark:text-amber-400',
      panelClassName:
        'border-amber-200/70 bg-amber-50/70 dark:border-amber-900 dark:bg-amber-950/30',
    },
    outage: {
      icon: AlertTriangle,
      title: t('Significant outages detected'),
      description: t('Request failures are affecting service availability.'),
      className: 'text-rose-600 dark:text-rose-400',
      panelClassName:
        'border-rose-200/70 bg-rose-50/70 dark:border-rose-900 dark:bg-rose-950/30',
    },
    unknown: {
      icon: Activity,
      title: t('No request data in this period'),
      description: t('No request data is available for this period.'),
      className: 'text-muted-foreground',
      panelClassName: 'bg-muted/40',
    },
  } satisfies Record<
    HealthState,
    {
      icon: typeof Activity
      title: string
      description: string
      className: string
      panelClassName: string
    }
  >
  const currentStatus = statusConfig[health]
  const StatusIcon = currentStatus.icon

  return (
    <section
      data-cinematic-card='panel'
      data-cinematic-status-banner={health}
      className={cn(
        'space-y-1.5 overflow-hidden rounded-xl border px-3 py-2 sm:px-4',
        currentStatus.panelClassName
      )}
    >
      <div className='grid items-center gap-1.5 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]'>
        <div className='flex items-center gap-2.5'>
          <StatusIcon
            className={cn('size-5 shrink-0', currentStatus.className)}
          />
          <div>
            <h2 className='text-base font-semibold'>{currentStatus.title}</h2>
            <p className='text-muted-foreground text-xs'>
              {currentStatus.description}
            </p>
          </div>
        </div>
        <dl
          className={cn(
            'grid grid-cols-2 gap-y-2 lg:border-l',
            props.snapshot.show_cache_hit_rate
              ? 'sm:grid-cols-5 sm:divide-x'
              : 'min-[335px]:grid-cols-[1fr_1fr_1.4fr_1fr] min-[335px]:divide-x'
          )}
        >
          <StatusSummaryMetric
            label={t('Requests')}
            value={formatCompactNumber(props.snapshot.overall.request_count)}
          />
          <StatusSummaryMetric
            label={t('Success rate')}
            value={
              props.snapshot.overall.success_rate == null
                ? t('No data')
                : `${props.snapshot.overall.success_rate.toFixed(2)}%`
            }
          />
          <StatusSummaryMetric
            label={t('P50 first-token response')}
            value={formatTtft(
              props.snapshot.overall.p50_ttft_ms ??
                props.snapshot.overall.p75_ttft_ms ??
                null,
              t('No data')
            )}
          />
          {props.snapshot.show_cache_hit_rate && (
            <StatusSummaryMetric
              label={t('Cache hit rate P10')}
              value={
                props.snapshot.overall.cache_hit_rate == null
                  ? t('No data')
                  : `${props.snapshot.overall.cache_hit_rate.toFixed(2)}%`
              }
            />
          )}
          <StatusSummaryMetric
            label={t('Active groups')}
            value={props.snapshot.groups_total.toLocaleString()}
          />
        </dl>
      </div>
      <StatusTimeline
        periods={props.snapshot.periods}
        series={props.snapshot.overall.series}
        showCacheHitRate={props.snapshot.show_cache_hit_rate}
      />
    </section>
  )
}

function StatusSummaryMetric(props: { label: string; value: string }) {
  return (
    <div className='flex flex-col-reverse justify-end px-1 min-[335px]:text-center sm:px-3'>
      <dt className='text-muted-foreground text-[11px] sm:text-xs'>
        {props.label}
      </dt>
      <dd className='text-sm font-semibold tabular-nums sm:text-lg'>
        {props.value}
      </dd>
    </div>
  )
}

function ServiceStatusLoading() {
  return (
    <div className='space-y-2'>
      <Skeleton className='h-36 rounded-xl lg:h-24' />
      <div className='grid gap-1'>
        {Array.from({ length: 8 }, (_, index) => (
          <Skeleton key={index} className='h-14 rounded-lg md:h-11' />
        ))}
      </div>
    </div>
  )
}

function formatTtft(value: number | null, noDataLabel: string): string {
  return value == null ? noDataLabel : `${value.toLocaleString()} ms`
}

function ServiceStatusError(props: { onRetry: () => void }) {
  const { t } = useTranslation()
  return (
    <div className='bg-card rounded-xl border border-dashed px-6 py-14 text-center'>
      <AlertTriangle className='text-muted-foreground mx-auto size-7' />
      <h2 className='mt-4 text-base font-semibold'>
        {t('Unable to load service status')}
      </h2>
      <Button className='mt-5' variant='outline' onClick={props.onRetry}>
        {t('Retry')}
      </Button>
    </div>
  )
}

function formatPeriodRange(snapshot: ServiceStatusSnapshot): string {
  const format = snapshot.granularity === 'hour' ? 'MM-DD HH:mm' : 'YYYY-MM-DD'
  return `${dayjs.unix(snapshot.start_timestamp).format(format)} – ${dayjs
    .unix(snapshot.end_timestamp)
    .format(format)}`
}
