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
import type { OpenRouterCatalogModel } from '@/features/models/types'

import { formatPricingNumber } from './pricing-format'

export type ConvertedOpenRouterRatios = {
  /** Input price in USD per 1M tokens after applying multiplier */
  promptUsdPerMillion: number
  /** Output price in USD per 1M tokens after applying multiplier */
  completionUsdPerMillion: number | null
  cacheReadUsdPerMillion: number | null
  cacheWriteUsdPerMillion: number | null
  /** System ModelRatio (1.0 = $2 / 1M prompt tokens) */
  modelRatio: number
  /** CompletionRatio = completionUsd / promptUsd */
  completionRatio?: number
  /** CacheRatio = cacheReadUsd / promptUsd */
  cacheRatio?: number
  /** CreateCacheRatio = cacheWriteUsd / promptUsd */
  createCacheRatio?: number
}

function roundNum(value: number): number {
  const formatted = formatPricingNumber(value)
  return formatted ? Number(formatted) : 0
}

/**
 * Converts OpenRouter per-1M-token USD prices into new-api's internal ratio
 * representation (base ratio 1.0 = $2 / 1M input tokens), applying an optional
 * markup/discount multiplier (default 1.0).
 */
export function convertOpenRouterPriceToRatios(
  model: Pick<
    OpenRouterCatalogModel,
    | 'prompt_per_million'
    | 'completion_per_million'
    | 'cache_read_per_million'
    | 'cache_write_per_million'
  >,
  multiplier = 1
): ConvertedOpenRouterRatios | null {
  if (
    model.prompt_per_million == null ||
    !Number.isFinite(model.prompt_per_million) ||
    model.prompt_per_million < 0
  ) {
    return null
  }

  const factor =
    Number.isFinite(multiplier) && multiplier > 0 ? multiplier : 1
  const promptUsd = roundNum(model.prompt_per_million * factor)
  const completionUsd =
    model.completion_per_million != null &&
    Number.isFinite(model.completion_per_million) &&
    model.completion_per_million >= 0
      ? roundNum(model.completion_per_million * factor)
      : null
  const cacheReadUsd =
    model.cache_read_per_million != null &&
    Number.isFinite(model.cache_read_per_million) &&
    model.cache_read_per_million >= 0
      ? roundNum(model.cache_read_per_million * factor)
      : null
  const cacheWriteUsd =
    model.cache_write_per_million != null &&
    Number.isFinite(model.cache_write_per_million) &&
    model.cache_write_per_million >= 0
      ? roundNum(model.cache_write_per_million * factor)
      : null

  const result: ConvertedOpenRouterRatios = {
    promptUsdPerMillion: promptUsd,
    completionUsdPerMillion: completionUsd,
    cacheReadUsdPerMillion: cacheReadUsd,
    cacheWriteUsdPerMillion: cacheWriteUsd,
    modelRatio: roundNum(promptUsd / 2),
  }

  if (promptUsd > 0) {
    if (completionUsd !== null) {
      result.completionRatio = roundNum(completionUsd / promptUsd)
    }
    if (cacheReadUsd !== null) {
      result.cacheRatio = roundNum(cacheReadUsd / promptUsd)
    }
    if (cacheWriteUsd !== null) {
      result.createCacheRatio = roundNum(cacheWriteUsd / promptUsd)
    }
  }

  return result
}

function parseRatioMap(jsonText: string): Record<string, number> {
  if (!jsonText?.trim()) return {}
  try {
    const parsed = JSON.parse(jsonText)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { ...(parsed as Record<string, number>) }
    }
  } catch {
    // ignore invalid json
  }
  return {}
}

export function mergeOpenRouterRatiosIntoJson(
  current: {
    ModelRatio: string
    CompletionRatio: string
    CacheRatio: string
    CreateCacheRatio: string
  },
  updates: Array<{ modelName: string; ratios: ConvertedOpenRouterRatios }>
): {
  ModelRatio: string
  CompletionRatio: string
  CacheRatio: string
  CreateCacheRatio: string
} {
  const modelMap = parseRatioMap(current.ModelRatio)
  const compMap = parseRatioMap(current.CompletionRatio)
  const cacheMap = parseRatioMap(current.CacheRatio)
  const createCacheMap = parseRatioMap(current.CreateCacheRatio)

  for (const { modelName, ratios } of updates) {
    const key = modelName.trim()
    if (!key) continue
    modelMap[key] = ratios.modelRatio
    if (ratios.completionRatio !== undefined) {
      compMap[key] = ratios.completionRatio
    }
    if (ratios.cacheRatio !== undefined) {
      cacheMap[key] = ratios.cacheRatio
    }
    if (ratios.createCacheRatio !== undefined) {
      createCacheMap[key] = ratios.createCacheRatio
    }
  }

  return {
    ModelRatio: JSON.stringify(modelMap, null, 2),
    CompletionRatio: JSON.stringify(compMap, null, 2),
    CacheRatio: JSON.stringify(cacheMap, null, 2),
    CreateCacheRatio: JSON.stringify(createCacheMap, null, 2),
  }
}
