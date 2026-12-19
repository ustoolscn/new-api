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
import { Building2, PieChart } from 'lucide-react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { useChartTheme } from '@/lib/use-chart-theme'
import { VCHART_OPTION } from '@/lib/vchart'

import { formatShare, formatTokens } from '../lib/format'
import type { RankingPeriod, VendorRanking, VendorShareSeries } from '../types'
import { VendorLink } from './entity-links'

const PERIOD_DESCRIPTIONS: Record<RankingPeriod, string> = {
  today: 'Vendor share (24h)',
  week: 'Vendor share by week',
  month: 'Vendor share (30d)',
  year: 'Vendor share (1y)',
}

const VENDOR_COLOURS: Record<string, string> = {
  OpenAI: '#10a37f',
  Anthropic: '#d97757',
  Google: '#4285f4',
  DeepSeek: '#7c5cff',
  Alibaba: '#ff9900',
  xAI: '#1f2937',
  Meta: '#1877f2',
  Moonshot: '#ec4899',
  Zhipu: '#06b6d4',
  Mistral: '#ff7000',
  ByteDance: '#3b82f6',
  Tencent: '#22c55e',
  MiniMax: '#a855f7',
  Cohere: '#fb923c',
  Baidu: '#ef4444',
  Others: '#94a3b8',
}

const FALLBACK_PALETTE = [
  '#0ea5e9',
  '#22c55e',
  '#a855f7',
  '#f97316',
  '#14b8a6',
  '#eab308',
  '#ec4899',
  '#84cc16',
  '#6366f1',
  '#10b981',
  '#f43f5e',
  '#0891b2',
  '#94a3b8',
]

export function buildVendorColourMap(names: string[]): Record<string, string> {
  const result: Record<string, string> = {}
  let fallbackIdx = 0
  for (const name of names) {
    if (VENDOR_COLOURS[name]) {
      result[name] = VENDOR_COLOURS[name]
    } else {
      result[name] = FALLBACK_PALETTE[fallbackIdx % FALLBACK_PALETTE.length]
      fallbackIdx += 1
    }
  }
  return result
}

const MAX_VENDORS_IN_LIST = 10

type MarketShareChartCardProps = {
  history: VendorShareSeries
  rows: VendorRanking[]
  period: RankingPeriod
  colourMap?: Record<string, string>
}

/**
 * Compact half-width 100%-stacked bar chart for vendor market share trends.
 * Pairs side-by-side at equal height with ModelsTrendChartCard.
 */
export function MarketShareChartCard(props: MarketShareChartCardProps) {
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

  const colourMap = useMemo(
    () =>
      props.colourMap ??
      buildVendorColourMap(props.history.vendors.map((v) => v.name)),
    [props.colourMap, props.history.vendors]
  )

  const orderedPoints = useMemo(() => {
    const order = new Map(
      props.history.vendors.map((v, idx) => [v.name, idx] as const)
    )
    return [...props.history.points].sort((a, b) => {
      const tsCmp = a.ts.localeCompare(b.ts)
      if (tsCmp !== 0) return tsCmp
      return (order.get(a.vendor) ?? 999) - (order.get(b.vendor) ?? 999)
    })
  }, [props.history])

  const spec = useMemo(() => {
    if (orderedPoints.length === 0) return null
    return {
      type: 'bar' as const,
      data: [{ id: 'vendor-share', values: orderedPoints }],
      xField: 'label',
      yField: 'share',
      seriesField: 'vendor',
      stack: true,
      padding: { top: 8, right: 8, bottom: 2, left: 4 },
      paddingInner: 0.16,
      legends: { visible: false },
      color: { specified: colourMap },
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
          min: 0,
          max: 1,
          tick: { tickCount: 3 },
          label: {
            formatMethod: (val: number | string) =>
              `${Math.round(Number(val) * 100)}%`,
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
                String(datum?.vendor ?? ''),
              value: (datum: Record<string, unknown>) =>
                `${(Number(datum?.share) * 100).toFixed(1)}% · ${formatTokens(Number(datum?.tokens) || 0)}`,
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
                String(datum?.vendor ?? ''),
              value: (datum: Record<string, unknown>) =>
                Number(datum?.share) || 0,
            },
          ],
          updateContent: (
            array: Array<{ key: string; value: string | number }>
          ) => {
            return array
              .filter((item) => Number(item.value) > 0.001)
              .sort((a, b) => Number(b.value) - Number(a.value))
              .map((item) => ({
                key: item.key,
                value: `${(Number(item.value) * 100).toFixed(1)}%`,
              }))
          },
        },
      },
      animationAppear: { duration: 400 },
    }
  }, [chartGridColor, chartTextColor, colourMap, orderedPoints])

  const topVendor = props.rows[0]
  const topLegend = props.history.vendors.slice(0, 5)

  return (
    <div
      data-hairline-surface=''
      data-cinematic-card='panel'
      className='bg-card/85 flex h-full flex-col overflow-hidden rounded-xl border'
    >
      <header className='border-border/60 flex items-center justify-between gap-3 border-b px-4 py-2.5'>
        <div className='flex min-w-0 items-baseline gap-2'>
          <h2 className='text-foreground inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold tracking-tight'>
            <PieChart className='text-primary size-3.5' />
            {t('Market Share')}
          </h2>
          <span className='text-muted-foreground hidden truncate text-xs sm:inline'>
            {t(PERIOD_DESCRIPTIONS[props.period])}
          </span>
        </div>
        {topVendor && (
          <span className='text-muted-foreground shrink-0 font-mono text-xs tabular-nums'>
            {topVendor.vendor}{' '}
            <strong className='text-foreground font-semibold'>
              {formatShare(topVendor.share)}
            </strong>
          </span>
        )}
      </header>

      <div className='flex flex-1 flex-col justify-between px-3.5 pt-2.5 pb-3'>
        <div className='h-[180px] w-full'>
          {themeReady && spec ? (
            <VChart
              key={`vendor-share-${resolvedTheme}-${props.period}`}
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
            {topLegend.map((v) => (
              <span
                key={v.name}
                className='text-muted-foreground inline-flex items-center gap-1.5 text-[11px]'
              >
                <span
                  aria-hidden
                  className='size-2 shrink-0 rounded-full'
                  style={{ backgroundColor: colourMap[v.name] ?? '#94a3b8' }}
                />
                <span>{v.name}</span>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export function VendorShareCard(props: {
  rows: VendorRanking[]
  colourMap: Record<string, string>
}) {
  const { t } = useTranslation()
  const visible = props.rows.slice(0, MAX_VENDORS_IN_LIST)
  const maxShare = Math.max(visible[0]?.share ?? 0, 0.01)

  return (
    <div
      data-hairline-surface=''
      data-cinematic-card='panel'
      className='bg-card/85 overflow-hidden rounded-xl border'
    >
      <header className='border-border/60 flex items-center justify-between gap-2 border-b px-4 py-2.5'>
        <h3 className='text-foreground inline-flex items-center gap-1.5 text-sm font-semibold tracking-tight'>
          <Building2 className='text-primary size-3.5' />
          {t('By model author')}
        </h3>
        <span className='text-muted-foreground font-mono text-xs tabular-nums'>
          {visible.length}
        </span>
      </header>

      {visible.length === 0 ? (
        <div className='text-muted-foreground/80 px-4 py-8 text-center text-xs'>
          {t('No vendor data available')}
        </div>
      ) : (
        <ul className='divide-border/50 divide-y'>
          {visible.map((vendor) => {
            const color = props.colourMap[vendor.vendor] ?? '#94a3b8'
            const barWidth = Math.max(4, Math.round((vendor.share / maxShare) * 100))
            return (
              <li
                key={vendor.vendor}
                className='hover:bg-muted/30 flex items-center gap-2.5 px-4 py-2 transition-colors'
              >
                <span className='text-muted-foreground w-4 shrink-0 text-right font-mono text-[11px] tabular-nums'>
                  {vendor.rank}
                </span>
                <span
                  aria-hidden
                  className='size-2 shrink-0 rounded-full'
                  style={{ backgroundColor: color }}
                />
                <div className='min-w-0 flex-1'>
                  <div className='flex items-center justify-between gap-2'>
                    <VendorLink
                      vendor={vendor.vendor}
                      className='text-foreground truncate text-xs font-medium'
                    >
                      {vendor.vendor}
                    </VendorLink>
                    <div className='flex shrink-0 items-baseline gap-2 font-mono text-xs tabular-nums'>
                      <span className='text-foreground font-semibold'>
                        {formatTokens(vendor.total_tokens)}
                      </span>
                      <span className='text-muted-foreground w-10 text-right text-[11px]'>
                        {formatShare(vendor.share)}
                      </span>
                    </div>
                  </div>
                  <div className='bg-muted/60 mt-1 h-1 w-full overflow-hidden rounded-full'>
                    <div
                      className='h-full rounded-full transition-all'
                      style={{ width: `${barWidth}%`, backgroundColor: color }}
                    />
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

export { MarketShareChartCard as MarketShareSection }
