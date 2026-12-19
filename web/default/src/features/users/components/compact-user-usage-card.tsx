/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import { useQuery } from '@tanstack/react-query'
import { RefreshCw, Trophy } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { getUserQuotaDataByUsers } from '@/features/dashboard/api'
import { formatCompactNumber, formatQuota } from '@/lib/format'
import { getRollingDateRange } from '@/lib/time'
import { cn } from '@/lib/utils'

const USAGE_RANGE_PRESETS = [7, 30] as const
const MAX_ITEMS = 4

export function CompactUserUsageCard() {
  const { t } = useTranslation()
  const [days, setDays] = useState<(typeof USAGE_RANGE_PRESETS)[number]>(30)
  const [metric, setMetric] = useState<'quota' | 'tokens'>('quota')

  const timeRange = useMemo(() => {
    const { start, end } = getRollingDateRange(days)
    return {
      start_timestamp: Math.floor(start.getTime() / 1000),
      end_timestamp: Math.floor(end.getTime() / 1000),
    }
  }, [days])

  const query = useQuery({
    queryKey: ['users-compact-usage-rank', timeRange],
    queryFn: () => getUserQuotaDataByUsers(timeRange),
    select: (res) => (res.success ? (res.data ?? []) : []),
    staleTime: 60_000,
  })

  const rankedUsers = useMemo(() => {
    const rows = query.data ?? []
    const totals = new Map<
      string,
      { username: string; quota: number; tokens: number }
    >()
    for (const row of rows) {
      const name =
        row.username?.trim() || (row.user_id ? `#${row.user_id}` : '—')
      const entry = totals.get(name) ?? { username: name, quota: 0, tokens: 0 }
      entry.quota += Number(row.quota) || 0
      entry.tokens += Number(row.token_used) || 0
      totals.set(name, entry)
    }
    return Array.from(totals.values())
      .sort((a, b) =>
        metric === 'quota' ? b.quota - a.quota : b.tokens - a.tokens
      )
      .slice(0, MAX_ITEMS)
  }, [query.data, metric])

  const maxValue = useMemo(() => {
    const top = rankedUsers[0]
    if (!top) return 0
    return metric === 'quota' ? top.quota : top.tokens
  }, [rankedUsers, metric])

  return (
    <section
      data-hairline-surface=''
      className='border-border/70 bg-card/70 flex flex-col overflow-hidden rounded-xl border'
    >
      <div className='border-border/60 flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2'>
        <div className='flex items-center gap-1.5'>
          <Trophy className='text-primary size-3.5 shrink-0' />
          <span className='text-xs font-semibold'>{t('Usage Ranking')}</span>
          <span className='text-muted-foreground font-mono text-[11px]'>
            Top {MAX_ITEMS}
          </span>
        </div>

        <div className='flex items-center gap-1.5'>
          <div className='bg-muted/60 inline-flex items-center rounded-md border p-0.5'>
            {USAGE_RANGE_PRESETS.map((preset) => (
              <button
                key={preset}
                type='button'
                onClick={() => setDays(preset)}
                className={cn(
                  'rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors',
                  days === preset
                    ? 'bg-background text-foreground shadow-2xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {t(`Last ${preset} Days`)}
              </button>
            ))}
          </div>

          <div className='bg-muted/60 inline-flex items-center rounded-md border p-0.5'>
            <button
              type='button'
              onClick={() => setMetric('quota')}
              className={cn(
                'rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors',
                metric === 'quota'
                  ? 'bg-background text-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {t('Amount')}
            </button>
            <button
              type='button'
              onClick={() => setMetric('tokens')}
              className={cn(
                'rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors',
                metric === 'tokens'
                  ? 'bg-background text-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {t('Tokens')}
            </button>
          </div>

          <Button
            type='button'
            size='icon-sm'
            variant='ghost'
            className='text-muted-foreground hover:text-foreground size-6'
            aria-label={t('Refresh')}
            disabled={query.isFetching}
            onClick={() => query.refetch()}
          >
            <RefreshCw
              className={cn('size-3', query.isFetching && 'animate-spin')}
            />
          </Button>
        </div>
      </div>

      <div className='flex h-[108px] flex-col justify-center px-3.5 py-2'>
        {query.isLoading ? (
          <div className='space-y-2'>
            <Skeleton className='h-4 w-full' />
            <Skeleton className='h-4 w-5/6' />
            <Skeleton className='h-4 w-3/4' />
          </div>
        ) : rankedUsers.length === 0 ? (
          <div className='text-muted-foreground flex h-full items-center justify-center rounded-lg border border-dashed text-xs'>
            {t('No usage data')}
          </div>
        ) : (
          <div className='space-y-1.5'>
            {rankedUsers.map((item, idx) => {
              const value = metric === 'quota' ? item.quota : item.tokens
              const pct =
                maxValue > 0 ? Math.max(6, Math.round((value / maxValue) * 100)) : 0
              return (
                <div
                  key={item.username}
                  className='grid grid-cols-[18px_minmax(72px,110px)_1fr_auto] items-center gap-2 text-xs'
                >
                  <span
                    className={cn(
                      'font-mono text-[11px] font-semibold tabular-nums',
                      idx === 0
                        ? 'text-primary'
                        : 'text-muted-foreground'
                    )}
                  >
                    {idx + 1}
                  </span>
                  <span className='truncate font-medium' title={item.username}>
                    {item.username}
                  </span>
                  <div className='bg-muted/70 h-1.5 overflow-hidden rounded-full'>
                    <div
                      className='bg-primary/80 h-full rounded-full transition-all duration-300'
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className='text-foreground min-w-[54px] text-right font-mono text-[11px] font-medium tabular-nums'>
                    {metric === 'quota'
                      ? formatQuota(value)
                      : formatCompactNumber(value)}
                  </span>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </section>
  )
}
