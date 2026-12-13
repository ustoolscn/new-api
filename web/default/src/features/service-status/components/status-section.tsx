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
import { Bike, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { GalleryRow } from '@/features/iq-test'
import type { PelicanResult } from '@/features/iq-test/api'
import { formatCompactNumber } from '@/lib/format'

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
  const [search, setSearch] = useState('')
  const [expanded, setExpanded] = useState(false)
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

  let emptyGallery: React.ReactNode = <Skeleton className='h-4 w-24' />
  if (failed) emptyGallery = t('Request failed')
  else if (results) emptyGallery = t('No test results yet')

  let missingMetric = t('No request data in this period')
  if (!snapshot) missingMetric = t('Unable to load service status')
  else if (snapshot.groups_truncated) missingMetric = t('No data')

  return (
    <section className='space-y-4'>
      <div className='flex flex-col justify-between gap-3 sm:flex-row sm:items-end'>
        <div>
          <h2 className='text-xl font-semibold tracking-tight'>
            {t('Group status')}
          </h2>
          <p className='text-muted-foreground mt-1 text-sm'>
            {t('IQ Test')} ·{' '}
            {t('Draw a pelican riding a bicycle using HTML and SVG.')}
          </p>
        </div>
        {(groups.length > 1 || search) && (
          <div className='relative w-full sm:w-64'>
            <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2' />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t('Search groups...')}
              className='pl-9'
            />
          </div>
        )}
      </div>

      <div className='space-y-5'>
        {visibleGroups.length === 0 ? (
          <div className='text-muted-foreground py-10 text-center text-sm'>
            {normalizedSearch ? t('No matching results') : emptyGallery}
          </div>
        ) : (
          visibleGroups.map(({ name, metric, items }) => (
            <article
              key={name}
              className='bg-card min-w-0 overflow-hidden rounded-2xl border shadow-sm'
            >
              <div className='space-y-4 px-4 py-5 sm:px-5'>
                <div className='flex flex-wrap items-center justify-between gap-3'>
                  <div className='min-w-0'>
                    <h3 className='truncate text-lg font-semibold' title={name}>
                      {name}
                    </h3>
                    <p className='text-muted-foreground mt-1 text-xs'>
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
                    <div className='grid grid-cols-2 gap-5 text-right'>
                      <div>
                        <div className='font-mono text-sm font-semibold tabular-nums'>
                          {metric.success_rate == null
                            ? t('No data')
                            : `${metric.success_rate.toFixed(2)}%`}
                        </div>
                        <div className='text-muted-foreground mt-1 text-xs'>
                          {t('Success rate')}
                        </div>
                      </div>
                      <div>
                        <div className='font-mono text-sm font-semibold tabular-nums'>
                          {metric.median_ttft_ms == null
                            ? t('No data')
                            : `${metric.median_ttft_ms.toLocaleString()} ms`}
                        </div>
                        <div className='text-muted-foreground mt-1 text-xs'>
                          {t('Median first-token response')}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
                {metric && snapshot && (
                  <StatusTimeline
                    periods={snapshot.periods}
                    series={metric.series}
                  />
                )}
              </div>
              <div className='bg-muted/30 border-t px-4 py-3 sm:px-5'>
                {items.length ? (
                  <GalleryRow name={name} items={items} />
                ) : (
                  <div className='text-muted-foreground flex items-center gap-2 text-sm'>
                    <Bike className='size-4' />
                    {t('IQ Test')} ·{emptyGallery}
                  </div>
                )}
              </div>
            </article>
          ))
        )}
      </div>
      <div className='flex flex-wrap items-center justify-between gap-3'>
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
