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
import { type TFunction } from 'i18next'

export const DURATION_UNITS = [
  { value: 'year', labelKey: 'years' },
  { value: 'month', labelKey: 'months' },
  { value: 'day', labelKey: 'days' },
  { value: 'hour', labelKey: 'hours' },
  { value: 'custom', labelKey: 'Custom (seconds)' },
] as const

export const RESET_PERIODS = [
  { value: 'never', labelKey: 'No Reset' },
  { value: 'daily', labelKey: 'Daily' },
  { value: 'weekly', labelKey: 'Weekly' },
  { value: 'monthly', labelKey: 'Monthly' },
  { value: 'custom', labelKey: 'Custom (seconds)' },
] as const

export const WINDOW_MODES = [
  { value: 'rolling_on_use', labelKey: 'Rolling from first request' },
  { value: 'fixed_interval', labelKey: 'Fixed interval from start' },
  { value: 'calendar', labelKey: 'Calendar aligned' },
  { value: 'lifetime', labelKey: 'Total over subscription' },
] as const

export const WINDOW_PERIODS = [
  { value: 'hour', labelKey: 'hours' },
  { value: 'day', labelKey: 'days' },
  { value: 'week', labelKey: 'weeks' },
  { value: 'month', labelKey: 'months' },
  { value: 'custom', labelKey: 'Custom (seconds)' },
  { value: 'lifetime', labelKey: 'Entire validity' },
] as const

export const MODEL_SCOPE_MODES = [
  { value: 'all', labelKey: 'All models' },
  { value: 'allowlist', labelKey: 'Only selected models' },
  { value: 'denylist', labelKey: 'Exclude selected models' },
] as const

export const STACK_MODES = [
  { value: 'extend', labelKey: 'Extend validity (queue)' },
  { value: 'stack', labelKey: 'Stack concurrently' },
] as const

export const SUBSCRIPTION_MODEL_TYPES = [
  { value: 'llm', labelKey: 'LLM' },
  { value: 'image', labelKey: 'Image' },
  { value: 'video', labelKey: 'Video' },
  { value: 'audio', labelKey: 'Audio' },
  { value: 'embedding', labelKey: 'Embedding' },
  { value: 'rerank', labelKey: 'Rerank' },
] as const

export function getDurationUnitOptions(t: TFunction) {
  return DURATION_UNITS.map((u) => ({ value: u.value, label: t(u.labelKey) }))
}

export function getResetPeriodOptions(t: TFunction) {
  return RESET_PERIODS.map((p) => ({ value: p.value, label: t(p.labelKey) }))
}

export function getWindowModeOptions(t: TFunction) {
  return WINDOW_MODES.map((m) => ({ value: m.value, label: t(m.labelKey) }))
}

export function getWindowPeriodOptions(t: TFunction) {
  return WINDOW_PERIODS.map((p) => ({ value: p.value, label: t(p.labelKey) }))
}

export function getModelScopeModeOptions(t: TFunction) {
  return MODEL_SCOPE_MODES.map((m) => ({ value: m.value, label: t(m.labelKey) }))
}

export function getStackModeOptions(t: TFunction) {
  return STACK_MODES.map((m) => ({ value: m.value, label: t(m.labelKey) }))
}
