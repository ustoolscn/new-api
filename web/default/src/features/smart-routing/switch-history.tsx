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
  ArrowRight,
  ArrowDownUp,
  ChevronDown,
  CircleDollarSign,
  Search,
  X,
} from 'lucide-react'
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
  const [model, setModel] = useState('')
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

  const search = model.trim().toLowerCase()
  const entries = query.data?.filter((e) =>
    e.models.toLowerCase().includes(search)
  )
  return (
    <section className='@container min-w-0 space-y-3'>
      <div className='flex flex-wrap items-center gap-3'>
        <h3 className='mr-auto flex items-baseline gap-2 text-base font-semibold'>
          {t('Switch history')}
          <span className='text-muted-foreground text-sm font-normal tabular-nums'>
            {entries?.length}
          </span>
        </h3>
        <label className='bg-background focus-within:ring-ring/40 flex h-9 w-full items-center gap-2 rounded-lg border px-3 focus-within:ring-2 sm:w-56'>
          <Search
            aria-hidden
            className='text-muted-foreground size-4 shrink-0'
          />
          <input
            className='min-w-0 flex-1 text-sm outline-none'
            aria-label={t('Filter by model...')}
            placeholder={t('Filter by model...')}
            value={model}
            onChange={(e) => setModel(e.target.value)}
          />
          {model && (
            <button
              type='button'
              aria-label={t('Clear')}
              onClick={() => setModel('')}
            >
              <X className='size-4' />
            </button>
          )}
        </label>
        <button
          type='button'
          aria-pressed={healthOnly}
          onClick={() => setHealthOnly((v) => !v)}
          className='hover:bg-muted aria-pressed:border-rose-500/25 aria-pressed:bg-rose-500/10 inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm font-medium aria-pressed:text-rose-700 dark:aria-pressed:text-rose-300'
        >
          <Activity aria-hidden className='size-4 text-rose-500' />
          {t('Health issues only')}
        </button>
      </div>
      {query.isError ? (
        <p>{t('Failed to load')}</p>
      ) : !entries ? (
        <p>{t('Loading')}</p>
      ) : !entries.length ? (
        <p className='text-muted-foreground rounded-lg border border-dashed p-8 text-center text-sm'>
          {t('No data')}
        </p>
      ) : (
        <div className='bg-card divide-y overflow-clip rounded-xl border'>
          <div
            className={
              columns +
              ' text-muted-foreground bg-muted/50 hidden py-2.5 text-xs font-medium @4xl:grid'
            }
          >
            <span>{t('Time')}</span>
            <span>
              {t('Model')} / {t('Group')}
            </span>
            <span>
              {t('Switched from')}{' '}
              <ArrowRight className='mx-1 inline size-3.5' /> {t('Switched to')}
            </span>
            <span>{t('Reason')}</span>
          </div>
          {entries.map((e) => (
            <SwitchEntry
              key={e.id}
              event={e}
              search={search}
              reason={reasons[e.reason] || e.reason}
            />
          ))}
        </div>
      )}
    </section>
  )
}

const columns =
  'grid-cols-[6rem_minmax(8rem,0.95fr)_minmax(13rem,1.6fr)_minmax(12rem,1fr)_1rem] gap-x-4 px-4 @6xl:gap-x-6 @6xl:px-6'

function ChannelLabel({
  name,
  selected = false,
}: {
  name: string
  selected?: boolean
}) {
  const parts = name.match(/^(#\d+)\s+(.+)$/)
  return (
    <span className='inline-flex min-w-0 items-baseline gap-1.5' title={name}>
      <span
        className={
          'truncate ' + (selected ? 'font-semibold' : 'text-muted-foreground')
        }
      >
        {parts?.[2] ?? name}
      </span>
      {parts && (
        <span className='text-muted-foreground/80 shrink-0 text-xs tabular-nums'>
          {parts[1]}
        </span>
      )}
    </span>
  )
}

function SwitchEntry({
  event: e,
  search,
  reason,
}: {
  event: SwitchRecord
  search: string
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
  const Icon = issue
    ? Activity
    : e.reason === 'cost'
      ? CircleDollarSign
      : ArrowDownUp
  const hasData = rows.some((row) => row.metrics)
  return (
    <article className='min-w-0 text-sm'>
      <button
        type='button'
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        className={
          columns +
          ' hover:bg-muted/35 focus-visible:ring-ring aria-expanded:bg-muted/35 relative flex w-full cursor-pointer flex-col items-stretch gap-y-2.5 py-3 text-left focus-visible:ring-2 focus-visible:ring-inset @4xl:grid @4xl:items-center'
        }
      >
        <time
          dateTime={date.toISOString()}
          className='flex gap-2 text-xs tabular-nums @4xl:flex-col @4xl:gap-0.5'
        >
          <span className='font-medium @4xl:text-sm'>
            {date.toLocaleTimeString(undefined, {
              hourCycle: 'h23',
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            })}
          </span>
          <span className='text-muted-foreground'>
            {date.toLocaleDateString()}
          </span>
        </time>
        <span className='flex min-w-0 items-center gap-2 @4xl:flex-col @4xl:items-start @4xl:gap-0.5'>
          <span className='max-w-full truncate font-medium' title={e.models}>
            {models.find((name) => name.toLowerCase().includes(search)) ??
              models[0]}
            {models.length > 1 && ' +' + (models.length - 1)}
          </span>
          <span
            className='text-muted-foreground max-w-full truncate text-xs'
            title={e.group}
          >
            {e.group}
          </span>
        </span>
        <span className='flex min-w-0 items-center gap-2 @5xl:gap-3'>
          <ChannelLabel name={e.previous} />
          <ArrowRight
            aria-hidden
            className='text-muted-foreground/60 size-4 shrink-0'
          />
          <ChannelLabel name={e.selected} selected />
        </span>
        <span className='flex min-w-0 items-center gap-2.5'>
          <span
            title={issue ? t('Health issue') : reason}
            className={
              'grid size-8 shrink-0 place-items-center rounded-full ' +
              (issue
                ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                : e.reason === 'cost'
                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                  : 'bg-sky-500/10 text-sky-600 dark:text-sky-400')
            }
          >
            <Icon className='size-4' aria-hidden />
          </span>
          <span className='flex min-w-0 flex-col gap-0.5 text-xs'>
            <span
              className={
                issue
                  ? 'font-medium text-rose-700 dark:text-rose-300'
                  : 'font-medium'
              }
            >
              {issue && <span className='sr-only'>{t('Health issue')} · </span>}
              {reason}
            </span>
            {before && (
              <span className='text-muted-foreground tabular-nums'>
                {before}
                {e.reason === 'latency' &&
                  from[0]?.metrics?.samples &&
                  ' · ' + t('Requests') + ' ' + from[0].metrics.samples}
                {!issue && after && ' → ' + after}
              </span>
            )}
          </span>
        </span>
        <ChevronDown
          aria-hidden
          className={
            'text-muted-foreground absolute top-3 right-4 size-4 transition-transform @4xl:static ' +
            (expanded ? 'rotate-180' : '')
          }
        />
      </button>
      {expanded && (
        <div className='bg-muted/20 border-t px-3 py-4 @4xl:px-6'>
          <div className='mx-auto max-w-4xl space-y-3'>
            {models.length > 1 && (
              <p className='text-muted-foreground text-xs [overflow-wrap:anywhere]'>
                {e.models}
              </p>
            )}
            {hasData ? (
              <div className='bg-background overflow-x-auto rounded-lg border'>
                <table
                  className='w-full table-fixed text-left text-xs tabular-nums @2xl:text-sm'
                  style={{
                    minWidth:
                      rows.length > 2 ? 120 + rows.length * 160 : undefined,
                  }}
                >
                  <thead>
                    <tr className='border-b'>
                      <th className='text-muted-foreground w-[27%] p-2 font-medium @2xl:px-4'>
                        {t('Channel')}
                      </th>
                      {rows.map((row) => (
                        <th
                          key={row.id}
                          className='p-2 align-top font-medium [overflow-wrap:anywhere] @2xl:px-4'
                        >
                          <span className='text-muted-foreground block text-xs font-normal'>
                            {row.before && row.after
                              ? t('Unchanged')
                              : row.before
                                ? t('Switched from')
                                : t('Switched to')}
                          </span>
                          {row.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className='divide-y'>
                    {comparisonRows(rows, t).map(({ label, values, match }) => (
                      <tr
                        key={label}
                        className={
                          match.includes(e.reason)
                            ? 'bg-muted/45 font-medium'
                            : ''
                        }
                      >
                        <th className='text-muted-foreground px-2 py-2 font-normal @2xl:px-4'>
                          {label}
                        </th>
                        {values.map(({ value, note }, i) => (
                          <td
                            key={rows[i].id}
                            className={
                              'px-2 py-2 [overflow-wrap:anywhere] @2xl:px-4 ' +
                              (match.includes(e.reason)
                                ? issue && rows[i].before && !rows[i].after
                                  ? 'text-rose-700 dark:text-rose-300'
                                  : rows[i].after
                                    ? 'text-primary'
                                    : ''
                                : '')
                            }
                          >
                            {value || '—'}
                            {note && (
                              <span className='text-muted-foreground block text-xs font-normal @2xl:ml-2 @2xl:inline'>
                                {note}
                              </span>
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className='text-sm [overflow-wrap:anywhere]'>
                {e.previous} → {e.selected}
              </div>
            )}
            {e.detail && (
              <details
                open={!hasData}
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
        </div>
      )}
    </article>
  )
}

function comparisonRows(
  rows: SwitchRow[],
  t: ReturnType<typeof useTranslation>['t']
) {
  const cells = rows.map((row) => {
    const m = row.metrics
    return [
      {
        label: t('Success rate'),
        value: m?.rate && Number(m.rate) + '%',
        match: ['rate', 'prefer_success'],
      },
      {
        label: rows.some((r) => r.metrics?.duration)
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
          m?.balance &&
          Number(m.balance.value).toFixed(2) + ' ' + m.balance.unit,
        note: m?.balance && '≥' + m.balance.floor + ' ' + m.balance.unit,
        match: ['balance'],
      },
      ...(rows.some((r) => r.metrics?.cache)
        ? [
            {
              label: t('Cache hit rate') + ' P10',
              value: m?.cache && m.cache + '%',
              note: '',
              match: ['cache_low', 'prefer_cache'],
            },
          ]
        : []),
    ]
  })
  return cells[0].map(({ label, match }, index) => ({
    label,
    match,
    values: cells.map((items) => ({
      note: 'note' in items[index] ? items[index].note : undefined,
      value: items[index].value,
    })),
  }))
}
