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
import { Search } from 'lucide-react'
import { memo, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { GroupIQPreview } from '@/features/iq-test'
import type { PelicanIndexEntry } from '@/features/iq-test/api'
import { formatCompactNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import {
  resolveServiceStatusDisplayConfig,
  resolveTtftMs,
} from '../lib/display-config'
import type { ServiceStatusMetric, ServiceStatusSnapshot } from '../types'
import { StatusTimeline } from './status-timeline'

type GroupRow = {
  name: string
  metric?: ServiceStatusMetric
  items: PelicanIndexEntry[]
}

type FooterMetricEntry = {
  key: string
  label: string
  value: string
  title?: string
}

function getFooterGridClass(count: number): string {
  if (count >= 3) return 'grid-cols-3'
  if (count === 2) return 'grid-cols-2'
  return 'grid-cols-1'
}

function getFooterItemPadding(index: number, total: number): string {
  if (total <= 1) return ''
  if (index === 0) return 'pe-3'
  if (index === total - 1) return 'ps-3'
  return 'px-3'
}

function getGroupHealthDotClass(rate: number | null | undefined): string {
  if (rate == null) return 'bg-muted-foreground/45'
  if (rate >= 99) return 'bg-emerald-500'
  if (rate >= 95) return 'bg-amber-500'
  return 'bg-rose-500'
}

function getGroupRateBadgeClass(rate: number | null | undefined): string {
  if (rate == null) {
    return 'bg-muted text-muted-foreground'
  }
  if (rate >= 99) {
    return 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300'
  }
  if (rate >= 95) {
    return 'bg-amber-500/14 text-amber-800 dark:bg-amber-400/15 dark:text-amber-300'
  }
  return 'bg-rose-500/14 text-rose-700 dark:bg-rose-400/15 dark:text-rose-300'
}

function getGroupCardAccentClass(rate: number | null | undefined): string {
  if (rate == null || rate >= 99) return ''
  if (rate >= 95) {
    return 'border-amber-500/40 dark:border-amber-400/35'
  }
  return 'border-rose-500/45 dark:border-rose-400/40'
}

function shortenBucketLabel(label?: string): string {
  if (!label) return ''
  // "2026-12-22 05:00" -> "12-22 05:00"
  return label.replace(/^\d{4}-/, '')
}

function GroupMetricItem(props: {
  label: string
  value: string
  title?: string
  className?: string
}) {
  return (
    <div className={cn('min-w-0', props.className)} title={props.title}>
      <div className='text-muted-foreground truncate text-[11px] leading-tight'>
        {props.label}
      </div>
      <div className='text-foreground mt-1 truncate font-mono text-sm leading-tight font-semibold tabular-nums'>
        {props.value}
      </div>
    </div>
  )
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
  const display = resolveServiceStatusDisplayConfig(snapshot)
  const ttftLabel = t('First-token response {{percentile}}', {
    percentile: display.ttftPercentileLabel,
  })
  const cacheLabel = t('Cache hit rate {{percentile}}', {
    percentile: display.cachePercentileLabel,
  })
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
  const hasAnyPreview = groups.some((row) => row.items.length > 0)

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

  const startBucketLabel = shortenBucketLabel(
    snapshot?.periods[0]?.bucket_label
  )
  const endBucketLabel = shortenBucketLabel(
    snapshot?.periods.at(-1)?.bucket_label
  )

  return (
    <section className='flex flex-col gap-2.5'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='flex min-w-0 items-center gap-2'>
          <h2 className='text-foreground text-base font-semibold tracking-tight'>
            {t('Group status')}
          </h2>
          {visibleGroups.length > 0 && (
            <span className='bg-muted text-muted-foreground rounded-full px-2 py-0.5 font-mono text-xs font-medium tabular-nums'>
              {visibleGroups.length}
            </span>
          )}
        </div>
        {(groups.length > 1 || search) && (
          <div className='relative w-44 sm:w-60'>
            <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2' />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t('Search groups...')}
              className='h-8 pr-2.5 pl-8 text-xs'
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

      {visibleGroups.length === 0 ? (
        <div
          data-cinematic-card='panel'
          className='bg-card text-muted-foreground rounded-xl border py-12 text-center text-sm'
        >
          {normalizedSearch ? t('No matching results') : emptyGallery}
        </div>
      ) : (
        <div
          className={cn(
            'grid grid-cols-1',
            hasAnyPreview
              ? 'gap-3.5 xl:grid-cols-2'
              : 'gap-3 md:grid-cols-2 xl:grid-cols-3'
          )}
        >
          {visibleGroups.map(({ name, metric, items }) => {
            const ttft = resolveTtftMs(metric)
            const successRate = metric?.success_rate ?? null
            const hasPreview = items.length > 0
            const footerMetrics: FooterMetricEntry[] = []
            if (metric && snapshot) {
              if (display.showRequestCount) {
                footerMetrics.push({
                  key: 'requests',
                  label: t('Requests'),
                  value: formatCompactNumber(metric.request_count),
                })
              }
              if (display.showTtft) {
                footerMetrics.push({
                  key: 'ttft',
                  label: ttftLabel,
                  value:
                    ttft == null ? t('No data') : `${ttft.toLocaleString()} ms`,
                  title: ttftLabel,
                })
              }
              if (display.showCacheHitRate) {
                footerMetrics.push({
                  key: 'cache_hit_rate',
                  label: cacheLabel,
                  value:
                    metric.cache_hit_rate == null
                      ? t('No data')
                      : `${metric.cache_hit_rate.toFixed(2)}%`,
                  title: t('Cache read tokens divided by total input tokens'),
                })
              }
            }
            return (
              <article
                key={name}
                data-cinematic-card='panel'
                className={cn(
                  'bg-card flex min-w-0 flex-col overflow-hidden rounded-xl border shadow-xs transition-colors',
                  getGroupCardAccentClass(metric?.success_rate)
                )}
              >
                {/* Top tier: Group status + success timeline on left, optional SVG artwork on right */}
                <div
                  className={cn(
                    'flex flex-1 flex-col gap-3.5 p-3.5 sm:flex-row sm:items-stretch sm:gap-4 sm:p-4',
                    hasAnyPreview && 'sm:min-h-[149px] xl:min-h-[158px]'
                  )}
                >
                  <div className='flex min-w-0 flex-1 flex-col justify-between gap-3'>
                    <div className='flex items-center justify-between gap-3'>
                      <div className='flex min-w-0 flex-1 items-center gap-2'>
                        <span
                          aria-hidden='true'
                          className={cn(
                            'size-2 shrink-0 rounded-full',
                            getGroupHealthDotClass(metric?.success_rate)
                          )}
                        />
                        <h3
                          className='text-foreground min-w-0 truncate text-[15px] leading-snug font-semibold'
                          title={name}
                        >
                          {name}
                        </h3>
                      </div>

                      {metric && (
                        <div className='flex shrink-0 items-center gap-1.5'>
                          <span className='text-muted-foreground hidden text-[11px] sm:inline'>
                            {t('Success rate')}
                          </span>
                          <span
                            className={cn(
                              'rounded-md px-2 py-0.5 font-mono text-sm leading-tight font-bold tabular-nums',
                              getGroupRateBadgeClass(metric.success_rate)
                            )}
                          >
                            {successRate == null
                              ? t('No data')
                              : `${successRate.toFixed(2)}%`}
                          </span>
                        </div>
                      )}
                    </div>

                    {metric && snapshot ? (
                      <div className='space-y-1.5'>
                        <StatusTimeline
                          periods={snapshot.periods}
                          series={metric.series}
                          showRequestCount={display.showRequestCount}
                          showTtft={display.showTtft}
                          ttftLabel={ttftLabel}
                          showCacheHitRate={display.showCacheHitRate}
                          cacheLabel={cacheLabel}
                          compact
                        />
                        <div className='text-muted-foreground flex items-center justify-between gap-2 text-[11px] tabular-nums'>
                          <span>{startBucketLabel}</span>
                          <span>{endBucketLabel}</span>
                        </div>
                      </div>
                    ) : (
                      <p className='text-muted-foreground py-2 text-xs'>
                        {missingMetric}
                      </p>
                    )}
                  </div>

                  {hasPreview && (
                    <div className='flex shrink-0 items-center sm:w-52 xl:w-56'>
                      <GroupIQPreview
                        name={name}
                        items={items}
                        selectedId={selectedId}
                        onSelect={setPreviewId}
                        size='card'
                      />
                    </div>
                  )}
                </div>

                {/* Bottom tier: Full-width configurable metrics strip (requests, TTFT, cache hit rate) */}
                {footerMetrics.length > 0 && (
                  <div
                    className={cn(
                      'border-border/60 bg-muted/30 dark:bg-muted/15 divide-border/60 grid divide-x border-t px-3.5 py-2.5 sm:px-4',
                      getFooterGridClass(footerMetrics.length)
                    )}
                  >
                    {footerMetrics.map((item, index) => (
                      <GroupMetricItem
                        key={item.key}
                        label={item.label}
                        value={item.value}
                        title={item.title}
                        className={getFooterItemPadding(
                          index,
                          footerMetrics.length
                        )}
                      />
                    ))}
                  </div>
                )}
              </article>
            )
          })}
        </div>
      )}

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
