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
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts'

import {
  ChartContainer,
  ChartTooltip,
  type ChartConfig,
} from '@/components/ui/chart'
import dayjs from '@/lib/dayjs'
import { formatTrafficSize } from '@/lib/format'

import { latency, type trendData } from './metrics'
import { resourcePercent } from './resources'

type Series = 'latency' | 'traffic' | 'rate' | 'resources'
const keys = {
  latency: ['p50', 'p75', 'p90'],
  traffic: ['inbound', 'outbound'],
  rate: ['rps', 'failed'],
  resources: ['cpu', 'memory', 'disk'],
} as const

const axisWidth: Record<Series, number> = {
  latency: 64,
  rate: 64,
  traffic: 82,
  resources: 48,
}

function seriesValue(series: Series, value: number) {
  if (series === 'resources') return resourcePercent(value)
  if (series === 'latency') return latency(value)
  if (series === 'traffic') return `${formatTrafficSize(value)}/s`
  return value.toLocaleString(undefined, { maximumFractionDigits: 3 })
}
export function Trend({
  data,
  series,
}: {
  data: ReturnType<typeof trendData>
  series: Series
}) {
  const { t } = useTranslation()
  const config = {
    cpu: { label: t('CPU'), color: '#0891b2' },
    memory: { label: t('Memory'), color: '#8b5cf6' },
    disk: { label: t('Disk'), color: '#f59e0b' },
    p50: { label: 'P50', color: '#0891b2' },
    p75: { label: 'P75', color: '#8b5cf6' },
    p90: { label: 'P90', color: '#f59e0b' },
    inbound: { label: t('Inbound'), color: '#0891b2' },
    outbound: { label: t('Outbound'), color: '#8b5cf6' },
    rps: { label: t('Requests per second'), color: '#0891b2' },
    failed: { label: t('Errors per second'), color: '#e11d48' },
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
  if (!hasData) {
    return (
      <div className='text-muted-foreground grid h-44 place-items-center text-sm'>
        {t('No samples in this window')}
      </div>
    )
  }
  return (
    <div className='min-w-0 space-y-3'>
      <div className='text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-xs'>
        {fields.map((key) => (
          <span key={key} className='inline-flex items-center gap-1.5'>
            <span
              className='size-2 rounded-full'
              style={{ backgroundColor: config[key].color }}
            />
            {config[key].label}
          </span>
        ))}
      </div>
      <ChartContainer
        className={
          series === 'resources'
            ? 'aspect-auto h-32 w-full'
            : 'aspect-auto h-48 w-full'
        }
        config={config}
      >
        <LineChart
          accessibilityLayer
          data={data}
          margin={{ top: 6, right: 14, bottom: 0, left: 0 }}
        >
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey='start'
            tickLine={false}
            axisLine={false}
            tickMargin={10}
            minTickGap={26}
            tickFormatter={(value: number) => dayjs.unix(value).format('HH:mm')}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={axisWidth[series]}
            domain={[0, series === 'resources' ? 100 : 'auto']}
            tickFormatter={(value: number) => seriesValue(series, value)}
          />
          <ChartTooltip
            labelFormatter={(value) =>
              dayjs.unix(Number(value)).format('MM-DD HH:mm')
            }
            contentStyle={{
              background: 'var(--popover)',
              border: '1px solid var(--border)',
              borderRadius: 10,
            }}
            formatter={(value, name) => [
              seriesValue(series, Number(value)),
              config[name as keyof typeof config]?.label ?? name,
            ]}
          />
          {fields.map((key) => (
            <Line
              key={key}
              dataKey={key}
              type='linear'
              stroke={config[key].color}
              strokeWidth={2}
              isAnimationActive={false}
              dot={data.length <= 2 || isolated ? { r: 2 } : false}
              activeDot={{ r: 3 }}
            />
          ))}
        </LineChart>
      </ChartContainer>
    </div>
  )
}
