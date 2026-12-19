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
import {
  Check,
  ChevronRight,
  Copy,
  Gauge,
  Globe,
  KeyRound,
  Lock,
  RefreshCw,
  Zap,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { getBgColorClass } from '@/lib/colors'
import { cn } from '@/lib/utils'

import { getTokenAccessOverview } from '../api'
import type { UserApiEndpointItem, UserEffectiveLimits } from '../types'

function formatUSD(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '$0'
  return Number.isInteger(value) ? `$${value}` : `$${value.toFixed(2)}`
}

function getEffectiveRpmText(
  limits: UserEffectiveLimits,
  t: (key: string, opts?: Record<string, unknown>) => string
): { primary: string; detail: string } {
  if (!limits.rate_limit_enabled) {
    return {
      primary: t('Unlimited'),
      detail: t('Rate limiting disabled'),
    }
  }
  const minutes = Math.max(1, limits.rate_limit_duration_minutes || 1)
  const totalLimit = limits.rate_limit_count
  const successLimit = limits.rate_limit_success_count

  if (totalLimit > 0) {
    const perMin = Math.round(totalLimit / minutes)
    return {
      primary:
        minutes === 1
          ? `${totalLimit.toLocaleString()} RPM`
          : `${totalLimit.toLocaleString()} / ${minutes}m`,
      detail:
        successLimit > 0
          ? t('Max {{count}} succeeded / {{minutes}} min (~{{rpm}} RPM)', {
              count: successLimit.toLocaleString(),
              minutes,
              rpm: perMin.toLocaleString(),
            })
          : t('Per {{minutes}} min window', { minutes }),
    }
  }

  if (successLimit > 0) {
    const perMin = Math.round(successLimit / minutes)
    return {
      primary:
        minutes === 1
          ? `${successLimit.toLocaleString()} RPM`
          : `${successLimit.toLocaleString()} / ${minutes}m`,
      detail: t('Successful requests limit (~{{rpm}} RPM)', {
        rpm: perMin.toLocaleString(),
      }),
    }
  }

  return {
    primary: t('Unlimited'),
    detail: t('No request cap configured'),
  }
}

function EndpointRow({
  endpoint,
  copiedId,
  onCopy,
}: {
  endpoint: UserApiEndpointItem
  copiedId: number | null
  onCopy: (endpoint: UserApiEndpointItem) => void
}) {
  const { t } = useTranslation()
  const isCopied = copiedId === endpoint.id

  if (endpoint.unlocked) {
    const displayUrl =
      endpoint.url ||
      (typeof window !== 'undefined' ? window.location.origin : '')

    return (
      <div className='hover:bg-muted/25 flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 transition-colors'>
        <div className='flex min-w-0 items-center gap-2.5'>
          <span
            className={cn(
              'size-2 shrink-0 rounded-full',
              getBgColorClass(endpoint.color || 'blue')
            )}
          />
          <div className='min-w-0'>
            <div className='flex items-center gap-2'>
              <span className='truncate text-xs font-semibold'>
                {endpoint.is_default ? t('Default Endpoint') : endpoint.route}
              </span>
              {endpoint.description ? (
                <span className='text-muted-foreground hidden truncate text-xs sm:inline'>
                  · {endpoint.description}
                </span>
              ) : null}
            </div>
          </div>
        </div>

        <div className='flex max-w-full items-center gap-1.5'>
          <code className='bg-muted/60 text-foreground max-w-[300px] truncate rounded-md border px-2.5 py-1 font-mono text-xs select-all sm:max-w-[360px]'>
            {displayUrl}
          </code>
          <Button
            type='button'
            variant='outline'
            size='icon-sm'
            className='size-7 shrink-0'
            aria-label={t('Copy')}
            onClick={() => onCopy({ ...endpoint, url: displayUrl })}
          >
            {isCopied ? (
              <Check className='size-3.5 text-emerald-500' />
            ) : (
              <Copy className='size-3.5' />
            )}
          </Button>
        </div>
      </div>
    )
  }

  const pct =
    endpoint.unlock_threshold > 0
      ? Math.min(
          100,
          Math.round((endpoint.current_value / endpoint.unlock_threshold) * 100)
        )
      : 0

  const requirementLabel =
    endpoint.unlock_type === 'recharge'
      ? t('Unlock at {{threshold}} cumulative recharge ({{current}} / {{threshold}})', {
          threshold: formatUSD(endpoint.unlock_threshold),
          current: formatUSD(endpoint.current_value),
        })
      : t('Unlock at {{threshold}} cumulative spend ({{current}} / {{threshold}})', {
          threshold: formatUSD(endpoint.unlock_threshold),
          current: formatUSD(endpoint.current_value),
        })

  return (
    <div className='bg-muted/15 flex flex-wrap items-center justify-between gap-3 px-4 py-2.5'>
      <div className='flex min-w-0 flex-1 items-center gap-2.5'>
        <span className='flex size-5 shrink-0 items-center justify-center rounded-md border border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400'>
          <Lock className='size-3' />
        </span>
        <div className='min-w-0 flex-1'>
          <div className='flex flex-wrap items-center gap-2'>
            <span className='truncate text-xs font-semibold'>
              {endpoint.route}
            </span>
            <Badge
              variant='secondary'
              className='h-4.5 border-amber-500/30 bg-amber-500/10 px-1.5 text-[10px] font-medium text-amber-700 dark:text-amber-300'
            >
              {t('Locked')}
            </Badge>
            {endpoint.description ? (
              <span className='text-muted-foreground hidden truncate text-xs md:inline'>
                · {endpoint.description}
              </span>
            ) : null}
          </div>
          <div className='mt-1 flex flex-wrap items-center gap-2'>
            <span className='text-muted-foreground text-[11px]'>
              {requirementLabel}
            </span>
            <div className='bg-muted h-1 w-20 overflow-hidden rounded-full'>
              <div
                className='h-full rounded-full bg-amber-500 transition-all'
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {endpoint.unlock_type === 'recharge' ? (
        <Link
          to='/wallet'
          className='group border-primary/25 bg-primary/8 text-primary hover:bg-primary/14 inline-flex shrink-0 items-center gap-0.5 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors'
        >
          <span>{t('Top up')}</span>
          <ChevronRight className='size-3 transition-transform group-hover:translate-x-0.5' />
        </Link>
      ) : null}
    </div>
  )
}

export function ApiAccessPanel() {
  const { t } = useTranslation()
  const [copiedId, setCopiedId] = useState<number | null>(null)

  const accessQuery = useQuery({
    queryKey: ['token-access-overview'],
    queryFn: async () => {
      const res = await getTokenAccessOverview()
      if (!res.success || !res.data) return null
      return res.data
    },
    staleTime: 10_000,
    refetchInterval: 15_000,
  })

  const handleCopy = async (endpoint: UserApiEndpointItem) => {
    if (!endpoint.url) return
    try {
      await navigator.clipboard.writeText(endpoint.url)
      setCopiedId(endpoint.id)
      toast.success(t('Copied to clipboard'))
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === endpoint.id ? null : prev))
      }, 1500)
    } catch {
      toast.error(t('Failed to copy'))
    }
  }

  if (accessQuery.isLoading) {
    return (
      <section
        data-hairline-surface=''
        className='bg-card grid grid-cols-1 gap-4 rounded-xl border p-4 lg:grid-cols-12'
      >
        <div className='space-y-2 lg:col-span-8'>
          <Skeleton className='h-4 w-36' />
          <Skeleton className='h-10 w-full' />
          <Skeleton className='h-10 w-full' />
        </div>
        <div className='space-y-2 lg:col-span-4'>
          <Skeleton className='h-4 w-36' />
          <Skeleton className='h-20 w-full' />
        </div>
      </section>
    )
  }

  const data = accessQuery.data
  const fallbackEndpoint: UserApiEndpointItem = {
    id: 0,
    route: 'Default',
    description: '',
    color: 'blue',
    url: typeof window !== 'undefined' ? window.location.origin : '',
    unlock_type: 'none',
    unlock_threshold: 0,
    current_value: 0,
    unlocked: true,
    is_default: true,
  }
  const endpoints =
    data?.endpoints && data.endpoints.length > 0
      ? data.endpoints
      : [fallbackEndpoint]
  const limits: UserEffectiveLimits = data?.limits ?? {
    group: 'default',
    rate_limit_enabled: false,
    rate_limit_duration_minutes: 1,
    rate_limit_count: 0,
    rate_limit_success_count: 0,
    concurrency_limit_enabled: false,
    concurrency_limit_count: 0,
    max_user_tokens: 1000,
  }

  const rpmInfo = getEffectiveRpmText(limits, t)
  const currentConcurrency = Math.max(0, limits.current_concurrency ?? 0)
  const currentRpm = Math.max(0, limits.current_rpm ?? 0)
  const maxConcurrency =
    limits.concurrency_limit_enabled && limits.concurrency_limit_count > 0
      ? limits.concurrency_limit_count
      : 0
  const effectiveRpmCap = (() => {
    if (!limits.rate_limit_enabled) return 0
    const minutes = Math.max(1, limits.rate_limit_duration_minutes || 1)
    if (limits.rate_limit_count > 0) {
      return Math.max(1, Math.round(limits.rate_limit_count / minutes))
    }
    if (limits.rate_limit_success_count > 0) {
      return Math.max(1, Math.round(limits.rate_limit_success_count / minutes))
    }
    return 0
  })()
  const concurrencyPct =
    maxConcurrency > 0
      ? Math.min(100, Math.round((currentConcurrency / maxConcurrency) * 100))
      : 0
  const rpmPct =
    effectiveRpmCap > 0
      ? Math.min(100, Math.round((currentRpm / effectiveRpmCap) * 100))
      : 0

  return (
    <section
      data-hairline-surface=''
      className='bg-card divide-border/70 grid grid-cols-1 divide-y overflow-hidden rounded-xl border lg:grid-cols-12 lg:divide-x lg:divide-y-0'
    >
      {/* Left: Tiered API Endpoints (Base URLs) */}
      <div className='flex min-w-0 flex-col lg:col-span-8'>
        <div className='border-border/60 flex h-10 shrink-0 items-center justify-between gap-2 border-b px-4'>
          <div className='flex items-center gap-2'>
            <Globe className='text-primary size-3.5' />
            <h2 className='text-xs font-semibold tracking-tight'>
              {t('API Endpoints')}
            </h2>
            <span className='text-muted-foreground text-[11px]'>
              Base URL
            </span>
          </div>
          <Badge
            variant='secondary'
            className='h-5 font-mono text-[10px] tabular-nums'
          >
            {endpoints.filter((e) => e.unlocked).length} / {endpoints.length}
          </Badge>
        </div>

        <div className='divide-border/50 divide-y'>
          {endpoints.map((ep) => (
            <EndpointRow
              key={`${ep.id}-${ep.route}`}
              endpoint={ep}
              copiedId={copiedId}
              onCopy={handleCopy}
            />
          ))}
        </div>
      </div>

      {/* Right: Account Concurrency & Rate Limits */}
      <div className='flex min-w-0 flex-col lg:col-span-4'>
        <div className='border-border/60 flex h-10 shrink-0 items-center justify-between gap-2 border-b px-4'>
          <div className='flex items-center gap-2'>
            <Gauge className='text-primary size-3.5' />
            <h2 className='text-xs font-semibold tracking-tight'>
              {t('Rate & Concurrency Limits')}
            </h2>
          </div>
          <div className='flex items-center gap-1.5'>
            {limits.group ? (
              <Badge
                variant='outline'
                className='h-5 px-1.5 font-mono text-[10px]'
              >
                {limits.group}
              </Badge>
            ) : null}
            <Button
              type='button'
              variant='ghost'
              size='icon-sm'
              className='text-muted-foreground hover:text-foreground size-6'
              aria-label={t('Refresh')}
              disabled={accessQuery.isFetching}
              onClick={() => void accessQuery.refetch()}
            >
              <RefreshCw
                className={cn(
                  'size-3',
                  accessQuery.isFetching && 'animate-spin'
                )}
              />
            </Button>
          </div>
        </div>

        <div className='divide-border/60 grid flex-1 grid-cols-2 divide-x'>
          <div className='flex flex-col justify-center gap-1.5 px-4 py-3'>
            <div className='text-muted-foreground flex items-center gap-1.5 text-[11px] font-medium'>
              <Zap className='size-3 text-amber-500' />
              <span>{t('Current Concurrency')}</span>
            </div>
            <div className='flex items-baseline gap-1 font-mono tabular-nums'>
              <span className='text-foreground text-lg font-bold tracking-tight'>
                {currentConcurrency.toLocaleString()}
              </span>
              <span className='text-muted-foreground text-xs'>
                /{' '}
                {maxConcurrency > 0
                  ? maxConcurrency.toLocaleString()
                  : t('Unlimited')}
              </span>
            </div>
            {maxConcurrency > 0 ? (
              <div className='bg-muted h-1.5 w-full overflow-hidden rounded-full'>
                <div
                  className={cn(
                    'h-full rounded-full transition-all duration-300',
                    concurrencyPct >= 85
                      ? 'bg-rose-500'
                      : concurrencyPct >= 60
                        ? 'bg-amber-500'
                        : 'bg-emerald-500'
                  )}
                  style={{ width: `${Math.max(concurrencyPct, currentConcurrency > 0 ? 6 : 0)}%` }}
                />
              </div>
            ) : (
              <div className='text-muted-foreground text-[11px]'>
                {t('No concurrency cap')}
              </div>
            )}
          </div>

          <div className='flex flex-col justify-center gap-1.5 px-4 py-3'>
            <div className='text-muted-foreground flex items-center gap-1.5 text-[11px] font-medium'>
              <Gauge className='text-primary size-3' />
              <span>{t('Current RPM')}</span>
            </div>
            <div className='flex items-baseline gap-1 font-mono tabular-nums'>
              <span className='text-foreground text-lg font-bold tracking-tight'>
                {currentRpm.toLocaleString()}
              </span>
              <span className='text-muted-foreground text-xs'>
                /{' '}
                {effectiveRpmCap > 0
                  ? `${effectiveRpmCap.toLocaleString()} RPM`
                  : t('Unlimited')}
              </span>
            </div>
            {effectiveRpmCap > 0 ? (
              <div className='bg-muted h-1.5 w-full overflow-hidden rounded-full'>
                <div
                  className={cn(
                    'h-full rounded-full transition-all duration-300',
                    rpmPct >= 85
                      ? 'bg-rose-500'
                      : rpmPct >= 60
                        ? 'bg-amber-500'
                        : 'bg-primary'
                  )}
                  style={{ width: `${Math.max(rpmPct, currentRpm > 0 ? 6 : 0)}%` }}
                />
              </div>
            ) : (
              <div className='text-muted-foreground line-clamp-1 text-[11px]'>
                {rpmInfo.detail}
              </div>
            )}
          </div>
        </div>

        {limits.max_user_tokens > 0 ? (
          <div className='border-border/50 bg-muted/20 text-muted-foreground flex items-center justify-between border-t px-4 py-1.5 text-[11px]'>
            <span className='inline-flex items-center gap-1.5'>
              <KeyRound className='size-3 opacity-70' />
              {t('Max API keys per account')}
            </span>
            <span className='text-foreground font-mono font-semibold tabular-nums'>
              {limits.max_user_tokens.toLocaleString()}
            </span>
          </div>
        ) : null}
      </div>
    </section>
  )
}
