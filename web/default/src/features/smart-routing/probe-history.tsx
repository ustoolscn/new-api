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
import { useState } from 'react'
import type { Health } from './group-settings'

export type Check = { at: number; verdict: string }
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
  const current = selected && history.includes(selected) ? selected : history[0]
  const verdict = (item: Check) => {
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
  return (
    <div className='grid gap-1.5 sm:gap-3 sm:grid-cols-[9.25rem_minmax(0,1fr)_7.5rem] items-center text-xs tabular-nums'>
      <div>
        <div className='flex items-baseline justify-between gap-1'>
          <span className='font-medium'>{label}</span>
          <strong className={bad ? 'text-destructive' : ''}>{rate}</strong>
        </div>
        <div className='flex justify-between gap-1 text-muted-foreground mt-0.5'>
          <span>
            {minutes} {t('Minutes')}
          </span>
          <span>
            {passed} / {count}
          </span>
        </div>
      </div>
      <div
        className='flex gap-0.5 h-7 min-w-0'
        onMouseLeave={() => setSelected(undefined)}
        onBlur={() => setSelected(undefined)}
      >
        {Array.from({ length: 30 }, (_, i) => {
          const item = history[29 - i]
          if (!item) {
            return <span key={i} className='flex-1 rounded-[2px] bg-muted' />
          }
          const description = `${label} · ${new Date(item.at * 1000).toLocaleString()} · ${verdict(item)}`
          return (
            <button
              key={i}
              type='button'
              aria-label={description}
              title={description}
              onMouseEnter={() => setSelected(item)}
              onFocus={() => setSelected(item)}
              onClick={() => setSelected(item)}
              className={`flex-1 min-w-0 rounded-[2px] hover:ring-1 ring-foreground ring-offset-1 ${item.verdict === 'pass' ? 'bg-emerald-500' : 'bg-rose-500'}`}
            />
          )
        })}
      </div>
      <div className='flex sm:block gap-1 text-right'>
        {current ? (
          <>
            <span
              className={
                current.verdict === 'pass'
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
  if (!h.probes && !h.iq_window) {
    return null
  }
  return (
    <div className='space-y-2'>
      <Strip
        label={t('Probes')}
        history={h.probe_history}
        passed={h.probe_passed ?? 0}
        count={h.probes}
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
    </div>
  )
}
