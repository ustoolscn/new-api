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

import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import {
  ArrowLeft,
  Radio,
  RefreshCw,
  Settings2,
  Wallet,
  TrendingUp,
  Timer,
  AlertTriangle,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { hasPermission } from '@/lib/admin-permissions'
import { api } from '@/lib/api'
import { formatQuotaWithCurrency, getCurrencyLabel } from '@/lib/currency'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { CacheRate } from './cache-rate'
import {
  ChannelEditor,
  BalanceReading,
  GroupSettings,
  type Health,
} from './group-settings'
import { alarm, ProbeHistory } from './probe-history'
import { rankings, resolveRankOrder, type RankKey } from './rankings'
import { RouteUsageButton, RouteUsageProvider } from './route-usage'
import { StrategyLibrary } from './strategy-library'
import { SwitchHistory } from './switch-history'

type Row = {
  traffic_at?: number
  preferred_models?: string[]
  fallback_models?: string[]
  today_cost?: number | null
  today_billed?: number | null
  today_profit?: number | null
  balance_floor: number
  minimum?: number
  probe_minimum?: number
  auto: boolean
  ranking?: RankKey
  rank_order?: RankKey[]
  active_preset?: string
  group: string
  group_ratio: number
  id: number
  name: string
  enabled: boolean
  managed: boolean
  priority: number
  weight: number
  cost: number | null
  balance_source: string
  window_end: number
  window: number
  health: Health
}

const route = getRouteApi('/_authenticated/smart-routing/')
const samples = (row: Row) => row.health.channel_users + row.health.probes
const hasResult = (row: Row) =>
  samples(row) > 0 ||
  !!row.health.iq_at ||
  !!row.health.history?.length ||
  !!row.health.iq_history?.length ||
  row.health.balance != null

export function SmartRouting() {
  const { t } = useTranslation()
  const { group, tab = 'overview' } = route.useSearch()
  const isLibrary = !group && tab === 'strategies'
  const showGroups = !group && !isLibrary
  const needsAlertEmail = useAuthStore(
    (s) => s.auth.user?.role === ROLE.SUPER_ADMIN && s.auth.user.email === ''
  )
  const canEdit = useAuthStore((s) =>
    hasPermission(s.auth.user, 'routing', 'write')
  )
  const navigate = route.useNavigate()
  const client = useQueryClient()
  const [editing, setEditing] = useState<Row>()
  const [filter, setFilter] = useState('')
  const [search, setSearch] = useState('')
  const [warnings, setWarnings] = useState(false)
  const query = useQuery({
    queryKey: ['route-overview'],
    enabled: showGroups,
    queryFn: async () => {
      const { data } = await api.get<{
        success: boolean
        message: string
        data: Row[]
      }>('/api/channel/group-routing', { params: { overview: true } })
      if (!data.success) throw new Error(data.message)
      return data.data
    },
    refetchInterval: 15000,
  })
  const rows = showGroups ? (query.data ?? []) : []
  const activeGroups = new Set(rows.filter(hasResult).map((r) => r.group))
  const traffic = new Map<string, Row[]>()
  const usage = new Map<string, number>()
  let totalRequests = 0
  for (const row of rows) {
    if (row.traffic_at) {
      const active = traffic.get(row.group) ?? []
      active.push(row)
      traffic.set(row.group, active)
    }
    totalRequests += row.health.users
    usage.set(row.group, (usage.get(row.group) ?? 0) + row.health.users)
  }
  const compareGroups = (a: string, b: string) =>
    (usage.get(b) ?? 0) - (usage.get(a) ?? 0) ||
    Number(activeGroups.has(b)) - Number(activeGroups.has(a)) ||
    a.localeCompare(b)
  const groups = [...usage.keys()].sort(compareGroups)
  const fallbacks = new Map<string, Set<string>>()
  for (const row of rows) {
    if (!row.fallback_models?.length) continue
    const models = fallbacks.get(row.group) ?? new Set<string>()
    for (const model of row.fallback_models) models.add(model)
    fallbacks.set(row.group, models)
  }
  const readyGroups = new Set(
    rows
      .filter((r) => r.enabled && r.health.ready && !r.health.bad)
      .map((r) => r.group)
  )
  const blockedGroups = new Set(
    rows
      .filter(
        (r) => r.auto && r.enabled && r.health.bad && !readyGroups.has(r.group)
      )
      .map((r) => r.group)
  )
  const visible = new Map<string, Row[]>()
  const term = search.trim().toLowerCase()
  for (const r of rows) {
    if (
      (filter && filter !== r.group) ||
      (warnings && !r.health.bad && !r.health.pending_models) ||
      !`@${r.group} #${r.id} ${r.name}`.toLowerCase().includes(term)
    ) {
      continue
    }
    const list = visible.get(r.group) ?? []
    list.push(r)
    visible.set(r.group, list)
  }
  function close() {
    void client.invalidateQueries({ queryKey: ['route-overview'] })
    void navigate({ search: { group: undefined } })
  }
  let description = t(
    'Availability combines user traffic and probes by time. IQ shows individual checks. Newest on the right.'
  )
  if (group) description = t('Settings')
  else if (tab === 'history')
    description = t(
      'Expand a switch to compare channel metrics at the time of the change.'
    )
  else if (isLibrary) {
    description = t(
      'Create reusable strategies here. Choose one in group settings and save the group to apply it.'
    )
  }
  return (
    <RouteUsageProvider>
      <SectionPageLayout>
        <SectionPageLayout.Title>
          {t('Smart routing')}
          {group && ` / ${group}`}
        </SectionPageLayout.Title>
        <SectionPageLayout.Description>
          {description}
        </SectionPageLayout.Description>
        {!isLibrary && (
          <SectionPageLayout.Actions>
            {group ? (
              <Button variant='outline' onClick={close}>
                <ArrowLeft />
                {t('Overview')}
              </Button>
            ) : (
              <Button
                variant='outline'
                disabled={query.isFetching}
                onClick={() =>
                  tab === 'history'
                    ? void client.invalidateQueries({
                        queryKey: ['switch-history'],
                      })
                    : void query.refetch()
                }
              >
                <RefreshCw className={query.isFetching ? 'animate-spin' : ''} />
                {t('Refresh')}
              </Button>
            )}
          </SectionPageLayout.Actions>
        )}
        <SectionPageLayout.Content>
          {group ? (
            <GroupSettings key={group} group={group} close={close} />
          ) : (
            <Tabs
              value={tab}
              onValueChange={(value) =>
                void navigate({
                  search: {
                    tab:
                      value === 'history' || value === 'strategies'
                        ? value
                        : undefined,
                  },
                  resetScroll: false,
                })
              }
              className='gap-4'
            >
              <div className='flex flex-wrap items-center gap-x-5 border-b pb-1'>
                <TabsList
                  aria-label={t('Smart routing')}
                  variant='line'
                  className='max-w-full flex-wrap justify-start gap-x-5 gap-y-2 p-0 group-data-horizontal/tabs:h-auto'
                >
                  <TabsTrigger className='h-8 flex-none px-0' value='overview'>
                    {t('Overview')}
                  </TabsTrigger>
                  <TabsTrigger className='h-8 flex-none px-0' value='history'>
                    {t('Switch history')}
                  </TabsTrigger>
                  <TabsTrigger
                    className='h-8 flex-none px-0'
                    value='strategies'
                  >
                    {t('Routing strategy library')}
                  </TabsTrigger>
                </TabsList>
                {tab === 'overview' && (
                  <div className='text-muted-foreground ml-auto hidden gap-4 text-xs sm:flex'>
                    <span>
                      <i className='mr-1 inline-block size-2 rounded-full bg-emerald-500' />
                      {t('Passed')}
                    </span>
                    <span>
                      <i className='mr-1 inline-block size-2 rounded-full bg-rose-500' />
                      {t('Failed')}
                    </span>
                  </div>
                )}
              </div>
              {showGroups && (
                <div
                  role='group'
                  aria-label={t('Filter by group')}
                  className='flex flex-wrap gap-2'
                >
                  {['', ...groups].map((name) => (
                    <button
                      key={name}
                      type='button'
                      aria-pressed={filter === name}
                      onClick={() => setFilter(name)}
                      className='hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground max-w-full cursor-pointer rounded-full border px-4 py-1.5 text-sm font-medium break-all'
                    >
                      {name || t('All Groups')}
                      <span className='ml-2 text-xs opacity-75'>
                        {t('Requests')}{' '}
                        {(name
                          ? usage.get(name)
                          : totalRequests
                        )?.toLocaleString()}
                      </span>
                    </button>
                  ))}
                </div>
              )}
              <TabsContent value='history' className='text-base'>
                <SwitchHistory group={filter} />
              </TabsContent>
              <TabsContent value='strategies' keepMounted>
                <StrategyLibrary active={isLibrary} canEdit={canEdit} />
              </TabsContent>
              {tab === 'overview' && (
                <TabsContent value='overview' className='space-y-4 text-base'>
                  <div className='flex flex-wrap items-center gap-3'>
                    <Input
                      className='w-full sm:w-72'
                      aria-label={t('Search')}
                      placeholder={`${t('Search')} · ${t('Channel')} / ID / ${t('Group')}`}
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                    <Button
                      variant={warnings ? 'default' : 'outline'}
                      aria-pressed={warnings}
                      onClick={() => setWarnings(!warnings)}
                    >
                      <AlertTriangle />
                      {t('Warning')} ·{' '}
                      {
                        rows.filter(
                          (r) =>
                            (!filter || r.group === filter) &&
                            (r.health.bad || r.health.pending_models)
                        ).length
                      }
                    </Button>
                  </div>
                  {query.isError && (
                    <p className='text-destructive'>{t('Failed to load')}</p>
                  )}
                  {query.isPending && t('Loading')}
                  {query.isSuccess && !visible.size && t('No data')}
                  {[...visible]
                    .sort(([a], [b]) => compareGroups(a, b))
                    .map(([name, list]) => (
                      <section
                        key={name}
                        className='bg-card divide-y rounded-xl border'
                      >
                        <div className='bg-muted/40 flex flex-wrap items-center gap-3 rounded-t-xl px-5 py-3'>
                          <h3 className='font-semibold break-all'>{name}</h3>
                          {list[0].auto && (
                            <span className='text-primary text-xs font-medium'>
                              {list[0].active_preset &&
                                `${list[0].active_preset} · `}
                              {resolveRankOrder(list[0])
                                .map((key) => t(rankings[key]))
                                .join(' → ')}
                            </span>
                          )}
                          <span className='text-muted-foreground text-sm'>
                            {t('Group Ratio')} ×{list[0].group_ratio}
                            {list[0].window_end > 0 && (
                              <span className='ml-4 tabular-nums'>
                                {new Date(
                                  (list[0].window_end - list[0].window * 60) *
                                    1000
                                ).toLocaleTimeString()}{' '}
                                –{' '}
                                {new Date(
                                  list[0].window_end * 1000
                                ).toLocaleTimeString()}
                              </span>
                            )}
                          </span>
                          {canEdit && (
                            <Button
                              size='sm'
                              variant='outline'
                              className='ml-auto'
                              onClick={() =>
                                void navigate({ search: { group: name } })
                              }
                            >
                              <Settings2 />
                              {t('Settings')}
                            </Button>
                          )}
                        </div>
                        <div className='flex flex-wrap items-center gap-2 px-5 py-2 text-xs'>
                          <span className='inline-flex items-center gap-2 font-semibold'>
                            <Radio className='size-4 text-blue-500' />
                            {t('User traffic · last 60s')}
                          </span>
                          {traffic.get(name)?.map((r) => (
                            <span
                              key={r.id}
                              className='rounded-md bg-blue-500/10 px-2 py-1 font-semibold break-all text-blue-700 dark:text-blue-300'
                            >
                              #{r.id} {r.name}
                            </span>
                          )) ?? (
                            <span className='text-muted-foreground'>
                              {t('No user traffic')}
                            </span>
                          )}
                        </div>
                        {fallbacks.has(name) ? (
                          <div
                            role='alert'
                            className='flex items-start gap-2 bg-red-500/10 px-4 py-2 text-sm font-bold text-red-700 dark:text-red-400'
                          >
                            <AlertTriangle className='mt-0.5 size-4 shrink-0' />
                            <span className='break-all'>
                              {t(
                                'All channels failed the health checks. Using manual priorities and weights.'
                              )}{' '}
                              ·{' '}
                              {[...(fallbacks.get(name) ?? [])]
                                .sort()
                                .join(', ')}
                              {needsAlertEmail && (
                                <Link
                                  to='/profile'
                                  className='mt-1 block underline underline-offset-2'
                                >
                                  {t(
                                    'Bind an email address to your account to receive routing alerts.'
                                  )}
                                </Link>
                              )}
                            </span>
                          </div>
                        ) : (
                          blockedGroups.has(name) && (
                            <div
                              role='status'
                              className='flex items-center gap-2 bg-amber-500/10 px-4 py-2 text-sm text-amber-800 dark:text-amber-300'
                            >
                              <AlertTriangle className='size-4 shrink-0' />
                              {t(
                                'No eligible channel. Using configured priorities.'
                              )}
                            </div>
                          )
                        )}
                        {list
                          .sort(
                            (a, b) =>
                              Number(hasResult(b)) - Number(hasResult(a)) ||
                              Number(b.health.bad) - Number(a.health.bad) ||
                              b.priority - a.priority ||
                              a.id - b.id
                          )
                          .map((r) => (
                            <ChannelLine
                              key={r.id}
                              row={r}
                              edit={() => setEditing(r)}
                            />
                          ))}
                      </section>
                    ))}
                </TabsContent>
              )}
            </Tabs>
          )}
        </SectionPageLayout.Content>
      </SectionPageLayout>
      {editing && (
        <ChannelEditor
          channel={editing}
          close={(saved) => {
            setEditing(undefined)
            if (saved) {
              void client.invalidateQueries({ queryKey: ['route-overview'] })
            }
          }}
        />
      )}
    </RouteUsageProvider>
  )
}

function ChannelLine({ row: r, edit }: { row: Row; edit: () => void }) {
  const { t } = useTranslation()
  const h = r.health
  const canEdit = useAuthStore((s) =>
    hasPermission(s.auth.user, 'routing', 'write')
  )
  const amount = (v: number | null | undefined) =>
    v == null
      ? '—'
      : `${formatQuotaWithCurrency(Math.abs(v), { digitsLarge: 2, digitsSmall: 4, abbreviate: false })}${getCurrencyLabel() === 'Tokens' ? ' Tokens' : ''}`
  const profit = r.today_profit
  const negative = profit != null && profit < 0
  const balanceBg = r.balance_source
    ? 'bg-sky-500/10 text-sky-800 dark:text-sky-300'
    : 'bg-muted/50 text-muted-foreground'
  let statusBg = 'bg-muted'
  let status = r.managed ? t('Enabled') : t('Passive only')
  let color = 'text-muted-foreground'
  if (!r.enabled) {
    status = t('Disabled')
  } else if (h.recovery_pending) {
    statusBg = 'bg-amber-500/10'
    status =
      t('Awaiting recovery') +
      ' ' +
      h.recovery_count +
      '/' +
      h.recovery_required
    color = 'text-amber-800 dark:text-amber-300'
  } else if (h.bad) {
    statusBg = 'bg-rose-500/10'
    status = t('Warning')
    color = 'text-destructive'
  } else if (h.ready) {
    statusBg = 'bg-emerald-500/10'
    status = t('Healthy')
    color = 'text-emerald-600 dark:text-emerald-400'
  }
  return (
    <article className='hover:bg-muted/10 grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] items-center gap-3 p-3 tabular-nums sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] sm:gap-4 sm:p-4 xl:grid-cols-[minmax(9rem,1fr)_minmax(20rem,2fr)_minmax(7rem,.7fr)_minmax(15rem,1.5fr)]'>
      <div className='min-w-0 space-y-2'>
        <div className='flex flex-wrap items-center gap-2'>
          <strong className='break-all'>{r.name}</strong>
          <span className='text-muted-foreground text-xs'>#{r.id}</span>
          {canEdit && (
            <button
              type='button'
              onClick={edit}
              aria-label={`${r.id} ${t('Edit channel routing')}`}
              className='text-primary inline-flex cursor-pointer items-center gap-1 text-xs hover:underline'
            >
              <Settings2 className='size-3.5' />
              {t('Edit')}
            </button>
          )}
        </div>
        <div className='flex flex-wrap items-center gap-1.5'>
          {r.traffic_at && (
            <span className='inline-flex items-center gap-1.5 rounded-full bg-blue-600 px-2 py-1 text-xs font-semibold text-white'>
              <Radio className='size-3.5' />
              {t('User traffic')}{' '}
              {new Date(r.traffic_at * 1000).toLocaleTimeString()}
            </span>
          )}
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs font-bold ${color} ${statusBg}`}
          >
            <i className='size-1.5 rounded-full bg-current' />
            {status}
          </span>
        </div>
        {h.pending_models && (
          <details className='text-xs text-amber-800 dark:text-amber-300'>
            <summary className='cursor-pointer font-medium'>
              {t('Awaiting recovery')} · {t('Models')}{' '}
              {Object.keys(h.pending_models).length}
            </summary>
            <div className='mt-1 flex flex-wrap gap-1'>
              {Object.entries(h.pending_models).map(([name, n]) => (
                <span
                  key={name}
                  className='rounded bg-amber-500/10 px-1.5 py-1 break-all'
                >
                  {name} · {n}/{h.recovery_required}
                </span>
              ))}
            </div>
          </details>
        )}
        {r.preferred_models?.length ? (
          <details className='text-xs'>
            <summary className='text-primary cursor-pointer font-medium'>
              {t('First choice for models')} · {r.preferred_models.length}
            </summary>
            <div className='mt-1 flex flex-wrap gap-1'>
              {r.preferred_models.map((model) => (
                <span
                  key={model}
                  className='bg-muted rounded px-1 py-0.5 break-all'
                >
                  {model}
                </span>
              ))}
            </div>
          </details>
        ) : null}
        <div className='text-muted-foreground flex flex-wrap gap-x-3 text-xs'>
          <span>
            {t('Priority')} {r.priority}
          </span>
          <span>
            {t('Weight')} {r.weight}
          </span>
        </div>
      </div>
      <div className='col-span-2 min-w-0 sm:col-span-1 sm:row-start-2 xl:row-auto'>
        <ProbeHistory
          target={{ group: r.group, id: r.id }}
          health={h}
          windowMinutes={r.window}
        />
        {r.managed &&
          h.enough === false &&
          !!r.minimum &&
          !!r.probe_minimum && (
            <div className='mt-1 text-xs text-amber-700 dark:text-amber-400'>
              {t('Insufficient samples')} · {t('Total')} {samples(r)}/
              {r.minimum} {t('or')} {t('Probes')} {h.probes}/{r.probe_minimum}
            </div>
          )}
        {!samples(r) && !h.iq_window && !h.history?.length && (
          <span className='text-muted-foreground text-sm'>{t('No data')}</span>
        )}
      </div>
      <div className='text-muted-foreground col-span-2 flex flex-wrap gap-x-4 gap-y-2 text-xs sm:col-span-1 sm:col-start-2 sm:row-start-2 sm:place-self-center xl:col-auto xl:row-auto xl:flex-col xl:place-self-auto xl:border-l xl:pl-4'>
        <div>
          <div className='flex items-center gap-1'>
            <Timer className='size-3.5' />
            {h.total_ms != null
              ? t('Median image time')
              : h.ttft_samples
                ? `TTFT P50 · ${t('Requests')} ${h.ttft_samples}`
                : h.ttft == null
                  ? 'TTFT'
                  : t('Bucketed TTFT median')}
          </div>
          <strong
            className={`block text-lg ${h.latency_bad ? alarm : 'text-foreground'}`}
          >
            {(h.total_ms ?? h.ttft) != null
              ? `${h.total_ms ?? h.ttft} ms`
              : '—'}
          </strong>
          {h.latency_bad && (
            <span className={alarm}>&gt; {h.latency_limit} ms</span>
          )}
        </div>
        <div>
          <CacheRate health={h} minutes={r.window} />
        </div>
        <div>
          {t('Cost multiplier')}
          <strong className='text-foreground block text-lg'>
            {r.cost != null ? `×${r.cost}` : '—'}
          </strong>
        </div>
      </div>
      <div className='col-start-2 row-start-1 grid min-w-0 gap-1.5 xl:col-auto xl:row-auto xl:grid-cols-2'>
        <div
          className={`min-w-0 space-y-1.5 rounded-xl p-2.5 break-words ${h.balance_low ? 'text-destructive bg-rose-500/10' : balanceBg}`}
        >
          <div className='flex items-center gap-2 text-xs font-medium'>
            <Wallet className='size-4' />
            {t('Balance')}
          </div>
          <div className='text-lg font-bold tracking-tight sm:text-xl [&_small]:text-xs [&_small]:font-normal [&_small]:tracking-normal [&>span]:font-bold'>
            {r.balance_source ? <BalanceReading health={h} /> : '—'}
          </div>
          {h.balance_low && (
            <strong className='text-xs font-bold'>
              {r.balance_floor > 0 ? ' < ' : ' ≤ '}
              {r.balance_floor} USD
            </strong>
          )}
        </div>
        <div
          className={`min-w-0 space-y-1.5 rounded-xl p-2.5 break-words ${negative ? 'bg-red-500/10 text-red-700 dark:text-red-400' : 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'}`}
        >
          <div className='flex items-center gap-1 text-xs font-medium'>
            <TrendingUp className='size-4 shrink-0' />
            {t('Estimated gross profit')}
          </div>
          <div className='text-lg font-bold tracking-tight sm:text-xl'>
            {profit == null
              ? '—'
              : `${negative ? '−' : ''}${formatQuotaWithCurrency(Math.abs(profit), { digitsLarge: 2, digitsSmall: 4, abbreviate: false })}${getCurrencyLabel() === 'Tokens' ? ' Tokens' : ''}`}
          </div>
          <div className='text-xs'>
            {t('Today')} · {r.group}
            <div className='text-foreground/80 mt-1'>
              {t('Estimated cost')} {amount(r.today_cost)}
            </div>
            <div className='text-foreground/80'>
              {t('Billed usage')} {amount(r.today_billed)}
            </div>
          </div>
        </div>
        <div className='xl:col-span-2'>
          <RouteUsageButton channel={r} />
        </div>
      </div>
    </article>
  )
}
