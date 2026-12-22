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
import {
  Activity,
  AlertTriangle,
  History,
  Layers,
  Network,
  RadioTower,
  RefreshCw,
  Sliders,
} from 'lucide-react'
import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { FormDescriptionModeProvider } from '@/components/ui/form'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import type { ChannelRow } from '@/features/smart-routing/channel-overview'
import {
  ChannelEditor,
  GroupSettings,
} from '@/features/smart-routing/group-settings'
import { RouteUsageProvider } from '@/features/smart-routing/route-usage'
import { StrategyLibrary } from '@/features/smart-routing/strategy-library'
import { SwitchHistory } from '@/features/smart-routing/switch-history'
import { SettingsPageProvider } from '@/features/system-settings/components/settings-page-context'
import {
  getOptionValue,
  useSystemOptions,
} from '@/features/system-settings/hooks/use-system-options'
import { RatioSettingsCard } from '@/features/system-settings/models/ratio-settings-card'
import { canVisitAdminPage, hasPermission } from '@/lib/admin-permissions'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { isTagAggregateRow, parseGroupsList } from '../lib'
import type { Channel } from '../types'
import { ChannelGroupShortcut } from './channel-group-links'
import {
  ChannelRoutingContext,
  useChannelRouting,
  type ChannelRoutingContextValue,
  type ChannelPanelType,
} from './channel-routing-context'
import { ChannelProbeConfigDialog } from './dialogs/channel-probe-config-dialog'

const channelsRoute = getRouteApi('/_authenticated/channels/')

const defaultGroupRatioOptions = {
  ModelPrice: '',
  ModelRatio: '',
  CacheRatio: '',
  CreateCacheRatio: '',
  CompletionRatio: '',
  ImageRatio: '',
  AudioRatio: '',
  AudioCompletionRatio: '',
  ExposeRatioEnabled: false,
  'billing_setting.billing_mode': '{}',
  'billing_setting.billing_expr': '{}',
  'billing_setting.video_price': '{}',
  'tool_price_setting.prices': '{}',
  TopupGroupRatio: '',
  GroupRatio: '',
  UserUsableGroups: '',
  GroupGroupRatio: '',
  AutoGroups: '',
  DefaultUseAutoGroup: false,
  'group_ratio_setting.group_special_usable_group': '{}',
}

export function GroupRatiosPagePanel() {
  const { t } = useTranslation()
  const { data, isLoading } = useSystemOptions()
  const [actionsContainer, setActionsContainer] =
    useState<HTMLDivElement | null>(null)
  const [titleStatusContainer, setTitleStatusContainer] =
    useState<HTMLSpanElement | null>(null)

  const settings = useMemo(
    () => getOptionValue(data?.data, defaultGroupRatioOptions),
    [data?.data]
  )

  return (
    <FormDescriptionModeProvider mode='tooltip'>
      <SettingsPageProvider
        actionsContainer={actionsContainer}
        titleStatusContainer={titleStatusContainer}
      >
        <div className='space-y-4'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <div className='flex items-center gap-2'>
              <span
                ref={setTitleStatusContainer}
                className='inline-flex items-center'
              />
            </div>
            <div
              ref={setActionsContainer}
              className='flex shrink-0 items-center gap-2'
            />
          </div>

          {isLoading ? (
            <div className='text-muted-foreground flex min-h-40 items-center justify-center text-sm'>
              {t('Loading settings...')}
            </div>
          ) : (
            <RatioSettingsCard
              titleKey='Group ratios'
              modelDefaults={{
                ModelPrice: settings.ModelPrice,
                ModelRatio: settings.ModelRatio,
                CacheRatio: settings.CacheRatio,
                CreateCacheRatio: settings.CreateCacheRatio,
                CompletionRatio: settings.CompletionRatio,
                ImageRatio: settings.ImageRatio,
                AudioRatio: settings.AudioRatio,
                AudioCompletionRatio: settings.AudioCompletionRatio,
                ExposeRatioEnabled: settings.ExposeRatioEnabled,
                BillingMode: settings['billing_setting.billing_mode'],
                BillingExpr: settings['billing_setting.billing_expr'],
                VideoPrice: settings['billing_setting.video_price'],
              }}
              groupDefaults={{
                TopupGroupRatio: settings.TopupGroupRatio,
                GroupRatio: settings.GroupRatio,
                UserUsableGroups: settings.UserUsableGroups,
                GroupGroupRatio: settings.GroupGroupRatio,
                AutoGroups: settings.AutoGroups,
                DefaultUseAutoGroup: settings.DefaultUseAutoGroup,
                GroupSpecialUsableGroup:
                  settings['group_ratio_setting.group_special_usable_group'],
              }}
              toolPricesDefault={settings['tool_price_setting.prices']}
              visibleTabs={['groups']}
            />
          )}
        </div>
      </SettingsPageProvider>
    </FormDescriptionModeProvider>
  )
}

function GroupRatiosDrawerContent() {
  const { t } = useTranslation()
  const { data, isLoading } = useSystemOptions()
  const [actionsContainer, setActionsContainer] =
    useState<HTMLDivElement | null>(null)
  const [titleStatusContainer, setTitleStatusContainer] =
    useState<HTMLSpanElement | null>(null)

  const settings = useMemo(
    () => getOptionValue(data?.data, defaultGroupRatioOptions),
    [data?.data]
  )

  return (
    <FormDescriptionModeProvider mode='tooltip'>
      <SettingsPageProvider
        actionsContainer={actionsContainer}
        titleStatusContainer={titleStatusContainer}
      >
        <div className='flex h-full flex-col'>
          <SheetHeader className='border-border/60 shrink-0 border-b px-6 py-4 pr-14'>
            <div className='flex flex-wrap items-center justify-between gap-3'>
              <div className='min-w-0'>
                <SheetTitle className='flex items-center gap-2 text-base'>
                  <span>{t('Group ratios')}</span>
                  <span
                    ref={setTitleStatusContainer}
                    className='inline-flex items-center'
                  />
                </SheetTitle>
                <SheetDescription className='mt-1 text-xs'>
                  {t(
                    'Configure group pricing multipliers, usable groups, and automatic group routing order.'
                  )}
                </SheetDescription>
              </div>
              <div
                ref={setActionsContainer}
                className='flex shrink-0 items-center gap-2'
              />
            </div>
          </SheetHeader>

          <div className='flex-1 overflow-y-auto px-6 py-5'>
            {isLoading ? (
              <div className='text-muted-foreground flex min-h-40 items-center justify-center text-sm'>
                {t('Loading settings...')}
              </div>
            ) : (
              <RatioSettingsCard
                titleKey='Group ratios'
                modelDefaults={{
                  ModelPrice: settings.ModelPrice,
                  ModelRatio: settings.ModelRatio,
                  CacheRatio: settings.CacheRatio,
                  CreateCacheRatio: settings.CreateCacheRatio,
                  CompletionRatio: settings.CompletionRatio,
                  ImageRatio: settings.ImageRatio,
                  AudioRatio: settings.AudioRatio,
                  AudioCompletionRatio: settings.AudioCompletionRatio,
                  ExposeRatioEnabled: settings.ExposeRatioEnabled,
                  BillingMode: settings['billing_setting.billing_mode'],
                  BillingExpr: settings['billing_setting.billing_expr'],
                  VideoPrice: settings['billing_setting.video_price'],
                }}
                groupDefaults={{
                  TopupGroupRatio: settings.TopupGroupRatio,
                  GroupRatio: settings.GroupRatio,
                  UserUsableGroups: settings.UserUsableGroups,
                  GroupGroupRatio: settings.GroupGroupRatio,
                  AutoGroups: settings.AutoGroups,
                  DefaultUseAutoGroup: settings.DefaultUseAutoGroup,
                  GroupSpecialUsableGroup:
                    settings['group_ratio_setting.group_special_usable_group'],
                }}
                toolPricesDefault={settings['tool_price_setting.prices']}
                visibleTabs={['groups']}
              />
            )}
          </div>
        </div>
      </SettingsPageProvider>
    </FormDescriptionModeProvider>
  )
}

export function ChannelRoutingProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const user = useAuthStore((s) => s.auth.user)
  const canViewRouting = canVisitAdminPage(user, '/smart-routing')
  const canEditRouting = hasPermission(user, 'routing', 'write')
  const canEditGroupRatios = user?.role === ROLE.SUPER_ADMIN
  const search = channelsRoute.useSearch()
  const navigate = channelsRoute.useNavigate()
  const queryClient = useQueryClient()

  const [editingChannel, setEditingChannel] = useState<{
    id: number
    group: string
    name: string
  } | null>(null)
  const [probeConfigChannel, setProbeConfigChannel] = useState<{
    id: number
    name: string
  } | null>(null)
  const [historyGroup, setHistoryGroup] = useState('')

  const activePanel = search.panel as ChannelPanelType | undefined
  const activeRoutingGroup = search.routingGroup

  const routingQuery = useQuery({
    queryKey: ['route-overview'],
    enabled: canViewRouting,
    retry: false,
    refetchInterval: 15_000,
    queryFn: async () => {
      try {
        const { data } = await api.get<{
          success: boolean
          message?: string
          data?: ChannelRow[]
        }>('/api/channel/group-routing', { params: { overview: true } })
        if (!data.success || !Array.isArray(data.data)) return []
        return data.data
      } catch {
        return []
      }
    },
  })

  const rows = useMemo(
    () => (canViewRouting ? (routingQuery.data ?? []) : []),
    [canViewRouting, routingQuery.data]
  )

  const { byChannelId, groupNames, totalWarnings } = useMemo(() => {
    const byChannelId = new Map<number, ChannelRow[]>()
    const groups = new Set<string>()
    let totalWarnings = 0

    for (const row of rows) {
      const list = byChannelId.get(row.id) ?? []
      list.push(row)
      byChannelId.set(row.id, list)
      groups.add(row.group)
      if (row.health?.bad || row.health?.pending_models) totalWarnings += 1
    }

    return { byChannelId, groupNames: [...groups], totalWarnings }
  }, [rows])

  const openPanel = useCallback(
    (panel: ChannelPanelType | undefined, groupForHistory?: string) => {
      setHistoryGroup(panel === 'history' ? (groupForHistory ?? '') : '')
      void navigate({
        search: (prev) => ({
          ...prev,
          panel,
          routingGroup: undefined,
        }),
        resetScroll: false,
      })
    },
    [navigate]
  )

  const openGroupSettings = useCallback(
    (group: string) => {
      if (!canEditRouting) return
      void navigate({
        search: (prev) => ({
          ...prev,
          panel: undefined,
          routingGroup: group,
        }),
        resetScroll: false,
      })
    },
    [canEditRouting, navigate]
  )

  const closeGroupSettings = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['route-overview'] })
    void queryClient.invalidateQueries({ queryKey: ['route-strategies'] })
    void navigate({
      search: (prev) => ({
        ...prev,
        routingGroup: undefined,
      }),
      resetScroll: false,
    })
  }, [navigate, queryClient])

  const refetchRouting = useCallback(() => {
    void routingQuery.refetch()
  }, [routingQuery])

  const value = useMemo<ChannelRoutingContextValue>(
    () => ({
      canViewRouting,
      canEditRouting,
      canEditGroupRatios,
      isFetchingRouting: routingQuery.isFetching,
      rows,
      byChannelId,
      groupNames,
      totalWarnings,
      openChannelEditor: setEditingChannel,
      openChannelProbeConfig: setProbeConfigChannel,
      openGroupSettings,
      openPanel,
      refetchRouting,
    }),
    [
      canViewRouting,
      canEditRouting,
      canEditGroupRatios,
      routingQuery.isFetching,
      rows,
      byChannelId,
      groupNames,
      totalWarnings,
      openGroupSettings,
      openPanel,
      refetchRouting,
    ]
  )

  return (
    <RouteUsageProvider>
      <ChannelRoutingContext.Provider value={value}>
        {children}

        {/* In-place unified channel-level probe & balance monitoring dialog */}
        <ChannelProbeConfigDialog
          channelId={probeConfigChannel?.id ?? null}
          channelName={probeConfigChannel?.name}
          open={probeConfigChannel !== null}
          onOpenChange={(open) => {
            if (!open) setProbeConfigChannel(null)
          }}
        />

        {/* In-place single channel smart-routing editor */}
        {editingChannel ? (
          <ChannelEditor
            channel={editingChannel}
            close={(saved) => {
              setEditingChannel(null)
              if (saved) {
                void queryClient.invalidateQueries({
                  queryKey: ['route-overview'],
                })
              }
            }}
          />
        ) : null}

        {/* In-place Group Smart Routing Policy Sheet */}
        <Sheet
          open={Boolean(activeRoutingGroup && canEditRouting)}
          onOpenChange={(open) => {
            if (!open) closeGroupSettings()
          }}
        >
          <SheetContent
            side='right'
            className='flex w-full flex-col gap-0 p-0 sm:max-w-3xl'
          >
            <SheetHeader className='border-border/60 shrink-0 border-b px-6 py-4 pr-14'>
              <SheetTitle className='flex items-center gap-2 text-base'>
                <Network className='text-primary size-4' />
                <span>
                  {t('Smart routing')} · {activeRoutingGroup}
                </span>
              </SheetTitle>
              <SheetDescription className='text-xs'>
                {t(
                  'Configure automatic failover, probe models, ranking strategy, and per-channel weights for this group.'
                )}
              </SheetDescription>
            </SheetHeader>
            <div className='flex-1 overflow-y-auto px-6 py-5'>
              {activeRoutingGroup ? (
                <GroupSettings
                  key={activeRoutingGroup}
                  group={activeRoutingGroup}
                  close={closeGroupSettings}
                />
              ) : null}
            </div>
          </SheetContent>
        </Sheet>

        {/* In-place Group Ratios Sheet */}
        <Sheet
          open={activePanel === 'group-ratios' && canEditGroupRatios}
          onOpenChange={(open) => {
            if (!open) openPanel(undefined)
          }}
        >
          <SheetContent
            side='right'
            className='flex w-full flex-col gap-0 p-0 sm:max-w-4xl'
          >
            {activePanel === 'group-ratios' && canEditGroupRatios ? (
              <GroupRatiosDrawerContent />
            ) : null}
          </SheetContent>
        </Sheet>

        {/* In-place Strategy Library Sheet */}
        <Sheet
          open={activePanel === 'strategies' && canViewRouting}
          onOpenChange={(open) => {
            if (!open) openPanel(undefined)
          }}
        >
          <SheetContent
            side='right'
            className='flex w-full flex-col gap-0 p-0 sm:max-w-3xl'
          >
            <SheetHeader className='border-border/60 shrink-0 border-b px-6 py-4 pr-14'>
              <SheetTitle className='flex items-center gap-2 text-base'>
                <Sliders className='text-primary size-4' />
                <span>{t('Routing strategy library')}</span>
              </SheetTitle>
              <SheetDescription className='text-xs'>
                {t(
                  'Manage all routing strategies here. Unconfigured groups use the default strategy, and editing a strategy updates every group using it.'
                )}
              </SheetDescription>
            </SheetHeader>
            <div className='flex-1 overflow-y-auto px-6 py-5'>
              {activePanel === 'strategies' && canViewRouting ? (
                <StrategyLibrary active canEdit={canEditRouting} />
              ) : null}
            </div>
          </SheetContent>
        </Sheet>

        {/* In-place Switch History Sheet */}
        <Sheet
          open={activePanel === 'history' && canViewRouting}
          onOpenChange={(open) => {
            if (!open) openPanel(undefined)
          }}
        >
          <SheetContent
            side='right'
            className='flex w-full flex-col gap-0 p-0 sm:max-w-3xl'
          >
            <SheetHeader className='border-border/60 shrink-0 border-b px-6 py-4 pr-14'>
              <SheetTitle className='flex items-center gap-2 text-base'>
                <History className='text-primary size-4' />
                <span>{t('Switch history')}</span>
              </SheetTitle>
              <SheetDescription className='text-xs'>
                {t(
                  'Expand a switch to compare channel metrics at the time of the change.'
                )}
              </SheetDescription>
            </SheetHeader>
            <div className='flex-1 overflow-y-auto px-6 py-5'>
              {activePanel === 'history' && canViewRouting ? (
                <SwitchHistory group={historyGroup} />
              ) : null}
            </div>
          </SheetContent>
        </Sheet>
      </ChannelRoutingContext.Provider>
    </RouteUsageProvider>
  )
}

/**
 * Compact inline smart-routing health + policy cell rendered inside every row
 * of the unified Channels table. Clicking edits that channel's routing rule
 * (cost/balance/probes) or opens its group routing policy in place.
 */
export function ChannelRoutingCell({ channel }: { channel: Channel }) {
  const { t } = useTranslation()
  const routing = useChannelRouting()

  if (!routing || !routing.canViewRouting || isTagAggregateRow(channel)) {
    return <span className='text-muted-foreground text-xs'>—</span>
  }

  const entries = routing.byChannelId.get(channel.id) ?? []
  const primary =
    entries.find((e) => e.health?.bad) ??
    entries.find((e) => e.auto) ??
    entries[0]

  if (!primary) {
    const firstGroup = parseGroupsList(channel.group)[0]
    if (!firstGroup || !routing.canEditRouting) {
      return (
        <span className='text-muted-foreground text-[11px]'>
          {t('Unmanaged')}
        </span>
      )
    }
    return (
      <button
        type='button'
        onClick={() => routing.openGroupSettings(firstGroup)}
        className='border-border/70 text-muted-foreground hover:border-primary/40 hover:text-primary inline-flex items-center gap-1 rounded-md border border-dashed px-2 py-0.5 text-[11px] transition-colors'
      >
        <Network className='size-3' />
        <span>{t('Configure')}</span>
      </button>
    )
  }

  const health = primary.health
  const isBad = Boolean(health?.bad || health?.pending_models)
  const samples = (health?.channel_users ?? 0) + (health?.probes ?? 0)
  const ratePct =
    samples > 0 && typeof health?.rate === 'number'
      ? `${Math.round(health.rate * 100)}%`
      : null

  let dotClass = 'bg-sky-500'
  let badgeClass =
    'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300'
  let modeLabel = t('Monitored')

  if (isBad) {
    dotClass = 'bg-rose-500'
    badgeClass =
      'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
    modeLabel = t('Warning')
  } else if (primary.auto) {
    dotClass = 'bg-emerald-500'
    badgeClass =
      'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
    modeLabel = t('Auto')
  }

  const handleClick = () => {
    if (!routing.canEditRouting) return
    routing.openChannelEditor({
      id: primary.id,
      group: primary.group,
      name: primary.name,
    })
  }

  return (
    <TooltipProvider delay={150}>
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type='button'
              onClick={handleClick}
              disabled={!routing.canEditRouting}
              className={cn(
                'inline-flex max-w-[170px] items-center gap-1.5 rounded-md border px-2 py-0.5 text-left text-[11px] font-medium transition-colors',
                badgeClass,
                routing.canEditRouting && 'cursor-pointer hover:brightness-95'
              )}
            />
          }
        >
          <span className={cn('size-1.5 shrink-0 rounded-full', dotClass)} />
          <span className='shrink-0'>{modeLabel}</span>
          {ratePct ? (
            <span className='font-mono text-[10px] tabular-nums opacity-85'>
              {ratePct}
            </span>
          ) : null}
          {primary.strategy_name ? (
            <span className='truncate text-[10px] opacity-75'>
              · {primary.strategy_name}
            </span>
          ) : null}
        </TooltipTrigger>
        <TooltipContent side='top' className='space-y-1 text-xs'>
          <div className='font-medium'>
            {t('Smart routing')} · {primary.group}
          </div>
          {primary.strategy_name ? (
            <div>
              {t('Strategy')}: {primary.strategy_name}
            </div>
          ) : null}
          {ratePct ? (
            <div>
              {t('Availability')}: {ratePct} ({samples} {t('samples')})
            </div>
          ) : null}
          {routing.canEditRouting ? (
            <div className='opacity-75'>
              {t('Click to edit channel routing cost, balance & probes')}
            </div>
          ) : null}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

/**
 * Unified top control strip inside Channels page combining live channel health,
 * a shortcut to the routing overview, and in-place drawers for Group Ratios,
 * Strategy Library, and Switch History.
 */
export function ChannelUnifiedHeaderBar({
  channelSummary,
}: {
  channelSummary: {
    total: number
    enabledCount: number
    disabledCount: number
    avgLatency: number
  }
}) {
  const { t } = useTranslation()
  const routing = useChannelRouting()

  return (
    <section
      data-hairline-surface=''
      className='border-border/70 bg-card/70 divide-border/60 flex shrink-0 flex-col divide-y overflow-hidden rounded-xl border'
    >
      <div className='flex flex-wrap items-center justify-between gap-3 px-4 py-2.5'>
        <div className='flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs'>
          <div className='flex items-center gap-2'>
            <RadioTower className='size-3.5 text-emerald-500' />
            <span className='text-muted-foreground'>
              {t('Active Channels')}
            </span>
            <span className='font-mono font-semibold tabular-nums'>
              {channelSummary.enabledCount}
              <span className='text-muted-foreground font-normal'>
                /{channelSummary.total}
              </span>
            </span>
          </div>

          <div className='flex items-center gap-1.5'>
            <AlertTriangle className='size-3.5 text-amber-500' />
            <span className='text-muted-foreground'>{t('Disabled')}</span>
            <span className='font-mono font-semibold tabular-nums'>
              {channelSummary.disabledCount}
            </span>
          </div>

          <div className='flex items-center gap-1.5'>
            <Activity className='text-primary size-3.5' />
            <span className='text-muted-foreground'>
              {t('Average latency')}
            </span>
            <span className='font-mono font-semibold tabular-nums'>
              {channelSummary.avgLatency > 0
                ? `${channelSummary.avgLatency} ms`
                : '—'}
            </span>
          </div>

          {routing?.canViewRouting && routing.totalWarnings > 0 ? (
            <Badge
              variant='secondary'
              className='h-5 gap-1 border-rose-500/30 bg-rose-500/10 px-2 font-mono text-[11px] text-rose-600 dark:text-rose-400'
            >
              <AlertTriangle className='size-3' />
              {t('Routing alerts')}: {routing.totalWarnings}
            </Badge>
          ) : null}
        </div>

        <div className='flex flex-wrap items-center gap-1.5'>
          <ChannelGroupShortcut />
          {routing?.canEditGroupRatios ? (
            <Button
              type='button'
              variant='outline'
              size='sm'
              className='h-7 gap-1.5 px-2.5 text-xs'
              onClick={() => routing.openPanel('group-ratios')}
            >
              <Layers className='size-3.5' />
              <span>{t('Group ratios')}</span>
            </Button>
          ) : null}

          {routing?.canViewRouting ? (
            <>
              <Button
                type='button'
                variant='outline'
                size='sm'
                className='h-7 gap-1.5 px-2.5 text-xs'
                onClick={() => routing.openPanel('strategies')}
              >
                <Sliders className='size-3.5' />
                <span>{t('Routing strategy library')}</span>
              </Button>
              <Button
                type='button'
                variant='outline'
                size='sm'
                className='h-7 gap-1.5 px-2.5 text-xs'
                onClick={() => routing.openPanel('history')}
              >
                <History className='size-3.5' />
                <span>{t('Switch history')}</span>
              </Button>
              <Button
                type='button'
                variant='ghost'
                size='icon-sm'
                className='size-7'
                aria-label={t('Refresh')}
                disabled={routing.isFetchingRouting}
                onClick={routing.refetchRouting}
              >
                <RefreshCw
                  className={cn(
                    'size-3.5',
                    routing.isFetchingRouting && 'animate-spin'
                  )}
                />
              </Button>
            </>
          ) : null}
        </div>
      </div>
    </section>
  )
}
