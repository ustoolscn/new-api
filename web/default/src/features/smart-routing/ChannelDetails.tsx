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

import { Settings2, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { hasPermission } from '@/lib/admin-permissions'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { BalanceReading } from './balance-reading'
import { CacheRate } from './cache-rate'
import {
  quotaAmount,
  splitSamples,
  successPercent,
  type ChannelRow,
  type ChannelTab,
  type RateWindow,
  type channelWindows,
} from './channel-overview'
import {
  alarm,
  ChannelHistory,
  ChannelRateSources,
  ProbeStrip,
} from './probe-history'
import { RouteUsageButton } from './route-usage'

type DetailsProps = {
  id: string
  row: ChannelRow
  windows: ReturnType<typeof channelWindows>
  tab: ChannelTab
  onTab: (tab: ChannelTab) => void
  close: () => void
  edit: (row: ChannelRow) => void
}

function Stat(props: { title: string; children: ReactNode; bad?: boolean }) {
  return (
    <div className='min-w-0 [overflow-wrap:anywhere]'>
      <dt className='text-muted-foreground mb-1'>{props.title}</dt>
      <dd
        className={cn(
          'text-sm font-semibold',
          props.bad && 'text-red-700 dark:text-red-300'
        )}
      >
        {props.children}
      </dd>
    </div>
  )
}

function fraction(ok?: number, total?: number) {
  if (total == null) return '—'
  if (total === 0 || ok == null) return total.toLocaleString()
  return `${ok}/${total}`
}

function RateRow(props: { label: string; data: RateWindow }) {
  const { t } = useTranslation()
  const d = props.data
  const { real, realPassed } = splitSamples(d)
  const insufficient = d.minimum != null && d.total < d.minimum
  return (
    <tr>
      <th scope='row' className='text-left font-medium'>
        {props.label}
      </th>
      <td>{fraction(realPassed, real)}</td>
      <td>{fraction(d.probePassed, d.probes)}</td>
      <td>
        <strong className={d.bad ? alarm : undefined}>
          {successPercent(d.passed, d.total)}
        </strong>
        {!!d.total && (
          <span className='text-muted-foreground block text-[11px]'>
            {fraction(d.passed, d.total)}
          </span>
        )}
      </td>
      <td className='text-muted-foreground'>
        {d.threshold ? `≥ ${d.threshold}%` : '—'}
        {insufficient && (
          <span className='block text-[11px]'>
            {t('Minimum samples')} {d.minimum}
          </span>
        )}
      </td>
    </tr>
  )
}

const fine = 'grid grid-cols-2 gap-3 @min-[665px]/channel:grid-cols-4'
const foot =
  'text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-2 text-xs'
function HealthDetails(props: Pick<DetailsProps, 'row' | 'windows'>) {
  const { t } = useTranslation()
  const r = props.row
  const h = r.health
  const { short, long } = props.windows
  const target = { group: r.group, id: r.id }
  const minutes = h.rate_window || r.window
  const historyMinutes = h.history_minutes || minutes
  let timeTitle = 'TTFT'
  if (h.total_ms != null) timeTitle = t('Median image time')
  else if (h.ttft_samples) {
    timeTitle = `${t('First token')} P50 · ${t('Requests')} ${h.ttft_samples}`
  } else if (h.ttft != null) timeTitle = t('Bucketed TTFT median')
  const total = h.channel_users + h.probes
  return (
    <div className='space-y-3'>
      <div className='grid items-center gap-4 @min-[750px]/channel:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]'>
        <table className='w-full table-fixed text-right text-xs [overflow-wrap:anywhere] [&_td]:py-1 [&_th]:py-1'>
          <thead className='text-muted-foreground [&_th]:font-medium'>
            <tr>
              <th scope='col' className='text-left'>
                {t('Time window')}
              </th>
              <th scope='col'>{t('Real requests')}</th>
              <th scope='col'>{t('Probes')}</th>
              <th scope='col'>{t('Success rate')}</th>
              <th scope='col'>{t('Threshold')}</th>
            </tr>
          </thead>
          <tbody>
            <RateRow label={t('{{minutes}} min', { minutes })} data={short} />
            {long && (
              <RateRow
                label={t('{{days}} days', { days: h.long_days })}
                data={long}
              />
            )}
          </tbody>
        </table>
        <div className='min-w-0 space-y-2'>
          <div className='space-y-1'>
            <div className={foot}>
              {t('Requests and probes')} ·{' '}
              {t('Last {{minutes}} min', { minutes: historyMinutes })}
            </div>
            <ProbeStrip
              compact
              hideRange
              target={target}
              label={t('Success rate')}
              minutes={minutes}
              historyMinutes={historyMinutes}
              history={h.history}
              count={short.total}
              passed={short.passed ?? 0}
            />
          </div>
          {!!h.iq_window && (
            <div className='space-y-1'>
              <div className={foot}>
                {t('IQ checks')} · {t('Last {{count}} checks', { count: 30 })}
              </div>
              <ProbeStrip
                compact
                hideRange
                iq
                target={target}
                label={t('IQ checks')}
                history={h.iq_history}
                minutes={h.iq_window}
                count={h.iq_count}
                passed={h.iq_passed}
              />
            </div>
          )}
        </div>
      </div>
      <dl className={cn(fine, 'items-start border-t pt-3')}>
        <Stat title={timeTitle} bad={h.latency_bad}>
          {(h.total_ms ?? h.ttft) == null ? '—' : `${h.total_ms ?? h.ttft} ms`}
          {h.latency_bad && (
            <span className='ml-1 text-xs'>&gt; {h.latency_limit} ms</span>
          )}
        </Stat>
        <div>
          <dt className='sr-only'>{t('Cache hit rate')}</dt>
          <dd>
            <CacheRate health={h} minutes={r.window} />
          </dd>
        </div>
        <Stat
          title={
            h.slow_ms
              ? `${t('Slow first tokens')} > ${h.slow_ms / 1000} s`
              : t('Slow first tokens')
          }
          bad={h.slow_bad}
        >
          {h.slow_timed > 0
            ? `${fraction(h.slow_count, h.slow_timed)} · ${h.slow_rate.toFixed(
                2
              )}%`
            : '—'}
          {h.slow_timed > 0 && (
            <span className='text-muted-foreground block text-xs font-normal'>
              {t('{{minutes}} min', { minutes: h.slow_window })}
              {!!h.slow_limit && ` · ≥ ${h.slow_limit}%`}
            </span>
          )}
        </Stat>
        <Stat
          title={
            h.iq_window
              ? `${t('IQ checks')} · ${t('{{minutes}} min', {
                  minutes: h.iq_window,
                })}`
              : t('IQ checks')
          }
          bad={h.iq_bad || h.iq_latest_bad}
        >
          {h.iq_window ? fraction(h.iq_passed, h.iq_count) : '—'}
          {!!h.iq_window && !!h.iq_success && (
            <span className='text-muted-foreground block text-xs font-normal'>
              ≥ {h.iq_success}%
              {h.iq_minimum > 0 && ` · ${t('Minimum samples')} ${h.iq_minimum}`}
            </span>
          )}
        </Stat>
      </dl>
      <div className={foot}>
        <ChannelHistory target={target} />
        {r.managed &&
          h.enough === false &&
          !!r.minimum &&
          !!r.probe_minimum && (
            <span>
              {t('Requests and probes')} · {t('Total')} {total}/{r.minimum}{' '}
              {t('or')} {t('Probes')} {h.probes}/{r.probe_minimum}
            </span>
          )}
        {(h.rate_bad || h.recovery_pending) && h.recovery_count != null && (
          <span>
            {t('Consecutive recovery probes')} {h.recovery_count}
            {!!h.recovery_required && `/${h.recovery_required}`}{' '}
            {h.recovered && t('Passed')}
          </span>
        )}
      </div>
    </div>
  )
}

function MoneyDetails(props: { row: ChannelRow }) {
  const { t } = useTranslation()
  const r = props.row
  return (
    <div className='space-y-3'>
      <dl className={fine}>
        <Stat title={t('Billed usage')}>{quotaAmount(r.today_billed)}</Stat>
        <Stat title={t('Estimated cost')}>{quotaAmount(r.today_cost)}</Stat>
        <Stat
          title={t('Estimated profit today')}
          bad={(r.today_profit ?? 0) < 0}
        >
          {quotaAmount(r.today_profit)}
        </Stat>
        <Stat title={t('Cost multiplier')}>
          {r.cost == null ? '—' : `×${r.cost}`}
        </Stat>
      </dl>
      <div className={cn(foot, 'border-t pt-2')}>
        <span>
          {t('Today')} · {r.group}
        </span>
        {r.balance_source && (
          <span className='flex flex-wrap items-center gap-x-2 [&_small]:text-xs [&>span]:flex [&>span]:flex-wrap [&>span]:gap-x-3'>
            {t('Balance')} <BalanceReading health={r.health} />
            {r.health.balance_low && (
              <strong className={alarm}>
                {r.balance_floor > 0 ? '< ' : '≤ '}
                {r.balance_floor} USD
              </strong>
            )}
          </span>
        )}
        <RouteUsageButton channel={r} />
      </div>
    </div>
  )
}

function RoutingDetails(props: Pick<DetailsProps, 'row' | 'edit'>) {
  const { t } = useTranslation()
  const canEdit = useAuthStore((s) =>
    hasPermission(s.auth.user, 'routing', 'write')
  )
  const r = props.row
  const pending = Object.entries(r.health.pending_models ?? {})
  return (
    <div className='space-y-3'>
      <dl className={fine}>
        <Stat title={t('First choice for models')}>
          {r.preferred_models?.length ?? 0}
        </Stat>
        <Stat title={t('Priority')}>{r.priority}</Stat>
        <Stat title={t('Weight')}>{r.weight}</Stat>
        <Stat title={t('Cost multiplier')}>
          {r.cost == null ? '—' : `×${r.cost}`}
        </Stat>
      </dl>
      {!!r.preferred_models?.length && (
        <div className='flex flex-wrap gap-1.5'>
          {r.preferred_models.map((model) => (
            <span
              key={model}
              className='bg-muted rounded px-1.5 py-1 break-all'
            >
              {model}
            </span>
          ))}
        </div>
      )}
      {!!pending.length && (
        <div className='flex flex-wrap items-center gap-2 text-amber-800 dark:text-amber-300'>
          {t('Awaiting recovery')}
          {pending.map(([name, n]) => (
            <span
              className='rounded bg-amber-500/10 px-1.5 py-1 break-all'
              key={name}
            >
              {name} · {n}/{r.health.recovery_required}
            </span>
          ))}
        </div>
      )}
      <div className={cn(foot, 'border-t pt-2')}>
        <ChannelRateSources health={r.health} />
        {!!r.traffic_at && (
          <span>
            {t('User traffic')}{' '}
            {new Date(r.traffic_at * 1000).toLocaleTimeString()}
          </span>
        )}
        {canEdit && (
          <Button
            type='button'
            size='sm'
            variant='outline'
            onClick={() => props.edit(r)}
          >
            <Settings2 aria-hidden />
            {t('Edit channel routing')}
          </Button>
        )}
      </div>
    </div>
  )
}

export function ChannelDetails(props: DetailsProps) {
  const { t } = useTranslation()
  return (
    <Tabs
      id={props.id}
      className='bg-muted/20 gap-3 border-t px-3 pt-1 pb-3 text-xs @min-[760px]/channel:px-4 @min-[1120px]/channel:px-[22px] [&_[data-slot=tabs-content]]:text-xs'
      value={props.tab}
      onValueChange={(tab) => {
        if (tab === 'health' || tab === 'money' || tab === 'route') {
          props.onTab(tab)
        }
      }}
    >
      <div className='flex items-center justify-between gap-1 border-b'>
        <TabsList
          variant='line'
          aria-label={`${props.row.name} · ${t('Channel details')}`}
          className='[&_button]:data-active:text-primary [&_button]:after:bg-primary min-w-0 flex-wrap justify-start gap-0 px-0 group-data-horizontal/tabs:h-auto [&_button]:h-auto [&_button]:flex-none [&_button]:px-1 [&_button]:py-1 [&_button]:text-xs @min-[500px]/channel:[&_button]:px-2'
        >
          <TabsTrigger value='health'>{t('Health details')}</TabsTrigger>
          <TabsTrigger value='money'>{t('Usage and profit')}</TabsTrigger>
          <TabsTrigger value='route'>{t('Routing parameters')}</TabsTrigger>
        </TabsList>
        <Button
          type='button'
          size='icon-sm'
          variant='ghost'
          aria-label={t('Close')}
          onClick={props.close}
        >
          <X aria-hidden />
        </Button>
      </div>
      <TabsContent value='health'>
        <HealthDetails row={props.row} windows={props.windows} />
      </TabsContent>
      <TabsContent value='money'>
        <MoneyDetails row={props.row} />
      </TabsContent>
      <TabsContent value='route'>
        <RoutingDetails row={props.row} edit={props.edit} />
      </TabsContent>
    </Tabs>
  )
}
