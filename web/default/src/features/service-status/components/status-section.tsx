/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { GalleryRow } from '@/features/iq-test'
import type { PelicanResult } from '@/features/iq-test/api'
import { formatCompactNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import type { ServiceStatusMetric, ServiceStatusSnapshot } from '../types'
import { StatusTimeline } from './status-timeline'

const DEFAULT_VISIBLE_ITEMS = 8

type GroupRow = {
  name: string
  metric?: ServiceStatusMetric
  items: PelicanResult[]
}

export function StatusSection({
  snapshot,
  results,
  failed,
}: {
  snapshot?: ServiceStatusSnapshot
  results?: PelicanResult[]
  failed: boolean
}) {
  const { t } = useTranslation()
  const showCacheHitRate = snapshot?.show_cache_hit_rate === true
  const [search, setSearch] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [previewId, setPreviewId] = useState<string>()
  const normalizedSearch = search.trim().toLowerCase()
  const groups = useMemo(() => {
    const rows = new Map<string, GroupRow>()
    for (const metric of snapshot?.groups ?? []) {
      rows.set(metric.name, { name: metric.name, metric, items: [] })
    }
    for (const item of results ?? []) {
      const row = rows.get(item.group)
      if (row) row.items.push(item)
      else rows.set(item.group, { name: item.group, items: [item] })
    }
    return [...rows.values()].sort(
      (a, b) => Number(!!b.items.length) - Number(!!a.items.length)
    )
  }, [snapshot, results])
  const filteredGroups = groups.filter(({ name }) =>
    name.toLowerCase().includes(normalizedSearch)
  )
  const visibleGroups =
    expanded || normalizedSearch
      ? filteredGroups
      : filteredGroups.slice(0, DEFAULT_VISIBLE_ITEMS)
  const canToggle =
    !normalizedSearch && filteredGroups.length > DEFAULT_VISIBLE_ITEMS
  // A refresh can remove the selected work while its dialog is open.
  const selectedId =
    previewId &&
    visibleGroups.some((row) => row.items.some((item) => item.id === previewId))
      ? previewId
      : undefined

  let emptyGallery: React.ReactNode = <Skeleton className='h-4 w-24' />
  if (failed) emptyGallery = t('Request failed')
  else if (results) emptyGallery = t('No test results yet')

  let missingMetric = t('No request data in this period')
  if (!snapshot) missingMetric = t('Unable to load service status')
  else if (snapshot.groups_truncated) missingMetric = t('No data')

  return (
    <section className='space-y-2.5'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <h2 className='text-base font-semibold tracking-tight'>
          {t('Group status')}
        </h2>
        {(groups.length > 1 || search) && (
          <div className='relative w-40 sm:w-60'>
            <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2' />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t('Search groups...')}
              className='h-8 pl-9 text-sm'
              aria-label={t('Search groups...')}
            />
          </div>
        )}
      </div>

      {failed && visibleGroups.length > 0 && (
        <p role='status' className='text-muted-foreground text-xs'>
          {t('Test results')} · {t('Request failed')}
        </p>
      )}
      <div className='grid grid-cols-1 gap-2.5'>
        {visibleGroups.length === 0 ? (
          <div className='text-muted-foreground col-span-full py-10 text-center text-sm'>
            {normalizedSearch ? t('No matching results') : emptyGallery}
          </div>
        ) : (
          visibleGroups.map(({ name, metric, items }) => (
            <article
              key={name}
              data-cinematic-card='panel'
              className='bg-card min-w-0 overflow-hidden rounded-xl border shadow-xs'
            >
              <div className='grid grid-cols-[minmax(5rem,1fr)_minmax(0,auto)] items-center gap-2 px-3 py-2 sm:px-4 md:grid-cols-[minmax(8rem,15%)_minmax(0,1fr)_auto] md:gap-5'>
                <div className={metric ? 'min-w-0' : 'col-span-full min-w-0'}>
                  <h3 className='truncate text-base font-semibold' title={name}>
                    {name}
                  </h3>
                  <p className='text-muted-foreground text-xs'>
                    {metric ? (
                      <>
                        {t('Requests')} ·{' '}
                        {formatCompactNumber(metric.request_count)}
                      </>
                    ) : (
                      missingMetric
                    )}
                  </p>
                </div>
                {metric && (
                  <div
                    className={cn(
                      'flex justify-end gap-2 text-right sm:gap-6 md:col-start-3 md:row-start-1',
                      showCacheHitRate
                        ? 'md:min-w-64 max-[365px]:col-span-full max-[365px]:justify-between'
                        : 'md:min-w-44'
                    )}
                  >
                    <div>
                      <div className='text-sm font-semibold tabular-nums sm:min-w-16'>
                        {metric.success_rate == null
                          ? t('No data')
                          : `${metric.success_rate.toFixed(2)}%`}
                      </div>
                      <div className='text-muted-foreground text-xs'>
                        {t('Success rate')}
                      </div>
                    </div>
                    {showCacheHitRate && (
                      <div
                        title={t(
                          'Cache read tokens divided by total input tokens'
                        )}
                      >
                        <div className='text-sm font-semibold tabular-nums sm:min-w-16'>
                          {metric.cache_hit_rate == null
                            ? t('No data')
                            : `${metric.cache_hit_rate.toFixed(2)}%`}
                        </div>
                        <div className='text-muted-foreground text-xs'>
                          {t('Cache hit rate P10')}
                        </div>
                      </div>
                    )}
                    <div>
                      <div className='text-sm font-semibold tabular-nums sm:min-w-16'>
                        {(metric.p50_ttft_ms ?? metric.p75_ttft_ms) == null
                          ? t('No data')
                          : `${(metric.p50_ttft_ms ?? metric.p75_ttft_ms)!.toLocaleString()} ms`}
                      </div>
                      <div className='text-muted-foreground text-xs'>
                        {t('P50 first-token response')}
                      </div>
                    </div>
                  </div>
                )}
                {metric && snapshot && (
                  <div className='col-span-full min-w-0 md:col-span-1 md:col-start-2 md:row-start-1'>
                    <StatusTimeline
                      periods={snapshot.periods}
                      series={metric.series}
                      showCacheHitRate={showCacheHitRate}
                      compact
                    />
                  </div>
                )}
              </div>
              {items.length > 0 && (
                <div className='bg-muted/20 border-t px-3 py-2 sm:px-4'>
                  <GalleryRow
                    name={name}
                    items={items}
                    selectedId={selectedId}
                    onSelect={setPreviewId}
                  />
                </div>
              )}
            </article>
          ))
        )}
      </div>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        {snapshot?.groups_truncated && (
          <p className='text-muted-foreground text-xs'>
            {t('Showing {{visible}} of {{total}} active items.', {
              visible: snapshot.groups.length,
              total: snapshot.groups_total,
            })}
          </p>
        )}
        {canToggle && (
          <Button
            type='button'
            variant='ghost'
            size='sm'
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? t('Collapse') : t('Show all')}
          </Button>
        )}
      </div>
    </section>
  )
}
