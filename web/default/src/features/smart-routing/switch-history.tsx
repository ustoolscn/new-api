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

import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { api } from '@/lib/api'

type Change = {
  id: number
  group: string
  stamp: number
  models: string
  previous: string
  selected: string
  reason: string
  detail: string
}
export function SwitchHistory({ group }: { group: string }) {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: ['switch-history', group],
    refetchInterval: 15000,
    queryFn: async () => {
      const { data } = await api.get<{
        success: boolean
        message: string
        data: Change[]
      }>('/api/channel/group-routing', { params: { group, history: true } })
      if (!data.success) throw new Error(data.message)
      return data.data
    },
  })
  const reasons: Record<string, string> = {
    prefer_success: t('Success rate'),
    prefer_cache: t('Cache hit rate'),
    prefer_priority: t('Priority'),
    cache_low: t('Cache hit rate below threshold'),
    manual_fallback: t('Manual priority and weight fallback'),
    prefer_latency: t('Latency'),
    cost: t('Cost multiplier'),
    slow: t('Slow first tokens'),
    iq_latest: t('Latest IQ check failed'),
    iq: t('Minimum IQ pass rate (%)'),
    balance: t('Low balance'),
    reenabled: t('Re-enabled site-wide after successful probe'),
    rate: t('Success rate'),
    duration: t('Median image time'),
    latency: t('Median first-token response'),
    ranking: t('Cost and health ranking'),
    restore: t('Configured priority restored'),
    samples: t('Insufficient recent samples'),
  }
  if (query.isError) return <p>{t('Failed to load')}</p>
  if (!query.data) return <p>{t('Loading')}</p>
  return (
    <section className='space-y-4'>
      <h3 className='font-semibold'>{t('Switch history')}</h3>
      {!query.data.length && t('No data')}
      {query.data.map((e) => (
        <article
          key={e.id}
          className='space-y-3 rounded-xl border p-5 text-sm break-words'
        >
          <header className='flex flex-wrap items-center gap-3'>
            <strong>{e.group}</strong>
            <span className='text-muted-foreground'>
              {new Date(e.stamp * 1000).toLocaleString()}
            </span>
            <span className='bg-muted ml-auto rounded-lg px-3 py-1'>
              {reasons[e.reason]}
            </span>
          </header>
          <div className='flex flex-wrap gap-3 text-base'>
            <span>{e.previous}</span>→
            <strong className='text-primary'>{e.selected}</strong>
          </div>
          <p>{e.detail}</p>
          <p className='text-muted-foreground'>
            {t('Models')} · {e.models}
          </p>
        </article>
      ))}
    </section>
  )
}
