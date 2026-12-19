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
  History,
  MessageSquarePlus,
  Pencil,
  Pin,
  PinOff,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { cn } from '@/lib/utils'

import { MAX_CONVERSATIONS } from '../../lib/storage/conversation-store'
import type { ChatConversation } from '../../types'

type ChatSidebarProps = {
  conversations: ChatConversation[]
  activeId: string | null
  generatingConversationId: string | null
  storageBytes: number
  collapsed: boolean
  mobileOpen: boolean
  onMobileOpenChange: (open: boolean) => void
  onSelect: (id: string) => void
  onNewChat: () => void
  onRename: (conversation: ChatConversation) => void
  onTogglePin: (conversation: ChatConversation) => void
  onDelete: (conversation: ChatConversation) => void
}

function formatStorageSize(bytes: number): string {
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`
  return `${Math.max(0.1, bytes / 1024).toFixed(1)} KB`
}

function SidebarListBody({
  conversations,
  activeId,
  generatingConversationId,
  storageBytes,
  onSelect,
  onNewChat,
  onRename,
  onTogglePin,
  onDelete,
}: Omit<ChatSidebarProps, 'collapsed' | 'mobileOpen' | 'onMobileOpenChange'>) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return conversations
    return conversations.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.model.toLowerCase().includes(q)
    )
  }, [conversations, query])

  const pinnedList = useMemo(
    () => filtered.filter((c) => c.pinned),
    [filtered]
  )
  const regularList = useMemo(
    () => filtered.filter((c) => !c.pinned),
    [filtered]
  )

  const renderRow = (conv: ChatConversation) => {
    const isActive = conv.id === activeId
    const isLive = conv.id === generatingConversationId
    const displayTitle = conv.title.trim() || t('New chat')

    return (
      <div
        key={conv.id}
        className={cn(
          'group/conv relative flex items-center rounded-lg border pr-0.5 transition-colors',
          isActive
            ? 'border-border bg-card shadow-xs'
            : 'hover:bg-muted/55 border-transparent'
        )}
      >
        <button
          type='button'
          onClick={() => onSelect(conv.id)}
          className='relative flex h-9 min-w-0 flex-1 cursor-pointer items-center gap-2 px-2.5 text-left'
        >
          {isActive && (
            <span
              aria-hidden='true'
              className='bg-primary absolute inset-y-2 left-0 w-[2.5px] rounded-full'
            />
          )}
          {isLive && (
            <span
              aria-label={t('Responding...')}
              className='bg-primary size-1.5 shrink-0 animate-pulse rounded-full'
            />
          )}
          <span
            title={displayTitle}
            className={cn(
              'truncate text-xs',
              isActive
                ? 'text-foreground font-medium'
                : 'text-muted-foreground group-hover/conv:text-foreground'
            )}
          >
            {displayTitle}
          </span>
        </button>

        <div className='flex shrink-0 items-center opacity-100 transition-opacity sm:opacity-0 sm:group-hover/conv:opacity-100 sm:focus-within:opacity-100'>
          <button
            type='button'
            onClick={() => onTogglePin(conv)}
            title={conv.pinned ? t('Unpin') : t('Pin to top')}
            aria-label={conv.pinned ? t('Unpin') : t('Pin to top')}
            className='text-muted-foreground hover:bg-muted hover:text-foreground grid size-6 cursor-pointer place-items-center rounded-md transition-colors'
          >
            {conv.pinned ? (
              <PinOff className='size-3 text-amber-500' />
            ) : (
              <Pin className='size-3' />
            )}
          </button>
          <button
            type='button'
            onClick={() => onRename(conv)}
            title={t('Rename conversation')}
            aria-label={t('Rename conversation')}
            className='text-muted-foreground hover:bg-muted hover:text-foreground grid size-6 cursor-pointer place-items-center rounded-md transition-colors'
          >
            <Pencil className='size-3' />
          </button>
          <button
            type='button'
            onClick={() => onDelete(conv)}
            title={t('Delete')}
            aria-label={t('Delete')}
            className='text-muted-foreground hover:bg-destructive/10 hover:text-destructive grid size-6 cursor-pointer place-items-center rounded-md transition-colors'
          >
            <Trash2 className='size-3' />
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className='flex h-full min-h-0 flex-1 flex-col'>
      <div className='shrink-0 space-y-2 px-3 pt-3 pb-2'>
        <Button
          type='button'
          variant='outline'
          size='sm'
          onClick={onNewChat}
          className='bg-card/90 hover:bg-card h-8 w-full justify-center gap-1.5 text-xs font-medium shadow-xs'
        >
          <MessageSquarePlus className='text-primary size-3.5' />
          <span>{t('New chat')}</span>
        </Button>

        {conversations.length > 3 && (
          <div className='relative'>
            <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2' />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('Search conversations...')}
              className='h-7 pr-7 pl-8 text-xs'
            />
            {query && (
              <button
                type='button'
                aria-label={t('Clear')}
                onClick={() => setQuery('')}
                className='text-muted-foreground hover:text-foreground absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer'
              >
                <X className='size-3' />
              </button>
            )}
          </div>
        )}
      </div>

      <div className='min-h-0 flex-1 overflow-y-auto px-2 pt-1 pb-3'>
        {filtered.length === 0 ? (
          <p className='text-muted-foreground px-2.5 py-3 text-xs'>
            {conversations.length === 0
              ? t('Your conversations will appear here.')
              : t('No matching conversations')}
          </p>
        ) : (
          <div className='space-y-2'>
            {pinnedList.length > 0 && (
              <div className='space-y-0.5'>
                <div className='text-muted-foreground px-2.5 py-1 text-[10px] font-medium tracking-wider uppercase'>
                  {t('Pinned')}
                </div>
                {pinnedList.map(renderRow)}
              </div>
            )}
            {regularList.length > 0 && (
              <div className='space-y-0.5'>
                {pinnedList.length > 0 && (
                  <div className='text-muted-foreground px-2.5 py-1 text-[10px] font-medium tracking-wider uppercase'>
                    {t('Recent')}
                  </div>
                )}
                {regularList.map(renderRow)}
              </div>
            )}
          </div>
        )}
      </div>

      <div className='border-border/60 shrink-0 border-t px-3.5 py-2.5'>
        <p className='text-muted-foreground text-[10.5px] leading-relaxed tabular-nums'>
          {t('{{count}}/{{max}} chats · {{size}} local', {
            count: conversations.length,
            max: MAX_CONVERSATIONS,
            size: formatStorageSize(storageBytes),
          })}
        </p>
      </div>
    </div>
  )
}

export function ChatSidebar(props: ChatSidebarProps) {
  const { t } = useTranslation()

  return (
    <>
      {!props.collapsed && (
        <aside className='border-border/70 bg-muted/20 hidden min-h-0 w-[248px] shrink-0 flex-col border-r lg:flex'>
          <div className='border-border/60 flex h-12 shrink-0 items-center gap-2 border-b px-4'>
            <History className='text-muted-foreground size-3.5' />
            <span className='text-foreground text-xs font-semibold tracking-tight'>
              {t('Conversations')}
            </span>
            <span className='bg-muted text-muted-foreground ml-auto rounded-full px-2 py-0.5 font-mono text-[10px] tabular-nums'>
              {props.conversations.length}
            </span>
          </div>
          <SidebarListBody
            conversations={props.conversations}
            activeId={props.activeId}
            generatingConversationId={props.generatingConversationId}
            storageBytes={props.storageBytes}
            onSelect={props.onSelect}
            onNewChat={props.onNewChat}
            onRename={props.onRename}
            onTogglePin={props.onTogglePin}
            onDelete={props.onDelete}
          />
        </aside>
      )}

      <Sheet open={props.mobileOpen} onOpenChange={props.onMobileOpenChange}>
        <SheetContent side='left' className='w-[290px] p-0 sm:max-w-[300px]'>
          <SheetHeader className='border-border/60 border-b px-4 py-3'>
            <SheetTitle className='flex items-center gap-2 text-sm'>
              <History className='size-4' />
              {t('Conversations')}
              <span className='bg-muted text-muted-foreground ml-auto rounded-full px-2 py-0.5 font-mono text-[10px] font-normal'>
                {props.conversations.length}
              </span>
            </SheetTitle>
          </SheetHeader>
          <div className='h-[calc(100dvh-3.5rem)] min-h-0'>
            <SidebarListBody
              conversations={props.conversations}
              activeId={props.activeId}
              generatingConversationId={props.generatingConversationId}
              storageBytes={props.storageBytes}
              onSelect={(id) => {
                props.onSelect(id)
                props.onMobileOpenChange(false)
              }}
              onNewChat={() => {
                props.onNewChat()
                props.onMobileOpenChange(false)
              }}
              onRename={props.onRename}
              onTogglePin={props.onTogglePin}
              onDelete={props.onDelete}
            />
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}
