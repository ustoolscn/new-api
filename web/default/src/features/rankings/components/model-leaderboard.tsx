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
import { Trophy } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { getLobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'

import { formatShare, formatTokens } from '../lib/format'
import type { ModelRanking } from '../types'
import { ModelLink, VendorLink } from './entity-links'
import { GrowthText } from './growth-text'

type ModelLeaderboardProps = {
  rows: ModelRanking[]
  variant?: 'default' | 'compact'
  limit?: number
}

function rankBadgeClass(rank: number) {
  if (rank === 1) {
    return 'bg-amber-500/15 text-amber-700 border-amber-500/30 dark:text-amber-300'
  }
  if (rank === 2) {
    return 'bg-slate-400/15 text-slate-700 border-slate-400/35 dark:text-slate-300'
  }
  if (rank === 3) {
    return 'bg-orange-500/15 text-orange-700 border-orange-500/30 dark:text-orange-300'
  }
  return 'border-transparent text-muted-foreground'
}

/**
 * Primary dense leaderboard card with relative usage bars, share percentage,
 * and period-over-period growth.
 */
export function ModelLeaderboardCard(props: { rows: ModelRanking[] }) {
  const { t } = useTranslation()

  return (
    <div
      data-hairline-surface=''
      data-cinematic-card='panel'
      className='bg-card/85 overflow-hidden rounded-xl border'
    >
      <header className='border-border/60 flex items-center justify-between gap-2 border-b px-4 py-2.5'>
        <div className='flex items-baseline gap-2'>
          <h2 className='text-foreground inline-flex items-center gap-1.5 text-sm font-semibold tracking-tight'>
            <Trophy className='size-3.5 text-amber-500' />
            {t('LLM Leaderboard')}
          </h2>
          <span className='text-muted-foreground hidden text-xs sm:inline'>
            {t('Compare the most popular models on the platform')}
          </span>
        </div>
        <span className='text-muted-foreground font-mono text-xs tabular-nums'>
          {t('{{count}} models', { count: props.rows.length })}
        </span>
      </header>

      {props.rows.length === 0 ? (
        <div className='text-muted-foreground/80 px-5 py-10 text-center text-sm'>
          {t('No models match the selected filters')}
        </div>
      ) : (
        <ModelLeaderboard rows={props.rows} />
      )}
    </div>
  )
}

export function ModelLeaderboard(props: ModelLeaderboardProps) {
  const { t } = useTranslation()
  const limited = props.limit ? props.rows.slice(0, props.limit) : props.rows
  const maxTokens = Math.max(limited[0]?.total_tokens ?? 0, 1)

  if (limited.length === 0) {
    return null
  }

  return (
    <div className='divide-border/50 divide-y'>
      <div className='bg-muted/30 text-muted-foreground hidden grid-cols-[40px_minmax(0,1fr)_140px_96px_68px_68px] items-center gap-3 px-4 py-2 text-[11px] font-medium sm:grid'>
        <span className='text-center'>#</span>
        <span>{t('Model')}</span>
        <span>{t('Volume')}</span>
        <span className='text-right'>{t('Tokens')}</span>
        <span className='text-right'>{t('Share')}</span>
        <span className='text-right'>{t('Trend')}</span>
      </div>

      <ul className='divide-border/50 divide-y'>
        {limited.map((row) => {
          const pct = Math.max(3, Math.round((row.total_tokens / maxTokens) * 100))
          return (
            <li
              key={row.model_name}
              className='hover:bg-muted/30 flex items-center gap-3 px-4 py-2 transition-colors sm:grid sm:grid-cols-[40px_minmax(0,1fr)_140px_96px_68px_68px]'
            >
              <div className='flex justify-center'>
                <span
                  className={cn(
                    'inline-flex size-6 items-center justify-center rounded-md border font-mono text-xs font-semibold tabular-nums',
                    rankBadgeClass(row.rank)
                  )}
                >
                  {row.rank}
                </span>
              </div>

              <div className='flex min-w-0 flex-1 items-center gap-2.5'>
                <span className='shrink-0'>
                  {getLobeIcon(row.vendor_icon, 20)}
                </span>
                <div className='min-w-0 flex-1'>
                  <ModelLink
                    modelName={row.model_name}
                    className='text-foreground block truncate font-mono text-[13px] font-medium'
                  >
                    {row.model_name}
                  </ModelLink>
                  <span className='text-muted-foreground block truncate text-[11px]'>
                    <VendorLink vendor={row.vendor}>{row.vendor}</VendorLink>
                  </span>
                </div>
              </div>

              <div className='hidden items-center sm:flex'>
                <div className='bg-muted/70 h-1.5 w-full overflow-hidden rounded-full'>
                  <div
                    className='bg-primary/80 h-full rounded-full transition-all'
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>

              <div className='text-foreground shrink-0 text-right font-mono text-xs font-semibold tabular-nums'>
                {formatTokens(row.total_tokens)}
              </div>

              <div className='text-muted-foreground hidden text-right font-mono text-xs tabular-nums sm:block'>
                {formatShare(row.share)}
              </div>

              <div className='shrink-0 text-right'>
                <GrowthText value={row.growth_pct} className='text-xs' />
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
