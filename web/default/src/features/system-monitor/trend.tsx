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
import { Activity } from 'lucide-react'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from 'recharts'

import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart'
import dayjs from '@/lib/dayjs'
import { formatTrafficSize } from '@/lib/format'
import { cn } from '@/lib/utils'

import { latency, type trendData } from './metrics'
import { resourcePercent } from './resources'

type Series = 'latency' | 'traffic' | 'rate' | 'resources'

const keys = {
  latency: ['p50', 'p75', 'p90'],
  traffic: ['inbound', 'outbound'],
  rate: ['rps', 'failed'],
  resources: ['cpu', 'memory', 'disk'],
} as const

type FieldKey = (typeof keys)[Series][number]

const axisWidth: Record<Series, number> = {
  latency: 64,
  rate: 56,
  traffic: 82,
  resources: 46,
}

function seriesValue(series: Series, value: number) {
  if (series === 'resources') return resourcePercent(value)
  if (series === 'latency') return latency(value)
  if (series === 'traffic') return `${formatTrafficSize(value)}/s`
  return value.toLocaleString(undefined, { maximumFractionDigits: 3 })
}

function latestPointValue(
  data: ReturnType<typeof trendData>,
  key: FieldKey
): number | null {
  for (let i = data.length - 1; i >= 0; i--) {
    const v = data[i]?.[key]
    if (v != null && Number.isFinite(v)) return v
  }
  return null
}

export function Trend({
  data,
  series,
  className,
}: {
  data: ReturnType<typeof trendData>
  series: Series
  className?: string
}) {
  const { t } = useTranslation()
  const gradientPrefix = useId().replaceAll(':', '')

  const config = {
    cpu: { label: t('CPU'), color: 'var(--chart-1)' },
    memory: { label: t('Memory'), color: 'var(--chart-3)' },
    disk: { label: t('Disk'), color: 'var(--warning)' },
    p50: { label: 'P50', color: 'var(--chart-5)' },
    p75: { label: 'P75', color: 'var(--chart-1)' },
    p90: { label: 'P90', color: 'var(--warning)' },
    inbound: { label: t('Inbound'), color: 'var(--chart-2)' },
    outbound: { label: t('Outbound'), color: 'var(--chart-3)' },
    rps: { label: t('Requests per second'), color: 'var(--chart-1)' },
    failed: { label: t('Errors per second'), color: 'var(--destructive)' },
  } satisfies ChartConfig

  const fields = keys[series]
  const hasData = fields.some((key) => data.some((point) => point[key] != null))
  const isolated = fields.some((key) =>
    data.some(
      (point, index) =>
        point[key] != null &&
        data[index - 1]?.[key] == null &&
        data[index + 1]?.[key] == null
    )
  )

  const heightClass = series === 'resources' ? 'h-44 sm:h-48' : 'h-52 sm:h-56'

  if (!hasData) {
    return (
      <div
        className={cn(
          'border-border/70 bg-muted/20 text-muted-foreground flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed text-xs',
          heightClass,
          className
        )}
      >
        <Activity className='size-4 opacity-50' aria-hidden />
        <span>{t('No samples in this window')}</span>
      </div>
    )
  }

  return (
    <div className={cn('min-w-0 space-y-2.5', className)}>
      <div className='flex flex-wrap items-center gap-2 text-xs'>
        {fields.map((key) => {
          const latest = latestPointValue(data, key)
          return (
            <span
              key={key}
              className='bg-muted/45 border-border/50 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5'
            >
              <span
                className='size-2 shrink-0 rounded-full'
                style={{ backgroundColor: config[key].color }}
              />
              <span className='text-muted-foreground'>{config[key].label}</span>
              {latest != null && (
                <span className='text-foreground font-mono font-medium tabular-nums'>
                  {seriesValue(series, latest)}
                </span>
              )}
            </span>
          )
        })}
      </div>
      <ChartContainer
        className={cn('aspect-auto w-full', heightClass)}
        config={config}
      >
        <AreaChart
          accessibilityLayer
          data={data}
          margin={{ top: 8, right: 10, bottom: 0, left: 0 }}
        >
          <defs>
            {fields.map((key) => (
              <linearGradient
                key={key}
                id={`${gradientPrefix}-${key}`}
                x1='0'
                y1='0'
                x2='0'
                y2='1'
              >
                <stop
                  offset='5%'
                  stopColor={`var(--color-${key})`}
                  stopOpacity={0.22}
                />
                <stop
                  offset='95%'
                  stopColor={`var(--color-${key})`}
                  stopOpacity={0.01}
                />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid
            vertical={false}
            strokeDasharray='3 3'
            strokeOpacity={0.55}
          />
          <XAxis
            dataKey='start'
            tickLine={false}
            axisLine={false}
            tickMargin={10}
            minTickGap={28}
            tickFormatter={(value: number) => dayjs.unix(value).format('HH:mm')}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            tickMargin={6}
            width={axisWidth[series]}
            domain={[0, series === 'resources' ? 100 : 'auto']}
            tickFormatter={(value: number) => seriesValue(series, value)}
          />
          <ChartTooltip
            cursor={{
              stroke: 'var(--border)',
              strokeWidth: 1,
              strokeDasharray: '3 3',
            }}
            content={
              <ChartTooltipContent
                labelFormatter={(_, payload) => {
                  const start = payload?.[0]?.payload?.start
                  return start != null
                    ? dayjs.unix(Number(start)).format('MM-DD HH:mm')
                    : ''
                }}
                formatter={(value, name) => {
                  const fieldKey = name as keyof typeof config
                  const itemConfig = config[fieldKey]
                  return (
                    <div className='flex w-full items-center justify-between gap-4'>
                      <span className='inline-flex items-center gap-1.5'>
                        <span
                          className='size-2 shrink-0 rounded-full'
                          style={{ backgroundColor: itemConfig?.color }}
                        />
                        <span className='text-muted-foreground'>
                          {itemConfig?.label ?? name}
                        </span>
                      </span>
                      <span className='text-foreground font-mono font-semibold tabular-nums'>
                        {seriesValue(series, Number(value))}
                      </span>
                    </div>
                  )
                }}
              />
            }
          />
          {fields.map((key) => (
            <Area
              key={key}
              dataKey={key}
              type='monotone'
              stroke={`var(--color-${key})`}
              fill={`url(#${gradientPrefix}-${key})`}
              strokeWidth={2}
              isAnimationActive={false}
              dot={data.length <= 2 || isolated ? { r: 2.5 } : false}
              activeDot={{ r: 4, strokeWidth: 2 }}
            />
          ))}
        </AreaChart>
      </ChartContainer>
    </div>
  )
}
