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
  Cloud,
  History,
  Loader2,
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

import type { ChatConversation } from '../../types'

type ChatSidebarProps = {
  conversations: ChatConversation[]
  activeId: string | null
  runningConversationIds: ReadonlySet<string>
  completedUnreadIds: ReadonlySet<string>
  isLoadingList?: boolean
  collapsed: boolean
  mobileOpen: boolean
  onMobileOpenChange: (open: boolean) => void
  onSelect: (id: string) => void
  onNewChat: () => void
  onRename: (conversation: ChatConversation) => void
  onTogglePin: (conversation: ChatConversation) => void
  onDelete: (conversation: ChatConversation) => void
}

function SidebarListBody({
  conversations,
  activeId,
  runningConversationIds,
  completedUnreadIds,
  isLoadingList = false,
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

  const runningCount = runningConversationIds.size

  const renderRow = (conv: ChatConversation) => {
    const isActive = conv.id === activeId
    const isLive = runningConversationIds.has(conv.id)
    const isUnreadDone = !isLive && completedUnreadIds.has(conv.id)
    const displayTitle = conv.title.trim() || t('New chat')

    const renderStatusIndicator = () => {
      if (isLive) {
        return (
          <Loader2
            aria-label={t('Responding...')}
            className='text-primary size-3.5 shrink-0 animate-spin'
          />
        )
      }
      if (isUnreadDone) {
        return (
          <span
            aria-label={t('New response ready')}
            title={t('New response ready')}
            className='size-2 shrink-0 rounded-full bg-emerald-500'
          />
        )
      }
      return null
    }

    return (
      <div
        key={conv.id}
        data-active={isActive ? 'true' : undefined}
        className={cn(
          'group/conv relative flex items-center rounded-lg border transition-colors',
          isActive
            ? 'border-primary/35 bg-primary/10 shadow-xs'
            : 'hover:bg-muted/60 border-transparent'
        )}
      >
        {isActive && (
          <span
            aria-hidden='true'
            className='bg-primary pointer-events-none absolute inset-y-1.5 left-0 w-[3px] rounded-full'
          />
        )}

        <button
          type='button'
          aria-current={isActive ? 'page' : undefined}
          onClick={() => onSelect(conv.id)}
          className='flex h-9 min-w-0 flex-1 cursor-pointer items-center gap-2 pr-2 pl-3 text-left sm:group-hover/conv:pr-20 sm:focus-within:pr-20'
        >
          {renderStatusIndicator()}
          <span
            title={displayTitle}
            className={cn(
              'min-w-0 flex-1 truncate text-xs',
              isActive
                ? 'text-foreground font-semibold'
                : 'text-muted-foreground group-hover/conv:text-foreground'
            )}
          >
            {displayTitle}
          </span>
        </button>

        <div className='bg-transparent flex shrink-0 items-center pr-1 sm:pointer-events-none sm:absolute sm:inset-y-0 sm:right-1 sm:opacity-0 sm:transition-opacity sm:group-hover/conv:pointer-events-auto sm:group-hover/conv:opacity-100 sm:focus-within:pointer-events-auto sm:focus-within:opacity-100'>
          <button
            type='button'
            onClick={(e) => {
              e.stopPropagation()
              onTogglePin(conv)
            }}
            title={conv.pinned ? t('Unpin') : t('Pin to top')}
            aria-label={conv.pinned ? t('Unpin') : t('Pin to top')}
            className='text-muted-foreground hover:bg-background/90 hover:text-foreground grid size-6 cursor-pointer place-items-center rounded-md transition-colors'
          >
            {conv.pinned ? (
              <PinOff className='size-3 text-amber-500' />
            ) : (
              <Pin className='size-3' />
            )}
          </button>
          <button
            type='button'
            onClick={(e) => {
              e.stopPropagation()
              onRename(conv)
            }}
            title={t('Rename conversation')}
            aria-label={t('Rename conversation')}
            className='text-muted-foreground hover:bg-background/90 hover:text-foreground grid size-6 cursor-pointer place-items-center rounded-md transition-colors'
          >
            <Pencil className='size-3' />
          </button>
          <button
            type='button'
            onClick={(e) => {
              e.stopPropagation()
              onDelete(conv)
            }}
            title={t('Delete')}
            aria-label={t('Delete')}
            className='text-muted-foreground hover:bg-destructive/15 hover:text-destructive grid size-6 cursor-pointer place-items-center rounded-md transition-colors'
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
        {(() => {
          if (isLoadingList && conversations.length === 0) {
            return (
              <div className='text-muted-foreground flex items-center gap-2 px-2.5 py-3 text-xs'>
                <Loader2 className='size-3.5 animate-spin' />
                <span>{t('Loading...')}</span>
              </div>
            )
          }
          if (filtered.length === 0) {
            return (
              <p className='text-muted-foreground px-2.5 py-3 text-xs'>
                {conversations.length === 0
                  ? t('Your conversations will appear here.')
                  : t('No matching conversations')}
              </p>
            )
          }
          return (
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
          )
        })()}
      </div>

      <div className='border-border/60 shrink-0 border-t px-3.5 py-2.5'>
        <div className='text-muted-foreground flex items-center gap-1.5 text-[10.5px] leading-relaxed tabular-nums'>
          <Cloud className='size-3 shrink-0 opacity-75' />
          <span className='truncate'>
            {t('{{count}} chats · synced', {
              count: conversations.length,
            })}
          </span>
          {runningCount > 0 && (
            <span className='text-primary ml-auto inline-flex shrink-0 items-center gap-1 font-medium'>
              <Loader2 className='size-2.5 animate-spin' />
              {t('{{count}} running', { count: runningCount })}
            </span>
          )}
        </div>
      </div>
    </div>
  )
}

export function ChatSidebar(props: ChatSidebarProps) {
  const { t } = useTranslation()
  const runningCount = props.runningConversationIds.size

  return (
    <>
      {!props.collapsed && (
        <aside className='border-border/70 bg-muted/20 hidden min-h-0 w-[256px] shrink-0 flex-col border-r lg:flex'>
          <div className='border-border/60 flex h-12 shrink-0 items-center gap-2 border-b px-4'>
            <History className='text-muted-foreground size-3.5' />
            <span className='text-foreground text-xs font-semibold tracking-tight'>
              {t('Conversations')}
            </span>
            <div className='ml-auto flex items-center gap-1.5'>
              {runningCount > 0 && (
                <span
                  title={t('{{count}} running', { count: runningCount })}
                  className='bg-primary/12 text-primary inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums'
                >
                  <Loader2 className='size-2.5 animate-spin' />
                  {runningCount}
                </span>
              )}
              <span className='bg-muted text-muted-foreground rounded-full px-2 py-0.5 font-mono text-[10px] tabular-nums'>
                {props.conversations.length}
              </span>
            </div>
          </div>
          <SidebarListBody
            conversations={props.conversations}
            activeId={props.activeId}
            runningConversationIds={props.runningConversationIds}
            completedUnreadIds={props.completedUnreadIds}
            isLoadingList={props.isLoadingList}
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
              runningConversationIds={props.runningConversationIds}
              completedUnreadIds={props.completedUnreadIds}
              isLoadingList={props.isLoadingList}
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
