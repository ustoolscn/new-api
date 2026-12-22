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
import {
  Activity,
  Cpu,
  Database,
  ShieldAlert,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { IconBadge, type IconBadgeTone } from '@/components/ui/icon-badge'
import dayjs from '@/lib/dayjs'
import { cn } from '@/lib/utils'

import {
  nodeUptime,
  resourceBytes,
  resourcePercent,
  type MonitorNode,
  type NodeResources,
} from './resources'

export function NodeName({ node }: { node: MonitorNode }) {
  const { t } = useTranslation()
  return (
    <span className='[overflow-wrap:anywhere]'>
      {node.name || `${t('Node')} ${node.id.slice(0, 8)}`}
    </span>
  )
}

export function NetworkRates({
  network,
}: {
  network?: NodeResources['network']
}) {
  const { t } = useTranslation()
  if (!network) return <span className='text-muted-foreground'>—</span>
  return (
    <span className='inline-flex flex-wrap items-center gap-x-3 gap-y-1 font-mono tabular-nums'>
      <span
        className='inline-flex items-center gap-1 whitespace-nowrap'
        title={t('Inbound')}
      >
        <span aria-hidden className='text-chart-2 font-sans font-semibold'>
          ↓
        </span>
        <span className='sr-only'>{t('Inbound')} </span>
        <span className='text-foreground font-medium'>
          {resourceBytes(network.received_per_sec)}/s
        </span>
      </span>
      <span
        className='inline-flex items-center gap-1 whitespace-nowrap'
        title={t('Outbound')}
      >
        <span aria-hidden className='text-chart-3 font-sans font-semibold'>
          ↑
        </span>
        <span className='sr-only'>{t('Outbound')} </span>
        <span className='text-foreground font-medium'>
          {resourceBytes(network.sent_per_sec)}/s
        </span>
      </span>
    </span>
  )
}

function MetricGroup({
  title,
  icon: Icon,
  tone,
  rows,
}: {
  title: string
  icon: LucideIcon
  tone: IconBadgeTone
  rows: ReadonlyArray<readonly [string, ReactNode]>
}) {
  return (
    <div className='bg-background/80 border-border/60 rounded-lg border p-3'>
      <div className='mb-2.5 flex items-center gap-2 border-b pb-2'>
        <IconBadge tone={tone} size='xs'>
          <Icon />
        </IconBadge>
        <h4 className='text-foreground text-xs font-semibold'>{title}</h4>
      </div>
      <dl className='space-y-2 text-xs tabular-nums'>
        {rows.map(([label, value]) => (
          <div
            key={label}
            className='flex items-baseline justify-between gap-3 [overflow-wrap:anywhere]'
          >
            <dt className='text-muted-foreground shrink-0'>{label}</dt>
            <dd className='text-foreground min-w-0 text-right font-mono font-medium'>
              {value ?? '—'}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

function ResourceDetails({ data }: { data: NodeResources }) {
  const { t } = useTranslation()
  const { guard, process, cache, memory, storage, database } = data
  const limits = [
    [t('CPU'), guard.cpu],
    [t('Memory'), guard.memory],
    [t('Disk'), guard.disk],
  ] as const
  const enabledLimits = limits.filter(([, value]) => value > 0)
  const hasExceeded = Boolean(guard.exceeded?.length)

  const hostRows = [
    [
      t('CPU'),
      `${resourcePercent(data.cpu.usage_percent)} · ${data.logical_cpus} ${t('Logical CPUs')}`,
    ],
    [
      t('Memory'),
      memory.total_bytes
        ? `${resourcePercent(memory.usage_percent)} · ${resourceBytes(memory.used_bytes)} / ${resourceBytes(memory.total_bytes)}`
        : '—',
    ],
    [
      t('Available memory'),
      memory.total_bytes ? resourceBytes(memory.available_bytes) : '—',
    ],
    [
      t('Disk'),
      storage.total_bytes
        ? `${resourcePercent(storage.used_percent)} · ${resourceBytes(storage.used_bytes)} / ${resourceBytes(storage.total_bytes)}`
        : '—',
    ],
    [
      t('Available disk space'),
      storage.total_bytes ? resourceBytes(storage.free_bytes) : '—',
    ],
    [
      t('Network interfaces'),
      <NetworkRates key='interfaces' network={data.network} />,
    ],
  ] as const

  const runtimeRows = [
    [t('Go heap'), resourceBytes(process.heap_bytes)],
    [t('Go runtime memory'), resourceBytes(process.system_bytes)],
    [t('Go allocations since startup'), resourceBytes(process.allocated_bytes)],
    [t('Goroutines'), process.goroutines.toLocaleString()],
    [t('GC cycles'), process.gc_cycles.toLocaleString()],
    [
      t('Request Body Memory Cache'),
      `${resourceBytes(cache.current_memory_usage_bytes)} · ${cache.active_memory_buffers.toLocaleString()}`,
    ],
    [
      t('Request Body Disk Cache'),
      data.disk_cache_enabled
        ? `${resourceBytes(cache.current_disk_usage_bytes)} / ${resourceBytes(cache.disk_cache_max_bytes)} · ${cache.active_disk_files.toLocaleString()}`
        : t('Disabled'),
    ],
  ] as const

  const dbRows = database
    ? ([
        [
          t('Primary DB connections in use'),
          <span key='busy'>
            {database.in_use.toLocaleString()} /{' '}
            {database.limit > 0
              ? database.limit.toLocaleString()
              : t('Unlimited')}
          </span>,
        ],
        [t('Idle DB connections'), database.idle.toLocaleString()],
        [
          t('DB connection waits since startup'),
          <span key='db-waits'>
            {database.waits.toLocaleString()} ·{' '}
            {database.wait_ms.toLocaleString()} ms
          </span>,
        ],
      ] as const)
    : null

  return (
    <div className='mt-3 space-y-3'>
      <div
        className={cn(
          'grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2',
          dbRows && 'xl:grid-cols-3'
        )}
      >
        <MetricGroup
          title={t('Resources')}
          icon={Cpu}
          tone='chart-1'
          rows={hostRows}
        />
        <MetricGroup
          title={`${t('Runtime')} · ${t('Cache')}`}
          icon={Activity}
          tone='chart-3'
          rows={runtimeRows}
        />
        {dbRows && (
          <MetricGroup
            title={t('Database')}
            icon={Database}
            tone='chart-2'
            rows={dbRows}
          />
        )}
      </div>

      <div className='bg-background/60 border-border/60 text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border px-3 py-2 text-xs tabular-nums'>
        <span
          className={cn(
            'inline-flex items-center gap-1.5 font-medium',
            hasExceeded ? 'text-destructive' : 'text-foreground'
          )}
        >
          {hasExceeded ? (
            <ShieldAlert className='size-3.5 shrink-0' aria-hidden />
          ) : (
            <ShieldCheck
              className='text-muted-foreground size-3.5 shrink-0'
              aria-hidden
            />
          )}
          <span>{t('Relay overload protection')}:</span>
          <span className='font-mono font-normal'>
            {guard.enabled && enabledLimits.length
              ? enabledLimits
                  .map(([label, value]) => `${label} ${value}%`)
                  .join(' / ')
              : t('Disabled')}
          </span>
        </span>
        <span className='inline-flex items-center gap-1 sm:ms-auto'>
          <span>{t('Memory Hits')}</span>
          <span className='text-foreground font-mono font-medium'>
            {cache.memory_cache_hits.toLocaleString()}
          </span>
        </span>
        <span className='inline-flex items-center gap-1'>
          <span>{t('Disk Hits')}</span>
          <span className='text-foreground font-mono font-medium'>
            {cache.disk_cache_hits.toLocaleString()}
          </span>
        </span>
      </div>
    </div>
  )
}

export function NodeDetails({
  node,
  asOf,
}: {
  node: MonitorNode
  asOf: number
}) {
  const { t } = useTranslation()
  const { resources, stale } = node
  const exceeded = resources?.guard.exceeded
  const labels = { cpu: t('CPU'), memory: t('Memory'), disk: t('Disk') }

  let dotClass = 'bg-success'
  if (stale) {
    dotClass = 'bg-destructive'
  } else if (exceeded?.length) {
    dotClass = 'bg-warning'
  }

  return (
    <section
      className={cn(
        'bg-card/80 border-border/70 rounded-xl border p-3.5 sm:p-4',
        stale && 'border-destructive/30 bg-destructive/5'
      )}
    >
      <div className='flex flex-wrap items-center gap-2 text-xs'>
        <div className='flex min-w-0 items-center gap-2'>
          <span
            aria-hidden
            className={cn('size-2 shrink-0 rounded-full', dotClass)}
          />
          <h3 className='text-foreground text-sm font-semibold'>
            <NodeName node={node} />
          </h3>
        </div>
        {node.master && (
          <Badge variant='secondary' className='h-5 text-[11px]'>
            {t('master')}
          </Badge>
        )}
        <Badge
          variant={stale ? 'destructive' : 'outline'}
          className={cn(
            'h-5 text-[11px]',
            !stale && 'border-success/30 bg-success/10 text-success'
          )}
        >
          {stale ? t('stale') : t('online')}
        </Badge>
        {exceeded?.map((resource) => (
          <Badge
            key={resource}
            variant='destructive'
            className='h-5 text-[11px]'
          >
            {labels[resource]} · {t('Limit exceeded')}
          </Badge>
        ))}
        {!stale && !resources && (
          <Badge variant='secondary' className='h-5 text-[11px]'>
            {t('No recent samples')}
          </Badge>
        )}
        <div className='text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums sm:ms-auto'>
          {!stale && (
            <span>
              <span className='font-sans'>{t('Uptime')}</span>{' '}
              <strong className='text-foreground font-medium'>
                {nodeUptime(node.started_at, asOf, (days) =>
                  t('{{days}} days', { days })
                )}
              </strong>
            </span>
          )}
          <span>
            <span className='font-sans'>{t('Last Seen')}</span>{' '}
            <strong className='text-foreground font-medium'>
              {dayjs.unix(node.last_seen_at).format('MM-DD HH:mm:ss')}
            </strong>
          </span>
        </div>
      </div>
      {resources && !stale && <ResourceDetails data={resources} />}
    </section>
  )
}
