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

import { DatabaseZap, Info } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'

import type { Health } from './group-settings'
import { alarm } from './probe-history'

export function CacheRate(props: {
  health: Health
  minutes: number
  inline?: boolean
}) {
  const { t } = useTranslation()
  const h = props.health
  const users = h.cache_users ?? 0
  const middle = h.cache_middle ?? []
  const value =
    h.cache_hit_rate == null ? '—' : `${h.cache_hit_rate.toFixed(2)}%`
  // A rolling upgrade can still serve a snapshot from the preceding release.
  if (h.cache_users == null) {
    return (
      <span>
        {t('Cache hit rate')} <strong>{value}</strong>
      </span>
    )
  }
  return (
    <Popover>
      <PopoverTrigger
        type='button'
        openOnHover
        delay={160}
        closeDelay={120}
        className={`hover:text-primary focus-visible:ring-ring cursor-pointer rounded text-left focus-visible:ring-2 ${props.inline ? 'inline-flex flex-wrap items-center gap-1' : 'block'}`}
      >
        <span className='flex items-center gap-1'>
          {!props.inline && <DatabaseZap className='size-3.5 shrink-0' />}
          {t('Cache hit rate')}
          <Info className='size-3 shrink-0' />
        </span>
        <span className='flex flex-wrap items-baseline gap-x-1.5'>
          <strong
            className={`${props.inline ? '' : 'text-lg'} ${h.cache_bad ? alarm : 'text-foreground'}`}
          >
            {value}
          </strong>
          {users > 0 && (
            <span className='text-muted-foreground text-xs'>
              {t('Users')} {users.toLocaleString()}
            </span>
          )}
        </span>
        {h.cache_bad && <span className={alarm}>&lt; {h.cache_floor}%</span>}
        {!!h.cache_minimum && (h.cache_samples ?? 0) < h.cache_minimum && (
          <span className='text-xs text-amber-700 dark:text-amber-400'>
            {t('Insufficient samples')} {h.cache_samples ?? 0}/{h.cache_minimum}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent
        sideOffset={6}
        collisionPadding={12}
        className='w-80 max-w-[calc(100vw-1.5rem)] gap-3 p-4 text-xs tabular-nums'
      >
        <PopoverTitle className='flex items-center justify-between gap-2 text-sm'>
          {t('Median cache hit rate')}
          <strong className={`text-lg ${h.cache_bad ? alarm : ''}`}>
            {value}
          </strong>
        </PopoverTitle>
        <div className='text-muted-foreground flex flex-wrap gap-x-3 gap-y-1'>
          <span>{t('Last {{minutes}} min', { minutes: props.minutes })}</span>
          <span>
            {t('Users')} {users.toLocaleString()}
          </span>
          <span>
            {t('Valid user requests')} {(h.cache_samples ?? 0).toLocaleString()}
          </span>
        </div>
        {!!h.cache_floor && (
          <span className={h.cache_bad ? alarm : 'text-muted-foreground'}>
            {h.cache_bad
              ? t('Cache hit rate below threshold')
              : t('Minimum cache hit rate (%)')}{' '}
            · {h.cache_floor}%
          </span>
        )}
        {middle.length > 0 ? (
          <div className='bg-muted/70 space-y-1.5 rounded-md p-2.5'>
            <div className='text-muted-foreground'>
              {t('Upstream cache reads / total input per user')}
            </div>
            {middle.map((entry, i) => {
              const rank = Math.ceil(users / 2) + i
              return (
                <div key={rank} className='border-border/60 border-t pt-1.5'>
                  <div className='text-muted-foreground flex items-center gap-x-1.5'>
                    {t('Rank {{rank}}', { rank })} · {t('Requests')}{' '}
                    {entry.requests.toLocaleString()}
                  </div>
                  <div className='flex flex-wrap items-center justify-between gap-x-2'>
                    <span>
                      {entry.read.toLocaleString()} /{' '}
                      {entry.input.toLocaleString()}
                    </span>
                    <strong>
                      {((entry.read / entry.input) * 100).toFixed(2)}%
                    </strong>
                  </div>
                </div>
              )
            })}
            {middle.length === 2 && (
              <div className='text-muted-foreground'>
                {t('The median is the average of the two middle rates.')}
              </div>
            )}
          </div>
        ) : (
          <span>{t('No measured cache usage in this window.')}</span>
        )}
        <PopoverDescription className='leading-relaxed'>
          {t(
            'Only successful user requests with upstream measurements count. Probes and local estimates are excluded.'
          )}
        </PopoverDescription>
      </PopoverContent>
    </Popover>
  )
}
