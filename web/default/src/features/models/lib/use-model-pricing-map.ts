/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useMemo } from 'react'

import { updateSystemOption } from '@/features/system-settings/api'
import {
  getOptionValue,
  useSystemOptions,
} from '@/features/system-settings/hooks/use-system-options'
import type { ConvertedOpenRouterRatios } from '@/features/system-settings/models/openrouter-price-sync'
import { safeJsonParse } from '@/features/system-settings/utils/json-parser'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import type { OpenRouterCatalogModel } from '../types'

export type ModelPricingMode =
  | 'formula'
  | 'ratio'
  | 'fixed'
  | 'video_seconds'
  | 'unset'

export type VideoPriceConfig = {
  base_fps?: number
  input_content_price?: number
  input_video_price_per_second?: number
  prices?: Record<string, number>
}

export type ModelPricingEntry = {
  mode: ModelPricingMode
  billingExpr?: string
  videoPrice?: VideoPriceConfig
  modelRatio?: number
  completionRatio?: number
  cacheRatio?: number
  createCacheRatio?: number
  fixedPriceUsd?: number
  inputUsdPerMillion?: number
  outputUsdPerMillion?: number
  cacheReadUsdPerMillion?: number
  cacheWriteUsdPerMillion?: number
}

export type ModelPricingSavePayload =
  | {
      mode: 'formula'
      billingExpr: string
    }
  | {
      mode: 'unset'
    }

export type FormulaSummaryKind =
  | 'token'
  | 'tiered'
  | 'per_call'
  | 'per_second'
  | 'custom'

export type FormulaSummary = {
  kind: FormulaSummaryKind
  badgeKey: string
  primary: string
  secondary?: string
  expr: string
}

const pricingDefaults = {
  ModelPrice: '',
  ModelRatio: '',
  CompletionRatio: '',
  CacheRatio: '',
  CreateCacheRatio: '',
  'billing_setting.billing_mode': '',
  'billing_setting.billing_expr': '',
  'billing_setting.video_price': '',
}

function roundPrice(n: number): number {
  return Number(n.toFixed(6))
}

function formatNum(n: number): string {
  if (!Number.isFinite(n)) return '0'
  return String(Number(n.toFixed(6)))
}

function parseNumberMap(raw: string): Record<string, number> {
  const parsed = safeJsonParse<Record<string, unknown>>(raw, {
    fallback: {},
    silent: true,
  })
  const out: Record<string, number> = {}
  for (const [k, v] of Object.entries(parsed)) {
    const num = Number(v)
    if (k.trim() && Number.isFinite(num)) {
      out[k] = num
    }
  }
  return out
}

function parseStringMap(raw: string): Record<string, string> {
  const parsed = safeJsonParse<Record<string, unknown>>(raw, {
    fallback: {},
    silent: true,
  })
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(parsed)) {
    if (k.trim() && typeof v === 'string' && v.trim()) {
      out[k] = v.trim()
    }
  }
  return out
}

function parseVideoPriceMap(raw: string): Record<string, VideoPriceConfig> {
  const parsed = safeJsonParse<Record<string, unknown>>(raw, {
    fallback: {},
    silent: true,
  })
  const out: Record<string, VideoPriceConfig> = {}
  for (const [k, v] of Object.entries(parsed)) {
    if (k.trim() && v && typeof v === 'object') {
      out[k] = v as VideoPriceConfig
    }
  }
  return out
}

export function formatUsdPriceCompact(usd: number | undefined): string {
  if (usd == null || !Number.isFinite(usd)) return '—'
  if (usd === 0) return '$0'
  if (usd >= 100) return `$${Number(usd.toFixed(1))}`
  if (usd >= 1) return `$${Number(usd.toFixed(3))}`
  return `$${Number(usd.toFixed(4))}`
}

export type ParsedTokenFormula = {
  tierName: string
  inputUsd: string
  outputUsd: string
  cacheReadUsd: string
  cacheWriteUsd: string
}

export type TieredTokenBandInput = {
  tierName?: string
  threshold?: number
  inputUsd: number
  outputUsd: number
  cacheReadUsd?: number
  cacheWriteUsd?: number
}

export type ParsedTieredTokenBand = {
  tierName: string
  threshold?: string
  inputUsd: string
  outputUsd: string
  cacheReadUsd: string
  cacheWriteUsd: string
}

export type ParsedTieredTokenFormula = {
  conditionVar: 'len' | 'p'
  operator: '<=' | '<'
  tiers: ParsedTieredTokenBand[]
}

export type ParsedVideoSecondsFormula = {
  rows: Array<{ resolution: string; pricePerSecond: string }>
  inputVideoPerSecond: string
  baseFps: string
}

function parseLinearTokenBody(body: string): {
  inputUsd: string
  outputUsd: string
  cacheReadUsd: string
  cacheWriteUsd: string
} | null {
  const normalized = body
    .trim()
    .replaceAll(/\(\s*(p|c|cr|cc)\s*\)/g, '$1')
  if (!normalized || /[?:()|&]/.test(normalized)) {
    return null
  }
  const parts = normalized.split('+').map((part) => part.trim())
  if (parts.length === 0) return null

  const seen = new Set<string>()
  let inputUsd = ''
  let outputUsd = ''
  let cacheReadUsd = ''
  let cacheWriteUsd = ''

  for (const part of parts) {
    if (!part) return null
    let variable = ''
    let rate = ''
    const m1 = part.match(/^(p|c|cr|cc)\s*\*\s*([0-9]+(?:\.[0-9]+)?)$/)
    const m2 = part.match(/^([0-9]+(?:\.[0-9]+)?)\s*\*\s*(p|c|cr|cc)$/)
    if (m1) {
      variable = m1[1]
      rate = m1[2]
    } else if (m2) {
      variable = m2[2]
      rate = m2[1]
    } else {
      return null
    }
    if (seen.has(variable)) return null
    seen.add(variable)
    if (variable === 'p') inputUsd = rate
    else if (variable === 'c') outputUsd = rate
    else if (variable === 'cr') cacheReadUsd = rate
    else if (variable === 'cc') cacheWriteUsd = rate
  }

  if (!inputUsd && !outputUsd) return null
  return { inputUsd, outputUsd, cacheReadUsd, cacheWriteUsd }
}

export function parseTokenFormula(expr: string): ParsedTokenFormula | null {
  const clean = expr.trim()
  if (!clean || clean.includes('|||') || clean.includes('?')) {
    return null
  }
  let tierName = 'base'
  let body = clean
  const tierMatch = clean.match(/^tier\(\s*"([^"]*)"\s*,\s*([^)]+)\s*\)$/)
  if (tierMatch) {
    tierName = tierMatch[1] || 'base'
    body = tierMatch[2]
  }
  const parsed = parseLinearTokenBody(body)
  if (!parsed) return null
  return {
    tierName,
    ...parsed,
  }
}

export function buildTokenFormula(opts: {
  inputUsd: number
  outputUsd?: number
  cacheReadUsd?: number
  cacheWriteUsd?: number
  tierName?: string
}): string {
  const tierName = opts.tierName || 'base'
  const parts: string[] = [`p * ${formatNum(Math.max(0, opts.inputUsd))}`]
  const outUsd =
    opts.outputUsd != null && Number.isFinite(opts.outputUsd)
      ? Math.max(0, opts.outputUsd)
      : Math.max(0, opts.inputUsd)
  parts.push(`c * ${formatNum(outUsd)}`)
  if (
    opts.cacheReadUsd != null &&
    Number.isFinite(opts.cacheReadUsd) &&
    opts.cacheReadUsd >= 0
  ) {
    parts.push(`cr * ${formatNum(opts.cacheReadUsd)}`)
  }
  if (
    opts.cacheWriteUsd != null &&
    Number.isFinite(opts.cacheWriteUsd) &&
    opts.cacheWriteUsd >= 0
  ) {
    parts.push(`cc * ${formatNum(opts.cacheWriteUsd)}`)
  }
  return `tier("${tierName}", ${parts.join(' + ')})`
}

export function buildMultiTierTokenFormula(opts: {
  tiers: TieredTokenBandInput[]
  conditionVar?: 'len' | 'p'
  operator?: '<=' | '<'
}): string {
  const condVar = opts.conditionVar ?? 'len'
  const op = opts.operator ?? '<='
  const validTiers = opts.tiers
  if (validTiers.length === 0) {
    return buildTokenFormula({ inputUsd: 0, outputUsd: 0 })
  }
  if (validTiers.length === 1) {
    const only = validTiers[0]
    return buildTokenFormula({
      tierName: only.tierName || 'base',
      inputUsd: only.inputUsd,
      outputUsd: only.outputUsd,
      cacheReadUsd: only.cacheReadUsd,
      cacheWriteUsd: only.cacheWriteUsd,
    })
  }

  const lastIdx = validTiers.length - 1
  const lastTier = validTiers[lastIdx]
  let expr = buildTokenFormula({
    tierName: lastTier.tierName || (validTiers.length === 2 ? 'long_context' : `tier_${lastIdx + 1}`),
    inputUsd: lastTier.inputUsd,
    outputUsd: lastTier.outputUsd,
    cacheReadUsd: lastTier.cacheReadUsd,
    cacheWriteUsd: lastTier.cacheWriteUsd,
  })

  for (let i = lastIdx - 1; i >= 0; i--) {
    const band = validTiers[i]
    const defaultName =
      i === 0 ? 'standard' : `tier_${i + 1}`
    const threshold = Math.max(1000, Math.round(band.threshold ?? 200000))
    const tierExpr = buildTokenFormula({
      tierName: band.tierName || defaultName,
      inputUsd: band.inputUsd,
      outputUsd: band.outputUsd,
      cacheReadUsd: band.cacheReadUsd,
      cacheWriteUsd: band.cacheWriteUsd,
    })
    expr = `${condVar} ${op} ${threshold} ? ${tierExpr} : ${expr}`
  }

  return expr
}

export function buildTieredTokenFormula(opts: {
  threshold: number
  baseInputUsd: number
  baseOutputUsd: number
  longInputUsd: number
  longOutputUsd: number
  baseCacheReadUsd?: number
  longCacheReadUsd?: number
  baseCacheWriteUsd?: number
  longCacheWriteUsd?: number
  conditionVar?: 'len' | 'p'
  operator?: '<=' | '<'
}): string {
  return buildMultiTierTokenFormula({
    conditionVar: opts.conditionVar,
    operator: opts.operator,
    tiers: [
      {
        tierName: 'standard',
        threshold: opts.threshold,
        inputUsd: opts.baseInputUsd,
        outputUsd: opts.baseOutputUsd,
        cacheReadUsd: opts.baseCacheReadUsd,
        cacheWriteUsd: opts.baseCacheWriteUsd,
      },
      {
        tierName: 'long_context',
        inputUsd: opts.longInputUsd,
        outputUsd: opts.longOutputUsd,
        cacheReadUsd: opts.longCacheReadUsd,
        cacheWriteUsd: opts.longCacheWriteUsd,
      },
    ],
  })
}

export function parseTieredTokenFormula(
  expr: string
): ParsedTieredTokenFormula | null {
  const clean = expr.trim()
  if (!clean || clean.includes('|||') || !clean.includes('?')) {
    return null
  }
  const branchRe =
    /^(len|p)\s*(<=|<)\s*([0-9]+(?:\.[0-9]+)?)\s*\?\s*tier\(\s*"([^"]*)"\s*,\s*([^)]+)\s*\)\s*:\s*/
  let rest = clean
  let conditionVar: 'len' | 'p' | null = null
  let operator: '<=' | '<' | null = null
  const tiers: ParsedTieredTokenBand[] = []

  while (true) {
    const match = rest.match(branchRe)
    if (!match) break
    const curVar = match[1] as 'len' | 'p'
    const curOp = match[2] as '<=' | '<'
    if (conditionVar === null) {
      conditionVar = curVar
      operator = curOp
    } else if (conditionVar !== curVar || operator !== curOp) {
      return null
    }
    const body = parseLinearTokenBody(match[5])
    if (!body) return null
    tiers.push({
      tierName: match[4] || (tiers.length === 0 ? 'standard' : `tier_${tiers.length + 1}`),
      threshold: match[3],
      ...body,
    })
    rest = rest.slice(match[0].length).trim()
  }

  if (tiers.length === 0 || !conditionVar || !operator) {
    return null
  }

  const tailMatch = rest.match(/^tier\(\s*"([^"]*)"\s*,\s*([^)]+)\s*\)$/)
  if (!tailMatch) return null
  const tailBody = parseLinearTokenBody(tailMatch[2])
  if (!tailBody) return null
  tiers.push({
    tierName:
      tailMatch[1] ||
      (tiers.length === 1 ? 'long_context' : `tier_${tiers.length + 1}`),
    ...tailBody,
  })

  return {
    conditionVar,
    operator,
    tiers,
  }
}

export function buildOpenRouterBillingFormula(
  item: Pick<
    OpenRouterCatalogModel,
    | 'prompt_per_million'
    | 'completion_per_million'
    | 'cache_read_per_million'
    | 'cache_write_per_million'
    | 'pricing_tiers'
  >,
  multiplier = 1
): string | null {
  if (
    item.prompt_per_million == null ||
    !Number.isFinite(item.prompt_per_million) ||
    item.prompt_per_million < 0
  ) {
    return null
  }
  const safeMult = Number.isFinite(multiplier) && multiplier > 0 ? multiplier : 1
  const scale = (v: number | null | undefined): number | undefined =>
    v != null && Number.isFinite(v) && v >= 0 ? roundPrice(v * safeMult) : undefined

  const baseIn = scale(item.prompt_per_million) ?? 0
  const baseOut = scale(item.completion_per_million) ?? baseIn
  const baseCr = scale(item.cache_read_per_million)
  const baseCc = scale(item.cache_write_per_million)

  const sortedOverrides = [
    ...(item.pricing_tiers ?? []).filter(
      (t) =>
        Number.isFinite(t.min_prompt_tokens) &&
        t.min_prompt_tokens > 0 &&
        (t.prompt_per_million != null || t.completion_per_million != null)
    ),
  ].sort((a, b) => a.min_prompt_tokens - b.min_prompt_tokens)

  if (sortedOverrides.length === 0) {
    return buildTokenFormula({
      inputUsd: baseIn,
      outputUsd: baseOut,
      cacheReadUsd: baseCr,
      cacheWriteUsd: baseCc,
    })
  }

  const bands: TieredTokenBandInput[] = [
    {
      tierName: 'standard',
      threshold: sortedOverrides[0].min_prompt_tokens,
      inputUsd: baseIn,
      outputUsd: baseOut,
      cacheReadUsd: baseCr,
      cacheWriteUsd: baseCc,
    },
  ]

  for (let i = 0; i < sortedOverrides.length; i++) {
    const ov = sortedOverrides[i]
    const nextOv = sortedOverrides[i + 1]
    let bandName = `tier_${i + 2}`
    if (sortedOverrides.length === 1 || i === sortedOverrides.length - 1) {
      bandName = 'long_context'
    }
    bands.push({
      tierName: bandName,
      threshold: nextOv?.min_prompt_tokens,
      inputUsd: scale(ov.prompt_per_million) ?? baseIn,
      outputUsd: scale(ov.completion_per_million) ?? baseOut,
      cacheReadUsd: scale(ov.cache_read_per_million) ?? baseCr,
      cacheWriteUsd: scale(ov.cache_write_per_million) ?? baseCc,
    })
  }

  return buildMultiTierTokenFormula({
    conditionVar: 'len',
    operator: '<=',
    tiers: bands,
  })
}

export function buildFlatFormula(priceUsd: number): string {
  return `tier("per_call", flat(${formatNum(Math.max(0, priceUsd))}))`
}

export function parseFlatFormula(expr: string): { priceUsd: string } | null {
  const clean = expr.trim()
  if (!clean || clean.includes('|||')) return null
  const m =
    clean.match(/^tier\(\s*"[^"]*"\s*,\s*flat\(\s*([0-9]+(?:\.[0-9]+)?)\s*\)\s*\)$/) ||
    clean.match(/^flat\(\s*([0-9]+(?:\.[0-9]+)?)\s*\)$/)
  if (!m) return null
  return { priceUsd: m[1] }
}

export function buildResolutionPerCallFormula(opts: {
  rows: Array<{ resolution: string; priceUsd: number }>
  defaultPriceUsd?: number
}): string {
  const validRows = opts.rows.filter(
    (r) =>
      r.resolution.trim() !== '' &&
      Number.isFinite(r.priceUsd) &&
      r.priceUsd >= 0
  )
  const fallback =
    opts.defaultPriceUsd != null &&
    Number.isFinite(opts.defaultPriceUsd) &&
    opts.defaultPriceUsd >= 0
      ? opts.defaultPriceUsd
      : validRows[validRows.length - 1]?.priceUsd ?? 0.04

  if (validRows.length === 0) {
    return buildFlatFormula(fallback)
  }

  let expr = `tier("default", flat(${formatNum(fallback)}))`
  for (let i = validRows.length - 1; i >= 0; i--) {
    const res = validRows[i].resolution.trim().toLowerCase()
    const usd = formatNum(validRows[i].priceUsd)
    expr = `res == "${res}" ? tier("${res}", flat(${usd})) : ${expr}`
  }
  return expr
}

export function parseResolutionPerCallFormula(expr: string): {
  rows: Array<{ resolution: string; priceUsd: string }>
  defaultPriceUsd: string
} | null {
  const clean = expr.trim()
  if (
    !clean ||
    clean.includes('|||') ||
    !/\bres\s*==/.test(clean) ||
    !/\bflat\(/.test(clean) ||
    /\bsec\b/.test(clean)
  ) {
    return null
  }
  const branchRe =
    /res\s*==\s*"([^"]+)"\s*\?\s*tier\(\s*"[^"]*"\s*,\s*flat\(\s*([0-9.]+)\s*\)\s*\)\s*:/g
  const rows: Array<{ resolution: string; priceUsd: string }> = []
  let lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = branchRe.exec(clean)) !== null) {
    rows.push({ resolution: match[1], priceUsd: match[2] })
    lastIndex = branchRe.lastIndex
  }
  if (rows.length === 0) return null
  const tail = clean.slice(lastIndex).trim()
  const tailMatch = tail.match(/^tier\(\s*"[^"]*"\s*,\s*flat\(\s*([0-9.]+)\s*\)\s*\)$/)
  if (!tailMatch) return null
  return {
    rows,
    defaultPriceUsd: tailMatch[1],
  }
}

function parseVideoUsdBody(inner: string): {
  pricePerSecond: string
  inputVideoPerSecond: string
  baseFps: string
} | null {
  const trimmed = inner.trim()
  const parts = trimmed.split('+').map((p) => p.trim())
  if (parts.length === 0 || parts.length > 2) return null

  let pricePerSecond = ''
  let inputVideoPerSecond = ''
  let baseFps = '24'

  for (const part of parts) {
    const secFpsMatch = part.match(
      /^sec\s*\*\s*([0-9]+(?:\.[0-9]+)?)(?:\s*\*\s*\(\s*fps\s*\/\s*([0-9]+(?:\.[0-9]+)?)\s*\))?$/
    )
    if (secFpsMatch) {
      if (pricePerSecond) return null
      pricePerSecond = secFpsMatch[1]
      if (secFpsMatch[2]) baseFps = secFpsMatch[2]
      continue
    }
    const inSecMatch = part.match(/^in_sec\s*\*\s*([0-9]+(?:\.[0-9]+)?)$/)
    if (inSecMatch) {
      if (inputVideoPerSecond) return null
      inputVideoPerSecond = inSecMatch[1]
      continue
    }
    return null
  }

  if (!pricePerSecond) return null
  return { pricePerSecond, inputVideoPerSecond, baseFps }
}

export function parseVideoSecondsFormula(
  expr: string
): ParsedVideoSecondsFormula | null {
  const clean = expr.trim()
  if (!clean || clean.includes('|||') || !/\bsec\b/.test(clean)) {
    return null
  }

  const branchRe =
    /^res\s*==\s*"([^"]+)"\s*\?\s*tier\(\s*"([^"]*)"\s*,\s*usd\((.+?)\)\s*\)\s*:\s*/
  let rest = clean
  const rows: Array<{ resolution: string; pricePerSecond: string }> = []
  let inputVideoPerSecond = ''
  let baseFps = '24'

  while (true) {
    const match = rest.match(branchRe)
    if (!match) break
    const parsed = parseVideoUsdBody(match[3])
    if (!parsed) return null
    rows.push({
      resolution: match[1],
      pricePerSecond: parsed.pricePerSecond,
    })
    if (parsed.inputVideoPerSecond) {
      inputVideoPerSecond = parsed.inputVideoPerSecond
    }
    if (parsed.baseFps !== '24') {
      baseFps = parsed.baseFps
    }
    rest = rest.slice(match[0].length).trim()
  }

  const tailMatch = rest.match(/^tier\(\s*"([^"]*)"\s*,\s*usd\((.+?)\)\s*\)$/)
  if (!tailMatch) return null
  const tailParsed = parseVideoUsdBody(tailMatch[2])
  if (!tailParsed) return null
  rows.push({
    resolution: tailMatch[1] || 'video',
    pricePerSecond: tailParsed.pricePerSecond,
  })
  if (tailParsed.inputVideoPerSecond && !inputVideoPerSecond) {
    inputVideoPerSecond = tailParsed.inputVideoPerSecond
  }
  if (tailParsed.baseFps !== '24' && baseFps === '24') {
    baseFps = tailParsed.baseFps
  }

  return {
    rows,
    inputVideoPerSecond,
    baseFps,
  }
}

export function buildVideoSecondsFormula(opts: {
  rows: Array<{ resolution: string; pricePerSecond: number }>
  inputVideoPerSecond?: number
  baseFps?: number
}): string {
  const validRows = opts.rows.filter(
    (r) =>
      r.resolution.trim() &&
      Number.isFinite(r.pricePerSecond) &&
      r.pricePerSecond >= 0
  )
  const inSecRate =
    opts.inputVideoPerSecond != null &&
    Number.isFinite(opts.inputVideoPerSecond) &&
    opts.inputVideoPerSecond > 0
      ? opts.inputVideoPerSecond
      : 0
  const fpsFactor =
    opts.baseFps && opts.baseFps > 0 && opts.baseFps !== 24
      ? ` * (fps / ${formatNum(opts.baseFps)})`
      : ''

  const makeTier = (name: string, rate: number) => {
    const terms = [`sec * ${formatNum(rate)}${fpsFactor}`]
    if (inSecRate > 0) {
      terms.push(`in_sec * ${formatNum(inSecRate)}`)
    }
    return `tier("${name}", usd(${terms.join(' + ')}))`
  }

  if (validRows.length === 0) {
    return makeTier('video', 0.1)
  }
  if (validRows.length === 1) {
    return makeTier(validRows[0].resolution.trim(), validRows[0].pricePerSecond)
  }

  // Chain ternary checks by resolution, last row acts as fallback default
  let expr = makeTier(
    validRows[validRows.length - 1].resolution.trim(),
    validRows[validRows.length - 1].pricePerSecond
  )
  for (let i = validRows.length - 2; i >= 0; i--) {
    const res = validRows[i].resolution.trim()
    expr = `res == "${res}" ? ${makeTier(res, validRows[i].pricePerSecond)} : ${expr}`
  }
  return expr
}

export function convertEntryToFormula(entry?: ModelPricingEntry | null): string {
  if (!entry || entry.mode === 'unset') return ''
  if (entry.mode === 'formula' && entry.billingExpr) return entry.billingExpr
  if (entry.mode === 'fixed' && entry.fixedPriceUsd != null) {
    return buildFlatFormula(entry.fixedPriceUsd)
  }
  if (entry.mode === 'video_seconds' && entry.videoPrice?.prices) {
    const rows = Object.entries(entry.videoPrice.prices).map(
      ([resolution, pricePerSecond]) => ({ resolution, pricePerSecond })
    )
    return buildVideoSecondsFormula({
      rows,
      inputVideoPerSecond: entry.videoPrice.input_video_price_per_second,
      baseFps: entry.videoPrice.base_fps,
    })
  }
  if (entry.mode === 'ratio' && entry.inputUsdPerMillion != null) {
    return buildTokenFormula({
      inputUsd: entry.inputUsdPerMillion,
      outputUsd: entry.outputUsdPerMillion,
      cacheReadUsd: entry.cacheReadUsdPerMillion,
      cacheWriteUsd: entry.cacheWriteUsdPerMillion,
    })
  }
  return ''
}

export function summarizeBillingFormula(expr: string): FormulaSummary {
  const clean = expr.trim()
  const baseBody = clean.split('|||')[0]?.trim() || clean

  // 1. Flat per-call: tier("...", flat(0.05))
  const flatOnlyMatch = baseBody.match(
    /^tier\(\s*"[^"]*"\s*,\s*flat\(\s*([0-9.]+)\s*\)\s*\)$/
  )
  if (flatOnlyMatch) {
    const val = Number(flatOnlyMatch[1])
    return {
      kind: 'per_call',
      badgeKey: 'Per-call',
      primary: `${formatUsdPriceCompact(val)}`,
      expr: clean,
    }
  }

  // 1b. Per-call tiered by resolution: res == "480p" ? tier("480p", flat(0.02)) : ...
  const parsedResPerCall = parseResolutionPerCallFormula(baseBody)
  if (parsedResPerCall) {
    const prices = [
      ...parsedResPerCall.rows.map((r) => Number(r.priceUsd)),
      Number(parsedResPerCall.defaultPriceUsd),
    ].filter((n) => Number.isFinite(n))
    const min = Math.min(...prices)
    const max = Math.max(...prices)
    return {
      kind: 'per_call',
      badgeKey: 'Per-call',
      primary:
        min === max
          ? `${formatUsdPriceCompact(min)}`
          : `${formatUsdPriceCompact(min)}~${formatUsdPriceCompact(max)}`,
      secondary: parsedResPerCall.rows.map((r) => r.resolution).join('/'),
      expr: clean,
    }
  }

  // 2. Per-second video/audio formula referencing sec
  if (/\bsec\b/.test(baseBody)) {
    const secRates = Array.from(
      baseBody.matchAll(/\bsec\s*\*\s*([0-9.]+)/g),
      (m) => Number(m[1])
    ).filter((n) => Number.isFinite(n))
    if (secRates.length > 0) {
      const min = Math.min(...secRates)
      const max = Math.max(...secRates)
      return {
        kind: 'per_second',
        badgeKey: 'Per-second',
        primary:
          min === max
            ? `${formatUsdPriceCompact(min)}/s`
            : `${formatUsdPriceCompact(min)}–${formatUsdPriceCompact(max)}/s`,
        secondary: secRates.length > 1 ? `${secRates.length} res` : undefined,
        expr: clean,
      }
    }
    return {
      kind: 'per_second',
      badgeKey: 'Per-second',
      primary: 'usd(sec)',
      expr: clean,
    }
  }

  // 3. Multi-tier formula (ternary `?`)
  const tierCalls = Array.from(baseBody.matchAll(/tier\(\s*"([^"]+)"/g))
  if (tierCalls.length > 1 || baseBody.includes('?')) {
    const firstP = baseBody.match(/\bp\s*\*\s*([0-9.]+)/)
    const firstC = baseBody.match(/\bc\s*\*\s*([0-9.]+)/)
    return {
      kind: 'tiered',
      badgeKey: 'Tiered',
      primary:
        firstP && firstC
          ? `${formatUsdPriceCompact(Number(firstP[1]))} / ${formatUsdPriceCompact(Number(firstC[1]))}`
          : `${tierCalls.length || 2} tiers`,
      secondary: `${tierCalls.length || 2}T`,
      expr: clean,
    }
  }

  // 4. Single-tier token formula
  const pMatch = baseBody.match(/\bp\s*\*\s*([0-9.]+)/)
  const cMatch = baseBody.match(/\bc\s*\*\s*([0-9.]+)/)
  const crMatch = baseBody.match(/\bcr\s*\*\s*([0-9.]+)/)
  if (pMatch || cMatch) {
    const pVal = pMatch ? Number(pMatch[1]) : 0
    const cVal = cMatch ? Number(cMatch[1]) : pVal
    return {
      kind: 'token',
      badgeKey: 'Formula',
      primary: `${formatUsdPriceCompact(pVal)} / ${formatUsdPriceCompact(cVal)}`,
      secondary: crMatch
        ? `${formatUsdPriceCompact(Number(crMatch[1]))}`
        : undefined,
      expr: clean,
    }
  }

  return {
    kind: 'custom',
    badgeKey: 'Formula',
    primary: baseBody.length > 26 ? `${baseBody.slice(0, 26)}…` : baseBody,
    expr: clean,
  }
}

export function useModelPricingMap() {
  const queryClient = useQueryClient()
  const user = useAuthStore((s) => s.auth.user)
  const canManagePricing = user?.role === ROLE.SUPER_ADMIN
  const optionsQuery = useSystemOptions()

  const rawOptions = useMemo(
    () => getOptionValue(optionsQuery.data?.data, pricingDefaults),
    [optionsQuery.data?.data]
  )

  const maps = useMemo(() => {
    const modelPrice = parseNumberMap(rawOptions.ModelPrice)
    const modelRatio = parseNumberMap(rawOptions.ModelRatio)
    const completionRatio = parseNumberMap(rawOptions.CompletionRatio)
    const cacheRatio = parseNumberMap(rawOptions.CacheRatio)
    const createCacheRatio = parseNumberMap(rawOptions.CreateCacheRatio)
    const billingMode = parseStringMap(
      rawOptions['billing_setting.billing_mode']
    )
    const billingExpr = parseStringMap(
      rawOptions['billing_setting.billing_expr']
    )
    const videoPrice = parseVideoPriceMap(
      rawOptions['billing_setting.video_price']
    )
    return {
      modelPrice,
      modelRatio,
      completionRatio,
      cacheRatio,
      createCacheRatio,
      billingMode,
      billingExpr,
      videoPrice,
    }
  }, [rawOptions])

  const pricingByModel = useMemo(() => {
    const result = new Map<string, ModelPricingEntry>()
    const names = new Set([
      ...Object.keys(maps.billingMode),
      ...Object.keys(maps.billingExpr),
      ...Object.keys(maps.videoPrice),
      ...Object.keys(maps.modelPrice),
      ...Object.keys(maps.modelRatio),
    ])

    for (const name of names) {
      const mode = maps.billingMode[name]
      if (mode === 'tiered_expr' && maps.billingExpr[name]) {
        result.set(name, {
          mode: 'formula',
          billingExpr: maps.billingExpr[name],
        })
        continue
      }
      if (mode === 'video_seconds' && maps.videoPrice[name]) {
        result.set(name, {
          mode: 'video_seconds',
          videoPrice: maps.videoPrice[name],
        })
        continue
      }
      if (Object.hasOwn(maps.modelPrice, name)) {
        result.set(name, {
          mode: 'fixed',
          fixedPriceUsd: maps.modelPrice[name],
        })
        continue
      }
      if (Object.hasOwn(maps.modelRatio, name)) {
        const mRatio = maps.modelRatio[name]
        const cRatio = Object.hasOwn(maps.completionRatio, name)
          ? maps.completionRatio[name]
          : 1
        const inputUsd = roundPrice(mRatio * 2)
        const outputUsd = roundPrice(mRatio * cRatio * 2)
        const cacheReadRatio = Object.hasOwn(maps.cacheRatio, name)
          ? maps.cacheRatio[name]
          : undefined
        const cacheWriteRatio = Object.hasOwn(maps.createCacheRatio, name)
          ? maps.createCacheRatio[name]
          : undefined
        result.set(name, {
          mode: 'ratio',
          modelRatio: mRatio,
          completionRatio: cRatio,
          cacheRatio: cacheReadRatio,
          createCacheRatio: cacheWriteRatio,
          inputUsdPerMillion: inputUsd,
          outputUsdPerMillion: outputUsd,
          cacheReadUsdPerMillion:
            cacheReadRatio !== undefined
              ? roundPrice(mRatio * cacheReadRatio * 2)
              : undefined,
          cacheWriteUsdPerMillion:
            cacheWriteRatio !== undefined
              ? roundPrice(mRatio * cacheWriteRatio * 2)
              : undefined,
        })
      }
    }
    return result
  }, [maps])

  const configuredModelNames = useMemo(
    () => new Set(pricingByModel.keys()),
    [pricingByModel]
  )

  const saveModelPricing = useCallback(
    async (modelName: string, payload: ModelPricingSavePayload) => {
      const name = modelName.trim()
      if (!name || !canManagePricing) return

      const nextPrice = { ...maps.modelPrice }
      const nextModelRatio = { ...maps.modelRatio }
      const nextCompletion = { ...maps.completionRatio }
      const nextCache = { ...maps.cacheRatio }
      const nextCreateCache = { ...maps.createCacheRatio }
      const nextBillingMode = { ...maps.billingMode }
      const nextBillingExpr = { ...maps.billingExpr }
      const nextVideoPrice = { ...maps.videoPrice }

      const changedKeys = new Set<keyof typeof pricingDefaults>()

      const clearLegacyFields = () => {
        if (Object.hasOwn(nextPrice, name)) {
          delete nextPrice[name]
          changedKeys.add('ModelPrice')
        }
        if (Object.hasOwn(nextModelRatio, name)) {
          delete nextModelRatio[name]
          changedKeys.add('ModelRatio')
        }
        if (Object.hasOwn(nextCompletion, name)) {
          delete nextCompletion[name]
          changedKeys.add('CompletionRatio')
        }
        if (Object.hasOwn(nextCache, name)) {
          delete nextCache[name]
          changedKeys.add('CacheRatio')
        }
        if (Object.hasOwn(nextCreateCache, name)) {
          delete nextCreateCache[name]
          changedKeys.add('CreateCacheRatio')
        }
        if (Object.hasOwn(nextVideoPrice, name)) {
          delete nextVideoPrice[name]
          changedKeys.add('billing_setting.video_price')
        }
      }

      if (payload.mode === 'unset') {
        clearLegacyFields()
        if (Object.hasOwn(nextBillingMode, name)) {
          delete nextBillingMode[name]
          changedKeys.add('billing_setting.billing_mode')
        }
        if (Object.hasOwn(nextBillingExpr, name)) {
          delete nextBillingExpr[name]
          changedKeys.add('billing_setting.billing_expr')
        }
      } else {
        const expr = payload.billingExpr.trim()
        if (!expr) return
        clearLegacyFields()
        nextBillingMode[name] = 'tiered_expr'
        nextBillingExpr[name] = expr
        changedKeys.add('billing_setting.billing_mode')
        changedKeys.add('billing_setting.billing_expr')
      }

      const serializedByKey: Record<keyof typeof pricingDefaults, string> = {
        ModelPrice: JSON.stringify(nextPrice, null, 2),
        ModelRatio: JSON.stringify(nextModelRatio, null, 2),
        CompletionRatio: JSON.stringify(nextCompletion, null, 2),
        CacheRatio: JSON.stringify(nextCache, null, 2),
        CreateCacheRatio: JSON.stringify(nextCreateCache, null, 2),
        'billing_setting.billing_mode': JSON.stringify(
          nextBillingMode,
          null,
          2
        ),
        'billing_setting.billing_expr': JSON.stringify(
          nextBillingExpr,
          null,
          2
        ),
        'billing_setting.video_price': JSON.stringify(nextVideoPrice, null, 2),
      }

      for (const key of changedKeys) {
        await updateSystemOption({ key, value: serializedByKey[key] })
      }
      if (changedKeys.size > 0) {
        await queryClient.invalidateQueries({ queryKey: ['system-options'] })
      }
    },
    [canManagePricing, maps, queryClient]
  )

  const applyBillingFormulas = useCallback(
    async (items: Array<{ modelName: string; billingExpr: string }>) => {
      if (!canManagePricing || items.length === 0) return
      const nextPrice = { ...maps.modelPrice }
      const nextModelRatio = { ...maps.modelRatio }
      const nextCompletion = { ...maps.completionRatio }
      const nextCache = { ...maps.cacheRatio }
      const nextCreateCache = { ...maps.createCacheRatio }
      const nextBillingMode = { ...maps.billingMode }
      const nextBillingExpr = { ...maps.billingExpr }
      const nextVideoPrice = { ...maps.videoPrice }
      const changedKeys = new Set<keyof typeof pricingDefaults>()

      for (const item of items) {
        const name = item.modelName.trim()
        const expr = item.billingExpr.trim()
        if (!name || !expr) continue
        if (Object.hasOwn(nextPrice, name)) {
          delete nextPrice[name]
          changedKeys.add('ModelPrice')
        }
        if (Object.hasOwn(nextModelRatio, name)) {
          delete nextModelRatio[name]
          changedKeys.add('ModelRatio')
        }
        if (Object.hasOwn(nextCompletion, name)) {
          delete nextCompletion[name]
          changedKeys.add('CompletionRatio')
        }
        if (Object.hasOwn(nextCache, name)) {
          delete nextCache[name]
          changedKeys.add('CacheRatio')
        }
        if (Object.hasOwn(nextCreateCache, name)) {
          delete nextCreateCache[name]
          changedKeys.add('CreateCacheRatio')
        }
        if (Object.hasOwn(nextVideoPrice, name)) {
          delete nextVideoPrice[name]
          changedKeys.add('billing_setting.video_price')
        }
        nextBillingMode[name] = 'tiered_expr'
        nextBillingExpr[name] = expr
        changedKeys.add('billing_setting.billing_mode')
        changedKeys.add('billing_setting.billing_expr')
      }

      const serializedByKey: Record<keyof typeof pricingDefaults, string> = {
        ModelPrice: JSON.stringify(nextPrice, null, 2),
        ModelRatio: JSON.stringify(nextModelRatio, null, 2),
        CompletionRatio: JSON.stringify(nextCompletion, null, 2),
        CacheRatio: JSON.stringify(nextCache, null, 2),
        CreateCacheRatio: JSON.stringify(nextCreateCache, null, 2),
        'billing_setting.billing_mode': JSON.stringify(nextBillingMode, null, 2),
        'billing_setting.billing_expr': JSON.stringify(nextBillingExpr, null, 2),
        'billing_setting.video_price': JSON.stringify(nextVideoPrice, null, 2),
      }
      for (const key of changedKeys) {
        await updateSystemOption({ key, value: serializedByKey[key] })
      }
      if (changedKeys.size > 0) {
        await queryClient.invalidateQueries({ queryKey: ['system-options'] })
      }
    },
    [canManagePricing, maps, queryClient]
  )

  const applyOpenRouterPrices = useCallback(
    async (
      items: Array<{ modelName: string; ratios: ConvertedOpenRouterRatios }>
    ) => {
      if (!canManagePricing || items.length === 0) return
      const formulaItems: Array<{ modelName: string; billingExpr: string }> = []
      for (const item of items) {
        const name = item.modelName.trim()
        if (!name) continue
        const inputUsd = roundPrice(item.ratios.modelRatio * 2)
        const outputUsd = roundPrice(
          item.ratios.modelRatio * (item.ratios.completionRatio ?? 1) * 2
        )
        const cacheReadUsd =
          item.ratios.cacheRatio != null
            ? roundPrice(item.ratios.modelRatio * item.ratios.cacheRatio * 2)
            : undefined
        const cacheWriteUsd =
          item.ratios.createCacheRatio != null
            ? roundPrice(
                item.ratios.modelRatio * item.ratios.createCacheRatio * 2
              )
            : undefined
        formulaItems.push({
          modelName: name,
          billingExpr: buildTokenFormula({
            inputUsd,
            outputUsd,
            cacheReadUsd,
            cacheWriteUsd,
          }),
        })
      }
      await applyBillingFormulas(formulaItems)
    },
    [applyBillingFormulas, canManagePricing]
  )

  return {
    canManagePricing,
    isLoading: optionsQuery.isLoading,
    pricingByModel,
    configuredModelNames,
    saveModelPricing,
    applyBillingFormulas,
    applyOpenRouterPrices,
  }
}
