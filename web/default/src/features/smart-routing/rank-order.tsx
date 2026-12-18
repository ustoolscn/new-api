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
import { ChevronDown, ChevronUp, GripVertical, Plus, X } from 'lucide-react'
import { useState } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { moveRank, rankKeys, rankings, type RankKey } from './rankings'
import type { Policy } from './strategy'

const actionClass =
  'hover:bg-muted focus-visible:ring-ring inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md focus-visible:ring-2 disabled:cursor-default disabled:opacity-25'

export function RankOrder({ form }: { form: UseFormReturn<Policy> }) {
  const { t } = useTranslation()
  const order = form.watch('rank_order')
  const [dragging, setDragging] = useState<RankKey>()
  const [target, setTarget] = useState<RankKey>()
  function change(next: RankKey[]) {
    form.setValue('rank_order', next, {
      shouldDirty: true,
      shouldValidate: true,
    })
  }
  function endDrag() {
    setDragging(undefined)
    setTarget(undefined)
  }
  return (
    <div className='space-y-3 border-t pt-4'>
      <div className='space-y-1'>
        <h4 className='font-medium'>{t('Routing order')}</h4>
        <p className='text-muted-foreground text-xs leading-relaxed'>
          {t(
            'Only healthy channels are compared. The next criterion is used only when the previous values match.'
          )}
        </p>
      </div>
      <ol aria-label={t('Routing order')} className='space-y-1.5'>
        {order.map((key, i) => {
          const label = t(rankings[key])
          const lower = key === 'cost' || key === 'latency'
          return (
            <li
              key={key}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = 'move'
                e.dataTransfer.setData('text/plain', key)
                setDragging(key)
              }}
              onDragEnd={endDrag}
              onDragOver={(e) => {
                if (!dragging) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                setTarget(key)
              }}
              onDrop={(e) => {
                if (!dragging) return
                e.preventDefault()
                change(moveRank(order, order.indexOf(dragging), i))
                endDrag()
              }}
              className={`flex items-center gap-1.5 rounded-lg border px-2 py-1.5 sm:gap-3 sm:px-3 ${target === key ? 'border-primary bg-primary/5' : ''} ${dragging === key ? 'opacity-50' : ''}`}
            >
              <GripVertical
                aria-hidden
                className='text-muted-foreground hidden size-4 shrink-0 cursor-grab sm:block'
              />
              <span
                className={`inline-flex size-6 shrink-0 items-center justify-center rounded-md text-xs font-bold tabular-nums ${i === 0 ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}
              >
                {i + 1}
              </span>
              <div className='min-w-0 flex-1 items-baseline gap-2 sm:flex'>
                <span className='block text-sm font-medium'>{label}</span>
                <span className='text-muted-foreground text-xs'>
                  {lower ? t('Lower first') : t('Higher first')}
                </span>
              </div>
              <div className='flex items-center'>
                <button
                  type='button'
                  className={actionClass}
                  aria-label={`${t('Move up')} ${label}`}
                  disabled={i === 0}
                  onClick={() => change(moveRank(order, i, i - 1))}
                >
                  <ChevronUp className='size-4' />
                </button>
                <button
                  type='button'
                  className={actionClass}
                  aria-label={`${t('Move down')} ${label}`}
                  disabled={i === order.length - 1}
                  onClick={() => change(moveRank(order, i, i + 1))}
                >
                  <ChevronDown className='size-4' />
                </button>
                <button
                  type='button'
                  className={actionClass}
                  aria-label={`${t('Remove')} ${label}`}
                  disabled={order.length === 1}
                  onClick={() => change(order.filter((k) => k !== key))}
                >
                  <X className='text-muted-foreground size-4' />
                </button>
              </div>
            </li>
          )
        })}
      </ol>
      {order.length < rankKeys.length && (
        <div className='flex flex-wrap gap-2'>
          {rankKeys
            .filter((key) => !order.includes(key))
            .map((key) => (
              <button
                key={key}
                type='button'
                className='hover:bg-muted inline-flex cursor-pointer items-center gap-1 rounded-full border border-dashed px-3 py-1.5 text-xs'
                aria-label={`${t('Add')} ${t(rankings[key])}`}
                onClick={() => change([...order, key])}
              >
                <Plus className='size-3.5' />
                {t(rankings[key])}
              </button>
            ))}
        </div>
      )}
      <div className='text-muted-foreground space-y-1 text-xs leading-relaxed'>
        <p>
          {t(
            'Missing values come last for each criterion. Two missing values count as equal.'
          )}
        </p>
        {order[0] === 'cost' && (
          <p>
            {t(
              'Unknown costs rank last. Parallel routing shares only the lowest cost tier.'
            )}
          </p>
        )}
        <p>
          {t(
            'If all channels for a model fail the health checks, manual priorities and weights apply and the administrator is alerted.'
          )}
        </p>
      </div>
    </div>
  )
}
