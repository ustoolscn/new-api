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
import { memo, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { GroupIQPreview } from '@/features/iq-test'
import type { PelicanIndexEntry } from '@/features/iq-test/api'
import { formatCompactNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import type { ServiceStatusMetric, ServiceStatusSnapshot } from '../types'
import { StatusTimeline } from './status-timeline'

type GroupRow = {
  name: string
  metric?: ServiceStatusMetric
  items: PelicanIndexEntry[]
}

export const StatusSection = memo(function StatusSection({
  snapshot,
  results,
  failed,
}: {
  snapshot?: ServiceStatusSnapshot
  results?: PelicanIndexEntry[]
  failed: boolean
}) {
  const { t } = useTranslation()
  const showCacheHitRate = snapshot?.show_cache_hit_rate === true
  const [search, setSearch] = useState('')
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
  }, [snapshot?.groups, results])
  const visibleGroups = groups.filter(({ name }) =>
    name.toLowerCase().includes(normalizedSearch)
  )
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

  const hasPreviews = groups.some(({ items }) => items.length > 0)
  const columns = cn(
    'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 px-3 sm:gap-x-3 sm:px-4 lg:gap-x-5',
    showCacheHitRate
      ? 'md:grid-cols-[minmax(0,15%)_8%_minmax(0,1fr)_10%_12%_13%_5.25rem]'
      : 'md:grid-cols-[minmax(0,15%)_9%_minmax(0,1fr)_11%_14%_5.25rem]',
    !hasPreviews &&
      (showCacheHitRate
        ? 'md:grid-cols-[minmax(0,15%)_8%_minmax(0,1fr)_10%_12%_13%]'
        : 'md:grid-cols-[minmax(0,15%)_9%_minmax(0,1fr)_11%_14%]')
  )
  return (
    <section className='flex flex-col gap-1.5'>
      <div className='flex items-center justify-between gap-2'>
        <h2 className='text-base font-semibold tracking-tight'>
          {t('Group status')}
        </h2>
        {(groups.length > 1 || search) && (
          <div className='relative w-40 sm:w-56'>
            <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2' />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t('Search groups...')}
              className='h-7 pr-2 pl-8 text-xs'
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
      <div
        data-cinematic-card='panel'
        className='bg-card divide-border/70 divide-y overflow-hidden rounded-xl border shadow-xs'
      >
        {visibleGroups.length === 0 ? (
          <div className='text-muted-foreground py-10 text-center text-sm'>
            {normalizedSearch ? t('No matching results') : emptyGallery}
          </div>
        ) : (
          <>
            <div
              aria-hidden='true'
              className={cn(
                columns,
                'bg-muted/40 text-muted-foreground hidden min-h-8 py-1 text-right text-xs font-medium md:grid'
              )}
            >
              <span className='text-left'>{t('Group')}</span>
              <span>{t('Requests')}</span>
              <div className='flex min-w-0 items-center justify-between gap-2 text-[11px] tabular-nums'>
                <span>{snapshot?.periods[0]?.bucket_label}</span>
                <span className='hidden truncate lg:block'>
                  {t('Request success timeline')}
                </span>
                <span>{snapshot?.periods.at(-1)?.bucket_label}</span>
              </div>
              <span>{t('Success rate')}</span>
              {showCacheHitRate && <span>{t('Cache hit rate P10')}</span>}
              <span>{t('P50 first-token response')}</span>
              {hasPreviews && (
                <span className='text-center'>{t('IQ Test')}</span>
              )}
            </div>
            {visibleGroups.map(({ name, metric, items }) => {
              const ttft = metric?.p50_ttft_ms ?? metric?.p75_ttft_ms
              return (
                <article
                  key={name}
                  className={cn(
                    columns,
                    'hover:bg-muted/35 min-h-11 py-[3px] tabular-nums md:py-1'
                  )}
                >
                  <div className='flex min-w-0 flex-col md:contents'>
                    <div className='flex min-w-0 items-center justify-between gap-2 md:contents'>
                      <h3
                        className='min-w-0 truncate text-sm leading-4 font-semibold md:leading-5'
                        title={name}
                      >
                        {name}
                      </h3>
                      {metric && (
                        <div className='text-muted-foreground shrink-0 text-right text-[11px] md:text-sm'>
                          <span className='md:sr-only'>{t('Requests')} </span>
                          {formatCompactNumber(metric.request_count)}
                        </div>
                      )}
                    </div>
                    {metric && snapshot ? (
                      <>
                        <div className='order-last mt-0.5 min-w-0 md:order-none md:mt-0'>
                          <StatusTimeline
                            periods={snapshot.periods}
                            series={metric.series}
                            showCacheHitRate={showCacheHitRate}
                            compact
                          />
                        </div>
                        <div className='flex flex-wrap items-center gap-x-3 text-right text-[11px] font-medium md:contents md:text-sm'>
                          <div>
                            <span className='text-muted-foreground font-normal md:sr-only'>
                              {t('Success rate')}{' '}
                            </span>
                            {metric.success_rate == null
                              ? t('No data')
                              : `${metric.success_rate.toFixed(2)}%`}
                          </div>
                          {showCacheHitRate && (
                            <div
                              title={t(
                                'Cache read tokens divided by total input tokens'
                              )}
                            >
                              <span className='text-muted-foreground font-normal md:sr-only'>
                                {t('Cache hit rate P10')}{' '}
                              </span>
                              {metric.cache_hit_rate == null
                                ? t('No data')
                                : `${metric.cache_hit_rate.toFixed(2)}%`}
                            </div>
                          )}
                          <div title={t('P50 first-token response')}>
                            <span className='text-muted-foreground font-normal md:hidden'>
                              P50{' '}
                            </span>
                            <span className='sr-only'>
                              {t('P50 first-token response')}{' '}
                            </span>
                            {ttft == null
                              ? t('No data')
                              : `${ttft.toLocaleString()} ms`}
                          </div>
                        </div>
                      </>
                    ) : (
                      <span
                        className={cn(
                          'text-muted-foreground text-xs',
                          showCacheHitRate ? 'md:col-span-5' : 'md:col-span-4'
                        )}
                      >
                        {missingMetric}
                      </span>
                    )}
                  </div>
                  {items.length > 0 ? (
                    <GroupIQPreview
                      name={name}
                      items={items}
                      selectedId={selectedId}
                      onSelect={setPreviewId}
                    />
                  ) : (
                    hasPreviews && (
                      <span
                        aria-hidden='true'
                        className='text-muted-foreground/50 hidden text-center text-sm md:block'
                      >
                        —
                      </span>
                    )
                  )}
                </article>
              )
            })}
          </>
        )}
      </div>
      {snapshot?.groups_truncated && (
        <p className='text-muted-foreground text-xs'>
          {t('Showing {{visible}} of {{total}} active items.', {
            visible: snapshot.groups.length,
            total: snapshot.groups_total,
          })}
        </p>
      )}
    </section>
  )
})
