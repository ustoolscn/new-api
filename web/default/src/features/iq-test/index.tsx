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
  Bike,
  Expand,
  Timer,
  Play,
  Square,
} from 'lucide-react'
import { useRef, useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { useMediaQuery } from '@/hooks/use-media-query'
import dayjs from '@/lib/dayjs'

import type { PelicanResult } from './api'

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
</style>${html}`
}

export function Illustration({
  result,
  controls = false,
}: {
  result: PelicanResult
  controls?: boolean
}) {
  const { t } = useTranslation()
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  const [override, setOverride] = useState<boolean>()
  const playing = override ?? !reduced
  const animated = hasMotion(result.html)
  const container = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)

  // Unmount offscreen documents so a gallery does not run 20 scripts per group.
  useEffect(() => {
    const element = container.current
    if (!element) return
    const observer = new IntersectionObserver(([entry]) =>
      setVisible(entry.isIntersecting)
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return (
    <div ref={container} className='relative size-full bg-white'>
      {visible && (playing || !animated) && (
        <iframe
          className='pointer-events-none block size-full border-0'
          title={`${result.model} · ${t('IQ Test')}`}
          tabIndex={-1}
          sandbox='allow-scripts'
          referrerPolicy='no-referrer'
          srcDoc={previewDocument(result.html)}
        />
      )}
      {animated && !playing && (
        <div className='absolute inset-0 grid place-items-center bg-slate-100 text-slate-600'>
          <Play aria-label={t('Play animation')} />
        </div>
      )}
      {controls && animated && (
        <Button
          type='button'
          variant='secondary'
          size='sm'
          className='absolute bottom-3 left-3 shadow-sm'
          onClick={() => setOverride(!playing)}
        >
          {playing ? <Square /> : <Play />}
          {playing ? t('Stop animation') : t('Play animation')}
        </Button>
      )}
    </div>
  )
}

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
}: {
  name: string
  items: PelicanResult[]
}) {
  const { t } = useTranslation()
  const track = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ start: true, end: true })
  const [selectedId, setSelectedId] = useState<string>()
  const index = items.findIndex((item) => item.id === selectedId)
  const selected = items[index]
  useEffect(() => {
    const el = track.current
    if (!el) return
    const update = () =>
      setEdges({
        start: el.scrollLeft < 2,
        end: el.scrollWidth - el.clientWidth - el.scrollLeft < 2,
      })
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
    if (el) el.scrollBy({ left: direction * el.clientWidth, behavior: 'auto' })
  }
  function step(delta: number) {
    if (selected) {
      setSelectedId(items[(index + delta + items.length) % items.length].id)
    }
  }
  return (
    <section className='min-w-0 space-y-4'>
      <div className='flex items-center justify-between gap-3'>
        <div className='flex min-w-0 items-center gap-2.5'>
          <Bike className='size-5 text-teal-600 dark:text-teal-400' />
          <h4 className='text-sm font-semibold'>{t('IQ Test')}</h4>
          <span className='text-muted-foreground text-xs tabular-nums'>
            {items.length}
          </span>
        </div>
        {!(edges.start && edges.end) && (
          <div className='flex gap-1.5'>
            <Button
              aria-label={t('Previous')}
              className='rounded-full'
              size='icon-sm'
              variant='outline'
              disabled={edges.start}
              onClick={() => slide(-1)}
            >
              <ChevronLeft />
            </Button>
            <Button
              aria-label={t('Next')}
              className='rounded-full'
              size='icon-sm'
              variant='outline'
              disabled={edges.end}
              onClick={() => slide(1)}
            >
              <ChevronRight />
            </Button>
          </div>
        )}
      </div>
      <div
        ref={track}
        className='flex snap-x snap-mandatory [scrollbar-width:none] gap-3 overflow-x-auto overscroll-x-contain px-px pb-3 motion-safe:scroll-smooth'
      >
        {items.map((result) => (
          <button
            key={result.id ?? result.tested_at}
            type='button'
            className='group bg-card w-[80%] min-w-0 shrink-0 snap-start overflow-hidden rounded-2xl border text-left shadow-sm transition hover:border-teal-500/60 hover:shadow-md focus-visible:ring-2 focus-visible:ring-inset sm:w-[calc((100%-0.75rem)/2)] md:w-[calc((100%-1.5rem)/3)] lg:w-[calc((100%-2.25rem)/4)]'
            onClick={() => setSelectedId(result.id)}
          >
            <div className='relative aspect-[4/3] overflow-hidden border-b'>
              <Illustration result={result} />
              {!hasMotion(result.html) && (
                <span className='absolute bottom-2 left-2 rounded-md bg-slate-950/70 px-2 py-1 text-xs text-white'>
                  {t('Static image')}
                </span>
              )}
              <span className='absolute right-3 bottom-3 grid size-8 place-items-center rounded-full bg-slate-950/70 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 [@media(hover:none)]:opacity-100'>
                <Expand size={15} />
              </span>
            </div>
            <Caption result={result} />
          </button>
        ))}
      </div>
      <Dialog
        open={!!selected}
        onOpenChange={(open) => {
          if (!open) setSelectedId(undefined)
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
              <div className='h-[min(65dvh,68vw)] overflow-hidden rounded-xl border'>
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
