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
import { useQuery } from '@tanstack/react-query'
import { Settings2, Sparkles } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { BadgeListCell, StaticDataTable } from '@/components/data-table'
import { ProviderBadge } from '@/components/provider-badge'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { getEnabledModels } from '@/features/channels/api'
import { cn } from '@/lib/utils'

import { getMissingModels, getModels, getVendors } from '../api'
import {
  formatEndpointsDisplay,
  modelsQueryKeys,
  parseModelTags,
  vendorsQueryKeys,
} from '../lib'
import {
  formatUsdPriceCompact,
  useModelPricingMap,
} from '../lib/use-model-pricing-map'
import type { Model, Vendor } from '../types'
import { useModels } from './models-provider'

type UnsetFilter = 'all' | 'missing-metadata' | 'missing-price'

type UnsetModelRow = {
  modelName: string
  missingMetadata: boolean
  missingPrice: boolean
  existingModel?: Model
}

export function UnsetModelsTable() {
  const { t } = useTranslation()
  const { setCurrentRow, setOpen } = useModels()
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<UnsetFilter>('all')

  const { pricingByModel, configuredModelNames, isLoading: pricingLoading } =
    useModelPricingMap()

  const missingQuery = useQuery({
    queryKey: modelsQueryKeys.missing(),
    queryFn: getMissingModels,
  })

  const enabledModelsQuery = useQuery({
    queryKey: ['enabled-models'],
    queryFn: getEnabledModels,
    staleTime: 60 * 1000,
  })

  const existingModelsQuery = useQuery({
    queryKey: modelsQueryKeys.list({ p: 1, page_size: 1000 }),
    queryFn: () => getModels({ p: 1, page_size: 1000 }),
    staleTime: 60 * 1000,
  })

  const vendorsQuery = useQuery({
    queryKey: vendorsQueryKeys.list(),
    queryFn: () => getVendors({ page_size: 1000 }),
  })

  const vendorMap = useMemo(() => {
    const map: Record<number, Vendor> = {}
    for (const v of vendorsQuery.data?.data?.items ?? []) {
      map[v.id] = v
    }
    return map
  }, [vendorsQuery.data?.data?.items])

  const allUnsetRows = useMemo<UnsetModelRow[]>(() => {
    const missingMetaSet = new Set(
      (missingQuery.data?.data ?? []).map((n) => n.trim()).filter(Boolean)
    )
    const existingByName = new Map<string, Model>()
    for (const m of existingModelsQuery.data?.data?.items ?? []) {
      if (m.model_name?.trim()) {
        existingByName.set(m.model_name.trim(), m)
      }
    }

    const candidateNames = new Set<string>([
      ...missingMetaSet,
      ...(enabledModelsQuery.data?.data ?? [])
        .map((n) => n.trim())
        .filter(Boolean),
      ...existingByName.keys(),
    ])

    const rows: UnsetModelRow[] = []
    for (const modelName of candidateNames) {
      const existing = existingByName.get(modelName)
      const missingMetadata = missingMetaSet.has(modelName) || !existing
      const missingPrice = !configuredModelNames.has(modelName)
      if (!missingMetadata && !missingPrice) continue
      rows.push({
        modelName,
        missingMetadata,
        missingPrice,
        existingModel: existing,
      })
    }

    return rows.sort(
      (a, b) =>
        Number(b.missingMetadata && b.missingPrice) -
          Number(a.missingMetadata && a.missingPrice) ||
        Number(b.missingMetadata) - Number(a.missingMetadata) ||
        a.modelName.localeCompare(b.modelName)
    )
  }, [
    missingQuery.data?.data,
    enabledModelsQuery.data?.data,
    existingModelsQuery.data?.data?.items,
    configuredModelNames,
  ])

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return allUnsetRows.filter((row) => {
      if (filter === 'missing-metadata' && !row.missingMetadata) return false
      if (filter === 'missing-price' && !row.missingPrice) return false
      if (q && !row.modelName.toLowerCase().includes(q)) return false
      return true
    })
  }, [allUnsetRows, filter, search])

  const counts = useMemo(() => {
    let meta = 0
    let price = 0
    for (const r of allUnsetRows) {
      if (r.missingMetadata) meta += 1
      if (r.missingPrice) price += 1
    }
    return { all: allUnsetRows.length, meta, price }
  }, [allUnsetRows])

  const handleConfigure = (row: UnsetModelRow) => {
    if (row.existingModel) {
      setCurrentRow(row.existingModel)
      setOpen('update-model')
    } else {
      setCurrentRow({ model_name: row.modelName } as unknown as Model)
      setOpen('create-model')
    }
  }

  const isLoading =
    missingQuery.isLoading ||
    enabledModelsQuery.isLoading ||
    existingModelsQuery.isLoading ||
    pricingLoading

  return (
    <div className='space-y-3'>
      {/* Filter toolbar aligned with Models Metadata table */}
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='flex flex-wrap items-center gap-2'>
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('Filter by model name...')}
            className='h-8 w-64 text-xs'
          />
          <div className='flex items-center gap-1'>
            {(
              [
                ['all', `${t('All')} (${counts.all})`],
                ['missing-metadata', `${t('Missing metadata')} (${counts.meta})`],
                ['missing-price', `${t('Unset price')} (${counts.price})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type='button'
                onClick={() => setFilter(key)}
                className={cn(
                  'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                  filter === key
                    ? 'border-primary/40 bg-primary/10 text-primary'
                    : 'border-border/70 bg-background/70 text-muted-foreground hover:text-foreground'
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <span className='text-muted-foreground text-xs'>
          {t(
            'Models missing metadata or pricing. Click Configure to fill details or auto-fill from OpenRouter.'
          )}
        </span>
      </div>

      <StaticDataTable
        data={filteredRows}
        getRowKey={(row) => row.modelName}
        emptyClassName='text-muted-foreground h-32 text-sm'
        emptyContent={
          isLoading
            ? t('Loading...')
            : t('All active models have both metadata and pricing configured.')
        }
        columns={[
          {
            id: 'model_name',
            header: t('Model Name'),
            className: 'min-w-[220px]',
            cell: (row) => (
              <StatusBadge
                label={row.modelName}
                variant='neutral'
                copyText={row.modelName}
                size='sm'
                className='-ml-1.5 font-mono'
              />
            ),
          },
          {
            id: 'missing',
            header: t('Missing Items'),
            className: 'w-[180px]',
            cell: (row) => (
              <div className='flex flex-wrap items-center gap-1'>
                {row.missingMetadata ? (
                  <StatusBadge
                    label={t('Missing metadata')}
                    variant='warning'
                    size='sm'
                    copyable={false}
                  />
                ) : null}
                {row.missingPrice ? (
                  <StatusBadge
                    label={t('Unset price')}
                    variant='danger'
                    size='sm'
                    copyable={false}
                  />
                ) : null}
              </div>
            ),
          },
          {
            id: 'vendor',
            header: t('Vendor'),
            className: 'w-[130px]',
            cell: (row) => {
              const vendor = row.existingModel?.vendor_id
                ? vendorMap[row.existingModel.vendor_id]
                : undefined
              if (!vendor) {
                return <span className='text-muted-foreground text-xs'>—</span>
              }
              return <ProviderBadge iconKey={vendor.icon} label={vendor.name} />
            },
          },
          {
            id: 'tags',
            header: t('Tags'),
            className: 'w-[150px]',
            cell: (row) => {
              const tags = parseModelTags(row.existingModel?.tags)
              if (tags.length === 0) {
                return <span className='text-muted-foreground text-xs'>—</span>
              }
              return (
                <BadgeListCell
                  items={tags.map((tag) => (
                    <StatusBadge
                      key={tag}
                      label={tag}
                      autoColor={tag}
                      size='sm'
                    />
                  ))}
                />
              )
            },
          },
          {
            id: 'endpoints',
            header: t('Endpoints'),
            className: 'w-[170px]',
            cell: (row) => {
              const endpoints = formatEndpointsDisplay(
                row.existingModel?.endpoints
              )
              if (endpoints.length === 0) {
                return <span className='text-muted-foreground text-xs'>—</span>
              }
              return (
                <BadgeListCell
                  max={2}
                  items={endpoints.map((ep) => (
                    <StatusBadge key={ep} label={ep} autoColor={ep} size='sm' />
                  ))}
                />
              )
            },
          },
          {
            id: 'pricing',
            header: t('Price'),
            className: 'w-[165px]',
            cell: (row) => {
              const entry = pricingByModel.get(row.modelName)
              if (!entry || entry.mode === 'unset') {
                return <span className='text-muted-foreground text-xs'>—</span>
              }
              if (entry.mode === 'fixed') {
                return (
                  <span className='font-mono text-xs tabular-nums'>
                    {formatUsdPriceCompact(entry.fixedPriceUsd)} / {t('call')}
                  </span>
                )
              }
              return (
                <div className='font-mono text-xs tabular-nums'>
                  {formatUsdPriceCompact(entry.inputUsdPerMillion)} /{' '}
                  {formatUsdPriceCompact(entry.outputUsdPerMillion)}
                  <span className='text-muted-foreground ml-1 text-[10px]'>
                    /1M
                  </span>
                </div>
              )
            },
          },
          {
            id: 'actions',
            header: t('Actions'),
            className: 'w-[130px] text-right',
            cellClassName: 'text-right',
            cell: (row) => (
              <Button
                type='button'
                size='sm'
                variant='outline'
                className='h-7 gap-1 px-2.5 text-xs'
                onClick={() => handleConfigure(row)}
              >
                {row.missingMetadata ? (
                  <Sparkles className='size-3.5' />
                ) : (
                  <Settings2 className='size-3.5' />
                )}
                <span>{t('Configure')}</span>
              </Button>
            ),
          },
        ]}
      />
    </div>
  )
}
