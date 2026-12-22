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
import { useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  BarChart3,
  Boxes,
  ChevronDown,
  Copy,
  DollarSign,
  Download,
  Gauge,
  Key,
  ListOrdered,
  Loader2,
  MoreHorizontal,
  Package,
  Pencil,
  Power,
  PowerOff,
  Radar,
  RefreshCw,
  Shuffle,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { BalanceSummary } from '@/features/smart-routing/balance-reading'
import type { ChannelRow } from '@/features/smart-routing/channel-overview'
import { toIntlLocale } from '@/i18n/languages'
import {
  ADMIN_PERMISSION_ACTIONS,
  ADMIN_PERMISSION_RESOURCES,
  hasPermission,
} from '@/lib/admin-permissions'
import {
  formatCurrencyFromUSD,
  formatQuotaWithCurrency,
  getCurrencyLabel,
} from '@/lib/currency'
import { formatTimestampToDate } from '@/lib/format'
import { getLobeIcon } from '@/lib/lobe-icon'
import { cn, truncateText } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { getCodexUsage } from '../api'
import {
  CHANNEL_STATUS,
  CHANNEL_STATUS_CONFIG,
  MODEL_FETCHABLE_TYPES,
} from '../constants'
import {
  channelsQueryKeys,
  extractChannelHost,
  formatRelativeTime,
  formatResponseTime,
  getChannelAutoDisableInfo,
  getChannelTypeIcon,
  getChannelTypeLabel,
  handleDeleteChannel,
  handleTestChannel,
  handleToggleChannelStatus,
  handleUpdateChannelBalance,
  isChannelEnabled,
  isMultiKeyChannel,
  parseChannelSettings,
  parseGroupsList,
  parseModelsList,
} from '../lib'
import { parseUpstreamUpdateMeta } from '../lib/upstream-update-utils'
import type { Channel } from '../types'
import { ChannelGroupLink } from './channel-group-links'
import { ChannelItemDetails } from './channel-item-details'
import { useChannelRouting } from './channel-routing-context'
import { useChannels } from './channels-provider'
import {
  CodexUsageDialog,
  type CodexUsageDialogData,
} from './dialogs/codex-usage-dialog'

const SENSITIVE_MASK = '••••'

function selectPrimaryMonitor(entries: ChannelRow[]): ChannelRow | undefined {
  return (
    entries.find(
      (entry) =>
        (entry.health?.channel_users ?? 0) + (entry.health?.probes ?? 0) > 0
    ) ??
    entries.find((entry) => entry.health?.bad || entry.health?.balance_low) ??
    entries[0]
  )
}

function getStatusPillStyle(status: number) {
  if (status === CHANNEL_STATUS.ENABLED) {
    return {
      dot: 'bg-emerald-500',
      pill: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
    }
  }
  if (status === CHANNEL_STATUS.AUTO_DISABLED) {
    return {
      dot: 'bg-amber-500',
      pill: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30',
    }
  }
  return {
    dot: 'bg-muted-foreground/60',
    pill: 'bg-muted/70 text-muted-foreground border-border/70',
  }
}

function ChannelUpstreamUpdatePills(props: { channel: Channel }) {
  const { upstream, setCurrentRow } = useChannels()
  const channel = props.channel
  if (!MODEL_FETCHABLE_TYPES.has(channel.type)) return null

  const meta = parseUpstreamUpdateMeta(channel.settings)
  if (!meta.enabled) return null

  const addCount = meta.pendingAddModels.length
  const removeCount = meta.pendingRemoveModels.length
  if (addCount === 0 && removeCount === 0) return null

  return (
    <span className='inline-flex items-center gap-0.5'>
      {addCount > 0 && (
        <StatusBadge
          label={`+${addCount}`}
          variant='success'
          size='sm'
          copyable={false}
          className='cursor-pointer'
          onClick={(e: React.MouseEvent) => {
            e.stopPropagation()
            setCurrentRow(channel)
            upstream.openModal(
              channel,
              meta.pendingAddModels,
              meta.pendingRemoveModels,
              'add'
            )
          }}
        />
      )}
      {removeCount > 0 && (
        <StatusBadge
          label={`-${removeCount}`}
          variant='danger'
          size='sm'
          copyable={false}
          className='cursor-pointer'
          onClick={(e: React.MouseEvent) => {
            e.stopPropagation()
            setCurrentRow(channel)
            upstream.openModal(
              channel,
              meta.pendingAddModels,
              meta.pendingRemoveModels,
              'remove'
            )
          }}
        />
      )}
    </span>
  )
}

function ChannelHealthColumn(props: {
  channel: Channel
  monitor?: ChannelRow
  locale?: string
}) {
  const { t } = useTranslation()
  const routing = useChannelRouting()
  const { sensitiveVisible } = useChannels()
  const channel = props.channel
  const monitor = props.monitor
  const health = monitor?.health
  const samples = (health?.channel_users ?? 0) + (health?.probes ?? 0)
  const ratePct =
    samples > 0 && typeof health?.rate === 'number'
      ? Math.round(health.rate * 1000) / 10
      : null
  const latencyMs = health?.total_ms ?? health?.ttft ?? null

  const handleOpenProbe = () => {
    if (!routing?.canEditRouting) return
    routing.openChannelProbeConfig({ id: channel.id, name: channel.name })
  }

  let warningText: string | null = null
  if (health?.recovery_pending) {
    warningText = `${t('Awaiting recovery')} ${health.recovery_count ?? 0}/${health.recovery_required ?? 0}`
  } else if (health?.iq_bad || health?.iq_latest_bad) {
    warningText = t('Latest IQ check failed')
  } else if (health?.balance_low) {
    warningText = t('Low balance')
  } else if (health?.slow_bad) {
    warningText = t('Slow first tokens')
  }

  const hasRealtimeMetrics =
    sensitiveVisible && (ratePct !== null || latencyMs !== null)

  if (hasRealtimeMetrics) {
    const rateBad = Boolean(
      health?.rate_bad || (ratePct !== null && ratePct < 95)
    )
    const rateClass = rateBad
      ? 'text-rose-600 dark:text-rose-400'
      : 'text-emerald-600 dark:text-emerald-400'

    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type='button'
              onClick={handleOpenProbe}
              disabled={!routing?.canEditRouting}
              className={cn(
                'flex min-w-0 flex-col items-start gap-0.5 rounded-md px-1.5 py-0.5 text-left tabular-nums transition-colors',
                routing?.canEditRouting &&
                  'hover:bg-muted/60 -mx-1.5 cursor-pointer'
              )}
            />
          }
        >
          <div className='flex flex-wrap items-baseline gap-x-2 gap-y-0.5'>
            {ratePct !== null && (
              <span className={cn('text-sm font-semibold', rateClass)}>
                {ratePct}%
              </span>
            )}
            {latencyMs !== null && (
              <span
                className={cn(
                  'font-mono text-xs',
                  health?.latency_bad
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-muted-foreground'
                )}
              >
                {latencyMs}ms
              </span>
            )}
          </div>
          {warningText ? (
            <span className='inline-flex items-center gap-1 text-[11px] font-medium text-amber-600 dark:text-amber-400'>
              <AlertTriangle className='size-3 shrink-0' />
              <span className='truncate'>{warningText}</span>
            </span>
          ) : (
            <span className='text-muted-foreground text-[11px]'>
              {t('{{count}} samples', { count: samples })}
            </span>
          )}
        </TooltipTrigger>
        <TooltipContent side='top' className='space-y-1 text-xs'>
          <div className='font-medium'>{t('Channel-wide shared health')}</div>
          {samples > 0 && (
            <div className='tabular-nums'>
              {t('Samples')}: {health?.channel_users ?? 0} {t('user')} +{' '}
              {health?.probes ?? 0} {t('probes')}
            </div>
          )}
          {routing?.canEditRouting && (
            <div className='text-muted-foreground text-[11px]'>
              {t('Click to configure channel probing & balance monitoring')}
            </div>
          )}
        </TooltipContent>
      </Tooltip>
    )
  }

  const responseTime = Number(channel.response_time) || 0
  const hasTestTime = Boolean(channel.test_time)
  let latencyClass = 'text-muted-foreground'
  if (responseTime > 0 && responseTime <= 1000) {
    latencyClass = 'text-emerald-600 dark:text-emerald-400'
  } else if (responseTime > 1000 && responseTime <= 2500) {
    latencyClass = 'text-amber-600 dark:text-amber-400'
  } else if (responseTime > 2500) {
    latencyClass = 'text-rose-600 dark:text-rose-400'
  }

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type='button'
            onClick={handleOpenProbe}
            disabled={!routing?.canEditRouting}
            className={cn(
              'flex min-w-0 flex-col items-start gap-0.5 rounded-md px-1.5 py-0.5 text-left tabular-nums transition-colors',
              routing?.canEditRouting &&
                'hover:bg-muted/60 -mx-1.5 cursor-pointer'
            )}
          />
        }
      >
        <span className={cn('text-sm font-medium', latencyClass)}>
          {formatResponseTime(responseTime, t)}
        </span>
        {warningText ? (
          <span className='inline-flex items-center gap-1 text-[11px] font-medium text-amber-600 dark:text-amber-400'>
            <AlertTriangle className='size-3 shrink-0' />
            <span className='truncate'>{warningText}</span>
          </span>
        ) : (
          <span className='text-muted-foreground text-[11px]'>
            {hasTestTime
              ? formatRelativeTime(channel.test_time, props.locale)
              : t('No test record')}
          </span>
        )}
      </TooltipTrigger>
      <TooltipContent side='top' className='space-y-1 text-xs'>
        {hasTestTime ? (
          <div>
            {t('Last Tested')}: {formatTimestampToDate(channel.test_time)}
          </div>
        ) : (
          <div>{t('Not tested')}</div>
        )}
        {routing?.canEditRouting && (
          <div className='text-muted-foreground text-[11px]'>
            {t('Click to configure channel probing & balance monitoring')}
          </div>
        )}
      </TooltipContent>
    </Tooltip>
  )
}

function ChannelFinancialColumn(props: {
  channel: Channel
  monitor?: ChannelRow
  locale?: string
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { sensitiveVisible, openUsageDrawer } = useChannels()
  const [isUpdatingBalance, setIsUpdatingBalance] = useState(false)
  const [codexUsageOpen, setCodexUsageOpen] = useState(false)
  const [codexUsageResponse, setCodexUsageResponse] =
    useState<CodexUsageDialogData | null>(null)

  const channel = props.channel
  const monitor = props.monitor
  const currencyLabel = getCurrencyLabel()
  const suffix = currencyLabel === 'Tokens' ? ' Tokens' : ''
  const usedQuota = Number(channel.used_quota) || 0
  const balance = Number(channel.balance) || 0

  const usedFull =
    formatQuotaWithCurrency(usedQuota, {
      digitsLarge: 2,
      digitsSmall: 4,
      abbreviate: true,
    }) + suffix
  const usedCompact =
    usedFull.length > 9
      ? formatQuotaWithCurrency(usedQuota, {
          compact: true,
          locale: props.locale,
        }) + suffix
      : usedFull

  const hasChannelBalance = Boolean(channel.balance_updated_time || balance)
  const remainingText = hasChannelBalance
    ? formatCurrencyFromUSD(balance, {
        digitsLarge: 2,
        digitsSmall: 4,
        abbreviate: false,
      }) + suffix
    : '—'

  const handleBalanceClick = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation()
    if (isUpdatingBalance) return
    setIsUpdatingBalance(true)
    if (channel.type === 57) {
      try {
        const res = await getCodexUsage(channel.id)
        if (!res.success) {
          throw new Error(res.message || t('Failed to fetch usage'))
        }
        setCodexUsageResponse(res)
        setCodexUsageOpen(true)
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : t('Failed to fetch usage')
        )
      } finally {
        setIsUpdatingBalance(false)
      }
      return
    }
    try {
      await handleUpdateChannelBalance(channel.id, queryClient)
    } finally {
      setIsUpdatingBalance(false)
    }
  }

  let balanceColorClass = 'text-foreground'
  if (monitor?.health?.balance_low) {
    balanceColorClass = 'text-rose-600 dark:text-rose-400'
  } else if (channel.type === 57) {
    balanceColorClass = 'text-primary'
  } else if (!monitor?.balance_source && !hasChannelBalance) {
    balanceColorClass = 'text-muted-foreground'
  }

  let remainingTooltipValue: React.ReactNode = remainingText
  if (!sensitiveVisible) {
    remainingTooltipValue = SENSITIVE_MASK
  } else if (monitor?.balance_source) {
    remainingTooltipValue = <BalanceSummary health={monitor.health} />
  }

  return (
    <>
      <div className='flex min-w-0 flex-col gap-0.5 text-xs tabular-nums'>
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type='button'
                onClick={(e) => {
                  e.stopPropagation()
                  openUsageDrawer({
                    scope: 'channel',
                    channelId: channel.id,
                    channelName: channel.name,
                    lifetimeUsedQuota: usedQuota,
                  })
                }}
                className='hover:text-primary inline-flex w-fit max-w-full cursor-pointer items-baseline gap-1.5 rounded-sm text-left transition-colors'
              />
            }
          >
            <span className='text-muted-foreground shrink-0 text-[11px]'>
              {t('Used')}
            </span>
            <span className='font-semibold whitespace-nowrap'>
              {sensitiveVisible ? usedCompact : SENSITIVE_MASK}
            </span>
          </TooltipTrigger>
          <TooltipContent side='top'>
            <p>
              {t('Used:')} {sensitiveVisible ? usedFull : SENSITIVE_MASK}
            </p>
            <p className='text-muted-foreground text-[11px]'>
              {t('Click to view usage details')}
            </p>
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type='button'
                onClick={handleBalanceClick}
                className='hover:text-primary inline-flex w-fit max-w-full cursor-pointer items-baseline gap-1.5 rounded-sm text-left transition-colors'
              />
            }
          >
            <span className='text-muted-foreground shrink-0 text-[11px]'>
              {t('Balance')}
            </span>
            <span
              className={cn('font-medium whitespace-nowrap', balanceColorClass)}
            >
              {!sensitiveVisible && SENSITIVE_MASK}
              {sensitiveVisible && isUpdatingBalance && t('Updating...')}
              {sensitiveVisible &&
                !isUpdatingBalance &&
                channel.type === 57 &&
                t('Account Info')}
              {sensitiveVisible &&
                !isUpdatingBalance &&
                channel.type !== 57 &&
                (monitor?.balance_source ? (
                  <BalanceSummary health={monitor.health} />
                ) : (
                  remainingText
                ))}
            </span>
          </TooltipTrigger>
          <TooltipContent side='top'>
            {channel.type === 57 ? (
              <p>{t('Click to view Codex usage')}</p>
            ) : (
              <>
                <p>
                  {t('Remaining:')} {remainingTooltipValue}
                </p>
                <p className='text-muted-foreground text-[11px]'>
                  {t('Click to update balance')}
                </p>
              </>
            )}
          </TooltipContent>
        </Tooltip>
      </div>

      <CodexUsageDialog
        open={codexUsageOpen}
        onOpenChange={setCodexUsageOpen}
        channelName={channel.name}
        channelId={channel.id}
        channelDisplayName={sensitiveVisible ? undefined : SENSITIVE_MASK}
        channelDisplayId={sensitiveVisible ? undefined : SENSITIVE_MASK}
        response={codexUsageResponse}
        onRefresh={async () => {
          if (isUpdatingBalance) return
          setIsUpdatingBalance(true)
          try {
            const res = await getCodexUsage(channel.id)
            if (!res.success) {
              throw new Error(res.message || t('Failed to fetch usage'))
            }
            setCodexUsageResponse(res)
          } catch (error) {
            toast.error(
              error instanceof Error
                ? error.message
                : t('Failed to fetch usage')
            )
          } finally {
            setIsUpdatingBalance(false)
          }
        }}
        isRefreshing={isUpdatingBalance}
      />
    </>
  )
}

export interface ChannelItemRowProps {
  channel: Channel
  batchMode: boolean
  selected: boolean
  onToggleSelect: (channelId: number, selected: boolean) => void
}

export function ChannelItemRow(props: ChannelItemRowProps) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const {
    setOpen,
    setCurrentRow,
    openUsageDrawer,
    sensitiveVisible,
    upstream,
  } = useChannels()
  const routing = useChannelRouting()
  const currentUser = useAuthStore((s) => s.auth.user)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
  const [isTesting, setIsTesting] = useState(false)
  const [isTogglingStatus, setIsTogglingStatus] = useState(false)
  const detailsId = useId()

  const channel = props.channel
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const isEnabled = isChannelEnabled(channel)
  const isMultiKey = isMultiKeyChannel(channel)
  const canEditSensitive = hasPermission(
    currentUser,
    ADMIN_PERMISSION_RESOURCES.CHANNEL,
    ADMIN_PERMISSION_ACTIONS.SENSITIVE_WRITE
  )

  const routingEntries = routing?.byChannelId.get(channel.id) ?? []
  const monitor = selectPrimaryMonitor(routingEntries)
  const hasRoutingWarning = Boolean(
    monitor?.health?.bad ||
    monitor?.health?.balance_low ||
    monitor?.health?.recovery_pending ||
    channel.status === CHANNEL_STATUS.AUTO_DISABLED
  )

  const statusConfig =
    CHANNEL_STATUS_CONFIG[
      channel.status as keyof typeof CHANNEL_STATUS_CONFIG
    ] || CHANNEL_STATUS_CONFIG[0]
  const statusPillStyle = getStatusPillStyle(channel.status)
  const autoDisableInfo =
    channel.status === CHANNEL_STATUS.AUTO_DISABLED
      ? getChannelAutoDisableInfo(channel.other_info)
      : null

  const keySize = channel.channel_info?.multi_key_size ?? 0
  const disabledKeyCount = channel.channel_info?.multi_key_status_list
    ? Object.keys(channel.channel_info.multi_key_status_list).length
    : 0
  const enabledKeyCount = Math.max(0, keySize - disabledKeyCount)
  const statusLabel =
    isMultiKey && keySize > 0
      ? `${t(statusConfig.label)} ${enabledKeyCount}/${keySize}`
      : t(statusConfig.label)

  const multiKeyMode = channel.channel_info?.multi_key_mode ?? 'random'
  const MultiKeyIcon = multiKeyMode === 'random' ? Shuffle : ListOrdered
  const settings = parseChannelSettings(channel.setting)
  const isPassThrough = settings.pass_through_body_enabled === true
  const hasParamOverride = Boolean(channel.param_override?.trim())
  const host = extractChannelHost(channel.base_url)
  const typeLabel = t(getChannelTypeLabel(channel.type))
  const groups = parseGroupsList(channel.group)
  const modelCount = parseModelsList(channel.models).length

  const handleDirectTest = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation()
    setIsTesting(true)
    try {
      await handleTestChannel(channel.id, { channelName: channel.name }, () => {
        void queryClient.invalidateQueries({
          queryKey: channelsQueryKeys.lists(),
        })
      })
    } finally {
      setIsTesting(false)
    }
  }

  const handleToggleStatus = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation()
    setIsTogglingStatus(true)
    try {
      await handleToggleChannelStatus(channel.id, channel.status, queryClient)
    } finally {
      setIsTogglingStatus(false)
    }
  }

  let statusActionIcon = <Power className='size-4' />
  if (isTogglingStatus) {
    statusActionIcon = <Loader2 className='size-4 animate-spin' />
  } else if (isEnabled) {
    statusActionIcon = <PowerOff className='size-4' />
  }

  const statusPill = (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap',
        statusPillStyle.pill
      )}
    >
      <span className={cn('size-1.5 rounded-full', statusPillStyle.dot)} />
      {statusLabel}
    </span>
  )

  return (
    <article
      data-state={props.selected ? 'selected' : undefined}
      className={cn(
        'transition-colors',
        !isEnabled && 'bg-muted/15 opacity-80',
        props.selected && 'bg-primary/5',
        hasRoutingWarning &&
          isEnabled &&
          'shadow-[inset_3px_0_0_var(--color-amber-500)]',
        channel.status === CHANNEL_STATUS.AUTO_DISABLED &&
          'shadow-[inset_3px_0_0_var(--color-rose-500)]'
      )}
    >
      <div
        className={cn(
          'hover:bg-muted/20 grid grid-cols-1 items-center gap-x-4 gap-y-2.5 px-4 py-3 transition-colors sm:px-5',
          props.batchMode
            ? 'lg:grid-cols-[20px_minmax(240px,1.75fr)_minmax(180px,1.2fr)_minmax(145px,0.95fr)_minmax(155px,1fr)_196px]'
            : 'lg:grid-cols-[minmax(240px,1.75fr)_minmax(180px,1.2fr)_minmax(145px,0.95fr)_minmax(155px,1fr)_196px]'
        )}
      >
        {props.batchMode && (
          <div className='flex items-center'>
            <Checkbox
              checked={props.selected}
              onCheckedChange={(value) =>
                props.onToggleSelect(channel.id, Boolean(value))
              }
              aria-label={t('Select row')}
            />
          </div>
        )}

        {/* Col 1: Identity & Upstream */}
        <div className='flex min-w-0 items-center gap-3'>
          <span
            aria-hidden
            className='bg-muted/45 border-border/70 grid size-9 shrink-0 place-items-center rounded-lg border'
          >
            {getLobeIcon(`${getChannelTypeIcon(channel.type)}.Color`, 20)}
          </span>

          <div className='min-w-0 flex-1 space-y-1'>
            <div className='flex min-w-0 flex-wrap items-center gap-1.5'>
              <span
                className='max-w-full truncate text-sm font-semibold tracking-tight'
                title={sensitiveVisible ? channel.name : undefined}
              >
                {sensitiveVisible ? channel.name : SENSITIVE_MASK}
              </span>

              {autoDisableInfo && sensitiveVisible ? (
                <Tooltip>
                  <TooltipTrigger render={<span className='inline-flex' />}>
                    {statusPill}
                  </TooltipTrigger>
                  <TooltipContent
                    side='top'
                    className='max-w-xs space-y-1 text-xs'
                  >
                    {autoDisableInfo.reason && (
                      <div>
                        {t('Reason:')} {autoDisableInfo.reason}
                      </div>
                    )}
                    {autoDisableInfo.time > 0 && (
                      <div>
                        {t('Time:')}{' '}
                        {formatTimestampToDate(autoDisableInfo.time)}
                      </div>
                    )}
                  </TooltipContent>
                </Tooltip>
              ) : (
                statusPill
              )}

              {isMultiKey && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <span className='border-border bg-muted/70 text-primary inline-flex size-5 shrink-0 items-center justify-center rounded border' />
                    }
                  >
                    <MultiKeyIcon className='size-3' />
                  </TooltipTrigger>
                  <TooltipContent side='top'>
                    {multiKeyMode === 'random'
                      ? t('Multi-key: Random rotation')
                      : t('Multi-key: Polling rotation')}
                  </TooltipContent>
                </Tooltip>
              )}

              {isPassThrough && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <AlertTriangle className='size-3.5 shrink-0 text-amber-500' />
                    }
                  />
                  <TooltipContent side='top'>
                    {t(
                      'Request body pass-through is enabled. The request body will be sent directly to the upstream without any conversion.'
                    )}
                  </TooltipContent>
                </Tooltip>
              )}

              {hasParamOverride && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <SlidersHorizontal className='text-info size-3.5 shrink-0' />
                    }
                  />
                  <TooltipContent side='top'>
                    {t('Override request parameters')}
                  </TooltipContent>
                </Tooltip>
              )}

              <ChannelUpstreamUpdatePills channel={channel} />
            </div>

            <div className='text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs'>
              <span className='shrink-0 font-mono tabular-nums'>
                #{sensitiveVisible ? channel.id : SENSITIVE_MASK}
              </span>
              <span className='shrink-0'>{typeLabel}</span>
              {host && (
                <span
                  className='min-w-0 truncate font-mono text-[11px]'
                  title={
                    sensitiveVisible ? (channel.base_url ?? host) : undefined
                  }
                >
                  · {sensitiveVisible ? host : SENSITIVE_MASK}
                </span>
              )}
              {sensitiveVisible && channel.remark?.trim() && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <span className='min-w-0 truncate text-[11px] opacity-80' />
                    }
                  >
                    · {truncateText(channel.remark.trim(), 28)}
                  </TooltipTrigger>
                  <TooltipContent side='bottom' className='max-w-xs'>
                    {channel.remark.trim()}
                  </TooltipContent>
                </Tooltip>
              )}
            </div>
          </div>
        </div>

        {/* Col 2: Groups & Models */}
        <div className='flex min-w-0 flex-col gap-1.5'>
          <div className='flex min-w-0 flex-wrap items-center gap-1'>
            {groups.slice(0, 2).map((group) => (
              <ChannelGroupLink key={group} group={group} />
            ))}
            {groups.length === 0 && (
              <span className='text-muted-foreground text-xs'>
                {t('No group')}
              </span>
            )}
            {groups.length > 2 && (
              <button
                type='button'
                onClick={() => setDetailsOpen((prev) => !prev)}
                className='text-primary hover:bg-primary/10 shrink-0 cursor-pointer rounded px-1.5 py-0.5 text-xs font-medium transition-colors'
              >
                +{groups.length - 2}
              </button>
            )}
          </div>

          <div className='text-muted-foreground flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs tabular-nums'>
            <button
              type='button'
              onClick={() => setDetailsOpen((prev) => !prev)}
              aria-expanded={detailsOpen}
              aria-controls={detailsOpen ? detailsId : undefined}
              className='hover:text-primary inline-flex cursor-pointer items-center gap-1 transition-colors hover:underline'
            >
              <Package className='size-3.5 shrink-0' />
              <span>{t('{{count}} models', { count: modelCount })}</span>
            </button>

            {sensitiveVisible && monitor?.cost != null && (
              <span
                className='font-mono text-[11px]'
                title={t('Cost multiplier')}
              >
                {t('Cost')} ×{monitor.cost}
              </span>
            )}
          </div>
        </div>

        {/* Col 3: Realtime Health / Last Test */}
        <div className='min-w-0'>
          <ChannelHealthColumn
            channel={channel}
            monitor={monitor}
            locale={locale}
          />
        </div>

        {/* Col 4: Used & Balance */}
        <div className='min-w-0'>
          <ChannelFinancialColumn
            channel={channel}
            monitor={monitor}
            locale={locale}
          />
        </div>

        {/* Col 5: Actions */}
        <div className='flex items-center justify-end gap-1'>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type='button'
                  variant='ghost'
                  size='icon-sm'
                  onClick={(e) => {
                    e.stopPropagation()
                    setCurrentRow(channel)
                    setOpen('update-channel')
                  }}
                  aria-label={t('Edit')}
                />
              }
            >
              <Pencil className='size-4' />
            </TooltipTrigger>
            <TooltipContent>{t('Edit')}</TooltipContent>
          </Tooltip>

          {routing?.canEditRouting && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type='button'
                    variant='ghost'
                    size='icon-sm'
                    onClick={(e) => {
                      e.stopPropagation()
                      routing.openChannelProbeConfig({
                        id: channel.id,
                        name: channel.name,
                      })
                    }}
                    aria-label={t('Channel Probe, IQ & Cost Settings')}
                  />
                }
              >
                <Radar className='text-primary size-4' />
              </TooltipTrigger>
              <TooltipContent>
                {t('Channel Probe, IQ & Cost Settings')}
              </TooltipContent>
            </Tooltip>
          )}

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type='button'
                  variant='ghost'
                  size='icon-sm'
                  onClick={handleDirectTest}
                  disabled={isTesting}
                  aria-label={t('Test Connection')}
                />
              }
            >
              {isTesting ? (
                <Loader2 className='size-4 animate-spin' />
              ) : (
                <Gauge className='size-4' />
              )}
            </TooltipTrigger>
            <TooltipContent>{t('Test Connection')}</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type='button'
                  variant='ghost'
                  size='icon-sm'
                  onClick={handleToggleStatus}
                  disabled={isTogglingStatus}
                  aria-label={isEnabled ? t('Disable') : t('Enable')}
                  className={
                    isEnabled
                      ? 'text-destructive hover:text-destructive'
                      : 'text-success hover:text-success'
                  }
                />
              }
            >
              {statusActionIcon}
            </TooltipTrigger>
            <TooltipContent>
              {isEnabled ? t('Disable') : t('Enable')}
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type='button'
                  variant='ghost'
                  size='icon-sm'
                  aria-expanded={detailsOpen}
                  aria-controls={detailsOpen ? detailsId : undefined}
                  aria-label={
                    detailsOpen ? t('Collapse') : t('Channel details')
                  }
                  onClick={() => setDetailsOpen((prev) => !prev)}
                />
              }
            >
              <ChevronDown
                className={cn(
                  'size-4 transition-transform duration-150',
                  detailsOpen && 'rotate-180'
                )}
              />
            </TooltipTrigger>
            <TooltipContent>
              {detailsOpen ? t('Collapse') : t('Channel details')}
            </TooltipContent>
          </Tooltip>

          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type='button'
                  variant='ghost'
                  size='icon-sm'
                  aria-label={t('Open menu')}
                />
              }
            >
              <MoreHorizontal className='size-4' />
            </DropdownMenuTrigger>
            <DropdownMenuContent align='end' className='w-48'>
              <DropdownMenuItem
                onClick={() => {
                  setCurrentRow(channel)
                  setOpen('balance-query')
                }}
              >
                {t('Query Balance')}
                <DropdownMenuShortcut>
                  <DollarSign className='size-4' />
                </DropdownMenuShortcut>
              </DropdownMenuItem>

              <DropdownMenuItem
                onClick={() => {
                  openUsageDrawer({
                    scope: 'channel',
                    channelId: channel.id,
                    channelName: channel.name,
                    lifetimeUsedQuota: channel.used_quota,
                  })
                }}
              >
                {t('Usage Statistics')}
                <DropdownMenuShortcut>
                  <BarChart3 className='size-4' />
                </DropdownMenuShortcut>
              </DropdownMenuItem>

              <DropdownMenuItem
                onClick={() => {
                  setCurrentRow(channel)
                  setOpen('fetch-models')
                }}
              >
                {t('Fetch Models')}
                <DropdownMenuShortcut>
                  <Download className='size-4' />
                </DropdownMenuShortcut>
              </DropdownMenuItem>

              {MODEL_FETCHABLE_TYPES.has(channel.type) && (
                <DropdownMenuItem
                  onClick={() => {
                    const meta = parseUpstreamUpdateMeta(channel.settings)
                    if (
                      meta.pendingAddModels.length > 0 ||
                      meta.pendingRemoveModels.length > 0
                    ) {
                      upstream.openModal(
                        channel,
                        meta.pendingAddModels,
                        meta.pendingRemoveModels,
                        meta.pendingAddModels.length > 0 ? 'add' : 'remove'
                      )
                    } else {
                      void upstream.detectChannelUpdates(channel)
                    }
                  }}
                >
                  {t('Upstream Updates')}
                  <DropdownMenuShortcut>
                    <RefreshCw className='size-4' />
                  </DropdownMenuShortcut>
                </DropdownMenuItem>
              )}

              {channel.type === 4 && (
                <DropdownMenuItem
                  onClick={() => {
                    setCurrentRow(channel)
                    setOpen('ollama-models')
                  }}
                >
                  {t('Manage Ollama Models')}
                  <DropdownMenuShortcut>
                    <Boxes className='size-4' />
                  </DropdownMenuShortcut>
                </DropdownMenuItem>
              )}

              <DropdownMenuSeparator />

              <DropdownMenuItem
                disabled={!canEditSensitive}
                onClick={() => {
                  if (!canEditSensitive) return
                  setCurrentRow(channel)
                  setOpen('copy-channel')
                }}
              >
                {t('Copy Channel')}
                <DropdownMenuShortcut>
                  <Copy className='size-4' />
                </DropdownMenuShortcut>
              </DropdownMenuItem>

              {isMultiKey && (
                <DropdownMenuItem
                  onClick={() => {
                    setCurrentRow(channel)
                    setOpen('multi-key-manage')
                  }}
                >
                  {t('Manage Keys')}
                  <DropdownMenuShortcut>
                    <Key className='size-4' />
                  </DropdownMenuShortcut>
                </DropdownMenuItem>
              )}

              <DropdownMenuSeparator />

              <DropdownMenuItem
                disabled={!canEditSensitive}
                onSelect={(e) => {
                  e.preventDefault()
                  if (!canEditSensitive) return
                  setDeleteConfirmOpen(true)
                }}
                className='text-destructive focus:text-destructive'
              >
                {t('Delete')}
                <DropdownMenuShortcut>
                  <Trash2 className='size-4' />
                </DropdownMenuShortcut>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {detailsOpen && (
        <div id={detailsId}>
          <ChannelItemDetails channel={channel} />
        </div>
      )}

      <ConfirmDialog
        open={deleteConfirmOpen}
        onOpenChange={setDeleteConfirmOpen}
        title={t('Delete Channel')}
        desc={t(
          'Are you sure you want to delete channel "{{name}}"? This action cannot be undone.',
          { name: channel.name }
        )}
        confirmText={t('Delete')}
        destructive
        handleConfirm={() => {
          if (!canEditSensitive) return
          void handleDeleteChannel(channel.id, queryClient)
          setDeleteConfirmOpen(false)
        }}
      />
    </article>
  )
}
