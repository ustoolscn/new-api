/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import type { ColumnDef } from '@tanstack/react-table'
import { Download, ExternalLink, Film, ImageIcon, Music } from 'lucide-react'
/* eslint-disable react-refresh/only-export-components */
import { useState, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { StatusBadge } from '@/components/status-badge'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { getUserAvatarFallback, getUserAvatarStyle } from '@/lib/avatar'
import { formatTimestampToDate } from '@/lib/format'
import { cn } from '@/lib/utils'

import { TASK_ACTIONS, TASK_STATUS } from '../../constants'
import { taskActionMapper, taskStatusMapper } from '../../lib/mappers'
import type { TaskLog } from '../../types'
import {
  AudioPreviewDialog,
  type AudioClip,
} from '../dialogs/audio-preview-dialog'
import { FailReasonDialog } from '../dialogs/fail-reason-dialog'
import { ImageDialog } from '../dialogs/image-dialog'
import { useUsageLogsContext } from '../usage-logs-provider'
import {
  createDurationColumn,
  createChannelColumn,
  createProgressColumn,
} from './column-helpers'

function parseTaskData(data: unknown): unknown[] {
  if (Array.isArray(data)) return data
  if (data && typeof data === 'object') return [data]
  if (typeof data === 'string') {
    try {
      const parsed = JSON.parse(data)
      if (Array.isArray(parsed)) return parsed
      if (parsed && typeof parsed === 'object') return [parsed]
      return []
    } catch {
      return []
    }
  }
  return []
}

const IMAGE_URL_RE = /\.(png|jpe?g|webp|gif|bmp|avif)(\?|$)/i
const VIDEO_URL_RE = /\.(mp4|webm|mov|m4v)(\?|$)/i

function isHttpOrDataUrl(v: unknown): v is string {
  return (
    typeof v === 'string' &&
    (v.startsWith('http://') ||
      v.startsWith('https://') ||
      v.startsWith('data:image/') ||
      v.startsWith('/'))
  )
}

function isImageAction(action?: string, platform?: string): boolean {
  const a = (action || '').toUpperCase()
  const p = (platform || '').toLowerCase()
  return (
    p === 'image' ||
    p === 'mj' ||
    p === 'midjourney' ||
    a.includes('IMAGE') ||
    a === 'IMAGINE' ||
    a === 'UPSCALE' ||
    a === 'VARIATION' ||
    a === 'BLEND' ||
    a === 'INPAINT' ||
    a === 'REROLL'
  )
}

function isVideoAction(action?: string): boolean {
  return (
    action === TASK_ACTIONS.GENERATE ||
    action === TASK_ACTIONS.TEXT_GENERATE ||
    action === TASK_ACTIONS.FIRST_TAIL_GENERATE ||
    action === TASK_ACTIONS.REFERENCE_GENERATE ||
    action === TASK_ACTIONS.REMIX_GENERATE
  )
}

function buildTaskMediaProxyUrl(
  taskId: string,
  kind: 'image' | 'video' | 'audio' | 'cover',
  opts?: { index?: number; download?: boolean }
): string {
  const params = new URLSearchParams({ kind })
  if (opts?.index && opts.index > 0) {
    params.set('index', String(opts.index))
  }
  if (opts?.download) {
    params.set('download', '1')
  }
  return `/api/task/${encodeURIComponent(taskId)}/media?${params.toString()}`
}

function toDisplayUrl(url: string): string {
  if (url.startsWith('/') && typeof window !== 'undefined') {
    return `${window.location.origin}${url}`
  }
  return url
}

function extractTaskMedia(log: TaskLog): {
  kind: 'image' | 'video' | 'audio' | 'none'
  previewUrl?: string
  downloadUrl?: string
  imageUrls: string[]
  imageDownloadUrls: string[]
} {
  const dataItems = parseTaskData(log.data)
  if (
    log.platform === 'suno' &&
    dataItems.some(
      (c) =>
        c && typeof c === 'object' && (c as Record<string, unknown>).audio_url
    )
  ) {
    return {
      kind: 'audio',
      downloadUrl: log.task_id
        ? buildTaskMediaProxyUrl(log.task_id, 'audio', { download: true })
        : undefined,
      imageUrls: [],
      imageDownloadUrls: [],
    }
  }

  const rawImageUrls: string[] = []
  const addImage = (u: unknown) => {
    if (isHttpOrDataUrl(u) && !rawImageUrls.includes(u)) {
      rawImageUrls.push(u)
    }
  }

  for (const item of dataItems) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    if (isHttpOrDataUrl(rec.image_url)) addImage(rec.image_url)
    if (
      isHttpOrDataUrl(rec.url) &&
      (IMAGE_URL_RE.test(rec.url) || isImageAction(log.action, log.platform))
    ) {
      addImage(rec.url)
    }
  }

  let candidateUrl: string | undefined
  if (isHttpOrDataUrl(log.result_url)) {
    candidateUrl = log.result_url
  } else if (isHttpOrDataUrl(log.fail_reason)) {
    candidateUrl = log.fail_reason
  }

  if (
    rawImageUrls.length > 0 ||
    (candidateUrl &&
      (IMAGE_URL_RE.test(candidateUrl) ||
        candidateUrl.startsWith('data:image/') ||
        isImageAction(log.action, log.platform)))
  ) {
    if (candidateUrl) addImage(candidateUrl)
    const proxiedImages = rawImageUrls.map((raw, idx) =>
      log.task_id && !raw.startsWith('data:image/')
        ? buildTaskMediaProxyUrl(log.task_id, 'image', { index: idx })
        : raw
    )
    const proxiedDownloads = rawImageUrls.map((raw, idx) =>
      log.task_id && !raw.startsWith('data:image/')
        ? buildTaskMediaProxyUrl(log.task_id, 'image', {
            index: idx,
            download: true,
          })
        : raw
    )
    return {
      kind: 'image',
      previewUrl: proxiedImages[0],
      downloadUrl: proxiedDownloads[0],
      imageUrls: proxiedImages,
      imageDownloadUrls: proxiedDownloads,
    }
  }

  if (
    isVideoAction(log.action) ||
    (candidateUrl && VIDEO_URL_RE.test(candidateUrl))
  ) {
    const videoPreview = log.task_id
      ? buildTaskMediaProxyUrl(log.task_id, 'video')
      : candidateUrl
    const videoDownload = log.task_id
      ? buildTaskMediaProxyUrl(log.task_id, 'video', { download: true })
      : candidateUrl
    if (videoPreview) {
      return {
        kind: 'video',
        previewUrl: videoPreview,
        downloadUrl: videoDownload || videoPreview,
        imageUrls: [],
        imageDownloadUrls: [],
      }
    }
  }

  return { kind: 'none', imageUrls: [], imageDownloadUrls: [] }
}

function AudioPreviewCell({ log }: { log: TaskLog }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const clips = useMemo(() => {
    const data = parseTaskData(log.data)
    const rawClips = data.filter(
      (c): c is AudioClip =>
        Boolean(c) &&
        typeof c === 'object' &&
        Boolean((c as Record<string, unknown>).audio_url)
    )
    if (!log.task_id) return rawClips
    return rawClips.map((clip, idx) => ({
      ...clip,
      audio_url: buildTaskMediaProxyUrl(log.task_id, 'audio', { index: idx }),
      image_url:
        clip.image_url || clip.image_large_url
          ? buildTaskMediaProxyUrl(log.task_id, 'cover', { index: idx })
          : undefined,
      image_large_url: undefined,
    }))
  }, [log.data, log.task_id])

  if (clips.length === 0) return null

  return (
    <>
      <button
        type='button'
        className='group flex cursor-pointer items-center gap-1.5 text-left text-xs'
        onClick={() => setOpen(true)}
      >
        <Music className='text-primary size-3.5' />
        <span className='text-foreground leading-snug group-hover:underline'>
          {t('Click to preview audio')}
        </span>
      </button>
      <AudioPreviewDialog open={open} onOpenChange={setOpen} clips={clips} />
    </>
  )
}

function ImageResultCell({
  imageUrl,
  imageUrls,
  downloadUrls,
  count,
  taskId,
}: {
  imageUrl: string
  imageUrls: string[]
  downloadUrls: string[]
  count: number
  taskId: string
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type='button'
        onClick={() => setOpen(true)}
        className='group inline-flex cursor-pointer items-center gap-2 text-left'
        title={t('Click to view image')}
      >
        <div className='border-border/70 bg-muted/40 relative size-10 shrink-0 overflow-hidden rounded-md border'>
          <img
            src={imageUrl}
            alt={t('Generated image')}
            className='size-full object-cover transition-transform duration-200 group-hover:scale-105'
            loading='lazy'
          />
        </div>
        <div className='flex flex-col leading-tight'>
          <span className='text-foreground inline-flex items-center gap-1 text-xs font-medium group-hover:underline'>
            <ImageIcon className='text-primary size-3' />
            {t('Preview image')}
          </span>
          {count > 1 ? (
            <span className='text-muted-foreground text-[10px]'>
              {count} {t('images')}
            </span>
          ) : null}
        </div>
      </button>
      <ImageDialog
        open={open}
        onOpenChange={setOpen}
        imageUrl={imageUrl}
        imageUrls={imageUrls}
        downloadUrls={downloadUrls}
        taskId={taskId}
      />
    </>
  )
}

function VideoResultCell({
  videoUrl,
  downloadUrl,
  taskId,
}: {
  videoUrl: string
  downloadUrl?: string
  taskId: string
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const displayUrl = toDisplayUrl(videoUrl)
  return (
    <>
      <button
        type='button'
        onClick={() => setOpen(true)}
        className='border-border/70 bg-muted/35 hover:border-primary/40 hover:bg-primary/5 inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium transition-colors'
      >
        <Film className='text-primary size-3.5' />
        <span>{t('Preview video')}</span>
      </button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t('Video Preview')}
        description={taskId ? `${t('Task ID:')} ${taskId}` : undefined}
        contentClassName='sm:max-w-3xl'
        contentHeight='auto'
      >
        <div className='space-y-3 py-2'>
          <div className='bg-black/90 flex max-h-[520px] items-center justify-center overflow-hidden rounded-lg border'>
            <video
              src={videoUrl}
              controls
              playsInline
              className='max-h-[520px] w-full object-contain'
            />
          </div>
          <div className='bg-muted flex flex-wrap items-center justify-between gap-2 rounded-md p-3'>
            <p className='text-muted-foreground min-w-0 flex-1 font-mono text-xs break-all'>
              {displayUrl}
            </p>
            <div className='flex shrink-0 items-center gap-1.5'>
              <Button
                size='sm'
                variant='outline'
                render={
                  <a href={videoUrl} target='_blank' rel='noopener noreferrer' />
                }
              >
                <ExternalLink className='size-3.5' />
                {t('Open')}
              </Button>
              <Button
                size='sm'
                render={
                  <a
                    href={downloadUrl || videoUrl}
                    download
                    target='_blank'
                    rel='noopener noreferrer'
                  />
                }
              >
                <Download className='size-3.5' />
                {t('Download')}
              </Button>
            </div>
          </div>
        </div>
      </Dialog>
    </>
  )
}

export function useTaskLogsColumns(isAdmin: boolean): ColumnDef<TaskLog>[] {
  const { t } = useTranslation()
  const columns: ColumnDef<TaskLog>[] = [
    {
      accessorKey: 'submit_time',
      header: t('Submit Time'),
      cell: ({ row }) => {
        const log = row.original
        const submitTime = row.getValue('submit_time') as number

        return (
          <div className='flex min-w-0 flex-col gap-0.5'>
            <span className='truncate font-mono text-xs tabular-nums'>
              {formatTimestampToDate(submitTime, 'seconds')}
            </span>
            {log.finish_time ? (
              <span className='text-muted-foreground/60 truncate font-mono text-[11px] tabular-nums'>
                {formatTimestampToDate(log.finish_time, 'seconds')}
              </span>
            ) : (
              <span className='text-muted-foreground/50 text-[11px]'>-</span>
            )}
          </div>
        )
      },
      size: 180,
    },
  ]

  if (isAdmin) {
    columns.push(createChannelColumn<TaskLog>({ headerLabel: t('Channel') }), {
      id: 'user',
      header: t('User'),
      accessorFn: (row) => row.username || row.user_id,
      cell: function UserCell({ row }) {
        const { sensitiveVisible, setSelectedUserId, setUserInfoDialogOpen } =
          useUsageLogsContext()
        const log = row.original
        const displayName = log.username || String(log.user_id || '?')

        return (
          <button
            type='button'
            className='flex items-center gap-1.5 text-left'
            onClick={(e) => {
              e.stopPropagation()
              setSelectedUserId(log.user_id)
              setUserInfoDialogOpen(true)
            }}
          >
            <Avatar className='ring-border/60 size-6 ring-1 max-sm:hidden'>
              <AvatarFallback
                className={cn(
                  'text-[11px] font-semibold',
                  !sensitiveVisible && 'bg-muted text-muted-foreground'
                )}
                style={
                  sensitiveVisible ? getUserAvatarStyle(displayName) : undefined
                }
              >
                {sensitiveVisible ? getUserAvatarFallback(displayName) : '•'}
              </AvatarFallback>
            </Avatar>
            <span className='text-muted-foreground truncate text-sm hover:underline'>
              {sensitiveVisible ? displayName : '••••'}
            </span>
          </button>
        )
      },
    })
  }

  columns.push(
    {
      accessorKey: 'task_id',
      header: t('Task ID'),
      cell: ({ row }) => {
        const log = row.original
        const taskId = row.getValue('task_id') as string
        if (!taskId) {
          return <span className='text-muted-foreground/60 text-xs'>-</span>
        }
        return (
          <div className='flex max-w-[180px] flex-col gap-0.5'>
            <StatusBadge
              label={taskId}
              copyText={taskId}
              variant='neutral'
              size='sm'
              className='border-border/60 bg-muted/30 !text-foreground max-w-full truncate rounded-md border px-1.5 py-0.5 font-mono'
            />
            <span className='text-muted-foreground/60 truncate text-[11px]'>
              {t(log.platform)} · {t(taskActionMapper.getLabel(log.action))}
            </span>
          </div>
        )
      },
      meta: { mobileTitle: true },
    },
    createDurationColumn<TaskLog>({
      submitTimeKey: 'submit_time',
      finishTimeKey: 'finish_time',
      unit: 'seconds',
      headerLabel: t('Duration'),
      warningThresholdSec: 300,
    }),
    {
      accessorKey: 'status',
      header: t('Status'),
      cell: ({ row }) => {
        const status = row.getValue('status') as string
        return (
          <StatusBadge
            label={t(taskStatusMapper.getLabel(status, status || 'Submitting'))}
            variant={taskStatusMapper.getVariant(status)}
            size='sm'
            copyable={false}
            className='-ml-1.5'
          />
        )
      },
    },
    createProgressColumn<TaskLog>({ headerLabel: t('Progress') }),
    {
      accessorKey: 'fail_reason',
      header: t('Result / Details'),
      cell: function DetailsCell({ row }) {
        const log = row.original
        const failReason = row.getValue('fail_reason') as string
        const isSuccess = log.status === TASK_STATUS.SUCCESS
        const [dialogOpen, setDialogOpen] = useState(false)

        if (isSuccess) {
          const media = extractTaskMedia(log)
          if (media.kind === 'audio') {
            return <AudioPreviewCell log={log} />
          }
          if (media.kind === 'image' && media.previewUrl) {
            return (
              <ImageResultCell
                imageUrl={media.previewUrl}
                imageUrls={media.imageUrls}
                downloadUrls={media.imageDownloadUrls}
                count={media.imageUrls.length}
                taskId={log.task_id}
              />
            )
          }
          if (media.kind === 'video' && media.previewUrl) {
            return (
              <VideoResultCell
                videoUrl={media.previewUrl}
                downloadUrl={media.downloadUrl}
                taskId={log.task_id}
              />
            )
          }
        }

        if (!failReason) {
          return <span className='text-muted-foreground/60 text-xs'>-</span>
        }

        return (
          <>
            <button
              type='button'
              className='group flex max-w-[200px] items-center gap-1 text-left text-xs'
              onClick={() => setDialogOpen(true)}
              title={t('Click to view full error message')}
            >
              <span className='truncate leading-snug text-red-600 group-hover:underline dark:text-red-400'>
                {failReason}
              </span>
            </button>
            <FailReasonDialog
              failReason={failReason}
              open={dialogOpen}
              onOpenChange={setDialogOpen}
            />
          </>
        )
      },
      size: 210,
      maxSize: 240,
    },
    {
      id: 'download_link',
      header: t('Download'),
      cell: ({ row }) => {
        const log = row.original
        if (log.status !== TASK_STATUS.SUCCESS) {
          return <span className='text-muted-foreground/60 text-xs'>-</span>
        }
        const media = extractTaskMedia(log)
        const href = media.downloadUrl
        if (!href) {
          return <span className='text-muted-foreground/60 text-xs'>-</span>
        }

        return (
          <a
            href={href}
            download
            target='_blank'
            rel='noopener noreferrer'
            className='text-primary inline-flex items-center gap-1 text-xs font-medium hover:underline'
            onClick={(event) => event.stopPropagation()}
          >
            <Download className='size-3.5' />
            {t('Download')}
          </a>
        )
      },
      size: 110,
    }
  )

  return columns
}
