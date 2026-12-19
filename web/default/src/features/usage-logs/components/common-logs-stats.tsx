/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import { useQuery } from '@tanstack/react-query'
import { getRouteApi, useNavigate } from '@tanstack/react-router'
import { ChevronDown, Layers } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { formatCompactNumber, formatLogQuota } from '@/lib/format'
import { cn } from '@/lib/utils'

import { getLogStats, getUserLogStats } from '../api'
import { DEFAULT_LOG_STATS } from '../constants'
import { buildApiParams } from '../lib/utils'
import { useLogsViewScope, useUsageLogsContext } from './usage-logs-provider'

const route = getRouteApi('/_authenticated/usage-logs/$section')
const INLINE_MODEL_LIMIT = 4

function StatBadge(props: {
  label: string
  value: string | number
  accent: string
}) {
  return (
    <span className='border-border/60 bg-muted/25 inline-flex h-7 items-center gap-2 rounded-md border px-2.5 text-xs shadow-xs'>
      <span className={cn('h-3.5 w-0.5 rounded-full', props.accent)} />
      <span className='text-muted-foreground'>{props.label}</span>
      <span className='text-foreground/85 font-mono font-semibold tabular-nums'>
        {props.value}
      </span>
    </span>
  )
}

function formatTokenStat(value: number | undefined) {
  return (value ?? 0).toLocaleString()
}

export function CommonLogsStats() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { isAdminView: isAdmin } = useLogsViewScope()
  const searchParams = route.useSearch()
  const { sensitiveVisible } = useUsageLogsContext()
  const [breakdownOpen, setBreakdownOpen] = useState(false)

  const { data: stats, isLoading } = useQuery({
    queryKey: ['usage-logs-stats', isAdmin, searchParams],
    queryFn: async () => {
      const params = buildApiParams({
        page: 1,
        pageSize: 1,
        searchParams,
        columnFilters: [],
        isAdmin,
      })

      const result = isAdmin
        ? await getLogStats(params)
        : await getUserLogStats(params)

      return result.success
        ? result.data || DEFAULT_LOG_STATS
        : DEFAULT_LOG_STATS
    },
    placeholderData: (previousData) => previousData,
  })

  const handleFilterByModel = (modelName: string) => {
    const clean = modelName.trim()
    if (!clean) return
    const nextModel =
      String(searchParams.model || '').trim() === clean ? undefined : clean
    setBreakdownOpen(false)
    void navigate({
      to: '/usage-logs/$section',
      params: { section: 'common' },
      search: (prev) => ({
        ...prev,
        page: 1,
        model: nextModel,
      }),
    })
  }

  if (isLoading) {
    return (
      <div className='flex flex-wrap items-center gap-2'>
        <Skeleton className='h-7 w-[140px] rounded-md' />
        <Skeleton className='h-7 w-[90px] rounded-md' />
        <Skeleton className='h-7 w-[110px] rounded-md' />
        <Skeleton className='h-7 w-[120px] rounded-md' />
        <Skeleton className='h-7 w-[110px] rounded-md' />
      </div>
    )
  }

  const modelStats = stats?.model_stats || []
  const inlineModels = modelStats.slice(0, INLINE_MODEL_LIMIT)
  const activeModel = String(searchParams.model || '').trim()
  const inputLabel = t('Input Tokens')
  const cacheReadLabel = t('Cache Read')
  const cacheWriteLabel = t('Cache Write')
  const outputLabel = t('Output Tokens')

  return (
    <div className='flex min-w-0 flex-col gap-1.5'>
      {/* Row 1: Global summary strip */}
      <div className='flex flex-wrap items-center gap-1.5'>
        <StatBadge
          label={t('Usage')}
          value={sensitiveVisible ? formatLogQuota(stats?.quota || 0) : '••••'}
          accent='bg-sky-500/70'
        />
        <StatBadge
          label={t('RPM')}
          value={stats?.rpm || 0}
          accent='bg-rose-500/65'
        />
        <StatBadge
          label={t('TPM')}
          value={formatCompactNumber(stats?.tpm || 0)}
          accent='bg-slate-400/70'
        />
        <StatBadge
          label={inputLabel}
          value={formatTokenStat(stats?.input_tokens)}
          accent='bg-emerald-500/70'
        />
        <StatBadge
          label={cacheReadLabel}
          value={formatTokenStat(stats?.cache_read_tokens)}
          accent='bg-amber-500/70'
        />
        <StatBadge
          label={cacheWriteLabel}
          value={formatTokenStat(stats?.cache_write_tokens)}
          accent='bg-orange-500/70'
        />
        <StatBadge
          label={outputLabel}
          value={formatTokenStat(stats?.completion_tokens)}
          accent='bg-violet-500/70'
        />
      </div>

      {/* Row 2: Single-line compact model pills (Top 4) + full breakdown popover */}
      {modelStats.length > 0 ? (
        <TooltipProvider delay={150}>
          <div className='flex min-w-0 items-center gap-1.5 overflow-hidden'>
            <span className='text-muted-foreground inline-flex shrink-0 items-center gap-1 text-[11px] font-medium'>
              <Layers className='size-3' />
              {t('By Model')}:
            </span>

            <div className='flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden'>
              {inlineModels.map((item) => {
                const name = item.model_name || '-'
                const isSelected = activeModel === name
                return (
                  <Tooltip key={name}>
                    <TooltipTrigger
                      render={
                        <button
                          type='button'
                          onClick={() => handleFilterByModel(name)}
                          className={cn(
                            'inline-flex h-6 max-w-[210px] shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2 text-[11px] transition-colors',
                            isSelected
                              ? 'border-primary/50 bg-primary/12 text-primary'
                              : 'border-border/60 bg-muted/20 text-foreground/85 hover:border-primary/35 hover:bg-muted/45'
                          )}
                        />
                      }
                    >
                      <span className='truncate font-medium'>{name}</span>
                      <span className='text-primary shrink-0 font-mono font-semibold tabular-nums'>
                        {sensitiveVisible
                          ? formatLogQuota(item.quota || 0)
                          : '••••'}
                      </span>
                    </TooltipTrigger>
                    <TooltipContent side='bottom' className='space-y-1 text-xs'>
                      <div className='font-mono font-semibold'>{name}</div>
                      <div className='grid grid-cols-2 gap-x-4 gap-y-0.5 tabular-nums'>
                        <span className='text-muted-foreground'>{inputLabel}:</span>
                        <span className='text-right font-mono'>
                          {formatTokenStat(item.input_tokens)}
                        </span>
                        <span className='text-muted-foreground'>{cacheReadLabel}:</span>
                        <span className='text-right font-mono'>
                          {formatTokenStat(item.cache_read_tokens)}
                        </span>
                        <span className='text-muted-foreground'>{cacheWriteLabel}:</span>
                        <span className='text-right font-mono'>
                          {formatTokenStat(item.cache_write_tokens)}
                        </span>
                        <span className='text-muted-foreground'>{outputLabel}:</span>
                        <span className='text-right font-mono'>
                          {formatTokenStat(item.completion_tokens)}
                        </span>
                      </div>
                      <div className='text-muted-foreground border-border/50 border-t pt-1 text-[10px]'>
                        {t('Click to filter logs by this model')}
                      </div>
                    </TooltipContent>
                  </Tooltip>
                )
              })}
            </div>

            <Popover open={breakdownOpen} onOpenChange={setBreakdownOpen}>
              <PopoverTrigger
                render={
                  <button
                    type='button'
                    className='border-border/70 bg-background/70 hover:border-primary/40 hover:text-primary inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors'
                  />
                }
              >
                <span>
                  {t('All {{count}} models', { count: modelStats.length })}
                </span>
                <ChevronDown className='size-3 opacity-75' />
              </PopoverTrigger>
              <PopoverContent
                align='end'
                className='w-[min(92vw,720px)] p-0 overflow-hidden'
              >
                <div className='border-border/60 flex items-center justify-between border-b px-3.5 py-2'>
                  <span className='text-xs font-semibold'>
                    {t('Model Usage Breakdown')} ({modelStats.length})
                  </span>
                  <span className='text-muted-foreground text-[11px]'>
                    {t('Click a model row to filter logs')}
                  </span>
                </div>
                <div className='max-h-[340px] overflow-y-auto'>
                  <table className='w-full text-xs'>
                    <thead className='bg-muted/40 text-muted-foreground sticky top-0 border-b text-[11px]'>
                      <tr>
                        <th className='px-3 py-1.5 text-left font-medium'>
                          {t('Model')}
                        </th>
                        <th className='px-2.5 py-1.5 text-right font-medium'>
                          {t('Usage')}
                        </th>
                        <th className='px-2.5 py-1.5 text-right font-medium'>
                          {inputLabel}
                        </th>
                        <th className='px-2.5 py-1.5 text-right font-medium'>
                          {cacheReadLabel}
                        </th>
                        <th className='px-2.5 py-1.5 text-right font-medium'>
                          {cacheWriteLabel}
                        </th>
                        <th className='px-3 py-1.5 text-right font-medium'>
                          {outputLabel}
                        </th>
                      </tr>
                    </thead>
                    <tbody className='divide-border/50 divide-y tabular-nums'>
                      {modelStats.map((item) => {
                        const name = item.model_name || '-'
                        const isSelected = activeModel === name
                        return (
                          <tr
                            key={name}
                            onClick={() => handleFilterByModel(name)}
                            className={cn(
                              'hover:bg-muted/40 cursor-pointer transition-colors',
                              isSelected && 'bg-primary/10'
                            )}
                          >
                            <td className='max-w-[200px] truncate px-3 py-1.5 font-mono font-medium'>
                              {name}
                            </td>
                            <td className='text-primary px-2.5 py-1.5 text-right font-mono font-semibold'>
                              {sensitiveVisible
                                ? formatLogQuota(item.quota || 0)
                                : '••••'}
                            </td>
                            <td className='px-2.5 py-1.5 text-right font-mono'>
                              {formatTokenStat(item.input_tokens)}
                            </td>
                            <td className='px-2.5 py-1.5 text-right font-mono'>
                              {formatTokenStat(item.cache_read_tokens)}
                            </td>
                            <td className='px-2.5 py-1.5 text-right font-mono'>
                              {formatTokenStat(item.cache_write_tokens)}
                            </td>
                            <td className='px-3 py-1.5 text-right font-mono'>
                              {formatTokenStat(item.completion_tokens)}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </PopoverContent>
            </Popover>
          </div>
        </TooltipProvider>
      ) : null}
    </div>
  )
}
