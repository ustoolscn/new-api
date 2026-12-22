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
  AlertCircle,
  ArrowDownUp,
  CircleCheck,
  Clock,
  Gauge,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Timer,
  type LucideIcon,
} from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { IconBadge, type IconBadgeTone } from '@/components/ui/icon-badge'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useIsMobile } from '@/hooks/use-mobile'
import dayjs from '@/lib/dayjs'
import { formatTrafficSize } from '@/lib/format'
import { ROLE } from '@/lib/roles'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { getMonitorReport, getNodeResources, measureRoundTrip } from './api'
import {
  latency,
  perSecond,
  trendData,
  type Metrics,
  type Report,
  type Scope,
  type Timing,
} from './metrics'
import { ResourcePanel } from './resource-panel'
import { Trend } from './trend'

function Metric({
  icon: Icon,
  tone,
  label,
  value,
  valueClassName,
  detail,
}: {
  icon: LucideIcon
  tone: IconBadgeTone
  label: string
  value: string
  valueClassName?: string
  detail: ReactNode
}) {
  return (
    <Card
      data-card-hover='false'
      data-cinematic-card='panel'
      className='min-w-0 gap-3 py-4'
    >
      <CardHeader className='flex flex-row items-center justify-between gap-2 px-4'>
        <span className='text-muted-foreground truncate text-xs font-medium'>
          {label}
        </span>
        <IconBadge tone={tone} size='sm'>
          <Icon />
        </IconBadge>
      </CardHeader>
      <CardContent className='space-y-1.5 px-4 tabular-nums'>
        <div
          className={cn(
            'font-mono text-2xl leading-tight font-semibold tracking-tight [overflow-wrap:anywhere]',
            valueClassName
          )}
        >
          {value}
        </div>
        <div className='text-muted-foreground text-xs'>{detail}</div>
      </CardContent>
    </Card>
  )
}

function ErrorSources({ stats }: { stats: Metrics }) {
  const { t } = useTranslation()
  const parts = [
    {
      name: t('Client side'),
      value: stats.client,
      barColor: 'bg-chart-2',
      dotColor: 'bg-chart-2',
    },
    {
      name: t('Upstream'),
      value: stats.upstream,
      barColor: 'bg-destructive',
      dotColor: 'bg-destructive',
    },
    {
      name: t('Gateway'),
      value: stats.gateway,
      barColor: 'bg-warning',
      dotColor: 'bg-warning',
    },
    {
      name: t('Unknown source'),
      value: stats.unknown,
      barColor: 'bg-muted-foreground/50',
      dotColor: 'bg-muted-foreground/50',
    },
  ]

  const hasErrors = stats.errors > 0
  const errorRate =
    stats.requests > 0 ? (100 * stats.errors) / stats.requests : 0

  return (
    <Card
      data-card-hover='false'
      data-cinematic-card='panel'
      className='flex min-w-0 flex-col gap-0 py-0'
    >
      <CardHeader className='flex flex-row items-center justify-between gap-2 border-b px-4 py-3.5 sm:px-5'>
        <div className='flex items-center gap-2'>
          <IconBadge tone={hasErrors ? 'destructive' : 'success'} size='sm'>
            {hasErrors ? <ShieldAlert /> : <ShieldCheck />}
          </IconBadge>
          <CardTitle className='text-sm font-semibold sm:text-base'>
            {t('Failure source')}
          </CardTitle>
        </div>
        {hasErrors ? (
          <Badge variant='destructive' className='font-mono text-[11px]'>
            {errorRate.toFixed(2)}%
          </Badge>
        ) : (
          <Badge
            variant='outline'
            className='border-success/30 bg-success/10 text-success text-[11px]'
          >
            {t('Healthy')}
          </Badge>
        )}
      </CardHeader>

      <CardContent className='flex flex-1 flex-col gap-4 p-4 sm:p-5'>
        <div className='flex items-baseline justify-between gap-2 tabular-nums'>
          <strong
            className={cn(
              'font-mono text-2xl font-semibold tracking-tight',
              hasErrors ? 'text-foreground' : 'text-success'
            )}
          >
            {stats.errors.toLocaleString()}
          </strong>
          <span className='text-muted-foreground text-xs'>
            {t('Errors')} / {stats.requests.toLocaleString()}
          </span>
        </div>

        <div
          className={cn(
            'flex h-2.5 gap-0.5 overflow-hidden rounded-full',
            hasErrors ? 'bg-muted' : 'bg-success/15'
          )}
          aria-hidden
        >
          {hasErrors ? (
            parts
              .filter((part) => part.value > 0)
              .map((part) => (
                <span
                  key={part.name}
                  className={cn(
                    'first:rounded-l-full last:rounded-r-full',
                    part.barColor
                  )}
                  style={{
                    width: `${(100 * part.value) / Math.max(1, stats.errors)}%`,
                  }}
                />
              ))
          ) : (
            <span className='bg-success/45 h-full w-full rounded-full' />
          )}
        </div>

        <dl className='space-y-3 text-xs'>
          {parts.map((part) => {
            const pct = hasErrors ? (100 * part.value) / stats.errors : 0
            return (
              <div key={part.name} className='space-y-1.5'>
                <div className='flex items-center justify-between gap-2'>
                  <dt className='text-muted-foreground flex items-center gap-2'>
                    <span
                      className={cn('size-2 rounded-full', part.dotColor)}
                    />
                    <span>{part.name}</span>
                  </dt>
                  <dd className='flex items-baseline gap-2 font-mono tabular-nums'>
                    <span className='text-foreground font-semibold'>
                      {part.value.toLocaleString()}
                    </span>
                    <span className='text-muted-foreground w-11 text-right text-[11px]'>
                      {hasErrors ? `${pct.toFixed(1)}%` : '0%'}
                    </span>
                  </dd>
                </div>
                <div className='bg-muted h-1 overflow-hidden rounded-full'>
                  <div
                    className={cn('h-full rounded-full', part.barColor)}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            )
          })}
        </dl>

        <div className='grid grid-cols-3 gap-2 border-t pt-3.5 text-xs tabular-nums'>
          <div className='bg-muted/40 rounded-lg px-2.5 py-2'>
            <div className='text-muted-foreground text-[11px]'>HTTP 4xx</div>
            <div className='text-foreground mt-0.5 font-mono font-semibold'>
              {stats.http_4xx.toLocaleString()}
            </div>
          </div>
          <div className='bg-muted/40 rounded-lg px-2.5 py-2'>
            <div className='text-muted-foreground text-[11px]'>HTTP 5xx</div>
            <div
              className={cn(
                'mt-0.5 font-mono font-semibold',
                stats.http_5xx > 0 ? 'text-destructive' : 'text-foreground'
              )}
            >
              {stats.http_5xx.toLocaleString()}
            </div>
          </div>
          <div className='bg-muted/40 rounded-lg px-2.5 py-2'>
            <div className='text-muted-foreground text-[11px]'>HTTP 499</div>
            <div className='text-foreground mt-0.5 font-mono font-semibold'>
              {stats.status_499.toLocaleString()}
            </div>
          </div>
        </div>

        <p className='text-muted-foreground mt-auto text-xs leading-relaxed'>
          {t(
            'Includes failed streams after HTTP 200. A 499 alone does not identify the source.'
          )}
        </p>
      </CardContent>
    </Card>
  )
}

const ranks = ['p50', 'p75', 'p90'] as const

function LatencySummary({
  stats,
  timings,
  labels,
  selected,
  onSelect,
}: {
  stats: Metrics
  timings: Timing[]
  labels: Record<Timing, string>
  selected: Timing
  onSelect: (timing: Timing) => void
}) {
  const { t } = useTranslation()
  const mobile = useIsMobile()

  if (mobile) {
    return (
      <div className='space-y-2 tabular-nums'>
        {timings.map((key) => {
          const metric = stats[key]
          const active = key === selected
          return (
            <button
              key={key}
              type='button'
              onClick={() => onSelect(key)}
              className={cn(
                'w-full rounded-lg border p-3 text-left transition-colors',
                active
                  ? 'border-primary/40 bg-primary/5'
                  : 'border-border/60 bg-muted/20 hover:bg-muted/40'
              )}
            >
              <div className='flex flex-wrap items-baseline justify-between gap-x-2'>
                <span className='inline-flex items-center gap-1.5 text-sm font-medium'>
                  <span
                    className={cn(
                      'size-1.5 rounded-full',
                      active ? 'bg-primary' : 'bg-muted-foreground/40'
                    )}
                    aria-hidden
                  />
                  {labels[key]}
                </span>
                <span className='text-muted-foreground font-mono text-xs'>
                  {t('Samples')} · {metric?.samples.toLocaleString() ?? '—'}
                </span>
              </div>
              <dl className='mt-2.5 grid grid-cols-3 gap-2'>
                {ranks.map((rank) => (
                  <div key={rank}>
                    <dt className='text-muted-foreground text-[11px]'>
                      {rank.toUpperCase()}
                    </dt>
                    <dd className='font-mono text-xs font-semibold'>
                      {latency(metric?.[rank])}
                    </dd>
                  </div>
                ))}
              </dl>
            </button>
          )
        })}
      </div>
    )
  }

  return (
    <div className='overflow-hidden rounded-lg border'>
      <Table>
        <TableHeader>
          <TableRow className='bg-muted/35 hover:bg-muted/35'>
            <TableHead className='pl-3 text-xs'>{t('Latency')}</TableHead>
            <TableHead className='text-right text-xs'>{t('Samples')}</TableHead>
            {ranks.map((rank) => (
              <TableHead className='text-right text-xs last:pr-3' key={rank}>
                {rank.toUpperCase()}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {timings.map((key) => {
            const metric = stats[key]
            const active = key === selected
            return (
              <TableRow
                key={key}
                onClick={() => onSelect(key)}
                className={cn(
                  'cursor-pointer text-right tabular-nums',
                  active && 'bg-primary/5 hover:bg-primary/8'
                )}
              >
                <TableCell className='pl-3 text-left font-medium'>
                  <span className='inline-flex items-center gap-2'>
                    <span
                      className={cn(
                        'size-1.5 shrink-0 rounded-full transition-colors',
                        active ? 'bg-primary' : 'bg-muted-foreground/30'
                      )}
                      aria-hidden
                    />
                    {labels[key]}
                  </span>
                </TableCell>
                <TableCell className='text-muted-foreground font-mono text-xs'>
                  {metric?.samples.toLocaleString() ?? '—'}
                </TableCell>
                {ranks.map((rank) => (
                  <TableCell
                    key={rank}
                    className={cn(
                      'font-mono text-xs last:pr-3',
                      rank === 'p50'
                        ? 'text-foreground font-semibold'
                        : 'text-muted-foreground'
                    )}
                  >
                    {latency(metric?.[rank])}
                  </TableCell>
                ))}
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}

function MonitorContent({
  report,
  scope,
  setScope,
  selected,
  setSelected,
}: {
  report: Report
  scope: Scope
  setScope: (scope: Scope) => void
  selected: Timing
  setSelected: (timing: Timing) => void
}) {
  const { t } = useTranslation()
  const scopes = {
    all: t('All requests'),
    relay: t('Model API'),
    api: t('Management API'),
    web: t('Web pages and assets'),
  }
  const labels = {
    duration: t('Total response time'),
    first_byte: t('First byte'),
    ttft: `${t('First token')} (TTFT)`,
  }
  const timings: Timing[] =
    scope === 'all' || scope === 'relay'
      ? ['duration', 'first_byte', 'ttft']
      : ['duration', 'first_byte']
  const timing = timings.includes(selected) ? selected : 'duration'
  const stats = report.summary[scope]
  const seconds = report.summary.seconds
  const data = trendData(report.trend, scope, timing)
  const successRate = stats.requests
    ? (100 * (stats.requests - stats.errors)) / stats.requests
    : null
  const success = successRate != null ? `${successRate.toFixed(2)}%` : '—'

  let successTone: IconBadgeTone = 'success'
  let successValueClass: string | undefined
  if (successRate != null) {
    if (successRate < 95) {
      successTone = 'destructive'
      successValueClass = 'text-destructive'
    } else if (successRate < 99) {
      successTone = 'warning'
      successValueClass = 'text-warning'
    } else {
      successTone = 'success'
      successValueClass = 'text-success'
    }
  }

  const avgRps = perSecond(stats.requests, seconds).toLocaleString(undefined, {
    maximumFractionDigits: 3,
  })
  const avgThroughput = `${formatTrafficSize(perSecond(stats.in_bytes + stats.out_bytes, seconds))}/s`

  return (
    <div className='space-y-4'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <Tabs
          value={scope}
          onValueChange={(value) => setScope(value as Scope)}
          className='min-w-0 max-md:w-full'
        >
          <TabsList
            aria-label={t('Request type')}
            className='max-w-full flex-wrap group-data-horizontal/tabs:h-auto max-md:grid max-md:w-full max-md:grid-cols-2 max-md:gap-1'
          >
            {Object.entries(scopes).map(([key, label]) => (
              <TabsTrigger
                key={key}
                value={key}
                className='min-h-7 px-3 max-md:min-h-9 max-md:whitespace-normal md:flex-auto'
              >
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>

        <div className='flex flex-wrap items-center gap-2 text-xs tabular-nums'>
          <span className='bg-muted/50 border-border/60 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1'>
            <span
              className={cn(
                'size-1.5 rounded-full',
                report.active > 0
                  ? 'bg-success animate-pulse'
                  : 'bg-muted-foreground/40'
              )}
              aria-hidden
            />
            <span className='text-muted-foreground'>
              {t('In-flight requests')}
            </span>
            <strong className='text-foreground font-mono font-semibold'>
              {report.active}
            </strong>
          </span>
          <span className='bg-muted/50 border-border/60 text-muted-foreground inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1'>
            <Activity className='size-3' aria-hidden />
            <span>{t('Reporting nodes')}</span>
            <strong className='text-foreground font-mono font-semibold'>
              {report.nodes}
            </strong>
          </span>
          <span className='text-muted-foreground inline-flex items-center gap-1 font-mono text-[11px]'>
            <Clock className='size-3 shrink-0' aria-hidden />
            <span>
              {dayjs.unix(report.summary.start).format('MM-DD HH:mm:ss')} –{' '}
              {dayjs.unix(report.as_of).format('HH:mm:ss')}
            </span>
          </span>
        </div>
      </div>

      <div className='grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 xl:grid-cols-4'>
        <Metric
          icon={Gauge}
          tone='chart-1'
          label={t('Requests per second')}
          value={avgRps}
          detail={
            <span className='inline-flex items-center gap-1.5'>
              <span>{t('Requests')}</span>
              <span className='text-foreground font-mono font-medium'>
                {stats.requests.toLocaleString()}
              </span>
            </span>
          }
        />
        <Metric
          icon={CircleCheck}
          tone={successTone}
          label={t('Success rate')}
          value={success}
          valueClassName={successValueClass}
          detail={
            <span className='inline-flex items-center gap-1.5'>
              <span>{t('Errors')}</span>
              <span
                className={cn(
                  'font-mono font-medium',
                  stats.errors > 0 ? 'text-destructive' : 'text-foreground'
                )}
              >
                {stats.errors.toLocaleString()}
              </span>
            </span>
          }
        />
        <Metric
          icon={Timer}
          tone='chart-3'
          label={`${t('Total response time')} · P90`}
          value={latency(stats.duration?.p90)}
          detail={
            <span className='flex flex-wrap items-center gap-x-3 gap-y-1'>
              <span>
                P50{' '}
                <span className='text-foreground font-mono font-medium'>
                  {latency(stats.duration?.p50)}
                </span>
              </span>
              <span>
                P75{' '}
                <span className='text-foreground font-mono font-medium'>
                  {latency(stats.duration?.p75)}
                </span>
              </span>
            </span>
          }
        />
        <Metric
          icon={ArrowDownUp}
          tone='chart-2'
          label={t('Gateway throughput')}
          value={avgThroughput}
          detail={
            <span className='flex flex-wrap items-center gap-x-3 gap-y-1 font-mono'>
              <span className='inline-flex items-center gap-1'>
                <span className='text-chart-2 font-sans font-semibold'>↑</span>
                <span className='text-foreground font-medium'>
                  {formatTrafficSize(stats.in_bytes)}
                </span>
              </span>
              <span className='inline-flex items-center gap-1'>
                <span className='text-chart-3 font-sans font-semibold'>↓</span>
                <span className='text-foreground font-medium'>
                  {formatTrafficSize(stats.out_bytes)}
                </span>
              </span>
            </span>
          }
        />
      </div>

      <div className='grid min-w-0 gap-4 xl:grid-cols-3'>
        <Card
          data-card-hover='false'
          data-cinematic-card='panel'
          className='min-w-0 gap-0 py-0 xl:col-span-2'
        >
          <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-2 border-b px-4 py-3.5 sm:px-5'>
            <div className='flex items-center gap-2'>
              <IconBadge tone='chart-3' size='sm'>
                <Timer />
              </IconBadge>
              <CardTitle className='text-sm font-semibold sm:text-base'>
                {t('Latency trend')}
              </CardTitle>
            </div>
            <Select
              value={timing}
              onValueChange={(value) => value && setSelected(value as Timing)}
            >
              <SelectTrigger
                size='sm'
                className='h-8 w-fit text-xs'
                aria-label={t('Latency metric')}
              >
                <SelectValue>{labels[timing]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {timings.map((key) => (
                    <SelectItem key={key} value={key}>
                      {labels[key]}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </CardHeader>
          <CardContent className='space-y-4 p-4 sm:p-5'>
            <Trend series='latency' data={data} />
            <LatencySummary
              stats={stats}
              timings={timings}
              labels={labels}
              selected={timing}
              onSelect={setSelected}
            />
            <p className='text-muted-foreground text-xs'>
              {t(
                'Latency estimates use successful requests. First token measures streaming model requests only.'
              )}
            </p>
          </CardContent>
        </Card>
        <ErrorSources stats={stats} />
      </div>

      <div className='grid gap-4 lg:grid-cols-2'>
        <Card
          data-card-hover='false'
          data-cinematic-card='panel'
          className='min-w-0 gap-0 py-0'
        >
          <CardHeader className='flex flex-row items-center justify-between gap-2 border-b px-4 py-3.5 sm:px-5'>
            <div className='flex items-center gap-2'>
              <IconBadge tone='chart-1' size='sm'>
                <Gauge />
              </IconBadge>
              <CardTitle className='text-sm font-semibold sm:text-base'>
                {t('Request rate')}
              </CardTitle>
            </div>
            <span className='text-muted-foreground font-mono text-xs tabular-nums'>
              {avgRps} /s
            </span>
          </CardHeader>
          <CardContent className='p-4 sm:p-5'>
            <Trend data={data} series='rate' />
          </CardContent>
        </Card>

        <Card
          data-card-hover='false'
          data-cinematic-card='panel'
          className='min-w-0 gap-0 py-0'
        >
          <CardHeader className='flex flex-row items-center justify-between gap-2 border-b px-4 py-3.5 sm:px-5'>
            <div className='flex items-center gap-2'>
              <IconBadge tone='chart-2' size='sm'>
                <ArrowDownUp />
              </IconBadge>
              <CardTitle className='text-sm font-semibold sm:text-base'>
                {t('Gateway throughput')}
              </CardTitle>
            </div>
            <span className='text-muted-foreground font-mono text-xs tabular-nums'>
              {avgThroughput}
            </span>
          </CardHeader>
          <CardContent className='p-4 sm:p-5'>
            <Trend data={data} series='traffic' />
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

function ResourceSkeleton() {
  return (
    <Card data-card-hover='false' className='mb-6 gap-0 py-0'>
      <div className='flex items-center justify-between border-b px-4 py-3.5 sm:px-5'>
        <Skeleton className='h-5 w-44' />
        <Skeleton className='h-8 w-28' />
      </div>
      <div className='grid gap-6 p-4 sm:p-5 lg:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)]'>
        <div className='space-y-4'>
          <Skeleton className='h-8 w-full' />
          <Skeleton className='h-8 w-full' />
          <Skeleton className='h-8 w-full' />
          <Skeleton className='h-10 w-full rounded-lg' />
        </div>
        <Skeleton className='h-52 w-full rounded-xl' />
      </div>
    </Card>
  )
}

function MetricsSkeleton() {
  return (
    <div className='space-y-4'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <Skeleton className='h-9 w-80 max-w-full rounded-lg' />
        <Skeleton className='h-6 w-64 rounded-full' />
      </div>
      <div className='grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 xl:grid-cols-4'>
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className='h-28 w-full rounded-xl' />
        ))}
      </div>
      <div className='grid gap-4 xl:grid-cols-3'>
        <Skeleton className='h-96 w-full rounded-xl xl:col-span-2' />
        <Skeleton className='h-96 w-full rounded-xl' />
      </div>
    </div>
  )
}

export function SystemMonitor() {
  const { t } = useTranslation()
  const account = useAuthStore((s) => s.auth.user?.id)
  const root = useAuthStore((s) => s.auth.user?.role === ROLE.SUPER_ADMIN)
  const [minutes, setMinutes] = useState(60)
  const [scope, setScope] = useState<Scope>('all')
  const [selected, setSelected] = useState<Timing>('duration')
  const ranges = [
    { value: 15, label: t('{{minutes}} min', { minutes: 15 }) },
    { value: 60, label: t('1 hour') },
    { value: 360, label: t('6 hours') },
    { value: 1440, label: t('24 hours') },
  ]
  const report = useQuery({
    queryKey: ['system-monitor', account, minutes],
    queryFn: ({ signal }) => getMonitorReport(minutes, signal),
    refetchInterval: 15000,
    retry: 1,
  })
  const nodes = useQuery({
    queryKey: ['system-monitor-resources', account, root],
    queryFn: ({ signal }) => getNodeResources(signal),
    refetchInterval: 15000,
    retry: 1,
  })
  const ping = useQuery({
    queryKey: ['system-monitor-ping', account],
    queryFn: ({ signal }) => measureRoundTrip(signal),
    refetchInterval: 30000,
    retry: false,
  })
  const pingMs = ping.isError ? null : ping.data
  const refreshInfo = (
    <span className='inline-flex flex-wrap items-center gap-x-2.5 gap-y-1 tabular-nums'>
      <span className='inline-flex items-center gap-1.5'>
        <span
          aria-hidden
          className={cn(
            'size-1.5 rounded-full',
            pingMs != null ? 'bg-success' : 'bg-muted-foreground/40'
          )}
        />
        <span>{t('Browser round trip')}</span>
        <span className='text-foreground font-mono font-medium'>
          {latency(pingMs)}
        </span>
      </span>
      <span aria-hidden className='text-border'>
        ·
      </span>
      <span>{t('Updates every 15 seconds')}</span>
    </span>
  )

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('System monitor')}</SectionPageLayout.Title>
      <SectionPageLayout.Description>
        {refreshInfo}
      </SectionPageLayout.Description>
      <SectionPageLayout.Actions>
        <Select
          value={String(minutes)}
          onValueChange={(value) => value && setMinutes(Number(value))}
        >
          <SelectTrigger
            size='sm'
            className='w-fit'
            aria-label={t('Time range')}
          >
            <SelectValue>
              {ranges.find((row) => row.value === minutes)?.label}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {ranges.map((row) => (
                <SelectItem key={row.value} value={String(row.value)}>
                  {row.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <Button
          size='sm'
          variant='outline'
          disabled={report.isFetching || nodes.isFetching}
          onClick={() => {
            void report.refetch()
            void nodes.refetch()
            void ping.refetch()
          }}
        >
          <RefreshCw
            className={cn(
              'size-4',
              (report.isFetching || nodes.isFetching) && 'animate-spin'
            )}
          />
          <span className='sr-only sm:not-sr-only'>{t('Refresh')}</span>
        </Button>
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        <div className='text-muted-foreground mb-3 text-xs sm:hidden'>
          {refreshInfo}
        </div>
        {nodes.isPending && <ResourceSkeleton />}
        {nodes.isError && (
          <div
            role='alert'
            className='border-destructive/25 bg-destructive/10 text-destructive mb-5 flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-sm'
          >
            <AlertCircle className='size-4 shrink-0' aria-hidden />
            <span>{t('Could not refresh server resources.')}</span>
          </div>
        )}
        {!nodes.isError && nodes.data && (
          <ResourcePanel
            report={nodes.data}
            trend={report.data?.trend ?? []}
            root={root}
          />
        )}

        <div className='mb-3 flex items-center gap-2'>
          <IconBadge tone='primary' size='xs'>
            <Activity />
          </IconBadge>
          <h2 className='text-foreground text-sm font-semibold tracking-tight sm:text-base'>
            {t('Requests and network')}
          </h2>
        </div>
        {report.isPending && <MetricsSkeleton />}
        {report.isError && (
          <div
            role='alert'
            className='border-destructive/25 bg-destructive/10 text-destructive mb-4 flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-sm'
          >
            <AlertCircle className='size-4 shrink-0' aria-hidden />
            <span>{t('Could not refresh system metrics.')}</span>
          </div>
        )}
        {report.data && (
          <MonitorContent
            report={report.data}
            scope={scope}
            setScope={setScope}
            selected={selected}
            setSelected={setSelected}
          />
        )}
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
