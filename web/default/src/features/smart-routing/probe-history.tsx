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
import { Activity, Brain, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import type { Health } from './group-settings'

export type Check = {
  at: number
  verdict?: string
  total?: number
  passed?: number
}
function Strip({
  label,
  history = [],
  passed,
  count,
  minutes,
  bad,
  minimum,
  threshold,
}: {
  label: string
  history?: Check[]
  passed: number
  count: number
  minutes: number
  bad?: boolean
  minimum?: number
  threshold?: number
}) {
  const { t } = useTranslation()
  const [selected, setSelected] = useState<Check>()
  const current =
    selected && history.includes(selected)
      ? selected
      : history.find((item) => item.at)
  const verdict = (item: Check) => {
    if (item.total) {
      return `${item.passed ?? 0}/${item.total}`
    }
    if (item.verdict === 'pass') {
      return t('Passed')
    }
    if (item.verdict === 'error') {
      return t('Request failed')
    }
    if (item.verdict === 'empty') {
      return t('Empty response')
    }
    return t('Failed')
  }
  const time = (at: number) => new Date(at * 1000).toLocaleTimeString()
  const rate = count ? `${((100 * passed) / count).toFixed(2)}%` : '—'
  const iconColor =
    minimum != null
      ? 'bg-violet-500/10 text-violet-600 dark:text-violet-300'
      : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
  const Icon = minimum != null ? Brain : Activity
  return (
    <div className='grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 items-center text-xs tabular-nums'>
      <div className='flex items-center gap-2 row-span-2'>
        <span
          className={`grid place-items-center size-8 rounded-full ${bad ? 'bg-rose-500/10 text-destructive' : iconColor}`}
        >
          <Icon className='size-4' />
        </span>
        <div className='w-20'>
          <div className='text-muted-foreground'>{label}</div>
          <strong
            className={`text-lg tracking-tight ${bad ? 'text-destructive' : ''}`}
          >
            {rate}
          </strong>
        </div>
      </div>
      <div
        className='flex gap-[2px] h-3.5 max-w-44 min-w-0'
        onMouseLeave={() => setSelected(undefined)}
        onBlur={() => setSelected(undefined)}
      >
        {Array.from({ length: 30 }, (_, i) => {
          const item = history[29 - i]
          if (!item?.at) {
            return <span key={i} className='flex-1 rounded-[2px] bg-muted' />
          }
          const percent = item.total
            ? (100 * (item.passed ?? 0)) / item.total
            : 0
          const mixed = percent > 0 && percent < 100
          const ok = item.verdict === 'pass' || percent === 100
          const description = `${label} · ${new Date(item.at * 1000).toLocaleString()} · ${verdict(item)}${item.total ? ` · ${percent.toFixed(2)}%` : ''}`
          return (
            <button
              key={i}
              type='button'
              aria-label={description}
              title={description}
              onMouseEnter={() => setSelected(item)}
              onFocus={() => setSelected(item)}
              onClick={() => setSelected(item)}
              className={`flex flex-col flex-1 min-w-0 rounded-[2px] hover:ring-1 ring-foreground ring-offset-1 ${ok ? 'bg-emerald-500' : 'bg-rose-500'}`}
            >
              {mixed && (
                <span
                  className='block w-full bg-emerald-500 rounded-t-[2px]'
                  style={{ height: `${Math.max(8, Math.min(92, percent))}%` }}
                />
              )}
            </button>
          )
        })}
      </div>
      <div className='flex items-center flex-wrap text-muted-foreground gap-x-2 gap-y-0.5'>
        <span
          title={`${minutes} ${t('Minutes')}`}
          className='font-medium text-foreground border-r pr-2'
        >
          {passed}/{count}
        </span>
        {current ? (
          <>
            <span
              className={
                current.verdict === 'pass' ||
                (!!current.total && current.total === current.passed)
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-destructive'
              }
            >
              {verdict(current)}
            </span>{' '}
            <span className='text-muted-foreground'>{time(current.at)}</span>
          </>
        ) : (
          <span className='text-muted-foreground'>{t('No data')}</span>
        )}
        {minimum != null && (
          <div className='text-muted-foreground'>
            {count < minimum
              ? `${t('Minimum samples')} ${minimum}`
              : `≥ ${threshold}%`}
          </div>
        )}
      </div>
    </div>
  )
}

export function ProbeHistory({
  health: h,
  windowMinutes,
}: {
  health: Health
  windowMinutes: number
}) {
  const { t } = useTranslation()
  if (!h.users && !h.probes && !h.iq_window) {
    return null
  }
  return (
    <div className='space-y-2'>
      <Strip
        label={t('Success rate')}
        history={h.history}
        passed={h.passed ?? 0}
        bad={h.rate_bad}
        count={h.users + h.probes}
        minutes={windowMinutes}
      />
      {!!h.iq_window && (
        <Strip
          label={t('IQ checks')}
          history={h.iq_history}
          passed={h.iq_passed}
          count={h.iq_count}
          minutes={h.iq_window}
          minimum={h.iq_minimum}
          threshold={h.iq_success}
          bad={h.iq_bad}
        />
      )}
      <div className='flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground'>
        <span>
          {t('Requests')} {h.users} · {t('Probes')} {h.probes}
        </span>
        {h.rate_bad && h.recovery_count != null && (
          <span
            className={
              h.recovered
                ? 'text-sky-700 dark:text-sky-300'
                : 'text-amber-700 dark:text-amber-400'
            }
          >
            {t('Consecutive recovery probes')} {h.recovery_count}{' '}
            {h.recovered && t('Passed')}
          </span>
        )}
        {h.slow_timed > 0 && (
          <div
            className={
              h.slow_bad
                ? 'text-xs font-medium text-destructive'
                : 'text-xs text-muted-foreground'
            }
          >
            {h.slow_bad && <TriangleAlert className='inline size-3 mr-1' />}
            {t('Slow first tokens')} · {h.slow_window} {t('Minutes')} · &gt;{' '}
            {h.slow_ms / 1000} s · {h.slow_count}/{h.slow_timed} (
            {h.slow_rate.toFixed(2)}%)
          </div>
        )}
        {h.iq_latest_bad && (
          <div className='text-xs text-destructive'>
            {t('Latest IQ check failed')}
          </div>
        )}
      </div>
    </div>
  )
}
