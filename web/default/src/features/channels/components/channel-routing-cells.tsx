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
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Radio,
  Settings2,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { TableCell, TableRow } from '@/components/ui/table'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { CacheRate } from '@/features/smart-routing/cache-rate'
import { BalanceReading } from '@/features/smart-routing/group-settings'
import { ProbeHistory } from '@/features/smart-routing/probe-history'
import { RouteUsageButton } from '@/features/smart-routing/route-usage'
import { formatQuotaWithCurrency, getCurrencyLabel } from '@/lib/currency'
import { cn } from '@/lib/utils'

import {
  formatResponseTime,
  getResponseTimeConfig,
  isTagAggregateRow,
  parseGroupsList,
} from '../lib'
import type { Channel } from '../types'
import { useChannelRouting, type SmartRouteRow } from './channel-routing-hub'

export function formatRouteAmount(
  v: number | null | undefined,
  signed = false
): string {
  if (v == null || !Number.isFinite(v)) return '—'
  const sign = signed ? (v < 0 ? '−' : v > 0 ? '+' : '') : v < 0 ? '−' : ''
  const unit = getCurrencyLabel() === 'Tokens' ? ' Tokens' : ''
  return `${sign}${formatQuotaWithCurrency(Math.abs(v), {
    digitsLarge: 2,
    digitsSmall: 4,
    abbreviate: false,
  })}${unit}`
}

export function getRouteStatusVisual(
  row: SmartRouteRow,
  t: (key: string) => string
) {
  const h = row.health
  if (!row.enabled) {
    return {
      label: t('Disabled'),
      dotClass: 'bg-muted-foreground/60',
      badgeClass: 'border-border/70 bg-muted/50 text-muted-foreground',
      isBad: false,
    }
  }
  if (h?.recovery_pending) {
    return {
      label: `${t('Awaiting recovery')} ${h.recovery_count ?? 0}/${h.recovery_required ?? 0}`,
      dotClass: 'bg-amber-500',
      badgeClass:
        'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300',
      isBad: true,
    }
  }
  if (h?.bad || h?.pending_models) {
    return {
      label: t('Warning'),
      dotClass: 'bg-rose-500',
      badgeClass:
        'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300',
      isBad: true,
    }
  }
  if (row.auto) {
    return {
      label: h?.ready ? t('Auto') : t('Auto'),
      dotClass: 'bg-emerald-500',
      badgeClass:
        'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
      isBad: false,
    }
  }
  return {
    label: row.managed ? t('Monitored') : t('Passive only'),
    dotClass: 'bg-sky-500',
    badgeClass:
      'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300',
    isBad: false,
  }
}

/**
 * Expand button rendered in "All Channels" asset mode when a channel has
 * multi-group or smart-routing breakdown data.
 */
export function ChannelBreakdownToggle({
  channel,
  expanded,
  onToggle,
}: {
  channel: Channel
  expanded: boolean
  onToggle: () => void
}) {
  const { t } = useTranslation()
  const routing = useChannelRouting()

  if (!routing?.canViewRouting || isTagAggregateRow(channel)) {
    return null
  }

  const entries = routing.byChannelId.get(channel.id) ?? []
  const boundGroups = parseGroupsList(channel.group)
  if (entries.length === 0 && boundGroups.length <= 1) {
    return null
  }

  return (
    <Button
      type='button'
      variant='ghost'
      size='icon-sm'
      onClick={(e) => {
        e.stopPropagation()
        onToggle()
      }}
      aria-label={
        expanded ? t('Collapse group breakdown') : t('Expand group breakdown')
      }
      title={
        expanded ? t('Collapse group breakdown') : t('Expand group breakdown')
      }
      className='text-muted-foreground hover:text-foreground size-6 shrink-0'
    >
      {expanded ? (
        <ChevronDown className='size-3.5' />
      ) : (
        <ChevronRight className='size-3.5' />
      )}
    </Button>
  )
}

/**
 * Mode A ("All Channels"): Shows every bound group as its own status pill
 * instead of collapsing multi-group bindings into a single misleading badge.
 */
export function ChannelGroupPillsCell({
  channel,
  sensitiveVisible,
  onSelectGroup,
}: {
  channel: Channel
  sensitiveVisible: boolean
  onSelectGroup: (group: string) => void
}) {
  const { t } = useTranslation()
  const routing = useChannelRouting()
  const groups = parseGroupsList(channel.group)

  if (groups.length === 0) {
    return <span className='text-muted-foreground text-xs'>—</span>
  }

  const entries = routing?.byChannelId.get(channel.id) ?? []
  const entryByGroup = new Map(entries.map((entry) => [entry.group, entry]))

  return (
    <TooltipProvider delay={140}>
      <div className='flex flex-wrap items-center gap-1'>
        {groups.map((groupName) => {
          const entry = entryByGroup.get(groupName)
          const displayGroup = sensitiveVisible ? groupName : '••••'

          if (!entry || !routing?.canViewRouting) {
            return (
              <button
                key={groupName}
                type='button'
                onClick={(e) => {
                  e.stopPropagation()
                  onSelectGroup(groupName)
                }}
                className='border-border/70 bg-muted/40 text-muted-foreground hover:border-primary/40 hover:text-foreground inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors'
              >
                <span className='bg-muted-foreground/45 size-1.5 rounded-full' />
                <span className='max-w-[96px] truncate'>{displayGroup}</span>
              </button>
            )
          }

          const visual = getRouteStatusVisual(entry, t)
          const profit = entry.today_profit
          const profitText =
            profit != null ? formatRouteAmount(profit, true) : null

          return (
            <Tooltip key={groupName}>
              <TooltipTrigger
                render={
                  <button
                    type='button'
                    onClick={(e) => {
                      e.stopPropagation()
                      onSelectGroup(groupName)
                    }}
                    className={cn(
                      'inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors hover:brightness-95',
                      visual.badgeClass
                    )}
                  />
                }
              >
                <span
                  className={cn('size-1.5 shrink-0 rounded-full', visual.dotClass)}
                />
                <span className='max-w-[90px] truncate'>{displayGroup}</span>
                <span className='text-[10px] opacity-80'>· {visual.label}</span>
              </TooltipTrigger>
              <TooltipContent side='top' className='space-y-1 text-xs'>
                <div className='flex items-center justify-between gap-4 font-medium'>
                  <span>
                    {displayGroup} (×{entry.group_ratio})
                  </span>
                  <span>{visual.label}</span>
                </div>
                {entry.strategy_name ? (
                  <div className='text-muted-foreground'>
                    {t('Strategy')}: {entry.strategy_name}
                  </div>
                ) : null}
                <div className='flex items-center justify-between gap-4 tabular-nums'>
                  <span className='text-muted-foreground'>
                    {t('Priority')} / {t('Weight')}
                  </span>
                  <span>
                    P{entry.priority} / W{entry.weight}
                  </span>
                </div>
                <div className='flex items-center justify-between gap-4 tabular-nums'>
                  <span className='text-muted-foreground'>
                    {t('Group traffic')}
                  </span>
                  <span>{entry.health?.users ?? 0}</span>
                </div>
                {profitText ? (
                  <div className='flex items-center justify-between gap-4 tabular-nums'>
                    <span className='text-muted-foreground'>
                      {t('Today profit')}
                    </span>
                    <span
                      className={
                        profit! < 0
                          ? 'font-semibold text-rose-500'
                          : 'font-semibold text-emerald-500'
                      }
                    >
                      {profitText}
                    </span>
                  </div>
                ) : null}
                <div className='text-muted-foreground border-border/50 border-t pt-1 text-[11px]'>
                  {t('Click to switch to this group view')}
                </div>
              </TooltipContent>
            </Tooltip>
          )
        })}
      </div>
    </TooltipProvider>
  )
}

/**
 * Mode A ("All Channels"): Channel-wide shared health pool (success rate + TTFT)
 * across all groups. Falls back to channel response_time when no routing samples.
 */
export function ChannelSharedHealthCell({ channel }: { channel: Channel }) {
  const { t } = useTranslation()
  const routing = useChannelRouting()

  if (isTagAggregateRow(channel)) {
    return <span className='text-muted-foreground text-xs'>—</span>
  }

  const entries = routing?.byChannelId.get(channel.id) ?? []
  const sampleRow =
    entries.find(
      (e) => (e.health?.channel_users ?? 0) + (e.health?.probes ?? 0) > 0
    ) ?? entries[0]

  const h = sampleRow?.health
  const samples = (h?.channel_users ?? 0) + (h?.probes ?? 0)
  const ratePct =
    samples > 0 && typeof h?.rate === 'number'
      ? Math.round(h.rate * 1000) / 10
      : null
  const latencyMs = h?.total_ms ?? h?.ttft ?? null

  const handleOpenProbeConfig = () => {
    if (!routing?.canEditRouting) return
    routing.openChannelProbeConfig({ id: channel.id, name: channel.name })
  }

  if (!sampleRow || (ratePct == null && latencyMs == null)) {
    const responseTime = Number(channel.response_time) || 0
    const config = getResponseTimeConfig(responseTime)
    return (
      <button
        type='button'
        onClick={(e) => {
          e.stopPropagation()
          handleOpenProbeConfig()
        }}
        disabled={!routing?.canEditRouting}
        className={cn(
          'inline-flex items-center',
          routing?.canEditRouting && 'cursor-pointer hover:opacity-80'
        )}
        title={t('Channel Probe & Monitoring')}
      >
        <StatusBadge
          label={formatResponseTime(responseTime, t)}
          variant={config.variant}
          size='sm'
          copyable={false}
          className='-ml-1.5'
        />
      </button>
    )
  }

  const rateClass =
    h?.rate_bad || (ratePct != null && ratePct < 95)
      ? 'text-rose-600 dark:text-rose-400'
      : 'text-emerald-600 dark:text-emerald-400'

  return (
    <TooltipProvider delay={150}>
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type='button'
              onClick={(e) => {
                e.stopPropagation()
                handleOpenProbeConfig()
              }}
              disabled={!routing?.canEditRouting}
              className={cn(
                'inline-flex flex-col gap-0.5 rounded-md px-1.5 py-0.5 text-left tabular-nums transition-colors',
                routing?.canEditRouting &&
                  'hover:bg-muted/60 -mx-1.5 cursor-pointer'
              )}
            >
              <div className='flex items-center gap-1.5 text-xs font-medium'>
                {ratePct != null ? (
                  <span className={rateClass}>{ratePct}%</span>
                ) : (
                  <span className='text-muted-foreground'>—</span>
                )}
                {latencyMs != null ? (
                  <span
                    className={cn(
                      'text-muted-foreground font-mono text-[11px]',
                      h?.latency_bad && 'text-rose-600 dark:text-rose-400'
                    )}
                  >
                    {latencyMs} ms
                  </span>
                ) : null}
              </div>
              {samples > 0 ? (
                <span className='text-muted-foreground text-[10px]'>
                  {t('Shared pool')} · {samples}
                </span>
              ) : null}
            </button>
          }
        />
        <TooltipContent side='top' className='space-y-1 text-xs'>
          <div className='font-medium'>{t('Channel-wide shared health')}</div>
          <div className='text-muted-foreground'>
            {t('Health samples and latency are shared across all groups bound to this channel.')}
          </div>
          {samples > 0 ? (
            <div className='tabular-nums'>
              {t('Samples')}: {h?.channel_users ?? 0} {t('user')} +{' '}
              {h?.probes ?? 0} {t('probes')}
            </div>
          ) : null}
          {routing?.canEditRouting ? (
            <div className='text-muted-foreground border-border/50 border-t pt-1 text-[11px]'>
              {t('Click to configure channel probing & balance monitoring')}
            </div>
          ) : null}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

/**
 * Mode A expanded sub-row: Clean per-group breakdown table comparing metrics that
 * differ across groups (strategy, priority/weight, group traffic, billed, cost, profit).
 */
export function ChannelGroupBreakdownRow({
  channel,
  colSpan,
  sensitiveVisible,
  onSelectGroup,
}: {
  channel: Channel
  colSpan: number
  sensitiveVisible: boolean
  onSelectGroup: (group: string) => void
}) {
  const { t } = useTranslation()
  const routing = useChannelRouting()
  if (!routing?.canViewRouting) return null

  const boundGroups = parseGroupsList(channel.group)
  const entries = routing.byChannelId.get(channel.id) ?? []
  const entryByGroup = new Map(entries.map((e) => [e.group, e]))
  const allGroups = [
    ...new Set([...boundGroups, ...entries.map((e) => e.group)]),
  ]
  const sharedRow = entries[0]
  const sharedSamples =
    (sharedRow?.health?.channel_users ?? 0) + (sharedRow?.health?.probes ?? 0)
  const sharedRate =
    sharedSamples > 0 && typeof sharedRow?.health?.rate === 'number'
      ? `${(sharedRow.health.rate * 100).toFixed(1)}%`
      : null
  const sharedLatency =
    sharedRow?.health?.total_ms ?? sharedRow?.health?.ttft ?? null

  return (
    <TableRow className='bg-muted/20 hover:bg-muted/20'>
      <TableCell colSpan={colSpan} className='p-0'>
        <div className='border-border/50 px-5 py-3'>
          <div className='mb-2 flex flex-wrap items-center justify-between gap-2'>
            <div className='flex items-center gap-2 text-xs font-medium'>
              <Activity className='text-primary size-3.5' />
              <span>{t('Per-group routing & profit breakdown')}</span>
              <span className='text-muted-foreground font-normal'>
                ({allGroups.length})
              </span>
            </div>
            <div className='text-muted-foreground flex flex-wrap items-center gap-3 text-[11px] tabular-nums'>
              <span>
                {t('Shared channel cost')}:{' '}
                <strong className='text-foreground font-mono'>
                  {sharedRow?.cost != null ? `×${sharedRow.cost}` : '—'}
                </strong>
              </span>
              {sharedRow?.balance_source ? (
                <span className='inline-flex items-center gap-1'>
                  {t('Shared balance')}:{' '}
                  <strong className='text-foreground'>
                    <BalanceReading health={sharedRow.health} />
                  </strong>
                </span>
              ) : null}
              {sharedRate ? (
                <span>
                  {t('Shared health')}:{' '}
                  <strong className='text-foreground'>
                    {sharedRate}
                    {sharedLatency != null ? ` · ${sharedLatency} ms` : ''}
                  </strong>
                </span>
              ) : null}
            </div>
          </div>

          <div className='border-border/70 bg-background/85 overflow-hidden rounded-lg border'>
            <div className='bg-muted/35 text-muted-foreground grid grid-cols-[minmax(120px,1.2fr)_minmax(140px,1.4fr)_100px_86px_96px_96px_110px_140px] items-center gap-2 border-b px-3 py-1.5 text-[11px] font-medium'>
              <span>{t('Group')}</span>
              <span>{t('Routing & Strategy')}</span>
              <span>
                {t('Priority')} / {t('Weight')}
              </span>
              <span className='text-right'>{t('Group traffic')}</span>
              <span className='text-right'>{t('Billed usage')}</span>
              <span className='text-right'>{t('Estimated cost')}</span>
              <span className='text-right'>{t('Today profit')}</span>
              <span className='text-right'>{t('Actions')}</span>
            </div>

            <div className='divide-border/50 divide-y'>
              {allGroups.map((groupName) => {
                const entry = entryByGroup.get(groupName)
                const displayGroup = sensitiveVisible ? groupName : '••••'
                const visual = entry ? getRouteStatusVisual(entry, t) : null
                const profit = entry?.today_profit
                const isNegative = profit != null && profit < 0

                return (
                  <div
                    key={groupName}
                    className='hover:bg-muted/20 grid grid-cols-[minmax(120px,1.2fr)_minmax(140px,1.4fr)_100px_86px_96px_96px_110px_140px] items-center gap-2 px-3 py-2 text-xs tabular-nums transition-colors'
                  >
                    <div className='flex min-w-0 items-center gap-1.5'>
                      <Badge
                        variant='secondary'
                        className='max-w-[110px] truncate font-mono text-[11px]'
                      >
                        {displayGroup}
                      </Badge>
                      {entry ? (
                        <span className='text-muted-foreground font-mono text-[10px]'>
                          ×{entry.group_ratio}
                        </span>
                      ) : null}
                    </div>

                    <div className='flex min-w-0 items-center gap-1.5'>
                      {visual ? (
                        <>
                          <span
                            className={cn(
                              'inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium',
                              visual.badgeClass
                            )}
                          >
                            <span
                              className={cn(
                                'size-1.5 rounded-full',
                                visual.dotClass
                              )}
                            />
                            {visual.label}
                          </span>
                          {entry?.strategy_name ? (
                            <span className='text-muted-foreground truncate text-[11px]'>
                              {entry.strategy_name}
                            </span>
                          ) : null}
                        </>
                      ) : (
                        <span className='text-muted-foreground text-[11px]'>
                          {t('Unmanaged')}
                        </span>
                      )}
                    </div>

                    <div className='font-mono text-[11px]'>
                      {entry ? (
                        <span>
                          P{entry.priority} / W{entry.weight}
                        </span>
                      ) : (
                        <span className='text-muted-foreground'>
                          P{channel.priority ?? 0} / W{channel.weight ?? 0}
                        </span>
                      )}
                    </div>

                    <div className='text-right font-mono text-[11px]'>
                      {entry ? entry.health?.users ?? 0 : '—'}
                    </div>

                    <div className='text-right font-mono text-[11px]'>
                      {formatRouteAmount(entry?.today_billed)}
                    </div>

                    <div className='text-muted-foreground text-right font-mono text-[11px]'>
                      {formatRouteAmount(entry?.today_cost)}
                    </div>

                    <div
                      className={cn(
                        'text-right font-mono text-xs font-semibold',
                        profit == null
                          ? 'text-muted-foreground font-normal'
                          : isNegative
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                      )}
                    >
                      {formatRouteAmount(profit, true)}
                    </div>

                    <div className='flex items-center justify-end gap-1'>
                      <Button
                        type='button'
                        variant='ghost'
                        size='sm'
                        className='h-6 gap-1 px-2 text-[11px]'
                        onClick={() => onSelectGroup(groupName)}
                      >
                        <span>{t('Focus')}</span>
                        <ArrowUpRight className='size-3' />
                      </Button>
                      {routing.canEditRouting ? (
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          className='h-6 gap-1 px-2 text-[11px]'
                          onClick={() => {
                            if (entry) {
                              routing.openChannelEditor({
                                id: entry.id,
                                group: entry.group,
                                name: entry.name,
                              })
                            } else {
                              routing.openGroupSettings(groupName)
                            }
                          }}
                        >
                          <Settings2 className='size-3' />
                          <span>{t('Rule')}</span>
                        </Button>
                      ) : null}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </TableCell>
    </TableRow>
  )
}

/**
 * Mode B (Focused Group): Group-specific routing status, live traffic pulse,
 * preferred models badge, and recovery model list.
 */
export function ChannelFocusedRoutingStatusCell({
  channel,
  group,
}: {
  channel: Channel
  group: string
}) {
  const { t } = useTranslation()
  const routing = useChannelRouting()
  const entry = routing?.byChannelGroup.get(`${channel.id}::${group}`)

  if (!entry) {
    return (
      <div className='flex items-center gap-1.5'>
        <span className='text-muted-foreground text-xs'>{t('Unmanaged')}</span>
        {routing?.canEditRouting ? (
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='h-6 px-2 text-[11px]'
            onClick={() => routing.openGroupSettings(group)}
          >
            {t('Configure')}
          </Button>
        ) : null}
      </div>
    )
  }

  const visual = getRouteStatusVisual(entry, t)
  const preferredCount = entry.preferred_models?.length ?? 0
  const pendingCount = entry.health?.pending_models
    ? Object.keys(entry.health.pending_models).length
    : 0

  return (
    <div className='flex flex-col gap-1'>
      <div className='flex flex-wrap items-center gap-1.5'>
        <span
          className={cn(
            'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium',
            visual.badgeClass
          )}
        >
          <span className={cn('size-1.5 rounded-full', visual.dotClass)} />
          {visual.label}
        </span>
        {entry.traffic_at ? (
          <span className='inline-flex items-center gap-1 rounded-md bg-blue-500/12 px-1.5 py-0.5 text-[10px] font-medium text-blue-700 dark:text-blue-300'>
            <Radio className='size-2.5' />
            {entry.health?.users ?? 0}
          </span>
        ) : null}
      </div>

      {preferredCount > 0 ? (
        <TooltipProvider delay={150}>
          <Tooltip>
            <TooltipTrigger
              render={
                <span className='text-primary inline-flex w-fit cursor-default items-center gap-1 text-[11px] font-medium'>
                  <Sparkles className='size-3' />
                  {t('Preferred')} · {preferredCount}
                </span>
              }
            />
            <TooltipContent side='top' className='max-w-xs space-y-1 text-xs'>
              <div className='font-medium'>{t('First choice for models')}</div>
              <div className='flex flex-wrap gap-1'>
                {entry.preferred_models?.map((m) => (
                  <span
                    key={m}
                    className='bg-muted rounded px-1.5 py-0.5 font-mono text-[10px]'
                  >
                    {m}
                  </span>
                ))}
              </div>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      ) : null}

      {pendingCount > 0 ? (
        <span className='text-[11px] text-amber-700 dark:text-amber-400'>
          {t('Awaiting recovery')} · {pendingCount}
        </span>
      ) : null}
    </div>
  )
}

/**
 * Mode B (Focused Group): Inline 30-bucket ProbeHistory strip + TTFT P50 + CacheRate.
 */
export function ChannelFocusedHistoryCell({
  channel,
  group,
}: {
  channel: Channel
  group: string
}) {
  const { t } = useTranslation()
  const routing = useChannelRouting()
  const entry = routing?.byChannelGroup.get(`${channel.id}::${group}`)

  if (!entry) {
    return <span className='text-muted-foreground text-xs'>—</span>
  }

  const h = entry.health
  const latencyMs = h?.total_ms ?? h?.ttft

  return (
    <div className='min-w-[210px] space-y-1 tabular-nums'>
      <ProbeHistory
        target={{ group: entry.group, id: entry.id }}
        health={h}
        windowMinutes={entry.window}
      />
      <div className='text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px]'>
        <span>
          TTFT:{' '}
          <strong
            className={cn(
              'font-mono',
              h?.latency_bad
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-foreground'
            )}
          >
            {latencyMs != null ? `${latencyMs} ms` : '—'}
          </strong>
        </span>
        {h?.cache_samples ? (
          <CacheRate health={h} minutes={entry.window} />
        ) : (
          <span>
            {t('Group traffic')}:{' '}
            <strong className='text-foreground font-mono'>
              {h?.users ?? 0}
            </strong>
          </span>
        )}
      </div>
    </div>
  )
}

/**
 * Mode B (Focused Group): Group-local priority & weight with one-click rule editor.
 */
export function ChannelFocusedPriorityWeightCell({
  channel,
  group,
}: {
  channel: Channel
  group: string
}) {
  const { t } = useTranslation()
  const routing = useChannelRouting()
  const entry = routing?.byChannelGroup.get(`${channel.id}::${group}`)

  const priority = entry?.priority ?? channel.priority ?? 0
  const weight = entry?.weight ?? channel.weight ?? 0

  return (
    <div className='flex items-center gap-2 tabular-nums'>
      <div className='flex flex-col text-xs leading-tight'>
        <span className='font-mono font-medium'>P{priority}</span>
        <span className='text-muted-foreground font-mono text-[11px]'>
          W{weight}
        </span>
      </div>
      {entry && routing?.canEditRouting ? (
        <Button
          type='button'
          variant='ghost'
          size='icon-sm'
          className='text-muted-foreground hover:text-primary size-6'
          title={t('Edit channel routing')}
          aria-label={t('Edit channel routing')}
          onClick={() =>
            routing.openChannelEditor({
              id: entry.id,
              group: entry.group,
              name: entry.name,
            })
          }
        >
          <Settings2 className='size-3.5' />
        </Button>
      ) : null}
    </div>
  )
}

/**
 * Mode B (Focused Group): Channel-shared upstream cost multiplier & upstream balance.
 */
export function ChannelSharedCostBalanceCell({
  channel,
  group,
}: {
  channel: Channel
  group?: string
}) {
  const { t } = useTranslation()
  const routing = useChannelRouting()
  const entry = group
    ? routing?.byChannelGroup.get(`${channel.id}::${group}`)
    : routing?.byChannelId.get(channel.id)?.[0]

  if (!entry) {
    return <span className='text-muted-foreground text-xs'>—</span>
  }

  const h = entry.health

  return (
    <div className='flex flex-col gap-0.5 text-xs tabular-nums'>
      <div className='flex items-center gap-1.5'>
        <span className='text-muted-foreground text-[11px]'>
          {t('Cost')}:
        </span>
        <span className='font-mono font-medium'>
          {entry.cost != null ? `×${entry.cost}` : '—'}
        </span>
        {group && entry.group_ratio ? (
          <span className='text-muted-foreground font-mono text-[10px]'>
            / ×{entry.group_ratio}
          </span>
        ) : null}
      </div>
      <div
        className={cn(
          'flex items-center gap-1 text-[11px]',
          h?.balance_low
            ? 'font-semibold text-rose-600 dark:text-rose-400'
            : 'text-muted-foreground'
        )}
      >
        <Wallet className='size-3 shrink-0' />
        {entry.balance_source ? (
          <BalanceReading health={h} />
        ) : (
          <span>—</span>
        )}
        {h?.balance_low ? (
          <span className='font-mono text-[10px]'>
            (&lt;{entry.balance_floor})
          </span>
        ) : null}
      </div>
    </div>
  )
}

/**
 * Mode B (Focused Group): Group-specific daily gross profit, billed revenue,
 * estimated cost, and one-click RouteUsageButton drawer trigger.
 */
export function ChannelFocusedProfitCell({
  channel,
  group,
}: {
  channel: Channel
  group: string
}) {
  const { t } = useTranslation()
  const routing = useChannelRouting()
  const entry = routing?.byChannelGroup.get(`${channel.id}::${group}`)

  if (!entry) {
    return <span className='text-muted-foreground text-xs'>—</span>
  }

  const profit = entry.today_profit
  const isNegative = profit != null && profit < 0

  return (
    <div className='flex flex-col gap-1 tabular-nums'>
      <div className='flex items-center justify-between gap-2'>
        <span
          className={cn(
            'inline-flex items-center gap-1 font-mono text-sm font-semibold',
            profit == null
              ? 'text-muted-foreground font-normal'
              : isNegative
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-emerald-600 dark:text-emerald-400'
          )}
        >
          {profit != null ? (
            isNegative ? (
              <TrendingDown className='size-3.5 shrink-0' />
            ) : (
              <TrendingUp className='size-3.5 shrink-0' />
            )
          ) : null}
          {formatRouteAmount(profit, true)}
        </span>
      </div>

      <div className='text-muted-foreground flex flex-wrap items-center gap-x-2 text-[10px]'>
        <span>
          {t('Billed')} {formatRouteAmount(entry.today_billed)}
        </span>
        <span>
          {t('Cost')} {formatRouteAmount(entry.today_cost)}
        </span>
      </div>

      <div className='pt-0.5 [&_button]:h-6 [&_button]:px-2 [&_button]:text-[11px]'>
        <RouteUsageButton channel={entry} />
      </div>
    </div>
  )
}
