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
import {
  ArrowDownRight,
  ArrowUpRight,
  TrendingDown,
  TrendingUp,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { getLobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'

import type { RankingMover } from '../types'
import { ModelLink, VendorLink } from './entity-links'

type PulseSectionProps = {
  movers: RankingMover[]
  droppers: RankingMover[]
}

/**
 * Compact rank movement card for the right sidebar: switches smoothly between
 * rising and falling models without taking extra vertical space.
 */
export function PulseSection(props: PulseSectionProps) {
  const { t } = useTranslation()
  const [mode, setMode] = useState<'up' | 'down'>('up')
  const rows = mode === 'up' ? props.movers : props.droppers

  return (
    <div
      data-hairline-surface=''
      data-cinematic-card='panel'
      className='bg-card/85 overflow-hidden rounded-xl border'
    >
      <header className='border-border/60 flex items-center justify-between gap-2 border-b px-4 py-2'>
        <h3 className='text-foreground inline-flex items-center gap-1.5 text-sm font-semibold tracking-tight'>
          {mode === 'up' ? (
            <TrendingUp className='size-3.5 text-emerald-500' />
          ) : (
            <TrendingDown className='size-3.5 text-rose-500' />
          )}
          {t('Rank Movers')}
        </h3>

        <div className='bg-muted/60 inline-flex rounded-md p-0.5 text-[11px]'>
          <button
            type='button'
            onClick={() => setMode('up')}
            className={cn(
              'inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 font-medium transition-colors',
              mode === 'up'
                ? 'bg-background text-emerald-600 shadow-xs dark:text-emerald-400'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {t('Trending up')}
            <span className='font-mono opacity-75'>{props.movers.length}</span>
          </button>
          <button
            type='button'
            onClick={() => setMode('down')}
            className={cn(
              'inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 font-medium transition-colors',
              mode === 'down'
                ? 'bg-background text-rose-600 shadow-xs dark:text-rose-400'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {t('Trending down')}
            <span className='font-mono opacity-75'>
              {props.droppers.length}
            </span>
          </button>
        </div>
      </header>

      {rows.length === 0 ? (
        <div className='text-muted-foreground/80 px-4 py-6 text-center text-xs'>
          {mode === 'up'
            ? t('No notable climbers right now')
            : t('No notable drops right now')}
        </div>
      ) : (
        <ul className='divide-border/50 divide-y'>
          {rows.map((row) => (
            <MoverRow key={row.model_name} row={row} intent={mode} />
          ))}
        </ul>
      )}
    </div>
  )
}

function MoverRow(props: { row: RankingMover; intent: 'up' | 'down' }) {
  return (
    <li className='hover:bg-muted/30 flex items-center gap-2.5 px-4 py-2 transition-colors'>
      <span className='shrink-0'>{getLobeIcon(props.row.vendor_icon, 18)}</span>
      <div className='min-w-0 flex-1'>
        <ModelLink
          modelName={props.row.model_name}
          className='text-foreground block truncate font-mono text-xs font-medium'
        >
          {props.row.model_name}
        </ModelLink>
        <p className='text-muted-foreground/80 truncate text-[11px]'>
          #{props.row.current_rank} ·{' '}
          <VendorLink vendor={props.row.vendor}>{props.row.vendor}</VendorLink>
        </p>
      </div>
      <span
        className={cn(
          'inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums',
          props.intent === 'up'
            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
            : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
        )}
      >
        {props.intent === 'up' ? (
          <ArrowUpRight className='size-3' />
        ) : (
          <ArrowDownRight className='size-3' />
        )}
        {Math.abs(props.row.rank_delta)}
      </span>
    </li>
  )
}
