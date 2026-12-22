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
  ChevronDown,
  ChevronRight,
  Edit,
  FolderOpen,
  MoreHorizontal,
  Package,
  Pencil,
  Power,
  PowerOff,
  Tag,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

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
import { toIntlLocale } from '@/i18n/languages'
import { hasPermission } from '@/lib/admin-permissions'
import { formatQuotaWithCurrency, getCurrencyLabel } from '@/lib/currency'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { CHANNEL_STATUS } from '../constants'
import {
  handleDisableTagChannels,
  handleEnableTagChannels,
  type ChannelTagGroup,
} from '../lib'
import { ChannelGroupLink } from './channel-group-links'
import { ChannelItemRow } from './channel-item-row'
import { useChannelRouting } from './channel-routing-context'
import { useChannels } from './channels-provider'

const SENSITIVE_MASK = '••••'

export interface ChannelTagGroupCardProps {
  group: ChannelTagGroup
  expanded: boolean
  onToggleExpand: () => void
  batchMode: boolean
  selectedIds: Set<number>
  onToggleSelectChannel: (channelId: number, selected: boolean) => void
  onToggleSelectGroup: (channelIds: number[], selected: boolean) => void
}

export function ChannelTagGroupCard(props: ChannelTagGroupCardProps) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const {
    setOpen,
    setCurrentTag,
    openBatchSetTag,
    openUsageDrawer,
    sensitiveVisible,
  } = useChannels()
  const routing = useChannelRouting()
  const canWrite = useAuthStore((s) =>
    hasPermission(s.auth.user, 'channel', 'write')
  )

  const group = props.group
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const totalCount = group.channels.length
  const channelIds = group.channels.map((channel) => channel.id)

  const selectedCount = channelIds.filter((id) =>
    props.selectedIds.has(id)
  ).length
  const allSelected = totalCount > 0 && selectedCount === totalCount
  const someSelected = selectedCount > 0 && !allSelected

  // Aggregate abnormal channels (auto-disabled, routing bad, low balance, pending recovery)
  const alertChannelNames: string[] = []
  for (const channel of group.channels) {
    const entries = routing?.byChannelId.get(channel.id) ?? []
    const hasRoutingAlert = entries.some(
      (entry) =>
        entry.health?.bad ||
        entry.health?.balance_low ||
        entry.health?.recovery_pending
    )
    if (channel.status === CHANNEL_STATUS.AUTO_DISABLED || hasRoutingAlert) {
      alertChannelNames.push(channel.name)
    }
  }

  const currencyLabel = getCurrencyLabel()
  const suffix = currencyLabel === 'Tokens' ? ' Tokens' : ''
  const usedFull =
    formatQuotaWithCurrency(group.usedQuota, {
      digitsLarge: 2,
      digitsSmall: 4,
      abbreviate: true,
    }) + suffix
  const usedCompact =
    usedFull.length > 9
      ? formatQuotaWithCurrency(group.usedQuota, {
          compact: true,
          locale,
        }) + suffix
      : usedFull

  let statusDotClass = 'bg-muted-foreground/60'
  let statusPillClass = 'border-border/70 bg-muted/60 text-muted-foreground'
  let statusSummary = t('{{count}} disabled', { count: totalCount })

  if (group.enabledCount === totalCount && totalCount > 0) {
    statusDotClass = 'bg-emerald-500'
    statusPillClass =
      'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
    statusSummary = t('{{enabled}}/{{total}} active', {
      enabled: group.enabledCount,
      total: totalCount,
    })
  } else if (group.enabledCount > 0) {
    statusDotClass = 'bg-amber-500'
    statusPillClass =
      'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
    statusSummary = t('{{enabled}}/{{total}} active', {
      enabled: group.enabledCount,
      total: totalCount,
    })
  }

  let displayTitle = t('Untagged')
  if (!group.isUntagged) {
    displayTitle = sensitiveVisible
      ? (group.tag ?? t('Untagged'))
      : SENSITIVE_MASK
  }

  const visibleRouteGroups = group.groups.slice(0, 3)
  const extraRouteGroupCount = Math.max(0, group.groups.length - 3)

  let groupActionsNode: React.ReactNode = null
  if (!group.isUntagged && group.tag) {
    groupActionsNode = (
      <>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type='button'
                variant='ghost'
                size='icon-sm'
                onClick={(e) => {
                  e.stopPropagation()
                  setCurrentTag(group.tag)
                  setOpen('edit-tag')
                }}
                aria-label={t('Edit Tag')}
              />
            }
          >
            <Edit className='size-4' />
          </TooltipTrigger>
          <TooltipContent>{t('Edit Tag')}</TooltipContent>
        </Tooltip>

        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                type='button'
                variant='ghost'
                size='icon-sm'
                onClick={(e) => e.stopPropagation()}
                aria-label={t('Open menu')}
              />
            }
          >
            <MoreHorizontal className='size-4' />
          </DropdownMenuTrigger>
          <DropdownMenuContent align='end' className='w-44'>
            <DropdownMenuItem
              onClick={() => {
                openUsageDrawer({
                  scope: 'tag',
                  tag: group.tag ?? undefined,
                  channelCount: totalCount,
                  lifetimeUsedQuota: group.usedQuota,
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
                setCurrentTag(group.tag)
                setOpen('tag-batch-edit')
              }}
            >
              {t('Batch Edit')}
              <DropdownMenuShortcut>
                <Pencil className='size-4' />
              </DropdownMenuShortcut>
            </DropdownMenuItem>

            <DropdownMenuSeparator />

            <DropdownMenuItem
              onClick={() => {
                if (group.tag) {
                  void handleEnableTagChannels(group.tag, queryClient)
                }
              }}
            >
              {t('Enable All')}
              <DropdownMenuShortcut>
                <Power className='size-4' />
              </DropdownMenuShortcut>
            </DropdownMenuItem>

            <DropdownMenuItem
              onClick={() => {
                if (group.tag) {
                  void handleDisableTagChannels(group.tag, queryClient)
                }
              }}
            >
              {t('Disable All')}
              <DropdownMenuShortcut>
                <PowerOff className='size-4' />
              </DropdownMenuShortcut>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </>
    )
  } else if (canWrite) {
    groupActionsNode = (
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type='button'
              variant='ghost'
              size='icon-sm'
              onClick={(e) => {
                e.stopPropagation()
                openBatchSetTag(channelIds)
              }}
              aria-label={t('Assign tag to untagged channels')}
            />
          }
        >
          <Tag className='size-4' />
        </TooltipTrigger>
        <TooltipContent>{t('Assign tag to untagged channels')}</TooltipContent>
      </Tooltip>
    )
  }

  return (
    <section
      data-hairline-surface=''
      className={cn(
        'border-border/70 bg-card/75 overflow-hidden rounded-xl border transition-colors',
        group.isUntagged && 'border-dashed'
      )}
    >
      {/* Tag Group Header */}
      <div
        className={cn(
          'flex flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-2.5 sm:px-4',
          props.expanded && 'bg-muted/25 border-border/60 border-b'
        )}
      >
        {props.batchMode && (
          <Checkbox
            checked={allSelected}
            indeterminate={someSelected}
            onCheckedChange={(checked) =>
              props.onToggleSelectGroup(channelIds, Boolean(checked))
            }
            aria-label={t('Select all')}
          />
        )}

        {/* Clickable expand trigger + Tag Identity */}
        <button
          type='button'
          onClick={props.onToggleExpand}
          aria-expanded={props.expanded}
          className='hover:text-primary focus-visible:ring-ring flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-md py-0.5 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none'
        >
          {props.expanded ? (
            <ChevronDown className='text-muted-foreground size-4 shrink-0' />
          ) : (
            <ChevronRight className='text-muted-foreground size-4 shrink-0' />
          )}

          <span
            aria-hidden
            className={cn(
              'grid size-7 shrink-0 place-items-center rounded-lg border',
              group.isUntagged
                ? 'border-border/80 bg-muted/40 text-muted-foreground border-dashed'
                : 'border-primary/20 bg-primary/10 text-primary'
            )}
          >
            {group.isUntagged ? (
              <FolderOpen className='size-3.5' />
            ) : (
              <Tag className='size-3.5' />
            )}
          </span>

          <span className='min-w-0 truncate text-sm font-semibold tracking-tight'>
            {displayTitle}
          </span>

          <span
            className={cn(
              'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap tabular-nums',
              statusPillClass
            )}
          >
            <span className={cn('size-1.5 rounded-full', statusDotClass)} />
            {statusSummary}
          </span>

          {alertChannelNames.length > 0 && sensitiveVisible && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <span
                    onClick={(e) => e.stopPropagation()}
                    className='inline-flex shrink-0 items-center gap-1 rounded-full border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[11px] font-medium whitespace-nowrap text-rose-600 tabular-nums dark:text-rose-400'
                  />
                }
              >
                <AlertTriangle className='size-3 shrink-0' />
                <span>
                  {t('{{count}} alerts', { count: alertChannelNames.length })}
                </span>
              </TooltipTrigger>
              <TooltipContent side='top' className='max-w-xs space-y-1 text-xs'>
                <div className='font-medium'>
                  {t('Channels needing attention')}
                </div>
                <div className='text-muted-foreground'>
                  {alertChannelNames.slice(0, 5).join(', ')}
                  {alertChannelNames.length > 5
                    ? ` +${alertChannelNames.length - 5}`
                    : ''}
                </div>
              </TooltipContent>
            </Tooltip>
          )}
        </button>

        {/* Right-side aligned summary columns */}
        <div className='flex flex-wrap items-center gap-x-3 gap-y-1.5 lg:flex-nowrap'>
          {/* Bound routing groups */}
          <div className='hidden min-w-0 items-center gap-1.5 overflow-hidden md:flex lg:w-[290px]'>
            {visibleRouteGroups.map((routeGroup) => (
              <ChannelGroupLink key={routeGroup} group={routeGroup} />
            ))}
            {extraRouteGroupCount > 0 && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span className='text-muted-foreground bg-muted/60 shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium tabular-nums' />
                  }
                >
                  +{extraRouteGroupCount}
                </TooltipTrigger>
                <TooltipContent side='top' className='max-w-xs text-xs'>
                  {group.groups.join(', ')}
                </TooltipContent>
              </Tooltip>
            )}
            {group.groups.length === 0 && (
              <span className='text-muted-foreground text-xs'>
                {t('No group')}
              </span>
            )}
          </div>

          {/* Model coverage count */}
          <div className='text-muted-foreground hidden items-center justify-end gap-1 text-xs whitespace-nowrap tabular-nums sm:flex lg:w-[88px]'>
            <Package className='size-3.5 shrink-0' />
            <span>{t('{{count}} models', { count: group.modelCount })}</span>
          </div>

          {/* Cumulative used quota */}
          <div className='flex items-center justify-end text-xs whitespace-nowrap tabular-nums lg:w-[136px]'>
            {!group.isUntagged && group.tag ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type='button'
                      onClick={(e) => {
                        e.stopPropagation()
                        openUsageDrawer({
                          scope: 'tag',
                          tag: group.tag ?? undefined,
                          channelCount: totalCount,
                          lifetimeUsedQuota: group.usedQuota,
                        })
                      }}
                      className='hover:text-primary inline-flex cursor-pointer items-baseline gap-1.5 rounded-md px-1.5 py-0.5 transition-colors'
                    />
                  }
                >
                  <span className='text-muted-foreground text-[11px]'>
                    {t('Used')}
                  </span>
                  <span className='font-semibold'>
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
            ) : (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span className='inline-flex items-baseline gap-1.5 px-1.5 py-0.5' />
                  }
                >
                  <span className='text-muted-foreground text-[11px]'>
                    {t('Used')}
                  </span>
                  <span className='font-semibold'>
                    {sensitiveVisible ? usedCompact : SENSITIVE_MASK}
                  </span>
                </TooltipTrigger>
                <TooltipContent side='top'>
                  {t('Used:')} {sensitiveVisible ? usedFull : SENSITIVE_MASK}
                </TooltipContent>
              </Tooltip>
            )}
          </div>

          {/* Tag Group Actions */}
          <div className='flex items-center justify-end gap-1 lg:w-[68px]'>
            {groupActionsNode}
          </div>
        </div>
      </div>

      {/* Expanded Child Channels */}
      {props.expanded && (
        <div>
          <div
            className={cn(
              'bg-muted/20 text-muted-foreground border-border/50 hidden items-center gap-x-4 border-b px-4 py-1.5 text-[11px] font-medium sm:px-5 lg:grid',
              props.batchMode
                ? 'lg:grid-cols-[20px_minmax(240px,1.75fr)_minmax(180px,1.2fr)_minmax(145px,0.95fr)_minmax(155px,1fr)_196px]'
                : 'lg:grid-cols-[minmax(240px,1.75fr)_minmax(180px,1.2fr)_minmax(145px,0.95fr)_minmax(155px,1fr)_196px]'
            )}
          >
            {props.batchMode && <span />}
            <span>{t('Channel & Upstream')}</span>
            <span>{t('Groups & Models')}</span>
            <span>{t('Health & Latency')}</span>
            <span>{t('Used & Balance')}</span>
            <span className='text-right'>{t('Actions')}</span>
          </div>

          <div className='divide-border/50 divide-y'>
            {group.channels.map((channel) => (
              <ChannelItemRow
                key={channel.id}
                channel={channel}
                batchMode={props.batchMode}
                selected={props.selectedIds.has(channel.id)}
                onToggleSelect={props.onToggleSelectChannel}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  )
}
