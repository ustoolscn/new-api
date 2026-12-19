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
import { VChart } from '@visactor/react-vchart'
import { BarChart3 } from 'lucide-react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { useChartTheme } from '@/lib/use-chart-theme'
import { VCHART_OPTION } from '@/lib/vchart'

import { formatTokens } from '../lib/format'
import type { ModelHistorySeries, ModelRanking, RankingPeriod } from '../types'

const PERIOD_DESCRIPTIONS: Record<RankingPeriod, string> = {
  today: 'Hourly token usage (24h)',
  week: 'Weekly token usage',
  month: 'Daily token usage (30d)',
  year: 'Weekly token usage (1y)',
}

const MODEL_SERIES_PALETTE = [
  '#0284c7',
  '#10b981',
  '#f59e0b',
  '#8b5cf6',
  '#ec4899',
  '#06b6d4',
  '#f97316',
  '#6366f1',
  '#84cc16',
  '#94a3b8',
]

const TOOLTIP_MAX_ROWS = 8

type ModelsTrendChartCardProps = {
  history: ModelHistorySeries
  rows: ModelRanking[]
  period: RankingPeriod
}

/**
 * Compact half-width stacked bar chart for model token volume trends.
 * Pairs side-by-side at equal height with MarketShareChartCard.
 */
export function ModelsTrendChartCard(props: ModelsTrendChartCardProps) {
  const { t } = useTranslation()
  const { resolvedTheme, themeReady } = useChartTheme()
  const chartTextColor =
    resolvedTheme === 'dark'
      ? 'rgba(255, 255, 255, 0.68)'
      : 'rgba(15, 23, 42, 0.58)'
  const chartGridColor =
    resolvedTheme === 'dark'
      ? 'rgba(255, 255, 255, 0.10)'
      : 'rgba(15, 23, 42, 0.10)'

  const modelColorMap = useMemo(() => {
    const map: Record<string, string> = {}
    props.history.models.forEach((m, idx) => {
      map[m.name] = MODEL_SERIES_PALETTE[idx % MODEL_SERIES_PALETTE.length]
    })
    return map
  }, [props.history.models])

  const orderedPoints = useMemo(() => {
    const order = new Map(
      props.history.models.map((m, idx) => [m.name, idx] as const)
    )
    return [...props.history.points].sort((a, b) => {
      const tsCmp = a.ts.localeCompare(b.ts)
      if (tsCmp !== 0) return tsCmp
      return (order.get(a.model) ?? 999) - (order.get(b.model) ?? 999)
    })
  }, [props.history])

  const totalTokens = useMemo(
    () => props.rows.reduce((s, r) => s + r.total_tokens, 0),
    [props.rows]
  )

  const spec = useMemo(() => {
    if (orderedPoints.length === 0) return null
    return {
      type: 'bar' as const,
      data: [{ id: 'models-history', values: orderedPoints }],
      xField: 'label',
      yField: 'tokens',
      seriesField: 'model',
      stack: true,
      padding: { top: 8, right: 8, bottom: 2, left: 4 },
      color: { specified: modelColorMap },
      legends: { visible: false },
      axes: [
        {
          orient: 'bottom',
          label: {
            style: { fill: chartTextColor, fontSize: 10 },
            autoHide: true,
            autoLimit: true,
          },
          tick: { visible: false },
        },
        {
          orient: 'left',
          tick: { tickCount: 4 },
          label: {
            formatMethod: (val: number | string) => formatTokens(Number(val)),
            style: { fill: chartTextColor, fontSize: 10 },
          },
          grid: {
            visible: true,
            style: { lineDash: [3, 3], stroke: chartGridColor },
          },
        },
      ],
      tooltip: {
        mark: {
          content: [
            {
              key: (datum: Record<string, unknown>) =>
                String(datum?.model ?? ''),
              value: (datum: Record<string, unknown>) =>
                formatTokens(Number(datum?.tokens) || 0),
            },
          ],
        },
        dimension: {
          title: {
            value: (datum: Record<string, unknown>) =>
              String(datum?.label ?? ''),
          },
          content: [
            {
              key: (datum: Record<string, unknown>) =>
                String(datum?.model ?? ''),
              value: (datum: Record<string, unknown>) =>
                Number(datum?.tokens) || 0,
            },
          ],
          updateContent: (
            array: Array<{ key: string; value: string | number }>
          ) => {
            array.sort((a, b) => Number(b.value) - Number(a.value))
            const sum = array.reduce((s, x) => s + (Number(x.value) || 0), 0)
            const visible = array.slice(0, TOOLTIP_MAX_ROWS)
            const overflow = array.slice(TOOLTIP_MAX_ROWS)
            const result = visible.map((item) => ({
              key: item.key,
              value: formatTokens(Number(item.value) || 0),
            }))
            if (overflow.length > 0) {
              const otherSum = overflow.reduce(
                (s, item) => s + (Number(item.value) || 0),
                0
              )
              result.push({
                key: t('+{{count}} more', { count: overflow.length }),
                value: formatTokens(otherSum),
              })
            }
            result.unshift({ key: t('Total:'), value: formatTokens(sum) })
            return result
          },
        },
      },
      animationAppear: { duration: 400 },
    }
  }, [chartGridColor, chartTextColor, modelColorMap, orderedPoints, t])

  const topLegend = props.history.models.slice(0, 4)

  return (
    <div
      data-hairline-surface=''
      data-cinematic-card='panel'
      className='bg-card/85 flex h-full flex-col overflow-hidden rounded-xl border'
    >
      <header className='border-border/60 flex items-center justify-between gap-3 border-b px-4 py-2.5'>
        <div className='flex min-w-0 items-baseline gap-2'>
          <h2 className='text-foreground inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold tracking-tight'>
            <BarChart3 className='text-primary size-3.5' />
            {t('Top Models')}
          </h2>
          <span className='text-muted-foreground hidden truncate text-xs sm:inline'>
            {t(PERIOD_DESCRIPTIONS[props.period])}
          </span>
        </div>
        <span className='text-foreground shrink-0 font-mono text-xs font-semibold tabular-nums'>
          {formatTokens(totalTokens)}{' '}
          <span className='text-muted-foreground font-normal'>
            {t('tokens')}
          </span>
        </span>
      </header>

      <div className='flex flex-1 flex-col justify-between px-3.5 pt-2.5 pb-3'>
        <div className='h-[180px] w-full'>
          {themeReady && spec ? (
            <VChart
              key={`models-history-${resolvedTheme}-${props.period}`}
              spec={{
                ...spec,
                theme: resolvedTheme === 'dark' ? 'dark' : 'light',
                background: 'transparent',
              }}
              option={VCHART_OPTION}
            />
          ) : (
            <div className='text-muted-foreground/80 flex h-full items-center justify-center text-xs'>
              {t('No history data available')}
            </div>
          )}
        </div>

        {topLegend.length > 0 && (
          <div className='border-border/50 mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-t pt-2'>
            {topLegend.map((m) => (
              <span
                key={m.name}
                className='text-muted-foreground inline-flex max-w-[160px] items-center gap-1.5 text-[11px]'
              >
                <span
                  aria-hidden
                  className='size-2 shrink-0 rounded-full'
                  style={{ backgroundColor: modelColorMap[m.name] }}
                />
                <span className='truncate font-mono'>{m.name}</span>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export { ModelsTrendChartCard as ModelsSection }
