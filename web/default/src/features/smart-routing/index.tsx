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
import { getRouteApi } from '@tanstack/react-router'
import { ArrowLeft, RefreshCw, Settings2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'

import { ProbeHistory } from './probe-history'
import { SwitchHistory } from './switch-history'
import { BalanceReading, GroupSettings, type Health } from './group-settings'

type Row = {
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
const samples = (row: Row) => row.health.users + row.health.probes
const hasResult = (row: Row) =>
  samples(row) > 0 || !!row.health.iq_at || row.health.balance != null

export function SmartRouting() {
  const { t } = useTranslation()
  const { group } = route.useSearch()
  const navigate = route.useNavigate()
  const client = useQueryClient()
  const [filter, setFilter] = useState('')
  const [search, setSearch] = useState('')
  const [history, setHistory] = useState(false)
  const [warnings, setWarnings] = useState(false)
  const query = useQuery({
    queryKey: ['route-overview'],
    enabled: !group,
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
  const rows = query.data ?? []
  const activeGroups = new Set(rows.filter(hasResult).map((r) => r.group))
  const groups = [...new Set(rows.map((r) => r.group))].sort(
    (a, b) => Number(activeGroups.has(b)) - Number(activeGroups.has(a))
  )
  const visible = new Map<string, Row[]>()
  const term = search.trim().toLowerCase()
  for (const r of rows) {
    if (
      (filter && filter !== r.group) ||
      (warnings && !r.health.bad) ||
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
  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        {t('Smart routing')}
        {group ? ` / ${group}` : ''}
      </SectionPageLayout.Title>
      <SectionPageLayout.Description>
        {group
          ? t('Settings')
          : t(
              'Availability combines user traffic and probes by time. IQ shows individual checks. Newest on the right.'
            )}
      </SectionPageLayout.Description>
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
              history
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
      <SectionPageLayout.Content>
        {group ? (
          <GroupSettings key={group} group={group} close={close} />
        ) : (
          <div className='space-y-4'>
            <div className='flex items-center gap-5 border-b'>
              {[false, true].map((tab) => (
                <button
                  key={String(tab)}
                  type='button'
                  aria-pressed={history === tab}
                  onClick={() => setHistory(tab)}
                  className={`pb-3 text-sm font-medium border-b-2 cursor-pointer ${tab === history ? 'border-foreground' : 'border-transparent text-muted-foreground'}`}
                >
                  {tab ? t('Switch history') : t('Overview')}
                </button>
              ))}
              {!history && (
                <div className='ml-auto hidden sm:flex gap-4 pb-3 text-xs text-muted-foreground'>
                  <span>
                    <i className='inline-block rounded-full size-2 bg-emerald-500 mr-1' />
                    {t('Passed')}
                  </span>
                  <span>
                    <i className='inline-block rounded-full size-2 bg-rose-500 mr-1' />
                    {t('Failed')}
                  </span>
                </div>
              )}
            </div>
            <div className='flex flex-wrap gap-3 items-center'>
              {!history && (
                <Input
                  className='w-full sm:w-72'
                  aria-label={t('Search')}
                  placeholder={`${t('Search')} · ${t('Channel')} / ID / ${t('Group')}`}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              )}
              <select
                className='h-9 rounded-md border px-3 text-sm bg-background max-w-full'
                aria-label={t('Filter by group')}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              >
                <option value=''>
                  {t('All Groups')} ({groups.length})
                </option>
                {groups.map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </select>
              {!history && (
                <Button
                  variant={warnings ? 'default' : 'outline'}
                  aria-pressed={warnings}
                  onClick={() => setWarnings(!warnings)}
                >
                  {t('Warning')} · {rows.filter((r) => r.health.bad).length}
                </Button>
              )}
            </div>
            {history && <SwitchHistory group={filter} />}
            {!history && (
              <>
                {query.isError && (
                  <p className='text-destructive'>{t('Failed to load')}</p>
                )}
                {query.isPending && t('Loading')}
                {query.isSuccess && !visible.size && t('No data')}
                {[...visible]
                  .sort(
                    ([, a], [, b]) =>
                      Number(b.some(hasResult)) - Number(a.some(hasResult))
                  )
                  .map(([name, list]) => (
                    <section
                      key={name}
                      className='rounded-xl border bg-card divide-y'
                    >
                      <div className='flex flex-wrap gap-3 items-center px-5 py-3 bg-muted/40 rounded-t-xl'>
                        <h3 className='font-semibold break-all'>{name}</h3>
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
                      </div>
                      {list
                        .sort(
                          (a, b) =>
                            Number(hasResult(b)) - Number(hasResult(a)) ||
                            Number(b.health.bad) - Number(a.health.bad) ||
                            b.priority - a.priority ||
                            a.id - b.id
                        )
                        .map((r) => (
                          <ChannelLine key={r.id} row={r} />
                        ))}
                    </section>
                  ))}
              </>
            )}
          </div>
        )}
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}

function ChannelLine({ row: r }: { row: Row }) {
  const { t } = useTranslation()
  const h = r.health
  let status = r.managed ? t('Enabled') : t('Passive only')
  let color = 'text-muted-foreground'
  if (!r.enabled) {
    status = t('Disabled')
  } else if (h.bad) {
    status = t('Warning')
    color = 'text-destructive'
  } else if (h.ready) {
    status = t('Healthy')
    color = 'text-emerald-600 dark:text-emerald-400'
  }
  return (
    <article className='grid grid-cols-1 gap-4 px-4 py-5 sm:px-5 xl:grid-cols-[minmax(12rem,1fr)_minmax(26rem,2.6fr)_minmax(9rem,0.85fr)] items-center tabular-nums hover:bg-muted/20'>
      <div className='min-w-0 space-y-2'>
        <div className='flex flex-wrap items-center gap-2'>
          <strong className='break-all text-sm'>{r.name}</strong>
          <span className='text-xs text-muted-foreground'>#{r.id}</span>
          <span className={`text-xs font-medium ${color}`}>{status}</span>
        </div>
        <div className='flex flex-wrap gap-x-3 text-xs text-muted-foreground'>
          <span>
            {t('Priority')} {r.priority}
          </span>
          <span>
            {t('Weight')} {r.weight}
          </span>
          {r.cost != null && (
            <span>
              {t('Cost multiplier')} ×{r.cost}
            </span>
          )}
        </div>
      </div>
      <div className='min-w-0 space-y-3'>
        <div className='flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-muted-foreground'>
          <span>{t('Success rate')}</span>
          <strong
            className={`text-xl tracking-tight ${h.rate_bad ? 'text-destructive' : 'text-foreground'}`}
          >
            {samples(r) ? `${h.rate.toFixed(2)}%` : '—'}
          </strong>
          <span>
            {t('Requests')} {h.users} · {t('Probes')} {h.probes}
          </span>
          {h.ttft != null && (
            <span>
              TTFT <b className='font-medium text-foreground'>{h.ttft} ms</b>
            </span>
          )}
          {h.total_ms != null && (
            <span>
              {t('Median image time')}{' '}
              <b className='font-medium text-foreground'>{h.total_ms} ms</b>
            </span>
          )}
        </div>
        <ProbeHistory health={h} windowMinutes={r.window} />
      </div>
      <div className='text-xs flex xl:flex-col gap-2 xl:border-l xl:pl-5 min-w-0 break-words'>
        <span className='text-muted-foreground'>{t('Balance')}</span>
        <div className='text-sm'>
          {r.balance_source ? <BalanceReading health={h} /> : '—'}
        </div>
      </div>
    </article>
  )
}
