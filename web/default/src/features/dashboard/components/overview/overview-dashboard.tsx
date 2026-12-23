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
import { Link } from '@tanstack/react-router'
import { VChart } from '@visactor/react-vchart'
import { BarChart3, ChevronRight, Pin } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { GroupBadge } from '@/components/group-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { useThemeCustomization } from '@/context/theme-customization-provider'
import { getUserQuotaDates } from '@/features/dashboard/api'
import { getPreviewText } from '@/features/dashboard/lib'
import type {
  AnnouncementItem,
  QuotaDataItem,
} from '@/features/dashboard/types'
import { getApiKeys } from '@/features/keys/api'
import type { ApiKey } from '@/features/keys/types'
import { hasPermission } from '@/lib/admin-permissions'
import { api } from '@/lib/api'
import { getAnnouncementColorClass } from '@/lib/colors'
import {
  formatCompactNumber,
  formatNumber,
  formatQuota,
  formatTrafficSize,
  formatUseTime,
  logDurationMs,
} from '@/lib/format'
import { computeTimeRange, formatDateTimeObject } from '@/lib/time'
import { useChartTheme } from '@/lib/use-chart-theme'
import { cn } from '@/lib/utils'
import { VCHART_OPTION } from '@/lib/vchart'
import { useAuthStore } from '@/stores/auth-store'

import {
  useAnnouncements,
  useDashboardContentVisibility,
} from '../../hooks/use-status-data'
import { AnnouncementDetailModal } from './announcement-detail-dialog'

type OverviewRange = 1 | 7 | 30
type TrendMetric = 'quota' | 'count' | 'tokens'

interface RecentLogItem {
  id: number
  created_at: number
  type: number
  model_name?: string
  username?: string
  token_name?: string
  quota?: number
  prompt_tokens?: number
  completion_tokens?: number
  use_time?: number
  is_stream?: boolean
  content?: string
  other?: string
}

const RANGE_OPTIONS: Array<{
  days: OverviewRange
  label: string
  granularity: 'hour' | 'day'
}> = [
  { days: 1, label: '24h', granularity: 'hour' },
  { days: 7, label: '7d', granularity: 'day' },
  { days: 30, label: '30d', granularity: 'day' },
]

function formatBucketLabel(ts: number, days: OverviewRange): string {
  const d = new Date(ts * 1000)
  if (days === 1) {
    return `${String(d.getHours()).padStart(2, '0')}:00`
  }
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function formatTimeClock(ts: number): string {
  const d = new Date(ts * 1000)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`
}

function parseLogTelemetry(other?: string): {
  durationMs?: number
  frt: number | null
  cacheTokens: number
} {
  if (!other) return { frt: null, cacheTokens: 0 }
  try {
    const parsed = JSON.parse(other) as {
      use_time_ms?: number
      frt?: number
      cache_tokens?: number
    }
    return {
      durationMs: parsed.use_time_ms,
      frt:
        typeof parsed.frt === 'number' && parsed.frt >= 0 ? parsed.frt : null,
      cacheTokens: Number(parsed.cache_tokens) || 0,
    }
  } catch {
    return { frt: null, cacheTokens: 0 }
  }
}

export function OverviewDashboard({
  globalView,
  scopeSwitch,
}: {
  globalView: boolean
  scopeSwitch: ReactNode
}) {
  const { t } = useTranslation()
  const { customization } = useThemeCustomization()
  const { resolvedTheme, themeReady: chartThemeReady } = useChartTheme()
  const user = useAuthStore((state) => state.auth.user)
  const canShowLogs = !globalView || hasPermission(user, 'logs', 'read')
  const scope = globalView ? 'all' : 'self'
  const setUsageScope = useAuthStore((state) => state.setUsageScope)
  const openMatchingLogs = () => setUsageScope(scope)
  const { announcements: showAnnouncementsPanel } =
    useDashboardContentVisibility()
  const { items: announcements } = useAnnouncements()
  const [selectedAnnouncement, setSelectedAnnouncement] =
    useState<AnnouncementItem | null>(null)

  const [rangeDays, setRangeDays] = useState<OverviewRange>(7)
  const [trendMetric, setTrendMetric] = useState<TrendMetric>('quota')

  const remainQuota = Number(user?.quota ?? 0)
  const usedQuota = Number(user?.used_quota ?? 0)
  const totalRequests = Number(user?.request_count ?? 0)

  const rangeOption =
    RANGE_OPTIONS.find((item) => item.days === rangeDays) ?? RANGE_OPTIONS[1]
  const timeRange = useMemo(() => computeTimeRange(rangeDays), [rangeDays])

  const quotaQuery = useQuery({
    queryKey: [
      'dashboard',
      'overview',
      'usage',
      user?.id,
      scope,
      rangeDays,
      rangeOption.granularity,
    ],
    queryFn: async () => {
      const res = await getUserQuotaDates(
        {
          start_timestamp: timeRange.start_timestamp,
          end_timestamp: timeRange.end_timestamp,
          default_time: rangeOption.granularity,
        },
        globalView
      )
      return res.success ? (res.data ?? []) : []
    },
    staleTime: 60_000,
  })

  const apiKeysQuery = useQuery({
    queryKey: ['dashboard', 'overview', 'api-keys', user?.id],
    enabled: !globalView,
    queryFn: async () => {
      const result = await getApiKeys({ p: 1, size: 10 })
      return result.success ? (result.data?.items ?? []) : []
    },
    staleTime: 60_000,
  })

  const recentLogsQuery = useQuery({
    queryKey: ['dashboard', 'overview', 'recent-logs', user?.id, scope],
    enabled: canShowLogs,
    queryFn: async ({ signal }) => {
      const res = await api.get<{
        success: boolean
        data?: { items?: RecentLogItem[] }
      }>(globalView ? '/api/log/' : '/api/log/self', {
        signal,
        params: {
          p: 1,
          page_size: 8,
          request_only: true,
          include_request_snapshot: false,
        },
      })
      if (!res.data?.success) return []
      return (res.data.data?.items ?? []).filter(
        (item) => item.type === 2 || item.type === 5
      )
    },
    staleTime: 30_000,
  })

  const quotaRows = useMemo<QuotaDataItem[]>(
    () => quotaQuery.data ?? [],
    [quotaQuery.data]
  )
  const apiKeys = useMemo<ApiKey[]>(
    () => apiKeysQuery.data ?? [],
    [apiKeysQuery.data]
  )
  const activeKeyCount = useMemo(
    () => apiKeys.filter((k) => k.status === 1).length,
    [apiKeys]
  )

  const periodStats = useMemo(() => {
    let quota = 0
    let count = 0
    let tokens = 0
    let requestBytes = 0
    let responseBytes = 0
    const modelMap = new Map<
      string,
      { model: string; quota: number; count: number; tokens: number }
    >()
    const bucketMap = new Map<
      string,
      {
        label: string
        sortTs: number
        quota: number
        count: number
        tokens: number
      }
    >()

    for (const row of quotaRows) {
      const q = Number(row.quota) || 0
      const c = Number(row.count) || 0
      const tk = Number(row.token_used) || 0
      quota += q
      count += c
      tokens += tk
      requestBytes += Number(row.req_bytes) || 0
      responseBytes += Number(row.resp_bytes) || 0

      const modelName = row.model_name || 'unknown'
      const prevModel = modelMap.get(modelName) ?? {
        model: modelName,
        quota: 0,
        count: 0,
        tokens: 0,
      }
      prevModel.quota += q
      prevModel.count += c
      prevModel.tokens += tk
      modelMap.set(modelName, prevModel)

      const ts = Number(row.created_at) || timeRange.start_timestamp
      const label = formatBucketLabel(ts, rangeDays)
      const prevBucket = bucketMap.get(label) ?? {
        label,
        sortTs: ts,
        quota: 0,
        count: 0,
        tokens: 0,
      }
      prevBucket.sortTs = Math.min(prevBucket.sortTs, ts)
      prevBucket.quota += q
      prevBucket.count += c
      prevBucket.tokens += tk
      bucketMap.set(label, prevBucket)
    }

    const topModels = [...modelMap.values()]
      .sort((a, b) => b.quota - a.quota || b.count - a.count)
      .slice(0, 6)
    const series = [...bucketMap.values()].sort((a, b) => a.sortTs - b.sortTs)

    return {
      quota,
      count,
      tokens,
      requestBytes,
      responseBytes,
      modelCount: modelMap.size,
      topModels,
      series,
    }
  }, [quotaRows, rangeDays, timeRange.start_timestamp])

  const recentLogs = useMemo(
    () => recentLogsQuery.data ?? [],
    [recentLogsQuery.data]
  )

  const telemetrySummary = useMemo(() => {
    const errors = recentLogs.filter((l) => l.type === 5).length
    const frts = recentLogs
      .map((l) => parseLogTelemetry(l.other).frt)
      .filter((v): v is number => v !== null)
    const avgFrt =
      frts.length > 0
        ? Math.round(frts.reduce((a, b) => a + b, 0) / frts.length)
        : 0
    return { errors, avgFrt }
  }, [recentLogs])

  const dailyBurn = periodStats.quota / rangeDays
  const runwayDays =
    remainQuota > 0 && dailyBurn > 0
      ? Math.floor(remainQuota / dailyBurn)
      : null
  let runwayText = t('Healthy')
  let runwayTone: 'success' | 'warning' | 'destructive' = 'success'
  if (remainQuota <= 0) {
    runwayText = t('Balance depleted')
    runwayTone = 'destructive'
  } else if (runwayDays !== null) {
    if (runwayDays < 3) {
      runwayTone = 'warning'
      runwayText =
        runwayDays < 1
          ? t('Less than 1 day left')
          : `~${runwayDays} ${t('days')}`
    } else if (runwayDays > 999) {
      runwayText = `999+ ${t('days')}`
    } else {
      runwayText = `~${formatNumber(runwayDays)} ${t('days')}`
    }
  }

  const chartSpec = useMemo(() => {
    let accentColor = '#2563eb'
    if (customization.preset === 'bulls-ember') {
      accentColor = '#c87c28'
    } else if (customization.preset === 'whale-abyss') {
      accentColor = '#0e85a8'
    }

    const values = periodStats.series.map((point) => {
      let val = point.count
      if (trendMetric === 'quota') {
        val = Number((point.quota / 500000).toFixed(4))
      } else if (trendMetric === 'tokens') {
        val = point.tokens
      }
      return {
        label: point.label,
        value: val,
        rawQuota: point.quota,
        rawCount: point.count,
        rawTokens: point.tokens,
      }
    })

    return {
      type: 'area',
      data: { values },
      xField: 'label',
      yField: 'value',
      padding: { top: 14, right: 18, bottom: 8, left: 10 },
      smooth: true,
      line: {
        style: {
          stroke: accentColor,
          lineWidth: 2.2,
        },
      },
      area: {
        style: {
          fill: {
            gradient: 'linear',
            x0: 0,
            y0: 0,
            x1: 0,
            y1: 1,
            stops: [
              { offset: 0, color: accentColor, opacity: 0.24 },
              { offset: 1, color: accentColor, opacity: 0.01 },
            ],
          },
        },
      },
      point: {
        style: {
          size: 3.5,
          fill: accentColor,
          stroke: resolvedTheme === 'dark' ? '#0b1220' : '#ffffff',
          lineWidth: 1.5,
        },
      },
      axes: [
        {
          orient: 'left',
          grid: { visible: true, style: { lineDash: [3, 4], opacity: 0.28 } },
          label: {
            formatMethod: (v: string) => {
              const num = Number(v)
              if (!Number.isFinite(num)) return v
              if (trendMetric === 'quota') return `$${num}`
              return formatCompactNumber(num)
            },
          },
        },
        {
          orient: 'bottom',
          grid: { visible: false },
          label: { autoHide: true },
        },
      ],
      tooltip: {
        mark: {
          content: [
            {
              key: () => {
                if (trendMetric === 'quota') return t('Quota')
                if (trendMetric === 'tokens') return t('Tokens')
                return t('Requests')
              },
              value: (datum?: Record<string, unknown>) => {
                if (!datum) return '-'
                if (trendMetric === 'quota') {
                  return formatQuota(Number(datum.rawQuota) || 0)
                }
                if (trendMetric === 'tokens') {
                  return formatNumber(Number(datum.rawTokens) || 0)
                }
                return formatNumber(Number(datum.rawCount) || 0)
              },
            },
          ],
        },
      },
    }
  }, [customization.preset, periodStats.series, resolvedTheme, t, trendMetric])

  let trendChartBody: React.ReactNode = null
  if (quotaQuery.isLoading) {
    trendChartBody = <Skeleton className='h-full w-full rounded-lg' />
  } else if (periodStats.series.length === 0) {
    trendChartBody = (
      <div className='flex h-full flex-col items-center justify-center gap-2.5 text-center'>
        <BarChart3 className='text-muted-foreground/35 size-8' />
        <p className='text-muted-foreground text-xs'>
          {t('No usage recorded in this period')}
        </p>
      </div>
    )
  } else if (chartThemeReady) {
    trendChartBody = (
      <VChart
        key={`${trendMetric}-${rangeDays}-${resolvedTheme}-${customization.preset}-${periodStats.series.length}`}
        spec={{
          ...chartSpec,
          theme: resolvedTheme === 'dark' ? 'dark' : 'light',
          background: 'transparent',
        }}
        option={VCHART_OPTION}
      />
    )
  }

  let topModelsBody: React.ReactNode = null
  if (quotaQuery.isLoading) {
    topModelsBody = (
      <div className='space-y-3'>
        {['m1', 'm2', 'm3', 'm4'].map((k) => (
          <Skeleton key={k} className='h-9 w-full rounded-md' />
        ))}
      </div>
    )
  } else if (periodStats.topModels.length === 0) {
    topModelsBody = (
      <div className='text-muted-foreground py-10 text-center text-xs'>
        {t('No model usage yet')}
      </div>
    )
  } else {
    topModelsBody = (
      <div className='divide-border/50 divide-y'>
        {periodStats.topModels.map((item) => {
          const sharePct =
            periodStats.quota > 0
              ? Math.round((item.quota / periodStats.quota) * 100)
              : 0
          return (
            <Link
              key={item.model}
              to={canShowLogs ? '/usage-logs/$section' : '/dashboard/$section'}
              params={{ section: canShowLogs ? 'common' : 'models' }}
              onClick={canShowLogs ? openMatchingLogs : undefined}
              className='hover:bg-muted/35 block px-5 py-2.5 transition-colors'
            >
              <div className='flex items-center justify-between gap-3 text-xs'>
                <span className='truncate font-mono font-medium'>
                  {item.model}
                </span>
                <div className='flex shrink-0 items-center gap-3 font-mono tabular-nums'>
                  <span className='text-muted-foreground'>
                    {formatNumber(item.count)} {t('req')}
                  </span>
                  <span className='text-muted-foreground hidden sm:inline'>
                    {formatCompactNumber(item.tokens)} tok
                  </span>
                  <span className='font-semibold'>
                    {formatQuota(item.quota)}
                  </span>
                </div>
              </div>
              <div className='mt-1.5 flex items-center gap-2'>
                <div className='bg-muted/80 h-1 flex-1 overflow-hidden rounded-full'>
                  <div
                    className='bg-primary h-full rounded-full transition-all'
                    style={{ width: `${Math.max(sharePct, 2)}%` }}
                  />
                </div>
                <span className='text-muted-foreground w-8 text-right font-mono text-[11px] tabular-nums'>
                  {sharePct}%
                </span>
              </div>
            </Link>
          )
        })}
      </div>
    )
  }

  const renderRecentLogsSection = () => {
    if (recentLogsQuery.isError) {
      return (
        <div className='text-muted-foreground py-8 text-center text-xs'>
          {t('Failed to load')}
        </div>
      )
    }
    if (recentLogsQuery.isLoading) {
      return (
        <div className='space-y-2 p-4'>
          {['r1', 'r2', 'r3'].map((k) => (
            <Skeleton key={k} className='h-9 w-full' />
          ))}
        </div>
      )
    }
    if (recentLogs.length === 0) {
      return (
        <div className='text-muted-foreground py-8 text-center text-xs'>
          {t('No recent requests')}
        </div>
      )
    }
    return (
      <div className='w-full'>
        <table className='w-full table-fixed text-xs'>
          <thead>
            <tr className='border-border/60 bg-muted/30 text-muted-foreground border-b text-left'>
              <th className='w-20 py-2 pl-4 font-medium sm:w-24 sm:px-5'>
                {t('Time')}
              </th>
              <th className='w-16 px-1 py-2 font-medium sm:w-20 sm:px-3'>
                {t('Status')}
              </th>
              <th className='px-3 py-2 font-medium'>{t('Model')}</th>
              <th className='hidden px-3 py-2 font-medium md:table-cell'>
                {globalView ? t('User') : t('API Key')}
              </th>
              <th className='hidden w-44 px-3 py-2 text-right font-medium sm:table-cell'>
                {t('Tokens (In / Out / Cache)')}
              </th>
              <th className='hidden w-32 px-3 py-2 text-right font-medium lg:table-cell'>
                {t('Latency')}
              </th>
              <th className='hidden w-28 px-5 py-2 text-right font-medium sm:table-cell'>
                {t('Cost')}
              </th>
            </tr>
          </thead>
          <tbody className='divide-border/50 divide-y'>
            {recentLogs.map((log) => {
              const isError = log.type === 5
              const { frt, cacheTokens, durationMs } = parseLogTelemetry(
                log.other
              )
              return (
                <tr
                  key={log.id}
                  className='hover:bg-muted/30 transition-colors'
                >
                  <td className='text-muted-foreground py-2.5 pl-4 font-mono tabular-nums sm:px-5'>
                    {formatTimeClock(log.created_at)}
                  </td>
                  <td className='px-1 py-2.5 sm:px-3'>
                    <span
                      className={cn(
                        'inline-flex items-center gap-1.5 font-medium',
                        isError
                          ? 'text-rose-500'
                          : 'text-emerald-600 dark:text-emerald-400'
                      )}
                    >
                      <span
                        className={cn(
                          'size-1.5 rounded-full',
                          isError ? 'bg-rose-500' : 'bg-emerald-500'
                        )}
                      />
                      {isError ? t('Error') : t('Success')}
                    </span>
                  </td>
                  <td className='truncate px-3 py-2.5 font-mono font-medium'>
                    {log.model_name || '-'}
                    <span className='text-muted-foreground block truncate font-sans font-normal md:hidden'>
                      {globalView ? log.username : log.token_name}
                    </span>
                  </td>
                  <td className='text-muted-foreground hidden truncate px-3 py-2.5 md:table-cell'>
                    {(globalView ? log.username : log.token_name) || '-'}
                  </td>
                  <td className='hidden px-3 py-2.5 text-right font-mono tabular-nums sm:table-cell'>
                    {isError ? (
                      <span className='text-muted-foreground'>—</span>
                    ) : (
                      <span>
                        {formatCompactNumber(log.prompt_tokens ?? 0)} /{' '}
                        {formatCompactNumber(log.completion_tokens ?? 0)}
                        {cacheTokens > 0 ? (
                          <span className='text-emerald-600 dark:text-emerald-400'>
                            {' '}
                            ({formatCompactNumber(cacheTokens)})
                          </span>
                        ) : null}
                      </span>
                    )}
                  </td>
                  <td className='text-muted-foreground hidden px-3 py-2.5 text-right font-mono tabular-nums lg:table-cell'>
                    {(() => {
                      const ms = logDurationMs(log.use_time ?? 0, durationMs)
                      if (ms > 0 || durationMs === 0) {
                        const duration = formatUseTime(ms / 1000)
                        return frt !== null
                          ? `${duration} · ${frt}ms`
                          : duration
                      }
                      if (frt !== null) return `<1s · ${frt}ms`
                      return log.type === 2 ? '<1s' : '—'
                    })()}
                  </td>
                  <td className='hidden px-5 py-2.5 text-right font-mono font-semibold tabular-nums sm:table-cell'>
                    {isError ? (
                      <span className='text-rose-500'>$0</span>
                    ) : (
                      formatQuota(log.quota ?? 0)
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    )
  }

  return (
    <div className='flex flex-col gap-4'>
      {/* Minimal command strip — no bloated header */}
      <div className='flex flex-wrap items-center justify-between gap-3'>
        {globalView ? (
          <span className='inline-flex items-center gap-2.5 text-sm font-semibold'>
            <span className='size-2 rounded-full bg-emerald-500' />
            {t('All users')}
          </span>
        ) : (
          <div className='flex flex-wrap items-center gap-2.5'>
            <span className='size-2 rounded-full bg-emerald-500' />
            <span className='text-sm font-semibold'>
              {user?.display_name || user?.username || t('Workspace')}
            </span>
            {user?.group ? <GroupBadge group={user.group} /> : null}
            <span className='text-muted-foreground hidden text-xs sm:inline'>
              · {activeKeyCount} {t('active keys')}
            </span>
          </div>
        )}

        <div className='flex flex-wrap items-center gap-2'>
          {scopeSwitch}
          <div className='bg-card/80 inline-flex items-center rounded-lg border p-0.5'>
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.days}
                type='button'
                onClick={() => setRangeDays(opt.days)}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                  rangeDays === opt.days
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Unified Hairline 5-Metric Matrix — one crisp surface, zero floating boxes */}
      <section
        data-hairline-surface=''
        className={cn(
          'bg-card divide-border/70 grid grid-cols-2 divide-x divide-y overflow-hidden rounded-xl border lg:divide-y-0',
          canShowLogs ? 'sm:grid-cols-3 lg:grid-cols-5' : 'lg:grid-cols-4'
        )}
      >
        {globalView ? (
          <div className='flex flex-col justify-between p-4'>
            <div className='text-muted-foreground flex items-center justify-between gap-2 text-[11px]'>
              <span className='font-medium tracking-wider uppercase'>
                {t('Total Traffic')}
              </span>
              <span className='font-mono'>{rangeOption.label}</span>
            </div>
            <div className='text-foreground mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums'>
              {quotaQuery.isLoading
                ? '—'
                : formatTrafficSize(
                    periodStats.requestBytes + periodStats.responseBytes
                  )}
            </div>
            <div className='text-muted-foreground mt-1 text-xs tabular-nums'>
              ↑ {formatTrafficSize(periodStats.requestBytes)} · ↓{' '}
              {formatTrafficSize(periodStats.responseBytes)}
            </div>
          </div>
        ) : (
          <div className='flex flex-col justify-between p-4'>
            <div className='flex items-center justify-between gap-2'>
              <span className='text-muted-foreground text-[11px] font-medium tracking-wider uppercase'>
                {t('Current Balance')}
              </span>
              <Link
                to='/wallet'
                className='group border-primary/25 bg-primary/10 text-primary hover:bg-primary/16 inline-flex items-center gap-0.5 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors'
              >
                <span>{t('Top up')}</span>
                <ChevronRight className='size-3 transition-transform group-hover:translate-x-0.5' />
              </Link>
            </div>
            <div className='mt-2 flex items-baseline gap-2'>
              <span className='text-foreground font-mono text-2xl font-bold tracking-tight tabular-nums'>
                {formatQuota(remainQuota)}
              </span>
              <span
                className={cn(
                  'rounded-full px-1.5 py-0.5 text-[10px] font-medium',
                  runwayTone === 'success' &&
                    'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
                  runwayTone === 'warning' &&
                    'bg-amber-500/12 text-amber-600 dark:text-amber-400',
                  runwayTone === 'destructive' &&
                    'bg-rose-500/12 text-rose-600 dark:text-rose-400'
                )}
              >
                {runwayText}
              </span>
            </div>
            <div className='text-muted-foreground mt-1 text-xs tabular-nums'>
              {t('Total Usage')} · {formatQuota(usedQuota)}
            </div>
          </div>
        )}

        {/* 2. Period Spend */}
        <div className='flex flex-col justify-between p-4'>
          <div className='flex items-center justify-between'>
            <span className='text-muted-foreground text-[11px] font-medium tracking-wider uppercase'>
              {t('Period Spend')}
            </span>
            <span className='text-muted-foreground font-mono text-[11px]'>
              {rangeOption.label}
            </span>
          </div>
          <div className='text-foreground mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums'>
            {quotaQuery.isLoading ? '—' : formatQuota(periodStats.quota)}
          </div>
          <div className='text-muted-foreground mt-1 text-xs tabular-nums'>
            {t('Avg/day')} · {formatQuota(Math.round(dailyBurn))}
          </div>
        </div>

        {/* 3. Requests */}
        <div className='flex flex-col justify-between p-4'>
          <div className='flex items-center justify-between'>
            <span className='text-muted-foreground text-[11px] font-medium tracking-wider uppercase'>
              {t('API Requests')}
            </span>
            <span className='text-muted-foreground font-mono text-[11px]'>
              {rangeOption.label}
            </span>
          </div>
          <div className='text-foreground mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums'>
            {quotaQuery.isLoading ? '—' : formatNumber(periodStats.count)}
          </div>
          <div className='text-muted-foreground mt-1 text-xs tabular-nums'>
            {globalView ? t('Daily avg') : t('All-time')} ·{' '}
            {formatCompactNumber(
              globalView
                ? Math.round(periodStats.count / rangeDays)
                : totalRequests
            )}
          </div>
        </div>

        {/* 4. Tokens */}
        <div className='flex flex-col justify-between p-4'>
          <div className='flex items-center justify-between'>
            <span className='text-muted-foreground text-[11px] font-medium tracking-wider uppercase'>
              {t('Token Volume')}
            </span>
            <span className='text-muted-foreground font-mono text-[11px]'>
              {rangeOption.label}
            </span>
          </div>
          <div className='text-foreground mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums'>
            {quotaQuery.isLoading
              ? '—'
              : formatCompactNumber(periodStats.tokens)}
          </div>
          <div className='text-muted-foreground mt-1 text-xs tabular-nums'>
            {periodStats.modelCount} {t('active models')}
          </div>
        </div>

        {/* 5. Recent TTFT & Errors */}
        {canShowLogs && (
          <div className='col-span-2 flex flex-col justify-between p-4 sm:col-span-1'>
            <div className='flex items-center justify-between'>
              <span className='text-muted-foreground text-[11px] font-medium tracking-wider uppercase'>
                {t('Response Telemetry')}
              </span>
              <Link
                to='/usage-logs/$section'
                params={{ section: 'common' }}
                onClick={openMatchingLogs}
                className='group border-border/70 bg-background/70 text-foreground/80 hover:border-primary/35 hover:bg-primary/8 hover:text-primary inline-flex items-center gap-0.5 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors'
              >
                <span>{t('Logs')}</span>
                <ChevronRight className='size-3 transition-transform group-hover:translate-x-0.5' />
              </Link>
            </div>
            <div className='mt-2 flex items-baseline gap-2.5 font-mono tabular-nums'>
              <span className='text-foreground text-2xl font-bold tracking-tight'>
                {telemetrySummary.avgFrt > 0
                  ? `${telemetrySummary.avgFrt}ms`
                  : '—'}
              </span>
              <span className='text-muted-foreground text-xs'>TTFT</span>
            </div>
            <div className='text-muted-foreground mt-1 text-xs tabular-nums'>
              {!recentLogs.length && '—'}
              {recentLogs.length > 0 &&
                (telemetrySummary.errors > 0 ? (
                  <span className='text-rose-500'>
                    {telemetrySummary.errors} {t('recent errors')}
                  </span>
                ) : (
                  <span className='text-emerald-600 dark:text-emerald-400'>
                    {t('No recent errors')}
                  </span>
                ))}
            </div>
          </div>
        )}
      </section>

      {/* Main Workspace Canvas + Side Memo Sticky-Note Announcements */}
      <div
        className={cn(
          'grid grid-cols-1 items-stretch gap-4',
          showAnnouncementsPanel && announcements.length > 0
            ? 'xl:grid-cols-[minmax(0,1fr)_300px]'
            : ''
        )}
      >
        <div className='flex min-w-0 flex-col gap-4'>
          {/* Main Unified Hairline Split Canvas: Trend (7 cols) | Top Models (5 cols) — guaranteed 100% aligned top & bottom */}
          <section
            data-hairline-surface=''
            className='bg-card divide-border/70 grid grid-cols-1 divide-y overflow-hidden rounded-xl border xl:grid-cols-12 xl:divide-x xl:divide-y-0'
          >
            {/* Left: Trend Chart */}
            <div className='flex min-w-0 flex-col xl:col-span-7'>
              <div className='border-border/60 flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-b px-5 py-2'>
                <div className='flex min-w-0 items-center gap-1.5'>
                  <h2 className='truncate text-sm font-semibold'>
                    {t('Usage Trend')}
                  </h2>
                  <span className='text-muted-foreground shrink-0 text-xs'>
                    ({rangeOption.label})
                  </span>
                </div>
                <div className='flex flex-wrap items-center gap-2 max-sm:w-full max-sm:justify-between'>
                  <div className='bg-muted/60 inline-flex rounded-md border p-0.5'>
                    {(
                      [
                        { id: 'quota', label: t('Spend') },
                        { id: 'count', label: t('Requests') },
                        { id: 'tokens', label: t('Tokens') },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type='button'
                        onClick={() => setTrendMetric(tab.id)}
                        className={cn(
                          'rounded px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-colors',
                          trendMetric === tab.id
                            ? 'bg-background text-foreground shadow-xs'
                            : 'text-muted-foreground hover:text-foreground'
                        )}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                  <Link
                    to='/dashboard/$section'
                    params={{ section: 'models' }}
                    className='group border-border/70 bg-background/70 text-foreground/80 hover:border-primary/35 hover:bg-primary/8 hover:text-primary inline-flex shrink-0 items-center gap-0.5 rounded-md border px-2 py-1 text-xs font-medium whitespace-nowrap transition-colors'
                  >
                    <span>{t('Analytics')}</span>
                    <ChevronRight className='size-3 transition-transform group-hover:translate-x-0.5' />
                  </Link>
                </div>
              </div>
              <div className='h-[220px] w-full p-3'>{trendChartBody}</div>
            </div>

            {/* Right: Top Models */}
            <div className='flex min-w-0 flex-col xl:col-span-5'>
              <div className='border-border/60 flex h-12 shrink-0 items-center justify-between gap-2 border-b px-5'>
                <h2 className='truncate text-sm font-semibold'>
                  {t('Top Models')}
                </h2>
                <Link
                  to='/dashboard/$section'
                  params={{ section: 'models' }}
                  className='group border-border/70 bg-background/70 text-foreground/80 hover:border-primary/35 hover:bg-primary/8 hover:text-primary inline-flex shrink-0 items-center gap-0.5 rounded-md border px-2 py-1 text-xs font-medium whitespace-nowrap transition-colors'
                >
                  <span>{t('View breakdown')}</span>
                  <ChevronRight className='size-3 transition-transform group-hover:translate-x-0.5' />
                </Link>
              </div>
              <div className='flex-1'>{topModelsBody}</div>
            </div>
          </section>

          {canShowLogs && (
            <section
              data-hairline-surface=''
              className='bg-card flex-1 overflow-hidden rounded-xl border'
            >
              <div className='border-border/60 flex h-12 shrink-0 items-center justify-between gap-2 border-b px-5'>
                <div className='flex items-center gap-2'>
                  <h2 className='text-sm font-semibold'>
                    {t('Recent Activity')}
                  </h2>
                  <span className='text-muted-foreground hidden text-xs sm:inline'>
                    {t('Latest API requests and errors')}
                  </span>
                </div>
                <Link
                  to='/usage-logs/$section'
                  params={{ section: 'common' }}
                  onClick={openMatchingLogs}
                  className='group border-primary/25 bg-primary/8 text-primary hover:bg-primary/14 inline-flex shrink-0 items-center gap-0.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors'
                >
                  <span>{t('All logs')}</span>
                  <ChevronRight className='size-3 transition-transform group-hover:translate-x-0.5' />
                </Link>
              </div>

              {renderRecentLogsSection()}
            </section>
          )}
        </div>

        {/* Right Side Bulletin / Sticky Memo Note Block */}
        {showAnnouncementsPanel && announcements.length > 0 ? (
          <aside
            aria-label={t('Announcements')}
            className='flex h-full flex-col overflow-hidden rounded-xl border border-amber-300/65 bg-amber-50/75 shadow-xs dark:border-amber-500/25 dark:bg-amber-950/20'
          >
            <div className='h-1 w-full bg-gradient-to-r from-amber-400/90 via-amber-500/80 to-orange-400/75' />
            <div className='flex h-11 shrink-0 items-center justify-between gap-2 border-b border-amber-300/45 px-4 dark:border-amber-500/20'>
              <div className='flex items-center gap-2'>
                <span className='flex size-6 items-center justify-center rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300'>
                  <Pin className='size-3.5 rotate-12' />
                </span>
                <h2 className='text-sm font-semibold text-amber-950 dark:text-amber-100'>
                  {t('Announcements')}
                </h2>
              </div>
              <span className='rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-medium text-amber-800 tabular-nums dark:text-amber-200'>
                {announcements.length}
              </span>
            </div>

            <div className='flex flex-1 flex-col gap-2.5 p-3'>
              {announcements.slice(0, 6).map((item, idx) => (
                <button
                  key={item.id ?? `announcement-memo-${idx}`}
                  type='button'
                  onClick={() => setSelectedAnnouncement(item)}
                  className={cn(
                    'group rounded-lg border p-3 text-left transition-all hover:shadow-xs',
                    item.pinned
                      ? 'border-amber-400/75 bg-amber-100/55 hover:border-amber-500/80 hover:bg-amber-100/80 dark:border-amber-400/35 dark:bg-amber-900/30 dark:hover:bg-amber-900/45'
                      : 'border-amber-300/45 bg-white/80 hover:border-amber-400/80 hover:bg-white dark:border-amber-500/20 dark:bg-amber-950/35 dark:hover:border-amber-400/40 dark:hover:bg-amber-950/55'
                  )}
                >
                  {item.pinned ? (
                    <div className='mb-1.5 inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-200'>
                      <Pin className='size-2.5' />
                      <span>{t('Pinned')}</span>
                    </div>
                  ) : null}
                  <div className='flex items-start gap-2'>
                    <span
                      className={cn(
                        'mt-1.5 size-1.5 shrink-0 rounded-full',
                        getAnnouncementColorClass(item.type)
                      )}
                    />
                    <p className='text-foreground line-clamp-3 flex-1 text-xs leading-relaxed font-medium'>
                      {getPreviewText(item.content)}
                    </p>
                  </div>
                  <div className='mt-2 flex items-center justify-between gap-2 pl-3.5'>
                    {item.publishDate ? (
                      <time className='text-muted-foreground font-mono text-[11px] tabular-nums'>
                        {formatDateTimeObject(new Date(item.publishDate))}
                      </time>
                    ) : (
                      <span />
                    )}
                    <ChevronRight className='text-muted-foreground group-hover:text-foreground size-3.5 transition-transform group-hover:translate-x-0.5' />
                  </div>
                </button>
              ))}
            </div>
          </aside>
        ) : null}
      </div>

      <AnnouncementDetailModal
        open={selectedAnnouncement !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedAnnouncement(null)
        }}
        announcement={selectedAnnouncement}
      />
    </div>
  )
}
