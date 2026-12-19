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
import { getWalletCurrencyConfig } from '@/features/wallet/lib'
import { formatBillingCurrencyFromUSD } from '@/lib/currency'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { TOKEN_UNIT_DIVISORS } from '../constants'
import type { PricingModel, TokenUnit } from '../types'
import {
  BILLING_PRICING_VARS,
  parseTiersFromExpr,
  splitBillingExprAndRequestRules,
  tryParseRequestRuleExpr,
  type BillingVar,
  type ParsedTier,
} from './billing-expr'
import { getDisplayGroupRatio } from './model-helpers'

type DynamicPriceOptions = {
  tokenUnit: TokenUnit
  showRechargePrice?: boolean
  priceRate?: number
  usdExchangeRate?: number
  groupRatioMultiplier?: number
}

export type DynamicPriceEntry = {
  key: string
  field: string
  label: string
  shortLabel: string
  value: number
  formatted: string
  variable: BillingVar
}

export type DynamicPricingSummary = {
  tiers: ParsedTier[]
  tier: ParsedTier | null
  tierCount: number
  hasRequestRules: boolean
  isSpecialExpression: boolean
  rawExpression: string
  entries: DynamicPriceEntry[]
  primaryEntries: DynamicPriceEntry[]
  secondaryEntries: DynamicPriceEntry[]
}

const PRIMARY_DYNAMIC_FIELDS = new Set(['inputPrice', 'outputPrice'])

export function isDynamicPricingModel(model: PricingModel): boolean {
  return model.billing_mode === 'tiered_expr' && Boolean(model.billing_expr)
}

export function getDynamicDisplayGroupRatio(
  model: PricingModel,
  selectedGroup?: string
): number {
  return getDisplayGroupRatio(model, selectedGroup)
}

function formatDynamicPaymentCurrency(amount: number, priceRate = 1): string {
  if (Number.isNaN(amount)) return '-'

  const currency = useSystemConfigStore.getState().config.currency
  const walletCurrency = getWalletCurrencyConfig(
    currency.quotaDisplayType,
    currency.usdExchangeRate,
    currency.customCurrencySymbol,
    currency.customCurrencyExchangeRate
  )
  const symbol =
    currency.quotaDisplayType === 'USD' &&
    walletCurrency.paymentSymbol === '$' &&
    Math.abs(priceRate - 1) > 1e-6
      ? '¥'
      : walletCurrency.paymentSymbol
  const formatted = new Intl.NumberFormat(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: Math.abs(amount) >= 1 ? 4 : 6,
  }).format(amount)

  return `${symbol}${formatted}`
}

export function formatDynamicUnitPrice(
  valuePerMillionTokens: number,
  options: DynamicPriceOptions
): string {
  const groupRatio = options.groupRatioMultiplier ?? 1
  const priceRate = options.priceRate ?? 1
  const priceUSD =
    (valuePerMillionTokens * groupRatio) /
    TOKEN_UNIT_DIVISORS[options.tokenUnit]

  if (options.showRechargePrice) {
    return formatDynamicPaymentCurrency(priceUSD * priceRate, priceRate)
  }

  return formatBillingCurrencyFromUSD(priceUSD, {
    digitsLarge: 4,
    digitsSmall: 6,
    abbreviate: false,
  })
}

export function getDynamicPricingTiers(model: PricingModel): ParsedTier[] {
  if (!isDynamicPricingModel(model)) return []
  const { billingExpr } = splitBillingExprAndRequestRules(
    model.billing_expr || ''
  )
  return parseTiersFromExpr(billingExpr)
}

export function hasDynamicRequestRules(model: PricingModel): boolean {
  if (!isDynamicPricingModel(model)) return false
  const { requestRuleExpr } = splitBillingExprAndRequestRules(
    model.billing_expr || ''
  )
  return Boolean(tryParseRequestRuleExpr(requestRuleExpr || '')?.length)
}

export function getDynamicPriceEntries(
  tier: ParsedTier | null,
  options: DynamicPriceOptions
): DynamicPriceEntry[] {
  if (!tier) return []

  return BILLING_PRICING_VARS.flatMap((variable) => {
    if (!variable.field) return []
    const value = Number(tier[variable.field])
    if (!Number.isFinite(value) || value <= 0) return []

    return [
      {
        key: variable.key,
        field: variable.field,
        label: variable.label,
        shortLabel: variable.shortLabel,
        value,
        formatted: formatDynamicUnitPrice(value, options),
        variable,
      },
    ]
  }).sort((a, b) => {
    const aPrimary = PRIMARY_DYNAMIC_FIELDS.has(a.field)
    const bPrimary = PRIMARY_DYNAMIC_FIELDS.has(b.field)
    if (aPrimary !== bPrimary) return aPrimary ? -1 : 1
    return 0
  })
}

export type UnifiedFormulaUnitItem = {
  label: string
  usd: number
  unit: 'call' | 'sec'
}

export type UnifiedFormulaUnitPricing = {
  unit: 'call' | 'sec'
  items: UnifiedFormulaUnitItem[]
  minUsd: number
  maxUsd: number
}

/**
 * Parse flat(...) / per-resolution flat(...) / usd(sec * ...) unified formulas
 * so the Pricing catalog can display friendly per-call or per-second prices
 * and expand group price tables cleanly.
 */
export function parseUnifiedFormulaUnitPricing(
  rawExpr?: string
): UnifiedFormulaUnitPricing | null {
  const expr = (rawExpr ?? '').trim()
  if (!expr) return null

  // Single fixed per-call: flat(0.04) or tier("...", flat(0.04))
  const singleFlat = /^(?:tier\s*\(\s*["'][^"']*["']\s*,\s*)?flat\s*\(\s*([0-9]*\.?[0-9]+)\s*\)\s*\)?$/i.exec(
    expr
  )
  if (singleFlat) {
    const usd = Number(singleFlat[1])
    if (Number.isFinite(usd) && usd >= 0) {
      return {
        unit: 'call',
        items: [{ label: 'default', usd, unit: 'call' }],
        minUsd: usd,
        maxUsd: usd,
      }
    }
  }

  // Single fixed per-second: usd(sec * 0.1) or usd(0.1 * sec)
  const singleSec =
    /^(?:tier\s*\(\s*["'][^"']*["']\s*,\s*)?usd\s*\(\s*(?:sec\s*\*\s*([0-9]*\.?[0-9]+)|([0-9]*\.?[0-9]+)\s*\*\s*sec)\s*\)\s*\)?$/i.exec(
      expr
    )
  if (singleSec) {
    const usd = Number(singleSec[1] ?? singleSec[2])
    if (Number.isFinite(usd) && usd >= 0) {
      return {
        unit: 'sec',
        items: [{ label: 'default', usd, unit: 'sec' }],
        minUsd: usd,
        maxUsd: usd,
      }
    }
  }

  // Multi-branch per-resolution per-call: res == "480p" ? tier("480p", flat(0.02)) : ...
  const callItems: UnifiedFormulaUnitItem[] = []
  const callRegex =
    /res\s*==\s*["']([^"']+)["']\s*\?\s*(?:tier\s*\(\s*["'][^"']*["']\s*,\s*)?flat\s*\(\s*([0-9]*\.?[0-9]+)\s*\)\s*\)?/gi
  let match: RegExpExecArray | null
  while ((match = callRegex.exec(expr)) !== null) {
    const usd = Number(match[2])
    if (Number.isFinite(usd) && usd >= 0) {
      callItems.push({ label: match[1], usd, unit: 'call' })
    }
  }
  if (callItems.length > 0) {
    const fallbackMatch =
      /:\s*(?:tier\s*\(\s*["']([^"']*)["']\s*,\s*)?flat\s*\(\s*([0-9]*\.?[0-9]+)\s*\)\s*\)?\s*$/i.exec(
        expr
      )
    if (fallbackMatch) {
      const usd = Number(fallbackMatch[2])
      if (Number.isFinite(usd) && usd >= 0) {
        const label = fallbackMatch[1] || 'default'
        if (!callItems.some((item) => item.label === label)) {
          callItems.push({ label, usd, unit: 'call' })
        }
      }
    }
    const prices = callItems.map((i) => i.usd)
    return {
      unit: 'call',
      items: callItems,
      minUsd: Math.min(...prices),
      maxUsd: Math.max(...prices),
    }
  }

  // Multi-branch per-resolution per-second: res == "720p" ? tier("720p", usd(sec * 0.1)) : ...
  const secItems: UnifiedFormulaUnitItem[] = []
  const secRegex =
    /res\s*==\s*["']([^"']+)["']\s*\?\s*(?:tier\s*\(\s*["'][^"']*["']\s*,\s*)?usd\s*\(\s*(?:sec\s*\*\s*([0-9]*\.?[0-9]+)|([0-9]*\.?[0-9]+)\s*\*\s*sec)\s*\)\s*\)?/gi
  while ((match = secRegex.exec(expr)) !== null) {
    const usd = Number(match[2] ?? match[3])
    if (Number.isFinite(usd) && usd >= 0) {
      secItems.push({ label: match[1], usd, unit: 'sec' })
    }
  }
  if (secItems.length > 0) {
    const fallbackMatch =
      /:\s*(?:tier\s*\(\s*["']([^"']*)["']\s*,\s*)?usd\s*\(\s*(?:sec\s*\*\s*([0-9]*\.?[0-9]+)|([0-9]*\.?[0-9]+)\s*\*\s*sec)\s*\)\s*\)?\s*$/i.exec(
        expr
      )
    if (fallbackMatch) {
      const usd = Number(fallbackMatch[2] ?? fallbackMatch[3])
      if (Number.isFinite(usd) && usd >= 0) {
        const label = fallbackMatch[1] || 'default'
        if (!secItems.some((item) => item.label === label)) {
          secItems.push({ label, usd, unit: 'sec' })
        }
      }
    }
    const prices = secItems.map((i) => i.usd)
    return {
      unit: 'sec',
      items: secItems,
      minUsd: Math.min(...prices),
      maxUsd: Math.max(...prices),
    }
  }

  return null
}

export function formatUnifiedFormulaUnitAmount(
  usd: number,
  options: Pick<
    DynamicPriceOptions,
    'showRechargePrice' | 'priceRate' | 'groupRatioMultiplier'
  >
): string {
  const groupRatio = options.groupRatioMultiplier ?? 1
  const priceRate = options.priceRate ?? 1
  const effectiveUSD = usd * groupRatio

  if (options.showRechargePrice) {
    return formatDynamicPaymentCurrency(effectiveUSD * priceRate, priceRate)
  }

  return formatBillingCurrencyFromUSD(effectiveUSD, {
    digitsLarge: 4,
    digitsSmall: 6,
    abbreviate: false,
  })
}

export function getDynamicPricingSummary(
  model: PricingModel,
  options: DynamicPriceOptions
): DynamicPricingSummary | null {
  if (!isDynamicPricingModel(model)) return null

  const tiers = getDynamicPricingTiers(model)
  const tier = tiers[0] || null
  const entries = getDynamicPriceEntries(tier, options)
  const rawExpression = model.billing_expr || ''

  return {
    tiers,
    tier,
    tierCount: tiers.length,
    hasRequestRules: hasDynamicRequestRules(model),
    isSpecialExpression: rawExpression.trim().length > 0 && tiers.length === 0,
    rawExpression,
    entries,
    primaryEntries: entries.filter((entry) =>
      PRIMARY_DYNAMIC_FIELDS.has(entry.field)
    ),
    secondaryEntries: entries.filter(
      (entry) => !PRIMARY_DYNAMIC_FIELDS.has(entry.field)
    ),
  }
}
