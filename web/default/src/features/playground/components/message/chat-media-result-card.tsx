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
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Download,
  Film,
  ImagePlus,
  Loader2,
  Maximize2,
  RefreshCw,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { cn } from '@/lib/utils'

import { fetchPlaygroundVideoStatus } from '../../api'
import type { ChatMediaItem } from '../../types'

interface ChatMediaResultCardProps {
  item: ChatMediaItem
  onUpdateItem?: (next: ChatMediaItem) => void
  onPreviewImage?: (url: string) => void
  onUseReferenceImage?: (url: string) => void
}

/**
 * Z-API inspired media result card for skill-generated images and videos.
 * Automatically polls async video tasks via GET /pg/videos/:task_id until ready.
 */
export function ChatMediaResultCard({
  item,
  onUpdateItem,
  onPreviewImage,
  onUseReferenceImage,
}: ChatMediaResultCardProps) {
  const { t } = useTranslation()
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [pollError, setPollError] = useState(false)
  const [retryCount, setRetryCount] = useState(0)

  const isVideo = item.kind === 'video'
  const isPending = item.status === 'queued' || item.status === 'generating'
  const isFailed = item.status === 'failed'
  const isCompleted = item.status === 'completed' && item.outputs.length > 0
  const primaryOutput = item.outputs[0] || ''

  // Auto-poll async video tasks until completion or failure
  useEffect(() => {
    if (!isVideo || !item.taskId || !isPending) return

    let active = true
    let timer: number | undefined
    const controller = new AbortController()

    const poll = async () => {
      try {
        const res = await fetchPlaygroundVideoStatus(
          item.taskId!,
          controller.signal
        )
        if (!active) return
        setPollError(false)

        const nextOutputs = res.videoUrl ? [res.videoUrl] : item.outputs
        const nextItem: ChatMediaItem = {
          ...item,
          status: res.status,
          progress: res.progress ?? item.progress,
          outputs: nextOutputs,
          error: res.error ?? item.error,
          seconds: res.seconds ?? item.seconds,
          size: res.size ?? item.size,
          elapsedMs:
            res.status === 'completed'
              ? Date.now() - item.createdAt
              : item.elapsedMs,
        }
        onUpdateItem?.(nextItem)

        if (res.status === 'queued' || res.status === 'generating') {
          timer = window.setTimeout(() => void poll(), 4000)
        }
      } catch {
        if (!active || controller.signal.aborted) return
        setPollError(true)
        timer = window.setTimeout(() => void poll(), 5000)
      }
    }

    timer = window.setTimeout(() => void poll(), 2500)
    return () => {
      active = false
      if (timer !== undefined) window.clearTimeout(timer)
      controller.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isVideo, item.taskId, item.status, retryCount])

  const statusText = isFailed
    ? t('Generation failed')
    : isCompleted
      ? t('Completed')
      : item.status === 'queued'
        ? t('Queued')
        : t('Generating')

  const progressBadge =
    isPending && item.progress !== undefined && item.progress !== ''
      ? typeof item.progress === 'number'
        ? `${item.progress}%`
        : String(item.progress)
      : ''

  return (
    <figure
      className={cn(
        'border-border/75 bg-card/85 mt-2.5 overflow-hidden rounded-xl border shadow-xs',
        isVideo ? 'max-w-[560px]' : 'max-w-[380px]',
        isFailed && 'border-destructive/40'
      )}
    >
      {/* Visual preview area */}
      <div
        className={cn(
          'bg-muted/35 relative flex items-center justify-center overflow-hidden',
          isVideo ? 'aspect-video w-full' : 'min-h-[220px] w-full'
        )}
      >
        {isCompleted ? (
          isVideo ? (
            <video
              src={primaryOutput}
              controls
              playsInline
              preload='metadata'
              className='h-full w-full bg-black object-contain'
            />
          ) : (
            <>
              <img
                src={primaryOutput}
                alt={item.prompt}
                onClick={() => onPreviewImage?.(primaryOutput)}
                className='max-h-[380px] w-full cursor-zoom-in object-cover transition-transform duration-300 hover:scale-[1.01]'
              />
              {onPreviewImage && (
                <button
                  type='button'
                  onClick={() => onPreviewImage(primaryOutput)}
                  title={t('Preview')}
                  className='bg-background/80 text-foreground hover:bg-background absolute top-2 right-2 flex size-7 cursor-pointer items-center justify-center rounded-md border shadow-xs backdrop-blur-sm'
                >
                  <Maximize2 className='size-3.5' />
                </button>
              )}
            </>
          )
        ) : (
          <div className='flex flex-col items-center justify-center px-6 py-10 text-center'>
            {isFailed ? (
              <AlertTriangle className='text-destructive size-7' />
            ) : (
              <Loader2 className='text-primary size-7 animate-spin' />
            )}
            <p
              className={cn(
                'mt-3 text-xs font-medium',
                isFailed ? 'text-destructive' : 'text-foreground'
              )}
            >
              {statusText}
              {progressBadge ? ` · ${progressBadge}` : ''}
            </p>
            <p className='text-muted-foreground mt-1 max-w-[320px] text-[11px] leading-relaxed'>
              {isFailed
                ? item.error || t('Generation did not complete')
                : isVideo
                  ? t(
                      'You can keep chatting; the video will appear here automatically when ready.'
                    )
                  : t('Generating with {{model}}...', { model: item.model })}
            </p>
          </div>
        )}
      </div>

      {pollError && isPending && (
        <div className='border-border/60 bg-amber-500/10 text-amber-700 dark:text-amber-300 flex items-center gap-2 border-t px-3 py-1.5 text-[11px]'>
          <RefreshCw className='size-3 shrink-0 animate-spin' />
          <span className='min-w-0 flex-1'>
            {t('Status polling interrupted, retrying automatically...')}
          </span>
          <button
            type='button'
            onClick={() => {
              setPollError(false)
              setRetryCount((n) => n + 1)
            }}
            className='shrink-0 cursor-pointer underline underline-offset-2'
          >
            {t('Retry')}
          </button>
        </div>
      )}

      {/* Footer status & actions bar */}
      <div className='border-border/60 flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2 text-[11px]'>
        <div className='text-muted-foreground flex min-w-0 flex-1 items-center gap-1.5'>
          {isCompleted ? (
            <CheckCircle2 className='size-3.5 shrink-0 text-emerald-500' />
          ) : isFailed ? (
            <AlertTriangle className='text-destructive size-3.5 shrink-0' />
          ) : (
            <Loader2 className='text-primary size-3.5 shrink-0 animate-spin' />
          )}
          <span className='text-foreground/90 truncate font-medium'>
            {statusText}
          </span>
          <span className='opacity-50'>·</span>
          <span className='truncate font-mono'>{item.model}</span>
        </div>

        <div className='flex shrink-0 items-center gap-1'>
          {!isVideo && isCompleted && onUseReferenceImage && (
            <button
              type='button'
              onClick={() => onUseReferenceImage(primaryOutput)}
              className='text-muted-foreground hover:bg-muted/70 hover:text-foreground inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors'
            >
              <ImagePlus className='size-3' />
              <span>{t('Use as reference')}</span>
            </button>
          )}

          <button
            type='button'
            onClick={() => setDetailsOpen((v) => !v)}
            aria-expanded={detailsOpen}
            className='text-muted-foreground hover:bg-muted/70 hover:text-foreground inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors'
          >
            <span>{t('Details')}</span>
            <ChevronDown
              className={cn(
                'size-3 transition-transform',
                detailsOpen && 'rotate-180'
              )}
            />
          </button>

          {isCompleted && primaryOutput && (
            <a
              href={primaryOutput}
              download={`${item.id}.${isVideo ? 'mp4' : 'png'}`}
              target='_blank'
              rel='noopener noreferrer'
              className='bg-primary text-primary-foreground hover:bg-primary/90 inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors'
            >
              <Download className='size-3' />
              <span>{t('Download')}</span>
            </a>
          )}
        </div>
      </div>

      {/* Expandable metadata details */}
      {detailsOpen && (
        <div className='border-border/60 bg-muted/20 border-t px-3 py-2.5 text-[11px]'>
          <dl className='grid grid-cols-2 gap-x-4 gap-y-1.5'>
            <div>
              <dt className='text-muted-foreground text-[10px]'>{t('Type')}</dt>
              <dd className='text-foreground inline-flex items-center gap-1 font-medium'>
                {isVideo ? (
                  <Film className='size-3' />
                ) : (
                  <ImagePlus className='size-3' />
                )}
                {isVideo ? t('Video') : t('Image')}
              </dd>
            </div>
            <div>
              <dt className='text-muted-foreground text-[10px]'>{t('Model')}</dt>
              <dd className='text-foreground truncate font-mono'>{item.model}</dd>
            </div>
            {item.size && (
              <div>
                <dt className='text-muted-foreground text-[10px]'>{t('Size')}</dt>
                <dd className='text-foreground font-mono'>{item.size}</dd>
              </div>
            )}
            {isVideo && item.seconds && (
              <div>
                <dt className='text-muted-foreground text-[10px]'>
                  {t('Duration')}
                </dt>
                <dd className='text-foreground font-mono'>{item.seconds}s</dd>
              </div>
            )}
            {item.elapsedMs != null && (
              <div>
                <dt className='text-muted-foreground text-[10px]'>
                  {t('Elapsed')}
                </dt>
                <dd className='text-foreground font-mono'>
                  {(item.elapsedMs / 1000).toFixed(2)}s
                </dd>
              </div>
            )}
            <div className='col-span-2'>
              <dt className='text-muted-foreground text-[10px]'>
                {t('Prompt')}
              </dt>
              <dd className='text-foreground/90 mt-0.5 max-h-20 overflow-y-auto break-words whitespace-pre-wrap'>
                {item.prompt || '—'}
              </dd>
            </div>
          </dl>
        </div>
      )}
    </figure>
  )
}
