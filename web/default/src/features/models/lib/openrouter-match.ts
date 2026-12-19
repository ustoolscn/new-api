/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import type { OpenRouterCatalogModel, Vendor } from '../types'

const PROVIDER_ALIASES: Record<string, string> = {
  openai: 'openai',
  anthropic: 'anthropic',
  google: 'google',
  deepseek: 'deepseek',
  qwen: 'qwen',
  alibaba: 'qwen',
  'z-ai': 'zhipu',
  zhipu: 'zhipu',
  moonshotai: 'moonshot',
  moonshot: 'moonshot',
  'x-ai': 'xai',
  xai: 'xai',
  meta: 'meta',
  'meta-llama': 'meta',
  mistralai: 'mistral',
  mistral: 'mistral',
  minimax: 'minimax',
  nvidia: 'nvidia',
  cohere: 'cohere',
  bytedance: 'bytedance',
  'bytedance-seed': 'bytedance',
}

function normalizeModelKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^models\//, '')
    .split('/')
    .map((part, idx, parts) =>
      idx === 0 && parts.length > 1
        ? (PROVIDER_ALIASES[part] ?? part)
        : part.replace(/[._\s]+/g, '-')
    )
    .join('/')
}

export type OpenRouterMatchResult = {
  status: 'matched' | 'ambiguous' | 'unmatched'
  method: 'exact' | 'short_id' | 'normalized' | 'none'
  candidates: OpenRouterCatalogModel[]
}

/**
 * Matches a model name against OpenRouter's catalog using the same staged
 * deterministic resolution as Z-API: exact ID -> short slug -> normalized alias.
 */
export function matchOpenRouterModel(
  catalog: OpenRouterCatalogModel[],
  rawModelName: string
): OpenRouterMatchResult {
  const target = rawModelName.trim()
  if (!target || catalog.length === 0) {
    return { status: 'unmatched', method: 'none', candidates: [] }
  }
  const lower = target.toLowerCase()

  const exact = catalog.filter((m) => m.id.toLowerCase() === lower)
  if (exact.length > 0) {
    return {
      status: exact.length === 1 ? 'matched' : 'ambiguous',
      method: 'exact',
      candidates: exact,
    }
  }

  if (!target.includes('/')) {
    const bySlug = catalog.filter((m) => m.slug.toLowerCase() === lower)
    if (bySlug.length > 0) {
      return {
        status: bySlug.length === 1 ? 'matched' : 'ambiguous',
        method: 'short_id',
        candidates: bySlug,
      }
    }
  }

  const normalizedTarget = normalizeModelKey(target)
  const byNormalized = catalog.filter((m) => {
    const keys = [m.id, m.slug, m.canonical_slug ?? ''].filter(Boolean)
    return keys.some((candidate) => {
      const n = normalizeModelKey(candidate)
      return (
        n === normalizedTarget ||
        (!normalizedTarget.includes('/') && n.split('/').at(-1) === normalizedTarget)
      )
    })
  })
  if (byNormalized.length > 0) {
    return {
      status: byNormalized.length === 1 ? 'matched' : 'ambiguous',
      method: 'normalized',
      candidates: byNormalized,
    }
  }

  return { status: 'unmatched', method: 'none', candidates: [] }
}

function normalizeVendorName(value: string): string {
  return value.replace(/[^a-z0-9]/gi, '').toLowerCase()
}

export function findMatchingVendorId(
  vendors: Vendor[],
  provider: string
): number | undefined {
  const key = normalizeVendorName(provider)
  if (!key) return undefined
  const matched = vendors.find(
    (v) =>
      normalizeVendorName(v.name) === key ||
      (v.icon ? normalizeVendorName(v.icon) === key : false)
  )
  return matched?.id
}

export function formatContextLength(length: number): string {
  if (!length || length <= 0) return '—'
  if (length >= 1_000_000) {
    const m = length / 1_000_000
    return Number.isInteger(m) ? `${m}M` : `${m.toFixed(1)}M`
  }
  if (length >= 1000) {
    return `${Math.round(length / 1000)}K`
  }
  return String(length)
}

export function formatUsdPerMillion(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—'
  if (value === 0) return '$0'
  if (value < 0.01) return `$${value.toFixed(4)}`
  if (value < 1) return `$${Number(value.toFixed(3))}`
  return `$${Number(value.toFixed(2))}`
}
