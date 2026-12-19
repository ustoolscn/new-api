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
import {
  ArrowRight,
  AudioLines,
  FileText,
  Film,
  Image as ImageIcon,
  Type,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { cn } from '@/lib/utils'

import type { ModelModality, ModelTypeId } from '../types'

export const MODEL_TYPE_OPTIONS: Array<{
  value: ModelTypeId
  labelKey: string
  badgeClass: string
}> = [
  {
    value: 'llm',
    labelKey: 'LLM',
    badgeClass:
      'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  },
  {
    value: 'image',
    labelKey: 'Image Gen',
    badgeClass:
      'border-fuchsia-500/30 bg-fuchsia-500/10 text-fuchsia-700 dark:text-fuchsia-300',
  },
  {
    value: 'video',
    labelKey: 'Video Gen',
    badgeClass:
      'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  },
  {
    value: 'audio',
    labelKey: 'Audio',
    badgeClass:
      'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  },
  {
    value: 'embedding',
    labelKey: 'Embedding',
    badgeClass:
      'border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300',
  },
  {
    value: 'rerank',
    labelKey: 'Rerank',
    badgeClass:
      'border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300',
  },
]

export const INPUT_MODALITY_OPTIONS: Array<{
  value: ModelModality
  labelKey: string
}> = [
  { value: 'text', labelKey: 'Text' },
  { value: 'image', labelKey: 'Image' },
  { value: 'audio', labelKey: 'Audio' },
  { value: 'video', labelKey: 'Video' },
  { value: 'file', labelKey: 'File' },
]

export const OUTPUT_MODALITY_OPTIONS: Array<{
  value: Exclude<ModelModality, 'file'>
  labelKey: string
}> = [
  { value: 'text', labelKey: 'Text' },
  { value: 'image', labelKey: 'Image' },
  { value: 'audio', labelKey: 'Audio' },
  { value: 'video', labelKey: 'Video' },
]

const MODALITY_ORDER: ModelModality[] = ['text', 'image', 'audio', 'video', 'file']

const MODALITY_ICONS: Record<ModelModality, typeof Type> = {
  text: Type,
  image: ImageIcon,
  audio: AudioLines,
  video: Film,
  file: FileText,
}

const MODALITY_LABEL_KEYS: Record<ModelModality, string> = {
  text: 'Text',
  image: 'Image',
  audio: 'Audio',
  video: 'Video',
  file: 'File',
}

export function parseModalities(value: unknown): ModelModality[] {
  let raw = value
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return []
    if (trimmed.startsWith('[')) {
      try {
        raw = JSON.parse(trimmed)
      } catch {
        return []
      }
    } else {
      raw = trimmed.split(',').map((s) => s.trim())
    }
  }
  if (!Array.isArray(raw)) return []
  const set = new Set(
    raw.map((v) => String(v ?? '').trim().toLowerCase())
  )
  return MODALITY_ORDER.filter((m) => set.has(m))
}

export function serializeModalities(list: ModelModality[]): string {
  const ordered = parseModalities(list)
  return ordered.length > 0 ? JSON.stringify(ordered) : ''
}

export function formatContextCompact(tokens?: number): string {
  if (!tokens || tokens <= 0) return ''
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`
  }
  if (tokens >= 1_000) {
    return `${Math.round(tokens / 1_000)}K`
  }
  return String(tokens)
}

export function ModelTypeBadge({
  type,
  className,
}: {
  type?: string
  className?: string
}) {
  const { t } = useTranslation()
  const norm = (type || '').trim().toLowerCase()
  const matched = MODEL_TYPE_OPTIONS.find((opt) => opt.value === norm)
  if (!matched) {
    return (
      <span
        className={cn(
          'text-muted-foreground border-border/70 bg-muted/40 inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap',
          className
        )}
      >
        {t('Auto')}
      </span>
    )
  }
  return (
    <span
      className={cn(
        'inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap',
        matched.badgeClass,
        className
      )}
    >
      {t(matched.labelKey)}
    </span>
  )
}

export function ModalityIcon({
  modality,
  className,
}: {
  modality: ModelModality
  className?: string
}) {
  const Icon = MODALITY_ICONS[modality]
  return <Icon className={cn('size-3 shrink-0', className)} aria-hidden='true' />
}

export function ModelCapabilitiesCell({
  modelType,
  inputModalities,
  outputModalities,
  contextLength,
}: {
  modelType?: string
  inputModalities?: unknown
  outputModalities?: unknown
  contextLength?: number
}) {
  const { t } = useTranslation()
  const inputs = parseModalities(inputModalities)
  const outputs = parseModalities(outputModalities)
  const ctx = formatContextCompact(contextLength)

  const tooltipText = [
    inputs.length
      ? `${t('Input')}: ${inputs.map((m) => t(MODALITY_LABEL_KEYS[m])).join(' · ')}`
      : null,
    outputs.length
      ? `${t('Output')}: ${outputs.map((m) => t(MODALITY_LABEL_KEYS[m])).join(' · ')}`
      : null,
    ctx ? `${t('Context')}: ${ctx}` : null,
  ]
    .filter(Boolean)
    .join(' | ')

  return (
    <div className='flex flex-col gap-1' title={tooltipText || undefined}>
      <div className='flex items-center gap-1.5'>
        <ModelTypeBadge type={modelType} />
        {ctx ? (
          <span className='text-muted-foreground font-mono text-[10.5px] tabular-nums'>
            {ctx}
          </span>
        ) : null}
      </div>
      {(inputs.length > 0 || outputs.length > 0) && (
        <div className='text-muted-foreground flex items-center gap-1 text-[10.5px]'>
          <span className='inline-flex items-center gap-0.5'>
            {inputs.length > 0
              ? inputs.map((m) => <ModalityIcon key={m} modality={m} />)
              : '—'}
          </span>
          <ArrowRight className='size-2.5 shrink-0 opacity-60' />
          <span className='inline-flex items-center gap-0.5'>
            {outputs.length > 0
              ? outputs.map((m) => <ModalityIcon key={m} modality={m} />)
              : '—'}
          </span>
        </div>
      )}
    </div>
  )
}
