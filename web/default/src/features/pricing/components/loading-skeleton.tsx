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
import { Skeleton } from '@/components/ui/skeleton'

import { VIEW_MODES, type ViewMode } from '../constants'

export interface LoadingSkeletonProps {
  viewMode?: ViewMode
}

const CARD_KEYS = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9']
const TAB_ITEMS = [
  { id: 't1', width: 76 },
  { id: 't2', width: 108 },
  { id: 't3', width: 96 },
  { id: 't4', width: 92 },
  { id: 't5', width: 84 },
]
const VENDOR_ITEMS = [
  { id: 'v1', width: 72 },
  { id: 'v2', width: 84 },
  { id: 'v3', width: 92 },
  { id: 'v4', width: 76 },
  { id: 'v5', width: 80 },
  { id: 'v6', width: 68 },
]
const TABLE_COLUMNS = [
  { id: 'col-model', width: 200 },
  { id: 'col-category', width: 100 },
  { id: 'col-capabilities', width: 160 },
  { id: 'col-price', width: 140 },
  { id: 'col-vendor', width: 100 },
]
const TABLE_ROWS = ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8', 'r9', 'r10']

export function LoadingSkeleton(props: LoadingSkeletonProps) {
  const viewMode = props.viewMode ?? VIEW_MODES.CARD

  return (
    <div className='space-y-5'>
      <div className='flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between'>
        <div className='flex items-baseline gap-3'>
          <Skeleton className='h-8 w-36' />
          <Skeleton className='h-4 w-32' />
        </div>
        <Skeleton className='h-9 w-full rounded-lg sm:w-[340px]' />
      </div>

      <FilterBarSkeleton />

      {viewMode === VIEW_MODES.TABLE ? (
        <TableContentSkeleton />
      ) : (
        <CardContentSkeleton />
      )}
    </div>
  )
}

function CardContentSkeleton() {
  return (
    <div className='space-y-4'>
      <div className='flex items-center gap-2.5'>
        <Skeleton className='size-7 rounded-md' />
        <Skeleton className='h-5 w-28' />
        <Skeleton className='h-5 w-8 rounded-full' />
      </div>
      <div className='grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-3'>
        {CARD_KEYS.map((key) => (
          <div key={key} className='rounded-xl border p-5'>
            <div className='flex items-start justify-between gap-3'>
              <div className='flex min-w-0 items-start gap-3'>
                <Skeleton className='size-10 shrink-0 rounded-xl' />
                <div className='min-w-0 flex-1 space-y-1.5'>
                  <Skeleton className='h-5 w-36' />
                  <Skeleton className='h-3.5 w-20' />
                </div>
              </div>
              <Skeleton className='h-5 w-16 rounded-full' />
            </div>
            <div className='mt-3.5 flex flex-wrap gap-1.5'>
              <Skeleton className='h-5 w-18 rounded-md' />
              <Skeleton className='h-5 w-12 rounded-md' />
              <Skeleton className='h-5 w-14 rounded-md' />
            </div>
            <div className='mt-3 space-y-1.5'>
              <Skeleton className='h-3.5 w-full' />
              <Skeleton className='h-3.5 w-4/5' />
            </div>
            <div className='mt-4 flex items-center justify-between border-t pt-3'>
              <Skeleton className='h-4 w-32' />
              <div className='flex items-center gap-1'>
                <Skeleton className='size-7 rounded-md' />
                <Skeleton className='size-7 rounded-md' />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function FilterBarSkeleton() {
  return (
    <div className='space-y-3'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <div className='flex flex-wrap items-center gap-1.5'>
          {TAB_ITEMS.map((item) => (
            <Skeleton
              key={item.id}
              className='h-8 rounded-lg'
              style={{ width: `${item.width}px` }}
            />
          ))}
        </div>
        <div className='flex items-center gap-2'>
          <Skeleton className='h-8 w-20 rounded-lg' />
          <Skeleton className='h-8 w-20 rounded-lg' />
          <Skeleton className='h-8 w-16 rounded-lg' />
        </div>
      </div>
      <div className='flex flex-wrap items-center gap-1.5'>
        {VENDOR_ITEMS.map((item) => (
          <Skeleton
            key={item.id}
            className='h-7 rounded-full'
            style={{ width: `${item.width}px` }}
          />
        ))}
      </div>
    </div>
  )
}

function TableContentSkeleton() {
  return (
    <div className='space-y-4'>
      <div className='overflow-hidden rounded-lg border'>
        <div className='bg-muted/30 border-b px-4 py-3'>
          <div className='flex items-center gap-4'>
            {TABLE_COLUMNS.map((col) => (
              <Skeleton
                key={col.id}
                className='h-4'
                style={{ width: `${col.width}px` }}
              />
            ))}
          </div>
        </div>
        {TABLE_ROWS.map((rowKey) => (
          <div
            key={rowKey}
            className='flex items-center gap-4 border-b px-4 py-3 last:border-b-0'
          >
            {TABLE_COLUMNS.map((col) => (
              <Skeleton
                key={`${rowKey}-${col.id}`}
                className='h-5'
                style={{ width: `${col.width}px` }}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}
