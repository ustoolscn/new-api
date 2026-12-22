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
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import {
  ArrowLeft,
  AudioLines,
  Brain,
  Clock,
  Code2,
  Eye,
  FileText,
  Film,
  FlaskConical,
  Image as ImageIcon,
  Layers,
  Maximize2,
  Percent,
  Sparkles,
  Tag,
  Wrench,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import {
  sideDrawerContentClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
} from '@/components/drawer-layout'
import { GroupBadge } from '@/components/group-badge'
import { PublicLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { FieldHelpTooltip } from '@/components/ui/field-help-tooltip'
import { IconBadge } from '@/components/ui/icon-badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { getLobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'

import { DEFAULT_TOKEN_UNIT, FILTER_ALL, QUOTA_TYPE_VALUES } from '../constants'
import { usePricingData } from '../hooks/use-pricing-data'
import {
  splitBillingExprAndRequestRules,
  tryParseRequestRuleExpr,
  type ParsedTier,
  type RequestRuleGroup,
} from '../lib/billing-expr'
import {
  extractCapabilityBadges,
  formatContextLength,
  resolveModelCategory,
  type CapabilityBadgeIcon,
} from '../lib/capabilities'
import {
  formatDynamicUnitPrice,
  formatUnifiedFormulaUnitAmount,
  getDynamicPriceEntries,
  getDynamicPricingTiers,
  isDynamicPricingModel,
  parseUnifiedFormulaUnitPricing,
  type UnifiedFormulaUnitPricing,
} from '../lib/dynamic-price'
import { isTokenBasedModel } from '../lib/model-helpers'
import {
  formatFixedPrice,
  formatGroupPrice,
  getVideoPriceEntries,
} from '../lib/price'
import {
  buildComparisonGroups,
  describeRequestRuleGroup,
  formatCompactRatioLabel,
  formatTierConditionsSummary,
  formatVsOfficialLabel,
  getGroupDiscountMeta,
  isConditionRedundantWithLabel,
  type ComparisonGroupItem,
  type GroupDiscountMeta,
} from '../lib/pricing-comparison'
import type {
  PriceCurrency,
  PriceType,
  PricingModel,
  PricingUsableGroupMap,
} from '../types'
import { ModelCategoryBadge } from './model-category-badge'

// ----------------------------------------------------------------------------
// Internal normalized pricing model for unified Official vs Group comparison
// ----------------------------------------------------------------------------

interface ComparisonColumn {
  id: string
  label: string
  isPrimary?: boolean
}

interface ComparisonTierOption {
  id: string
  label: string
  conditionHint: string | null
  officialPreview: string
  columns: ComparisonColumn[]
  formatOfficial: (columnId: string) => string
  formatForGroup: (group: string, ratio: number, columnId: string) => string
}

interface ExtraPriceNote {
  id: string
  label: string
  officialValue: string
  bestValue: string | null
  unitSuffix?: string
}

interface NormalizedPricingView {
  kind: 'token' | 'request' | 'unit' | 'video' | 'special'
  unitLabel: string
  unitShort: string
  tiers: ComparisonTierOption[]
  requestRuleGroups: RequestRuleGroup[]
  extraNotes: ExtraPriceNote[]
  heroRange?: {
    official: string
    forRatio: (group: string, ratio: number) => string
  }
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
      return <Sparkles className='text-warning size-3 shrink-0' aria-hidden />
    default:
      return null
  }
}

// ----------------------------------------------------------------------------
// Discount advantage pill ("官方 2 折" / "免费" / "官方同价" / "官方 1.2 倍")
// ----------------------------------------------------------------------------

function GroupDiscountPill(props: {
  discount: GroupDiscountMeta
  size?: 'sm' | 'md'
  compact?: boolean
}) {
  const { t, i18n } = useTranslation()
  const { discount, size = 'sm', compact = false } = props

  const label = compact
    ? formatCompactRatioLabel(discount.ratio, t, i18n.language)
    : formatVsOfficialLabel(discount, t, i18n.language)

  const pillSizeClass =
    size === 'md'
      ? 'px-2.5 py-0.5 text-xs font-semibold'
      : 'px-2 py-0.5 text-[11px] font-semibold'

  if (discount.kind === 'free' || discount.kind === 'discount') {
    return (
      <span
        className={cn(
          'inline-flex items-center rounded-full bg-emerald-600/12 text-emerald-800 ring-1 ring-emerald-600/25 ring-inset dark:bg-emerald-400/15 dark:text-emerald-300 dark:ring-emerald-400/30',
          pillSizeClass
        )}
      >
        {label}
      </span>
    )
  }

  if (discount.kind === 'official') {
    return (
      <span
        className={cn(
          'bg-muted text-muted-foreground inline-flex items-center rounded-full font-medium',
          size === 'md' ? 'px-2.5 py-0.5 text-xs' : 'px-2 py-0.5 text-[11px]'
        )}
      >
        {label}
      </span>
    )
  }

  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full bg-amber-600/12 font-semibold text-amber-800 ring-1 ring-amber-600/25 ring-inset dark:bg-amber-400/15 dark:text-amber-300 dark:ring-amber-400/30',
        size === 'md' ? 'px-2.5 py-0.5 text-xs' : 'px-2 py-0.5 text-[11px]'
      )}
    >
      {label}
    </span>
  )
}

// ----------------------------------------------------------------------------
// Build unified pricing view across all 5 billing modes (always per 1M tokens)
// ----------------------------------------------------------------------------

function buildNormalizedPricingView(params: {
  model: PricingModel
  groupRatio: Record<string, number>
  bestGroup: ComparisonGroupItem | null
  priceRate: number
  usdExchangeRate: number
  showInCNY: boolean
  t: (key: string, options?: Record<string, unknown>) => string
}): NormalizedPricingView {
  const {
    model,
    groupRatio,
    bestGroup,
    priceRate,
    usdExchangeRate,
    showInCNY,
    t,
  } = params

  const tokenUnit = DEFAULT_TOKEN_UNIT
  const tokenUnitLabel = '1M'
  const category = resolveModelCategory(model)
  const baseGroupKey = '_official'
  const baseGroupRatioMap = { [baseGroupKey]: 1 }

  const { requestRuleExpr } = splitBillingExprAndRequestRules(
    model.billing_expr || ''
  )
  const requestRuleGroups = tryParseRequestRuleExpr(requestRuleExpr || '') || []

  // 1. Dynamic / unified formula pricing
  if (isDynamicPricingModel(model)) {
    const unitFormula: UnifiedFormulaUnitPricing | null =
      parseUnifiedFormulaUnitPricing(model.billing_expr)

    if (unitFormula) {
      const isPerSecond = unitFormula.unit === 'sec'
      const unitShort = isPerSecond ? t('second') : t('request')
      const unitLabel = isPerSecond
        ? t('Prices shown per second')
        : t('Prices shown per request')

      const formatAmount = (usd: number, ratio: number) =>
        formatUnifiedFormulaUnitAmount(usd, {
          showRechargePrice: showInCNY,
          priceRate,
          groupRatioMultiplier: ratio,
        })

      const itemMap = new Map(
        unitFormula.items.map((item) => [item.label, item.usd])
      )
      const isSingleDefault =
        unitFormula.items.length === 1 &&
        unitFormula.items[0].label === 'default'

      const columns: ComparisonColumn[] = isSingleDefault
        ? [
            {
              id: 'default',
              label: isPerSecond ? t('Per second') : t('Per request'),
              isPrimary: true,
            },
          ]
        : unitFormula.items.map((item, idx) => ({
            id: item.label,
            label: item.label === 'default' ? t('Default') : item.label,
            isPrimary: idx < 2,
          }))

      const formatRange = (ratio: number) => {
        const minStr = formatAmount(unitFormula.minUsd, ratio)
        const maxStr = formatAmount(unitFormula.maxUsd, ratio)
        return minStr === maxStr ? minStr : `${minStr} – ${maxStr}`
      }

      return {
        kind: 'unit',
        unitLabel,
        unitShort,
        requestRuleGroups,
        extraNotes: [],
        heroRange: {
          official: formatRange(1),
          forRatio: (_group, ratio) => formatRange(ratio),
        },
        tiers: [
          {
            id: 'unit-default',
            label: t('Default'),
            conditionHint: null,
            officialPreview: formatRange(1),
            columns,
            formatOfficial: (colId) => formatAmount(itemMap.get(colId) ?? 0, 1),
            formatForGroup: (_group, ratio, colId) =>
              formatAmount(itemMap.get(colId) ?? 0, ratio),
          },
        ],
      }
    }

    const dynamicTiers: ParsedTier[] = getDynamicPricingTiers(model)
    if (dynamicTiers.length === 0) {
      return {
        kind: 'special',
        unitLabel: t('Special billing expression'),
        unitShort: '',
        tiers: [],
        requestRuleGroups,
        extraNotes: [],
      }
    }

    const tierOptions: ComparisonTierOption[] = dynamicTiers.map(
      (tier, index) => {
        const officialEntries = getDynamicPriceEntries(tier, {
          tokenUnit,
          showRechargePrice: showInCNY,
          priceRate,
          usdExchangeRate,
          groupRatioMultiplier: 1,
        })
        const officialMap = new Map(
          officialEntries.map((entry) => [entry.field, entry.formatted])
        )
        const rawValuesByField = new Map(
          officialEntries.map((entry) => [entry.field, entry.value])
        )
        const columns: ComparisonColumn[] = officialEntries.map((entry) => ({
          id: entry.field,
          label: t(entry.shortLabel),
          isPrimary:
            entry.field === 'inputPrice' || entry.field === 'outputPrice',
        }))

        const condText = formatTierConditionsSummary(tier.conditions, t)
        const rawLabel = (tier.label || '').trim()
        const label =
          rawLabel ||
          condText ||
          (dynamicTiers.length > 1
            ? t('Tier {{index}}', { index: index + 1 })
            : t('Default'))
        const conditionHint =
          condText &&
          condText !== label &&
          !isConditionRedundantWithLabel(label, tier.conditions)
            ? condText
            : null

        const primaryOfficialValues = columns
          .filter((col) => col.isPrimary)
          .slice(0, 2)
          .map((col) => officialMap.get(col.id))
          .filter(Boolean)
        const officialPreview =
          primaryOfficialValues.length > 0
            ? primaryOfficialValues.join(' / ')
            : (officialEntries[0]?.formatted ?? '-')

        return {
          id: `tier-${index}-${rawLabel}`,
          label,
          conditionHint,
          officialPreview,
          columns,
          formatOfficial: (colId) => officialMap.get(colId) ?? '-',
          formatForGroup: (_group, ratio, colId) => {
            const rawVal = rawValuesByField.get(colId)
            if (rawVal == null || !Number.isFinite(rawVal)) return '-'
            return formatDynamicUnitPrice(rawVal, {
              tokenUnit,
              showRechargePrice: showInCNY,
              priceRate,
              usdExchangeRate,
              groupRatioMultiplier: ratio,
            })
          },
        }
      }
    )

    return {
      kind: 'token',
      unitLabel: `${t('Prices shown per')} ${tokenUnitLabel} tokens`,
      unitShort: tokenUnitLabel,
      tiers: tierOptions,
      requestRuleGroups,
      extraNotes: [],
    }
  }

  // 2. Video per-second pricing
  if (model.billing_mode === 'video_seconds') {
    const entries = getVideoPriceEntries(model)
    const priceByRes = new Map(
      entries.map((entry) => [entry.resolution, entry.price])
    )
    const formatVideoAmount = (usd: number, ratio: number) =>
      formatUnifiedFormulaUnitAmount(usd, {
        showRechargePrice: showInCNY,
        priceRate,
        groupRatioMultiplier: ratio,
      })

    const formatRange = (ratio: number) => {
      if (entries.length === 0) return '-'
      const first = formatVideoAmount(entries[0].price, ratio)
      const lastEntry = entries.at(-1)
      if (entries.length === 1 || !lastEntry) return first
      const last = formatVideoAmount(lastEntry.price, ratio)
      return first === last ? first : `${first} – ${last}`
    }

    const extraNotes: ExtraPriceNote[] = []
    const inputContentUsd = Number(model.video_price?.input_content_price)
    if (Number.isFinite(inputContentUsd) && inputContentUsd > 0) {
      extraNotes.push({
        id: 'video-input-content',
        label: t('Input content price'),
        officialValue: formatVideoAmount(inputContentUsd, 1),
        bestValue: bestGroup
          ? formatVideoAmount(inputContentUsd, bestGroup.ratio)
          : null,
      })
    }

    const inputVideoUsd = Number(
      model.video_price?.input_video_price_per_second
    )
    if (Number.isFinite(inputVideoUsd) && inputVideoUsd > 0) {
      extraNotes.push({
        id: 'video-input-video',
        label: t('Input video price'),
        officialValue: formatVideoAmount(inputVideoUsd, 1),
        bestValue: bestGroup
          ? formatVideoAmount(inputVideoUsd, bestGroup.ratio)
          : null,
        unitSuffix: `/ ${t('second')}`,
      })
    }

    const columns: ComparisonColumn[] = entries.map((entry, idx) => ({
      id: entry.resolution,
      label:
        entry.resolution.toLowerCase() === 'default'
          ? t('Default')
          : entry.resolution,
      isPrimary: idx < 2,
    }))

    return {
      kind: 'video',
      unitLabel: t('Prices shown per second'),
      unitShort: t('second'),
      requestRuleGroups,
      extraNotes,
      heroRange: {
        official: formatRange(1),
        forRatio: (_group, ratio) => formatRange(ratio),
      },
      tiers: [
        {
          id: 'video-default',
          label: t('Default'),
          conditionHint: null,
          officialPreview: formatRange(1),
          columns,
          formatOfficial: (res) => {
            const usd = priceByRes.get(res)
            return usd == null ? '-' : formatVideoAmount(usd, 1)
          },
          formatForGroup: (_group, ratio, res) => {
            const usd = priceByRes.get(res)
            return usd == null ? '-' : formatVideoAmount(usd, ratio)
          },
        },
      ],
    }
  }

  // 3. Fixed per-request pricing
  if (!isTokenBasedModel(model)) {
    const formatReq = (group: string | null) =>
      formatFixedPrice(
        model,
        group ?? baseGroupKey,
        showInCNY,
        priceRate,
        usdExchangeRate,
        group ? groupRatio : baseGroupRatioMap
      )

    return {
      kind: 'request',
      unitLabel: t('Prices shown per request'),
      unitShort: t('request'),
      requestRuleGroups,
      extraNotes: [],
      heroRange: {
        official: formatReq(null),
        forRatio: (group) => formatReq(group),
      },
      tiers: [
        {
          id: 'request-default',
          label: t('Default'),
          conditionHint: null,
          officialPreview: formatReq(null),
          columns: [
            { id: 'request', label: t('Per request'), isPrimary: true },
          ],
          formatOfficial: () => formatReq(null),
          formatForGroup: (group) => formatReq(group),
        },
      ],
    }
  }

  // 4. Standard token-based pricing (always per 1M tokens)
  const showOutput = category !== 'embedding' && category !== 'rerank'
  const columns: ComparisonColumn[] = [
    { id: 'input', label: t('Input'), isPrimary: true },
  ]
  if (showOutput) {
    columns.push({ id: 'output', label: t('Output'), isPrimary: true })
  }
  if (model.cache_ratio != null) {
    columns.push({ id: 'cache', label: t('Cached input') })
  }
  if (model.create_cache_ratio != null) {
    columns.push({ id: 'create_cache', label: t('Cache write') })
  }
  if (model.image_ratio != null) {
    columns.push({ id: 'image', label: t('Image input') })
  }
  if (model.audio_ratio != null) {
    columns.push({ id: 'audio_input', label: t('Audio input') })
  }
  if (model.audio_ratio != null && model.audio_completion_ratio != null) {
    columns.push({ id: 'audio_output', label: t('Audio output') })
  }

  const formatToken = (group: string | null, colId: string) =>
    formatGroupPrice(
      model,
      group ?? baseGroupKey,
      colId as PriceType,
      tokenUnit,
      showInCNY,
      priceRate,
      usdExchangeRate,
      group ? groupRatio : baseGroupRatioMap
    )

  return {
    kind: 'token',
    unitLabel: `${t('Prices shown per')} ${tokenUnitLabel} tokens`,
    unitShort: tokenUnitLabel,
    requestRuleGroups,
    extraNotes: [],
    tiers: [
      {
        id: 'token-default',
        label: t('Default'),
        conditionHint: null,
        officialPreview: showOutput
          ? `${formatToken(null, 'input')} / ${formatToken(null, 'output')}`
          : formatToken(null, 'input'),
        columns,
        formatOfficial: (colId) => formatToken(null, colId),
        formatForGroup: (group, _ratio, colId) => formatToken(group, colId),
      },
    ],
  }
}

// ----------------------------------------------------------------------------
// Compact Model Header
// ----------------------------------------------------------------------------

function ModelHeader(props: { model: PricingModel; inDrawer?: boolean }) {
  const { t } = useTranslation()
  const model = props.model
  const category = resolveModelCategory(model)
  const modelIconKey = model.icon || model.vendor_icon
  const modelIcon = modelIconKey ? getLobeIcon(modelIconKey, 22) : null
  const initial = model.model_name?.charAt(0).toUpperCase() || '?'
  const capabilityBadges = extractCapabilityBadges(model, t, { maxItems: 6 })
  const maxOutLabel = formatContextLength(model.max_output_tokens)

  const billingTypeLabel = useMemo(() => {
    if (model.billing_mode === 'video_seconds') return t('Per Second')
    if (isDynamicPricingModel(model)) {
      const unitFormula = parseUnifiedFormulaUnitPricing(model.billing_expr)
      if (unitFormula?.unit === 'sec') return t('Per Second')
      if (unitFormula?.unit === 'call') return t('Per Request')
      return t('Token-based')
    }
    return model.quota_type === QUOTA_TYPE_VALUES.TOKEN
      ? t('Token-based')
      : t('Per Request')
  }, [model, t])

  return (
    <header
      data-cinematic-page-head={props.inDrawer ? undefined : ''}
      className={cn('space-y-3', props.inDrawer && 'pe-8')}
    >
      <div className='flex flex-wrap items-start justify-between gap-3'>
        <div className='flex min-w-0 flex-1 items-start gap-3'>
          <div className='bg-muted/60 border-border/70 flex size-10 shrink-0 items-center justify-center rounded-xl border'>
            {modelIcon || (
              <span className='text-muted-foreground text-sm font-bold'>
                {initial}
              </span>
            )}
          </div>
          <div className='min-w-0 flex-1'>
            <div className='flex flex-wrap items-center gap-1.5'>
              <h1
                data-cinematic-page-title={props.inDrawer ? undefined : ''}
                className='text-foreground font-mono text-lg leading-snug font-bold tracking-tight [overflow-wrap:anywhere] sm:text-xl'
              >
                {model.model_name}
              </h1>
              <CopyButton
                value={model.model_name || ''}
                className='size-6 shrink-0'
                iconClassName='size-3'
                tooltip={t('Copy model name')}
                successTooltip={t('Copied!')}
                aria-label={t('Copy model name')}
              />
              <ModelCategoryBadge category={category} />
            </div>
            <div className='text-muted-foreground mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs'>
              {model.vendor_name && (
                <span className='font-medium'>{model.vendor_name}</span>
              )}
              {model.vendor_name && <span aria-hidden>·</span>}
              <span>{billingTypeLabel}</span>
            </div>
          </div>
        </div>

        {category !== 'embedding' && category !== 'rerank' && (
          <Button
            size='sm'
            title={t('Try in Playground')}
            className='shrink-0 gap-1.5 max-sm:px-2'
            render={
              <Link
                to='/playground'
                search={{ model: model.model_name || undefined }}
              />
            }
          >
            <FlaskConical className='size-3.5' />
            <span className='max-sm:sr-only'>{t('Try in Playground')}</span>
          </Button>
        )}
      </div>

      {(capabilityBadges.length > 0 || maxOutLabel) && (
        <div className='flex flex-wrap items-center gap-1.5'>
          {capabilityBadges.map((item) => (
            <span
              key={item.key}
              title={item.title}
              data-hairline-surface=''
              className='border-border/70 bg-muted/40 text-foreground inline-flex max-w-full items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] leading-tight font-medium'
            >
              <CapabilityIcon type={item.icon} />
              <span className='truncate'>{item.label}</span>
            </span>
          ))}
          {maxOutLabel && (
            <span
              data-hairline-surface=''
              className='border-border/70 bg-muted/40 text-foreground inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] leading-tight font-medium'
            >
              <Maximize2 className='text-muted-foreground size-3 shrink-0' />
              <span>
                {t('Max output')} {maxOutLabel}
              </span>
            </span>
          )}
        </div>
      )}
    </header>
  )
}

// ----------------------------------------------------------------------------
// Hero Comparison Strip: Official Price vs Best Group Price at a glance
// ----------------------------------------------------------------------------

function PricingHeroStrip(props: {
  view: NormalizedPricingView
  activeTier: ComparisonTierOption
  hasMultipleTiers: boolean
  groups: ComparisonGroupItem[]
}) {
  const { t } = useTranslation()
  const { view, activeTier, hasMultipleTiers, groups } = props
  const bestGroup = groups[0] ?? null
  const primaryCols = activeTier.columns.filter((c) => c.isPrimary)
  const displayCols =
    primaryCols.length > 0 ? primaryCols : activeTier.columns.slice(0, 2)
  const hasDiscountAdvantage = Boolean(
    bestGroup &&
    (bestGroup.discount.kind === 'discount' ||
      bestGroup.discount.kind === 'free')
  )

  const renderMetricValues = (mode: 'official' | 'best') => {
    if (view.heroRange) {
      let value = '-'
      if (mode === 'official') {
        value = view.heroRange.official
      } else if (bestGroup) {
        value = view.heroRange.forRatio(bestGroup.group, bestGroup.ratio)
      }

      return (
        <div className='mt-2.5 flex flex-wrap items-baseline gap-1.5'>
          <span
            className={cn(
              'font-mono text-xl font-bold tracking-tight tabular-nums sm:text-2xl',
              mode === 'best' && hasDiscountAdvantage
                ? 'text-emerald-700 dark:text-emerald-300'
                : 'text-foreground'
            )}
          >
            {value}
          </span>
          {view.unitShort && (
            <span className='text-muted-foreground text-xs'>
              / {view.unitShort}
            </span>
          )}
        </div>
      )
    }

    return (
      <div className='mt-3 flex flex-wrap items-baseline gap-x-5 gap-y-2'>
        {displayCols.map((col) => {
          let val = '-'
          if (mode === 'official') {
            val = activeTier.formatOfficial(col.id)
          } else if (bestGroup) {
            val = activeTier.formatForGroup(
              bestGroup.group,
              bestGroup.ratio,
              col.id
            )
          }
          return (
            <div key={col.id} className='min-w-0'>
              <div className='text-muted-foreground text-[11px]'>
                {col.label}
              </div>
              <div className='mt-0.5 flex items-baseline gap-1'>
                <span
                  className={cn(
                    'font-mono text-lg font-bold tracking-tight tabular-nums sm:text-xl',
                    mode === 'best' && hasDiscountAdvantage
                      ? 'text-emerald-700 dark:text-emerald-300'
                      : 'text-foreground'
                  )}
                >
                  {val}
                </span>
                {view.unitShort && (
                  <span className='text-muted-foreground text-[11px]'>
                    /{view.unitShort}
                  </span>
                )}
              </div>
            </div>
          )
        })}
      </div>
    )
  }

  let bestGroupFooterNote = ''
  if (bestGroup) {
    if (bestGroup.discount.kind === 'free') {
      bestGroupFooterNote = t('Available free of charge in this group')
    } else if (bestGroup.discount.kind === 'discount') {
      bestGroupFooterNote = t('Save {{percent}}% vs official price', {
        percent: bestGroup.discount.offPercentLabel ?? '',
      })
    } else {
      bestGroupFooterNote = bestGroup.description || t('Available group rate')
    }
  }

  return (
    <div
      className={cn(
        'grid gap-3',
        bestGroup ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'
      )}
    >
      {/* Official Price card */}
      <div
        data-cinematic-card='panel'
        className='bg-card border-border/80 flex flex-col justify-between overflow-hidden rounded-xl border p-4'
      >
        <div>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <span className='text-foreground inline-flex items-center gap-1.5 text-xs font-semibold'>
              {t('Official Price')}
              <FieldHelpTooltip>
                {t('Official standard benchmark rate')}
              </FieldHelpTooltip>
            </span>
            <div className='flex items-center gap-1.5'>
              {hasMultipleTiers && (
                <span className='bg-muted text-foreground rounded-full px-2 py-0.5 text-[11px] font-medium'>
                  {activeTier.label}
                </span>
              )}
              <span className='bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-[11px] font-medium'>
                {t('Benchmark')}
              </span>
            </div>
          </div>
          {renderMetricValues('official')}
        </div>
      </div>

      {/* Best Group Price card */}
      {bestGroup && (
        <div
          data-cinematic-hero={hasDiscountAdvantage ? '' : undefined}
          data-cinematic-card={hasDiscountAdvantage ? undefined : 'panel'}
          className={cn(
            'flex flex-col justify-between overflow-hidden rounded-xl border p-4',
            hasDiscountAdvantage
              ? 'border-emerald-600/30 bg-emerald-600/[0.05] dark:border-emerald-400/25 dark:bg-emerald-400/[0.07]'
              : 'bg-card border-border/80'
          )}
        >
          <div>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <div className='flex min-w-0 items-center gap-1.5'>
                <span className='text-foreground text-xs font-semibold'>
                  {groups.length > 1 ? t('Best Group Price') : t('Group Price')}
                </span>
                <GroupBadge group={bestGroup.group} size='sm' />
              </div>
              <GroupDiscountPill discount={bestGroup.discount} size='md' />
            </div>
            {renderMetricValues('best')}
          </div>

          <div className='text-muted-foreground mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px]'>
            <span>{bestGroupFooterNote}</span>
            {groups.length > 1 && (
              <span className='text-muted-foreground font-medium tabular-nums'>
                {t('{{count}} groups available', { count: groups.length })}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

// ----------------------------------------------------------------------------
// Auto Group Chain (compact footnote)
// ----------------------------------------------------------------------------

function AutoGroupChainNote(props: {
  model: PricingModel
  autoGroups: string[]
}) {
  const { t } = useTranslation()
  const modelEnableGroups = Array.isArray(props.model.enable_groups)
    ? props.model.enable_groups
    : []
  const autoChain = props.autoGroups.filter((g) =>
    modelEnableGroups.includes(g)
  )

  if (autoChain.length === 0) return null

  return (
    <div className='text-muted-foreground flex flex-wrap items-center gap-1.5 text-xs'>
      <span className='font-medium'>{t('Auto Group Chain')}:</span>
      {autoChain.map((g, idx) => (
        <span key={g} className='inline-flex items-center gap-1'>
          <GroupBadge group={g} size='sm' />
          {idx < autoChain.length - 1 && (
            <span className='text-muted-foreground'>→</span>
          )}
        </span>
      ))}
    </div>
  )
}

// ----------------------------------------------------------------------------
// Tier Switcher (shown above Hero & Comparison Table only when tiers > 1)
// ----------------------------------------------------------------------------

function PricingTierSwitcher(props: {
  tiers: ComparisonTierOption[]
  activeTierIndex: number
  onSelectTier: (index: number) => void
}) {
  const { t } = useTranslation()
  if (props.tiers.length <= 1) return null

  return (
    <div
      data-hairline-surface=''
      className='border-border/80 bg-muted/30 flex flex-wrap items-center gap-2 rounded-xl border px-3.5 py-2.5'
    >
      <span className='text-muted-foreground inline-flex shrink-0 items-center gap-1.5 text-xs font-medium'>
        <Tag className='size-3.5 shrink-0' />
        <span>{t('Pricing Tiers')}</span>
      </span>
      <div
        role='tablist'
        aria-label={t('Pricing Tiers')}
        className='flex flex-wrap items-center gap-1.5'
      >
        {props.tiers.map((tier, idx) => {
          const isActive = idx === props.activeTierIndex
          return (
            <button
              key={tier.id}
              type='button'
              role='tab'
              aria-selected={isActive}
              data-cinematic-chip=''
              data-active={isActive ? 'true' : undefined}
              onClick={() => props.onSelectTier(idx)}
              className={cn(
                'inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border px-3 py-1 text-left text-xs font-medium wrap-anywhere transition-colors',
                isActive
                  ? 'border-primary/45 bg-primary/12 text-primary shadow-2xs'
                  : 'border-border/80 bg-card text-foreground hover:border-border hover:bg-muted/60'
              )}
            >
              <span className='font-medium'>{tier.label}</span>
              {tier.conditionHint && (
                <span
                  className={cn(
                    'text-[11px]',
                    isActive ? 'text-current' : 'text-muted-foreground'
                  )}
                >
                  {tier.conditionHint}
                </span>
              )}
              <span
                className={cn(
                  'rounded px-1.5 py-px font-mono text-[11px] tabular-nums',
                  isActive
                    ? 'bg-current/12 text-current'
                    : 'bg-muted text-muted-foreground'
                )}
              >
                {tier.officialPreview}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

// ----------------------------------------------------------------------------
// Main Group Pricing Comparison Table (Official row pinned on top)
// ----------------------------------------------------------------------------

function getGroupRowHighlightClass(
  isSelected: boolean,
  isLowest: boolean,
  withHover: boolean
): string {
  if (isSelected) {
    return withHover
      ? 'bg-primary/[0.07] hover:bg-primary/[0.11]'
      : 'bg-primary/[0.07]'
  }
  if (isLowest) {
    return withHover
      ? 'bg-emerald-600/[0.045] hover:bg-emerald-600/[0.08] dark:bg-emerald-400/[0.05] dark:hover:bg-emerald-400/[0.08]'
      : 'bg-emerald-600/[0.045] dark:bg-emerald-400/[0.05]'
  }
  return withHover ? 'hover:bg-muted/35' : ''
}

function getDesktopCellClass(
  isLowest: boolean,
  isDiscounted: boolean,
  isPrimary: boolean | undefined
): string {
  if (isLowest && isPrimary) {
    return 'font-bold text-emerald-700 dark:text-emerald-300'
  }
  if (isDiscounted && isPrimary) {
    return 'text-foreground font-semibold'
  }
  if (isPrimary) {
    return 'text-foreground font-medium'
  }
  return 'text-foreground'
}

function getMobileCellClass(
  isLowest: boolean,
  isPrimary: boolean | undefined
): string {
  if (isLowest && isPrimary) {
    return 'font-bold text-emerald-700 dark:text-emerald-300'
  }
  if (isPrimary) {
    return 'text-foreground font-semibold'
  }
  return 'text-foreground font-medium'
}

function GroupComparisonCard(props: {
  model: PricingModel
  view: NormalizedPricingView
  activeTier: ComparisonTierOption | null
  groups: ComparisonGroupItem[]
  autoGroups: string[]
  selectedGroup?: string
  priceCurrency: PriceCurrency
  onPriceCurrencyChange: (currency: PriceCurrency) => void
}) {
  const { t } = useTranslation()
  const {
    model,
    view,
    activeTier,
    groups,
    autoGroups,
    selectedGroup,
    priceCurrency,
    onPriceCurrencyChange,
  } = props

  const normalizedSelectedGroup =
    selectedGroup && selectedGroup !== FILTER_ALL ? selectedGroup : null

  return (
    <section
      data-cinematic-card='panel'
      className='bg-card overflow-hidden rounded-xl border shadow-xs'
    >
      {/* Card header + USD / CNY switcher */}
      <div className='border-border/80 flex flex-wrap items-center justify-between gap-2.5 border-b px-4 py-3'>
        <div className='flex min-w-0 items-center gap-2.5'>
          <IconBadge tone='success' size='sm'>
            <Percent />
          </IconBadge>
          <div className='min-w-0'>
            <h2 className='text-foreground text-sm font-semibold tracking-tight'>
              {t('Group Pricing Comparison')}
            </h2>
            {view.unitLabel && (
              <p className='text-muted-foreground mt-0.5 text-[11px]'>
                {view.unitLabel}
              </p>
            )}
          </div>
        </div>

        <div
          role='group'
          aria-label={t('Display currency')}
          data-slot='tabs-list'
          className='bg-muted/70 border-border/80 inline-flex rounded-lg border p-0.5'
        >
          {(
            [
              { value: 'USD', label: t('US Dollar') },
              { value: 'CNY', label: t('Chinese Yuan') },
            ] as const
          ).map((opt) => (
            <button
              key={opt.value}
              type='button'
              data-slot='tabs-trigger'
              onClick={() => onPriceCurrencyChange(opt.value)}
              aria-pressed={priceCurrency === opt.value}
              className={cn(
                'rounded-md px-2.5 py-0.5 text-[11px] font-medium transition-colors',
                priceCurrency === opt.value
                  ? 'bg-background text-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Special unparsed expression fallback: still show group discounts clearly */}
      {view.kind === 'special' && (
        <div className='divide-border/70 divide-y'>
          {groups.length > 0 && (
            <ScrollArea orientation='horizontal'>
              <table className='w-full text-sm'>
                <thead data-slot='table-header'>
                  <tr className='border-border/70 text-muted-foreground border-b text-[11px] font-medium'>
                    <th className='px-4 py-2.5 text-left font-medium'>
                      {t('Group')}
                    </th>
                    <th className='px-4 py-2.5 text-right font-medium'>
                      {t('vs. Official')}
                    </th>
                  </tr>
                </thead>
                <tbody className='divide-border/60 divide-y'>
                  <tr className='bg-muted/35'>
                    <td className='px-4 py-2.5'>
                      <div className='flex items-center gap-1.5'>
                        <span className='text-foreground text-xs font-semibold'>
                          {t('Official Price')}
                        </span>
                        <Badge
                          variant='secondary'
                          className='h-4.5 px-1.5 text-[10px] font-medium'
                        >
                          {t('Benchmark')}
                        </Badge>
                      </div>
                    </td>
                    <td className='text-muted-foreground px-4 py-2.5 text-right text-xs'>
                      {t('Official rate')}
                    </td>
                  </tr>
                  {groups.map((item) => (
                    <tr key={item.group} data-slot='table-row'>
                      <td className='px-4 py-2.5'>
                        <div className='flex flex-wrap items-center gap-1.5'>
                          <GroupBadge group={item.group} size='sm' />
                          {item.description && (
                            <span className='text-muted-foreground text-xs'>
                              {item.description}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className='px-4 py-2.5 text-right'>
                        <GroupDiscountPill discount={item.discount} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollArea>
          )}

          <div className='flex items-center gap-1.5 bg-amber-500/10 p-4 text-xs font-semibold text-amber-800 dark:text-amber-300'>
            {t('Special billing expression')}
            <FieldHelpTooltip>
              {t('Unable to parse structured pricing')}
            </FieldHelpTooltip>
          </div>
        </div>
      )}

      {view.kind !== 'special' && activeTier && (
        <>
          {/* Desktop unified comparison table (Official row pinned first) */}
          <ScrollArea orientation='horizontal' className='hidden sm:block'>
            <table className='w-full text-sm'>
              <thead data-slot='table-header'>
                <tr className='border-border/80 text-muted-foreground border-b text-[11px]'>
                  <th className='px-4 py-2.5 text-left font-medium whitespace-nowrap'>
                    {t('Group')}
                  </th>
                  <th className='px-3 py-2.5 text-left font-medium whitespace-nowrap'>
                    {t('vs. Official')}
                  </th>
                  {activeTier.columns.map((col) => (
                    <th
                      key={col.id}
                      className='px-4 py-2.5 text-right font-medium whitespace-nowrap'
                    >
                      {col.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className='divide-border/60 divide-y'>
                {/* Pinned Official Price benchmark row */}
                <tr className='bg-muted/35 border-border/80 border-b'>
                  <td className='px-4 py-3 align-middle'>
                    <div className='flex items-center gap-1.5'>
                      <span className='text-foreground text-[13px] font-semibold'>
                        {t('Official Price')}
                      </span>
                      <Badge
                        variant='secondary'
                        className='h-4.5 px-1.5 text-[10px] font-medium'
                      >
                        {t('Benchmark')}
                      </Badge>
                    </div>
                  </td>
                  <td className='px-3 py-3 align-middle'>
                    <span className='text-muted-foreground text-xs font-medium'>
                      {t('Benchmark')}
                    </span>
                  </td>
                  {activeTier.columns.map((col) => (
                    <td
                      key={col.id}
                      className='text-muted-foreground px-4 py-3 text-right align-middle font-mono text-[13px] font-medium whitespace-nowrap tabular-nums'
                    >
                      {activeTier.formatOfficial(col.id)}
                    </td>
                  ))}
                </tr>

                {/* Group rows sorted by best price first */}
                {groups.length > 0 ? (
                  groups.map((item) => {
                    const isSelected = normalizedSelectedGroup === item.group
                    const isDiscounted =
                      item.discount.kind === 'discount' ||
                      item.discount.kind === 'free'
                    return (
                      <tr
                        key={item.group}
                        data-slot='table-row'
                        className={cn(
                          'transition-colors',
                          getGroupRowHighlightClass(
                            isSelected,
                            item.isLowest,
                            true
                          )
                        )}
                      >
                        <td className='px-4 py-3 align-middle'>
                          <div className='flex flex-col gap-0.5'>
                            <div className='flex flex-wrap items-center gap-1.5'>
                              <GroupBadge group={item.group} size='sm' />
                              {item.isLowest && groups.length > 1 && (
                                <span className='rounded-full bg-emerald-600/15 px-1.5 py-px text-[10px] font-semibold text-emerald-800 dark:bg-emerald-400/18 dark:text-emerald-300'>
                                  {t('Lowest')}
                                </span>
                              )}
                              {isSelected && (
                                <span className='bg-primary/15 text-primary rounded-full px-1.5 py-px text-[10px] font-semibold'>
                                  {t('Selected')}
                                </span>
                              )}
                            </div>
                            {item.description && (
                              <span className='text-muted-foreground text-[11px] leading-snug'>
                                {item.description}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className='px-3 py-3 align-middle whitespace-nowrap'>
                          <GroupDiscountPill discount={item.discount} />
                        </td>
                        {activeTier.columns.map((col) => (
                          <td
                            key={col.id}
                            className={cn(
                              'px-4 py-3 text-right align-middle font-mono text-[13.5px] whitespace-nowrap tabular-nums',
                              getDesktopCellClass(
                                item.isLowest,
                                isDiscounted,
                                col.isPrimary
                              )
                            )}
                          >
                            {activeTier.formatForGroup(
                              item.group,
                              item.ratio,
                              col.id
                            )}
                          </td>
                        ))}
                      </tr>
                    )
                  })
                ) : (
                  <tr>
                    <td
                      colSpan={activeTier.columns.length + 2}
                      className='text-muted-foreground px-4 py-6 text-center text-xs'
                    >
                      {t(
                        'This model is not available in any group, or no group pricing information is configured.'
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </ScrollArea>

          {/* Mobile comparison list */}
          <div className='divide-border/70 divide-y sm:hidden'>
            {/* Official benchmark row */}
            <div className='bg-muted/35 px-3.5 py-3'>
              <div className='mb-2 flex items-center justify-between gap-2'>
                <div className='flex items-center gap-1.5'>
                  <span className='text-foreground text-xs font-semibold'>
                    {t('Official Price')}
                  </span>
                  <Badge
                    variant='secondary'
                    className='h-4.5 px-1.5 text-[10px] font-medium'
                  >
                    {t('Benchmark')}
                  </Badge>
                </div>
                <span className='text-muted-foreground text-[11px] font-medium'>
                  {t('Benchmark')}
                </span>
              </div>
              <div className='grid grid-cols-2 gap-x-3 gap-y-2'>
                {activeTier.columns.map((col) => (
                  <div key={col.id} className='min-w-0'>
                    <div className='text-muted-foreground truncate text-[11px]'>
                      {col.label}
                    </div>
                    <div className='text-muted-foreground font-mono text-xs font-medium tabular-nums'>
                      {activeTier.formatOfficial(col.id)}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {groups.length > 0 ? (
              groups.map((item) => {
                const isSelected = normalizedSelectedGroup === item.group
                return (
                  <div
                    key={item.group}
                    className={cn(
                      'px-3.5 py-3',
                      getGroupRowHighlightClass(
                        isSelected,
                        item.isLowest,
                        false
                      )
                    )}
                  >
                    <div className='mb-2 flex flex-wrap items-center justify-between gap-2'>
                      <div className='flex flex-wrap items-center gap-1.5'>
                        <GroupBadge group={item.group} size='sm' />
                        {item.isLowest && groups.length > 1 && (
                          <span className='rounded-full bg-emerald-600/15 px-1.5 py-px text-[10px] font-semibold text-emerald-800 dark:bg-emerald-400/18 dark:text-emerald-300'>
                            {t('Lowest')}
                          </span>
                        )}
                        {isSelected && (
                          <span className='bg-primary/15 text-primary rounded-full px-1.5 py-px text-[10px] font-semibold'>
                            {t('Selected')}
                          </span>
                        )}
                      </div>
                      <GroupDiscountPill discount={item.discount} />
                    </div>
                    {item.description && (
                      <p className='text-muted-foreground mb-2 text-[11px]'>
                        {item.description}
                      </p>
                    )}
                    <div className='grid grid-cols-2 gap-x-3 gap-y-2'>
                      {activeTier.columns.map((col) => (
                        <div key={col.id} className='min-w-0'>
                          <div className='text-muted-foreground truncate text-[11px]'>
                            {col.label}
                          </div>
                          <div
                            className={cn(
                              'font-mono text-sm tabular-nums',
                              getMobileCellClass(item.isLowest, col.isPrimary)
                            )}
                          >
                            {activeTier.formatForGroup(
                              item.group,
                              item.ratio,
                              col.id
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )
              })
            ) : (
              <p className='text-muted-foreground px-3.5 py-5 text-center text-xs'>
                {t(
                  'This model is not available in any group, or no group pricing information is configured.'
                )}
              </p>
            )}
          </div>
        </>
      )}

      {/* Compact contextual footnotes (human-readable local-time rules & notes) */}
      {(view.requestRuleGroups.length > 0 ||
        view.extraNotes.length > 0 ||
        autoGroups.some((g) => model.enable_groups?.includes(g))) && (
        <div className='border-border/70 bg-muted/20 space-y-2.5 border-t px-4 py-3'>
          {view.extraNotes.length > 0 && (
            <div className='flex flex-wrap items-center gap-x-5 gap-y-1 text-xs'>
              {view.extraNotes.map((note) => (
                <div key={note.id} className='flex items-baseline gap-1.5'>
                  <span className='text-muted-foreground'>{note.label}:</span>
                  <span className='text-foreground font-mono font-medium tabular-nums'>
                    {note.officialValue}
                    {note.unitSuffix ? ` ${note.unitSuffix}` : ''}
                  </span>
                  {note.bestValue && note.bestValue !== note.officialValue && (
                    <span className='font-mono text-[11px] font-medium text-emerald-700 tabular-nums dark:text-emerald-300'>
                      ({t('Lowest')} {note.bestValue}
                      {note.unitSuffix ? ` ${note.unitSuffix}` : ''})
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}

          {view.requestRuleGroups.length > 0 && (
            <div className='space-y-1.5'>
              <div className='text-muted-foreground inline-flex items-center gap-1.5 text-xs font-medium'>
                <Clock className='size-3.5 shrink-0' />
                <span>{t('Special Pricing Rules')}</span>
              </div>
              <div className='flex flex-wrap items-center gap-2'>
                {view.requestRuleGroups.map((group) => {
                  const desc = describeRequestRuleGroup(group, t)
                  const multVal = Number(group.multiplier)
                  const discountMeta = getGroupDiscountMeta(
                    Number.isFinite(multVal) ? multVal : 1
                  )
                  return (
                    <span
                      key={`${desc}-${group.multiplier}`}
                      data-hairline-surface=''
                      className='bg-background border-border/80 inline-flex items-center gap-2 rounded-lg border px-2.5 py-1 text-xs'
                    >
                      <span className='text-foreground font-medium'>
                        {desc}
                      </span>
                      <GroupDiscountPill discount={discountMeta} compact />
                    </span>
                  )
                })}
              </div>
            </div>
          )}

          <AutoGroupChainNote model={model} autoGroups={autoGroups} />
        </div>
      )}
    </section>
  )
}

// ----------------------------------------------------------------------------
// ModelDetailsContent — Focused strictly on Official Price & Group Comparison
// ----------------------------------------------------------------------------

export interface ModelDetailsContentProps {
  model: PricingModel
  groupRatio: Record<string, number>
  usableGroup: PricingUsableGroupMap
  autoGroups: string[]
  priceRate: number
  usdExchangeRate: number
  priceCurrency?: PriceCurrency
  selectedGroup?: string
  onPriceCurrencyChange?: (currency: PriceCurrency) => void
  /** Hide header when rendered inside a drawer that provides its own sticky header */
  hideHeader?: boolean
}

export function ModelDetailsContent(props: ModelDetailsContentProps) {
  const { t } = useTranslation()
  const [localCurrency, setLocalCurrency] = useState<PriceCurrency>(
    props.priceCurrency ?? 'USD'
  )
  const [activeTierIndex, setActiveTierIndex] = useState(0)

  useEffect(() => {
    if (props.priceCurrency) {
      setLocalCurrency(props.priceCurrency)
    }
  }, [props.priceCurrency])

  useEffect(() => {
    setActiveTierIndex(0)
  }, [props.model.model_name])

  const effectiveCurrency: PriceCurrency = props.onPriceCurrencyChange
    ? (props.priceCurrency ?? 'USD')
    : localCurrency

  const handlePriceCurrencyChange = (currency: PriceCurrency) => {
    if (props.onPriceCurrencyChange) {
      props.onPriceCurrencyChange(currency)
    } else {
      setLocalCurrency(currency)
    }
  }

  const comparisonGroups = useMemo(
    () =>
      buildComparisonGroups(props.model, props.usableGroup, props.groupRatio),
    [props.model, props.usableGroup, props.groupRatio]
  )

  const bestGroup = comparisonGroups[0] ?? null

  const pricingView = useMemo(
    () =>
      buildNormalizedPricingView({
        model: props.model,
        groupRatio: props.groupRatio,
        bestGroup,
        priceRate: props.priceRate,
        usdExchangeRate: props.usdExchangeRate,
        showInCNY: effectiveCurrency === 'CNY',
        t,
      }),
    [
      props.model,
      props.groupRatio,
      bestGroup,
      props.priceRate,
      props.usdExchangeRate,
      effectiveCurrency,
      t,
    ]
  )

  const safeTierIndex =
    activeTierIndex < pricingView.tiers.length ? activeTierIndex : 0
  const activeTier = pricingView.tiers[safeTierIndex] ?? null

  return (
    <div className='@container/details space-y-4'>
      {!props.hideHeader && <ModelHeader model={props.model} />}
      {props.model.description && (
        <p className='text-muted-foreground text-xs leading-relaxed wrap-anywhere sm:text-[13px]'>
          {props.model.description}
        </p>
      )}

      {pricingView.tiers.length > 1 && (
        <PricingTierSwitcher
          tiers={pricingView.tiers}
          activeTierIndex={safeTierIndex}
          onSelectTier={setActiveTierIndex}
        />
      )}

      {activeTier && pricingView.kind !== 'special' && (
        <PricingHeroStrip
          view={pricingView}
          activeTier={activeTier}
          hasMultipleTiers={pricingView.tiers.length > 1}
          groups={comparisonGroups}
        />
      )}

      <GroupComparisonCard
        model={props.model}
        view={pricingView}
        activeTier={activeTier}
        groups={comparisonGroups}
        autoGroups={props.autoGroups}
        selectedGroup={props.selectedGroup}
        priceCurrency={effectiveCurrency}
        onPriceCurrencyChange={handlePriceCurrencyChange}
      />
    </div>
  )
}

// ----------------------------------------------------------------------------
// Drawer & Page wrappers
// ----------------------------------------------------------------------------

export interface ModelDetailsDrawerProps extends ModelDetailsContentProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function ModelDetailsDrawer(props: ModelDetailsDrawerProps) {
  const { t } = useTranslation()
  const { open, onOpenChange, ...contentProps } = props

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side='right'
        className={sideDrawerContentClassName('sm:max-w-2xl lg:max-w-3xl')}
      >
        <SheetHeader className={sideDrawerHeaderClassName()}>
          <SheetTitle className='sr-only'>{props.model.model_name}</SheetTitle>
          <SheetDescription className='sr-only'>
            {t('Model details')}
          </SheetDescription>
          <ModelHeader model={props.model} inDrawer />
        </SheetHeader>
        <div className={sideDrawerFormClassName('gap-4')}>
          <ModelDetailsContent {...contentProps} hideHeader />
        </div>
      </SheetContent>
    </Sheet>
  )
}

export function ModelDetails() {
  const { t } = useTranslation()
  const { modelId } = useParams({ from: '/pricing/$modelId/' })
  const search = useSearch({ from: '/pricing/$modelId/' })
  const navigate = useNavigate()

  const {
    models,
    groupRatio,
    usableGroup,
    autoGroups,
    isLoading,
    cnyExchangeRate,
    usdExchangeRate,
    defaultCurrency,
  } = usePricingData()

  const priceCurrency: PriceCurrency =
    search.currency ?? (search.rechargePrice ? 'CNY' : defaultCurrency)

  const model = useMemo(() => {
    if (!models || !modelId) return null
    return models.find((m) => m.model_name === modelId) || null
  }, [models, modelId])

  const handleBack = () => {
    navigate({ to: '/pricing', search })
  }

  const handlePriceCurrencyChange = (nextCurrency: PriceCurrency) => {
    navigate({
      to: '/pricing/$modelId',
      params: { modelId },
      search: {
        ...search,
        currency: nextCurrency,
        rechargePrice: undefined,
      },
      replace: true,
    })
  }

  if (isLoading) {
    return (
      <PublicLayout>
        <div className='mx-auto max-w-4xl px-4 sm:px-6'>
          <Skeleton className='mb-4 h-5 w-16' />
          <div className='space-y-2'>
            <Skeleton className='h-7 w-64' />
            <Skeleton className='h-4 w-40' />
          </div>
          <div className='mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2'>
            <Skeleton className='h-28 w-full rounded-xl' />
            <Skeleton className='h-28 w-full rounded-xl' />
          </div>
          <Skeleton className='mt-5 h-64 w-full rounded-xl' />
        </div>
      </PublicLayout>
    )
  }

  if (!model) {
    return (
      <PublicLayout>
        <div className='mx-auto max-w-2xl px-4 text-center sm:px-6'>
          <h2 className='mb-1 text-base font-semibold'>
            {t('Model not found')}
          </h2>
          <p className='text-muted-foreground mb-4 text-sm'>
            {t("The model you're looking for doesn't exist.")}
          </p>
          <Button onClick={handleBack} variant='outline' size='sm'>
            {t('Back to Models')}
          </Button>
        </div>
      </PublicLayout>
    )
  }

  return (
    <PublicLayout>
      <div className='mx-auto max-w-4xl px-4 sm:px-6'>
        <Button
          variant='ghost'
          size='sm'
          onClick={handleBack}
          className='text-muted-foreground hover:text-foreground mb-4 h-auto gap-1 px-0 py-1 text-xs'
        >
          <ArrowLeft className='size-3.5' />
          {t('Back')}
        </Button>

        <ModelDetailsContent
          model={model}
          groupRatio={groupRatio || {}}
          usableGroup={usableGroup || {}}
          autoGroups={autoGroups || []}
          priceRate={cnyExchangeRate}
          usdExchangeRate={usdExchangeRate ?? 1}
          priceCurrency={priceCurrency}
          selectedGroup={search.group}
          onPriceCurrencyChange={handlePriceCurrencyChange}
        />
      </div>
    </PublicLayout>
  )
}
