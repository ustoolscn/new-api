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
import {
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
import { useMediaQuery } from '@/hooks/use-media-query'
import dayjs from '@/lib/dayjs'

import type { PelicanResult } from './api'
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
function ArtworkFrame({ html, title }: { html: string; title: string }) {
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
      className='pointer-events-none block size-full border-0'
      title={title}
      tabIndex={-1}
      sandbox='allow-scripts'
      referrerPolicy='no-referrer'
    />
  )
}

export const Illustration = memo(function Illustration({
  result,
  controls = false,
  suspended = false,
}: {
  result: PelicanResult
  controls?: boolean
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
      // Cover the thumbnail, but contain the entire work in detailed views.
      const fit = controls ? Math.min : Math.max
      const scale = fit(contentRect.width / width, contentRect.height / height)
      element.style.setProperty('--preview-scale', String(scale))
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [controls, width, height, visible])

  return (
    <>
      <div
        ref={container}
        className='bg-muted relative grid w-full place-items-center overflow-clip'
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
              html={result.html}
              title={`${result.model} · ${t('IQ Test')}`}
            />
          </div>
        )}
        {animated && !playing && (
          <div className='absolute inset-0 grid place-items-center bg-slate-100 text-slate-600'>
            <Play aria-label={t('Play animation')} />
          </div>
        )}
      </div>
      {!controls && !animated && (
        <span className='absolute top-1 left-1 rounded bg-slate-950/70 px-1 text-[10px] text-white'>
          {t('Static image')}
        </span>
      )}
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

export function GalleryRow({
  name,
  items,
  selectedId,
  onSelect,
}: {
  name: string
  items: PelicanResult[]
  selectedId?: string
  onSelect: (id: string | undefined) => void
}) {
  const { t } = useTranslation()
  const track = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ start: true, end: true })
  const index = items.findIndex((item) => item.id === selectedId)
  const selected = items[index]
  useEffect(() => {
    const el = track.current
    if (!el) return
    const update = () => {
      const start = el.scrollLeft < 2
      const end = el.scrollWidth - el.clientWidth - el.scrollLeft < 2
      setEdges((prev) =>
        prev.start === start && prev.end === end ? prev : { start, end }
      )
    }
    const observer = new ResizeObserver(update)
    observer.observe(el)
    el.addEventListener('scroll', update, { passive: true })
    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', update)
    }
  }, [items.length])
  function slide(direction: number) {
    const el = track.current
    if (!el || el.children.length < 2) return
    const stride =
      el.children[1].getBoundingClientRect().left -
      el.children[0].getBoundingClientRect().left
    if (stride <= 0) return
    const count = Math.max(1, Math.floor(el.clientWidth / stride))
    // Finish each page before the next click, without starting intermediate frames.
    el.scrollBy({ left: direction * count * stride, behavior: 'instant' })
  }
  function step(delta: number) {
    if (selected) {
      onSelect(items[(index + delta + items.length) % items.length].id)
    }
  }
  return (
    <section className='relative min-w-0' aria-label={t('Test results')}>
      <div
        ref={track}
        className='flex min-w-0 snap-x snap-mandatory [scrollbar-width:none] gap-2 overflow-x-auto overscroll-x-contain'
      >
        {items.map((result) => (
          <button
            key={result.id ?? result.tested_at}
            type='button'
            className='group bg-card w-[196px] shrink-0 snap-start overflow-hidden rounded-lg border text-left transition hover:border-teal-500/60 focus-visible:ring-2 focus-visible:ring-inset sm:w-[226px]'
            onClick={() => onSelect(result.id)}
          >
            <div className='relative overflow-hidden bg-white'>
              <Illustration result={result} suspended={!!selectedId} />
              <span className='absolute top-1 right-1 grid size-5 place-items-center rounded-full bg-slate-950/70 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100'>
                <Expand size={12} />
              </span>
            </div>
            <div className='flex items-center gap-1.5 px-2 py-1.5 leading-4'>
              <div
                className='min-w-0 flex-1 truncate text-[11px] font-medium'
                title={result.model}
              >
                {result.model}
              </div>
              <div className='text-muted-foreground flex shrink-0 items-center gap-1.5 text-[10px] tabular-nums'>
                <span
                  className='max-w-14 truncate font-medium text-teal-700 dark:text-teal-300'
                  title={t('Reasoning level')}
                >
                  {result.reasoning_effort === 'default'
                    ? t('Default')
                    : result.reasoning_effort || t('Not recorded')}
                </span>
                <time
                  title={dayjs
                    .unix(result.tested_at)
                    .format('YYYY-MM-DD HH:mm:ss')}
                >
                  <span className='hidden sm:inline'>
                    {dayjs.unix(result.tested_at).format('MM-DD')}{' '}
                  </span>
                  {dayjs.unix(result.tested_at).format('HH:mm')}
                </time>
              </div>
            </div>
          </button>
        ))}
      </div>
      {!edges.start && (
        <Button
          aria-label={t('Previous')}
          className='absolute inset-y-0 left-1 my-auto rounded-full shadow-md active:not-aria-[haspopup]:translate-y-0'
          size='icon-sm'
          variant='outline'
          onClick={() => slide(-1)}
        >
          <ChevronLeft />
        </Button>
      )}
      {!edges.end && (
        <Button
          aria-label={t('Next')}
          className='absolute inset-y-0 right-1 my-auto rounded-full shadow-md active:not-aria-[haspopup]:translate-y-0'
          size='icon-sm'
          variant='outline'
          onClick={() => slide(1)}
        >
          <ChevronRight />
        </Button>
      )}
      <Dialog
        open={!!selected}
        onOpenChange={(open) => {
          if (!open) onSelect(undefined)
        }}
      >
        <DialogContent
          className='max-h-[94dvh] grid-cols-1 gap-3 overflow-auto sm:max-w-5xl'
          onKeyDown={(event) => {
            if (event.key === 'ArrowRight') step(1)
            if (event.key === 'ArrowLeft') step(-1)
          }}
        >
          <DialogTitle className='truncate pr-9'>{name}</DialogTitle>
          {selected && (
            <>
              <div className='w-full overflow-hidden rounded-xl border'>
                <Illustration key={selected.id} result={selected} controls />
              </div>
              <div className='flex items-center justify-between gap-1 max-sm:flex-col max-sm:[&>div:first-child]:w-full'>
                <Caption result={selected} />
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
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  )
}
