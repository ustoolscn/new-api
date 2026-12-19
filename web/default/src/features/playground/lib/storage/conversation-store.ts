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
import { nanoid } from 'nanoid'

import { DEFAULT_GROUP, STORAGE_KEYS } from '../../constants'
import type {
  ChatConversation,
  ChatSkillsConfig,
  Message,
  ModelCapabilityMeta,
  ReasoningEffort,
} from '../../types'
import { sanitizeMessagesOnLoad } from '../message/message-streaming-utils'
import { getMessageContent } from '../message/message-utils'
import { loadMessages } from './storage'

export const MAX_CONVERSATIONS = 50
const MAX_CONVERSATIONS_STORAGE_BYTES = 3_500_000

const IMAGE_MODEL_PATTERN =
  /(dall-e|gpt-image|imagen|flux|midjourney|mj[-_]|sdxl|stable-diffusion|seedream|grok.*image|qwen-image|gemini.*image|banana|cogview|kolors|ideogram|recraft|wanx)/i

const VIDEO_MODEL_PATTERN =
  /(sora|veo|kling|seedance|jimeng|vidu|hailuo|minimax-video|runway|luma|pika|wan2|wan-video|cogvideo|gen-3|gen-4|video-01|pixverse|grok.*video)/i

export function isLikelyImageModel(
  modelName: string,
  meta?: ModelCapabilityMeta
): boolean {
  if (meta?.modelType) {
    return meta.modelType === 'image'
  }
  if (meta?.outputModalities?.length) {
    return (
      meta.outputModalities.includes('image') &&
      !meta.outputModalities.includes('text')
    )
  }
  return IMAGE_MODEL_PATTERN.test(modelName)
}

export function isLikelyVideoModel(
  modelName: string,
  meta?: ModelCapabilityMeta
): boolean {
  if (meta?.modelType) {
    return meta.modelType === 'video'
  }
  if (meta?.outputModalities?.length) {
    return meta.outputModalities.includes('video')
  }
  return VIDEO_MODEL_PATTERN.test(modelName)
}

export function isMediaOnlyModel(
  modelName: string,
  meta?: ModelCapabilityMeta
): boolean {
  return (
    isLikelyImageModel(modelName, meta) || isLikelyVideoModel(modelName, meta)
  )
}

export function deriveConversationTitle(
  messages: Message[],
  fallbackTitle: string
): string {
  const firstUser = messages.find((m) => m.from === 'user')
  if (!firstUser) return fallbackTitle
  const raw = getMessageContent(firstUser).replace(/\s+/g, ' ').trim()
  if (!raw) {
    return firstUser.imageUrls?.length ? `${fallbackTitle} (Image)` : fallbackTitle
  }
  return raw.length > 36 ? `${raw.slice(0, 36)}…` : raw
}

export function createConversationRecord(params: {
  group?: string
  model?: string
  title?: string
  systemPrompt?: string
  reasoningEffort?: ReasoningEffort
  skills?: ChatSkillsConfig
  messages?: Message[]
}): ChatConversation {
  const now = Date.now()
  return {
    id: nanoid(12),
    title: params.title ?? '',
    group: params.group ?? DEFAULT_GROUP,
    model: params.model ?? '',
    systemPrompt: params.systemPrompt ?? '',
    reasoningEffort: params.reasoningEffort ?? '',
    skills: params.skills,
    pinned: false,
    createdAt: now,
    updatedAt: now,
    messages: params.messages ?? [],
  }
}

export function sortConversations(list: ChatConversation[]): ChatConversation[] {
  return [...list].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) {
      return a.pinned ? -1 : 1
    }
    return b.updatedAt - a.updatedAt
  })
}

export function loadConversations(): ChatConversation[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.CONVERSATIONS)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        return sortConversations(
          parsed
            .filter(
              (item): item is ChatConversation =>
                Boolean(item) &&
                typeof item === 'object' &&
                typeof item.id === 'string' &&
                Array.isArray(item.messages)
            )
            .slice(0, MAX_CONVERSATIONS)
            .map((conv) => ({
              ...conv,
              messages: sanitizeMessagesOnLoad(conv.messages),
            }))
        )
      }
    }

    // One-time seamless migration from legacy single-session storage
    const legacy = loadMessages()
    if (legacy && legacy.length > 0) {
      const migrated = createConversationRecord({
        title: deriveConversationTitle(legacy, 'Previous chat'),
        messages: legacy,
      })
      saveConversations([migrated])
      return [migrated]
    }
  } catch {
    // Ignore corrupt storage
  }
  return []
}

function compactConversationsForQuota(
  list: ChatConversation[]
): ChatConversation[] {
  const trimmed = sortConversations(list).slice(0, MAX_CONVERSATIONS)
  let serialized = JSON.stringify(trimmed)
  if (serialized.length <= MAX_CONVERSATIONS_STORAGE_BYTES) {
    return trimmed
  }

  // Strip inline base64 data URLs from older non-pinned conversations first
  const stripped = trimmed.map((conv, index) => {
    if (index === 0) return conv
    return {
      ...conv,
      messages: conv.messages.map((msg) => ({
        ...msg,
        imageUrls: msg.imageUrls?.filter((u) => !u.startsWith('data:')),
        generatedImages: msg.generatedImages?.filter(
          (g) => !g.url.startsWith('data:')
        ),
      })),
    }
  })
  serialized = JSON.stringify(stripped)
  if (serialized.length <= MAX_CONVERSATIONS_STORAGE_BYTES) {
    return stripped
  }

  // Drop oldest unpinned sessions until under storage budget
  const next = [...stripped]
  while (
    next.length > 1 &&
    JSON.stringify(next).length > MAX_CONVERSATIONS_STORAGE_BYTES
  ) {
    next.pop()
  }
  return next
}

export function saveConversations(list: ChatConversation[]): number {
  try {
    const safe = compactConversationsForQuota(list)
    const serialized = JSON.stringify(safe)
    localStorage.setItem(STORAGE_KEYS.CONVERSATIONS, serialized)
    return serialized.length
  } catch {
    return 0
  }
}

export function getConversationsStorageBytes(): number {
  try {
    return localStorage.getItem(STORAGE_KEYS.CONVERSATIONS)?.length ?? 0
  } catch {
    return 0
  }
}

export function loadActiveConversationId(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEYS.ACTIVE_CONVERSATION) || null
  } catch {
    return null
  }
}

export function saveActiveConversationId(id: string | null): void {
  try {
    if (id) {
      localStorage.setItem(STORAGE_KEYS.ACTIVE_CONVERSATION, id)
    } else {
      localStorage.removeItem(STORAGE_KEYS.ACTIVE_CONVERSATION)
    }
  } catch {
    // Ignore storage errors
  }
}

/**
 * Rough token estimation for client-side context indicator (handles CJK & Latin + images).
 */
export function estimateTextTokens(text: string): number {
  if (!text) return 0
  let cjk = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code >= 0x4e00 && code <= 0x9fff) cjk++
  }
  const nonCjk = text.length - cjk
  return Math.ceil(cjk * 1.15 + nonCjk / 3.8)
}

export function estimateConversationTokens(
  messages: Message[],
  systemPrompt?: string
): {
  total: number
  system: number
  history: number
  images: number
} {
  const system = estimateTextTokens(systemPrompt ?? '')
  let history = 0
  let images = 0
  for (const m of messages) {
    history += 6 + estimateTextTokens(getMessageContent(m))
    if (m.imageUrls?.length) {
      images += m.imageUrls.length * 1024
    }
  }
  return {
    total: system + history + images,
    system,
    history,
    images,
  }
}

export function guessModelContextWindow(modelName: string): number {
  const lower = modelName.toLowerCase()
  if (/gemini-2|gemini-1\.5|gemini-3|gemini-4/.test(lower)) return 1_000_000
  if (/claude-(3|4|sonnet|opus|haiku)/.test(lower)) return 200_000
  if (/gpt-5|gpt-4\.1|o3|o4/.test(lower)) return 200_000
  if (/gpt-4o|gpt-4-turbo|o1|deepseek|qwen|glm-4|kimi|moonshot/.test(lower))
    return 128_000
  return 128_000
}

export function exportConversationToMarkdown(
  conversation: Pick<ChatConversation, 'title' | 'model' | 'group' | 'systemPrompt' | 'messages'>
): string {
  const lines: string[] = [
    `# ${conversation.title || 'Chat Export'}`,
    '',
    `- **Model**: \`${conversation.model || '-'}\``,
    `- **Group**: \`${conversation.group || '-'}\``,
    `- **Exported**: ${new Date().toLocaleString()}`,
    '',
  ]

  if (conversation.systemPrompt?.trim()) {
    lines.push('## System Prompt', '', conversation.systemPrompt.trim(), '')
  }

  lines.push('---', '')
  for (const msg of conversation.messages) {
    const roleLabel = msg.from === 'user' ? 'User' : msg.model || 'Assistant'
    lines.push(`### ${roleLabel}`, '')
    if (msg.reasoning?.content?.trim()) {
      lines.push(
        '<details>',
        '<summary>Thinking Process</summary>',
        '',
        msg.reasoning.content.trim(),
        '',
        '</details>',
        ''
      )
    }
    const content = getMessageContent(msg).trim()
    if (content) {
      lines.push(content, '')
    }
    if (msg.imageUrls?.length) {
      msg.imageUrls.forEach((url, idx) => {
        lines.push(`![Attachment ${idx + 1}](${url})`, '')
      })
    }
    if (msg.generatedImages?.length) {
      msg.generatedImages.forEach((img, idx) => {
        lines.push(`![Generated Image ${idx + 1}](${img.url})`, '')
      })
    }
  }
  return lines.join('\n')
}
