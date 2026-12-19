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
import { CalendarClock, Megaphone, Pin } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { RichContent } from '@/components/rich-content'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import { getAnnouncementColorClass } from '@/lib/colors'
import { formatDateTimeObject } from '@/lib/time'
import { cn } from '@/lib/utils'

interface AnnouncementDetailModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  announcement: {
    title?: string
    content?: string
    tag?: string
    type?: string
    pinned?: boolean
    publishDate?: string
    extra?: string
  } | null
}

function getAccentStripClass(type?: string, pinned?: boolean): string {
  if (pinned || type === 'warning') {
    return 'from-amber-400 via-amber-500 to-orange-400'
  }
  if (type === 'success') {
    return 'from-emerald-400 via-emerald-500 to-teal-400'
  }
  if (type === 'error') {
    return 'from-rose-400 via-rose-500 to-red-400'
  }
  return 'from-primary/80 via-primary to-sky-400'
}

export function AnnouncementDetailModal({
  open,
  onOpenChange,
  announcement,
}: AnnouncementDetailModalProps) {
  const { t } = useTranslation()
  const formattedDate = announcement?.publishDate
    ? formatDateTimeObject(new Date(announcement.publishDate))
    : ''

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='gap-0 overflow-hidden p-0 sm:max-w-xl'>
        {/* Top mood strip */}
        <div
          aria-hidden='true'
          className={cn(
            'h-1 w-full bg-gradient-to-r',
            getAccentStripClass(announcement?.type, announcement?.pinned)
          )}
        />

        {/* Editorial header */}
        <div className='border-border/60 flex items-start gap-3.5 border-b px-6 pt-5 pb-4 pr-12'>
          <div
            className={cn(
              'mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl border',
              announcement?.pinned
                ? 'border-amber-400/40 bg-amber-500/12 text-amber-700 dark:border-amber-400/30 dark:bg-amber-500/15 dark:text-amber-300'
                : 'border-primary/25 bg-primary/10 text-primary'
            )}
          >
            {announcement?.pinned ? (
              <Pin className='size-4 rotate-12' />
            ) : (
              <Megaphone className='size-4' />
            )}
          </div>

          <div className='min-w-0 flex-1 space-y-1.5'>
            <div className='flex flex-wrap items-center gap-2'>
              <DialogTitle className='text-base font-semibold tracking-tight'>
                {announcement?.title?.trim() || t('Announcements')}
              </DialogTitle>
              {announcement?.pinned ? (
                <Badge
                  variant='secondary'
                  className='h-5 gap-1 border-amber-500/30 bg-amber-500/12 px-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-300'
                >
                  <Pin className='size-2.5' />
                  {t('Pinned')}
                </Badge>
              ) : null}
            </div>

            <DialogDescription className='flex items-center gap-2 text-xs'>
              <span
                className={cn(
                  'inline-block size-1.5 shrink-0 rounded-full',
                  getAnnouncementColorClass(announcement?.type)
                )}
              />
              {formattedDate ? (
                <span className='inline-flex items-center gap-1.5 font-mono tabular-nums'>
                  <CalendarClock className='size-3.5 opacity-70' />
                  {formattedDate}
                </span>
              ) : (
                <span>{t('Latest platform updates and notices')}</span>
              )}
            </DialogDescription>
          </div>
        </div>

        {/* Clean reading body */}
        <div className='max-h-[min(60vh,520px)] overflow-y-auto px-6 py-5'>
          <div className='space-y-4'>
            {announcement?.content ? (
              <div className='text-foreground/95 text-[14.5px] leading-7'>
                <RichContent breaks content={announcement.content} />
              </div>
            ) : null}

            {announcement?.extra ? (
              <div className='border-primary/35 bg-muted/35 text-muted-foreground rounded-lg border-l-2 px-4 py-3 text-xs leading-relaxed'>
                <RichContent breaks content={announcement.extra} />
              </div>
            ) : null}
          </div>
        </div>

        {/* Compact footer */}
        <div className='border-border/60 bg-muted/20 flex items-center justify-end border-t px-6 py-3'>
          <Button
            type='button'
            size='sm'
            variant='outline'
            className='px-4'
            onClick={() => onOpenChange(false)}
          >
            {t('Close')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
