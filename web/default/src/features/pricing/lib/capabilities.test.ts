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
import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { TFunction } from 'i18next'

import type { PricingModel } from '../types'
import {
  extractCapabilityBadges,
  formatContextLength,
  resolveModelCategory,
} from './capabilities'

const zhMap: Record<string, string> = {
  Context: '上下文',
  'Context Window': '上下文窗口',
  'Max output': '最大输出',
  Vision: '视觉',
  Video: '视频',
  Audio: '音频',
  File: '文件',
  'Image Generation': '图片生成',
}

const t = ((key: string) => zhMap[key] ?? key) as unknown as TFunction

function makeModel(overrides: Partial<PricingModel>): PricingModel {
  return {
    id: 1,
    model_name: 'test-model',
    quota_type: 0,
    model_ratio: 1,
    completion_ratio: 1,
    enable_groups: ['default'],
    ...overrides,
  }
}

test('formats binary and decimal context lengths cleanly', () => {
  assert.equal(formatContextLength(1048576), '1M')
  assert.equal(formatContextLength(262144), '256K')
  assert.equal(formatContextLength(400000), '400K')
  assert.equal(formatContextLength(8192), '8K')
  assert.equal(formatContextLength(undefined), null)
})

test('deduplicates context and modality tags against structured metadata', () => {
  const model = makeModel({
    model_name: 'gemini-4-argon',
    model_type: 'llm',
    context_length: 1048576,
    max_output_tokens: 943718,
    input_modalities: ['text', 'image', 'audio', 'video', 'file'],
    output_modalities: ['text'],
    tags: '1M,视觉,音频,视频,推理,工具调用',
  })
  const badges = extractCapabilityBadges(model, t, { maxItems: 6 })
  assert.deepEqual(
    badges.map((b) => b.label),
    ['1M 上下文', '视觉', '视频', '音频', '推理', '工具调用']
  )
})

test('gracefully surfaces curated tags when modalities are absent', () => {
  const imageModel = makeModel({
    model_name: 'doubao-seedream-5.0-lite',
    model_type: 'image',
    tags: '生图模型,生图旗舰',
  })
  assert.equal(resolveModelCategory(imageModel), 'image')
  assert.deepEqual(
    extractCapabilityBadges(imageModel, t).map((b) => b.label),
    ['生图旗舰']
  )
})

test('infers category when explicit model_type is omitted', () => {
  assert.equal(
    resolveModelCategory(makeModel({ billing_mode: 'video_seconds' })),
    'video'
  )
  assert.equal(
    resolveModelCategory(
      makeModel({ supported_endpoint_types: ['image-generation'] })
    ),
    'image'
  )
  assert.equal(
    resolveModelCategory(
      makeModel({ supported_endpoint_types: ['embeddings'] })
    ),
    'embedding'
  )
})
