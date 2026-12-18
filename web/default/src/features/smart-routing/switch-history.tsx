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
import { AlertTriangle, ArrowRight, ChevronDown, Filter } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api } from '@/lib/api'

import {
  seconds,
  switchRows,
  switchValue,
  type SwitchRecord,
  type SwitchRow,
} from './switch-metrics'

export function SwitchHistory({ group }: { group: string }) {
  const { t } = useTranslation()
  const [healthOnly, setHealthOnly] = useState(false)
  const query = useQuery({
    queryKey: ['switch-history', group, healthOnly],
    refetchInterval: 15000,
    queryFn: async () => {
      const { data } = await api.get<{
        success: boolean
        message: string
        data: SwitchRecord[]
      }>('/api/channel/group-routing', {
        params: { group, history: true, health_only: healthOnly || undefined },
      })
      if (!data.success) throw new Error(data.message)
      return data.data
    },
  })
  const reasons: Record<string, string> = {
    prefer_success: t('Success rate'),
    prefer_cache: t('Cache hit rate'),
    prefer_priority: t('Priority'),
    cache_low: t('Cache hit rate below threshold'),
    manual_fallback: t('Manual priority and weight fallback'),
    prefer_latency: t('Latency'),
    cost: t('Cost multiplier'),
    slow: t('Burst of slow requests'),
    iq_latest: t('Latest IQ check failed'),
    iq: t('IQ pass rate below threshold'),
    balance: t('Low balance'),
    reenabled: t('Re-enabled site-wide after successful probe'),
    rate: t('Success rate below threshold'),
    duration: t('Image duration above threshold'),
    latency: t('First token above threshold'),
    ranking: t('Cost and health ranking'),
    restore: t('Configured priority restored'),
    samples: t('Insufficient recent samples'),
  }

  return (
    <section className='min-w-0 space-y-3'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <h3 className='flex items-center gap-2 font-semibold'>
          {t('Switch history')}
          {query.data && (
            <span className='text-muted-foreground bg-muted rounded-full px-2 py-0.5 text-xs tabular-nums'>
              {query.data.length}
            </span>
          )}
        </h3>
        <div
          className='bg-muted flex items-center gap-1 rounded-lg p-1 text-xs'
          role='group'
          aria-label={t('Reason')}
        >
          <Filter aria-hidden className='text-muted-foreground mx-1 size-3.5' />
          {[false, true].map((only) => (
            <button
              key={String(only)}
              type='button'
              aria-pressed={healthOnly === only}
              onClick={() => setHealthOnly(only)}
              className='text-muted-foreground hover:text-foreground aria-pressed:bg-background aria-pressed:text-foreground cursor-pointer rounded-md px-3 py-1.5 font-medium aria-pressed:shadow-sm'
            >
              {only ? t('Health issues only') : t('All')}
            </button>
          ))}
        </div>
      </div>
      {query.isError ? (
        <p>{t('Failed to load')}</p>
      ) : !query.data ? (
        <p>{t('Loading')}</p>
      ) : !query.data.length ? (
        <p className='text-muted-foreground rounded-lg border border-dashed p-8 text-center text-sm'>
          {t('No data')}
        </p>
      ) : (
        <div className='bg-card divide-y rounded-xl border'>
          {query.data.map((e) => (
            <SwitchEntry
              key={e.id}
              event={e}
              reason={reasons[e.reason] || e.reason}
            />
          ))}
        </div>
      )}
    </section>
  )
}

function SwitchEntry({
  event: e,
  reason,
}: {
  event: SwitchRecord
  reason: string
}) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const rows = switchRows(e)
  const from = rows.filter((r) => r.before && !r.after)
  const to = rows.filter((r) => r.after && !r.before)
  const before = from.length === 1 ? switchValue(e.reason, from[0]) : ''
  const after = to.length === 1 ? switchValue(e.reason, to[0]) : ''
  const date = new Date(e.stamp * 1000)
  const issue = e.health_related
  const models = e.models.split(', ')
  return (
    <article className='min-w-0 text-sm first:rounded-t-xl last:rounded-b-xl'>
      <button
        className='hover:bg-muted/40 focus-visible:ring-ring grid w-full min-w-0 cursor-pointer grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2 rounded-[inherit] px-4 py-3 text-left focus-visible:ring-2 lg:grid-cols-[6.25rem_minmax(8rem,1fr)_minmax(12rem,1.65fr)_minmax(12rem,1fr)_1rem] xl:gap-x-5'
        type='button'
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
      >
        <time
          className='flex items-center gap-2 tabular-nums lg:flex-col lg:items-start lg:gap-0.5'
          dateTime={date.toISOString()}
        >
          <span className='font-medium'>
            {date.toLocaleTimeString(undefined, {
              hour12: false,
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            })}
          </span>
          <span className='text-muted-foreground text-xs'>
            {date.toLocaleDateString()}
          </span>
        </time>
        <span className='col-span-2 flex min-w-0 items-center gap-2 lg:col-span-1 lg:flex-col lg:items-start lg:gap-0.5'>
          <span className='max-w-full truncate font-medium' title={e.group}>
            {e.group}
          </span>
          <span
            title={e.models}
            className='text-muted-foreground min-w-0 truncate text-xs lg:max-w-full'
          >
            {models[0]}
            {models.length > 1 && ' +' + (models.length - 1)}
          </span>
        </span>
        <span className='col-span-2 grid min-w-0 grid-cols-[1fr_auto_1fr] items-center gap-2 lg:col-span-1'>
          <span className='truncate lg:text-right' title={e.previous}>
            {e.previous}
          </span>
          <ArrowRight aria-hidden className='text-muted-foreground size-4' />
          <span
            className='text-primary truncate font-semibold'
            title={e.selected}
          >
            {e.selected}
          </span>
        </span>
        <span className='col-span-2 flex min-w-0 flex-wrap items-center gap-1.5 lg:col-span-1'>
          {issue && (
            <span className='inline-flex items-center gap-1 rounded-md bg-rose-500/10 px-1.5 py-0.5 text-xs font-semibold text-rose-700 dark:text-rose-300'>
              <AlertTriangle className='size-3.5' aria-hidden />
              {t('Health issue')}
            </span>
          )}
          <span
            className={
              issue
                ? 'text-xs font-medium'
                : 'bg-muted text-muted-foreground rounded-md px-2 py-0.5 text-xs font-medium'
            }
          >
            {reason}
          </span>
          {before && (
            <span className='text-muted-foreground text-xs tabular-nums lg:basis-full'>
              {before}
              {e.reason === 'latency' &&
                from[0]?.metrics?.samples &&
                ' · ' + t('Requests') + ' ' + from[0].metrics.samples}
              {!issue && after && ' → ' + after}
            </span>
          )}
        </span>
        <ChevronDown
          aria-hidden
          className={
            'text-muted-foreground col-start-2 row-start-1 size-4 transition-transform lg:col-start-5 ' +
            (expanded ? 'rotate-180' : '')
          }
        />
      </button>
      {expanded && (
        <div className='bg-muted/25 min-w-0 space-y-3 border-t px-4 py-3'>
          <div className='text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 text-xs [overflow-wrap:anywhere]'>
            <span>
              {t('Models')} · {e.models}
            </span>
            {(!rows.length || rows.length > 2) && (
              <span>
                {e.previous} → {e.selected}
              </span>
            )}
          </div>
          {rows.some((r) => r.metrics) && (
            <div className='grid grid-cols-1 gap-3 md:grid-cols-2'>
              {rows.map((row) => (
                <ChannelMetrics
                  key={row.id}
                  row={row}
                  reason={e.reason}
                  issue={issue}
                />
              ))}
            </div>
          )}
          {e.detail && (
            <details
              open={!rows.some((r) => r.metrics)}
              className='text-muted-foreground text-xs'
            >
              <summary className='w-fit cursor-pointer'>
                {t('Original record')}
              </summary>
              <p className='mt-2 leading-relaxed [overflow-wrap:anywhere]'>
                {e.detail}
              </p>
            </details>
          )}
        </div>
      )}
    </article>
  )
}

function ChannelMetrics({
  row,
  reason,
  issue,
}: {
  row: SwitchRow
  reason: string
  issue: boolean
}) {
  const { t } = useTranslation()
  const m = row.metrics
  const items = [
    {
      label: t('Success rate'),
      value: m?.rate && Number(m.rate) + '%',
      match: ['rate', 'prefer_success'],
    },
    {
      label: m?.duration
        ? t('Total time')
        : t('First token') + ' ' + (m?.percentile ?? ''),
      value: seconds(m?.duration ?? m?.latency),
      note: m?.bucket
        ? t('Bucketed TTFT median')
        : m?.samples && t('Requests') + ' ' + m.samples,
      match: ['latency', 'duration', 'prefer_latency'],
    },
    {
      label: t('Cost multiplier'),
      value: m?.cost && '×' + m.cost,
      match: ['cost'],
    },
    {
      label: t('Slow first tokens'),
      value: m?.slow && m.slow.fraction + ' · ' + Number(m.slow.rate) + '%',
      note:
        m?.slow &&
        '>' +
          seconds(m.slow.ms) +
          ' · ' +
          t('Last {{minutes}} min', { minutes: Number(m.slow.minutes) }),
      match: ['slow'],
    },
    {
      label: t('IQ checks'),
      value: m?.iq && m.iq.fraction + ' · ' + Number(m.iq.rate) + '%',
      note:
        m?.iq &&
        (m.iq.verdict === 'pass' ? t('Passed') : t('Failed')) +
          ' · ≥' +
          Number(m.iq.limit) +
          '%',
      match: ['iq', 'iq_latest'],
    },
    {
      label: t('Balance'),
      value:
        m?.balance && Number(m.balance.value).toFixed(2) + ' ' + m.balance.unit,
      note: m?.balance && '≥' + m.balance.floor + ' ' + m.balance.unit,
      match: ['balance'],
    },
    ...(m?.cache
      ? [
          {
            label: t('Cache hit rate') + ' P10',
            value: m.cache + '%',
            note: '',
            match: ['cache_low', 'prefer_cache'],
          },
        ]
      : []),
  ]
  return (
    <div className='bg-background min-w-0 rounded-lg border'>
      <div className='flex flex-wrap items-center gap-2 border-b px-3 py-2'>
        <span
          className={
            row.after ? 'text-primary text-xs' : 'text-muted-foreground text-xs'
          }
        >
          {row.before && row.after
            ? t('Unchanged')
            : row.before
              ? t('Switched from')
              : t('Switched to')}
        </span>
        <strong className='[overflow-wrap:anywhere]'>{row.name}</strong>
      </div>
      <dl className='grid grid-cols-2 gap-1 p-2 xl:grid-cols-3'>
        {items.map((item) => (
          <div
            key={item.label}
            className={
              'min-w-0 rounded-md p-2 ' +
              (item.match.includes(reason)
                ? issue && row.before && !row.after
                  ? 'bg-rose-500/5 ring-rose-500/20 ring-1'
                  : 'bg-primary/5 ring-primary/20 ring-1'
                : '')
            }
          >
            <dt className='text-muted-foreground text-xs'>{item.label}</dt>
            <dd className='mt-1 font-semibold tabular-nums [overflow-wrap:anywhere]'>
              {item.value || '—'}
            </dd>
            {item.note && (
              <dd className='text-muted-foreground mt-0.5 text-xs'>
                {item.note}
              </dd>
            )}
          </div>
        ))}
      </dl>
    </div>
  )
}
