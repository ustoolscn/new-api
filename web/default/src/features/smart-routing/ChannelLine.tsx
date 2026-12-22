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
  ChartNoAxesColumn,
  ChevronDown,
  Layers,
  Radio,
  ScanLine,
  Settings2,
  Tag,
  TriangleAlert,
} from 'lucide-react'
import { memo, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

import {
  channelWindows,
  trafficSource,
  type ChannelRow,
  type ChannelTab,
  type RateWindow,
} from './channel-overview'
import { ChannelDetails } from './ChannelDetails'
import { ChannelMetrics } from './ChannelMetrics'

type RowProps = {
  row: ChannelRow
  edit: (row: ChannelRow) => void
}

function TrafficBadge(props: { row: ChannelRow; short: RateWindow }) {
  const { t } = useTranslation()
  const source = trafficSource(props.row, props.short)
  if (!source) return null
  if (source.kind === 'live') {
    return (
      <span
        className='inline-flex items-center gap-1 rounded-full bg-blue-600 px-2 py-0.5 text-xs font-semibold text-white'
        title={`${t('User traffic · last 60s')} · ${new Date(
          (props.row.traffic_at ?? 0) * 1000
        ).toLocaleTimeString()}`}
      >
        <Radio aria-hidden className='size-3.5' />
        {t('User traffic')}
      </span>
    )
  }
  const cross = source.kind === 'other'
  const Icon = cross ? Layers : ScanLine
  return (
    <span className='text-muted-foreground bg-muted inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium'>
      <Icon aria-hidden className='size-3.5' />
      {cross
        ? t('Other groups · {{requests}}', { requests: source.count })
        : t('Probes only')}
    </span>
  )
}

function StatusBadge(props: { row: ChannelRow }) {
  const { t } = useTranslation()
  const r = props.row
  const h = r.health
  let label = r.managed ? t('Enabled') : t('Passive only')
  let color = 'bg-muted text-muted-foreground'
  if (!r.enabled) label = t('Disabled')
  else if (h.recovery_pending) {
    label = t('Awaiting recovery')
    if (h.recovery_required) {
      label += ` ${h.recovery_count ?? 0}/${h.recovery_required}`
    }
    color = 'bg-amber-500/10 text-amber-800 dark:text-amber-300'
  } else if (h.bad) {
    label = t('Warning')
    color = 'bg-rose-500/10 text-red-700 dark:text-red-300'
  } else if (h.ready) {
    label = t('Healthy')
    color = 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
  }
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold',
        color
      )}
    >
      <i aria-hidden className='size-1.5 shrink-0 rounded-full bg-current' />
      {label}
    </span>
  )
}

export const ChannelLine = memo(function ChannelLine(props: RowProps) {
  const { t } = useTranslation()
  const r = props.row
  const h = r.health
  const windows = channelWindows(h)
  const [tab, setTab] = useState<ChannelTab>()
  const detailsId = useId()
  const toggle = useRef<HTMLButtonElement>(null)
  const pending = Object.keys(h.pending_models ?? {}).length
  const models = r.preferred_models?.length ?? 0
  const lowTime = h.balance_seconds != null && h.balance_seconds < 1800
  return (
    <article
      aria-label={`${r.name} #${r.id}`}
      className={cn(
        '@container/channel tabular-nums [contain-intrinsic-block-size:auto_290px] [content-visibility:auto] md:[contain-intrinsic-block-size:auto_158px]',
        !!r.traffic_at &&
          'bg-blue-500/[0.025] shadow-[inset_3px_0_0_var(--color-blue-600)]'
      )}
    >
      <div className='px-3 pt-3 pb-4 @min-[760px]/channel:px-4 @min-[1120px]/channel:px-[22px] @min-[1120px]/channel:pt-4 @min-[1120px]/channel:pb-5'>
        <div className='flex flex-wrap items-center gap-x-2 gap-y-1.5'>
          <h4 className='max-w-full text-base leading-snug font-bold tracking-tight [overflow-wrap:anywhere] @min-[1120px]/channel:text-[17px]'>
            {r.name}
          </h4>
          <span className='text-muted-foreground text-xs'>#{r.id}</span>
          <div className='order-1 inline-flex max-w-full flex-wrap items-center gap-1.5 @min-[515px]/channel:order-none'>
            <TrafficBadge row={r} short={windows.short} />
            <StatusBadge row={r} />
          </div>
          <div className='text-muted-foreground [&_b]:text-foreground [&_svg]:text-primary order-last flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[11px] @min-[665px]/channel:order-none @min-[665px]/channel:gap-x-3 @min-[665px]/channel:text-xs [&_b]:text-[13px] [&_b]:font-semibold [&_svg]:size-3.5'>
            {models > 0 && (
              <button
                type='button'
                className='hover:text-primary inline-flex cursor-pointer items-center gap-1 rounded-sm hover:underline'
                onClick={() => setTab('route')}
                aria-expanded={tab === 'route'}
                aria-controls={tab ? detailsId : undefined}
              >
                <Layers aria-hidden />
                {t('First choice')} <b>{models}</b>{' '}
                <span className='sr-only @min-[410px]/channel:not-sr-only'>
                  {t('models')}
                </span>
              </button>
            )}
            <span className='inline-flex items-center gap-1'>
              <ChartNoAxesColumn aria-hidden />
              {t('Group requests')} <b>{h.users.toLocaleString()}</b>
            </span>
            <span
              className='hidden items-center gap-1 @min-[938px]/channel:inline-flex'
              title={t('Cost multiplier')}
            >
              <Tag aria-hidden />
              {t('Cost')} <b>{r.cost == null ? '—' : `×${r.cost}`}</b>
            </span>
          </div>
          <div className='ml-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-1'>
            <Button
              type='button'
              variant='ghost'
              size='sm'
              className='text-muted-foreground hidden @min-[515px]/channel:inline-flex'
              onClick={() => setTab('route')}
              aria-expanded={tab === 'route'}
              aria-controls={tab ? detailsId : undefined}
            >
              <Settings2 aria-hidden />
              <span className='sr-only @min-[740px]/channel:not-sr-only'>
                {t('Parameters')}
              </span>
            </Button>
            <Button
              type='button'
              ref={toggle}
              size='sm'
              variant='outline'
              className='text-primary'
              aria-expanded={!!tab}
              aria-controls={tab ? detailsId : undefined}
              onClick={() => setTab(tab ? undefined : 'health')}
            >
              {tab ? t('Collapse') : t('Channel details')}
              <ChevronDown
                aria-hidden
                className={cn('transition-transform', tab && 'rotate-180')}
              />
            </Button>
          </div>
        </div>
        <ChannelMetrics
          row={r}
          windows={windows}
          panelId={detailsId}
          tab={tab}
          show={setTab}
        />
        {(pending > 0 ||
          h.iq_latest_bad ||
          h.slow_bad ||
          h.balance_low ||
          lowTime) && (
          <div className='mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium text-amber-800 dark:text-amber-300'>
            <TriangleAlert aria-hidden className='size-3.5' />
            {pending > 0 && (
              <button
                type='button'
                className='cursor-pointer underline'
                onClick={() => setTab('route')}
              >
                {t('Awaiting recovery')} · {t('Models')} {pending}
              </button>
            )}
            {h.iq_latest_bad && <span>{t('Latest IQ check failed')}</span>}
            {h.slow_bad && (
              <span>
                {t('Slow first tokens')} · {h.slow_rate.toFixed(2)}%
              </span>
            )}
            {h.balance_low && <span>{t('Low balance')}</span>}
            {lowTime && (
              <span>
                {t('Estimated time left')}{' '}
                {h.balance_seconds && h.balance_seconds < 60
                  ? '<1'
                  : Math.floor((h.balance_seconds ?? 0) / 60)}{' '}
                {t('Minutes')}
              </span>
            )}
          </div>
        )}
      </div>
      {tab && (
        <ChannelDetails
          id={detailsId}
          row={r}
          windows={windows}
          tab={tab}
          onTab={setTab}
          edit={props.edit}
          close={() => {
            setTab(undefined)
            toggle.current?.focus({ preventScroll: true })
          }}
        />
      )}
    </article>
  )
})
