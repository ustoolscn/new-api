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
import { Activity, Settings2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { BalanceReading } from '@/features/smart-routing/balance-reading'
import {
  quotaAmount,
  type ChannelRow,
} from '@/features/smart-routing/channel-overview'
import { hasPermission } from '@/lib/admin-permissions'
import { formatTimestampToDate } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import {
  handleUpdateChannelField,
  parseGroupsList,
  parseModelsList,
} from '../lib'
import type { Channel } from '../types'
import { ChannelGroupLink } from './channel-group-links'
import { useChannelRouting } from './channel-routing-context'
import { useChannels } from './channels-provider'
import { NumericSpinnerInput } from './numeric-spinner-input'

const INITIAL_VISIBLE_MODELS = 24
const SENSITIVE_MASK = '••••'

function getRouteStatusMeta(row: ChannelRow, t: (key: string) => string) {
  const health = row.health
  if (!row.enabled) {
    return {
      label: t('Disabled'),
      dotClass: 'bg-muted-foreground/60',
      badgeClass: 'border-border/70 bg-muted/50 text-muted-foreground',
    }
  }
  if (health?.recovery_pending) {
    return {
      label: `${t('Awaiting recovery')} ${health.recovery_count ?? 0}/${health.recovery_required ?? 0}`,
      dotClass: 'bg-amber-500',
      badgeClass:
        'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300',
    }
  }
  if (health?.bad || health?.pending_models) {
    return {
      label: t('Warning'),
      dotClass: 'bg-rose-500',
      badgeClass:
        'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300',
    }
  }
  if (row.auto) {
    return {
      label: t('Auto'),
      dotClass: 'bg-emerald-500',
      badgeClass:
        'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    }
  }
  return {
    label: row.managed ? t('Monitored') : t('Passive only'),
    dotClass: 'bg-sky-500',
    badgeClass:
      'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  }
}

export function ChannelItemDetails(props: { channel: Channel }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { sensitiveVisible } = useChannels()
  const routing = useChannelRouting()
  const canWrite = useAuthStore((s) =>
    hasPermission(s.auth.user, 'channel', 'write')
  )
  const [showAllModels, setShowAllModels] = useState(false)

  const channel = props.channel
  const models = parseModelsList(channel.models)
  const boundGroups = parseGroupsList(channel.group)
  const routingEntries = routing?.byChannelId.get(channel.id) ?? []
  const primaryMonitor = routingEntries[0]
  const entryByGroup = new Map(
    routingEntries.map((entry) => [entry.group, entry])
  )
  const allGroups = [
    ...new Set([...boundGroups, ...routingEntries.map((entry) => entry.group)]),
  ]
  const visibleModels = showAllModels
    ? models
    : models.slice(0, INITIAL_VISIBLE_MODELS)
  const remainingModelCount = Math.max(0, models.length - visibleModels.length)

  return (
    <div className='bg-muted/20 border-border/60 space-y-4 border-t px-4 py-3.5 sm:px-5'>
      {/* Basic config & metadata grid */}
      <dl className='grid grid-cols-2 gap-x-4 gap-y-3 text-xs sm:grid-cols-3 lg:grid-cols-6'>
        <div className='min-w-0'>
          <dt className='text-muted-foreground mb-1'>{t('Priority')}</dt>
          <dd className='flex min-h-7 items-center font-medium tabular-nums'>
            {canWrite ? (
              <NumericSpinnerInput
                value={channel.priority ?? 0}
                onChange={(value) => {
                  void handleUpdateChannelField(
                    channel.id,
                    'priority',
                    value,
                    queryClient
                  )
                }}
                min={-999}
              />
            ) : (
              (channel.priority ?? 0)
            )}
          </dd>
        </div>

        <div className='min-w-0'>
          <dt className='text-muted-foreground mb-1'>{t('Weight')}</dt>
          <dd className='flex min-h-7 items-center font-medium tabular-nums'>
            {canWrite ? (
              <NumericSpinnerInput
                value={channel.weight ?? 0}
                onChange={(value) => {
                  void handleUpdateChannelField(
                    channel.id,
                    'weight',
                    value,
                    queryClient
                  )
                }}
                min={0}
              />
            ) : (
              (channel.weight ?? 0)
            )}
          </dd>
        </div>

        <div className='min-w-0'>
          <dt className='text-muted-foreground mb-1'>{t('Test Model')}</dt>
          <dd className='flex min-h-7 items-center font-mono text-[11px] [overflow-wrap:anywhere]'>
            {channel.test_model?.trim() || '—'}
          </dd>
        </div>

        <div className='min-w-0'>
          <dt className='text-muted-foreground mb-1'>{t('Created At')}</dt>
          <dd className='flex min-h-7 items-center font-medium tabular-nums'>
            {channel.created_time
              ? formatTimestampToDate(channel.created_time)
              : '—'}
          </dd>
        </div>

        <div className='min-w-0'>
          <dt className='text-muted-foreground mb-1'>{t('Cost multiplier')}</dt>
          <dd className='flex min-h-7 items-center font-mono font-medium tabular-nums'>
            {!sensitiveVisible && SENSITIVE_MASK}
            {sensitiveVisible &&
              (primaryMonitor?.cost != null ? `×${primaryMonitor.cost}` : '—')}
          </dd>
        </div>

        <div className='min-w-0'>
          <dt className='text-muted-foreground mb-1'>{t('Shared balance')}</dt>
          <dd className='flex min-h-7 items-center font-medium [overflow-wrap:anywhere]'>
            {!sensitiveVisible && SENSITIVE_MASK}
            {sensitiveVisible &&
              (primaryMonitor?.balance_source ? (
                <BalanceReading health={primaryMonitor.health} />
              ) : (
                <span className='text-muted-foreground'>—</span>
              ))}
          </dd>
        </div>

        {channel.base_url?.trim() && (
          <div className='col-span-2 min-w-0 sm:col-span-3'>
            <dt className='text-muted-foreground mb-1'>{t('Base URL')}</dt>
            <dd className='font-mono text-[11px] [overflow-wrap:anywhere]'>
              {sensitiveVisible ? channel.base_url.trim() : SENSITIVE_MASK}
            </dd>
          </div>
        )}

        {channel.remark?.trim() && (
          <div className='col-span-2 min-w-0 sm:col-span-3'>
            <dt className='text-muted-foreground mb-1'>{t('Remark')}</dt>
            <dd className='[overflow-wrap:anywhere] whitespace-pre-wrap'>
              {sensitiveVisible ? channel.remark.trim() : SENSITIVE_MASK}
            </dd>
          </div>
        )}
      </dl>

      {/* Supported models */}
      <div className='space-y-1.5'>
        <div className='flex items-center justify-between gap-2 text-xs'>
          <span className='text-muted-foreground font-medium'>
            {t('Models')} ({models.length})
          </span>
          {models.length > INITIAL_VISIBLE_MODELS && (
            <Button
              type='button'
              variant='ghost'
              size='sm'
              onClick={() => setShowAllModels((prev) => !prev)}
            >
              {showAllModels
                ? t('Collapse')
                : t('Show all {{count}} models', { count: models.length })}
            </Button>
          )}
        </div>
        {models.length > 0 ? (
          <div className='flex flex-wrap gap-1'>
            {visibleModels.map((model) => (
              <StatusBadge
                key={model}
                label={model}
                autoColor={model}
                size='sm'
                className='font-mono'
              />
            ))}
            {remainingModelCount > 0 && (
              <button
                type='button'
                onClick={() => setShowAllModels(true)}
                className='text-primary hover:bg-primary/10 inline-flex cursor-pointer items-center rounded-md px-2 py-0.5 text-xs font-medium transition-colors'
              >
                +{remainingModelCount}
              </button>
            )}
          </div>
        ) : (
          <p className='text-muted-foreground text-xs'>—</p>
        )}
      </div>

      {/* Per-group routing & profit breakdown */}
      {routing?.canViewRouting && sensitiveVisible && allGroups.length > 0 && (
        <div className='space-y-2'>
          <div className='flex items-center gap-1.5 text-xs font-medium'>
            <Activity className='text-primary size-3.5' />
            <span>{t('Per-group routing & profit breakdown')}</span>
            <span className='text-muted-foreground font-normal'>
              ({allGroups.length})
            </span>
          </div>

          <div className='border-border/70 bg-background/70 overflow-x-auto rounded-lg border'>
            <div className='min-w-[720px]'>
              <div className='bg-muted/35 text-muted-foreground grid grid-cols-[minmax(120px,1.2fr)_minmax(140px,1.4fr)_100px_84px_124px_92px_104px_88px] items-center gap-2 border-b px-3 py-1.5 text-[11px] font-medium whitespace-nowrap'>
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
                  const visual = entry ? getRouteStatusMeta(entry, t) : null
                  const profit = entry?.today_profit
                  const isNegative = profit != null && profit < 0

                  return (
                    <div
                      key={groupName}
                      className='hover:bg-muted/20 grid grid-cols-[minmax(120px,1.2fr)_minmax(140px,1.4fr)_100px_84px_124px_92px_104px_88px] items-center gap-2 px-3 py-2 text-xs tabular-nums transition-colors'
                    >
                      <div className='flex min-w-0 items-center gap-1.5'>
                        <ChannelGroupLink group={groupName} />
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
                        {entry ? (entry.health?.users ?? 0) : '—'}
                      </div>

                      <div className='text-right font-mono text-[11px]'>
                        {quotaAmount(entry?.today_billed)}
                      </div>

                      <div className='text-muted-foreground text-right font-mono text-[11px]'>
                        {quotaAmount(entry?.today_cost)}
                      </div>

                      <div
                        className={cn(
                          'text-right font-mono text-xs font-semibold',
                          isNegative
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-emerald-600 dark:text-emerald-400',
                          profit == null && 'text-muted-foreground font-normal'
                        )}
                      >
                        {quotaAmount(profit, true)}
                      </div>

                      <div className='flex items-center justify-end'>
                        {routing.canEditRouting ? (
                          <Button
                            type='button'
                            variant='outline'
                            size='sm'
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
                            <Settings2 data-icon='inline-start' />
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
        </div>
      )}
    </div>
  )
}
