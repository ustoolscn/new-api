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
  return (
    <span
      className={cn(
        'flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 font-normal tabular-nums',
        compact && 'justify-between gap-x-1.5'
      )}
    >
      {(compact ? summaryRanks : detailRanks).map((rank) => {
        const value = values?.[rank] ?? (rank === 'p50' ? median : null)
        return (
          <span
            key={rank}
            className={cn(
              'inline-flex items-baseline gap-x-1 whitespace-nowrap',
              compact && 'flex-col items-start gap-y-0.5'
            )}
          >
            <span className='text-muted-foreground text-[10px] font-medium uppercase'>
              {rank.toUpperCase()}
            </span>
            <strong
              title={value != null ? `${value} ms` : undefined}
              className={cn(
                'text-foreground text-xs font-semibold',
                warning && rank === 'p50' && 'text-destructive'
              )}
            >
              {values?.bucketed && '≈'}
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
}: {
  health?: Health
  minutes?: number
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
    <span className='inline-flex min-w-0 flex-wrap items-center gap-x-5 gap-y-2 text-xs'>
      <span className='text-muted-foreground font-medium'>
        {t('Channel latency · includes matching probes')}
        {!!minutes && <> · {t('{{minutes}} min', { minutes })}</>}
      </span>
      {rows.length === 0 && (
        <span className='text-muted-foreground'>{t('No data')}</span>
      )}
      {rows.map(({ label, value, median }) => (
        <span
          key={label}
          className='inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1'
        >
          <span className='inline-flex items-center gap-1 font-medium'>
            {label}
            {value && (
              <span className='text-muted-foreground text-[11px] font-normal tabular-nums'>
                ({value.samples.toLocaleString()})
              </span>
            )}
          </span>
          <Percentiles
            values={value}
            median={median}
            warning={health?.latency_bad && median != null}
          />
        </span>
      ))}
    </span>
  )
}
