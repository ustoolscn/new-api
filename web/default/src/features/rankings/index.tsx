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
import { useNavigate, useSearch } from '@tanstack/react-router'
import { ArrowUpRight, Flame, Layers, Sparkles, Trophy } from 'lucide-react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { PublicLayout } from '@/components/layout'
import { PageTransition } from '@/components/page-transition'
import { Skeleton } from '@/components/ui/skeleton'
import { useThemeCustomization } from '@/context/theme-customization-provider'
import { getLobeIcon } from '@/lib/lobe-icon'

import {
  GrowthText,
  MarketShareChartCard,
  ModelLeaderboardCard,
  ModelLink,
  ModelsTrendChartCard,
  PulseSection,
  RankingsHero,
  VendorLink,
  VendorShareCard,
  buildVendorColourMap,
} from './components'
import { useRankings } from './hooks/use-rankings'
import { formatShare, formatTokens } from './lib/format'
import type { RankingPeriod, RankingsSnapshot } from './types'

const VALID_PERIODS: RankingPeriod[] = ['today', 'week', 'month', 'year']

export function Rankings() {
  const { t } = useTranslation()
  const { customization } = useThemeCustomization()
  const isCinematic =
    customization.preset === 'whale-abyss' ||
    customization.preset === 'bulls-ember'
  const search = useSearch({ from: '/rankings/' })
  const navigate = useNavigate()

  const period: RankingPeriod = VALID_PERIODS.includes(
    search.period as RankingPeriod
  )
    ? (search.period as RankingPeriod)
    : 'week'

  const rankingsQuery = useRankings(period)
  const snapshot = rankingsQuery.data?.data

  const vendorColourMap = useMemo(
    () =>
      buildVendorColourMap(
        snapshot?.vendor_share_history.vendors.map((v) => v.name) ?? []
      ),
    [snapshot?.vendor_share_history.vendors]
  )

  const handlePeriodChange = (next: RankingPeriod) => {
    navigate({
      to: '/rankings',
      search: (prev) => ({ ...prev, period: next }),
    })
  }

  return (
    <PublicLayout showMainContainer={false}>
      <div className='relative'>
        {!isCinematic && (
          <div
            aria-hidden
            className='pointer-events-none absolute inset-x-0 top-0 h-[420px] opacity-20 dark:opacity-[0.10]'
            style={{
              background: [
                'radial-gradient(ellipse 60% 50% at 20% 20%, oklch(0.72 0.18 250 / 80%) 0%, transparent 70%)',
                'radial-gradient(ellipse 50% 40% at 80% 15%, oklch(0.65 0.15 200 / 60%) 0%, transparent 70%)',
                'radial-gradient(ellipse 40% 35% at 50% 70%, oklch(0.70 0.12 280 / 40%) 0%, transparent 70%)',
              ].join(', '),
              maskImage:
                'linear-gradient(to bottom, black 40%, transparent 100%)',
              WebkitMaskImage:
                'linear-gradient(to bottom, black 40%, transparent 100%)',
            }}
          />
        )}
        <PageTransition className='relative mx-auto w-full max-w-[1440px] space-y-4 px-4 pt-[4.25rem] pb-8 sm:px-6 lg:px-8'>
          <RankingsHero period={period} onPeriodChange={handlePeriodChange} />

          {rankingsQuery.isLoading ? (
            <RankingsLoading />
          ) : !snapshot ? (
            <RankingsError
              message={
                rankingsQuery.error instanceof Error
                  ? rankingsQuery.error.message
                  : t('Unable to load rankings data')
              }
            />
          ) : (
            <>
              {/* 1. Compact 4-cell KPI summary strip */}
              <RankingsSummaryStrip
                snapshot={snapshot}
                vendorColourMap={vendorColourMap}
              />

              {/* 2. Side-by-side equal-height compact trend charts (180px plot) */}
              <section className='grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2'>
                <ModelsTrendChartCard
                  history={snapshot.models_history}
                  rows={snapshot.models}
                  period={period}
                />
                <MarketShareChartCard
                  history={snapshot.vendor_share_history}
                  rows={snapshot.vendors}
                  period={period}
                  colourMap={vendorColourMap}
                />
              </section>

              {/* 3. Primary Model Leaderboard (8 cols) + Vendor Share & Movers (4 cols) */}
              <section className='grid grid-cols-1 items-start gap-4 lg:grid-cols-12'>
                <div className='lg:col-span-8'>
                  <ModelLeaderboardCard rows={snapshot.models} />
                </div>
                <div className='space-y-4 lg:col-span-4'>
                  <VendorShareCard
                    rows={snapshot.vendors}
                    colourMap={vendorColourMap}
                  />
                  <PulseSection
                    movers={snapshot.top_movers}
                    droppers={snapshot.top_droppers}
                  />
                </div>
              </section>
            </>
          )}
        </PageTransition>
      </div>
    </PublicLayout>
  )
}

function RankingsSummaryStrip(props: {
  snapshot: RankingsSnapshot
  vendorColourMap: Record<string, string>
}) {
  const { t } = useTranslation()
  const totalTokens = useMemo(
    () => props.snapshot.models.reduce((sum, r) => sum + r.total_tokens, 0),
    [props.snapshot.models]
  )
  const topModel = props.snapshot.models[0]
  const topVendor = props.snapshot.vendors[0]
  const topMover = props.snapshot.top_movers[0]

  return (
    <section
      data-hairline-surface=''
      className='bg-card/85 grid grid-cols-2 divide-x divide-y overflow-hidden rounded-xl border sm:grid-cols-4 sm:divide-y-0'
    >
      <div className='px-4 py-2.5'>
        <div className='text-muted-foreground flex items-center gap-1.5 text-[11px]'>
          <Layers className='text-primary size-3.5' />
          <span>{t('Total Token Volume')}</span>
        </div>
        <div className='mt-0.5 flex items-baseline gap-2 tabular-nums'>
          <span className='text-foreground font-mono text-lg font-semibold'>
            {formatTokens(totalTokens)}
          </span>
          <span className='text-muted-foreground text-xs'>
            {t('{{count}} models', { count: props.snapshot.models.length })}
          </span>
        </div>
      </div>

      <div className='min-w-0 px-4 py-2.5'>
        <div className='text-muted-foreground flex items-center gap-1.5 text-[11px]'>
          <Trophy className='size-3.5 text-amber-500' />
          <span>{t('Top Model')}</span>
        </div>
        {topModel ? (
          <div className='mt-0.5 flex min-w-0 items-center gap-1.5'>
            <span className='shrink-0'>
              {getLobeIcon(topModel.vendor_icon, 16)}
            </span>
            <ModelLink
              modelName={topModel.model_name}
              className='text-foreground min-w-0 flex-1 truncate font-mono text-sm font-semibold'
            >
              {topModel.model_name}
            </ModelLink>
            <span className='text-muted-foreground shrink-0 font-mono text-xs tabular-nums'>
              {formatShare(topModel.share)}
            </span>
          </div>
        ) : (
          <div className='text-muted-foreground mt-0.5 text-sm'>—</div>
        )}
      </div>

      <div className='min-w-0 px-4 py-2.5'>
        <div className='text-muted-foreground flex items-center gap-1.5 text-[11px]'>
          <Sparkles className='text-primary size-3.5' />
          <span>{t('Leading Vendor')}</span>
        </div>
        {topVendor ? (
          <div className='mt-0.5 flex min-w-0 items-center gap-1.5'>
            <span
              aria-hidden
              className='size-2.5 shrink-0 rounded-full'
              style={{
                backgroundColor:
                  props.vendorColourMap[topVendor.vendor] ?? '#94a3b8',
              }}
            />
            <VendorLink
              vendor={topVendor.vendor}
              className='text-foreground min-w-0 flex-1 truncate text-sm font-semibold'
            >
              {topVendor.vendor}
            </VendorLink>
            <span className='text-muted-foreground shrink-0 font-mono text-xs tabular-nums'>
              {formatShare(topVendor.share)}
            </span>
          </div>
        ) : (
          <div className='text-muted-foreground mt-0.5 text-sm'>—</div>
        )}
      </div>

      <div className='min-w-0 px-4 py-2.5'>
        <div className='text-muted-foreground flex items-center gap-1.5 text-[11px]'>
          <Flame className='size-3.5 text-emerald-500' />
          <span>{t('Fastest Climber')}</span>
        </div>
        {topMover ? (
          <div className='mt-0.5 flex min-w-0 items-center gap-1.5'>
            <ModelLink
              modelName={topMover.model_name}
              className='text-foreground min-w-0 flex-1 truncate font-mono text-sm font-semibold'
            >
              {topMover.model_name}
            </ModelLink>
            <span className='inline-flex shrink-0 items-center gap-0.5 font-mono text-xs font-semibold text-emerald-600 tabular-nums dark:text-emerald-400'>
              <ArrowUpRight className='size-3' />
              {Math.abs(topMover.rank_delta)}
            </span>
          </div>
        ) : topModel ? (
          <div className='mt-0.5 flex items-center gap-2 text-xs'>
            <GrowthText value={topModel.growth_pct} className='text-sm font-semibold' />
            <span className='text-muted-foreground truncate'>
              {t('{{count}} vendors', { count: props.snapshot.vendors.length })}
            </span>
          </div>
        ) : (
          <div className='text-muted-foreground mt-0.5 text-sm'>—</div>
        )}
      </div>
    </section>
  )
}

function RankingsLoading() {
  return (
    <div className='space-y-4'>
      <Skeleton className='h-[62px] w-full rounded-xl' />
      <div className='grid grid-cols-1 gap-4 lg:grid-cols-2'>
        <Skeleton className='h-[248px] w-full rounded-xl' />
        <Skeleton className='h-[248px] w-full rounded-xl' />
      </div>
      <div className='grid grid-cols-1 gap-4 lg:grid-cols-12'>
        <Skeleton className='h-[420px] w-full rounded-xl lg:col-span-8' />
        <Skeleton className='h-[420px] w-full rounded-xl lg:col-span-4' />
      </div>
    </div>
  )
}

function RankingsError(props: { message: string }) {
  const { t } = useTranslation()
  return (
    <div className='bg-card rounded-xl border border-dashed px-6 py-12 text-center'>
      <h2 className='text-foreground text-base font-semibold'>
        {t('Unable to load rankings')}
      </h2>
      <p className='text-muted-foreground mx-auto mt-2 max-w-md text-sm'>
        {props.message}
      </p>
    </div>
  )
}
