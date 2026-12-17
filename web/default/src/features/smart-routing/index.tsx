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
const grid =
  'grid grid-cols-2 gap-4 px-5 py-4 sm:grid-cols-3 xl:grid-cols-[1.6fr_1.2fr_1fr_1fr_1fr_0.8fr_1.15fr_1fr_1.1fr] items-center'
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
  const labels = [
    t('Channel'),
    t('Success rate'),
    t('Median response time'),
    `${t('Requests')} / ${t('Probes')}`,
    `${t('Priority')} / ${t('Weight')}`,
    t('Cost multiplier'),
    t('Balance'),
    t('IQ checks'),
    t('Last probe'),
  ]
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
              'User requests and streaming probes by group. Refreshes every 15 seconds.'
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
          <div className='space-y-5'>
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
              <Button
                variant={history ? 'default' : 'outline'}
                aria-pressed={history}
                onClick={() => setHistory(!history)}
              >
                {history ? t('Overview') : t('Switch history')}
              </Button>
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
                      className='rounded-xl border bg-card overflow-hidden'
                    >
                      <div className='flex flex-wrap gap-3 items-center px-5 py-4 border-b'>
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
                      <div
                        className={`${
                          grid
                        } hidden xl:grid bg-muted/50 text-muted-foreground text-xs`}
                      >
                        {labels.map((l) => (
                          <span key={l}>{l}</span>
                        ))}
                      </div>
                      {list
                        .sort(
                          (a, b) =>
                            Number(hasResult(b)) - Number(hasResult(a)) ||
                            Number(b.health.bad) - Number(a.health.bad) ||
                            b.priority - a.priority ||
                            a.id - b.id
                        )
                        .map((r) => {
                          const h = r.health
                          let status: React.ReactNode = r.managed
                            ? t('Enabled')
                            : t('Passive only')
                          if (!r.enabled) {
                            status = t('Disabled')
                          } else if (h.bad) {
                            status = (
                              <strong className='text-destructive'>
                                {t('Warning')}
                              </strong>
                            )
                          } else if (h.ready) {
                            status = (
                              <span className='text-emerald-600'>
                                {t('Healthy')}
                              </span>
                            )
                          }
                          const values = [
                            <div key='channel' className='break-words'>
                              <strong>{r.name}</strong>
                              <div className='text-xs mt-1 text-muted-foreground'>
                                #{r.id} · {r.window} {t('Minutes')} · {status}
                              </div>
                            </div>,
                            samples(r) ? (
                              <div key='rate'>
                                <strong className='text-lg'>
                                  {h.rate.toFixed(2)}%
                                </strong>
                                <div className='h-1.5 mt-1 max-w-28 rounded-full overflow-hidden bg-muted'>
                                  <div
                                    className={
                                      h.rate_bad || !h.rate
                                        ? 'bg-destructive h-full'
                                        : 'bg-emerald-500 h-full'
                                    }
                                    style={{ width: `${h.rate}%` }}
                                  />
                                </div>
                              </div>
                            ) : (
                              <span
                                key='empty'
                                className='text-muted-foreground'
                              >
                                {t('No data')}
                              </span>
                            ),
                            <div key='timing'>
                              {h.ttft != null && <div>TTFT · {h.ttft} ms</div>}
                              {h.total_ms != null && (
                                <div>
                                  {t('Image generation')} · {h.total_ms} ms
                                </div>
                              )}
                              {h.ttft == null && h.total_ms == null && '—'}
                            </div>,
                            `${h.users} / ${h.probes}`,
                            `${r.priority} / ${r.weight}`,
                            r.cost == null ? '—' : `×${r.cost}`,
                            r.balance_source ? (
                              <BalanceReading key='balance' health={h} />
                            ) : (
                              '—'
                            ),
                            h.iq_at ? (
                              <div
                                key='iq'
                                className={
                                  h.iq_verdict === 'pass'
                                    ? 'text-emerald-600'
                                    : 'text-destructive'
                                }
                              >
                                {h.iq_verdict === 'pass'
                                  ? t('Passed')
                                  : t('Degraded')}
                                <small className='block text-muted-foreground'>
                                  {new Date(
                                    h.iq_at * 1000
                                  ).toLocaleTimeString()}
                                </small>
                              </div>
                            ) : (
                              '—'
                            ),
                            h.last_probe ? (
                              <span key='last'>
                                {new Date(
                                  h.last_probe * 1000
                                ).toLocaleTimeString()}
                                <small className='block text-muted-foreground'>
                                  {h.probe_ok ? t('Success') : t('Failed')}
                                </small>
                              </span>
                            ) : (
                              '—'
                            ),
                          ]
                          return (
                            <div
                              key={r.id}
                              className={`${
                                grid
                              } border-t text-sm tabular-nums hover:bg-muted/30`}
                            >
                              {values.map((value, i) => (
                                <div
                                  key={labels[i]}
                                  className='min-w-0 break-words'
                                >
                                  <div className='text-xs text-muted-foreground mb-1 xl:hidden'>
                                    {labels[i]}
                                  </div>
                                  {value}
                                </div>
                              ))}
                            </div>
                          )
                        })}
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
