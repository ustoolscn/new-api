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
  ArrowDownUp,
  CircleCheck,
  Gauge,
  RefreshCw,
  Timer,
  type LucideIcon,
} from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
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
  label,
  value,
  detail,
}: {
  icon: LucideIcon
  label: string
  value: string
  detail: ReactNode
}) {
  return (
    <Card className='min-w-0 gap-2 py-4'>
      <CardHeader className='flex items-center justify-between gap-2 px-4'>
        <span className='text-muted-foreground text-xs font-medium'>
          {label}
        </span>
        <Icon aria-hidden className='text-muted-foreground size-4' />
      </CardHeader>
      <CardContent className='space-y-1 px-4 tabular-nums'>
        <div className='text-xl font-semibold tracking-tight [overflow-wrap:anywhere] lg:text-2xl'>
          {value}
        </div>
        <p className='text-muted-foreground text-xs'>{detail}</p>
      </CardContent>
    </Card>
  )
}

function ErrorSources({ stats }: { stats: Metrics }) {
  const { t } = useTranslation()
  const parts = [
    { name: t('Client side'), value: stats.client, color: 'bg-sky-500' },
    { name: t('Upstream'), value: stats.upstream, color: 'bg-violet-500' },
    { name: t('Gateway'), value: stats.gateway, color: 'bg-amber-500' },
    { name: t('Unknown source'), value: stats.unknown, color: 'bg-slate-400' },
  ]
  return (
    <Card className='min-w-0'>
      <CardHeader>
        <CardTitle>{t('Failure source')}</CardTitle>
      </CardHeader>
      <CardContent className='space-y-4'>
        <div className='flex items-baseline justify-between gap-2 tabular-nums'>
          <strong className='text-2xl'>{stats.errors.toLocaleString()}</strong>
          <span className='text-muted-foreground text-xs'>
            HTTP 499 · {stats.status_499.toLocaleString()}
          </span>
        </div>
        <div
          className='bg-muted flex h-2 overflow-hidden rounded-full'
          aria-hidden
        >
          {parts.map((part) => (
            <span
              key={part.name}
              className={part.color}
              style={{
                width: `${(100 * part.value) / Math.max(1, stats.errors)}%`,
              }}
            />
          ))}
        </div>
        <dl className='grid grid-cols-2 gap-x-4 gap-y-3 text-sm'>
          {parts.map((part) => (
            <div key={part.name}>
              <dt className='text-muted-foreground flex items-center gap-1.5 text-xs'>
                <span className={cn('size-2 rounded-full', part.color)} />
                {part.name}
              </dt>
              <dd className='mt-0.5 font-semibold tabular-nums'>
                {part.value.toLocaleString()}
              </dd>
            </div>
          ))}
        </dl>
        <div className='text-muted-foreground border-t pt-3 text-xs tabular-nums'>
          HTTP 4xx · {stats.http_4xx.toLocaleString()}　 HTTP 5xx ·{' '}
          {stats.http_5xx.toLocaleString()}
        </div>
        <p className='text-muted-foreground text-xs'>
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
}: {
  stats: Metrics
  timings: Timing[]
  labels: Record<Timing, string>
}) {
  const { t } = useTranslation()
  const mobile = useIsMobile()
  if (mobile) {
    return (
      <div className='divide-y tabular-nums'>
        {timings.map((key) => {
          const metric = stats[key]
          return (
            <section key={key} className='space-y-2 py-3'>
              <div className='flex flex-wrap items-baseline justify-between gap-x-2'>
                <h3 className='text-sm font-medium'>{labels[key]}</h3>
                <span className='text-muted-foreground text-xs'>
                  {t('Samples')} · {metric?.samples.toLocaleString() ?? '—'}
                </span>
              </div>
              <dl className='grid grid-cols-3 gap-2'>
                {ranks.map((rank) => (
                  <div key={rank}>
                    <dt className='text-muted-foreground text-xs'>
                      {rank.toUpperCase()}
                    </dt>
                    <dd className='text-sm'>{latency(metric?.[rank])}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )
        })}
      </div>
    )
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('Latency')}</TableHead>
          <TableHead className='text-right'>{t('Samples')}</TableHead>
          {ranks.map((rank) => (
            <TableHead className='text-right' key={rank}>
              {rank.toUpperCase()}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {timings.map((key) => {
          const metric = stats[key]
          return (
            <TableRow key={key} className='text-right tabular-nums'>
              <TableCell className='text-left'>{labels[key]}</TableCell>
              <TableCell>{metric?.samples.toLocaleString() ?? '—'}</TableCell>
              {ranks.map((rank) => (
                <TableCell key={rank}>{latency(metric?.[rank])}</TableCell>
              ))}
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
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
  const success = stats.requests
    ? `${((100 * (stats.requests - stats.errors)) / stats.requests).toFixed(2)}%`
    : '—'
  return (
    <div className='space-y-4'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <Tabs
          value={scope}
          onValueChange={(value) => setScope(value as Scope)}
          className='min-w-0 py-1 max-md:w-full'
        >
          <TabsList
            aria-label={t('Request type')}
            className='max-w-full flex-wrap group-data-horizontal/tabs:h-auto max-md:grid max-md:w-full max-md:grid-cols-2 max-md:gap-1'
          >
            {Object.entries(scopes).map(([key, label]) => (
              <TabsTrigger
                key={key}
                value={key}
                className='min-h-7 px-2.5 max-md:min-h-9 max-md:whitespace-normal md:flex-auto'
              >
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className='text-muted-foreground flex flex-wrap items-center gap-2 text-xs tabular-nums'>
          <Activity className='size-3.5' aria-hidden />
          {t('Reporting nodes')} {report.nodes} · {t('In-flight requests')}{' '}
          {report.active}
          <span>
            · {dayjs.unix(report.summary.start).format('MM-DD HH:mm:ss')} –{' '}
            {dayjs.unix(report.as_of).format('HH:mm:ss')}
          </span>
        </div>
      </div>
      <div className='grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 xl:grid-cols-4'>
        <Metric
          icon={Gauge}
          label={t('Requests per second')}
          value={perSecond(stats.requests, seconds).toLocaleString(undefined, {
            maximumFractionDigits: 3,
          })}
          detail={`${t('Requests')} · ${stats.requests.toLocaleString()}`}
        />
        <Metric
          icon={CircleCheck}
          label={t('Success rate')}
          value={success}
          detail={`${t('Errors')} · ${stats.errors.toLocaleString()}`}
        />
        <Metric
          icon={Timer}
          label={`${t('Total response time')} · P90`}
          value={latency(stats.duration?.p90)}
          detail={
            <span className='flex flex-wrap gap-x-2 gap-y-1'>
              <span>P50 {latency(stats.duration?.p50)}</span>
              <span>P75 {latency(stats.duration?.p75)}</span>
            </span>
          }
        />
        <Metric
          icon={ArrowDownUp}
          label={t('Gateway throughput')}
          value={`${formatTrafficSize(perSecond(stats.in_bytes + stats.out_bytes, seconds))}/s`}
          detail={
            <span className='flex flex-wrap gap-x-2 gap-y-1'>
              <span>↑ {formatTrafficSize(stats.in_bytes)}</span>
              <span>↓ {formatTrafficSize(stats.out_bytes)}</span>
            </span>
          }
        />
      </div>
      <div className='grid min-w-0 gap-4 xl:grid-cols-3'>
        <Card className='min-w-0 xl:col-span-2'>
          <CardHeader className='flex flex-wrap items-center justify-between gap-2'>
            <CardTitle>{t('Latency trend')}</CardTitle>
            <Select
              value={timing}
              onValueChange={(value) => value && setSelected(value as Timing)}
            >
              <SelectTrigger
                size='sm'
                className='w-fit'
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
          <CardContent className='space-y-3'>
            <Trend series='latency' data={data} />
            <LatencySummary stats={stats} timings={timings} labels={labels} />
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
        <Card className='min-w-0'>
          <CardHeader>
            <CardTitle>{t('Request rate')}</CardTitle>
          </CardHeader>
          <CardContent>
            <Trend data={data} series='rate' />
          </CardContent>
        </Card>
        <Card className='min-w-0'>
          <CardHeader>
            <CardTitle>{t('Gateway throughput')}</CardTitle>
          </CardHeader>
          <CardContent>
            <Trend data={data} series='traffic' />
          </CardContent>
        </Card>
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
  const refreshInfo = (
    <>
      {t('Browser round trip')} · {latency(ping.isError ? null : ping.data)}　
      {t('Updates every 15 seconds')}
    </>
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
        <p className='text-muted-foreground mb-3 text-xs sm:hidden'>
          {refreshInfo}
        </p>
        {nodes.isPending && <Skeleton className='mb-5 h-64 w-full' />}
        {nodes.isError && (
          <p role='alert' className='text-destructive mb-4 text-sm'>
            {t('Could not refresh server resources.')}
          </p>
        )}
        {!nodes.isError && nodes.data && (
          <ResourcePanel
            report={nodes.data}
            trend={report.data?.trend ?? []}
            root={root}
          />
        )}
        <h2 className='mb-2 text-base font-semibold'>
          {t('Requests and network')}
        </h2>
        {report.isPending && <Skeleton className='h-96 w-full' />}
        {report.isError && (
          <p role='alert' className='text-destructive mb-3 text-sm'>
            {t('Could not refresh system metrics.')}
          </p>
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
