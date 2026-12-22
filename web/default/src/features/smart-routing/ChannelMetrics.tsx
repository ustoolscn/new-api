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
  Activity,
  Brain,
  Check,
  Layers,
  Timer,
  TrendingDown,
  TrendingUp,
  Wallet,
  type LucideIcon,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { cn } from '@/lib/utils'

import { BalanceSummary } from './balance-reading'
import {
  quotaAmount,
  successPercent,
  type ChannelRow,
  type ChannelTab,
  type channelWindows,
} from './channel-overview'
import { Percentiles } from './latency'
import { ProbeStrip } from './probe-history'

type Props = {
  row: ChannelRow
  windows: ReturnType<typeof channelWindows>
  panelId: string
  tab?: ChannelTab
  show: (tab: ChannelTab) => void
}

function MetricLabel(props: { icon: LucideIcon; label: string; tone: string }) {
  return (
    <span className='inline-flex min-w-0 items-center gap-1 text-left text-[11px] leading-tight font-semibold [overflow-wrap:anywhere] @min-[760px]/channel:gap-1.5 @min-[760px]/channel:text-xs @min-[1120px]/channel:text-[13px]'>
      <span
        className={cn(
          'grid size-5 shrink-0 place-items-center rounded-md @min-[760px]/channel:size-6 @min-[1120px]/channel:size-[27px] @min-[1120px]/channel:rounded-lg',
          props.tone
        )}
      >
        <props.icon
          aria-hidden
          className='size-3.5 @min-[760px]/channel:size-4'
        />
      </span>
      {props.label}
    </span>
  )
}

const numberStyle =
  'text-[17px] leading-none font-bold tracking-tight @min-[660px]/channel:text-[19px] @min-[938px]/channel:text-[21px] @min-[1120px]/channel:text-[22px]'
const warning = 'text-red-700 dark:text-red-300'
const segment =
  'hover:bg-muted/45 focus-visible:ring-ring flex flex-1 cursor-pointer flex-col justify-between gap-1.5 rounded-md text-left focus-visible:ring-2'
const metricHead =
  'flex min-w-0 items-center justify-between gap-x-1 gap-y-0.5 text-muted-foreground text-[11px] @min-[938px]/channel:text-xs'
const metricValues =
  'flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-1'
const divider =
  'border-l pl-3 @min-[760px]/channel:pl-4 @min-[1120px]/channel:pl-6'
const moneyBox =
  'flex min-w-0 cursor-pointer flex-wrap items-center justify-between gap-x-1 gap-y-1 rounded-lg px-2 py-1.5 text-left [overflow-wrap:anywhere] hover:ring-1 focus-visible:ring-2 @min-[938px]/channel:flex-col @min-[938px]/channel:flex-nowrap @min-[938px]/channel:items-start @min-[938px]/channel:justify-center @min-[938px]/channel:gap-y-2 @min-[938px]/channel:rounded-xl @min-[938px]/channel:px-3.5 @min-[1120px]/channel:px-4'
const moneyTitle =
  'flex min-w-0 items-center gap-1 text-[11px] leading-tight font-semibold @min-[938px]/channel:gap-1.5 @min-[938px]/channel:text-xs @min-[1120px]/channel:text-[13px]'
const moneyValue =
  'max-w-full text-sm leading-tight font-bold tracking-tight @min-[938px]/channel:text-lg @min-[1120px]/channel:text-[21px]'
const speedValue =
  'text-foreground text-sm font-semibold tracking-tight @min-[760px]/channel:text-base @min-[1120px]/channel:text-lg'

export function ChannelMetrics(props: Props) {
  const { t } = useTranslation()
  const r = props.row
  const h = r.health
  const timing = h.latency?.ttft ?? h.latency?.image ?? h.latency?.duration
  let timingLabel = t('First token')
  if (!h.latency?.ttft && h.ttft == null) {
    if (h.latency?.image || h.total_ms != null) {
      timingLabel = t('Image generation time')
    } else if (h.latency?.duration) {
      timingLabel = t('Total response time')
    }
  }
  const { short, long } = props.windows
  const target = { group: r.group, id: r.id }
  const minutes = h.rate_window || r.window
  const historyMinutes = h.history_minutes || minutes
  const iq = h.iq_window > 0
  const failedIQ = h.iq_bad || h.iq_latest_bad
  const loss = r.today_profit != null && r.today_profit < 0
  const ProfitIcon = loss ? TrendingDown : TrendingUp
  const isP10 = h.cache_ignored != null && (!h.cache_samples || !!h.cache_p10)
  const reveal = (tab: ChannelTab) => ({
    'aria-expanded': props.tab === tab,
    'aria-controls': props.tab ? props.panelId : undefined,
    onClick: () => props.show(tab),
  })
  return (
    <div className='mt-3 grid min-w-0 grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] gap-3 @min-[665px]/channel:grid-cols-[1.32fr_1.06fr_1.13fr_1.21fr] @min-[760px]/channel:gap-x-4 @min-[938px]/channel:grid-cols-[1.38fr_1.07fr_1.04fr_1.58fr] @min-[1120px]/channel:grid-cols-[1.5fr_1.16fr_1.04fr_1.56fr] @min-[1120px]/channel:gap-x-6'>
      <div className='flex min-w-0 flex-col gap-1.5'>
        <button type='button' {...reveal('health')} className={segment}>
          <span className={metricHead}>
            <span className='text-foreground inline-flex min-w-0'>
              <MetricLabel
                icon={Activity}
                label={t('{{minutes}} min success rate', { minutes })}
                tone={
                  short.bad
                    ? 'bg-rose-500/10 text-red-700 dark:text-red-300'
                    : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                }
              />
            </span>
            {long && (
              <span className='text-right'>
                <span className='hidden @min-[938px]/channel:inline'>
                  {t('{{days}} day success rate', { days: h.long_days })}
                </span>
                <span className='@min-[938px]/channel:hidden'>
                  {t('{{days}} days', { days: h.long_days })}
                </span>
              </span>
            )}
          </span>
          <span className={metricValues}>
            <strong className={cn(numberStyle, short.bad && warning)}>
              {successPercent(short.passed, short.total)}
            </strong>
            {!!short.total && short.passed != null && (
              <span className='text-muted-foreground mr-auto hidden text-xs @min-[938px]/channel:inline'>
                {short.passed}/{short.total}
              </span>
            )}
            {long && (
              <strong
                className={cn(
                  'text-sm leading-none font-semibold tracking-tight @min-[660px]/channel:text-base @min-[938px]/channel:text-[17px] @min-[1120px]/channel:text-lg',
                  long.bad && warning
                )}
              >
                {successPercent(long.passed, long.total)}
              </strong>
            )}
          </span>
        </button>
        <ProbeStrip
          compact
          target={target}
          label={t('Success rate')}
          passed={short.passed ?? 0}
          count={short.total}
          history={h.history}
          minutes={minutes}
          historyMinutes={historyMinutes}
        />
      </div>
      <div className={cn('flex min-w-0 flex-col gap-1.5', divider)}>
        <button type='button' {...reveal('health')} className={segment}>
          <span className={metricHead}>
            <span className='text-foreground inline-flex min-w-0'>
              <MetricLabel
                icon={Brain}
                label={t('IQ checks')}
                tone={
                  failedIQ
                    ? 'bg-rose-500/10 text-red-700 dark:text-red-300'
                    : 'bg-violet-500/10 text-violet-700 dark:text-violet-300'
                }
              />
            </span>
            {iq && (
              <span className='hidden text-right @min-[500px]/channel:inline'>
                {t('{{minutes}} min', { minutes: h.iq_window })}
              </span>
            )}
          </span>
          <span className={metricValues}>
            <strong className={cn(numberStyle, failedIQ && warning)}>
              {iq ? successPercent(h.iq_passed, h.iq_count) : '—'}
            </strong>
            {iq && h.iq_count > 0 && (
              <span
                className={cn(
                  'inline-flex items-center gap-1 text-[11px] font-medium @min-[760px]/channel:text-xs',
                  failedIQ ? warning : 'text-emerald-700 dark:text-emerald-300'
                )}
              >
                {h.iq_count === h.iq_passed && (
                  <Check
                    aria-hidden
                    className='hidden size-3 @min-[760px]/channel:block'
                  />
                )}
                {h.iq_passed}/{h.iq_count}
              </span>
            )}
          </span>
        </button>
        {iq || !!h.iq_history?.length ? (
          <ProbeStrip
            compact
            iq
            target={target}
            history={h.iq_history}
            label={t('IQ checks')}
            passed={h.iq_passed}
            count={h.iq_count}
            minutes={h.iq_window}
          />
        ) : (
          <span className='text-muted-foreground text-[11px] leading-[14px]'>
            {t('No data')}
          </span>
        )}
      </div>
      <button
        type='button'
        {...reveal('health')}
        className='text-muted-foreground hover:bg-muted/45 focus-visible:ring-ring flex min-w-0 cursor-pointer flex-col justify-between gap-1 rounded-md text-left focus-visible:ring-2 @min-[665px]/channel:rounded-none @min-[665px]/channel:border-l @min-[665px]/channel:pl-3 @min-[760px]/channel:pl-4 @min-[1120px]/channel:pl-6'
      >
        <span className='border-border/70 flex flex-col gap-1.5 border-b pb-2'>
          <MetricLabel
            icon={Timer}
            label={timingLabel}
            tone='bg-sky-500/10 text-sky-700 dark:text-sky-300'
          />
          <Percentiles
            values={timing}
            median={h.ttft ?? h.total_ms}
            warning={h.latency_bad}
            compact
          />
        </span>
        <span className='flex flex-wrap items-center justify-between gap-x-1 pt-0.5'>
          <MetricLabel
            icon={Layers}
            label={isP10 ? `${t('Cache')} P10` : t('Cache hit rate')}
            tone='bg-amber-500/10 text-amber-700 dark:text-amber-300'
          />
          <strong className={speedValue}>
            {h.cache_hit_rate == null ? '—' : `${h.cache_hit_rate.toFixed(2)}%`}
          </strong>
        </span>
      </button>
      <div className='grid min-w-0 grid-cols-1 gap-1.5 @min-[938px]/channel:grid-cols-2 @min-[938px]/channel:gap-2'>
        <button
          type='button'
          {...reveal('money')}
          className={cn(
            moneyBox,
            'bg-sky-500/10 text-sky-800 dark:text-sky-300',
            !r.balance_source && 'bg-muted/60 text-muted-foreground',
            h.balance_low && 'bg-rose-500/10 text-red-700 dark:text-red-300'
          )}
        >
          <span className={moneyTitle}>
            <Wallet aria-hidden className='size-4 shrink-0' />
            {t('Balance')}
          </span>
          <strong className={moneyValue}>
            <BalanceSummary health={r.balance_source ? h : undefined} />
          </strong>
        </button>
        <button
          type='button'
          {...reveal('money')}
          className={cn(
            moneyBox,
            loss
              ? 'bg-rose-500/10 text-red-700 dark:text-red-300'
              : 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
          )}
        >
          <span className={moneyTitle}>
            <ProfitIcon aria-hidden className='size-4 shrink-0' />
            <span className='hidden @min-[938px]/channel:inline'>
              {t('Estimated profit today')}
            </span>
            <span className='@min-[938px]/channel:hidden'>
              {t('Estimated gross profit')}
            </span>
          </span>
          <strong className={moneyValue}>{quotaAmount(r.today_profit)}</strong>
        </button>
      </div>
    </div>
  )
}
