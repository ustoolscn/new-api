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

import { useTranslation } from 'react-i18next'
import { Activity, Brain, TriangleAlert } from 'lucide-react'
import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import type { Health } from './group-settings'

type Sample = {
  key?: string
  at: number
  model: string
  probe?: boolean
  stream: boolean
  image?: boolean
  ttft?: number
  duration?: number
  request_id?: string
  ok: boolean
  verdict?: string
  input?: number
  output?: number
  cached?: number
}
type Target = { group: string; id: number }
export const alarm =
  'font-bold text-red-700 dark:text-red-400 bg-red-500/10 rounded px-1.5 py-0.5'
export type Check = {
  from?: number
  until?: number
  sample?: Sample
  at: number
  verdict?: string
  total?: number
  passed?: number
}
function SampleDetails({
  item,
  target,
  expanded,
}: {
  item: Check
  target: Target
  expanded: boolean
}) {
  const { t } = useTranslation()
  const [ready, setReady] = useState(expanded)
  useEffect(() => {
    if (expanded) return
    const timer = setTimeout(() => setReady(true), 200)
    return () => clearTimeout(timer)
  }, [expanded])
  const query = useInfiniteQuery({
    queryKey: ['routing-samples', target, item.from, item.until],
    enabled: ready && !!item.from && !!item.until,
    initialPageParam: 0,
    staleTime: 15000,
    gcTime: 30000,
    retry: false,
    queryFn: async ({ pageParam, signal }) => {
      const { data } = await api.get<{
        success: boolean
        message: string
        data: { items: Sample[]; next: number }
      }>('/api/channel/group-routing', {
        signal,
        params: {
          samples: true,
          group: target.group,
          channel_id: target.id,
          from: item.from,
          until: item.until,
          before: pageParam,
        },
      })
      if (!data.success) throw new Error(data.message)
      return data.data
    },
    getNextPageParam: (page) => page.next || undefined,
  })
  const rows = item.sample
    ? [item.sample]
    : (query.data?.pages
        .flatMap((page) => page.items)
        .sort((a, b) => b.at - a.at) ?? [])
  if (!rows.length) {
    if (query.isError) return <span>{t('Failed to load')}</span>
    if (item.from && query.isPending) return <span>{t('Loading')}</span>
    return <span>{t('No data')}</span>
  }
  return (
    <div className='space-y-1.5 text-xs tabular-nums'>
      {expanded && (
        <div className='text-muted-foreground'>
          {t('Details')} {rows.length} / {item.total ?? 1}
        </div>
      )}
      {rows.slice(0, expanded ? rows.length : 1).map((row) => (
        <div
          className='space-y-1 border-b pb-2 last:border-0 break-all'
          key={row.key ?? row.at}
        >
          <div className='flex flex-wrap gap-x-3 gap-y-1 items-center'>
            <b>{new Date(row.at * 1000).toLocaleTimeString()}</b>
            <span>{row.probe ? t('Probes') : t('User')}</span>
            <span>{row.model}</span>
            <span>{row.stream ? t('Streaming') : t('Non-stream')}</span>
            <strong className={row.ok ? 'text-emerald-600' : alarm}>
              {row.ok ? t('Success') : t('Failed')}
            </strong>
            {row.verdict && (
              <strong
                className={row.verdict === 'pass' ? 'text-emerald-600' : alarm}
              >
                {t('IQ checks')} ·{' '}
                {row.verdict === 'pass' ? t('Passed') : t('Failed')}
              </strong>
            )}
          </div>
          <div className='flex flex-wrap gap-x-3 items-center'>
            {row.stream && (
              <b>TTFT {row.ttft == null ? '—' : `${row.ttft} ms`}</b>
            )}
            {row.duration != null && (
              <span>
                {t('Total time')} {row.duration} ms
              </span>
            )}
            {row.input != null && (
              <span>
                {t('Input tokens')} {row.input}
              </span>
            )}
            {row.output != null && (
              <span>
                {t('Output tokens')} {row.output}
              </span>
            )}
            {row.cached != null && (
              <span>
                {t('Cache Read')} {row.cached}
              </span>
            )}
          </div>
          {expanded && row.request_id && (
            <div className='text-muted-foreground select-all'>
              {t('Request ID')} {row.request_id}
            </div>
          )}
        </div>
      ))}
      {expanded && query.hasNextPage && (
        <Button
          type='button'
          variant='outline'
          disabled={query.isFetching}
          onClick={() => void query.fetchNextPage()}
        >
          {t('More')}
        </Button>
      )}
    </div>
  )
}

function Strip({
  target,
  label,
  history = [],
  passed,
  count,
  minutes,
  bad,
  minimum,
  threshold,
}: {
  target: Target
  label: string
  history?: Check[]
  passed: number
  count: number
  minutes: number
  bad?: boolean
  minimum?: number
  threshold?: number
}) {
  const { t } = useTranslation()
  const strip = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = strip.current
    if (!el) return
    // Round the shared pitch and gap once in physical pixels at each zoom.
    const align = () => {
      const scale = window.devicePixelRatio || 1
      const available = el.getBoundingClientRect().width * scale
      const pitch = Math.floor((available + Math.round(2 * scale)) / 30)
      const gap = Math.max(1, Math.min(pitch - 1, Math.round(2 * scale)))
      el.style.gridTemplateColumns =
        pitch > gap && 30 * pitch - gap <= available + 0.01
          ? `repeat(30, ${(pitch - gap) / scale}px)`
          : ''
      el.style.columnGap = el.style.gridTemplateColumns
        ? `${gap / scale}px`
        : '1px'
    }
    const observer = new ResizeObserver(align)
    observer.observe(el)
    window.addEventListener('resize', align)
    align()
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', align)
    }
  }, [])
  const [opened, setOpened] = useState<Check>()
  const [selected, setSelected] = useState<Check>()
  const current =
    selected && history.includes(selected)
      ? selected
      : history.find((item) => item.at)
  const verdict = (item: Check) => {
    if (item.total) {
      return `${item.passed ?? 0}/${item.total}`
    }
    if (item.verdict === 'pass') {
      return t('Passed')
    }
    if (item.verdict === 'error') {
      return t('Request failed')
    }
    if (item.verdict === 'empty') {
      return t('Empty response')
    }
    return t('Failed')
  }
  const time = (at: number) => new Date(at * 1000).toLocaleTimeString()
  const rate = count ? `${((100 * passed) / count).toFixed(2)}%` : '—'
  const iconColor =
    minimum != null
      ? 'bg-violet-500/10 text-violet-600 dark:text-violet-300'
      : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
  const Icon = minimum != null ? Brain : Activity
  return (
    <div className='relative grid grid-cols-[8rem_minmax(0,1fr)] gap-x-3 gap-y-1 items-center text-xs tabular-nums'>
      <div className='flex items-center gap-2 row-span-2'>
        <span
          className={`grid place-items-center size-8 rounded-full ${bad ? 'bg-rose-500/10 text-destructive' : iconColor}`}
        >
          <Icon className='size-4' />
        </span>
        <div className='min-w-20'>
          <div className='text-muted-foreground'>{label}</div>
          <strong className={`text-lg tracking-tight ${bad ? alarm : ''}`}>
            {rate}
          </strong>
        </div>
      </div>
      <div
        ref={strip}
        className='grid grid-cols-[repeat(30,minmax(0,1fr))] gap-x-[2px] h-[14px] w-[178px] max-w-full min-w-0'
        onMouseLeave={() => setSelected(undefined)}
        onBlur={() => setSelected(undefined)}
      >
        {Array.from({ length: 30 }, (_, i) => {
          const item = history[29 - i]
          if (!item?.at) {
            return <span key={i} className='min-w-0 rounded-[1px] bg-muted' />
          }
          const percent = item.total
            ? (100 * (item.passed ?? 0)) / item.total
            : 0
          const mixed = percent > 0 && percent < 100
          const ok = item.verdict === 'pass' || percent === 100
          const description = `${label} · ${new Date(item.at * 1000).toLocaleString()} · ${verdict(item)}${item.total ? ` · ${percent.toFixed(2)}%` : ''}`
          return (
            <button
              key={i}
              type='button'
              aria-label={description}
              onMouseEnter={() => setSelected(item)}
              onFocus={() => setSelected(item)}
              onClick={() => {
                setOpened(item)
                setSelected(undefined)
              }}
              className={`flex w-full flex-col p-0 border-0 min-w-0 rounded-[1px] hover:ring-1 ring-foreground ring-offset-1 ${ok ? 'bg-emerald-500' : 'bg-rose-500'}`}
            >
              {mixed && (
                <span
                  className='block w-full bg-emerald-500 rounded-t-[1px]'
                  style={{ height: `${Math.max(8, Math.min(92, percent))}%` }}
                />
              )}
            </button>
          )
        })}
      </div>
      {selected && !opened && (
        <div
          role='tooltip'
          className='pointer-events-none absolute bottom-full left-0 z-30 mb-1 w-full rounded-xl border bg-popover text-popover-foreground shadow-lg p-3'
        >
          <div className='mb-1 font-medium'>
            {label} · {verdict(selected)} · {t('Details')}
          </div>
          <SampleDetails
            key={selected.at}
            item={selected}
            target={target}
            expanded={false}
          />
        </div>
      )}
      {opened && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setOpened(undefined)
          }}
        >
          <DialogContent className='sm:max-w-xl max-h-[80dvh] overflow-y-auto'>
            <DialogTitle>
              {label} · {target.group} #{target.id}
            </DialogTitle>
            <DialogDescription>
              {new Date(opened.at * 1000).toLocaleDateString()} ·{' '}
              {opened.from && opened.until
                ? `${time(opened.from)} – ${time(opened.until)}`
                : time(opened.at)}{' '}
              · {verdict(opened)}
            </DialogDescription>
            <SampleDetails item={opened} target={target} expanded />
          </DialogContent>
        </Dialog>
      )}
      <div className='flex items-center flex-wrap text-muted-foreground gap-x-2 gap-y-0.5'>
        <span
          title={`${minutes} ${t('Minutes')}`}
          className='font-medium text-foreground border-r pr-2'
        >
          {passed}/{count}
        </span>
        {current ? (
          <>
            <span
              className={
                current.verdict === 'pass' ||
                (!!current.total && current.total === current.passed)
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-destructive'
              }
            >
              {verdict(current)}
            </span>{' '}
            <span className='text-muted-foreground'>{time(current.at)}</span>
          </>
        ) : (
          <span className='text-muted-foreground'>{t('No data')}</span>
        )}
        {bad && !minimum && !!threshold && (
          <span className={alarm}>&lt; {threshold}%</span>
        )}
        {minimum != null && (
          <div className={bad ? alarm : 'text-muted-foreground'}>
            {count < minimum
              ? `${t('Minimum samples')} ${minimum}`
              : `≥ ${threshold}%`}
          </div>
        )}
      </div>
    </div>
  )
}

export function ProbeHistory({
  target,
  health: h,
  windowMinutes,
}: {
  target: Target
  health: Health
  windowMinutes: number
}) {
  const { t } = useTranslation()
  if (!h.users && !h.probes && !h.iq_window) {
    return null
  }
  return (
    <div className='space-y-2'>
      <Strip
        target={target}
        label={t('Success rate')}
        history={h.history}
        passed={h.passed ?? 0}
        bad={h.rate_bad}
        threshold={h.success_limit}
        count={h.users + h.probes}
        minutes={windowMinutes}
      />
      {!!h.iq_window && (
        <Strip
          target={target}
          label={t('IQ checks')}
          history={h.iq_history}
          passed={h.iq_passed}
          count={h.iq_count}
          minutes={h.iq_window}
          minimum={h.iq_minimum}
          threshold={h.iq_success}
          bad={h.iq_bad}
        />
      )}
      <div className='flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground'>
        <span>
          {t('Requests')} {h.users} · {t('Probes')} {h.probes}
        </span>
        {h.rate_bad && h.recovery_count != null && (
          <span
            className={
              h.recovered
                ? 'text-sky-700 dark:text-sky-300'
                : 'text-amber-700 dark:text-amber-400'
            }
          >
            {t('Consecutive recovery probes')} {h.recovery_count}{' '}
            {h.recovered && t('Passed')}
          </span>
        )}
        {h.slow_timed > 0 && (
          <div className={h.slow_bad ? alarm : 'text-xs text-muted-foreground'}>
            {h.slow_bad && <TriangleAlert className='inline size-3 mr-1' />}
            {t('Slow first tokens')} · {h.slow_window} {t('Minutes')} · &gt;{' '}
            {h.slow_ms / 1000} s · {h.slow_count}/{h.slow_timed} (
            {h.slow_rate.toFixed(2)}%){' '}
            {h.slow_bad && !!h.slow_limit && `≥ ${h.slow_limit}%`}
          </div>
        )}
        {h.iq_latest_bad && (
          <div className={alarm}>{t('Latest IQ check failed')}</div>
        )}
      </div>
    </div>
  )
}
