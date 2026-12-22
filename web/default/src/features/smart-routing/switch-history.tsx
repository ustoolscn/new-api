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
  Timer,
  TimerReset,
  BrainCircuit,
  Layers,
  Cpu,
  Wallet,
  Gauge,
  History,
  Database,
  CircleCheck,
  MoveRight,
  ArrowDownUp,
  ChevronDown,
  CircleDollarSign,
  Search,
  X,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { toIntlLocale } from '@/i18n/languages'
import { api } from '@/lib/api'

import {
  intervalText,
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
    recovering: t('Awaiting recovery'),
    rate: t('Success rate below threshold'),
    long_rate: t('Long-term success rate below threshold'),
    duration: t('Image duration above threshold'),
    latency: t('First token above threshold'),
    ranking: t('Cost and health ranking'),
    restore: t('Configured priority restored'),
    samples: t('Channel health not recently confirmed'),
  }

  const search = model.trim().toLowerCase()
  const entries = query.data?.filter((e) =>
    e.models.toLowerCase().includes(search)
  )
  return (
    <section className='@container min-w-0 space-y-3'>
      <div className='flex flex-wrap items-center gap-2 pb-2'>
        <h3 className='mr-auto flex w-full items-center gap-2 text-base font-semibold @2xl:w-auto'>
          <History className='text-primary size-5' />
          {t('Switch history')}
          <span className='bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-xs tabular-nums'>
            {entries?.length}
          </span>
        </h3>
        <label className='bg-background focus-within:ring-ring/40 flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border px-3 focus-within:ring-2 @2xl:w-56 @2xl:flex-none'>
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
          className='hover:bg-muted inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium aria-pressed:border-rose-500/25 aria-pressed:bg-rose-500/10 aria-pressed:text-rose-700 dark:aria-pressed:text-rose-300'
        >
          <Activity aria-hidden className='size-4 text-rose-500' />
          {t('Health issues only')}
        </button>
      </div>
      {query.isError && <p>{t('Failed to load')}</p>}
      {!query.isError && !entries && <p>{t('Loading')}</p>}
      {!query.isError && entries?.length === 0 && (
        <p className='text-muted-foreground rounded-lg border border-dashed p-8 text-center text-sm'>
          {t('No data')}
        </p>
      )}
      {!query.isError && !!entries?.length && (
        <div>
          {entries.map((e) => (
            <SwitchEntry
              key={e.id}
              event={e}
              search={search}
              reason={
                e.reason === 'rate' &&
                /#\d+ (?:combined|real) \d+\//.test(e.detail)
                  ? t('Short-term success rate below threshold')
                  : reasons[e.reason] || e.reason
              }
            />
          ))}
        </div>
      )}
    </section>
  )
}

const tones = [
  'bg-amber-500/15 text-amber-800 dark:text-amber-300',
  'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300',
  'bg-cyan-500/15 text-cyan-800 dark:text-cyan-300',
  'bg-violet-500/15 text-violet-700 dark:text-violet-300',
  'bg-teal-500/15 text-teal-800 dark:text-teal-300',
  'bg-orange-500/15 text-orange-800 dark:text-orange-300',
  'bg-sky-500/15 text-sky-800 dark:text-sky-300',
]
function ChannelLabel({ name }: { name: string }) {
  const parts = name.match(/^(#\d+)\s+(.+)$/)
  const label = parts?.[2] ?? name
  return (
    <span className='flex min-w-0 items-center gap-2' title={name}>
      <span
        aria-hidden
        className={`grid size-8 shrink-0 place-items-center rounded-lg text-sm font-bold ${
          tones[Number(parts?.[1].slice(1) ?? 0) % tones.length]
        }`}
      >
        {[...label][0]}
      </span>
      <span className='min-w-0'>
        <span className='block truncate font-semibold'>{label}</span>
        <span className='text-muted-foreground block truncate text-xs tabular-nums'>
          {parts?.[1]}
        </span>
      </span>
    </span>
  )
}
function metricIcon(key: string) {
  switch (key) {
    case 'rate':
    case 'long_rate':
    case 'prefer_success':
      return CircleCheck
    case 'duration':
    case 'latency':
    case 'prefer_latency':
      return Timer
    case 'slow':
      return Gauge
    case 'balance':
      return Wallet
    case 'iq':
    case 'iq_latest':
      return BrainCircuit
    case 'cache_low':
    case 'prefer_cache':
      return Database
    case 'cost':
      return CircleDollarSign
    default:
      return ArrowDownUp
  }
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
  const { t, i18n } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const rows = switchRows(e)
  const from = rows.filter((r) => r.before && !r.after)
  const to = rows.filter((r) => r.after && !r.before)
  const before = from.length === 1 ? switchValue(e.reason, from[0]) : ''
  const after = to.length === 1 ? switchValue(e.reason, to[0]) : ''
  const date = new Date(e.stamp * 1000)
  const issue = e.health_related
  const models = e.models.split(', ')

  const displayed =
    models.find((name) => name.toLowerCase().includes(search)) ?? models[0]
  const gap = e.interval_seconds?.[displayed]

  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const Icon = metricIcon(e.reason)
  const hasData = rows.some((row) => row.metrics)
  let tone = 'bg-blue-500/10 text-blue-700 dark:text-blue-300'
  if (issue) tone = 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
  else if (e.reason === 'cost') {
    tone = 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
  }
  function direction(row: SwitchRow) {
    if (row.before && row.after) return t('Unchanged')
    return row.before ? t('Switched from') : t('Switched to')
  }
  function textTone(row: SwitchRow, matched: boolean) {
    if (!matched) return ''
    if (issue && row.before && !row.after) {
      return 'text-rose-700 dark:text-rose-300'
    }
    return row.after ? 'text-primary' : ''
  }
  function barTone(row: SwitchRow, matched: boolean) {
    if (row.after) return 'bg-teal-500'
    return matched && issue ? 'bg-rose-500' : 'bg-slate-400'
  }
  return (
    <article className='@4xl:before:bg-border relative min-w-0 pb-3 text-sm first:before:top-10 last:pb-0 last:before:bottom-[calc(100%-2.5rem)] @4xl:pl-40 @4xl:before:absolute @4xl:before:inset-y-0 @4xl:before:left-[8.25rem] @4xl:before:w-px'>
      <div
        className={`bg-card overflow-clip rounded-xl border transition-colors ${
          expanded ? 'border-primary/35' : 'hover:border-muted-foreground/40'
        }`}
      >
        <button
          type='button'
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className='focus-visible:ring-primary grid w-full min-w-0 cursor-pointer items-center gap-3 px-3 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset @4xl:min-h-20 @4xl:grid-cols-[minmax(8rem,1fr)_minmax(18rem,2fr)_minmax(11rem,1.15fr)_1.5rem] @4xl:px-5'
        >
          <time
            dateTime={date.toISOString()}
            className='flex items-center gap-2 tabular-nums @4xl:absolute @4xl:top-2.5 @4xl:left-0 @4xl:w-36 @4xl:justify-between'
          >
            <span className='flex flex-wrap items-center gap-2 pr-7 @4xl:flex-col @4xl:items-start @4xl:gap-0.5 @4xl:pr-0'>
              <span className='font-semibold'>
                {date.toLocaleTimeString(undefined, {
                  hourCycle: 'h23',
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                })}
              </span>
              <span className='text-muted-foreground text-xs'>
                {date.toLocaleDateString()}
              </span>
              {e.reason !== 'reenabled' && (
                <span
                  className='inline-flex max-w-full items-center gap-1 rounded-md bg-sky-500/10 px-1.5 py-0.5 text-xs font-medium text-sky-800 dark:text-sky-300'
                  title={
                    t('Since last switch') +
                    (gap
                      ? ' · ' +
                        new Date((e.stamp - gap) * 1000).toLocaleString()
                      : '')
                  }
                >
                  <TimerReset className='size-3.5 shrink-0' />
                  <span className='sr-only'>{t('Since last switch')}</span>
                  {gap ? intervalText(gap, locale) : '—'}
                </span>
              )}
            </span>
            <span
              title={issue ? t('Health issue') : reason}
              className='bg-background ring-background hidden size-6 place-items-center rounded-full ring-4 @4xl:grid'
            >
              <span
                className={`grid size-6 place-items-center rounded-full ${tone}`}
              >
                {issue ? (
                  <Activity className='size-4' />
                ) : (
                  <Icon className='size-4' />
                )}
              </span>
            </span>
          </time>
          <span className='flex min-w-0 items-center gap-2 @4xl:flex-col @4xl:items-start @4xl:gap-1.5'>
            <span
              className='inline-flex max-w-[45%] items-center gap-1 rounded-md bg-violet-500/10 px-2 py-0.5 text-xs font-medium text-violet-700 @4xl:max-w-full dark:text-violet-300'
              title={e.group}
            >
              <Layers className='size-3 shrink-0' />
              <span className='truncate'>{e.group}</span>
            </span>
            <span
              className='flex max-w-full min-w-0 items-center gap-1.5 text-xs font-medium @5xl:text-sm'
              title={e.models}
            >
              <Cpu className='text-muted-foreground size-3.5 shrink-0' />
              <span className='truncate'>{displayed}</span>
              {models.length > 1 && (
                <span className='text-muted-foreground'>
                  +{models.length - 1}
                </span>
              )}
            </span>
          </span>
          <span className='grid min-w-0 grid-cols-[1fr_2rem_1fr] items-center gap-1.5 @5xl:grid-cols-[1fr_3rem_1fr] @5xl:gap-3'>
            <span className='min-w-0'>
              <span className='sr-only'>{t('Switched from')}</span>
              <ChannelLabel name={e.previous} />
            </span>
            <span className='text-primary flex items-center justify-center'>
              <span className='border-primary/50 flex-1 border-t border-dashed' />
              <MoveRight className='size-5 shrink-0' />
            </span>
            <span className='min-w-0'>
              <span className='sr-only'>{t('Switched to')}</span>
              <ChannelLabel name={e.selected} />
            </span>
          </span>
          <span className='flex flex-wrap items-center gap-2 @4xl:flex-col @4xl:items-start @4xl:gap-1.5'>
            <span
              title={issue ? t('Health issue') : reason}
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
                tone
              }`}
            >
              <Icon className='size-3.5 shrink-0' />
              {reason}
            </span>
            {before && (
              <span className='flex flex-wrap items-center gap-1 text-xs font-medium tabular-nums @4xl:pl-1'>
                {before}
                {e.reason === 'latency' && from[0]?.metrics?.samples && (
                  <span className='text-muted-foreground'>
                    · {t('Requests')} {from[0].metrics.samples}
                  </span>
                )}
                {!issue && after && (
                  <>
                    <MoveRight className='text-muted-foreground size-3' />
                    {after}
                  </>
                )}
              </span>
            )}
          </span>
          <span className='bg-muted text-muted-foreground absolute top-3 right-3 grid size-6 place-items-center rounded-full @4xl:static'>
            <ChevronDown
              className={`size-4 transition-transform ${expanded ? 'rotate-180' : ''}`}
            />
          </span>
        </button>
        {expanded && (
          <div className='bg-muted/20 border-t px-3 py-4 @4xl:px-5'>
            <div className='min-w-0 space-y-3'>
              {e.reason !== 'reenabled' && (
                <div className='text-muted-foreground flex flex-wrap items-center gap-2 text-xs'>
                  <TimerReset className='size-4' />
                  {t('Since last switch')}
                  {models.map((name) => {
                    const seconds = e.interval_seconds?.[name]
                    return (
                      <span
                        key={name}
                        className='bg-background inline-flex flex-wrap items-center gap-2 rounded-md border px-2 py-1 [overflow-wrap:anywhere]'
                      >
                        {name}
                        <strong className='text-foreground'>
                          {seconds ? intervalText(seconds, locale) : '—'}
                        </strong>
                      </span>
                    )
                  })}
                </div>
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
                              {direction(row)}
                            </span>
                            {row.name}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className='divide-y'>
                      {comparisonRows(rows, t).map(
                        ({ label, values, match }) => {
                          const Metric = metricIcon(match[0])
                          return (
                            <tr
                              key={label}
                              className={
                                match.includes(e.reason)
                                  ? 'bg-muted/45 font-medium'
                                  : ''
                              }
                            >
                              <th className='text-muted-foreground px-2 py-2 font-normal @2xl:px-4'>
                                <span className='flex items-center gap-2'>
                                  <Metric className='hidden size-4 @lg:block' />
                                  {label}
                                </span>
                              </th>
                              {values.map(({ value, note, width }, i) => (
                                <td
                                  key={rows[i].id}
                                  className={`px-2 py-2 [overflow-wrap:anywhere] @2xl:px-4 ${textTone(
                                    rows[i],
                                    match.includes(e.reason)
                                  )}`}
                                >
                                  {value || '—'}
                                  {note && (
                                    <span className='text-muted-foreground block text-xs font-normal @2xl:ml-2 @2xl:inline'>
                                      {note}
                                    </span>
                                  )}
                                  {width !== undefined && (
                                    <span
                                      aria-hidden
                                      className='bg-muted mt-1.5 block h-1.5 overflow-hidden rounded-full'
                                    >
                                      <span
                                        className={`block h-full rounded-full ${barTone(
                                          rows[i],
                                          match.includes(e.reason)
                                        )}`}
                                        style={{ width: `${width}%` }}
                                      />
                                    </span>
                                  )}
                                </td>
                              ))}
                            </tr>
                          )
                        }
                      )}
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
      </div>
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
        label: m?.short
          ? t('Short-term success rate')
          : t('Success rate (including probes)'),
        value: m?.rate && `${Number(m.rate)}%`,
        note:
          m?.short &&
          [
            t('{{minutes}} min', { minutes: m.short.window }),
            m.short.fraction,
            m.includesProbes ? t('Requests and probes') : t('Real requests'),
            m.short.enough
              ? `≥${m.short.threshold}%`
              : `${t('Minimum samples')} ${m.short.minimum}`,
          ].join(' · '),
        amount: Number(m?.rate),
        match: ['rate', 'prefer_success'],
      },
      ...(rows.some((r) => r.metrics?.long)
        ? [
            {
              label: t('Long-term success rate'),
              value: m?.long?.rate && `${Number(m.long.rate)}%`,
              note:
                m?.long &&
                [
                  t('{{days}} days', { days: m.long.window }),
                  m.long.fraction,
                  m.includesProbes && m.longProbes
                    ? t('Including probes {{fraction}}', {
                        fraction: m.longProbes,
                      })
                    : t('Real requests'),
                  m.long.enough
                    ? `≥${m.long.threshold}%`
                    : `${t('Minimum samples')} ${m.long.minimum}`,
                ].join(' · '),
              amount: Number(m?.long?.rate),
              match: ['long_rate'],
            },
            {
              label: t('Probes'),
              value: m?.probes,
              note:
                m?.short && t('{{minutes}} min', { minutes: m.short.window }),
              amount: Number.NaN,
              match: ['probe'],
            },
          ]
        : []),
      {
        label: rows.some((r) => r.metrics?.duration)
          ? t('Total time')
          : `${t('First token')} ${m?.percentile ?? ''}`,
        value: seconds(m?.duration ?? m?.latency),
        note: m?.bucket
          ? t('Bucketed TTFT median')
          : m?.samples && `${t('Requests')} ${m.samples}`,
        amount: Number(m?.duration ?? m?.latency),
        match: ['latency', 'duration', 'prefer_latency'],
      },
      {
        label: t('Cost multiplier'),
        value: m?.cost && `×${m.cost}`,
        amount: Number(m?.cost),
        match: ['cost'],
      },
      {
        label: t('Slow first tokens'),
        value: m?.slow && `${m.slow.fraction} · ${Number(m.slow.rate)}%`,
        note:
          m?.slow &&
          `>${seconds(m.slow.ms)} · ${t('Last {{minutes}} min', {
            minutes: Number(m.slow.minutes),
          })}`,
        amount: Number(m?.slow?.rate),
        match: ['slow'],
      },
      {
        label: t('IQ checks'),
        value: m?.iq && `${m.iq.fraction} · ${Number(m.iq.rate)}%`,
        note:
          m?.iq &&
          `${m.iq.verdict === 'pass' ? t('Passed') : t('Failed')} · ≥${Number(
            m.iq.limit
          )}%`,
        amount: Number(m?.iq?.rate),
        match: ['iq', 'iq_latest'],
      },
      {
        label: t('Balance'),
        value:
          m?.balance &&
          `${Number(m.balance.value).toFixed(2)} ${m.balance.unit}`,
        note: m?.balance && `≥${m.balance.floor} ${m.balance.unit}`,
        amount: Number(m?.balance?.value),
        match: ['balance'],
      },
      ...(rows.some((r) => r.metrics?.cache)
        ? [
            {
              label: `${t('Cache hit rate')} P10`,
              value: m?.cache && `${m.cache}%`,
              note: '',
              amount: Number(m?.cache),
              match: ['cache_low', 'prefer_cache'],
            },
          ]
        : []),
    ]
  })
  return cells[0].map(({ label, match }, index) => {
    const max = ['rate', 'long_rate', 'slow', 'iq', 'cache_low'].includes(
      match[0]
    )
      ? 100
      : Math.max(0, ...cells.map((items) => items[index].amount || 0))
    return {
      label,
      match,
      values: cells.map((items) => {
        const item = items[index]
        return {
          note: 'note' in item ? item.note : undefined,
          value: item.value,
          width:
            Number.isFinite(item.amount) && max > 0
              ? Math.max(0, Math.min(100, (100 * item.amount) / max))
              : undefined,
        }
      }),
    }
  })
}
