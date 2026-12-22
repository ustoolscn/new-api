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
  ArrowUpDown,
  Check,
  Grid2X2,
  LayoutGrid,
  SlidersHorizontal,
  Table2,
  X,
} from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  sideDrawerContentClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
} from '@/components/drawer-layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { getLobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'

import {
  ENDPOINT_TYPES,
  FILTER_ALL,
  MODEL_TYPE_FILTERS,
  OUTPUT_MODALITY_FILTERS,
  QUOTA_TYPES,
  VIEW_MODES,
  getEndpointTypeLabels,
  getModelTypeLabels,
  getOutputModalityLabels,
  getQuotaTypeLabels,
  getSortLabels,
  type SortOption,
  type ViewMode,
} from '../constants'
import { MODEL_CATEGORY_ORDER, resolveModelCategory } from '../lib/capabilities'
import { MODEL_CATEGORY_VISUALS } from '../lib/category-visuals'
import type { PriceCurrency, PricingModel, PricingVendor } from '../types'
import { PricingSidebar } from './pricing-sidebar'

export interface PricingToolbarProps {
  filteredCount: number
  totalCount?: number
  sortBy: string
  onSortChange: (value: string) => void
  priceCurrency: PriceCurrency
  onPriceCurrencyChange: (value: PriceCurrency) => void
  viewMode: ViewMode
  onViewModeChange: (value: ViewMode) => void
  quotaTypeFilter: string
  endpointTypeFilter: string
  vendorFilter: string
  groupFilter: string
  modelTypeFilter: string
  outputModalityFilter: string
  tagFilter: string
  onQuotaTypeChange: (value: string) => void
  onEndpointTypeChange: (value: string) => void
  onVendorChange: (value: string) => void
  onGroupChange: (value: string) => void
  onModelTypeChange: (value: string) => void
  onOutputModalityChange: (value: string) => void
  onTagChange: (value: string) => void
  vendors: PricingVendor[]
  groups: string[]
  groupRatios?: Record<string, number>
  tags: string[]
  models: PricingModel[]
  hasActiveFilters: boolean
  onClearFilters: () => void
}

export function PricingToolbar(props: PricingToolbarProps) {
  const { t } = useTranslation()
  const [filtersOpen, setFiltersOpen] = useState(false)
  const sortLabels = getSortLabels(t)
  const typeLabels = getModelTypeLabels(t)
  const quotaLabels = getQuotaTypeLabels(t)
  const endpointLabels = getEndpointTypeLabels(t)
  const outputLabels = getOutputModalityLabels(t)

  const categoryTabs = useMemo(() => {
    const counts = new Map<string, number>()
    for (const model of props.models) {
      const cat = resolveModelCategory(model)
      counts.set(cat, (counts.get(cat) ?? 0) + 1)
    }

    return [
      {
        value: MODEL_TYPE_FILTERS.ALL,
        label: t('All'),
        count: props.models.length,
        icon: LayoutGrid,
      },
      ...MODEL_CATEGORY_ORDER.filter(
        (cat) => (counts.get(cat) ?? 0) > 0 || props.modelTypeFilter === cat
      ).map((cat) => ({
        value: cat,
        label: typeLabels[cat],
        count: counts.get(cat) ?? 0,
        icon: MODEL_CATEGORY_VISUALS[cat].icon,
      })),
    ]
  }, [props.modelTypeFilter, props.models, t, typeLabels])

  // Vendors scoped to current model category so users never see 0-count noise
  const categoryScopedModels = useMemo(() => {
    if (props.modelTypeFilter === MODEL_TYPE_FILTERS.ALL) {
      return props.models
    }
    return props.models.filter(
      (model) => resolveModelCategory(model) === props.modelTypeFilter
    )
  }, [props.modelTypeFilter, props.models])

  const vendorPills = useMemo(() => {
    const counts = new Map<string, number>()
    for (const model of categoryScopedModels) {
      if (model.vendor_name) {
        counts.set(model.vendor_name, (counts.get(model.vendor_name) ?? 0) + 1)
      }
    }

    return props.vendors
      .map((vendor) => ({
        name: vendor.name,
        icon: vendor.icon,
        count: counts.get(vendor.name) ?? 0,
      }))
      .filter(
        (vendor) => vendor.count > 0 || props.vendorFilter === vendor.name
      )
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  }, [categoryScopedModels, props.vendorFilter, props.vendors])

  const advancedChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; onRemove: () => void }> =
      []
    if (props.groupFilter !== FILTER_ALL) {
      chips.push({
        key: 'group',
        label: `${t('Groups')}: ${props.groupFilter}`,
        onRemove: () => props.onGroupChange(FILTER_ALL),
      })
    }
    if (props.outputModalityFilter !== OUTPUT_MODALITY_FILTERS.ALL) {
      chips.push({
        key: 'output',
        label: `${t('Supported Outputs')}: ${outputLabels[props.outputModalityFilter as keyof typeof outputLabels] ?? props.outputModalityFilter}`,
        onRemove: () =>
          props.onOutputModalityChange(OUTPUT_MODALITY_FILTERS.ALL),
      })
    }
    if (props.quotaTypeFilter !== QUOTA_TYPES.ALL) {
      chips.push({
        key: 'quota',
        label: `${t('Pricing Type')}: ${quotaLabels[props.quotaTypeFilter as keyof typeof quotaLabels] ?? props.quotaTypeFilter}`,
        onRemove: () => props.onQuotaTypeChange(QUOTA_TYPES.ALL),
      })
    }
    if (props.endpointTypeFilter !== ENDPOINT_TYPES.ALL) {
      chips.push({
        key: 'endpoint',
        label: `${t('Endpoint Type')}: ${endpointLabels[props.endpointTypeFilter as keyof typeof endpointLabels] ?? props.endpointTypeFilter}`,
        onRemove: () => props.onEndpointTypeChange(ENDPOINT_TYPES.ALL),
      })
    }
    if (props.tagFilter !== FILTER_ALL) {
      chips.push({
        key: 'tag',
        label: `${t('Model Tags')}: ${props.tagFilter}`,
        onRemove: () => props.onTagChange(FILTER_ALL),
      })
    }
    return chips
  }, [endpointLabels, outputLabels, props, quotaLabels, t])

  const advancedCount = advancedChips.length

  const handleCategorySelect = useCallback(
    (nextCategory: string) => {
      props.onModelTypeChange(nextCategory)
      if (
        props.vendorFilter !== FILTER_ALL &&
        nextCategory !== MODEL_TYPE_FILTERS.ALL
      ) {
        const hasVendorInNext = props.models.some(
          (model) =>
            resolveModelCategory(model) === nextCategory &&
            model.vendor_name === props.vendorFilter
        )
        if (!hasVendorInNext) {
          props.onVendorChange(FILTER_ALL)
        }
      }
    },
    [props]
  )

  return (
    <div className='space-y-3'>
      {/* Row 1: Primary capability category tabs + compact controls */}
      <div className='flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between'>
        <div
          role='tablist'
          aria-label={t('Category')}
          className='no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5'
        >
          {categoryTabs.map((tab) => {
            const Icon = tab.icon
            const active = props.modelTypeFilter === tab.value
            return (
              <button
                key={tab.value}
                type='button'
                role='tab'
                aria-selected={active}
                data-cinematic-chip=''
                data-active={active ? 'true' : undefined}
                onClick={() => handleCategorySelect(tab.value)}
                className={cn(
                  'inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-all sm:text-[13px]',
                  active
                    ? 'border-primary/40 bg-primary text-primary-foreground shadow-xs'
                    : 'border-border/70 bg-card/70 text-muted-foreground hover:border-border hover:bg-muted/60 hover:text-foreground'
                )}
              >
                <Icon className='size-3.5 shrink-0' aria-hidden />
                <span>{tab.label}</span>
                <span
                  className={cn(
                    'rounded-md px-1.5 py-px font-mono text-[11px] tabular-nums',
                    active
                      ? 'bg-current/12 text-current'
                      : 'bg-muted text-muted-foreground'
                  )}
                >
                  {tab.count}
                </span>
              </button>
            )
          })}
        </div>

        {/* Right utility controls */}
        <div className='flex shrink-0 flex-wrap items-center gap-2'>
          <div
            role='group'
            aria-label={t('Display currency')}
            className='bg-muted/70 border-border/80 inline-flex h-8 items-center rounded-lg border p-0.5'
          >
            {(
              [
                { value: 'USD', label: t('US Dollar') },
                { value: 'CNY', label: t('Chinese Yuan') },
              ] as const
            ).map((opt) => {
              const active = props.priceCurrency === opt.value
              return (
                <button
                  key={opt.value}
                  type='button'
                  aria-pressed={active}
                  onClick={() => props.onPriceCurrencyChange(opt.value)}
                  className={cn(
                    'inline-flex h-full items-center rounded-md px-2.5 text-xs font-medium transition-colors',
                    active
                      ? 'bg-background text-foreground shadow-2xs'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>

          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  className='h-8 gap-1.5 px-2.5 text-xs'
                />
              }
            >
              <ArrowUpDown className='size-3.5' />
              <span>{sortLabels[props.sortBy as SortOption] || t('Sort')}</span>
            </DropdownMenuTrigger>
            <DropdownMenuContent align='end' className='w-44'>
              {Object.entries(sortLabels).map(([value, label]) => (
                <DropdownMenuItem
                  key={value}
                  onClick={() => props.onSortChange(value)}
                  className='gap-2'
                >
                  <Check
                    className={cn(
                      'size-4 shrink-0',
                      props.sortBy === value ? 'opacity-100' : 'opacity-0'
                    )}
                  />
                  {label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          <Button
            type='button'
            variant={advancedCount > 0 ? 'secondary' : 'outline'}
            size='sm'
            onClick={() => setFiltersOpen(true)}
            className='h-8 gap-1.5 px-2.5 text-xs'
          >
            <SlidersHorizontal className='size-3.5' />
            <span>{t('Filters')}</span>
            {advancedCount > 0 && (
              <Badge className='size-4.5 justify-center p-0 font-mono text-[10px]'>
                {advancedCount}
              </Badge>
            )}
          </Button>

          <div
            role='group'
            aria-label={t('View mode')}
            className='bg-muted/60 inline-flex h-8 items-center rounded-lg border p-0.5'
          >
            {(
              [
                {
                  value: VIEW_MODES.CARD,
                  icon: Grid2X2,
                  tooltip: t('Card view'),
                },
                {
                  value: VIEW_MODES.TABLE,
                  icon: Table2,
                  tooltip: t('Table view'),
                },
              ] as const
            ).map((option) => {
              const Icon = option.icon
              const isActive = props.viewMode === option.value
              return (
                <Tooltip key={option.value}>
                  <TooltipTrigger
                    render={
                      <button
                        type='button'
                        onClick={() => props.onViewModeChange(option.value)}
                        aria-pressed={isActive}
                        aria-label={option.tooltip}
                        className={cn(
                          'inline-flex h-full w-7 items-center justify-center rounded-md transition-all',
                          isActive
                            ? 'bg-background text-foreground shadow-2xs'
                            : 'text-muted-foreground hover:text-foreground'
                        )}
                      >
                        <Icon className='size-3.5' />
                      </button>
                    }
                  />
                  <TooltipContent side='bottom' className='text-xs'>
                    {option.tooltip}
                  </TooltipContent>
                </Tooltip>
              )
            })}
          </div>
        </div>
      </div>

      {/* Row 2: Lightweight vendor strip */}
      {vendorPills.length > 1 && (
        <div className='no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5'>
          <button
            type='button'
            onClick={() => props.onVendorChange(FILTER_ALL)}
            className={cn(
              'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors',
              props.vendorFilter === FILTER_ALL
                ? 'border-foreground/30 bg-foreground/8 text-foreground'
                : 'border-transparent bg-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground'
            )}
          >
            <span>{t('All Vendors')}</span>
          </button>

          {vendorPills.map((vendor) => {
            const active = props.vendorFilter === vendor.name
            const icon = vendor.icon ? getLobeIcon(vendor.icon, 14) : null
            return (
              <button
                key={vendor.name}
                type='button'
                onClick={() =>
                  props.onVendorChange(active ? FILTER_ALL : vendor.name)
                }
                className={cn(
                  'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors',
                  active
                    ? 'border-primary/40 bg-primary/10 text-foreground'
                    : 'border-border/50 bg-card/50 text-muted-foreground hover:border-border hover:bg-muted/60 hover:text-foreground'
                )}
              >
                {icon && <span className='shrink-0'>{icon}</span>}
                <span>{vendor.name}</span>
                <span className='text-muted-foreground font-mono text-[11px] tabular-nums'>
                  {vendor.count}
                </span>
              </button>
            )
          })}
        </div>
      )}

      {/* Row 3: Active advanced filter chips (hidden when none are set) */}
      {advancedChips.length > 0 && (
        <div className='flex flex-wrap items-center gap-1.5 text-xs'>
          {advancedChips.map((chip) => (
            <span
              key={chip.key}
              className='bg-muted/70 border-border/70 text-foreground inline-flex items-center gap-1 rounded-full border py-0.5 ps-2.5 pe-1.5 text-xs'
            >
              <span>{chip.label}</span>
              <button
                type='button'
                onClick={chip.onRemove}
                aria-label={t('Reset')}
                className='text-muted-foreground hover:text-foreground rounded-full p-0.5 transition-colors'
              >
                <X className='size-3' />
              </button>
            </span>
          ))}
          <button
            type='button'
            onClick={() => props.onClearFilters()}
            className='text-muted-foreground hover:text-foreground px-1.5 py-0.5 text-xs underline-offset-4 hover:underline'
          >
            {t('Clear all')}
          </button>
        </div>
      )}

      {/* Advanced filters sheet */}
      <Sheet open={filtersOpen} onOpenChange={setFiltersOpen}>
        <SheetContent
          side='right'
          className={sideDrawerContentClassName('sm:max-w-md')}
        >
          <SheetHeader className={sideDrawerHeaderClassName()}>
            <SheetTitle>{t('Filters')}</SheetTitle>
            <SheetDescription>
              {t('Refine models by provider, group, type, and tags.')}
            </SheetDescription>
          </SheetHeader>
          <div className={sideDrawerFormClassName('gap-0')}>
            <PricingSidebar
              quotaTypeFilter={props.quotaTypeFilter}
              endpointTypeFilter={props.endpointTypeFilter}
              groupFilter={props.groupFilter}
              outputModalityFilter={props.outputModalityFilter}
              tagFilter={props.tagFilter}
              priceCurrency={props.priceCurrency}
              onQuotaTypeChange={props.onQuotaTypeChange}
              onEndpointTypeChange={props.onEndpointTypeChange}
              onGroupChange={props.onGroupChange}
              onOutputModalityChange={props.onOutputModalityChange}
              onTagChange={props.onTagChange}
              onPriceCurrencyChange={props.onPriceCurrencyChange}
              groups={props.groups}
              groupRatios={props.groupRatios}
              tags={props.tags}
              models={props.models}
              hasActiveFilters={props.hasActiveFilters || advancedCount > 0}
              onClearFilters={() => props.onClearFilters()}
            />
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}
