/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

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
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Expand,
  Timer,
  Play,
  Square,
} from 'lucide-react'
import { memo, useMemo, useRef, useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'
import { useMediaQuery } from '@/hooks/use-media-query'
import dayjs from '@/lib/dayjs'
import { cn } from '@/lib/utils'

import {
  getResultPage,
  type PelicanIndexEntry,
  type PelicanResult,
} from './api'
import { escapeSvgScriptText } from './svg-script'
import { useVisiblePreview } from './use-visible-preview'

function hasMotion(html: string) {
  return /<(?:animate(?:Motion|Transform)?|set|script|canvas)\b|@(?:-webkit-)?keyframes|\bonload\s*=/i.test(
    html
  )
}

// The HTML is model output. Keep it in an opaque origin, even in admin previews.
// Put policy before any generated markup, including the document head.
function previewDocument(html: string) {
  return `<!doctype html>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<style>
:where(html,body){margin:0;width:100%;height:100%;overflow:hidden}
:where(body>svg:only-of-type){display:block;width:100%;height:100%}
:where(canvas){max-width:100%;max-height:100%}
</style>${escapeSvgScriptText(html)}`
}

// Read dimensions only. Never parse model markup into the host DOM.
// Small SVGs are often toolbar icons, not the artwork.
function artworkViewport(html: string) {
  for (const [tag] of html.matchAll(/<(?:svg|canvas)\b[^>]*>/gi)) {
    const box = tag
      .match(/\sviewBox\s*=\s*["']([^"']+)["']/i)?.[1]
      .trim()
      .split(/[\s,]+/)
      .map(Number)
    const width =
      box?.[2] ??
      Number(tag.match(/\swidth\s*=\s*["']?(\d+)(?:px)?(?=["'\s/>])/i)?.[1])
    const height =
      box?.[3] ??
      Number(tag.match(/\sheight\s*=\s*["']?(\d+)(?:px)?(?=["'\s/>])/i)?.[1])
    if (
      width >= 240 &&
      height >= 180 &&
      width <= 4096 &&
      height <= 4096 &&
      width * height <= 4096 * 2160
    ) {
      return { width, height }
    }
  }
  return { width: 960, height: 540 }
}

// Some works calculate their SVG viewBox just once at startup. Wait for
// the blank frame to have a viewport before running any generated scripts.
function ArtworkFrame({
  html,
  title,
  interactive,
}: {
  html: string
  title: string
  interactive: boolean
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    const element = frame.current
    if (!element) return
    const observer = new ResizeObserver(([{ contentRect }]) => {
      if (!contentRect.width || !contentRect.height) return
      observer.disconnect()
      element.srcdoc = previewDocument(html)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [html])

  return (
    <iframe
      ref={frame}
      className={cn(
        'block size-full border-0',
        !interactive && 'pointer-events-none'
      )}
      title={title}
      tabIndex={interactive ? 0 : -1}
      sandbox='allow-scripts'
      referrerPolicy='no-referrer'
    />
  )
}

export const Illustration = memo(function Illustration({
  result,
  controls = false,
  compact = false,
  suspended = false,
}: {
  result: PelicanResult
  controls?: boolean
  compact?: boolean
  suspended?: boolean
}) {
  const { t } = useTranslation()
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  const [override, setOverride] = useState<boolean>()
  const playing = override ?? !reduced
  const animated = useMemo(() => hasMotion(result.html), [result.html])
  const container = useRef<HTMLDivElement>(null)
  const visible = useVisiblePreview(
    container,
    !suspended && (playing || !animated)
  )

  const { width, height } = useMemo(
    () => artworkViewport(result.html),
    [result.html]
  )

  // Only transform the outer stage. The document sees identical CSS pixels
  // in the gallery, the dialog and the admin preview, even across resizes.
  useEffect(() => {
    const element = container.current
    if (!element || !visible) return
    const observer = new ResizeObserver(([{ contentRect }]) => {
      // Keep the entire work visible in tiny thumbnails and detail views.
      const fit = controls || compact ? Math.min : Math.max
      const scale = fit(contentRect.width / width, contentRect.height / height)
      element.style.setProperty('--preview-scale', String(scale))
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [controls, compact, width, height, visible])

  return (
    <>
      <div
        ref={container}
        className='bg-muted @container relative grid w-full place-items-center overflow-clip'
        style={
          controls
            ? { aspectRatio: width / height, maxHeight: '65dvh' }
            : { aspectRatio: '16 / 9' }
        }
      >
        {visible && (
          <div
            className='absolute'
            style={{
              width,
              height,
              transform: 'scale(var(--preview-scale, 1))',
            }}
          >
            <ArtworkFrame
              interactive={controls}
              html={result.html}
              title={`${result.model} · ${t('IQ Test')}`}
            />
          </div>
        )}
        {animated && !playing && (
          <div className='absolute inset-0 grid place-items-center bg-slate-100 text-slate-600'>
            <Play size={compact ? 14 : 24} aria-label={t('Play animation')} />
          </div>
        )}
        {!animated && (
          <span className='pointer-events-none absolute bottom-1 left-1 hidden rounded bg-slate-950/70 px-1 text-[10px] text-white @min-[8rem]:block'>
            {t('Static image')}
          </span>
        )}
      </div>
      {controls && animated && (
        <Button
          type='button'
          variant='secondary'
          size='sm'
          className='mt-1 ml-1'
          onClick={() => setOverride(!playing)}
        >
          {playing ? <Square /> : <Play />}
          {playing ? t('Stop animation') : t('Play animation')}
        </Button>
      )}
    </>
  )
})

export function Caption({ result }: { result: PelicanResult }) {
  const { t } = useTranslation()
  const time = dayjs.unix(result.tested_at)
  const effort =
    result.reasoning_effort === 'default'
      ? t('Default')
      : result.reasoning_effort || t('Not recorded')
  return (
    <div className='flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-3'>
      <div className='min-w-0 flex-1 basis-32 space-y-1'>
        <div className='truncate text-sm font-semibold' title={result.model}>
          {result.model}
        </div>
        <div className='text-xs font-medium text-teal-700 dark:text-teal-300'>
          {t('Reasoning level')} · {effort}
        </div>
        <time
          className='text-muted-foreground block text-xs tabular-nums'
          dateTime={time.toISOString()}
        >
          {time.format('YYYY-MM-DD · HH:mm:ss')}
        </time>
      </div>
      {!!result.duration_ms && (
        <span
          title={t('Duration')}
          className='bg-muted text-muted-foreground inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs tabular-nums'
        >
          <Timer size={14} />
          {(result.duration_ms / 1000).toFixed(1)} {t('Seconds')}
        </span>
      )}
    </div>
  )
}

const historyPageSize = 5

export const GroupIQPreview = memo(function GroupIQPreview({
  name,
  items,
  selectedId,
  onSelect,
  size = 'compact',
}: {
  name: string
  items: PelicanIndexEntry[]
  selectedId?: string
  onSelect: (id: string | undefined) => void
  size?: 'compact' | 'card'
}) {
  const { t } = useTranslation()
  const container = useRef<HTMLDivElement>(null)
  const visible = useVisiblePreview(container, !selectedId)
  const [open, setOpen] = useState(false)
  const [historyPage, setHistoryPage] = useState(0)
  const index = items.findIndex((item) => item.id === selectedId)
  const pages = Math.ceil(items.length / historyPageSize)
  const page =
    index >= 0
      ? Math.floor(index / historyPageSize)
      : Math.min(historyPage, pages - 1)
  const start = page * historyPageSize
  const entries = items.slice(start, start + historyPageSize)
  const latest = items[0]
  const current = useQuery({
    queryKey: ['iq-test', 'latest', name, latest.id],
    queryFn: ({ signal }) => getResultPage(name, [latest], signal),
    enabled: visible || open || index === 0,
    staleTime: 60_000,
    gcTime: 60_000,
    retry: 1,
  })
  // The first item is already playing in the row. Reuse its response and
  // never fetch earlier works until the visitor opens the history.
  const older = page === 0 ? entries.slice(1) : entries
  const history = useQuery({
    queryKey: ['iq-test', 'history', name, older.map((item) => item.id)],
    queryFn: ({ signal }) => getResultPage(name, older, signal),
    enabled: older.length > 0 && (open || index >= 0),
    staleTime: 60_000,
    gcTime: 60_000,
    retry: 1,
  })
  const newest = current.data?.[0]
  const selected =
    index === 0 ? newest : history.data?.find((item) => item.id === selectedId)
  function step(delta: number) {
    if (index < 0) return
    onSelect(items[(index + delta + items.length) % items.length].id)
  }
  function placeholderFor(query: typeof current) {
    if (query.isError) {
      return (
        <Button
          variant='outline'
          size='sm'
          onClick={() => void query.refetch()}
        >
          {t('Retry')}
        </Button>
      )
    }
    return query.isPending ? t('Loading...') : t('No test results yet')
  }
  const isCard = size === 'card'
  return (
    <div
      ref={container}
      className={cn(isCard ? 'w-full' : 'flex items-center justify-end')}
    >
      <Popover
        open={open && !selectedId}
        onOpenChange={(next) => {
          if (next) setHistoryPage(0)
          setOpen(next)
        }}
      >
        <PopoverTrigger
          type='button'
          openOnHover
          delay={140}
          closeDelay={160}
          aria-label={`${name} · ${t('IQ Test')} · ${t('Test results')}`}
          className={cn(
            'group/iq focus-visible:ring-ring flex cursor-pointer items-center focus-visible:ring-2 focus-visible:outline-none',
            isCard ? 'block w-full rounded-lg' : 'min-h-10 gap-1 rounded-md'
          )}
        >
          <div
            className={cn(
              'bg-muted ring-border/80 group-hover/iq:ring-primary/75 relative aspect-video overflow-hidden ring-1 transition-all',
              isCard
                ? 'w-full rounded-lg shadow-xs group-hover/iq:shadow-sm'
                : 'w-14 rounded-md sm:w-16'
            )}
          >
            {newest ? (
              <Illustration
                key={newest.id}
                result={newest}
                compact
                suspended={!!selectedId}
              />
            ) : (
              <span className='text-muted-foreground grid size-full place-items-center text-xs'>
                {current.isPending ? '…' : '—'}
              </span>
            )}
            {isCard && (
              <span
                aria-hidden='true'
                className='bg-background/75 text-foreground/85 ring-border/70 group-hover/iq:bg-background/95 group-hover/iq:text-foreground absolute right-1.5 bottom-1.5 grid size-5 place-items-center rounded-full shadow-xs ring-1 backdrop-blur-xs transition-all'
              >
                <ChevronDown className='size-3 transition-transform group-aria-expanded/iq:rotate-180' />
              </span>
            )}
          </div>
          {!isCard && (
            <ChevronDown
              aria-hidden='true'
              className='text-muted-foreground size-3.5 transition-transform group-aria-expanded/iq:rotate-180'
            />
          )}
        </PopoverTrigger>
        <PopoverContent
          side='bottom'
          align='end'
          sideOffset={4}
          collisionPadding={10}
          className='max-h-(--available-height) w-[20rem] max-w-[calc(100vw-1.25rem)] gap-0 overflow-hidden rounded-xl p-0'
        >
          <div className='flex shrink-0 items-center justify-between gap-3 border-b px-3 py-1.5'>
            <PopoverTitle className='truncate text-sm font-semibold'>
              {name}
            </PopoverTitle>
            <span className='text-muted-foreground shrink-0 text-xs'>
              {t('IQ Test')}
            </span>
          </div>
          <ol
            className='min-h-0 divide-y overflow-y-auto overscroll-contain'
            aria-label={t('Test results')}
          >
            {entries.map((entry) => {
              const isLatest = entry.id === latest.id
              const result = isLatest
                ? newest
                : history.data?.find((item) => item.id === entry.id)
              if (!result) {
                return (
                  <li
                    key={entry.id}
                    className='text-muted-foreground flex h-[2.9rem] items-center justify-center gap-2 text-xs'
                  >
                    {placeholderFor(isLatest ? current : history)}
                  </li>
                )
              }
              const time = dayjs.unix(result.tested_at)
              return (
                <li key={entry.id}>
                  <button
                    type='button'
                    className='group/work hover:bg-accent focus-visible:bg-accent flex w-full cursor-pointer items-center gap-2.5 px-3 py-1 text-left focus-visible:outline-none'
                    onClick={() => {
                      setOpen(false)
                      onSelect(result.id)
                    }}
                  >
                    <div className='bg-muted relative aspect-video w-[4.25rem] shrink-0 overflow-hidden rounded-md'>
                      <Illustration
                        result={result}
                        compact
                        suspended={!open || !!selectedId}
                      />
                    </div>
                    <div className='flex min-w-0 flex-1 flex-col gap-1'>
                      <span
                        className='truncate text-xs font-semibold'
                        title={result.model}
                      >
                        {result.model}
                      </span>
                      <span className='text-muted-foreground flex items-center gap-2 text-[11px] tabular-nums'>
                        <time
                          dateTime={time.toISOString()}
                          title={time.format('YYYY-MM-DD HH:mm:ss')}
                          className='shrink-0'
                        >
                          {time.format('MM-DD HH:mm')}
                        </time>
                        {result.reasoning_effort && (
                          <span
                            className='text-primary truncate'
                            title={t('Reasoning level')}
                          >
                            {result.reasoning_effort === 'default'
                              ? t('Default')
                              : result.reasoning_effort}
                          </span>
                        )}
                      </span>
                    </div>
                    <Expand
                      aria-label={t('View details')}
                      className='text-muted-foreground group-hover/work:text-foreground size-3.5 shrink-0'
                    />
                  </button>
                </li>
              )
            })}
          </ol>
          {pages > 1 && (
            <div className='flex shrink-0 items-center justify-between gap-2 border-t px-2 py-0.5'>
              <Button
                type='button'
                size='icon-sm'
                variant='ghost'
                disabled={page === 0}
                aria-label={t('Previous page')}
                onClick={() => setHistoryPage(page - 1)}
              >
                <ChevronLeft />
              </Button>
              <span
                className='text-muted-foreground text-xs tabular-nums'
                aria-live='polite'
              >
                {page + 1} / {pages}
              </span>
              <Button
                type='button'
                size='icon-sm'
                variant='ghost'
                disabled={page + 1 === pages}
                aria-label={t('Next page')}
                onClick={() => setHistoryPage(page + 1)}
              >
                <ChevronRight />
              </Button>
            </div>
          )}
        </PopoverContent>
      </Popover>
      <Dialog
        open={index >= 0}
        onOpenChange={(open) => {
          if (!open && index >= 0) {
            onSelect(undefined)
          }
        }}
      >
        <DialogContent
          className='max-h-[94dvh] auto-rows-max grid-cols-1 gap-3 overflow-y-auto sm:max-w-5xl'
          onKeyDown={(event) => {
            if (event.key === 'ArrowRight') step(1)
            if (event.key === 'ArrowLeft') step(-1)
          }}
        >
          <DialogTitle className='truncate pr-9'>{name}</DialogTitle>
          {selected ? (
            <div className='w-full overflow-hidden rounded-xl border'>
              <Illustration key={selected.id} result={selected} controls />
            </div>
          ) : (
            <div className='bg-muted text-muted-foreground grid aspect-video max-h-[65dvh] place-items-center rounded-xl text-xs'>
              {placeholderFor(index === 0 ? current : history)}
            </div>
          )}
          <div className='flex items-center justify-between gap-1 max-sm:flex-col max-sm:[&>div:first-child]:w-full'>
            {selected ? <Caption result={selected} /> : <div />}
            {items.length > 1 && (
              <div className='flex shrink-0 items-center gap-1.5 text-xs tabular-nums'>
                <Button
                  size='icon-sm'
                  variant='outline'
                  aria-label={t('Previous')}
                  onClick={() => step(-1)}
                >
                  <ChevronLeft />
                </Button>
                {index + 1} / {items.length}
                <Button
                  size='icon-sm'
                  variant='outline'
                  aria-label={t('Next')}
                  onClick={() => step(1)}
                >
                  <ChevronRight />
                </Button>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
})
