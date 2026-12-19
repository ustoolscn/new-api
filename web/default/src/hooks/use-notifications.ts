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
import { useState, useMemo, useEffect, useRef, useCallback } from 'react'

import { useStatus } from '@/hooks/use-status'
import { useNotificationStore } from '@/stores/notification-store'

function hashString(input: string): string {
  let hash = 0
  if (!input) return '0'

  for (let i = 0; i < input.length; i += 1) {
    const chr = input.charCodeAt(i)
    hash = (hash << 5) - hash + chr
    hash |= 0
  }

  return hash.toString(36)
}

/**
 * Generate a unique key for an announcement
 * Prefer backend id, fall back to a content hash so edits register
 */
function getAnnouncementKey(item: Record<string, unknown>): string {
  if (!item) return ''

  if (item.id !== undefined && item.id !== null) {
    return `id:${item.id}`
  }

  const fingerprint = JSON.stringify({
    publishDate: (item?.publishDate as string) || '',
    content: ((item?.content as string) || '').trim(),
    extra: ((item?.extra as string) || '').trim(),
    type: (item?.type as string) || '',
    title: ((item?.title as string) || '').trim(),
    link: ((item?.link as string) || '').trim(),
  })
  return `hash:${hashString(fingerprint)}`
}

const autoOpenedNotificationSignatures = new Set<string>()

/**
 * Hook to manage unified Announcements notifications
 * Provides unread counts and read status management
 */
export function useNotifications(autoOpen = true) {
  const [popoverOpen, setPopoverOpen] = useState(false)
  const autoOpenRef = useRef<string | null>(null)

  // Fetch Announcements from status (same visibility rule as dashboard bulletin)
  const { status, loading: statusLoading } = useStatus()
  const announcementsEnabled = status
    ? status.announcements_enabled !== false
    : false
  const announcements = useMemo<Record<string, unknown>[]>(
    () =>
      announcementsEnabled && Array.isArray(status?.announcements)
        ? [...status.announcements]
            .filter(
              (item): item is Record<string, unknown> =>
                Boolean(item) && typeof item === 'object'
            )
            .sort((a, b) => {
              const aPinned = Boolean(a.pinned)
              const bPinned = Boolean(b.pinned)
              if (aPinned !== bPinned) return aPinned ? -1 : 1
              const aTime =
                typeof a.publishDate === 'string'
                  ? new Date(a.publishDate).getTime()
                  : 0
              const bTime =
                typeof b.publishDate === 'string'
                  ? new Date(b.publishDate).getTime()
                  : 0
              return bTime - aTime
            })
            .slice(0, 20)
        : [],
    [announcementsEnabled, status?.announcements]
  )

  const { markAnnouncementsRead, readAnnouncementKeys, isNoticeClosed } =
    useNotificationStore()

  const unreadAnnouncementKeys = useMemo(() => {
    const read = new Set(readAnnouncementKeys)
    return announcements
      .map(getAnnouncementKey)
      .filter((key) => key && !read.has(key))
  }, [announcements, readAnnouncementKeys])

  const unreadCount = unreadAnnouncementKeys.length

  const autoOpenSignature =
    !autoOpen || unreadCount === 0
      ? ''
      : JSON.stringify({ announcements: unreadAnnouncementKeys })

  const markAnnouncementsAsRead = useCallback(() => {
    if (announcements.length > 0) {
      const allKeys = announcements.map((item: Record<string, unknown>) =>
        getAnnouncementKey(item)
      )
      markAnnouncementsRead(allKeys)
    }
  }, [announcements, markAnnouncementsRead])

  const handleOpenPopover = useCallback(() => {
    markAnnouncementsAsRead()
    setPopoverOpen(true)
  }, [markAnnouncementsAsRead])

  useEffect(() => {
    if (
      statusLoading ||
      popoverOpen ||
      !autoOpenSignature ||
      isNoticeClosed() ||
      autoOpenRef.current === autoOpenSignature ||
      autoOpenedNotificationSignatures.has(autoOpenSignature)
    ) {
      return
    }

    autoOpenRef.current = autoOpenSignature
    autoOpenedNotificationSignatures.add(autoOpenSignature)
    handleOpenPopover()
  }, [
    handleOpenPopover,
    autoOpenSignature,
    isNoticeClosed,
    popoverOpen,
    statusLoading,
  ])

  const handlePopoverOpenChange = (open: boolean) => {
    if (open) {
      handleOpenPopover()
      return
    }

    setPopoverOpen(false)
  }

  return {
    announcements,
    loading: statusLoading,
    unreadCount,
    popoverOpen,
    setPopoverOpen: handlePopoverOpenChange,
    openPopover: handleOpenPopover,
    closePopover: () => setPopoverOpen(false),
  }
}
