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
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { getCommonHeaders } from '@/lib/api'

import {
  generatePlaygroundImage,
  runPlaygroundWebSearch,
  sendChatCompletion,
  submitPlaygroundVideo,
} from '../api'
import { API_ENDPOINTS, ERROR_MESSAGES } from '../constants'
import {
  applyChatCompletionResponse,
  applyStreamingChunk,
  buildChatCompletionPayload,
  completeAssistantMessage,
  hasChatCompletionChoice,
  isAssistantMessageFinal,
  isAssistantMessagePending,
  isStreamDoneMessage,
  mergeToolCallAccumulator,
  parseRequestErrorDetails,
  parseStreamChunkDetails,
  parseStreamErrorDetails,
  updateAssistantMessageWithError,
  updateLastAssistantMessage,
} from '../lib'
import type {
  ChatCompletionMessage,
  ChatCompletionRequest,
  ChatMediaItem,
  ChatToolCall,
  ChatWebSearchCitation,
  ChatWebSearchTrace,
  Message,
  ParameterEnabled,
  PlaygroundConfig,
} from '../types'

interface UseChatHandlerOptions {
  config: PlaygroundConfig
  parameterEnabled: ParameterEnabled
  onMessageUpdate: (updater: (prev: Message[]) => Message[]) => void
}

const KNOWN_ERROR_MESSAGES = new Set<string>(Object.values(ERROR_MESSAGES))
const STREAM_UPDATE_FLUSH_MS = 45
const MAX_TOOL_ROUNDS = 3

type PendingStreamChunks = {
  content: string
  reasoning: string
}

type StreamRoundResult = {
  content: string
  reasoning: string
  toolCalls: ChatToolCall[]
  finishReason: string | null
}

function mergePendingStreamChunk(
  currentChunk: string,
  nextChunk: string
): string {
  if (!currentChunk || !nextChunk.startsWith(currentChunk)) {
    return currentChunk + nextChunk
  }
  return nextChunk
}

function mergeCitations(
  existing: ChatWebSearchCitation[],
  incoming: ChatWebSearchCitation[]
): ChatWebSearchCitation[] {
  if (!incoming.length) return existing
  const seen = new Set(existing.map((c) => c.url))
  const next = [...existing]
  for (const item of incoming) {
    if (!item.url || seen.has(item.url)) continue
    seen.add(item.url)
    next.push(item)
  }
  return next
}

function collectReferenceImages(messages: Message[]): string[] {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]
    if (msg.from === 'user' && msg.imageUrls && msg.imageUrls.length > 0) {
      return msg.imageUrls
    }
    if (msg.from === 'assistant' && msg.mediaItems?.length) {
      const doneImg = [...msg.mediaItems]
        .reverse()
        .find((m) => m.kind === 'image' && m.status === 'completed' && m.outputs.length > 0)
      if (doneImg) return doneImg.outputs
    }
    if (msg.from === 'assistant' && msg.generatedImages?.length) {
      return msg.generatedImages.map((g) => g.url)
    }
  }
  return []
}

function safeParseArgs(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw || '{}')
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

async function runStreamingRound(
  payload: ChatCompletionRequest,
  signal: AbortSignal,
  callbacks: {
    onChunk: (type: 'reasoning' | 'content', chunk: string) => void
    onCitations: (citations: ChatWebSearchCitation[]) => void
  }
): Promise<StreamRoundResult> {
  const res = await fetch(API_ENDPOINTS.CHAT_COMPLETIONS, {
    method: 'POST',
    headers: getCommonHeaders(),
    body: JSON.stringify(payload),
    signal,
  })

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    const { errorMessage, errorCode } = parseStreamErrorDetails(text)
    const err = new Error(errorMessage || `HTTP ${res.status}`) as Error & {
      errorCode?: string
      status?: number
    }
    err.errorCode = errorCode
    err.status = res.status
    throw err
  }

  const contentType = res.headers.get('content-type') || ''
  if (!contentType.includes('text/event-stream') && !res.body) {
    const text = await res.text()
    const json = JSON.parse(text)
    const msg = json?.choices?.[0]?.message
    const content = typeof msg?.content === 'string' ? msg.content : ''
    const reasoning =
      typeof msg?.reasoning_content === 'string' ? msg.reasoning_content : ''
    if (reasoning) callbacks.onChunk('reasoning', reasoning)
    if (content) callbacks.onChunk('content', content)
    return {
      content,
      reasoning,
      toolCalls: Array.isArray(msg?.tool_calls) ? msg.tool_calls : [],
      finishReason: json?.choices?.[0]?.finish_reason ?? 'stop',
    }
  }

  const reader = res.body?.getReader()
  if (!reader) {
    throw new Error(ERROR_MESSAGES.STREAM_START_ERROR)
  }

  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let content = ''
  let reasoning = ''
  let finishReason: string | null = null
  const toolAcc = new Map<number, ChatToolCall>()

  const processDataLine = (rawData: string) => {
    const trimmed = rawData.trim()
    if (!trimmed || isStreamDoneMessage(trimmed)) return
    const parsed = parseStreamChunkDetails(trimmed)
    for (const u of parsed.updates) {
      if (u.type === 'reasoning') reasoning += u.chunk
      if (u.type === 'content') content += u.chunk
      callbacks.onChunk(u.type, u.chunk)
    }
    if (parsed.toolCallDeltas.length > 0) {
      mergeToolCallAccumulator(toolAcc, parsed.toolCallDeltas)
    }
    if (parsed.citations.length > 0) {
      callbacks.onCitations(parsed.citations)
    }
    if (parsed.finishReason) {
      finishReason = parsed.finishReason
    }
  }

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() ?? ''

      for (const line of lines) {
        if (!line.startsWith('data:')) continue
        const dataStr = line.slice(5).trim()
        if (!dataStr) continue
        if (isStreamDoneMessage(dataStr)) {
          break
        }
        try {
          processDataLine(dataStr)
        } catch {
          // Ignore malformed keepalive fragments
        }
      }
    }
    if (buffer.startsWith('data:')) {
      const rest = buffer.slice(5).trim()
      if (rest && !isStreamDoneMessage(rest)) {
        try {
          processDataLine(rest)
        } catch {
          // ignore trailing partial
        }
      }
    }
  } finally {
    reader.releaseLock()
  }

  const toolCalls = [...toolAcc.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, tc]) => tc)
    .filter((tc) => Boolean(tc.function.name))

  return {
    content,
    reasoning,
    toolCalls,
    finishReason,
  }
}

/**
 * Hook for handling chat message sending, SSE streaming, and agentic skill
 * tool-calling (image generation, video generation, and live web search).
 */
export function useChatHandler({
  config,
  parameterEnabled,
  onMessageUpdate,
}: UseChatHandlerOptions) {
  const { t } = useTranslation()
  const [isGenerating, setIsGenerating] = useState(false)
  const abortControllerRef = useRef<AbortController | null>(null)
  const requestIdRef = useRef(0)
  const pendingStreamChunksRef = useRef<PendingStreamChunks>({
    content: '',
    reasoning: '',
  })
  const streamFlushTimerRef = useRef<number | null>(null)

  const flushStreamUpdates = useCallback(() => {
    if (streamFlushTimerRef.current !== null) {
      window.clearTimeout(streamFlushTimerRef.current)
      streamFlushTimerRef.current = null
    }

    const pendingChunks = pendingStreamChunksRef.current
    if (!pendingChunks.reasoning && !pendingChunks.content) {
      return
    }

    pendingStreamChunksRef.current = { content: '', reasoning: '' }
    onMessageUpdate((prev) =>
      updateLastAssistantMessage(prev, (message) => {
        let updatedMessage = message

        if (pendingChunks.reasoning) {
          updatedMessage = applyStreamingChunk(
            updatedMessage,
            'reasoning',
            pendingChunks.reasoning
          )
        }

        if (pendingChunks.content) {
          updatedMessage = applyStreamingChunk(
            updatedMessage,
            'content',
            pendingChunks.content
          )
        }

        return updatedMessage
      })
    )
  }, [onMessageUpdate])

  const scheduleStreamFlush = useCallback(() => {
    if (streamFlushTimerRef.current !== null) {
      return
    }
    streamFlushTimerRef.current = window.setTimeout(
      flushStreamUpdates,
      STREAM_UPDATE_FLUSH_MS
    )
  }, [flushStreamUpdates])

  useEffect(
    () => () => {
      if (streamFlushTimerRef.current !== null) {
        window.clearTimeout(streamFlushTimerRef.current)
      }
      abortControllerRef.current?.abort()
    },
    []
  )

  const getDisplayError = useCallback(
    (error: string) => {
      if (KNOWN_ERROR_MESSAGES.has(error)) {
        return t(error)
      }
      const connectionClosedSuffix = `: ${ERROR_MESSAGES.CONNECTION_CLOSED}`
      if (error.endsWith(connectionClosedSuffix)) {
        return `${error.slice(0, -ERROR_MESSAGES.CONNECTION_CLOSED.length)}${t(
          ERROR_MESSAGES.CONNECTION_CLOSED
        )}`
      }
      return error
    },
    [t]
  )

  const patchAssistant = useCallback(
    (requestId: number, patcher: (msg: Message) => Message) => {
      if (requestIdRef.current !== requestId) return
      onMessageUpdate((prev) => updateLastAssistantMessage(prev, patcher))
    },
    [onMessageUpdate]
  )

  const executeSkillToolCall = useCallback(
    async (
      requestId: number,
      call: ChatToolCall,
      baseMessages: Message[],
      signal: AbortSignal
    ): Promise<Record<string, unknown>> => {
      const args = safeParseArgs(call.function.arguments)
      const name = call.function.name
      const skills = config.skills

      if (name === 'web_search') {
        const query = String(args.query || '').trim()
        if (!query) {
          return { error: 'query is required' }
        }
        const searchCallId = call.id || nanoid(8)
        patchAssistant(requestId, (msg) => {
          const prevTrace: ChatWebSearchTrace = msg.webSearch ?? {
            calls: [],
            citations: [],
          }
          return {
            ...msg,
            activeToolHint: t('Searching the web...'),
            webSearch: {
              ...prevTrace,
              calls: [
                ...prevTrace.calls,
                { id: searchCallId, query, status: 'searching' },
              ],
            },
          }
        })

        try {
          const res = await runPlaygroundWebSearch(query, 5, signal)
          patchAssistant(requestId, (msg) => {
            const prevTrace: ChatWebSearchTrace = msg.webSearch ?? {
              calls: [],
              citations: [],
            }
            return {
              ...msg,
              activeToolHint: undefined,
              webSearch: {
                calls: prevTrace.calls.map((c) =>
                  c.id === searchCallId
                    ? { ...c, status: 'completed', provider: res.provider }
                    : c
                ),
                citations: mergeCitations(prevTrace.citations, res.results),
              },
            }
          })
          return {
            query: res.query,
            provider: res.provider,
            results: res.results.map((r, i) => ({
              index: i + 1,
              title: r.title,
              url: r.url,
              domain: r.domain,
              snippet: r.snippet,
            })),
          }
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : t('Web search failed')
          patchAssistant(requestId, (msg) => {
            const prevTrace: ChatWebSearchTrace = msg.webSearch ?? {
              calls: [],
              citations: [],
            }
            return {
              ...msg,
              activeToolHint: undefined,
              webSearch: {
                ...prevTrace,
                calls: prevTrace.calls.map((c) =>
                  c.id === searchCallId
                    ? { ...c, status: 'failed', error: errMsg }
                    : c
                ),
              },
            }
          })
          return { error: errMsg }
        }
      }

      if (name === 'generate_image') {
        const imageSkill = skills?.image
        if (!imageSkill?.model) {
          return { error: 'Image generation skill is not enabled' }
        }
        const prompt = String(args.prompt || '').trim()
        if (!prompt) {
          return { error: 'prompt is required' }
        }
        const size = typeof args.size === 'string' ? args.size : '1024x1024'
        const useRef = Boolean(args.reference_image)
        const refImages = useRef ? collectReferenceImages(baseMessages) : []

        const mediaId = `img_${nanoid(10)}`
        const startedAt = Date.now()
        const initialItem: ChatMediaItem = {
          id: mediaId,
          kind: 'image',
          model: imageSkill.model,
          group: imageSkill.group || config.group,
          prompt,
          status: 'generating',
          size,
          outputs: [],
          createdAt: startedAt,
        }

        patchAssistant(requestId, (msg) => ({
          ...msg,
          activeToolHint: t('Generating image with {{model}}...', {
            model: imageSkill.model,
          }),
          mediaItems: [...(msg.mediaItems ?? []), initialItem],
        }))

        try {
          const images = await generatePlaygroundImage(
            {
              model: imageSkill.model,
              group: imageSkill.group || config.group,
              prompt,
              size,
              n: 1,
              referenceImages: refImages.length > 0 ? refImages : undefined,
            },
            signal
          )
          const elapsedMs = Date.now() - startedAt
          patchAssistant(requestId, (msg) => ({
            ...msg,
            activeToolHint: undefined,
            mediaItems: (msg.mediaItems ?? []).map((item) =>
              item.id === mediaId
                ? {
                    ...item,
                    status: 'completed',
                    outputs: images.map((i) => i.url),
                    elapsedMs,
                  }
                : item
            ),
          }))
          return {
            id: mediaId,
            kind: 'image',
            model: imageSkill.model,
            status: 'completed',
            count: images.length,
            message:
              'Image has been generated and rendered in the chat card. Summarize briefly without inventing URLs.',
          }
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : t('Generation failed')
          patchAssistant(requestId, (msg) => ({
            ...msg,
            activeToolHint: undefined,
            mediaItems: (msg.mediaItems ?? []).map((item) =>
              item.id === mediaId
                ? {
                    ...item,
                    status: 'failed',
                    error: errMsg,
                    elapsedMs: Date.now() - startedAt,
                  }
                : item
            ),
          }))
          return { status: 'failed', error: errMsg }
        }
      }

      if (name === 'generate_video') {
        const videoSkill = skills?.video
        if (!videoSkill?.model) {
          return { error: 'Video generation skill is not enabled' }
        }
        const prompt = String(args.prompt || '').trim()
        if (!prompt) {
          return { error: 'prompt is required' }
        }
        const seconds =
          typeof args.seconds === 'number' && args.seconds > 0
            ? args.seconds
            : 5
        const size = typeof args.size === 'string' ? args.size : undefined
        const useRef = Boolean(args.reference_image)
        const refImages = useRef ? collectReferenceImages(baseMessages) : []

        const mediaId = `vid_${nanoid(10)}`
        const startedAt = Date.now()
        const initialItem: ChatMediaItem = {
          id: mediaId,
          kind: 'video',
          model: videoSkill.model,
          group: videoSkill.group || config.group,
          prompt,
          status: 'generating',
          seconds,
          size,
          outputs: [],
          createdAt: startedAt,
        }

        patchAssistant(requestId, (msg) => ({
          ...msg,
          activeToolHint: t('Submitting video to {{model}}...', {
            model: videoSkill.model,
          }),
          mediaItems: [...(msg.mediaItems ?? []), initialItem],
        }))

        try {
          const submitted = await submitPlaygroundVideo(
            {
              model: videoSkill.model,
              group: videoSkill.group || config.group,
              prompt,
              seconds,
              size,
              inputReference: refImages[0],
            },
            signal
          )
          const elapsedMs = Date.now() - startedAt
          patchAssistant(requestId, (msg) => ({
            ...msg,
            activeToolHint: undefined,
            mediaItems: (msg.mediaItems ?? []).map((item) =>
              item.id === mediaId
                ? {
                    ...item,
                    taskId: submitted.taskId || undefined,
                    status: submitted.status,
                    progress: submitted.progress,
                    outputs: submitted.videoUrl ? [submitted.videoUrl] : [],
                    error: submitted.error,
                    seconds: submitted.seconds ?? item.seconds,
                    size: submitted.size ?? item.size,
                    elapsedMs:
                      submitted.status === 'completed' ? elapsedMs : undefined,
                  }
                : item
            ),
          }))
          return {
            id: mediaId,
            task_id: submitted.taskId,
            kind: 'video',
            model: videoSkill.model,
            status: submitted.status,
            message:
              submitted.status === 'completed'
                ? 'Video is ready and displayed in the chat card.'
                : 'Video task has been submitted and the chat card is polling automatically until ready. Inform the user briefly and do not resubmit.',
          }
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : t('Generation failed')
          patchAssistant(requestId, (msg) => ({
            ...msg,
            activeToolHint: undefined,
            mediaItems: (msg.mediaItems ?? []).map((item) =>
              item.id === mediaId
                ? {
                    ...item,
                    status: 'failed',
                    error: errMsg,
                    elapsedMs: Date.now() - startedAt,
                  }
                : item
            ),
          }))
          return { status: 'failed', error: errMsg }
        }
      }

      return { error: `Unknown tool: ${name}` }
    },
    [config.group, config.skills, patchAssistant, t]
  )

  // Send streaming chat completion with multi-round agentic skill tool loop
  const sendStreamingChat = useCallback(
    async (messages: Message[]) => {
      const requestId = requestIdRef.current + 1
      requestIdRef.current = requestId
      abortControllerRef.current?.abort()
      const controller = new AbortController()
      abortControllerRef.current = controller
      pendingStreamChunksRef.current = { content: '', reasoning: '' }
      setIsGenerating(true)

      try {
        const extraMessages: ChatCompletionMessage[] = []
        let mediaCallsExecuted = 0

        for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
          if (controller.signal.aborted || requestIdRef.current !== requestId) {
            return
          }

          const payload = buildChatCompletionPayload(
            messages,
            { ...config, stream: true },
            parameterEnabled,
            {
              extraMessages,
              disableTools: round >= MAX_TOOL_ROUNDS - 1,
              disableMediaTools: mediaCallsExecuted >= 2,
            }
          )

          const roundResult = await runStreamingRound(
            payload,
            controller.signal,
            {
              onChunk: (type, chunk) => {
                if (requestIdRef.current !== requestId) return
                pendingStreamChunksRef.current[type] = mergePendingStreamChunk(
                  pendingStreamChunksRef.current[type],
                  chunk
                )
                scheduleStreamFlush()
              },
              onCitations: (incoming) => {
                if (requestIdRef.current !== requestId) return
                patchAssistant(requestId, (msg) => {
                  const prevTrace: ChatWebSearchTrace = msg.webSearch ?? {
                    calls: [],
                    citations: [],
                  }
                  return {
                    ...msg,
                    webSearch: {
                      ...prevTrace,
                      citations: mergeCitations(prevTrace.citations, incoming),
                    },
                  }
                })
              },
            }
          )

          flushStreamUpdates()

          if (controller.signal.aborted || requestIdRef.current !== requestId) {
            return
          }

          if (roundResult.toolCalls.length === 0) {
            break
          }

          // Append assistant tool_calls turn and execute each skill tool
          extraMessages.push({
            role: 'assistant',
            content: roundResult.content || null,
            tool_calls: roundResult.toolCalls,
          })

          for (const call of roundResult.toolCalls) {
            if (controller.signal.aborted || requestIdRef.current !== requestId) {
              return
            }
            if (
              call.function.name === 'generate_image' ||
              call.function.name === 'generate_video'
            ) {
              mediaCallsExecuted++
            }
            const toolOutput = await executeSkillToolCall(
              requestId,
              call,
              messages,
              controller.signal
            )
            extraMessages.push({
              role: 'tool',
              tool_call_id: call.id,
              name: call.function.name,
              content: JSON.stringify(toolOutput),
            })
          }

          // Separate pre-tool narration from final answer cleanly if text existed
          if (roundResult.content.trim()) {
            pendingStreamChunksRef.current.content += '\n\n'
            flushStreamUpdates()
          }
        }

        if (requestIdRef.current === requestId) {
          onMessageUpdate((prev) =>
            updateLastAssistantMessage(prev, (message) =>
              isAssistantMessageFinal(message)
                ? { ...message, activeToolHint: undefined }
                : { ...completeAssistantMessage(message), activeToolHint: undefined }
            )
          )
        }
      } catch (error: unknown) {
        flushStreamUpdates()
        if (controller.signal.aborted || requestIdRef.current !== requestId) {
          return
        }
        const errObj = error as Error & { errorCode?: string }
        const displayError = getDisplayError(
          errObj?.message || ERROR_MESSAGES.API_REQUEST_ERROR
        )
        toast.error(displayError)
        const errorTitle = t(ERROR_MESSAGES.API_REQUEST_ERROR)
        onMessageUpdate((prev) =>
          updateAssistantMessageWithError(
            prev,
            displayError,
            errObj?.errorCode,
            errorTitle
          )
        )
      } finally {
        if (requestIdRef.current === requestId) {
          abortControllerRef.current = null
          setIsGenerating(false)
        }
      }
    },
    [
      config,
      parameterEnabled,
      executeSkillToolCall,
      flushStreamUpdates,
      getDisplayError,
      onMessageUpdate,
      patchAssistant,
      scheduleStreamFlush,
      t,
    ]
  )

  // Non-streaming fallback
  const sendNonStreamingChat = useCallback(
    async (messages: Message[]) => {
      const payload = buildChatCompletionPayload(
        messages,
        config,
        parameterEnabled
      )
      const requestId = requestIdRef.current + 1
      requestIdRef.current = requestId

      const abortController = new AbortController()
      abortControllerRef.current = abortController
      setIsGenerating(true)

      try {
        const response = await sendChatCompletion(
          payload,
          abortController.signal
        )
        if (abortController.signal.aborted || requestIdRef.current !== requestId) {
          return
        }
        if (!hasChatCompletionChoice(response)) {
          const displayError = getDisplayError(ERROR_MESSAGES.API_REQUEST_ERROR)
          toast.error(displayError)
          onMessageUpdate((prev) =>
            updateAssistantMessageWithError(prev, displayError)
          )
          return
        }
        onMessageUpdate((prev) =>
          updateLastAssistantMessage(
            prev,
            (message) => applyChatCompletionResponse(message, response) ?? message
          )
        )
      } catch (error: unknown) {
        if (abortController.signal.aborted || requestIdRef.current !== requestId) {
          return
        }
        const { errorCode, errorMessage } = parseRequestErrorDetails(error)
        const displayError = getDisplayError(errorMessage)
        toast.error(displayError)
        onMessageUpdate((prev) =>
          updateAssistantMessageWithError(prev, displayError, errorCode)
        )
      } finally {
        if (requestIdRef.current === requestId) {
          abortControllerRef.current = null
          setIsGenerating(false)
        }
      }
    },
    [config, parameterEnabled, getDisplayError, onMessageUpdate]
  )

  const sendChat = useCallback(
    (messages: Message[]) => {
      if (config.stream) {
        void sendStreamingChat(messages)
      } else {
        void sendNonStreamingChat(messages)
      }
    },
    [config.stream, sendStreamingChat, sendNonStreamingChat]
  )

  const stopGeneration = useCallback(() => {
    const nextRequestId = requestIdRef.current + 1
    requestIdRef.current = nextRequestId
    flushStreamUpdates()
    abortControllerRef.current?.abort()
    abortControllerRef.current = null
    setIsGenerating(false)

    onMessageUpdate((prev) => {
      if (requestIdRef.current !== nextRequestId) {
        return prev
      }
      return updateLastAssistantMessage(prev, (message) =>
        isAssistantMessagePending(message)
          ? { ...completeAssistantMessage(message), activeToolHint: undefined }
          : { ...message, activeToolHint: undefined }
      )
    })
  }, [flushStreamUpdates, onMessageUpdate])

  return {
    sendChat,
    stopGeneration,
    isGenerating,
  }
}
