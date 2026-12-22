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
import { Link } from '@tanstack/react-router'
import {
  AudioLines,
  Brain,
  ChevronRight,
  Code2,
  Copy,
  Eye,
  FileText,
  Film,
  FlaskConical,
  Image as ImageIcon,
  Layers,
  Sparkles,
  Wrench,
} from 'lucide-react'
import { memo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { getLobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'

import { DEFAULT_TOKEN_UNIT } from '../constants'
import {
  extractCapabilityBadges,
  resolveModelCategory,
  type CapabilityBadgeIcon,
} from '../lib/capabilities'
import {
  formatUnifiedFormulaUnitAmount,
  getDynamicDisplayGroupRatio,
  getDynamicPricingSummary,
  parseUnifiedFormulaUnitPricing,
} from '../lib/dynamic-price'
import { isTokenBasedModel } from '../lib/model-helpers'
import {
  formatPrice,
  formatRequestPrice,
  formatVideoSecondPrice,
  getVideoPriceEntries,
} from '../lib/price'
import type { PricingModel, TokenUnit } from '../types'
import { ModelCategoryBadge } from './model-category-badge'

export interface ModelCardProps {
  model: PricingModel
  onClick: () => void
  priceRate?: number
  usdExchangeRate?: number
  tokenUnit?: TokenUnit
  showRechargePrice?: boolean
  selectedGroup?: string
}

function CapabilityIcon({ type }: { type: CapabilityBadgeIcon }) {
  const cls = 'size-3 shrink-0 text-muted-foreground'
  switch (type) {
    case 'context':
      return <Layers className={cls} aria-hidden />
    case 'vision':
      return <Eye className={cls} aria-hidden />
    case 'audio':
      return <AudioLines className={cls} aria-hidden />
    case 'video':
      return <Film className={cls} aria-hidden />
    case 'file':
      return <FileText className={cls} aria-hidden />
    case 'image':
      return <ImageIcon className={cls} aria-hidden />
    case 'reasoning':
      return <Brain className={cls} aria-hidden />
    case 'tools':
      return <Wrench className={cls} aria-hidden />
    case 'code':
      return <Code2 className={cls} aria-hidden />
    case 'sparkle':
      return <Sparkles className='size-3 shrink-0 text-amber-500' aria-hidden />
    default:
      return null
  }
}

export const ModelCard = memo(function ModelCard(props: ModelCardProps) {
  const { t } = useTranslation()
  const { copyToClipboard } = useCopyToClipboard()
  const tokenUnit = props.tokenUnit ?? DEFAULT_TOKEN_UNIT
  const priceRate = props.priceRate ?? 1
  const usdExchangeRate = props.usdExchangeRate ?? 1
  const showRechargePrice = props.showRechargePrice ?? false
  const isTokenBased = isTokenBasedModel(props.model)
  const isVideoPricing = props.model.billing_mode === 'video_seconds'
  const tokenUnitLabel = tokenUnit === 'K' ? '1K' : '1M'
  const category = resolveModelCategory(props.model)
  const capabilityBadges = extractCapabilityBadges(props.model, t, {
    maxItems: 5,
  })
  const modelIconKey = props.model.icon || props.model.vendor_icon
  const modelIcon = modelIconKey ? getLobeIcon(modelIconKey, 24) : null
  const initial = props.model.model_name?.charAt(0).toUpperCase() || '?'
  const isDynamicPricing =
    props.model.billing_mode === 'tiered_expr' &&
    Boolean(props.model.billing_expr)
  const dynamicSummary = isDynamicPricing
    ? getDynamicPricingSummary(props.model, {
        tokenUnit,
        showRechargePrice,
        priceRate,
        usdExchangeRate,
        groupRatioMultiplier: getDynamicDisplayGroupRatio(props.model),
      })
    : null

  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation()
    copyToClipboard(props.model.model_name || '')
  }

  let priceSummary: ReactNode
  const unitFormulaPricing = isDynamicPricing
    ? parseUnifiedFormulaUnitPricing(props.model.billing_expr)
    : null
  if (unitFormulaPricing) {
    const unitOptions = {
      showRechargePrice,
      priceRate,
      groupRatioMultiplier: getDynamicDisplayGroupRatio(props.model),
    }
    const minStr = formatUnifiedFormulaUnitAmount(
      unitFormulaPricing.minUsd,
      unitOptions
    )
    const maxStr = formatUnifiedFormulaUnitAmount(
      unitFormulaPricing.maxUsd,
      unitOptions
    )
    const unitSuffix =
      unitFormulaPricing.unit === 'sec' ? `/${t('sec')}` : `/${t('req')}`
    priceSummary = (
      <span className='text-foreground font-mono text-xs font-semibold whitespace-nowrap tabular-nums'>
        {minStr === maxStr ? minStr : `${minStr} – ${maxStr}`}
        <span className='text-muted-foreground font-sans font-normal'>
          {unitSuffix}
        </span>
      </span>
    )
  } else if (dynamicSummary) {
    if (dynamicSummary.isSpecialExpression) {
      priceSummary = (
        <span className='text-xs font-medium text-amber-700 dark:text-amber-300'>
          {t('Dynamic Pricing')}
        </span>
      )
    } else if (dynamicSummary.primaryEntries.length > 0) {
      priceSummary = (
        <span className='flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 text-xs tabular-nums'>
          {dynamicSummary.primaryEntries.slice(0, 2).map((entry) => (
            <span
              key={entry.key}
              className='text-muted-foreground whitespace-nowrap'
            >
              {t(entry.shortLabel)}{' '}
              <span className='text-foreground font-mono font-semibold'>
                {entry.formatted}
              </span>
              <span className='text-muted-foreground'>
                /{tokenUnitLabel}
              </span>
            </span>
          ))}
        </span>
      )
    } else {
      priceSummary = (
        <span className='text-muted-foreground text-xs'>
          {t('Dynamic Pricing')}
        </span>
      )
    }
  } else if (isVideoPricing) {
    const firstResolution = getVideoPriceEntries(props.model)[0]?.resolution
    priceSummary = (
      <span className='text-muted-foreground text-xs whitespace-nowrap tabular-nums'>
        <span className='text-foreground font-mono font-semibold'>
          {formatVideoSecondPrice(
            props.model,
            showRechargePrice,
            priceRate,
            usdExchangeRate,
            props.selectedGroup
          )}
        </span>
        /{t('second')}
        {firstResolution ? ` · ${firstResolution}` : ''}
      </span>
    )
  } else if (isTokenBased) {
    const showOutputPrice = category !== 'embedding' && category !== 'rerank'
    priceSummary = (
      <span className='flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 text-xs tabular-nums'>
        <span className='text-muted-foreground whitespace-nowrap'>
          {t('Input')}{' '}
          <span className='text-foreground font-mono font-semibold'>
            {formatPrice(
              props.model,
              'input',
              tokenUnit,
              showRechargePrice,
              priceRate,
              usdExchangeRate,
              props.selectedGroup
            )}
          </span>
          <span className='text-muted-foreground'>/{tokenUnitLabel}</span>
        </span>
        {showOutputPrice && (
          <span className='text-muted-foreground whitespace-nowrap'>
            {t('Output')}{' '}
            <span className='text-foreground font-mono font-semibold'>
              {formatPrice(
                props.model,
                'output',
                tokenUnit,
                showRechargePrice,
                priceRate,
                usdExchangeRate,
                props.selectedGroup
              )}
            </span>
            <span className='text-muted-foreground'>/{tokenUnitLabel}</span>
          </span>
        )}
      </span>
    )
  } else {
    priceSummary = (
      <span className='text-muted-foreground text-xs whitespace-nowrap tabular-nums'>
        <span className='text-foreground font-mono font-semibold'>
          {formatRequestPrice(
            props.model,
            showRechargePrice,
            priceRate,
            usdExchangeRate,
            props.selectedGroup
          )}
        </span>
        /{t('request')}
      </span>
    )
  }

  return (
    <article
      data-cinematic-card='interactive'
      onClick={props.onClick}
      role='button'
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          props.onClick()
        }
      }}
      className={cn(
        'group bg-card relative flex min-w-0 cursor-pointer flex-col overflow-hidden rounded-xl border p-4 transition-all sm:p-5',
        'hover:border-primary/40 hover:bg-muted/15 hover:shadow-sm'
      )}
    >
      {/* 1. Identity + category badge */}
      <div className='flex min-w-0 items-start justify-between gap-2.5'>
        <div className='flex min-w-0 flex-1 items-start gap-3'>
          <div className='bg-muted/45 border-border/50 flex size-10 shrink-0 items-center justify-center rounded-xl border'>
            {modelIcon || (
              <span className='text-muted-foreground text-sm font-bold'>
                {initial}
              </span>
            )}
          </div>
          <div className='min-w-0 flex-1'>
            <h3 className='text-foreground group-hover:text-primary font-mono text-[14.5px] leading-snug font-bold [overflow-wrap:anywhere] whitespace-normal transition-colors sm:text-[15px]'>
              {props.model.model_name}
            </h3>
            {props.model.vendor_name && (
              <p className='text-muted-foreground mt-0.5 truncate text-xs'>
                {props.model.vendor_name}
              </p>
            )}
          </div>
        </div>

        <ModelCategoryBadge category={category} className='mt-0.5' />
      </div>

      {/* 2. Capabilities strip */}
      {capabilityBadges.length > 0 && (
        <div className='mt-3.5 flex flex-wrap items-center gap-1.5'>
          {capabilityBadges.map((item) => (
            <span
              key={item.key}
              title={item.title}
              className='border-border/60 bg-muted/35 text-foreground/85 inline-flex max-w-full items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] leading-tight font-medium'
            >
              <CapabilityIcon type={item.icon} />
              <span className='truncate'>{item.label}</span>
            </span>
          ))}
        </div>
      )}

      {/* 3. Concise description */}
      <p className='text-muted-foreground mt-3 line-clamp-2 flex-1 text-[13px] leading-relaxed'>
        {props.model.description || t('No description available.')}
      </p>

      {/* 4. Compact price + actions footer */}
      <div className='border-border/50 mt-4 flex flex-wrap items-center justify-between gap-x-2 gap-y-2 border-t pt-3'>
        <div className='min-w-0 flex-1'>{priceSummary}</div>

        <div className='ms-auto flex shrink-0 items-center gap-1'>
          {category !== 'embedding' && category !== 'rerank' && (
            <Link
              to='/playground'
              search={{ model: props.model.model_name || undefined }}
              onClick={(e) => e.stopPropagation()}
              className='text-muted-foreground hover:text-primary hover:bg-primary/10 inline-flex size-7 items-center justify-center rounded-md border transition-colors'
              title={t('Try in Playground')}
              aria-label={t('Try in Playground')}
            >
              <FlaskConical className='size-3.5' />
            </Link>
          )}
          <button
            type='button'
            onClick={handleCopy}
            className='text-muted-foreground hover:text-foreground hover:bg-muted inline-flex size-7 items-center justify-center rounded-md border transition-colors'
            title={t('Copy')}
            aria-label={t('Copy')}
          >
            <Copy className='size-3.5' />
          </button>
          <span
            className='text-muted-foreground group-hover:text-primary inline-flex items-center gap-0.5 ps-1 text-xs font-medium transition-colors'
            aria-hidden
          >
            <span>{t('Details')}</span>
            <ChevronRight className='size-3.5 transition-transform group-hover:translate-x-0.5' />
          </span>
        </div>
      </div>
    </article>
  )
})
