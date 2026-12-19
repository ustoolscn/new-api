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
import i18next from 'i18next'
import { useCallback, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { getCommonHeaders } from '@/lib/api'

import {
  getPlaygroundRunEventsUrl,
  startPlaygroundRun,
  stopPlaygroundRun,
  type StartPlaygroundRunPayload,
} from '../api'
import { ERROR_MESSAGES } from '../constants'
import { parseRequestErrorDetails } from '../lib'
import type { ChatConversation, Message } from '../types'

const STREAM_UPDATE_FLUSH_MS = 40
const MAX_SSE_RETRIES = 5

type RunTerminalStatus = 'completed' | 'failed' | 'cancelled'

interface UseChatHandlerOptions {
  activeConversationId: string | null
  activeRunId?: string
  isActiveRunRunning: boolean
  onRunStarted: (
    conversationId: string,
    runId: string,
    serverConversation?: ChatConversation
  ) => void
  onRunStartError: (
    conversationId: string,
    errorMessage: string,
    errorCode?: string
  ) => void
  onAuthoritativeMessage: (
    conversationId: string,
    message: Message,
    runStatus?: 'running' | RunTerminalStatus,
    runId?: string
  ) => void
  onStreamDelta: (
    conversationId: string,
    messageKey: string,
    chunks: { content: string; reasoning: string }
  ) => void
  onRunFinished: (
    conversationId: string,
    runId: string,
    status: RunTerminalStatus,
    finalMessage?: Message,
    errorMessage?: string
  ) => void
}

type PendingDeltaState = {
  conversationId: string
  messageKey: string
  content: string
  reasoning: string
}

function buildSSEHeaders(): Record<string, string> {
  const base = getCommonHeaders()
  const headers: Record<string, string> = {
    Accept: 'text/event-stream',
    'Accept-Language': i18next.resolvedLanguage || i18next.language || 'en',
  }
  if (base['New-Api-User']) {
    headers['New-Api-User'] = base['New-Api-User']
  }
  return headers
}

/**
 * Server-backed asynchronous chat handler.
 * - Submitting a message creates a detached server-side run that continues even
 *   if the user switches conversations, navigates away, refreshes, or closes the tab.
 * - Multiple conversations can run concurrently with zero cross-conversation locking.
 * - Maintains at most one active SSE subscription (for the currently viewed running chat)
 *   to avoid exhausting browser HTTP/1.1 connection limits.
 */
export function useChatHandler({
  activeConversationId,
  activeRunId,
  isActiveRunRunning,
  onRunStarted,
  onRunStartError,
  onAuthoritativeMessage,
  onStreamDelta,
  onRunFinished,
}: UseChatHandlerOptions) {
  const { t } = useTranslation()

  // Keep latest callbacks in refs so the SSE subscription never tears down unnecessarily.
  const callbacksRef = useRef({
    onRunStarted,
    onRunStartError,
    onAuthoritativeMessage,
    onStreamDelta,
    onRunFinished,
  })
  callbacksRef.current = {
    onRunStarted,
    onRunStartError,
    onAuthoritativeMessage,
    onStreamDelta,
    onRunFinished,
  }

  // Subscribe to the active conversation's live SSE stream when it is running.
  // Switching chats or unmounting ONLY aborts the local SSE reader — never the server run.
  useEffect(() => {
    if (!activeConversationId || !activeRunId || !isActiveRunRunning) {
      return
    }

    let cancelled = false
    const controller = new AbortController()
    let flushTimer: number | null = null
    let pending: PendingDeltaState | null = null

    const clearPending = () => {
      if (flushTimer !== null) {
        window.clearTimeout(flushTimer)
        flushTimer = null
      }
      pending = null
    }

    const flushPending = () => {
      if (flushTimer !== null) {
        window.clearTimeout(flushTimer)
        flushTimer = null
      }
      if (!pending || (!pending.content && !pending.reasoning)) {
        pending = null
        return
      }
      const batch = pending
      pending = null
      callbacksRef.current.onStreamDelta(
        batch.conversationId,
        batch.messageKey,
        {
          content: batch.content,
          reasoning: batch.reasoning,
        }
      )
    }

    const queueDelta = (
      conversationId: string,
      messageKey: string,
      type: 'reasoning' | 'content',
      chunk: string
    ) => {
      if (!chunk) return
      if (
        pending &&
        (pending.conversationId !== conversationId ||
          pending.messageKey !== messageKey)
      ) {
        flushPending()
      }
      if (!pending) {
        pending = {
          conversationId,
          messageKey,
          content: '',
          reasoning: '',
        }
      }
      pending[type] += chunk
      if (flushTimer === null) {
        flushTimer = window.setTimeout(flushPending, STREAM_UPDATE_FLUSH_MS)
      }
    }

    const connectLoop = async () => {
      let attempt = 0
      while (!cancelled && !controller.signal.aborted) {
        let receivedDone = false
        try {
          const res = await fetch(
            getPlaygroundRunEventsUrl(activeConversationId, activeRunId),
            {
              method: 'GET',
              credentials: 'include',
              headers: buildSSEHeaders(),
              signal: controller.signal,
            }
          )

          if (!res.ok) {
            if (res.status === 401 || res.status === 403 || res.status === 404) {
              return
            }
            throw new Error(`HTTP ${res.status}`)
          }

          const reader = res.body?.getReader()
          if (!reader) {
            throw new Error(ERROR_MESSAGES.STREAM_START_ERROR)
          }

          // Reset retry counter after successful stream handshake.
          attempt = 0

          const decoder = new TextDecoder('utf-8')
          let buffer = ''
          let eventName = 'message'
          let dataLines: string[] = []

          const dispatchEvent = () => {
            if (dataLines.length === 0) return
            const rawData = dataLines.join('\n').trim()
            const currentEvent = eventName || 'message'
            eventName = 'message'
            dataLines = []
            if (!rawData) return

            let parsed: Record<string, unknown>
            try {
              parsed = JSON.parse(rawData) as Record<string, unknown>
            } catch {
              return
            }

            if (currentEvent === 'delta') {
              const type = parsed.type === 'reasoning' ? 'reasoning' : 'content'
              const chunk = typeof parsed.chunk === 'string' ? parsed.chunk : ''
              const msgKey =
                typeof parsed.messageKey === 'string' ? parsed.messageKey : ''
              if (chunk && msgKey) {
                queueDelta(activeConversationId, msgKey, type, chunk)
              }
              return
            }

            if (currentEvent === 'message') {
              clearPending()
              const msg = parsed.message as Message | undefined
              const status = parsed.status as
                | 'running'
                | RunTerminalStatus
                | undefined
              if (msg) {
                callbacksRef.current.onAuthoritativeMessage(
                  activeConversationId,
                  msg,
                  status,
                  activeRunId
                )
              }
              return
            }

            if (currentEvent === 'done') {
              flushPending()
              receivedDone = true
              const status =
                (parsed.status as RunTerminalStatus | undefined) || 'completed'
              const finalMsg = parsed.message as Message | undefined
              const errMsg =
                typeof parsed.error === 'string' ? parsed.error : undefined
              callbacksRef.current.onRunFinished(
                activeConversationId,
                activeRunId,
                status,
                finalMsg,
                errMsg
              )
            }
          }

          try {
            while (!cancelled && !controller.signal.aborted) {
              const { value, done } = await reader.read()
              if (done) break
              buffer += decoder.decode(value, { stream: true })
              const lines = buffer.split(/\r?\n/)
              buffer = lines.pop() ?? ''

              for (const line of lines) {
                if (line === '') {
                  dispatchEvent()
                  continue
                }
                if (line.startsWith(':')) {
                  continue
                }
                if (line.startsWith('event:')) {
                  eventName = line.slice(6).trim()
                  continue
                }
                if (line.startsWith('data:')) {
                  dataLines.push(line.slice(5).trimStart())
                }
              }
            }
            if (buffer.trim() !== '') {
              if (buffer.startsWith('data:')) {
                dataLines.push(buffer.slice(5).trimStart())
              }
            }
            dispatchEvent()
          } finally {
            reader.releaseLock()
          }

          if (receivedDone || cancelled || controller.signal.aborted) {
            return
          }
        } catch {
          if (cancelled || controller.signal.aborted) {
            return
          }
        }

        // Stream ended unexpectedly before "done" — reconnect with short backoff.
        attempt += 1
        if (attempt > MAX_SSE_RETRIES) {
          return
        }
        const delayMs = Math.min(4000, 800 * attempt)
        await new Promise((resolve) => window.setTimeout(resolve, delayMs))
      }
    }

    void connectLoop()

    return () => {
      cancelled = true
      clearPending()
      controller.abort()
    }
  }, [activeConversationId, activeRunId, isActiveRunRunning])

  const startRun = useCallback(
    async (conversationId: string, payload: StartPlaygroundRunPayload) => {
      try {
        const result = await startPlaygroundRun(conversationId, payload)
        callbacksRef.current.onRunStarted(
          conversationId,
          result.runId,
          result.conversation
        )
      } catch (error: unknown) {
        const { errorCode, errorMessage } = parseRequestErrorDetails(error)
        const displayError =
          errorMessage || t(ERROR_MESSAGES.API_REQUEST_ERROR)
        toast.error(displayError)
        callbacksRef.current.onRunStartError(
          conversationId,
          displayError,
          errorCode
        )
      }
    },
    [t]
  )

  const stopRun = useCallback(
    async (conversationId: string, runId?: string) => {
      if (!runId) return
      try {
        const updated = await stopPlaygroundRun(conversationId, runId)
        const lastAssistant = updated?.messages
          ? [...updated.messages].reverse().find((m) => m.from === 'assistant')
          : undefined
        callbacksRef.current.onRunFinished(
          conversationId,
          runId,
          'cancelled',
          lastAssistant
        )
      } catch (error: unknown) {
        const { errorMessage } = parseRequestErrorDetails(error)
        toast.error(errorMessage || t('Request failed'))
      }
    },
    [t]
  )

  return {
    startRun,
    stopRun,
  }
}
