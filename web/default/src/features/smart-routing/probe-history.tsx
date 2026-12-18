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

import { Tooltip } from '@base-ui/react/tooltip'
import { useInfiniteQuery } from '@tanstack/react-query'
import { Activity, Brain, TriangleAlert } from 'lucide-react'
import { useState, useEffect, useId, useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog'
import { api } from '@/lib/api'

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
  iq_reply?: {
    text: string
    keywords: string
    matched?: string
    truncated?: boolean
  }
  input?: number
  output?: number
  cached?: number
  cache_measured?: boolean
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

function IQReply({ row, expanded }: { row: Sample; expanded: boolean }) {
  const { t } = useTranslation()
  const reply = row.iq_reply
  if (!row.ok || !row.verdict || row.verdict === 'error') return null
  return (
    <div className='bg-muted/70 space-y-1.5 rounded-md p-2.5 break-normal [overflow-wrap:anywhere]'>
      <div className='text-muted-foreground flex flex-wrap justify-between gap-1'>
        <span>{t('Model reply')}</span>
        {!expanded && reply?.text && (
          <span>{t('Click to view full details')}</span>
        )}
      </div>
      <div
        dir='auto'
        className={`text-sm leading-5 whitespace-pre-wrap select-text ${expanded ? '' : 'line-clamp-5'}`}
      >
        {row.verdict === 'empty'
          ? t('Empty response')
          : (reply?.text ?? t('No reply was saved for this check'))}
      </div>
      {reply?.truncated && (
        <div className='text-amber-700 dark:text-amber-400'>
          {t('Stored reply truncated')}
        </div>
      )}
      {reply && (
        <div className={`border-t pt-1.5 ${expanded ? '' : 'line-clamp-2'}`}>
          <span className='text-muted-foreground'>
            {reply.matched ? t('Matched keyword') : t('Expected keywords')}{' '}
          </span>
          <strong
            className={
              reply.matched ? 'text-emerald-700 dark:text-emerald-400' : alarm
            }
          >
            {reply.matched || reply.keywords}
          </strong>
        </div>
      )}
    </div>
  )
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
    if (expanded || item.sample) return
    const timer = setTimeout(() => setReady(true), 200)
    return () => clearTimeout(timer)
  }, [expanded, item.sample])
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
    if (item.verdict) {
      return <span>{t('No reply was saved for this check')}</span>
    }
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
          className='space-y-1 border-b pb-2 break-all last:border-0'
          key={row.key ?? row.at}
        >
          <div className='flex flex-wrap items-center gap-x-3 gap-y-1'>
            {!item.sample && (
              <b>{new Date(row.at * 1000).toLocaleTimeString()}</b>
            )}
            <span>{row.probe ? t('Probes') : t('User')}</span>
            <span>{row.model}</span>
            <span>{row.stream ? t('Streaming') : t('Non-stream')}</span>
            <strong className={row.ok ? 'text-emerald-600' : alarm}>
              {t('Request')} · {row.ok ? t('Success') : t('Failed')}
            </strong>
            {!item.sample &&
              row.ok &&
              row.verdict &&
              row.verdict !== 'error' && (
                <strong
                  className={
                    row.verdict === 'pass' ? 'text-emerald-600' : alarm
                  }
                >
                  {t('IQ checks')} ·{' '}
                  {row.verdict === 'pass' ? t('Passed') : t('Failed')}
                </strong>
              )}
          </div>
          <IQReply row={row} expanded={expanded} />
          <div className='flex flex-wrap items-center gap-x-3'>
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
            {!row.probe &&
              (row.cache_measured ||
                row.cached != null ||
                (row.ok && !!row.input)) && (
                <span>
                  {row.cache_measured
                    ? t('Upstream cache reads')
                    : t('Cache Read')}{' '}
                  {row.cached ?? (row.cache_measured ? 0 : '—')}
                  {row.cache_measured && !!row.input && (
                    <strong>
                      {' '}
                      · {(((row.cached ?? 0) / row.input) * 100).toFixed(2)}%
                    </strong>
                  )}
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
  historyMinutes,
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
  historyMinutes?: number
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
  const [opened, setOpened] = useState<Check & { historical: boolean }>()
  const tooltipId = useId()
  const [selected, setSelected] = useState<number>()
  const hovered =
    selected != null && history[selected]?.at ? history[selected] : undefined
  const current =
    hovered ?? (count ? history.find((item) => item.at) : undefined)
  const range =
    minimum != null
      ? t('Last {{count}} checks', { count: 30 })
      : t('Last {{minutes}} min', { minutes: historyMinutes ?? minutes })
  // IQ bars are individual checks. Availability has one bar per minute
  // whenever the chart spans more time than the policy window.
  const activeSlots = (historyMinutes ?? minutes) > minutes ? minutes : 30
  const activeBars = minimum != null ? count : activeSlots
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
    <div className='relative grid grid-cols-[8.5rem_minmax(0,1fr)] items-center gap-x-1.5 gap-y-1 text-xs tabular-nums'>
      <div className='row-span-2 flex items-center gap-2'>
        <span
          className={`grid size-8 place-items-center rounded-full ${bad ? 'text-destructive bg-rose-500/10' : iconColor}`}
        >
          <Icon className='size-4' />
        </span>
        <div className='min-w-20'>
          <div className='text-muted-foreground flex flex-wrap items-center gap-x-1'>
            {label}
            <span className='text-[11px]'>
              {t('{{minutes}} min', { minutes })}
            </span>
          </div>
          <strong className={`text-lg tracking-tight ${bad ? alarm : ''}`}>
            {rate}
          </strong>
        </div>
      </div>
      <div className='w-[178px] max-w-full min-w-0 space-y-1'>
        <div className='text-muted-foreground flex flex-wrap justify-between gap-x-1 text-[11px]'>
          <span>{range}</span>
          {current && <span>{time(current.at)}</span>}
        </div>
        <div
          ref={strip}
          role='group'
          aria-label={`${label} · ${range}`}
          className='grid h-[14px] w-[178px] max-w-full min-w-0 grid-cols-[repeat(30,minmax(0,1fr))] gap-x-[2px]'
          onMouseLeave={() => setSelected(undefined)}
          onBlur={() => setSelected(undefined)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setSelected(undefined)
          }}
        >
          {Array.from({ length: 30 }, (_, i) => {
            const index = 29 - i
            const item = history[index]
            if (!item?.at) {
              return <span key={i} className='bg-muted min-w-0 rounded-[1px]' />
            }
            const percent = item.total
              ? (100 * (item.passed ?? 0)) / item.total
              : 0
            const mixed = percent > 0 && percent < 100
            const ok = item.verdict === 'pass' || percent === 100
            const description = [
              label,
              new Date(item.at * 1000).toLocaleString(),
              verdict(item),
              item.total ? `${percent.toFixed(2)}%` : '',
              index >= activeBars ? t('Outside the current window') : '',
            ]
              .filter(Boolean)
              .join(' · ')
            return (
              <button
                key={i}
                type='button'
                aria-label={description}
                aria-describedby={
                  selected === index && !opened ? tooltipId : undefined
                }
                onMouseEnter={() => setSelected(index)}
                onFocus={() => setSelected(index)}
                onClick={() => {
                  setOpened({ ...item, historical: index >= activeBars })
                  setSelected(undefined)
                }}
                className={`ring-foreground flex w-full min-w-0 flex-col rounded-[1px] border-0 p-0 ring-offset-1 hover:ring-1 ${ok ? 'bg-emerald-500' : 'bg-rose-500'}`}
              >
                {mixed && (
                  <span
                    className='block w-full rounded-t-[1px] bg-emerald-500'
                    style={{ height: `${Math.max(8, Math.min(92, percent))}%` }}
                  />
                )}
              </button>
            )
          })}
        </div>
      </div>
      {hovered && !opened && (
        <Tooltip.Root open disableHoverablePopup>
          <Tooltip.Portal>
            <Tooltip.Positioner
              anchor={strip}
              sideOffset={8}
              className='pointer-events-none z-50'
            >
              <Tooltip.Popup
                id={tooltipId}
                className='bg-popover text-popover-foreground pointer-events-none w-[min(23rem,calc(100vw-1.5rem))] rounded-xl border p-3 text-xs shadow-lg'
              >
                <div className='mb-1 font-medium'>
                  {label} ·{' '}
                  <strong
                    className={
                      hovered.verdict && hovered.verdict !== 'pass'
                        ? alarm
                        : undefined
                    }
                  >
                    {verdict(hovered)}
                  </strong>{' '}
                  · {new Date(hovered.at * 1000).toLocaleString()}
                  {selected != null && selected >= activeBars && (
                    <div className='text-muted-foreground'>
                      {t('Outside the current window')}
                    </div>
                  )}
                </div>
                <SampleDetails
                  key={hovered.at}
                  item={hovered}
                  target={target}
                  expanded={false}
                />
              </Tooltip.Popup>
            </Tooltip.Positioner>
          </Tooltip.Portal>
        </Tooltip.Root>
      )}
      {opened && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setOpened(undefined)
          }}
        >
          <DialogContent className='max-h-[80dvh] overflow-y-auto sm:max-w-xl'>
            <DialogTitle>
              {label} · {target.group} #{target.id}
            </DialogTitle>
            <DialogDescription>
              {new Date(opened.at * 1000).toLocaleDateString()} ·{' '}
              {opened.from && opened.until
                ? `${time(opened.from)} – ${time(opened.until)}`
                : time(opened.at)}{' '}
              · {verdict(opened)}
              {opened.historical && ` · ${t('Outside the current window')}`}
            </DialogDescription>
            <SampleDetails item={opened} target={target} expanded />
          </DialogContent>
        </Dialog>
      )}
      <div className='text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-0.5'>
        <span
          title={`${minutes} ${t('Minutes')}`}
          className='text-foreground border-r pr-2 font-medium'
        >
          {passed}/{count}
        </span>
        {current ? (
          <span
            className={
              current.verdict === 'pass' ||
              (!!current.total && current.total === current.passed)
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-destructive'
            }
          >
            {verdict(current)}
          </span>
        ) : (
          <span className='text-muted-foreground'>
            {t('No samples in window')}
          </span>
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
  if (!h.channel_users && !h.probes && !h.iq_window && !h.history?.length) {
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
        count={h.channel_users + h.probes}
        minutes={windowMinutes}
        historyMinutes={h.history_minutes}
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
      <div className='text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 text-xs'>
        <span>
          {t('Requests')} {h.users} · {t('Channel requests')} {h.channel_users}{' '}
          · {t('Probes')} {h.probes}
        </span>
        {(h.rate_bad || h.recovery_pending) && h.recovery_count != null && (
          <span
            className={
              h.recovered
                ? 'text-sky-700 dark:text-sky-300'
                : 'text-amber-700 dark:text-amber-400'
            }
          >
            {t('Consecutive recovery probes')} {h.recovery_count}
            {!!h.recovery_required && '/' + h.recovery_required}{' '}
            {h.recovered && t('Passed')}
          </span>
        )}
        {h.slow_timed > 0 && (
          <div className={h.slow_bad ? alarm : 'text-muted-foreground text-xs'}>
            {h.slow_bad && <TriangleAlert className='mr-1 inline size-3' />}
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
