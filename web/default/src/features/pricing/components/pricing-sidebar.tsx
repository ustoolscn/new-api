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
import { ChevronDown, RotateCcw } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { cn } from '@/lib/utils'

import {
  ENDPOINT_TYPES,
  FILTER_ALL,
  OUTPUT_MODALITY_FILTERS,
  QUOTA_TYPES,
  getEndpointTypeLabels,
  getOutputModalityLabels,
  getQuotaTypeLabels,
} from '../constants'
import { parseTags } from '../lib/filters'
import { formatCompactRatioLabel } from '../lib/pricing-comparison'
import type { PriceCurrency, PricingModel } from '../types'

type FilterOption = {
  value: string
  label: string
  count?: number
  suffix?: string
  icon?: ReactNode
}

type FilterSectionProps = {
  title: string
  value: string
  options: FilterOption[]
  onChange: (value: string) => void
  defaultOpen?: boolean
}

export interface PricingSidebarProps {
  quotaTypeFilter: string
  endpointTypeFilter: string
  groupFilter: string
  outputModalityFilter: string
  tagFilter: string
  priceCurrency: PriceCurrency
  onQuotaTypeChange: (value: string) => void
  onEndpointTypeChange: (value: string) => void
  onGroupChange: (value: string) => void
  onOutputModalityChange: (value: string) => void
  onTagChange: (value: string) => void
  onPriceCurrencyChange: (value: PriceCurrency) => void
  groups: string[]
  groupRatios?: Record<string, number>
  tags: string[]
  models: PricingModel[]
  hasActiveFilters: boolean
  onClearFilters: () => void
  className?: string
}

function countBy(
  models: PricingModel[],
  predicate: (model: PricingModel) => boolean
): number {
  return models.reduce((count, model) => count + (predicate(model) ? 1 : 0), 0)
}

function FilterChip(props: {
  option: FilterOption
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      type='button'
      data-cinematic-chip=''
      data-active={props.active ? 'true' : undefined}
      onClick={props.onClick}
      className={cn(
        'group inline-flex max-w-full items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-all',
        props.active
          ? 'border-primary/40 bg-primary/10 text-foreground shadow-2xs'
          : 'border-border/70 bg-background text-muted-foreground hover:border-border hover:bg-muted/50 hover:text-foreground'
      )}
      title={props.option.label}
    >
      {props.option.icon && (
        <span className='shrink-0'>{props.option.icon}</span>
      )}
      <span className='truncate'>{props.option.label}</span>
      {(props.option.suffix || props.option.count != null) && (
        <span
          className={cn(
            'rounded px-1.5 py-px font-mono text-[11px] tabular-nums',
            props.active
              ? 'bg-current/12 text-current'
              : 'bg-muted text-muted-foreground'
          )}
        >
          {props.option.suffix ?? props.option.count}
        </span>
      )}
    </button>
  )
}

function FilterSection(props: FilterSectionProps) {
  return (
    <Collapsible
      defaultOpen={props.defaultOpen ?? true}
      className='border-border/60 border-b pb-3.5 last:border-b-0'
    >
      <CollapsibleTrigger className='group flex w-full items-center justify-between py-2.5 text-left'>
        <span className='text-foreground text-xs font-semibold tracking-wide'>
          {props.title}
        </span>
        <ChevronDown className='text-muted-foreground size-4 transition-transform group-data-[panel-open]:rotate-180' />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className='flex flex-wrap gap-1.5'>
          {props.options.map((option) => (
            <FilterChip
              key={option.value}
              option={option}
              active={props.value === option.value}
              onClick={() => props.onChange(option.value)}
            />
          ))}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

export function PricingSidebar(props: PricingSidebarProps) {
  const { t, i18n } = useTranslation()
  const quotaTypeLabels = getQuotaTypeLabels(t)
  const endpointTypeLabels = getEndpointTypeLabels(t)
  const outputModalityLabels = getOutputModalityLabels(t)

  const outputModalityOptions: FilterOption[] = [
    {
      value: OUTPUT_MODALITY_FILTERS.ALL,
      label: outputModalityLabels[OUTPUT_MODALITY_FILTERS.ALL],
      count: props.models.length,
    },
    ...Object.entries(outputModalityLabels)
      .filter(([value]) => value !== OUTPUT_MODALITY_FILTERS.ALL)
      .map(([value, label]) => ({
        value,
        label,
        count: countBy(props.models, (model) =>
          (model.output_modalities ?? []).some(
            (mod) => String(mod).trim().toLowerCase() === value
          )
        ),
      }))
      .filter(
        (item) => item.count > 0 || props.outputModalityFilter === item.value
      ),
  ]

  const groupOptions: FilterOption[] = [
    {
      value: FILTER_ALL,
      label: t('All Groups'),
    },
    ...props.groups.map((group) => {
      const ratio = props.groupRatios?.[group]
      return {
        value: group,
        label: group,
        suffix:
          ratio != null
            ? formatCompactRatioLabel(ratio, t, i18n.language)
            : undefined,
      }
    }),
  ]

  const quotaOptions: FilterOption[] = [
    {
      value: QUOTA_TYPES.ALL,
      label: quotaTypeLabels[QUOTA_TYPES.ALL],
      count: props.models.length,
    },
    {
      value: QUOTA_TYPES.TOKEN,
      label: quotaTypeLabels[QUOTA_TYPES.TOKEN],
      count: countBy(
        props.models,
        (model) =>
          model.billing_mode !== 'video_seconds' && model.quota_type === 0
      ),
    },
    {
      value: QUOTA_TYPES.REQUEST,
      label: quotaTypeLabels[QUOTA_TYPES.REQUEST],
      count: countBy(
        props.models,
        (model) =>
          model.billing_mode !== 'video_seconds' && model.quota_type === 1
      ),
    },
    {
      value: QUOTA_TYPES.VIDEO,
      label: quotaTypeLabels[QUOTA_TYPES.VIDEO],
      count: countBy(
        props.models,
        (model) => model.billing_mode === 'video_seconds'
      ),
    },
  ].filter(
    (item) =>
      item.value === QUOTA_TYPES.ALL ||
      (item.count ?? 0) > 0 ||
      props.quotaTypeFilter === item.value
  )

  const tagOptions: FilterOption[] = [
    {
      value: FILTER_ALL,
      label: t('All Tags'),
      count: props.models.length,
    },
    ...props.tags.map((tag) => ({
      value: tag,
      label: tag,
      count: countBy(props.models, (model) =>
        parseTags(model.tags)
          .map((item) => item.toLowerCase())
          .includes(tag.toLowerCase())
      ),
    })),
  ]

  const endpointOptions: FilterOption[] = [
    {
      value: ENDPOINT_TYPES.ALL,
      label: endpointTypeLabels[ENDPOINT_TYPES.ALL],
      count: props.models.length,
    },
    ...Object.entries(endpointTypeLabels)
      .filter(([value]) => value !== ENDPOINT_TYPES.ALL)
      .map(([value, label]) => ({
        value,
        label,
        count: countBy(
          props.models,
          (model) =>
            model.supported_endpoint_types?.includes(value) ||
            (value === ENDPOINT_TYPES.OPENAI_VIDEO &&
              model.billing_mode === 'video_seconds')
        ),
      }))
      .filter(
        (item) => item.count > 0 || props.endpointTypeFilter === item.value
      ),
  ]

  return (
    <div className={cn('space-y-4', props.className)}>
      {/* Price currency setting (USD / CNY) */}
      <div className='bg-muted/35 border-border/70 rounded-xl border p-3.5'>
        <div className='flex items-center justify-between gap-2'>
          <span className='text-foreground text-xs font-semibold'>
            {t('Display currency')}
          </span>
          <div className='bg-background inline-flex rounded-lg border p-0.5'>
            {(
              [
                { value: 'USD', label: t('US Dollar') },
                { value: 'CNY', label: t('Chinese Yuan') },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type='button'
                onClick={() => props.onPriceCurrencyChange(opt.value)}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                  props.priceCurrency === opt.value
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Structured filters */}
      <div className='space-y-1'>
        {groupOptions.length > 1 && (
          <FilterSection
            title={t('Groups')}
            value={props.groupFilter}
            options={groupOptions}
            onChange={props.onGroupChange}
          />
        )}
        {outputModalityOptions.length > 1 && (
          <FilterSection
            title={t('Supported Outputs')}
            value={props.outputModalityFilter}
            options={outputModalityOptions}
            onChange={props.onOutputModalityChange}
          />
        )}
        {quotaOptions.length > 1 && (
          <FilterSection
            title={t('Pricing Type')}
            value={props.quotaTypeFilter}
            options={quotaOptions}
            onChange={props.onQuotaTypeChange}
          />
        )}
        {endpointOptions.length > 1 && (
          <FilterSection
            title={t('Endpoint Type')}
            value={props.endpointTypeFilter}
            options={endpointOptions}
            onChange={props.onEndpointTypeChange}
            defaultOpen={props.endpointTypeFilter !== ENDPOINT_TYPES.ALL}
          />
        )}
        {tagOptions.length > 1 && (
          <FilterSection
            title={t('Model Tags')}
            value={props.tagFilter}
            options={tagOptions}
            onChange={props.onTagChange}
            defaultOpen={props.tagFilter !== FILTER_ALL}
          />
        )}
      </div>

      {props.hasActiveFilters && (
        <Button
          type='button'
          variant='outline'
          size='sm'
          onClick={props.onClearFilters}
          className='w-full gap-1.5'
        >
          <RotateCcw className='size-3.5' />
          {t('Reset')}
        </Button>
      )}
    </div>
  )
}
