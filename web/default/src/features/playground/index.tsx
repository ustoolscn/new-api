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
import { useQuery } from '@tanstack/react-query'
import {
  Download,
  History,
  Loader2,
  MessageSquarePlus,
  PanelLeft,
  Pencil,
} from 'lucide-react'
import { nanoid } from 'nanoid'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { GroupBadge } from '@/components/group-badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

import {
  deletePlaygroundConversation,
  getPlaygroundConversation,
  getPlaygroundModelCapabilities,
  importPlaygroundConversations,
  listPlaygroundConversations,
  sendChatCompletion,
  updatePlaygroundConversation,
} from './api'
import { ChatSidebar } from './components/chat/chat-sidebar'
import { PlaygroundChat } from './components/chat/playground-chat'
import {
  PlaygroundInput,
  type PendingReferenceImage,
} from './components/input/playground-input'
import { SystemPromptPopover } from './components/input/system-prompt-popover'
import {
  ERROR_MESSAGES,
  MESSAGE_ROLES,
  MESSAGE_STATUS,
  STORAGE_KEYS,
} from './constants'
import {
  useChatHandler,
  usePlaygroundConversation,
  usePlaygroundOptions,
  usePlaygroundState,
} from './hooks'
import {
  applyMessageStateUpdate,
  applyStreamingChunk,
  buildChatCompletionPayload,
  createConversationRecord,
  createMessageVersion,
  createUserMessage,
  deriveConversationTitle,
  exportConversationToMarkdown,
  loadActiveConversationId,
  loadConversations,
  saveActiveConversationId,
  sortConversations,
  updateAssistantMessageWithError,
  type MessageStateUpdater,
} from './lib'
import type {
  ChatConversation,
  ChatMediaItem,
  ChatSkillsConfig,
  Message,
  ReasoningEffort,
} from './types'

interface PlaygroundProps {
  initialModel?: string
}

const BACKGROUND_POLL_INTERVAL_MS = 2500

function replaceOrAppendMessage(
  messages: Message[],
  nextMsg: Message
): Message[] {
  const idx = messages.findIndex((m) => m.key === nextMsg.key)
  if (idx >= 0) {
    const next = [...messages]
    next[idx] = nextMsg
    return next
  }
  return [...messages, nextMsg]
}

function patchMessageByKey(
  messages: Message[],
  messageKey: string,
  patcher: (msg: Message) => Message
): Message[] {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].key === messageKey) {
      const next = [...messages]
      next[i] = patcher(messages[i])
      return next
    }
  }
  // Fallback to last assistant message if key was reassigned
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].from === MESSAGE_ROLES.ASSISTANT) {
      const next = [...messages]
      next[i] = patcher(messages[i])
      return next
    }
  }
  return messages
}

export function Playground({ initialModel }: PlaygroundProps) {
  const { t } = useTranslation()
  const appliedInitialModelRef = useRef<string | undefined>(undefined)

  const {
    config: savedConfig,
    parameterEnabled,
    updateConfig,
  } = usePlaygroundState()

  // Server-persisted multi-conversation state
  const [conversations, setConversations] = useState<ChatConversation[]>([])
  const [isLoadingList, setIsLoadingList] = useState(true)
  const [activeId, setActiveId] = useState<string | null>(() =>
    loadActiveConversationId()
  )
  const [loadingConvId, setLoadingConvId] = useState<string | null>(null)
  const [completedUnreadIds, setCompletedUnreadIds] = useState<Set<string>>(
    () => new Set()
  )

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)

  // Rename & delete dialogs
  const [renamingConv, setRenamingConv] = useState<ChatConversation | null>(
    null
  )
  const [renameText, setRenameText] = useState('')
  const [deletingConv, setDeletingConv] = useState<ChatConversation | null>(
    null
  )

  // Per-conversation compaction state (only locks the compacting conversation)
  const [compactingConvId, setCompactingConvId] = useState<string | null>(null)
  const [pendingReferences, setPendingReferences] = useState<
    PendingReferenceImage[]
  >([])

  const capabilitiesQuery = useQuery({
    queryKey: ['playground-model-capabilities'],
    queryFn: getPlaygroundModelCapabilities,
    staleTime: 5 * 60_000,
  })
  const capabilities = capabilitiesQuery.data ?? {}

  const activeIdRef = useRef<string | null>(activeId)
  activeIdRef.current = activeId

  const conversationsRef = useRef<ChatConversation[]>(conversations)
  conversationsRef.current = conversations

  const detailAbortRef = useRef<AbortController | null>(null)

  const activeConversation = useMemo(
    () =>
      activeId ? (conversations.find((c) => c.id === activeId) ?? null) : null,
    [activeId, conversations]
  )

  const messages = useMemo(
    () => activeConversation?.messages ?? [],
    [activeConversation]
  )

  // Track all conversations that currently have an active server-side run
  const runningConversationIds = useMemo(() => {
    const ids = new Set<string>()
    for (const c of conversations) {
      if (c.runStatus === 'running') {
        ids.add(c.id)
      }
    }
    return ids
  }, [conversations])

  const isActiveGenerating = Boolean(
    activeConversation && activeConversation.runStatus === 'running'
  )
  const isActiveCompacting = Boolean(activeId && compactingConvId === activeId)
  const isActiveBusy = isActiveGenerating || isActiveCompacting
  const isLoadingActiveMessages = Boolean(
    activeId &&
    loadingConvId === activeId &&
    !activeConversation?.messagesLoaded
  )

  // Sync a conversation's settings into the composer config when selecting it
  const syncConfigFromConversation = useCallback(
    (conv: ChatConversation) => {
      if (conv.group) {
        updateConfig('group', conv.group)
      }
      if (conv.model) {
        updateConfig('model', conv.model)
      }
      updateConfig('systemPrompt', conv.systemPrompt ?? '')
      updateConfig('reasoningEffort', conv.reasoningEffort ?? '')
      if (conv.skills !== undefined) {
        updateConfig('skills', conv.skills)
      }
    },
    [updateConfig]
  )

  // Fetch full messages + latest server state for a specific conversation
  const fetchConversationDetail = useCallback(
    async (id: string, opts?: { silent?: boolean }) => {
      detailAbortRef.current?.abort()
      const controller = new AbortController()
      detailAbortRef.current = controller
      if (!opts?.silent) {
        setLoadingConvId(id)
      }
      try {
        const detail = await getPlaygroundConversation(id, controller.signal)
        if (controller.signal.aborted) return
        setConversations((prev) =>
          sortConversations(
            prev.map((c) => {
              if (c.id !== id) return c
              let mergedMessages = detail.messages
              // If SSE already streamed further for the same active run, keep the fresher assistant message.
              if (
                c.messagesLoaded &&
                c.runStatus === 'running' &&
                detail.runStatus === 'running' &&
                c.activeRunId &&
                c.activeRunId === detail.activeRunId &&
                c.messages.length > 0
              ) {
                const localLast = c.messages.at(-1)
                const detailLast = detail.messages.at(-1)
                if (
                  localLast &&
                  detailLast &&
                  localLast.key === detailLast.key &&
                  (localLast.versions[0]?.content?.length ?? 0) >
                    (detailLast.versions[0]?.content?.length ?? 0)
                ) {
                  mergedMessages = [...detail.messages.slice(0, -1), localLast]
                }
              }
              return {
                ...c,
                ...detail,
                messages: mergedMessages,
                messagesLoaded: true,
              }
            })
          )
        )
        if (activeIdRef.current === id) {
          syncConfigFromConversation(detail)
        }
      } catch (err) {
        if (controller.signal.aborted) return
        if (!opts?.silent) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('Failed to load conversation')
          )
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoadingConvId((cur) => (cur === id ? null : cur))
        }
      }
    },
    [syncConfigFromConversation, t]
  )

  // Initial load from server + seamless one-time migration from legacy localStorage
  useEffect(() => {
    let mounted = true
    const init = async () => {
      setIsLoadingList(true)
      try {
        let serverList = await listPlaygroundConversations()
        if (!mounted) return

        // One-time migration of existing localStorage conversations if server has none
        let migratedFlag = false
        try {
          migratedFlag =
            window.localStorage.getItem(STORAGE_KEYS.SERVER_MIGRATED) === '1'
        } catch {
          migratedFlag = true
        }
        if (serverList.length === 0 && !migratedFlag) {
          const localList = loadConversations()
          if (localList.length > 0) {
            try {
              serverList = await importPlaygroundConversations(localList)
            } catch {
              // Keep going cleanly if import fails
            }
          }
          try {
            window.localStorage.setItem(STORAGE_KEYS.SERVER_MIGRATED, '1')
          } catch {
            // Ignore storage write errors
          }
        }

        if (!mounted) return
        const sorted = sortConversations(serverList)
        setConversations(sorted)

        const savedId = loadActiveConversationId()
        if (savedId && sorted.some((c) => c.id === savedId)) {
          setActiveId(savedId)
          activeIdRef.current = savedId
          const found = sorted.find((c) => c.id === savedId)
          if (found) {
            syncConfigFromConversation(found)
          }
          void fetchConversationDetail(savedId)
        } else {
          setActiveId(null)
          activeIdRef.current = null
        }
      } catch (err) {
        if (mounted) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('Failed to load conversations')
          )
        }
      } finally {
        if (mounted) {
          setIsLoadingList(false)
        }
      }
    }
    void init()
    return () => {
      mounted = false
      detailAbortRef.current?.abort()
    }
  }, [fetchConversationDetail, syncConfigFromConversation, t])

  // Keep active conversation ID persisted locally for reload restoration
  useEffect(() => {
    saveActiveConversationId(activeId)
    setPendingReferences([])
  }, [activeId])

  const { groups, models, chatModels, isLoadingModels } = usePlaygroundOptions({
    currentGroup: savedConfig.group,
    currentModel: savedConfig.model,
    capabilities: capabilitiesQuery.data,
    updateConfig,
  })

  // Never expose an unchecked saved selection while switching groups or chats.
  const config = useMemo(
    () =>
      chatModels.some((m) => m.value === savedConfig.model)
        ? savedConfig
        : { ...savedConfig, model: '' },
    [chatModels, savedConfig]
  )

  useEffect(() => {
    if (
      initialModel &&
      appliedInitialModelRef.current !== initialModel &&
      chatModels.length > 0
    ) {
      appliedInitialModelRef.current = initialModel
      if (chatModels.some((model) => model.value === initialModel)) {
        updateConfig('model', initialModel)
      }
    }
  }, [chatModels, initialModel, updateConfig])

  // Lightweight background polling while any conversation is running
  // (keeps non-active running chats updated without opening extra SSE connections)
  const hasAnyRunning = runningConversationIds.size > 0
  useEffect(() => {
    if (!hasAnyRunning) return

    let active = true
    const timer = window.setInterval(async () => {
      try {
        const latestList = await listPlaygroundConversations()
        if (!active) return

        const newlyFinishedForActive: string[] = []
        const newlyFinishedBackground: string[] = []

        setConversations((prev) => {
          const prevMap = new Map(prev.map((c) => [c.id, c]))
          const merged = latestList.map((serverConv) => {
            const local = prevMap.get(serverConv.id)
            const wasRunning = local?.runStatus === 'running'
            const isNowRunning = serverConv.runStatus === 'running'

            if (wasRunning && !isNowRunning) {
              if (serverConv.id === activeIdRef.current) {
                newlyFinishedForActive.push(serverConv.id)
              } else {
                newlyFinishedBackground.push(serverConv.id)
              }
            }

            return {
              ...serverConv,
              messages: local?.messages ?? [],
              // Force a fresh detail fetch when user opens a background-finished chat
              messagesLoaded:
                wasRunning && !isNowRunning
                  ? false
                  : Boolean(local?.messagesLoaded),
            }
          })
          return sortConversations(merged)
        })

        if (newlyFinishedBackground.length > 0) {
          setCompletedUnreadIds((prev) => {
            const next = new Set(prev)
            for (const id of newlyFinishedBackground) next.add(id)
            return next
          })
        }
        if (newlyFinishedForActive.length > 0 && activeIdRef.current) {
          void fetchConversationDetail(activeIdRef.current, { silent: true })
        }
      } catch {
        // Ignore transient background poll errors
      }
    }, BACKGROUND_POLL_INTERVAL_MS)

    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [hasAnyRunning, fetchConversationDetail])

  // Refresh status immediately when the user returns to this browser tab
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return
      const curActive = activeIdRef.current
      void listPlaygroundConversations()
        .then((latestList) => {
          setConversations((prev) => {
            const prevMap = new Map(prev.map((c) => [c.id, c]))
            return sortConversations(
              latestList.map((serverConv) => {
                const local = prevMap.get(serverConv.id)
                return {
                  ...serverConv,
                  messages: local?.messages ?? [],
                  messagesLoaded: Boolean(local?.messagesLoaded),
                }
              })
            )
          })
          if (curActive) {
            void fetchConversationDetail(curActive, { silent: true })
          }
        })
        .catch(() => {
          // Ignore transient reconnect errors
        })
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [fetchConversationDetail])

  // Update messages for a specific conversation without ever overwriting its model/group
  // with the currently viewed conversation's composer config.
  const updateConversationMessages = useCallback(
    (
      targetId: string,
      updater: MessageStateUpdater,
      options?: { bumpUpdatedAt?: boolean; persist?: boolean }
    ) => {
      let computedMessages: Message[] | null = null
      setConversations((prev) => {
        const exists = prev.some((c) => c.id === targetId)
        if (!exists) return prev
        const mapped = prev.map((c) => {
          if (c.id !== targetId) return c
          const nextMessages = applyMessageStateUpdate(c.messages, updater)
          computedMessages = nextMessages
          const nextTitle =
            c.title.trim() ||
            deriveConversationTitle(nextMessages, t('New chat'))
          return {
            ...c,
            title: nextTitle,
            messageCount: nextMessages.length,
            updatedAt: options?.bumpUpdatedAt ? Date.now() : c.updatedAt,
            messages: nextMessages,
            messagesLoaded: true,
          }
        })
        return options?.bumpUpdatedAt ? sortConversations(mapped) : mapped
      })

      if (options?.persist && computedMessages !== null) {
        void updatePlaygroundConversation(targetId, {
          messages: computedMessages,
        }).catch(() => {
          // Ignore transient save errors
        })
      }
    },
    [t]
  )

  // Callbacks wired into the server-backed async run handler
  const handleRunStarted = useCallback(
    (
      conversationId: string,
      runId: string,
      serverConversation?: ChatConversation
    ) => {
      setConversations((prev) => {
        const exists = prev.some((c) => c.id === conversationId)
        if (!exists && serverConversation) {
          return sortConversations([
            {
              ...serverConversation,
              activeRunId: runId,
              runStatus: 'running',
              messagesLoaded: true,
            },
            ...prev,
          ])
        }
        return sortConversations(
          prev.map((c) =>
            c.id === conversationId
              ? {
                  ...c,
                  ...(serverConversation
                    ? {
                        title: serverConversation.title || c.title,
                        group: serverConversation.group || c.group,
                        model: serverConversation.model || c.model,
                        updatedAt: serverConversation.updatedAt || c.updatedAt,
                        messages: serverConversation.messages,
                        messageCount: serverConversation.messages.length,
                      }
                    : {}),
                  activeRunId: runId,
                  runStatus: 'running',
                  messagesLoaded: true,
                }
              : c
          )
        )
      })
    },
    []
  )

  const handleRunStartError = useCallback(
    (conversationId: string, errorMessage: string, errorCode?: string) => {
      const errorTitle = t(ERROR_MESSAGES.API_REQUEST_ERROR)
      setConversations((prev) =>
        prev.map((c) =>
          c.id === conversationId
            ? {
                ...c,
                activeRunId: undefined,
                runStatus: 'failed',
                messages: updateAssistantMessageWithError(
                  c.messages,
                  errorMessage,
                  errorCode,
                  errorTitle
                ),
              }
            : c
        )
      )
    },
    [t]
  )

  const handleAuthoritativeMessage = useCallback(
    (
      conversationId: string,
      nextMessage: Message,
      runStatus?: 'running' | 'completed' | 'failed' | 'cancelled',
      runId?: string
    ) => {
      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== conversationId) return c
          const nextMessages = replaceOrAppendMessage(c.messages, nextMessage)
          return {
            ...c,
            messages: nextMessages,
            messageCount: nextMessages.length,
            messagesLoaded: true,
            ...(runStatus ? { runStatus } : {}),
            ...(runId !== undefined
              ? { activeRunId: runStatus === 'running' ? runId : undefined }
              : {}),
          }
        })
      )
    },
    []
  )

  const handleStreamDelta = useCallback(
    (
      conversationId: string,
      messageKey: string,
      chunks: { content: string; reasoning: string }
    ) => {
      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== conversationId) return c
          return {
            ...c,
            messages: patchMessageByKey(c.messages, messageKey, (message) => {
              let updated = message
              if (chunks.reasoning) {
                updated = applyStreamingChunk(
                  updated,
                  'reasoning',
                  chunks.reasoning
                )
              }
              if (chunks.content) {
                updated = applyStreamingChunk(
                  updated,
                  'content',
                  chunks.content
                )
              }
              return updated
            }),
          }
        })
      )
    },
    []
  )

  const handleRunFinished = useCallback(
    (
      conversationId: string,
      _runId: string,
      status: 'completed' | 'failed' | 'cancelled',
      finalMessage?: Message,
      errorMessage?: string
    ) => {
      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== conversationId) return c
          const nextMessages = finalMessage
            ? replaceOrAppendMessage(c.messages, finalMessage)
            : c.messages
          return {
            ...c,
            activeRunId: undefined,
            runStatus: status,
            messages: nextMessages,
            messageCount: nextMessages.length,
            messagesLoaded: true,
          }
        })
      )
      if (activeIdRef.current !== conversationId) {
        setCompletedUnreadIds((prev) => new Set(prev).add(conversationId))
      } else if (status === 'failed' && errorMessage) {
        toast.error(errorMessage)
      }
    },
    []
  )

  const { startRun, stopRun } = useChatHandler({
    activeConversationId: activeId,
    activeRunId: activeConversation?.activeRunId,
    isActiveRunRunning: isActiveGenerating,
    onRunStarted: handleRunStarted,
    onRunStartError: handleRunStartError,
    onAuthoritativeMessage: handleAuthoritativeMessage,
    onStreamDelta: handleStreamDelta,
    onRunFinished: handleRunFinished,
  })

  // Ensure an active conversation exists locally before writing messages
  const ensureConversation = useCallback(
    (seedMessages: Message[] = []): string => {
      if (activeIdRef.current) {
        return activeIdRef.current
      }
      const created: ChatConversation = {
        ...createConversationRecord({
          group: config.group,
          model: config.model,
          systemPrompt: config.systemPrompt ?? '',
          reasoningEffort: config.reasoningEffort ?? '',
          skills: config.skills,
          title: deriveConversationTitle(seedMessages, ''),
          messages: seedMessages,
        }),
        messageCount: seedMessages.length,
        messagesLoaded: true,
      }
      setConversations((prev) => sortConversations([created, ...prev]))
      setActiveId(created.id)
      activeIdRef.current = created.id
      return created.id
    },
    [
      config.group,
      config.model,
      config.reasoningEffort,
      config.skills,
      config.systemPrompt,
    ]
  )

  const updateActiveMessages = useCallback(
    (updater: MessageStateUpdater, options?: { persist?: boolean }) => {
      const targetId = ensureConversation()
      updateConversationMessages(targetId, updater, {
        persist: options?.persist,
      })
    },
    [ensureConversation, updateConversationMessages]
  )

  const sendChatWithTarget = useCallback(
    (nextMessages: Message[]) => {
      const targetId = ensureConversation(nextMessages)
      const currentConv = conversationsRef.current.find(
        (c) => c.id === targetId
      )
      if (currentConv?.runStatus === 'running') {
        toast.warning(t('Please wait for the current generation to complete'))
        return
      }

      const stampedMessages = nextMessages.map((msg) =>
        msg.from === MESSAGE_ROLES.ASSISTANT && !msg.model && config.model
          ? { ...msg, model: config.model }
          : msg
      )
      const lastAssistant = [...stampedMessages]
        .reverse()
        .find((m) => m.from === MESSAGE_ROLES.ASSISTANT)
      const assistantMessageKey = lastAssistant?.key || nanoid()

      const title =
        currentConv?.title.trim() ||
        deriveConversationTitle(stampedMessages, '')

      // Optimistically mark THIS conversation as running (never locks other chats!)
      setConversations((prev) =>
        sortConversations(
          prev.map((c) =>
            c.id === targetId
              ? {
                  ...c,
                  title: title || c.title,
                  group: config.group || c.group,
                  model: config.model || c.model,
                  systemPrompt: config.systemPrompt ?? c.systemPrompt,
                  reasoningEffort: config.reasoningEffort ?? c.reasoningEffort,
                  skills: config.skills ?? c.skills,
                  messages: stampedMessages,
                  messageCount: stampedMessages.length,
                  messagesLoaded: true,
                  runStatus: 'running',
                  updatedAt: Date.now(),
                }
              : c
          )
        )
      )

      void startRun(targetId, {
        title,
        group: config.group,
        model: config.model,
        systemPrompt: config.systemPrompt ?? '',
        reasoningEffort: config.reasoningEffort ?? '',
        skills: config.skills,
        pinned: currentConv?.pinned ?? false,
        stream: config.stream,
        messages: stampedMessages,
        assistantMessageKey,
      })
    },
    [config, ensureConversation, startRun, t]
  )

  const {
    editingMessageKey,
    handleSendMessage,
    handleRegenerateMessage,
    handleEditMessage,
    handleEditOpenChange,
    applyEdit,
    handleDeleteMessage,
  } = usePlaygroundConversation({
    messages,
    canSend: Boolean(config.model),
    updateMessages: updateActiveMessages,
    sendChat: sendChatWithTarget,
  })

  const handleSendTextAndAttachments = useCallback(
    (text: string, imageUrls: string[] = []) => {
      if (isActiveBusy || !config.model) return
      setPendingReferences([])
      handleSendMessage(text, imageUrls)
    },
    [config.model, handleSendMessage, isActiveBusy]
  )

  const handleStopActiveGeneration = useCallback(() => {
    if (!activeConversation?.activeRunId) return
    void stopRun(activeConversation.id, activeConversation.activeRunId)
  }, [activeConversation, stopRun])

  const handleUpdateMediaItem = useCallback(
    (messageKey: string, nextItem: ChatMediaItem) => {
      const targetId = activeIdRef.current
      if (!targetId) return
      const targetConv = conversationsRef.current.find((c) => c.id === targetId)
      const isRunning = targetConv?.runStatus === 'running'
      updateConversationMessages(
        targetId,
        (prev) =>
          prev.map((m) =>
            m.key === messageKey
              ? {
                  ...m,
                  mediaItems: (m.mediaItems ?? []).map((item) =>
                    item.id === nextItem.id ? nextItem : item
                  ),
                }
              : m
          ),
        { persist: !isRunning }
      )
    },
    [updateConversationMessages]
  )

  const handleSkillsChange = useCallback(
    (nextSkills: ChatSkillsConfig) => {
      updateConfig('skills', nextSkills)
      const targetId = activeIdRef.current
      if (targetId) {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === targetId ? { ...c, skills: nextSkills } : c
          )
        )
        void updatePlaygroundConversation(targetId, {
          skills: nextSkills,
        }).catch(() => {})
      }
    },
    [updateConfig]
  )

  // One-click context compaction using the current model
  const handleCompactContext = useCallback(async () => {
    const targetId = activeIdRef.current
    if (!targetId || messages.length < 4 || !config.model) return
    setCompactingConvId(targetId)
    try {
      const compactPromptMsg = createUserMessage(
        'Please summarize our entire conversation so far into a concise, well-structured memory note (key facts, decisions, code constraints, and pending tasks) so we can continue seamlessly without losing context.'
      )
      const payload = buildChatCompletionPayload(
        [...messages, compactPromptMsg],
        { ...config, stream: false },
        parameterEnabled
      )
      const response = await sendChatCompletion(payload)
      const summary = response?.choices?.[0]?.message?.content?.trim()
      if (!summary) {
        throw new Error(t('Failed to generate summary'))
      }
      const memoryMsg: Message = {
        key: nanoid(),
        from: MESSAGE_ROLES.ASSISTANT,
        model: config.model,
        versions: [createMessageVersion(summary)],
        isCompactionSummary: true,
        status: MESSAGE_STATUS.COMPLETE,
        isContentComplete: true,
        createdAt: Date.now(),
      }
      updateConversationMessages(targetId, [memoryMsg], {
        bumpUpdatedAt: true,
        persist: true,
      })
      toast.success(t('Conversation context compacted'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('Request failed'))
    } finally {
      setCompactingConvId((cur) => (cur === targetId ? null : cur))
    }
  }, [config, messages, parameterEnabled, t, updateConversationMessages])

  // Switching conversations is ALWAYS allowed — even while other chats are running!
  const handleSelectConversation = useCallback(
    (id: string) => {
      handleEditOpenChange(false)
      setActiveId(id)
      activeIdRef.current = id
      setCompletedUnreadIds((prev) => {
        if (!prev.has(id)) return prev
        const next = new Set(prev)
        next.delete(id)
        return next
      })
      const conv = conversationsRef.current.find((c) => c.id === id)
      if (conv) {
        syncConfigFromConversation(conv)
        // If already loaded & actively running with a runId, SSE immediately pushes the latest message snapshot.
        const sseWillSync =
          conv.messagesLoaded &&
          conv.runStatus === 'running' &&
          Boolean(conv.activeRunId)
        if (
          !conv.messagesLoaded ||
          (!sseWillSync && conv.runStatus === 'running')
        ) {
          void fetchConversationDetail(id, { silent: conv.messagesLoaded })
        }
      } else {
        void fetchConversationDetail(id)
      }
    },
    [fetchConversationDetail, handleEditOpenChange, syncConfigFromConversation]
  )

  const handleNewChat = useCallback(() => {
    handleEditOpenChange(false)
    detailAbortRef.current?.abort()
    setLoadingConvId(null)
    setActiveId(null)
    activeIdRef.current = null
    setPendingReferences([])
  }, [handleEditOpenChange])

  const handleSelectGroupAndModel = (nextGroup: string, nextModel: string) => {
    if (nextGroup && nextGroup !== config.group) {
      updateConfig('group', nextGroup)
    }
    if (nextModel && nextModel !== config.model) {
      updateConfig('model', nextModel)
    }
    if (activeId) {
      setConversations((prev) =>
        prev.map((c) =>
          c.id === activeId ? { ...c, group: nextGroup, model: nextModel } : c
        )
      )
      void updatePlaygroundConversation(activeId, {
        group: nextGroup,
        model: nextModel,
      }).catch(() => {})
    }
  }

  const handleReasoningChange = (effort: ReasoningEffort) => {
    updateConfig('reasoningEffort', effort)
    if (activeId) {
      setConversations((prev) =>
        prev.map((c) =>
          c.id === activeId ? { ...c, reasoningEffort: effort } : c
        )
      )
      void updatePlaygroundConversation(activeId, {
        reasoningEffort: effort,
      }).catch(() => {})
    }
  }

  const handleSystemPromptChange = (prompt: string) => {
    updateConfig('systemPrompt', prompt)
    if (activeId) {
      setConversations((prev) =>
        prev.map((c) =>
          c.id === activeId ? { ...c, systemPrompt: prompt } : c
        )
      )
      void updatePlaygroundConversation(activeId, {
        systemPrompt: prompt,
      }).catch(() => {})
    }
  }

  const handleTogglePin = (conv: ChatConversation) => {
    const nextPinned = !conv.pinned
    setConversations((prev) =>
      sortConversations(
        prev.map((c) => (c.id === conv.id ? { ...c, pinned: nextPinned } : c))
      )
    )
    void updatePlaygroundConversation(conv.id, { pinned: nextPinned }).catch(
      (err) => {
        toast.error(err instanceof Error ? err.message : t('Request failed'))
      }
    )
  }

  const handleOpenRename = (conv: ChatConversation) => {
    setRenamingConv(conv)
    setRenameText(conv.title || '')
  }

  const handleConfirmRename = () => {
    if (!renamingConv) return
    const trimmed = renameText.trim()
    if (!trimmed) return
    const targetId = renamingConv.id
    setConversations((prev) =>
      prev.map((c) => (c.id === targetId ? { ...c, title: trimmed } : c))
    )
    setRenamingConv(null)
    void updatePlaygroundConversation(targetId, { title: trimmed }).catch(
      (err) => {
        toast.error(err instanceof Error ? err.message : t('Request failed'))
      }
    )
  }

  const handleConfirmDelete = () => {
    if (!deletingConv) return
    const targetId = deletingConv.id
    setConversations((prev) => prev.filter((c) => c.id !== targetId))
    setCompletedUnreadIds((prev) => {
      if (!prev.has(targetId)) return prev
      const next = new Set(prev)
      next.delete(targetId)
      return next
    })
    if (activeId === targetId) {
      setActiveId(null)
      activeIdRef.current = null
    }
    setDeletingConv(null)
    void deletePlaygroundConversation(targetId).catch((err) => {
      toast.error(err instanceof Error ? err.message : t('Request failed'))
    })
  }

  const handleExportMarkdown = () => {
    if (!activeConversation || activeConversation.messages.length === 0) return
    const md = exportConversationToMarkdown(activeConversation)
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    const safeTitle = (activeConversation.title || 'chat')
      .replaceAll(/[\\/:*?"<>|]/g, '-')
      .slice(0, 40)
    a.href = url
    a.download = `${safeTitle}.md`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
    toast.success(t('Exported conversation as Markdown'))
  }

  const handleUseReferenceImage = useCallback(
    (url: string) => {
      setPendingReferences((prev) => {
        if (prev.some((item) => item.url === url)) return prev
        if (prev.length >= 6) {
          toast.error(t('Up to {{count}} images per message', { count: 6 }))
          return prev
        }
        return [
          ...prev,
          {
            id: nanoid(8),
            url,
            name: t('Reference image'),
          },
        ]
      })
      toast.success(t('Added as reference image'))
    },
    [t]
  )

  const headerTitle =
    activeConversation?.title.trim() ||
    (messages.length > 0
      ? deriveConversationTitle(messages, t('New chat'))
      : t('New chat'))

  return (
    <div className='relative flex size-full min-h-0 overflow-hidden'>
      {/* Left multi-conversation sidebar */}
      <ChatSidebar
        conversations={conversations}
        activeId={activeId}
        runningConversationIds={runningConversationIds}
        completedUnreadIds={completedUnreadIds}
        isLoadingList={isLoadingList}
        collapsed={sidebarCollapsed}
        mobileOpen={mobileSidebarOpen}
        onMobileOpenChange={setMobileSidebarOpen}
        onSelect={handleSelectConversation}
        onNewChat={handleNewChat}
        onRename={handleOpenRename}
        onTogglePin={handleTogglePin}
        onDelete={setDeletingConv}
      />

      {/* Main chat stage */}
      <div className='flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden'>
        {/* Compact single-row conversation header */}
        <header className='border-border/60 bg-background/60 flex h-12 shrink-0 items-center justify-between gap-2 border-b px-3 backdrop-blur-sm sm:px-4'>
          <div className='flex min-w-0 items-center gap-2'>
            <Button
              type='button'
              variant='ghost'
              size='icon-sm'
              onClick={() => setMobileSidebarOpen(true)}
              aria-label={t('Conversations')}
              title={t('Conversations')}
              className='lg:hidden'
            >
              <History className='size-4' />
            </Button>

            <Button
              type='button'
              variant='ghost'
              size='icon-sm'
              onClick={() => setSidebarCollapsed((v) => !v)}
              aria-label={t('Toggle sidebar')}
              title={t('Toggle sidebar')}
              className='hidden lg:inline-flex'
            >
              <PanelLeft className='size-4' />
            </Button>

            <div className='min-w-0'>
              <div className='flex min-w-0 items-center gap-1.5'>
                <h1 className='text-foreground truncate text-sm font-semibold tracking-tight'>
                  {headerTitle}
                </h1>
                {isActiveGenerating && (
                  <span className='bg-primary/10 text-primary inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium'>
                    <Loader2 className='size-2.5 animate-spin' />
                    <span className='hidden sm:inline'>
                      {t('Running in background')}
                    </span>
                  </span>
                )}
                {activeConversation && (
                  <button
                    type='button'
                    onClick={() => handleOpenRename(activeConversation)}
                    aria-label={t('Rename conversation')}
                    title={t('Rename conversation')}
                    className='text-muted-foreground hover:text-foreground shrink-0 cursor-pointer rounded p-0.5 transition-colors'
                  >
                    <Pencil className='size-3' />
                  </button>
                )}
              </div>
              <div className='text-muted-foreground hidden items-center gap-1.5 text-[10.5px] sm:flex'>
                {config.group && <GroupBadge group={config.group} />}
                <span className='truncate font-mono'>
                  {config.model || t('Select model')}
                </span>
              </div>
            </div>
          </div>

          <div className='flex shrink-0 items-center gap-1'>
            <SystemPromptPopover
              value={config.systemPrompt ?? ''}
              disabled={isActiveBusy}
              onChange={handleSystemPromptChange}
            />

            {messages.length > 0 && (
              <Button
                type='button'
                variant='ghost'
                size='sm'
                onClick={handleExportMarkdown}
                title={t('Export Markdown')}
                className='text-muted-foreground hover:text-foreground gap-1.5'
              >
                <Download className='size-3.5' />
                <span className='hidden md:inline'>{t('Export')}</span>
              </Button>
            )}

            <Button
              type='button'
              variant='ghost'
              size='sm'
              onClick={handleNewChat}
              className='gap-1.5'
            >
              <MessageSquarePlus className='size-3.5' />
              <span className='hidden sm:inline'>{t('New chat')}</span>
            </Button>
          </div>
        </header>

        {/* Scrollable message stream */}
        <div className='flex min-h-0 flex-1 flex-col overflow-hidden'>
          <PlaygroundChat
            messages={messages}
            isLoadingMessages={isLoadingActiveMessages}
            onRegenerateMessage={handleRegenerateMessage}
            onEditMessage={handleEditMessage}
            onDeleteMessage={handleDeleteMessage}
            onSelectPrompt={(prompt) => handleSendTextAndAttachments(prompt)}
            onUseReferenceImage={handleUseReferenceImage}
            onUpdateMediaItem={handleUpdateMediaItem}
            isGenerating={isActiveBusy}
            editingKey={editingMessageKey}
            onCancelEdit={handleEditOpenChange}
            onSaveEdit={(newContent) => applyEdit(newContent, false)}
            onSaveEditAndSubmit={(newContent) => applyEdit(newContent, true)}
          />
        </div>

        {/* Z-API inspired compact unified composer with injected skills */}
        <PlaygroundInput
          config={config}
          messages={messages}
          disabled={isActiveBusy}
          groups={groups}
          groupValue={config.group}
          capabilities={capabilities}
          isGenerating={isActiveGenerating}
          isCompacting={isActiveCompacting}
          isModelLoading={isLoadingModels}
          modelValue={config.model}
          models={models}
          pendingReferences={pendingReferences}
          onRemovePendingReference={(id) =>
            setPendingReferences((prev) =>
              prev.filter((item) => item.id !== id)
            )
          }
          onSkillsChange={handleSkillsChange}
          onSelectGroupAndModel={handleSelectGroupAndModel}
          onReasoningChange={handleReasoningChange}
          onCompactContext={handleCompactContext}
          onStop={handleStopActiveGeneration}
          onSubmit={handleSendTextAndAttachments}
        />
      </div>

      {/* Rename Conversation Dialog */}
      <Dialog
        open={Boolean(renamingConv)}
        onOpenChange={(open) => {
          if (!open) setRenamingConv(null)
        }}
        title={t('Rename conversation')}
        contentHeight='auto'
        footer={
          <>
            <Button
              type='button'
              size='sm'
              variant='outline'
              onClick={() => setRenamingConv(null)}
            >
              {t('Cancel')}
            </Button>
            <Button
              type='button'
              size='sm'
              disabled={!renameText.trim()}
              onClick={handleConfirmRename}
            >
              {t('Save')}
            </Button>
          </>
        }
      >
        <Input
          autoFocus
          value={renameText}
          onChange={(e) => setRenameText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              handleConfirmRename()
            }
          }}
          placeholder={t('Enter conversation title')}
        />
      </Dialog>

      {/* Delete Conversation Confirm */}
      <ConfirmDialog
        open={Boolean(deletingConv)}
        onOpenChange={(open) => {
          if (!open) setDeletingConv(null)
        }}
        title={t('Delete conversation')}
        desc={
          deletingConv
            ? `${deletingConv.title || t('New chat')} · ${t('This action cannot be undone.')}`
            : ''
        }
        destructive
        confirmText={t('Delete')}
        handleConfirm={handleConfirmDelete}
      />
    </div>
  )
}
