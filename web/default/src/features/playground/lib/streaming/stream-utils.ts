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
import { ERROR_MESSAGES } from '../../constants'
import type {
  ChatCompletionChunk,
  ChatToolCall,
  ChatWebSearchCitation,
} from '../../types'

const STREAM_DONE_MESSAGE = '[DONE]'
const STREAM_CLOSED_READY_STATE = 2

export type StreamUpdateType = 'reasoning' | 'content'

export type StreamMessageUpdate = {
  type: StreamUpdateType
  chunk: string
}

export interface ParsedStreamChunkDetails {
  updates: StreamMessageUpdate[]
  toolCallDeltas: Array<{
    index: number
    id?: string
    name?: string
    argumentsChunk?: string
  }>
  citations: ChatWebSearchCitation[]
  finishReason: string | null
}

type StreamErrorPayload = {
  error?: {
    code?: string
    message?: string
  }
}

export type StreamErrorDetails = {
  errorCode?: string
  errorMessage: string
}

export function parseStreamErrorDetails(data?: string): StreamErrorDetails {
  const fallbackMessage = data || ERROR_MESSAGES.API_REQUEST_ERROR

  if (!data) {
    return { errorMessage: fallbackMessage }
  }

  try {
    const parsed = JSON.parse(data) as StreamErrorPayload

    if (!parsed?.error) {
      return { errorMessage: fallbackMessage }
    }

    return {
      errorCode: parsed.error.code || undefined,
      errorMessage: parsed.error.message || fallbackMessage,
    }
  } catch {
    return { errorMessage: fallbackMessage }
  }
}

export function parseStreamChunkDetails(data: string): ParsedStreamChunkDetails {
  const chunk = JSON.parse(data) as ChatCompletionChunk
  const choice = chunk.choices?.[0]
  const delta = choice?.delta
  const updates: StreamMessageUpdate[] = []
  const toolCallDeltas: ParsedStreamChunkDetails['toolCallDeltas'] = []
  const citations: ChatWebSearchCitation[] = []

  if (delta?.reasoning_content) {
    updates.push({ type: 'reasoning', chunk: delta.reasoning_content })
  }

  if (delta?.content) {
    updates.push({ type: 'content', chunk: delta.content })
  }

  if (Array.isArray(delta?.tool_calls)) {
    for (const tc of delta.tool_calls) {
      toolCallDeltas.push({
        index: typeof tc.index === 'number' ? tc.index : 0,
        id: tc.id,
        name: tc.function?.name,
        argumentsChunk: tc.function?.arguments,
      })
    }
  }

  if (Array.isArray(delta?.annotations)) {
    for (const ann of delta.annotations) {
      const url = ann?.url_citation?.url
      if (url) {
        citations.push({
          url,
          title: ann.url_citation?.title || url,
        })
      }
    }
  }

  if (Array.isArray(chunk.citations)) {
    for (const url of chunk.citations) {
      if (typeof url === 'string' && url.startsWith('http')) {
        citations.push({ url, title: url })
      }
    }
  }

  return {
    updates,
    toolCallDeltas,
    citations,
    finishReason: choice?.finish_reason ?? null,
  }
}

export function parseStreamMessageUpdates(data: string): StreamMessageUpdate[] {
  return parseStreamChunkDetails(data).updates
}

export function mergeToolCallAccumulator(
  acc: Map<number, ChatToolCall>,
  deltas: ParsedStreamChunkDetails['toolCallDeltas']
): void {
  for (const d of deltas) {
    const existing = acc.get(d.index) ?? {
      id: d.id || `call_${d.index}_${Date.now()}`,
      type: 'function' as const,
      function: {
        name: '',
        arguments: '',
      },
    }
    if (d.id) existing.id = d.id
    if (d.name) existing.function.name += d.name
    if (d.argumentsChunk) existing.function.arguments += d.argumentsChunk
    acc.set(d.index, existing)
  }
}

export function isStreamDoneMessage(data: string): boolean {
  return data === STREAM_DONE_MESSAGE
}

export function isStreamClosedReadyState(readyState?: number): boolean {
  return readyState === STREAM_CLOSED_READY_STATE
}

export function getStreamReadyStateError(
  eventReadyState: number | undefined,
  source: unknown
): string | null {
  const status = (source as { status?: number }).status

  if (
    eventReadyState !== undefined &&
    eventReadyState >= STREAM_CLOSED_READY_STATE &&
    status !== undefined &&
    status !== 200
  ) {
    return `HTTP ${status}: ${ERROR_MESSAGES.CONNECTION_CLOSED}`
  }

  return null
}
