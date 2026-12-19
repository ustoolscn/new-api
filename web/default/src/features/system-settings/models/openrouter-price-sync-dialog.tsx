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
import { Loader2, RefreshCw, Search, Sparkles } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { getEnabledModels } from '@/features/channels/api'
import { getOpenRouterCatalog } from '@/features/models/api'
import {
  formatUsdPerMillion,
  matchOpenRouterModel,
} from '@/features/models/lib/openrouter-match'
import type { OpenRouterCatalogModel } from '@/features/models/types'

import {
  convertOpenRouterPriceToRatios,
  type ConvertedOpenRouterRatios,
} from './openrouter-price-sync'

type OpenRouterSyncRow = {
  modelName: string
  source: OpenRouterCatalogModel
  isUnset: boolean
  ratios: ConvertedOpenRouterRatios
}

type OpenRouterPriceSyncDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  existingModelNames: string[]
  configuredPriceModelNames: Set<string>
  defaultOnlyUnset?: boolean
  onApply: (
    items: Array<{ modelName: string; ratios: ConvertedOpenRouterRatios }>
  ) => void | Promise<void>
}

export function OpenRouterPriceSyncDialog({
  open,
  onOpenChange,
  existingModelNames,
  configuredPriceModelNames,
  defaultOnlyUnset = false,
  onApply,
}: OpenRouterPriceSyncDialogProps) {
  const { t } = useTranslation()
  const [mode, setMode] = useState<'matched' | 'catalog'>('matched')
  const [userPickedMode, setUserPickedMode] = useState(false)
  const [search, setSearch] = useState('')
  const [multiplierInput, setMultiplierInput] = useState('1')
  const [onlyUnset, setOnlyUnset] = useState(defaultOnlyUnset)
  const [selectedNames, setSelectedNames] = useState<Set<string>>(new Set())
  const [applying, setApplying] = useState(false)

  const multiplier = useMemo(() => {
    const parsed = Number(multiplierInput)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 1
  }, [multiplierInput])

  const catalogQuery = useQuery({
    queryKey: ['openrouter-catalog'],
    enabled: open,
    staleTime: 10 * 60 * 1000,
    queryFn: async () => {
      const res = await getOpenRouterCatalog()
      if (!res.success || !res.data?.items) {
        throw new Error(res.message || 'Failed to fetch OpenRouter catalog')
      }
      return res.data.items
    },
  })

  const enabledModelsQuery = useQuery({
    queryKey: ['enabled-models'],
    enabled: open,
    staleTime: 60 * 1000,
    queryFn: getEnabledModels,
  })

  const catalog = useMemo(() => catalogQuery.data ?? [], [catalogQuery.data])

  const siteModelNames = useMemo(() => {
    const set = new Set<string>(existingModelNames)
    for (const name of enabledModelsQuery.data?.data ?? []) {
      if (name?.trim()) set.add(name.trim())
    }
    return [...set].sort((a, b) => a.localeCompare(b))
  }, [existingModelNames, enabledModelsQuery.data?.data])

  const matchedRows = useMemo<OpenRouterSyncRow[]>(() => {
    if (catalog.length === 0) return []
    const rows: OpenRouterSyncRow[] = []
    for (const modelName of siteModelNames) {
      const match = matchOpenRouterModel(catalog, modelName)
      const best = match.candidates[0]
      if (!best) continue
      const ratios = convertOpenRouterPriceToRatios(best, multiplier)
      if (!ratios) continue
      rows.push({
        modelName,
        source: best,
        isUnset: !configuredPriceModelNames.has(modelName),
        ratios,
      })
    }
    return rows
  }, [catalog, siteModelNames, multiplier, configuredPriceModelNames])

  useEffect(() => {
    if (
      open &&
      !userPickedMode &&
      !catalogQuery.isLoading &&
      !enabledModelsQuery.isLoading &&
      catalog.length > 0 &&
      matchedRows.length === 0
    ) {
      setMode('catalog')
    }
  }, [
    open,
    userPickedMode,
    catalogQuery.isLoading,
    enabledModelsQuery.isLoading,
    catalog.length,
    matchedRows.length,
  ])

  const catalogRows = useMemo<OpenRouterSyncRow[]>(() => {
    const q = search.trim().toLowerCase()
    const rows: OpenRouterSyncRow[] = []
    for (const item of catalog) {
      const ratios = convertOpenRouterPriceToRatios(item, multiplier)
      if (!ratios) continue
      if (q) {
        const hay =
          `${item.id} ${item.slug} ${item.name} ${item.provider}`.toLowerCase()
        if (!hay.includes(q)) continue
      }
      const modelName = item.slug || item.id
      rows.push({
        modelName,
        source: item,
        isUnset: !configuredPriceModelNames.has(modelName),
        ratios,
      })
      if (rows.length >= 100) break
    }
    return rows
  }, [catalog, search, multiplier, configuredPriceModelNames])

  const visibleRows = useMemo(() => {
    if (mode === 'catalog') return catalogRows
    const q = search.trim().toLowerCase()
    return matchedRows.filter((row) => {
      if (onlyUnset && !row.isUnset) return false
      if (!q) return true
      return (
        row.modelName.toLowerCase().includes(q) ||
        row.source.id.toLowerCase().includes(q)
      )
    })
  }, [mode, catalogRows, matchedRows, onlyUnset, search])

  const allVisibleSelected =
    visibleRows.length > 0 &&
    visibleRows.every((r) => selectedNames.has(r.modelName))

  const toggleAllVisible = (checked: boolean) => {
    setSelectedNames((prev) => {
      const next = new Set(prev)
      for (const row of visibleRows) {
        if (checked) next.add(row.modelName)
        else next.delete(row.modelName)
      }
      return next
    })
  }

  const toggleOne = (modelName: string, checked: boolean) => {
    setSelectedNames((prev) => {
      const next = new Set(prev)
      if (checked) next.add(modelName)
      else next.delete(modelName)
      return next
    })
  }

  const handleRefreshCatalog = async () => {
    try {
      await getOpenRouterCatalog({ refresh: true })
      await catalogQuery.refetch()
      toast.success(t('OpenRouter catalog refreshed'))
    } catch {
      toast.error(t('Failed to load OpenRouter catalog'))
    }
  }

  const handleApplySelected = async () => {
    const allPool = new Map<string, OpenRouterSyncRow>()
    for (const row of matchedRows) allPool.set(row.modelName, row)
    for (const row of catalogRows) {
      if (!allPool.has(row.modelName)) allPool.set(row.modelName, row)
    }
    const chosen = [...selectedNames]
      .map((name) => allPool.get(name))
      .filter((row): row is OpenRouterSyncRow => Boolean(row))
      .map((row) => ({ modelName: row.modelName, ratios: row.ratios }))

    if (chosen.length === 0) {
      toast.info(t('Select at least one model to sync'))
      return
    }

    setApplying(true)
    try {
      await onApply(chosen)
      setSelectedNames(new Set())
      onOpenChange(false)
    } finally {
      setApplying(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (nextOpen) {
          setOnlyUnset(defaultOnlyUnset)
          setSelectedNames(new Set())
          setMode('matched')
          setUserPickedMode(false)
        }
        onOpenChange(nextOpen)
      }}
      title={t('Sync Prices from OpenRouter')}
      description={t(
        'Fetch official per-1M-token USD prices from OpenRouter and convert them automatically into internal billing ratios (1.0x = $2 / 1M input tokens).'
      )}
      contentClassName='sm:max-w-4xl'
      contentHeight='auto'
      bodyClassName='space-y-4'
      footer={
        <div className='flex w-full flex-wrap items-center justify-between gap-2'>
          <span className='text-muted-foreground text-xs tabular-nums'>
            {t('Selected {{count}} models', { count: selectedNames.size })}
          </span>
          <div className='flex items-center gap-2'>
            <Button
              type='button'
              variant='outline'
              onClick={() => onOpenChange(false)}
            >
              {t('Cancel')}
            </Button>
            <Button
              type='button'
              disabled={selectedNames.size === 0 || applying}
              onClick={handleApplySelected}
            >
              <Sparkles className='mr-1.5 size-3.5' />
              {applying
                ? t('Applying...')
                : t('Apply & Save ({{count}})', { count: selectedNames.size })}
            </Button>
          </div>
        </div>
      }
    >
      {/* Controls bar */}
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <Tabs
          value={mode}
          onValueChange={(v) => {
            setUserPickedMode(true)
            setMode(v as 'matched' | 'catalog')
          }}
        >
          <TabsList className='h-8'>
            <TabsTrigger value='matched' className='px-3 text-xs'>
              {t('Matched Site Models')} ({matchedRows.length})
            </TabsTrigger>
            <TabsTrigger value='catalog' className='px-3 text-xs'>
              {t('Browse OpenRouter Catalog')}
            </TabsTrigger>
          </TabsList>
        </Tabs>

        <div className='flex flex-wrap items-center gap-2'>
          <div className='flex items-center gap-1.5 text-xs'>
            <span className='text-muted-foreground whitespace-nowrap'>
              {t('Price multiplier')}
            </span>
            <Input
              type='number'
              min={0.01}
              step='0.05'
              value={multiplierInput}
              onChange={(e) => setMultiplierInput(e.target.value)}
              className='h-8 w-20 font-mono text-xs'
              aria-label={t('Price multiplier')}
            />
            <span className='text-muted-foreground'>×</span>
          </div>
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='h-8'
            disabled={catalogQuery.isFetching}
            onClick={handleRefreshCatalog}
          >
            <RefreshCw
              className={`mr-1.5 size-3.5 ${catalogQuery.isFetching ? 'animate-spin' : ''}`}
            />
            {t('Refresh')}
          </Button>
        </div>
      </div>

      {/* Search & quick filter */}
      <div className='flex flex-wrap items-center gap-3'>
        <div className='relative flex-1 min-w-[220px]'>
          <Search className='text-muted-foreground absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2' />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('Search model name or provider...')}
            className='h-8 pl-8 text-xs'
          />
        </div>
        {mode === 'matched' ? (
          <label className='flex cursor-pointer items-center gap-2 text-xs select-none'>
            <Checkbox
              checked={onlyUnset}
              onCheckedChange={(v) => setOnlyUnset(Boolean(v))}
            />
            <span>{t('Only unset price models')}</span>
          </label>
        ) : null}
      </div>

      {/* Preview Table */}
      <div className='max-h-[420px] overflow-auto rounded-lg border'>
        {catalogQuery.isLoading ? (
          <div className='text-muted-foreground flex h-44 items-center justify-center gap-2 text-xs'>
            <Loader2 className='size-4 animate-spin' />
            <span>{t('Loading OpenRouter catalog...')}</span>
          </div>
        ) : visibleRows.length === 0 ? (
          <div className='text-muted-foreground flex h-40 items-center justify-center text-xs'>
            {t('No matching OpenRouter models found.')}
          </div>
        ) : (
          <table className='w-full border-collapse text-xs'>
            <thead className='bg-muted/50 sticky top-0 z-10 border-b text-left'>
              <tr>
                <th className='w-10 px-3 py-2'>
                  <Checkbox
                    checked={allVisibleSelected}
                    onCheckedChange={(v) => toggleAllVisible(Boolean(v))}
                    aria-label={t('Select all')}
                  />
                </th>
                <th className='px-3 py-2 font-medium'>{t('Model')}</th>
                <th className='px-3 py-2 font-medium'>{t('Input / 1M')}</th>
                <th className='px-3 py-2 font-medium'>{t('Output / 1M')}</th>
                <th className='px-3 py-2 font-medium'>{t('Cache Read')}</th>
                <th className='px-3 py-2 font-medium'>{t('System Ratio')}</th>
              </tr>
            </thead>
            <tbody className='divide-y'>
              {visibleRows.map((row) => {
                const checked = selectedNames.has(row.modelName)
                return (
                  <tr
                    key={`${row.modelName}:${row.source.id}`}
                    className='hover:bg-muted/30 cursor-pointer transition-colors'
                    onClick={() => toggleOne(row.modelName, !checked)}
                  >
                    <td
                      className='px-3 py-2'
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Checkbox
                        checked={checked}
                        onCheckedChange={(v) =>
                          toggleOne(row.modelName, Boolean(v))
                        }
                      />
                    </td>
                    <td className='px-3 py-2'>
                      <div className='flex items-center gap-1.5'>
                        <span className='font-mono font-medium'>
                          {row.modelName}
                        </span>
                        {row.isUnset ? (
                          <Badge
                            variant='secondary'
                            className='h-4 px-1 text-[10px]'
                          >
                            {t('Unset')}
                          </Badge>
                        ) : null}
                      </div>
                      <div className='text-muted-foreground text-[11px]'>
                        {row.source.id}
                      </div>
                    </td>
                    <td className='px-3 py-2 font-mono tabular-nums'>
                      {formatUsdPerMillion(row.ratios.promptUsdPerMillion)}
                    </td>
                    <td className='px-3 py-2 font-mono tabular-nums'>
                      {formatUsdPerMillion(row.ratios.completionUsdPerMillion)}
                    </td>
                    <td className='px-3 py-2 font-mono tabular-nums'>
                      {formatUsdPerMillion(row.ratios.cacheReadUsdPerMillion)}
                    </td>
                    <td className='text-muted-foreground px-3 py-2 font-mono tabular-nums'>
                      <span>×{row.ratios.modelRatio}</span>
                      {row.ratios.completionRatio !== undefined ? (
                        <span className='ml-1.5 opacity-75'>
                          / ×{row.ratios.completionRatio}
                        </span>
                      ) : null}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </Dialog>
  )
}
