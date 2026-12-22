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
import type { TFunction } from 'i18next'

import type { ModelType, PricingModel } from '../types'

export const MODEL_CATEGORY_ORDER: readonly ModelType[] = [
  'llm',
  'image',
  'video',
  'audio',
  'embedding',
  'rerank',
] as const

const VALID_CATEGORIES = new Set<string>(MODEL_CATEGORY_ORDER)

export function resolveModelCategory(model: PricingModel): ModelType {
  const explicit = (model.model_type || '').trim().toLowerCase()
  if (VALID_CATEGORIES.has(explicit)) {
    return explicit as ModelType
  }

  const outputs = new Set(
    (model.output_modalities ?? []).map((item) =>
      String(item).trim().toLowerCase()
    )
  )
  const endpoints = new Set(
    (model.supported_endpoint_types ?? []).map((item) =>
      String(item).trim().toLowerCase()
    )
  )

  if (
    model.billing_mode === 'video_seconds' ||
    outputs.has('video') ||
    endpoints.has('openai-video')
  ) {
    return 'video'
  }
  if (
    (outputs.has('image') && !outputs.has('text')) ||
    endpoints.has('image-generation')
  ) {
    return 'image'
  }
  if (outputs.has('audio') && !outputs.has('text')) {
    return 'audio'
  }
  if (endpoints.has('embeddings')) {
    return 'embedding'
  }
  if (endpoints.has('jina-rerank')) {
    return 'rerank'
  }
  return 'llm'
}

const BINARY_TOKEN_LABELS: Record<number, string> = {
  4096: '4K',
  8192: '8K',
  16384: '16K',
  32768: '32K',
  65536: '64K',
  131072: '128K',
  262144: '256K',
  524288: '512K',
  1048576: '1M',
  2097152: '2M',
}

export function formatContextLength(tokens?: number): string | null {
  if (!tokens || !Number.isFinite(tokens) || tokens <= 0) {
    return null
  }
  const exact = BINARY_TOKEN_LABELS[tokens]
  if (exact) {
    return exact
  }
  if (tokens >= 1_000_000) {
    const val = tokens / 1_000_000
    const formatted = Number.isInteger(val)
      ? String(val)
      : val.toFixed(1).replace(/\.0$/, '')
    return `${formatted}M`
  }
  if (tokens >= 1_000) {
    const val = Math.round(tokens / 1_000)
    return `${val}K`
  }
  return String(Math.round(tokens))
}

export type CapabilityBadgeIcon =
  | 'context'
  | 'vision'
  | 'audio'
  | 'video'
  | 'file'
  | 'image'
  | 'reasoning'
  | 'tools'
  | 'code'
  | 'sparkle'
  | 'tag'

export interface CapabilityBadgeItem {
  key: string
  label: string
  icon: CapabilityBadgeIcon
  title?: string
}

const CONTEXT_TAG_REGEX = /^\d+(?:\.\d+)?\s*[km](?:b|t)?$/i

const REDUNDANT_CATEGORY_TAGS = new Set([
  'llm',
  '大语言模型',
  '语言模型',
  '对话模型',
  '生图',
  '生图模型',
  '图片生成',
  '图像生成',
  'image',
  'image generation',
  '视频模型',
  '视频生成',
  'video generation',
  '嵌入',
  '嵌入模型',
  'embedding',
  'embeddings',
  'rerank',
  '重排',
  'text',
  '文本',
])

const VISION_TAGS = new Set(['视觉', '识图', 'vision', 'image', '多模态视觉'])
const AUDIO_TAGS = new Set(['音频', '语音', 'audio', 'speech'])
const VIDEO_TAGS = new Set(['视频', 'video'])
const FILE_TAGS = new Set(['文件', '文档', 'file', 'files', 'pdf'])

function inferTagIcon(tagLower: string): CapabilityBadgeIcon {
  if (
    tagLower.includes('推理') ||
    tagLower.includes('思考') ||
    tagLower.includes('reason') ||
    tagLower.includes('think')
  ) {
    return 'reasoning'
  }
  if (
    tagLower.includes('工具') ||
    tagLower.includes('tool') ||
    tagLower.includes('function')
  ) {
    return 'tools'
  }
  if (
    tagLower.includes('视觉') ||
    tagLower.includes('识图') ||
    tagLower.includes('vision')
  ) {
    return 'vision'
  }
  if (
    tagLower.includes('音频') ||
    tagLower.includes('语音') ||
    tagLower.includes('audio')
  ) {
    return 'audio'
  }
  if (tagLower.includes('视频') || tagLower.includes('video')) {
    return 'video'
  }
  if (
    tagLower.includes('代码') ||
    tagLower.includes('code') ||
    tagLower.includes('编程')
  ) {
    return 'code'
  }
  if (
    tagLower.includes('旗舰') ||
    tagLower.includes('flagship') ||
    tagLower.includes('新款') ||
    tagLower.includes('最新')
  ) {
    return 'sparkle'
  }
  return 'tag'
}

export function extractCapabilityBadges(
  model: PricingModel,
  t: TFunction,
  options?: { maxItems?: number }
): CapabilityBadgeItem[] {
  const maxItems = options?.maxItems ?? 5
  const category = resolveModelCategory(model)
  const items: CapabilityBadgeItem[] = []

  const inputs = new Set(
    (model.input_modalities ?? []).map((item) =>
      String(item).trim().toLowerCase()
    )
  )
  const outputs = new Set(
    (model.output_modalities ?? []).map((item) =>
      String(item).trim().toLowerCase()
    )
  )

  const ctxLabel = formatContextLength(model.context_length)
  const maxOutLabel = formatContextLength(model.max_output_tokens)
  if (ctxLabel) {
    const title = maxOutLabel
      ? `${t('Context Window')}: ${ctxLabel} · ${t('Max output')}: ${maxOutLabel}`
      : `${t('Context Window')}: ${ctxLabel}`
    items.push({
      key: 'context',
      label: `${ctxLabel} ${t('Context')}`,
      icon: 'context',
      title,
    })
  }

  let hasVision = false
  let hasAudio = false
  let hasVideo = false
  let hasFile = false

  if (inputs.has('image')) {
    hasVision = true
    items.push({
      key: 'modality-vision',
      label: t('Vision'),
      icon: 'vision',
    })
  }

  if ((inputs.has('video') || outputs.has('video')) && category !== 'video') {
    hasVideo = true
    items.push({
      key: 'modality-video',
      label: t('Video'),
      icon: 'video',
    })
  }

  if ((inputs.has('audio') || outputs.has('audio')) && category !== 'audio') {
    hasAudio = true
    items.push({
      key: 'modality-audio',
      label: t('Audio'),
      icon: 'audio',
    })
  }

  if (category === 'llm' && outputs.has('image')) {
    items.push({
      key: 'modality-out-image',
      label: t('Image Generation'),
      icon: 'image',
    })
  }

  const rawTags = (model.tags || '')
    .split(/[,;|\s]+/)
    .map((tag) => tag.trim())
    .filter(Boolean)

  const seenLower = new Set(items.map((item) => item.label.toLowerCase()))

  // Prefer high-signal tags (reasoning, tools, flagship, code) ahead of generic file support
  const priorityTags: string[] = []
  const regularTags: string[] = []
  for (const tag of rawTags) {
    const icon = inferTagIcon(tag.toLowerCase())
    if (
      icon === 'reasoning' ||
      icon === 'tools' ||
      icon === 'sparkle' ||
      icon === 'code'
    ) {
      priorityTags.push(tag)
    } else {
      regularTags.push(tag)
    }
  }

  const pushTag = (tag: string) => {
    if (items.length >= maxItems) return
    const lower = tag.toLowerCase()
    if (seenLower.has(lower)) return
    if (REDUNDANT_CATEGORY_TAGS.has(lower)) return
    if (ctxLabel && CONTEXT_TAG_REGEX.test(tag)) return
    if (hasVision && VISION_TAGS.has(lower)) return
    if (hasAudio && AUDIO_TAGS.has(lower)) return
    if ((hasVideo || category === 'video') && VIDEO_TAGS.has(lower)) return
    if (hasFile && FILE_TAGS.has(lower)) return

    seenLower.add(lower)
    items.push({
      key: `tag-${lower}`,
      label: tag,
      icon: inferTagIcon(lower),
    })
  }

  for (const tag of priorityTags) {
    pushTag(tag)
  }

  if (inputs.has('file') && items.length < maxItems) {
    hasFile = true
    const fileLabel = t('File')
    seenLower.add(fileLabel.toLowerCase())
    items.push({
      key: 'modality-file',
      label: fileLabel,
      icon: 'file',
    })
  }

  for (const tag of regularTags) {
    pushTag(tag)
  }

  return items.slice(0, maxItems)
}
