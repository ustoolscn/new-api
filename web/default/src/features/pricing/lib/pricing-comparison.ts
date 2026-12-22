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
import type { PricingModel, PricingUsableGroupMap } from '../types'
import {
  MATCH_CONTAINS,
  MATCH_EQ,
  MATCH_EXISTS,
  MATCH_GTE,
  MATCH_LT,
  MATCH_RANGE,
  SOURCE_TIME,
  type RequestCondition,
  type RequestRuleGroup,
  type TierCondition,
  type TimeCondition,
} from './billing-expr'
import { getAvailableGroups, getConfiguredGroupRatio } from './model-helpers'

export type GroupDiscountKind = 'free' | 'discount' | 'official' | 'premium'

export interface GroupDiscountMeta {
  kind: GroupDiscountKind
  ratio: number
  /** Clean numeric multiplier without suffix, e.g. "1.2", "2" */
  multipleLabel: string
  ratioLabel: string
  /** Chinese fold display for 0 < ratio < 1, e.g. 0.5 -> "5", 0.25 -> "2.5" */
  foldLabel: string | null
  /** Percentage saved vs official for 0 < ratio < 1, e.g. 0.2 -> "80" */
  offPercentLabel: string | null
}

export interface ComparisonGroupItem {
  group: string
  description: string | null
  ratio: number
  discount: GroupDiscountMeta
  isLowest: boolean
}

type TranslateFn = (key: string, options?: Record<string, unknown>) => string

function trimDecimals(value: number, maxDigits: number): string {
  return value
    .toFixed(maxDigits)
    .replace(/\.0+$/, '')
    .replace(/(\.\d*?[1-9])0+$/, '$1')
}

export function formatRatioNumber(ratio: number): string {
  const safe = Number.isFinite(ratio) && ratio >= 0 ? ratio : 1
  if (Math.abs(safe) < 1e-9) return '0'
  return trimDecimals(safe, 4)
}

function formatDiscountFold(ratio: number): string {
  const raw = Number((ratio * 10).toFixed(6))
  if (raw >= 9.95) return '9.9'
  if (raw < 0.1) {
    const val = Math.max(0.01, Math.round(raw * 100) / 100)
    return trimDecimals(val, 2)
  }
  const rounded1 = Math.round(raw * 10) / 10
  if (Math.abs(raw - rounded1) < 1e-4) {
    return trimDecimals(rounded1, 1)
  }
  const rounded2 = Math.round(raw * 100) / 100
  if (Math.abs(raw - rounded2) < 1e-4 && rounded2 < 10) {
    return trimDecimals(rounded2, 2)
  }
  return trimDecimals(Math.min(9.9, rounded1), 1)
}

function formatDiscountPercent(ratio: number): string {
  const raw = Number(((1 - ratio) * 100).toFixed(6))
  if (raw <= 0.05) return '0.1'
  if (raw >= 99.95) return '99.9'
  const roundedInt = Math.round(raw)
  if (Math.abs(raw - roundedInt) < 0.05 && roundedInt > 0 && roundedInt < 100) {
    return String(roundedInt)
  }
  const rounded1 = Math.min(99.9, Math.max(0.1, Math.round(raw * 10) / 10))
  return trimDecimals(rounded1, 1)
}

export function getGroupDiscountMeta(rawRatio: number): GroupDiscountMeta {
  const ratio = Number.isFinite(rawRatio) && rawRatio >= 0 ? rawRatio : 1
  const multipleLabel = formatRatioNumber(ratio)

  if (Math.abs(ratio) < 1e-9) {
    return {
      kind: 'free',
      ratio: 0,
      multipleLabel: '0',
      ratioLabel: '0x',
      foldLabel: null,
      offPercentLabel: null,
    }
  }

  if (Math.abs(ratio - 1) < 1e-6) {
    return {
      kind: 'official',
      ratio: 1,
      multipleLabel: '1',
      ratioLabel: '1x',
      foldLabel: null,
      offPercentLabel: null,
    }
  }

  if (ratio < 1) {
    return {
      kind: 'discount',
      ratio,
      multipleLabel,
      ratioLabel: `${multipleLabel}x`,
      foldLabel: formatDiscountFold(ratio),
      offPercentLabel: formatDiscountPercent(ratio),
    }
  }

  return {
    kind: 'premium',
    ratio,
    multipleLabel,
    ratioLabel: `${multipleLabel}x`,
    foldLabel: null,
    offPercentLabel: null,
  }
}

/**
 * Format compact discount / multiple label (e.g. "5 折", "免费", "原价", "1.2 倍" in zh;
 * "50% off", "Free", "Official", "1.2x" in en). Never renders raw "0.5x" in zh.
 */
export function formatCompactRatioLabel(
  rawRatio: number,
  t: TranslateFn,
  language?: string
): string {
  const discount = getGroupDiscountMeta(rawRatio)
  const isZh = (language || '').toLowerCase().startsWith('zh')

  if (discount.kind === 'free') {
    return t('Free of charge')
  }
  if (discount.kind === 'official') {
    return t('Official rate')
  }
  if (discount.kind === 'discount') {
    return isZh
      ? t('{{fold}} fold discount', { fold: discount.foldLabel ?? '' })
      : t('{{percent}}% off official', {
          percent: discount.offPercentLabel ?? '',
        })
  }
  return t('{{ratio}}x multiple', { ratio: discount.multipleLabel })
}

/**
 * Format full comparison badge label vs official price
 * (e.g. "官方 2 折", "免费", "官方同价", "官方 1.2 倍" in zh).
 */
export function formatVsOfficialLabel(
  discount: GroupDiscountMeta,
  t: TranslateFn,
  language?: string
): string {
  const isZh = (language || '').toLowerCase().startsWith('zh')

  if (discount.kind === 'free') {
    return t('Free of charge')
  }
  if (discount.kind === 'official') {
    return t('Official rate')
  }
  if (discount.kind === 'discount') {
    return isZh
      ? t('Official {{fold}} fold discount', {
          fold: discount.foldLabel ?? '',
        })
      : t('{{percent}}% off official', {
          percent: discount.offPercentLabel ?? '',
        })
  }
  return t('{{ratio}}x official', { ratio: discount.multipleLabel })
}

export function getGroupDescription(
  usableGroup: PricingUsableGroupMap | undefined,
  group: string
): string | null {
  if (!usableGroup) return null
  const entry = usableGroup[group]
  let raw = ''
  if (typeof entry === 'string') {
    raw = entry
  } else if (entry && typeof entry === 'object') {
    raw = entry.desc ?? ''
  }
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed.toLowerCase() === group.trim().toLowerCase()) return null
  return trimmed
}

export function buildComparisonGroups(
  model: PricingModel,
  usableGroup: PricingUsableGroupMap | undefined,
  groupRatio: Record<string, number> | undefined
): ComparisonGroupItem[] {
  const available = getAvailableGroups(model, usableGroup || {})
  if (available.length === 0) return []

  const ratios = groupRatio || {}
  const items = available.map((group, originalIndex) => {
    const ratio = getConfiguredGroupRatio(ratios, group)
    return {
      group,
      originalIndex,
      description: getGroupDescription(usableGroup, group),
      ratio,
      discount: getGroupDiscountMeta(ratio),
      isLowest: false,
    }
  })

  items.sort((a, b) => a.ratio - b.ratio || a.originalIndex - b.originalIndex)

  const minRatio = items[0].ratio
  const hasDiscountAdvantage = minRatio < 1 - 1e-6

  return items.map(({ originalIndex: _idx, ...item }) => ({
    ...item,
    isLowest: hasDiscountAdvantage && Math.abs(item.ratio - minRatio) < 1e-6,
  }))
}

const CONDITION_VAR_LABELS: Record<TierCondition['var'], string> = {
  p: 'Input',
  c: 'Output',
  len: 'Context',
}

const CONDITION_OP_LABELS: Record<TierCondition['op'], string> = {
  '<': '<',
  '<=': '≤',
  '>': '>',
  '>=': '≥',
}

export function formatTierTokenThreshold(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return String(value)
  if (value >= 1_000_000) {
    return `${trimDecimals(value / 1_000_000, 1)}M`
  }
  if (value >= 1_000) {
    return `${trimDecimals(value / 1_000, 1)}K`
  }
  return String(value)
}

export function formatTierConditionsSummary(
  conditions: TierCondition[] | undefined,
  t: (key: string) => string
): string {
  if (!conditions || conditions.length === 0) return ''
  return conditions
    .map((cond) => {
      const varLabel = t(CONDITION_VAR_LABELS[cond.var] || cond.var)
      const opLabel = CONDITION_OP_LABELS[cond.op] || cond.op
      const valLabel = formatTierTokenThreshold(cond.value)
      return `${varLabel} ${opLabel} ${valLabel}`
    })
    .join(' · ')
}

export function isConditionRedundantWithLabel(
  label: string,
  conditions: TierCondition[] | undefined
): boolean {
  if (!conditions || conditions.length === 0) return true
  const normalizedLabel = label.replaceAll(/\s+/g, '').toLowerCase()
  if (!normalizedLabel) return false
  return conditions.every((cond) => {
    const threshold = formatTierTokenThreshold(cond.value).toLowerCase()
    return normalizedLabel.includes(threshold)
  })
}

// ----------------------------------------------------------------------------
// Timezone-aware, human-readable request pricing rules
// ----------------------------------------------------------------------------

const WEEKDAY_LABEL_KEYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const

export interface RuleFormatOptions {
  userTimeZone?: string
  referenceDate?: Date
}

function getBrowserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

export function getTimeZoneOffsetMinutes(
  timeZone: string,
  referenceDate: Date = new Date()
): number | null {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
    const parts = formatter.formatToParts(referenceDate)
    const map: Record<string, number> = {}
    for (const part of parts) {
      if (part.type !== 'literal') {
        map[part.type] = Number(part.value)
      }
    }
    if (
      !Number.isFinite(map.year) ||
      !Number.isFinite(map.month) ||
      !Number.isFinite(map.day)
    ) {
      return null
    }
    const asUtcMs = Date.UTC(
      map.year,
      map.month - 1,
      map.day,
      map.hour === 24 ? 0 : map.hour,
      map.minute,
      map.second
    )
    const refUtcMs = Date.UTC(
      referenceDate.getUTCFullYear(),
      referenceDate.getUTCMonth(),
      referenceDate.getUTCDate(),
      referenceDate.getUTCHours(),
      referenceDate.getUTCMinutes(),
      referenceDate.getUTCSeconds()
    )
    return Math.round((asUtcMs - refUtcMs) / 60_000)
  } catch {
    return null
  }
}

function formatClockMinutes(totalMinutes: number): string {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440
  const hours = Math.floor(normalized / 60)
  const mins = normalized % 60
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`
}

function convertHourRangeToLocal(params: {
  startHour: number
  endHour: number
  sourceTimeZone: string
  userTimeZone: string
  referenceDate: Date
}): {
  startClock: string
  endClock: string
  crossesMidnight: boolean
  wasConverted: boolean
} {
  const sourceOffset = getTimeZoneOffsetMinutes(
    params.sourceTimeZone,
    params.referenceDate
  )
  const userOffset = getTimeZoneOffsetMinutes(
    params.userTimeZone,
    params.referenceDate
  )

  const diffMinutes =
    sourceOffset != null && userOffset != null ? userOffset - sourceOffset : 0

  const startRaw = params.startHour * 60 + diffMinutes
  const endRaw = params.endHour * 60 + diffMinutes
  const startMod = ((startRaw % 1440) + 1440) % 1440
  const endMod = ((endRaw % 1440) + 1440) % 1440
  const crossesMidnight = endMod <= startMod && !(startMod === 0 && endMod === 0)

  return {
    startClock: formatClockMinutes(startMod),
    endClock: formatClockMinutes(endMod),
    crossesMidnight,
    wasConverted: diffMinutes !== 0,
  }
}

function formatHourRangeReadable(params: {
  startHour: number
  endHour: number
  sourceTimeZone: string
  userTimeZone: string
  referenceDate: Date
  t: TranslateFn
}): string {
  const converted = convertHourRangeToLocal(params)
  const base = converted.crossesMidnight
    ? params.t('Daily {{start}} – next day {{end}}', {
        start: converted.startClock,
        end: converted.endClock,
      })
    : params.t('Daily {{start}} – {{end}}', {
        start: converted.startClock,
        end: converted.endClock,
      })

  if (converted.wasConverted) {
    return `${base} (${params.t('local time')})`
  }
  return base
}

function formatWeekdayLabel(rawValue: string, t: TranslateFn): string {
  const idx = Number(rawValue)
  if (Number.isInteger(idx) && idx >= 0 && idx < WEEKDAY_LABEL_KEYS.length) {
    return t(WEEKDAY_LABEL_KEYS[idx])
  }
  return rawValue
}

function describeSingleCondition(
  cond: RequestCondition,
  t: TranslateFn,
  userTimeZone: string,
  referenceDate: Date
): string {
  if (cond.source === SOURCE_TIME) {
    const sourceTz = cond.timezone || 'UTC'

    if (cond.timeFunc === 'hour') {
      if (cond.mode === MATCH_RANGE) {
        const startHour = Number(cond.rangeStart)
        const endHour = Number(cond.rangeEnd)
        if (Number.isFinite(startHour) && Number.isFinite(endHour)) {
          return formatHourRangeReadable({
            startHour,
            endHour,
            sourceTimeZone: sourceTz,
            userTimeZone,
            referenceDate,
            t,
          })
        }
      }

      const hourVal = Number(cond.value)
      if (Number.isFinite(hourVal)) {
        const sourceOffset = getTimeZoneOffsetMinutes(sourceTz, referenceDate)
        const userOffset = getTimeZoneOffsetMinutes(userTimeZone, referenceDate)
        const diffMinutes =
          sourceOffset != null && userOffset != null
            ? userOffset - sourceOffset
            : 0
        const clock = formatClockMinutes(hourVal * 60 + diffMinutes)
        const suffix = diffMinutes !== 0 ? ` (${t('local time')})` : ''

        if (cond.mode === MATCH_GTE) {
          return `${t('Daily from {{time}}', { time: clock })}${suffix}`
        }
        if (cond.mode === MATCH_LT) {
          return `${t('Daily before {{time}}', { time: clock })}${suffix}`
        }
        const nextClock = formatClockMinutes((hourVal + 1) * 60 + diffMinutes)
        return `${t('Daily {{start}} – {{end}}', { start: clock, end: nextClock })}${suffix}`
      }
    }

    if (cond.timeFunc === 'weekday') {
      if (cond.mode === MATCH_RANGE) {
        return t('{{start}} to {{end}}', {
          start: formatWeekdayLabel(cond.rangeStart, t),
          end: formatWeekdayLabel(cond.rangeEnd, t),
        })
      }
      if (cond.mode === MATCH_EQ) {
        return formatWeekdayLabel(cond.value, t)
      }
      const opText = cond.mode === MATCH_GTE ? '≥' : '<'
      return `${t('Weekday')} ${opText} ${formatWeekdayLabel(cond.value, t)}`
    }

    if (cond.timeFunc === 'month') {
      if (cond.mode === MATCH_RANGE) {
        return t('Month {{start}} – {{end}}', {
          start: cond.rangeStart,
          end: cond.rangeEnd,
        })
      }
      if (cond.mode === MATCH_EQ) {
        return t('Month {{value}}', { value: cond.value })
      }
    }

    if (cond.timeFunc === 'day') {
      if (cond.mode === MATCH_RANGE) {
        return t('Day {{start}} – {{end}} of month', {
          start: cond.rangeStart,
          end: cond.rangeEnd,
        })
      }
      if (cond.mode === MATCH_EQ) {
        return t('Day {{value}} of month', { value: cond.value })
      }
    }

    const opMap: Record<string, string> = {
      [MATCH_EQ]: '=',
      [MATCH_GTE]: '≥',
      [MATCH_LT]: '<',
    }
    return `${cond.timeFunc} ${opMap[cond.mode] || '='} ${cond.value}`
  }

  const path = cond.path || ''
  const isHeader = cond.source === 'header'

  if (cond.mode === MATCH_EXISTS) {
    return isHeader
      ? t('Request header {{path}} is set', { path })
      : t('Request parameter {{path}} is set', { path })
  }
  if (cond.mode === MATCH_CONTAINS) {
    return isHeader
      ? t('Request header {{path}} contains "{{value}}"', {
          path,
          value: cond.value,
        })
      : t('Request parameter {{path}} contains "{{value}}"', {
          path,
          value: cond.value,
        })
  }
  if (cond.mode === MATCH_EQ) {
    if (cond.value === 'true') {
      return t('{{path}} enabled', { path })
    }
    if (cond.value === 'false') {
      return t('{{path}} disabled', { path })
    }
    return isHeader
      ? t('Request header {{path}} is {{value}}', { path, value: cond.value })
      : t('Request parameter {{path}} is {{value}}', {
          path,
          value: cond.value,
        })
  }

  const opMap: Record<string, string> = {
    gt: '>',
    gte: '≥',
    lt: '<',
    lte: '≤',
  }
  const op = opMap[cond.mode] || '='
  return isHeader
    ? `${t('Header')} ${path} ${op} ${cond.value}`
    : `${t('Parameter')} ${path} ${op} ${cond.value}`
}

/**
 * Merge paired same-timezone hour bounds (`hour(tz) >= A` + `hour(tz) < B`)
 * into a single readable range so users see "每天 00:00 – 08:00" instead of two fragments.
 */
function normalizeRuleConditions(
  conditions: RequestCondition[]
): RequestCondition[] {
  const result: RequestCondition[] = []
  const consumed = new Set<number>()

  for (let i = 0; i < conditions.length; i += 1) {
    if (consumed.has(i)) continue
    const current = conditions[i]

    if (
      current.source === SOURCE_TIME &&
      current.timeFunc === 'hour' &&
      (current.mode === MATCH_GTE || current.mode === MATCH_LT)
    ) {
      const tz = current.timezone || 'UTC'
      const pairIdx = conditions.findIndex((other, idx) => {
        if (idx <= i || consumed.has(idx)) return false
        if (other.source !== SOURCE_TIME || other.timeFunc !== 'hour') {
          return false
        }
        if ((other.timezone || 'UTC') !== tz) return false
        return (
          (current.mode === MATCH_GTE && other.mode === MATCH_LT) ||
          (current.mode === MATCH_LT && other.mode === MATCH_GTE)
        )
      })

      if (pairIdx !== -1) {
        const pair = conditions[pairIdx] as TimeCondition
        consumed.add(pairIdx)
        const start = current.mode === MATCH_GTE ? current.value : pair.value
        const end = current.mode === MATCH_LT ? current.value : pair.value
        result.push({
          source: SOURCE_TIME,
          timeFunc: 'hour',
          timezone: tz,
          mode: MATCH_RANGE,
          value: '',
          rangeStart: start,
          rangeEnd: end,
        })
        continue
      }
    }

    result.push(current)
  }

  return result
}

export function describeRequestRuleGroup(
  group: RequestRuleGroup,
  t: TranslateFn,
  options?: RuleFormatOptions
): string {
  const userTimeZone = options?.userTimeZone || getBrowserTimeZone()
  const referenceDate = options?.referenceDate || new Date()
  const normalized = normalizeRuleConditions(group.conditions || [])

  return normalized
    .map((cond) =>
      describeSingleCondition(cond, t, userTimeZone, referenceDate)
    )
    .filter(Boolean)
    .join(t(' and '))
}
