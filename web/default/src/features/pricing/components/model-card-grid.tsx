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
import { ChevronRight } from 'lucide-react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { IconBadge } from '@/components/ui/icon-badge'

import { DEFAULT_TOKEN_UNIT, getModelTypeLabels } from '../constants'
import { MODEL_CATEGORY_ORDER, resolveModelCategory } from '../lib/capabilities'
import { MODEL_CATEGORY_VISUALS } from '../lib/category-visuals'
import type { ModelType, PricingModel, TokenUnit } from '../types'
import { ModelCard } from './model-card'

export interface ModelCardGridProps {
  models: PricingModel[]
  onModelClick: (modelName: string) => void
  priceRate?: number
  usdExchangeRate?: number
  tokenUnit?: TokenUnit
  showRechargePrice?: boolean
  selectedGroup?: string
  groupByCategory?: boolean
  onSelectCategory?: (category: ModelType) => void
}

export function ModelCardGrid(props: ModelCardGridProps) {
  const { t } = useTranslation()
  const tokenUnit = props.tokenUnit ?? DEFAULT_TOKEN_UNIT
  const typeLabels = getModelTypeLabels(t)

  const sections = useMemo(() => {
    const buckets = new Map<ModelType, PricingModel[]>()
    for (const model of props.models) {
      const cat = resolveModelCategory(model)
      const list = buckets.get(cat)
      if (list) {
        list.push(model)
      } else {
        buckets.set(cat, [model])
      }
    }

    return MODEL_CATEGORY_ORDER.filter(
      (cat) => (buckets.get(cat)?.length ?? 0) > 0
    ).map((cat) => ({
      category: cat,
      items: buckets.get(cat) ?? [],
    }))
  }, [props.models])

  if (props.models.length === 0) {
    return null
  }

  const showGroupedSections = Boolean(
    props.groupByCategory && sections.length > 1
  )

  if (!showGroupedSections) {
    return (
      <div className='grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-3'>
        {props.models.map((model) => (
          <ModelCard
            key={model.id ?? model.model_name}
            model={model}
            tokenUnit={tokenUnit}
            priceRate={props.priceRate}
            usdExchangeRate={props.usdExchangeRate}
            showRechargePrice={props.showRechargePrice}
            selectedGroup={props.selectedGroup}
            onClick={() => props.onModelClick(model.model_name || '')}
          />
        ))}
      </div>
    )
  }

  return (
    <div className='space-y-8'>
      {sections.map(({ category, items }) => {
        const visual = MODEL_CATEGORY_VISUALS[category]
        const Icon = visual.icon
        return (
          <section key={category} className='space-y-3.5'>
            <div className='flex items-center justify-between gap-3'>
              <div className='flex min-w-0 items-center gap-2.5'>
                <IconBadge tone={visual.tone} size='sm'>
                  <Icon />
                </IconBadge>
                <h2 className='text-foreground text-base font-semibold tracking-tight'>
                  {typeLabels[category]}
                </h2>
                <span className='bg-muted text-muted-foreground rounded-full px-2 py-0.5 font-mono text-xs font-medium tabular-nums'>
                  {items.length}
                </span>
              </div>

              {props.onSelectCategory && (
                <button
                  type='button'
                  onClick={() => props.onSelectCategory?.(category)}
                  className='text-muted-foreground hover:text-foreground inline-flex shrink-0 items-center gap-0.5 text-xs font-medium transition-colors'
                >
                  <span>{typeLabels[category]}</span>
                  <ChevronRight className='size-3.5' />
                </button>
              )}
            </div>

            <div className='grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-3'>
              {items.map((model) => (
                <ModelCard
                  key={model.id ?? model.model_name}
                  model={model}
                  tokenUnit={tokenUnit}
                  priceRate={props.priceRate}
                  usdExchangeRate={props.usdExchangeRate}
                  showRechargePrice={props.showRechargePrice}
                  selectedGroup={props.selectedGroup}
                  onClick={() => props.onModelClick(model.model_name || '')}
                />
              ))}
            </div>
          </section>
        )
      })}
    </div>
  )
}
