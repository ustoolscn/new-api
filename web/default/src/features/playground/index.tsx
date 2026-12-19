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

import { getPlaygroundModelCapabilities, sendChatCompletion } from './api'
import { ChatSidebar } from './components/chat/chat-sidebar'
import { PlaygroundChat } from './components/chat/playground-chat'
import {
  PlaygroundInput,
  type PendingReferenceImage,
} from './components/input/playground-input'
import { SystemPromptPopover } from './components/input/system-prompt-popover'
import { MESSAGE_ROLES, MESSAGE_STATUS } from './constants'
import {
  useChatHandler,
  usePlaygroundConversation,
  usePlaygroundOptions,
  usePlaygroundState,
} from './hooks'
import {
  applyMessageStateUpdate,
  buildChatCompletionPayload,
  createConversationRecord,
  createMessageVersion,
  createUserMessage,
  deriveConversationTitle,
  exportConversationToMarkdown,
  getConversationsStorageBytes,
  getMessageContent,
  loadActiveConversationId,
  loadConversations,
  saveActiveConversationId,
  saveConversations,
  sortConversations,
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

export function Playground({ initialModel }: PlaygroundProps) {
  const { t } = useTranslation()
  const appliedInitialModelRef = useRef<string | undefined>(undefined)

  const {
    config,
    parameterEnabled,
    models,
    groups,
    setModels,
    setGroups,
    updateConfig,
  } = usePlaygroundState()

  // Multi-conversation persistent store
  const [conversations, setConversations] = useState<ChatConversation[]>(() =>
    loadConversations()
  )
  const [activeId, setActiveId] = useState<string | null>(() => {
    const saved = loadActiveConversationId()
    const list = loadConversations()
    if (saved && list.some((c) => c.id === saved)) return saved
    return null
  })
  const [storageBytes, setStorageBytes] = useState<number>(() =>
    getConversationsStorageBytes()
  )
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)

  // Rename & delete dialogs
  const [renamingConv, setRenamingConv] = useState<ChatConversation | null>(null)
  const [renameText, setRenameText] = useState('')
  const [deletingConv, setDeletingConv] = useState<ChatConversation | null>(null)

  // Reference attachment & compaction state
  const [isCompacting, setIsCompacting] = useState(false)
  const [pendingReferences, setPendingReferences] = useState<
    PendingReferenceImage[]
  >([])

  const capabilitiesQuery = useQuery({
    queryKey: ['playground-model-capabilities'],
    queryFn: getPlaygroundModelCapabilities,
    staleTime: 5 * 60_000,
  })
  const capabilities = capabilitiesQuery.data ?? {}

  // Track which conversation owns an in-flight streaming response
  const streamingConvIdRef = useRef<string | null>(null)
  const activeIdRef = useRef<string | null>(activeId)
  activeIdRef.current = activeId

  const persistConversations = useCallback((next: ChatConversation[]) => {
    const bytes = saveConversations(next)
    setStorageBytes(bytes)
  }, [])

  const activeConversation = useMemo(
    () =>
      activeId
        ? conversations.find((c) => c.id === activeId) ?? null
        : null,
    [activeId, conversations]
  )

  const messages = activeConversation?.messages ?? []

  // Keep active conversation ID persisted
  useEffect(() => {
    saveActiveConversationId(activeId)
    setPendingReferences([])
  }, [activeId])

  const { isLoadingModels } = usePlaygroundOptions({
    currentGroup: config.group,
    currentModel: config.model,
    setGroups,
    setModels,
    updateConfig,
  })

  useEffect(() => {
    if (
      initialModel &&
      appliedInitialModelRef.current !== initialModel &&
      models.length > 0
    ) {
      appliedInitialModelRef.current = initialModel
      updateConfig('model', initialModel)
    }
  }, [initialModel, models.length, updateConfig])

  // Update messages for the target conversation (supports background stream updates)
  const updateConversationMessages = useCallback(
    (targetId: string, updater: MessageStateUpdater) => {
      setConversations((prev) => {
        const exists = prev.some((c) => c.id === targetId)
        if (!exists) return prev
        const next = sortConversations(
          prev.map((c) => {
            if (c.id !== targetId) return c
            const nextMessages = applyMessageStateUpdate(c.messages, updater)
            const nextTitle =
              c.title.trim() ||
              deriveConversationTitle(nextMessages, t('New chat'))
            return {
              ...c,
              title: nextTitle,
              model: config.model || c.model,
              group: config.group || c.group,
              updatedAt: Date.now(),
              messages: nextMessages,
            }
          })
        )
        persistConversations(next)
        return next
      })
    },
    [config.group, config.model, persistConversations, t]
  )

  // Bound updater used by useChatHandler (always writes to streamingConvIdRef or activeId)
  const handleStreamMessageUpdate = useCallback(
    (updater: MessageStateUpdater) => {
      const targetId = streamingConvIdRef.current ?? activeIdRef.current
      if (!targetId) return
      updateConversationMessages(targetId, (prev) => {
        const updated = applyMessageStateUpdate(prev, updater)
        // Stamp active model name onto assistant messages for clear display
        return updated.map((msg) =>
          msg.from === MESSAGE_ROLES.ASSISTANT && !msg.model && config.model
            ? { ...msg, model: config.model }
            : msg
        )
      })
    },
    [config.model, updateConversationMessages]
  )

  const { sendChat, stopGeneration, isGenerating } = useChatHandler({
    config,
    parameterEnabled,
    onMessageUpdate: handleStreamMessageUpdate,
  })

  useEffect(() => {
    if (!isGenerating) {
      streamingConvIdRef.current = null
    }
  }, [isGenerating])

  // Ensure an active conversation exists before writing messages
  const ensureConversation = useCallback(
    (seedMessages: Message[] = []): string => {
      if (activeIdRef.current) {
        return activeIdRef.current
      }
      const created = createConversationRecord({
        group: config.group,
        model: config.model,
        systemPrompt: config.systemPrompt ?? '',
        reasoningEffort: config.reasoningEffort ?? '',
        skills: config.skills,
        title: deriveConversationTitle(seedMessages, ''),
        messages: seedMessages,
      })
      setConversations((prev) => {
        const next = sortConversations([created, ...prev])
        persistConversations(next)
        return next
      })
      setActiveId(created.id)
      activeIdRef.current = created.id
      return created.id
    },
    [
      config.group,
      config.model,
      config.reasoningEffort,
      config.systemPrompt,
      persistConversations,
    ]
  )

  const updateActiveMessages = useCallback(
    (updater: MessageStateUpdater) => {
      const targetId = ensureConversation()
      updateConversationMessages(targetId, updater)
    },
    [ensureConversation, updateConversationMessages]
  )

  const sendChatWithTarget = useCallback(
    (nextMessages: Message[]) => {
      const targetId = ensureConversation(nextMessages)
      streamingConvIdRef.current = targetId
      sendChat(nextMessages)
    },
    [ensureConversation, sendChat]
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
    updateMessages: updateActiveMessages,
    sendChat: sendChatWithTarget,
  })

  const handleSendTextAndAttachments = useCallback(
    (text: string, imageUrls: string[] = []) => {
      setPendingReferences([])
      handleSendMessage(text, imageUrls)
    },
    [handleSendMessage]
  )

  const handleUpdateMediaItem = useCallback(
    (messageKey: string, nextItem: ChatMediaItem) => {
      const targetId = activeIdRef.current
      if (!targetId) return
      updateConversationMessages(targetId, (prev) =>
        prev.map((m) =>
          m.key === messageKey
            ? {
                ...m,
                mediaItems: (m.mediaItems ?? []).map((item) =>
                  item.id === nextItem.id ? nextItem : item
                ),
              }
            : m
        )
      )
    },
    [updateConversationMessages]
  )

  const handleSkillsChange = useCallback(
    (nextSkills: ChatSkillsConfig) => {
      updateConfig('skills', nextSkills)
      if (activeIdRef.current) {
        const targetId = activeIdRef.current
        setConversations((prev) => {
          const next = prev.map((c) =>
            c.id === targetId ? { ...c, skills: nextSkills } : c
          )
          persistConversations(next)
          return next
        })
      }
    },
    [persistConversations, updateConfig]
  )

  // One-click context compaction using the current model
  const handleCompactContext = useCallback(async () => {
    if (!activeId || messages.length < 4 || !config.model) return
    setIsCompacting(true)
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
      updateConversationMessages(activeId, [memoryMsg])
      toast.success(t('Conversation context compacted'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('Request failed'))
    } finally {
      setIsCompacting(false)
    }
  }, [
    activeId,
    config,
    messages,
    parameterEnabled,
    t,
    updateConversationMessages,
  ])

  const handleSelectConversation = (id: string) => {
    handleEditOpenChange(false)
    setActiveId(id)
    const conv = conversations.find((c) => c.id === id)
    if (conv) {
      if (conv.group && conv.group !== config.group) {
        updateConfig('group', conv.group)
      }
      if (conv.model && conv.model !== config.model) {
        updateConfig('model', conv.model)
      }
      if ((conv.systemPrompt ?? '') !== (config.systemPrompt ?? '')) {
        updateConfig('systemPrompt', conv.systemPrompt ?? '')
      }
      if ((conv.reasoningEffort ?? '') !== (config.reasoningEffort ?? '')) {
        updateConfig('reasoningEffort', conv.reasoningEffort ?? '')
      }
      if (conv.skills !== undefined) {
        updateConfig('skills', conv.skills)
      }
    }
  }

  const handleNewChat = () => {
    handleEditOpenChange(false)
    setActiveId(null)
    setPendingReferences([])
  }

  const handleSelectGroupAndModel = (nextGroup: string, nextModel: string) => {
    if (nextGroup && nextGroup !== config.group) {
      updateConfig('group', nextGroup)
    }
    if (nextModel && nextModel !== config.model) {
      updateConfig('model', nextModel)
    }
    if (activeId) {
      setConversations((prev) => {
        const next = prev.map((c) =>
          c.id === activeId ? { ...c, group: nextGroup, model: nextModel } : c
        )
        persistConversations(next)
        return next
      })
    }
  }

  const handleReasoningChange = (effort: ReasoningEffort) => {
    updateConfig('reasoningEffort', effort)
    if (activeId) {
      setConversations((prev) => {
        const next = prev.map((c) =>
          c.id === activeId ? { ...c, reasoningEffort: effort } : c
        )
        persistConversations(next)
        return next
      })
    }
  }

  const handleSystemPromptChange = (prompt: string) => {
    updateConfig('systemPrompt', prompt)
    if (activeId) {
      setConversations((prev) => {
        const next = prev.map((c) =>
          c.id === activeId ? { ...c, systemPrompt: prompt } : c
        )
        persistConversations(next)
        return next
      })
    }
  }

  const handleTogglePin = (conv: ChatConversation) => {
    setConversations((prev) => {
      const next = sortConversations(
        prev.map((c) => (c.id === conv.id ? { ...c, pinned: !c.pinned } : c))
      )
      persistConversations(next)
      return next
    })
  }

  const handleOpenRename = (conv: ChatConversation) => {
    setRenamingConv(conv)
    setRenameText(conv.title || '')
  }

  const handleConfirmRename = () => {
    if (!renamingConv) return
    const trimmed = renameText.trim()
    if (!trimmed) return
    setConversations((prev) => {
      const next = prev.map((c) =>
        c.id === renamingConv.id ? { ...c, title: trimmed } : c
      )
      persistConversations(next)
      return next
    })
    setRenamingConv(null)
  }

  const handleConfirmDelete = () => {
    if (!deletingConv) return
    setConversations((prev) => {
      const next = prev.filter((c) => c.id !== deletingConv.id)
      persistConversations(next)
      return next
    })
    if (activeId === deletingConv.id) {
      setActiveId(null)
    }
    setDeletingConv(null)
  }

  const handleExportMarkdown = () => {
    if (!activeConversation || activeConversation.messages.length === 0) return
    const md = exportConversationToMarkdown(activeConversation)
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    const safeTitle = (activeConversation.title || 'chat')
      .replace(/[\\/:*?"<>|]/g, '-')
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

  const isBusy = isGenerating || isCompacting

  // Suppress unused import lint if getMessageContent is kept for future helper use
  void getMessageContent

  return (
    <div className='relative flex size-full min-h-0 overflow-hidden'>
      {/* Left multi-conversation sidebar (Z-API architecture) */}
      <ChatSidebar
        conversations={conversations}
        activeId={activeId}
        generatingConversationId={
          isGenerating ? streamingConvIdRef.current : null
        }
        storageBytes={storageBytes}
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
              disabled={isBusy}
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
              disabled={isBusy && activeId === null}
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
            isLoadingMessages={false}
            onRegenerateMessage={handleRegenerateMessage}
            onEditMessage={handleEditMessage}
            onDeleteMessage={handleDeleteMessage}
            onSelectPrompt={(prompt) => handleSendTextAndAttachments(prompt)}
            onUseReferenceImage={handleUseReferenceImage}
            onUpdateMediaItem={handleUpdateMediaItem}
            isGenerating={isBusy}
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
          disabled={isBusy}
          groups={groups}
          groupValue={config.group}
          capabilities={capabilities}
          isGenerating={isGenerating}
          isCompacting={isCompacting}
          isModelLoading={isLoadingModels}
          modelValue={config.model}
          models={models}
          pendingReferences={pendingReferences}
          onRemovePendingReference={(id) =>
            setPendingReferences((prev) => prev.filter((item) => item.id !== id))
          }
          onSkillsChange={handleSkillsChange}
          onSelectGroupAndModel={handleSelectGroupAndModel}
          onReasoningChange={handleReasoningChange}
          onCompactContext={handleCompactContext}
          onStop={stopGeneration}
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
