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
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import dayjs from '@/lib/dayjs'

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
  if (!network) return <>—</>
  return (
    <span className='inline-flex flex-wrap gap-x-3 gap-y-1 tabular-nums'>
      <span className='whitespace-nowrap' title={t('Inbound')}>
        <span aria-hidden>↓ </span>
        <span className='sr-only'>{t('Inbound')} </span>
        {resourceBytes(network.received_per_sec)}/s
      </span>
      <span className='whitespace-nowrap' title={t('Outbound')}>
        <span aria-hidden>↑ </span>
        <span className='sr-only'>{t('Outbound')} </span>
        {resourceBytes(network.sent_per_sec)}/s
      </span>
    </span>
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
  const metrics = [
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
      t('Disk'),
      storage.total_bytes
        ? `${resourcePercent(storage.used_percent)} · ${resourceBytes(storage.used_bytes)} / ${resourceBytes(storage.total_bytes)}`
        : '—',
    ],
    [
      t('Network interfaces'),
      <NetworkRates key='interfaces' network={data.network} />,
    ],
    [t('Go heap'), resourceBytes(process.heap_bytes)],
    [t('Go runtime memory'), resourceBytes(process.system_bytes)],
    [
      t('Available memory'),
      memory.total_bytes ? resourceBytes(memory.available_bytes) : '—',
    ],
    [
      t('Available disk space'),
      storage.total_bytes ? resourceBytes(storage.free_bytes) : '—',
    ],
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
    [t('Go allocations since startup'), resourceBytes(process.allocated_bytes)],
    [
      t('Primary DB connections in use'),
      database && (
        <span key='busy'>
          {database.in_use.toLocaleString()} /{' '}
          {database.limit > 0
            ? database.limit.toLocaleString()
            : t('Unlimited')}
        </span>
      ),
    ],
    [t('Idle DB connections'), database?.idle.toLocaleString()],
    [
      t('DB connection waits since startup'),
      database && (
        <span key='db-waits'>
          {database.waits.toLocaleString()} ·{' '}
          {database.wait_ms.toLocaleString()} ms
        </span>
      ),
    ],
  ] as const
  return (
    <>
      <dl className='mt-3 grid min-w-0 grid-cols-2 gap-x-4 gap-y-3 text-xs tabular-nums md:grid-cols-3 xl:grid-cols-4'>
        {metrics.map(([label, value]) => (
          <div
            key={label}
            className='min-w-0 space-y-1 [overflow-wrap:anywhere]'
          >
            <dt className='text-muted-foreground'>{label}</dt>
            <dd className='font-medium'>{value ?? '—'}</dd>
          </div>
        ))}
      </dl>
      <div className='text-muted-foreground mt-4 flex flex-wrap gap-x-4 gap-y-1 border-t pt-3 text-xs'>
        <span>
          {t('Relay overload protection')} ·{' '}
          {guard.enabled && enabledLimits.length
            ? enabledLimits
                .map(([label, value]) => `${label} ${value}%`)
                .join(' / ')
            : t('Disabled')}
        </span>
        <span>
          {t('Memory Hits')} · {cache.memory_cache_hits.toLocaleString()}
        </span>
        <span>
          {t('Disk Hits')} · {cache.disk_cache_hits.toLocaleString()}
        </span>
      </div>
    </>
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
  return (
    <section className='py-4 first:pt-0 last:pb-0'>
      <div className='flex flex-wrap items-center gap-2 text-xs'>
        <h3 className='text-sm font-semibold'>
          <NodeName node={node} />
        </h3>
        {node.master && <Badge variant='secondary'>{t('master')}</Badge>}
        <Badge variant={stale ? 'destructive' : 'outline'}>
          {stale ? t('stale') : t('online')}
        </Badge>
        {exceeded?.map((resource) => (
          <Badge key={resource} variant='destructive'>
            {labels[resource]} · {t('Limit exceeded')}
          </Badge>
        ))}
        {!stale && !resources && <span>{t('No recent samples')}</span>}
        <div className='text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 tabular-nums sm:ms-auto'>
          {!stale && (
            <span>
              {t('Uptime')} ·{' '}
              {nodeUptime(node.started_at, asOf, (days) =>
                t('{{days}} days', { days })
              )}
            </span>
          )}
          <span>
            {t('Last Seen')} ·{' '}
            {dayjs.unix(node.last_seen_at).format('MM-DD HH:mm:ss')}
          </span>
        </div>
      </div>
      {resources && !stale && <ResourceDetails data={resources} />}
    </section>
  )
}
