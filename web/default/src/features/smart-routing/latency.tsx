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
import { Timer } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { cn } from '@/lib/utils'

import type { Health } from './balance-reading'
import { durationLabel } from './channel-overview'

export type LatencyReadings = {
  samples: number
  p5: number
  p50: number
  p70: number
  p75: number
  p90: number
  bucketed?: boolean
}

export type RouteLatency = {
  ttft?: LatencyReadings
  duration?: LatencyReadings
  image?: LatencyReadings
}

const summaryRanks = ['p50', 'p75', 'p90'] as const
const detailRanks = ['p5', 'p50', 'p70', 'p75', 'p90'] as const

export function Percentiles({
  values,
  median,
  warning,
  compact,
}: {
  values?: LatencyReadings
  median?: number | null
  warning?: boolean
  compact?: boolean
}) {
  if (compact) {
    return (
      <span className='grid w-full min-w-0 grid-cols-3 gap-1.5 font-normal tabular-nums'>
        {summaryRanks.map((rank) => {
          const value = values?.[rank] ?? (rank === 'p50' ? median : null)
          const isPrimary = rank === 'p50'
          const isBad = warning && isPrimary
          return (
            <span
              key={rank}
              className='flex min-w-0 flex-col items-start gap-0.5'
            >
              <span className='text-muted-foreground text-[10px] leading-none font-medium tracking-wide uppercase'>
                {rank.toUpperCase()}
              </span>
              <strong
                title={value != null ? `${value} ms` : undefined}
                className={cn(
                  'max-w-full truncate font-mono text-xs leading-tight tracking-tight',
                  isPrimary
                    ? 'text-foreground font-semibold'
                    : 'text-foreground/80 font-medium',
                  isBad && 'text-red-700 dark:text-red-300'
                )}
              >
                {values?.bucketed && value != null && '≈'}
                {durationLabel(value ?? null)}
              </strong>
            </span>
          )
        })}
      </span>
    )
  }

  return (
    <span className='grid min-w-0 grid-cols-3 gap-x-2 gap-y-1.5 font-normal tabular-nums sm:grid-cols-5'>
      {detailRanks.map((rank) => {
        const value = values?.[rank] ?? (rank === 'p50' ? median : null)
        const isPrimary = rank === 'p50'
        const isBad = warning && isPrimary
        return (
          <span
            key={rank}
            className='flex min-w-0 flex-col items-start gap-0.5'
          >
            <span className='text-muted-foreground text-[10px] leading-none font-medium tracking-wide uppercase'>
              {rank.toUpperCase()}
            </span>
            <strong
              title={value != null ? `${value} ms` : undefined}
              className={cn(
                'font-mono text-xs leading-tight whitespace-nowrap',
                isPrimary
                  ? 'text-foreground font-semibold'
                  : 'text-foreground/85 font-medium',
                isBad && 'text-red-700 dark:text-red-300'
              )}
            >
              {values?.bucketed && value != null && '≈'}
              {durationLabel(value ?? null)}
            </strong>
          </span>
        )
      })}
    </span>
  )
}

export function LatencySummary({
  health,
  minutes,
  showLimitAlert,
}: {
  health?: Health
  minutes?: number
  showLimitAlert?: boolean
}) {
  const { t } = useTranslation()
  const data = health?.latency
  const rows = [
    {
      label: t('First token'),
      value: data?.ttft,
      median: health?.ttft,
    },
    { label: t('Total response time'), value: data?.duration, median: null },
    {
      label: t('Image generation time'),
      value: data?.image,
      median: health?.total_ms,
    },
  ].filter((row) => row.value || row.median != null)

  return (
    <div className='w-full min-w-0 space-y-2 text-xs'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <span className='text-muted-foreground inline-flex flex-wrap items-center gap-1.5 font-medium'>
          <Timer className='size-3.5 shrink-0' aria-hidden />
          <span>{t('Channel latency · includes matching probes')}</span>
          {!!minutes && (
            <span className='bg-muted text-muted-foreground rounded px-1.5 py-0.5 font-mono text-[11px] font-normal tabular-nums'>
              {t('{{minutes}} min', { minutes })}
            </span>
          )}
        </span>
        {showLimitAlert &&
          health?.latency_bad &&
          health.latency_limit != null && (
            <span className='rounded bg-rose-500/10 px-1.5 py-0.5 font-mono text-[11px] font-medium text-red-700 tabular-nums dark:text-red-300'>
              P50 &gt; {health.latency_limit} ms
            </span>
          )}
      </div>

      {rows.length === 0 ? (
        <div className='bg-background/50 border-border/60 text-muted-foreground rounded-lg border border-dashed px-3 py-2 text-xs'>
          {t('No data')}
        </div>
      ) : (
        <div className='bg-background/60 border-border/60 divide-border/50 divide-y rounded-lg border'>
          {rows.map(({ label, value, median }) => (
            <div
              key={label}
              className='grid grid-cols-1 items-center gap-2 px-3 py-2 sm:grid-cols-[minmax(8.5rem,11.5rem)_minmax(0,1fr)]'
            >
              <div className='flex min-w-0 flex-wrap items-center gap-1.5'>
                <span className='text-foreground font-medium'>{label}</span>
                {value && (
                  <span className='bg-muted/80 text-muted-foreground rounded px-1.5 py-px font-mono text-[10px] font-normal tabular-nums'>
                    {value.samples.toLocaleString()}
                  </span>
                )}
              </div>
              <Percentiles
                values={value}
                median={median}
                warning={health?.latency_bad && median != null}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
