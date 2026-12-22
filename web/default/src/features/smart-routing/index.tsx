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
import { getRouteApi, Link, useLocation } from '@tanstack/react-router'
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  Pencil,
  Plus,
  Radio,
  RefreshCw,
  Settings2,
  Sparkles,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { FieldHelpTooltip } from '@/components/ui/field-help-tooltip'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { canVisitAdminPage, hasPermission } from '@/lib/admin-permissions'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import type { ChannelRow as Row } from './channel-overview'
import { ChannelLine } from './ChannelLine'
import { ChannelEditor, GroupSettings } from './group-settings'
import {
  AutoGroupConfigDialog,
  MembershipGroupsPanel,
  ModelGroupEditDialog,
} from './model-group-dialogs'
import { rankings, resolveRankOrder } from './rankings'
import { RouteUsageProvider } from './route-usage'
import { StrategyLibrary } from './strategy-library'
import { SwitchHistory } from './switch-history'
import {
  useGroupConfigOptions,
  type ModelGroupConfig,
} from './use-group-config-options'

const emptyRows: Row[] = []
const route = getRouteApi('/_authenticated/smart-routing/')
const samples = (row: Row) => row.health.channel_users + row.health.probes
const hasResult = (row: Row) =>
  samples(row) > 0 ||
  !!row.health.iq_at ||
  !!row.health.history?.length ||
  !!row.health.iq_history?.length ||
  row.health.balance != null

export function SmartRouting() {
  const { t } = useTranslation()
  const { group, tab: rawTab, strategy, focus: filter = '' } = route.useSearch()
  const channelList = useLocation({
    select: (location) => location.state.channelList,
  })
  const canViewChannels = useAuthStore((s) =>
    canVisitAdminPage(s.auth.user, '/channels')
  )
  const tab = rawTab === 'groups' ? 'membership' : (rawTab ?? 'overview')

  const isLibrary = !group && tab === 'strategies'
  const showOverview = !group && tab === 'overview'
  const showHistory = !group && tab === 'history'

  const canEdit = useAuthStore((s) =>
    hasPermission(s.auth.user, 'routing', 'write')
  )
  const isRoot = useAuthStore((s) => s.auth.user?.role === ROLE.SUPER_ADMIN)
  const navigate = route.useNavigate()
  const client = useQueryClient()

  const [editingChannel, setEditingChannel] = useState<Row>()
  const [search, setSearch] = useState('')
  const [warnings, setWarnings] = useState(false)
  const [collapsedGroups, setCollapsedGroups] = useState<
    Record<string, boolean>
  >({})
  const [groupDialogOpen, setGroupDialogOpen] = useState(false)
  const [editingModelGroup, setEditingModelGroup] =
    useState<ModelGroupConfig | null>(null)
  const [autoDialogOpen, setAutoDialogOpen] = useState(false)

  const groupConfig = useGroupConfigOptions()

  function setFilter(name: string) {
    void navigate({
      search: (prev) => ({ ...prev, focus: name || undefined }),
      state: true,
      replace: true,
      resetScroll: false,
    })
  }

  const query = useQuery({
    queryKey: ['route-overview'],
    enabled: showOverview || showHistory,
    queryFn: async () => {
      const { data } = await api.get<{
        success: boolean
        message: string
        data: Row[]
      }>('/api/channel/group-routing', { params: { overview: true } })
      if (!data.success) throw new Error(data.message)
      return data.data ?? []
    },
    refetchInterval: 15000,
  })

  const rows =
    showOverview || showHistory ? (query.data ?? emptyRows) : emptyRows

  const {
    groups,
    usage,
    totalRequests,
    traffic,
    fallbacks,
    blockedGroups,
    rowsByGroup,
  } = useMemo(() => {
    const activeGroups = new Set(rows.filter(hasResult).map((r) => r.group))
    const trafficMap = new Map<string, Row[]>()
    const usageMap = new Map<string, number>()
    const byGroup = new Map<string, Row[]>()
    let reqSum = 0

    for (const row of rows) {
      if (row.traffic_at) {
        const active = trafficMap.get(row.group) ?? []
        active.push(row)
        trafficMap.set(row.group, active)
      }
      reqSum += row.health.users
      usageMap.set(row.group, (usageMap.get(row.group) ?? 0) + row.health.users)
      const list = byGroup.get(row.group) ?? []
      list.push(row)
      byGroup.set(row.group, list)
    }

    // Merge pure configured model groups (even if they don't have bound channels yet)
    for (const cfg of groupConfig.modelGroups) {
      if (!usageMap.has(cfg.name)) {
        usageMap.set(cfg.name, 0)
      }
      if (!byGroup.has(cfg.name)) {
        byGroup.set(cfg.name, [])
      }
    }

    const compareGroups = (a: string, b: string) =>
      (usageMap.get(b) ?? 0) - (usageMap.get(a) ?? 0) ||
      Number(activeGroups.has(b)) - Number(activeGroups.has(a)) ||
      Number(b === 'default') - Number(a === 'default') ||
      a.localeCompare(b)

    const sortedGroups = [...usageMap.keys()].sort(compareGroups)

    const fallbackMap = new Map<string, Set<string>>()
    for (const row of rows) {
      if (!row.fallback_models?.length) continue
      const models = fallbackMap.get(row.group) ?? new Set<string>()
      for (const model of row.fallback_models) models.add(model)
      fallbackMap.set(row.group, models)
    }

    const readySet = new Set(
      rows
        .filter((r) => r.enabled && r.health.ready && !r.health.bad)
        .map((r) => r.group)
    )
    const blockedSet = new Set(
      rows
        .filter(
          (r) => r.auto && r.enabled && r.health.bad && !readySet.has(r.group)
        )
        .map((r) => r.group)
    )

    return {
      groups: sortedGroups,
      usage: usageMap,
      totalRequests: reqSum,
      traffic: trafficMap,
      fallbacks: fallbackMap,
      blockedGroups: blockedSet,
      rowsByGroup: byGroup,
    }
  }, [groupConfig.modelGroups, rows])

  // Keep a linked selection visible and clearable while loading, and if the
  // group has since been removed or has no channels.
  const filterOptions =
    filter && !rowsByGroup.has(filter)
      ? ['', filter, ...groups]
      : ['', ...groups]

  const visibleGroups = useMemo(() => {
    const term = search.trim().toLowerCase()
    const result: Array<{ name: string; list: Row[] }> = []
    for (const name of groups) {
      if (filter && filter !== name) continue
      const list = rowsByGroup.get(name) ?? []
      const cfg = groupConfig.modelGroupMap.get(name)
      const groupHeaderMatches =
        !term ||
        `@${name} ${cfg?.description ?? ''}`.toLowerCase().includes(term)

      const filteredRows = list.filter((r) => {
        if (warnings && !r.health.bad && !r.health.pending_models) return false
        if (
          term &&
          !groupHeaderMatches &&
          !`@${r.group} #${r.id} ${r.name}`.toLowerCase().includes(term)
        ) {
          return false
        }
        return true
      })

      if (warnings && filteredRows.length === 0) continue
      if (term && !groupHeaderMatches && filteredRows.length === 0) continue

      filteredRows.sort(
        (a, b) =>
          Number(hasResult(b)) - Number(hasResult(a)) ||
          Number(b.health.bad) - Number(a.health.bad) ||
          b.priority - a.priority ||
          a.id - b.id
      )
      result.push({ name, list: filteredRows })
    }
    return result
  }, [filter, groupConfig.modelGroupMap, groups, rowsByGroup, search, warnings])

  const allCollapsed =
    visibleGroups.length > 0 &&
    visibleGroups.every((g) => !!collapsedGroups[g.name])

  const toggleGroupCollapse = (name: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [name]: !prev[name] }))
  }

  const toggleAllCollapse = () => {
    if (allCollapsed) {
      setCollapsedGroups({})
    } else {
      const next: Record<string, boolean> = {}
      for (const g of visibleGroups) next[g.name] = true
      setCollapsedGroups(next)
    }
  }

  function closeGroupSettings() {
    void client.invalidateQueries({ queryKey: ['route-overview'] })
    void client.invalidateQueries({ queryKey: ['route-strategies'] })
    void navigate({ search: { focus: filter || undefined }, state: true })
  }

  const openEditModelGroup = (name: string, fallbackRatio?: number) => {
    const existing = groupConfig.modelGroupMap.get(name)
    setEditingModelGroup(
      existing ?? {
        name,
        ratio: fallbackRatio ?? 1,
        selectable: false,
        description: '',
      }
    )
    setGroupDialogOpen(true)
  }

  const openCreateModelGroup = () => {
    setEditingModelGroup(null)
    setGroupDialogOpen(true)
  }

  return (
    <RouteUsageProvider>
      <SectionPageLayout>
        <SectionPageLayout.Title>
          <span className='inline-flex items-center gap-1.5'>
            <span>
              {group
                ? `${t('Groups & Routing')} / ${group}`
                : t('Groups & Routing')}
            </span>
            <FieldHelpTooltip>
              {t(
                'Manage model groups, membership tiers, and per-group intelligent routing.'
              )}
            </FieldHelpTooltip>
          </span>
        </SectionPageLayout.Title>
        {group && (
          <SectionPageLayout.Actions>
            <Button variant='outline' size='sm' onClick={closeGroupSettings}>
              <ArrowLeft />
              {t('Overview')}
            </Button>
          </SectionPageLayout.Actions>
        )}
        {!group && canViewChannels && channelList && (
          <SectionPageLayout.Actions>
            <Link
              to='/channels'
              search={channelList}
              replace
              className={buttonVariants({ variant: 'outline', size: 'sm' })}
            >
              <ArrowLeft data-icon='inline-start' />
              {t('Channels')}
            </Link>
          </SectionPageLayout.Actions>
        )}
        <SectionPageLayout.Content>
          {group ? (
            <GroupSettings
              key={group}
              group={group}
              close={closeGroupSettings}
            />
          ) : (
            <Tabs
              value={tab}
              onValueChange={(value) =>
                void navigate({
                  search: {
                    focus: filter || undefined,
                    tab:
                      value === 'membership' ||
                      value === 'history' ||
                      value === 'strategies'
                        ? value
                        : undefined,
                  },
                  state: true,
                  resetScroll: false,
                })
              }
              className='gap-4'
            >
              <div className='flex flex-wrap items-center gap-x-5 border-b pb-1'>
                <TabsList
                  aria-label={t('Groups & Routing')}
                  variant='line'
                  className='max-w-full flex-wrap justify-start gap-x-5 gap-y-2 p-0 group-data-horizontal/tabs:h-auto'
                >
                  <TabsTrigger className='h-8 flex-none px-0' value='overview'>
                    {t('Model Groups & Routing')}
                  </TabsTrigger>
                  {isRoot ? (
                    <TabsTrigger
                      className='h-8 flex-none px-0'
                      value='membership'
                    >
                      {t('Membership Groups')}
                    </TabsTrigger>
                  ) : null}
                  <TabsTrigger
                    className='h-8 flex-none px-0'
                    value='strategies'
                  >
                    {t('Routing strategy library')}
                  </TabsTrigger>
                  <TabsTrigger className='h-8 flex-none px-0' value='history'>
                    {t('Switch history')}
                  </TabsTrigger>
                </TabsList>
                <div
                  className={cn(
                    'text-muted-foreground ml-auto hidden gap-4 text-xs sm:flex',
                    tab !== 'overview' && 'invisible'
                  )}
                >
                  <span>
                    <i className='mr-1 inline-block size-2 rounded-full bg-emerald-500' />
                    {t('Passed')}
                  </span>
                  <span>
                    <i className='mr-1 inline-block size-2 rounded-full bg-rose-500' />
                    {t('Failed')}
                  </span>
                </div>
              </div>

              {isRoot ? (
                <TabsContent value='membership'>
                  <MembershipGroupsPanel
                    modelGroups={groupConfig.modelGroups}
                    rawTopupGroupRatio={groupConfig.rawTopupGroupRatio}
                    rawGroupGroupRatio={groupConfig.rawGroupGroupRatio}
                    rawGroupSpecialUsableGroup={
                      groupConfig.rawGroupSpecialUsableGroup
                    }
                    isSaving={groupConfig.isSaving}
                    onSave={groupConfig.saveMembershipConfig}
                  />
                </TabsContent>
              ) : null}

              <TabsContent value='history' className='space-y-3 text-base'>
                <div className='flex flex-wrap items-center justify-between gap-2'>
                  <div
                    role='group'
                    aria-label={t('Filter by group')}
                    className='flex flex-wrap gap-1.5'
                  >
                    {filterOptions.map((name) => (
                      <button
                        key={name}
                        type='button'
                        aria-pressed={filter === name}
                        onClick={() => setFilter(name)}
                        className='hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground cursor-pointer rounded-full border px-3 py-1 text-xs font-medium'
                      >
                        {name || t('All Groups')}
                      </button>
                    ))}
                  </div>
                  <Button
                    variant='outline'
                    size='sm'
                    className='h-8 gap-1.5 text-xs'
                    onClick={() =>
                      void client.invalidateQueries({
                        queryKey: ['switch-history'],
                      })
                    }
                  >
                    <RefreshCw className='size-3.5' />
                    {t('Refresh')}
                  </Button>
                </div>
                <SwitchHistory group={filter} />
              </TabsContent>

              <TabsContent value='strategies' keepMounted>
                <StrategyLibrary
                  active={isLibrary}
                  canEdit={canEdit}
                  initialStrategyId={strategy}
                />
              </TabsContent>

              <TabsContent value='overview' className='space-y-3 text-base'>
                {/* Unified single-row toolbar */}
                <div className='flex flex-wrap items-center gap-2'>
                  <Input
                    className='h-8 w-full text-xs sm:w-64'
                    aria-label={t('Search')}
                    placeholder={`${t('Search')} · ${t('Group')} / ${t('Channel')} / ID`}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                  <Button
                    size='sm'
                    className='h-8 gap-1.5 text-xs'
                    variant={warnings ? 'default' : 'outline'}
                    aria-pressed={warnings}
                    onClick={() => setWarnings(!warnings)}
                  >
                    <AlertTriangle className='size-3.5' />
                    {t('Warning')} ·{' '}
                    {
                      rows.filter(
                        (r) =>
                          (!filter || r.group === filter) &&
                          (r.health.bad || r.health.pending_models)
                      ).length
                    }
                  </Button>
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    className='h-8 gap-1.5 text-xs'
                    onClick={toggleAllCollapse}
                  >
                    {allCollapsed ? (
                      <>
                        <ChevronsUpDown className='size-3.5' />
                        {t('Expand all')}
                      </>
                    ) : (
                      <>
                        <ChevronsDownUp className='size-3.5' />
                        {t('Collapse all')}
                      </>
                    )}
                  </Button>

                  <div className='ml-auto flex flex-wrap items-center gap-2'>
                    {isRoot && (
                      <>
                        <Button
                          type='button'
                          size='sm'
                          variant='outline'
                          className='h-8 gap-1.5 text-xs'
                          onClick={() => setAutoDialogOpen(true)}
                        >
                          <span
                            className={cn(
                              'size-1.5 rounded-full',
                              groupConfig.defaultUseAutoGroup
                                ? 'bg-emerald-500'
                                : 'bg-muted-foreground/40'
                            )}
                          />
                          <Sparkles className='size-3.5' />
                          {t('Auto group')}
                        </Button>
                        <Button
                          type='button'
                          size='sm'
                          className='h-8 gap-1.5 text-xs'
                          onClick={openCreateModelGroup}
                        >
                          <Plus className='size-3.5' />
                          {t('Add model group')}
                        </Button>
                      </>
                    )}
                    <Button
                      type='button'
                      size='icon'
                      variant='outline'
                      className='size-8'
                      title={t('Refresh')}
                      aria-label={t('Refresh')}
                      disabled={query.isFetching}
                      onClick={() => void query.refetch()}
                    >
                      <RefreshCw
                        className={cn(
                          'size-3.5',
                          query.isFetching && 'animate-spin'
                        )}
                      />
                    </Button>
                  </div>
                </div>

                {/* Built-in auto group inline strip when enabled */}
                {isRoot && groupConfig.defaultUseAutoGroup && (
                  <div className='bg-primary/5 border-primary/20 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2 text-xs'>
                    <div className='flex flex-wrap items-center gap-2'>
                      <Badge
                        variant='secondary'
                        className='bg-primary/15 text-primary gap-1 border-0 font-mono text-[11px]'
                      >
                        <Sparkles className='size-3' />
                        auto
                      </Badge>
                      <span className='font-medium'>
                        {t('Built-in auto group enabled')}
                      </span>
                      <span className='text-muted-foreground'>·</span>
                      <span className='text-muted-foreground'>
                        {t('Fallback order')}:{' '}
                        <span className='text-foreground font-mono'>
                          {(groupConfig.autoGroups.length > 0
                            ? groupConfig.autoGroups
                            : ['default']
                          ).join(' → ')}
                        </span>
                      </span>
                    </div>
                    <Button
                      type='button'
                      size='sm'
                      variant='ghost'
                      className='h-6 px-2 text-xs'
                      onClick={() => setAutoDialogOpen(true)}
                    >
                      {t('Configure')}
                    </Button>
                  </div>
                )}

                {/* Quick group filter pills */}
                <div
                  role='group'
                  aria-label={t('Filter by group')}
                  className='flex flex-wrap gap-1.5'
                >
                  {filterOptions.map((name) => (
                    <button
                      key={name}
                      type='button'
                      aria-pressed={filter === name}
                      onClick={() => setFilter(name)}
                      className='hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground max-w-full cursor-pointer rounded-full border px-3 py-1 text-xs font-medium break-all transition-colors'
                    >
                      {name || t('All Groups')}
                      <span className='ml-1.5 text-[11px] opacity-75'>
                        {(name
                          ? usage.get(name)
                          : totalRequests
                        )?.toLocaleString()}
                      </span>
                    </button>
                  ))}
                </div>

                {query.isError && (
                  <p className='text-destructive text-sm'>
                    {t('Failed to load')}
                  </p>
                )}
                {query.isPending && (
                  <p className='text-muted-foreground text-sm'>
                    {t('Loading')}
                  </p>
                )}
                {query.isSuccess && visibleGroups.length === 0 && (
                  <p className='text-muted-foreground text-sm'>
                    {t('No data')}
                  </p>
                )}

                {visibleGroups.map(({ name, list }) => {
                  const cfg = groupConfig.modelGroupMap.get(name)
                  const ratioValue = cfg?.ratio ?? list[0]?.group_ratio ?? 1
                  const selectable = cfg?.selectable ?? false
                  const desc = cfg?.description ?? ''
                  const isCollapsed = !!collapsedGroups[name]
                  const first = list[0]
                  const groupReqCount = usage.get(name) ?? 0
                  const warnCount = list.filter(
                    (r) => r.health.bad || r.health.pending_models
                  ).length
                  const strategyLabel = first?.strategy_is_default
                    ? t('Default strategy')
                    : first?.strategy_name || first?.active_preset

                  return (
                    <section
                      key={name}
                      className='bg-card overflow-hidden rounded-xl border'
                    >
                      {/* Collapsible group header bar */}
                      <div
                        role='button'
                        tabIndex={0}
                        aria-expanded={!isCollapsed}
                        onClick={() => toggleGroupCollapse(name)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            toggleGroupCollapse(name)
                          }
                        }}
                        className={cn(
                          'bg-muted/35 hover:bg-muted/55 flex cursor-pointer flex-wrap items-center gap-x-2.5 gap-y-2 px-4 py-2.5 transition-colors select-none',
                          !isCollapsed && 'border-b'
                        )}
                      >
                        <ChevronDown
                          className={cn(
                            'text-muted-foreground size-4 shrink-0 transition-transform duration-150',
                            isCollapsed && '-rotate-90'
                          )}
                        />
                        <h3 className='text-sm font-semibold break-all'>
                          {name}
                        </h3>
                        <Badge
                          variant='secondary'
                          className='h-5 px-1.5 font-mono text-[11px] font-medium'
                        >
                          ×{ratioValue}
                        </Badge>
                        {isRoot && (
                          <Badge
                            variant='outline'
                            className={cn(
                              'h-5 px-1.5 text-[11px] font-normal',
                              selectable
                                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                : 'text-muted-foreground'
                            )}
                          >
                            {selectable
                              ? t('User selectable')
                              : t('Admin only')}
                          </Badge>
                        )}
                        {desc && (
                          <span className='text-muted-foreground max-w-[260px] truncate text-xs'>
                            {desc}
                          </span>
                        )}
                        {first && (
                          <span className='text-muted-foreground hidden text-xs md:inline'>
                            {first.auto ? (
                              <span className='text-primary font-medium'>
                                {strategyLabel && `${strategyLabel} · `}
                                {resolveRankOrder(first)
                                  .map((key) => t(rankings[key]))
                                  .join(' → ')}
                              </span>
                            ) : (
                              strategyLabel
                            )}
                          </span>
                        )}

                        <span className='text-muted-foreground text-xs tabular-nums'>
                          · {list.length} {t('Channels')} ·{' '}
                          {groupReqCount.toLocaleString()} {t('Requests')}
                        </span>
                        {warnCount > 0 && (
                          <Badge
                            variant='destructive'
                            className='h-5 px-1.5 text-[11px]'
                          >
                            {warnCount} {t('Warning')}
                          </Badge>
                        )}

                        <div
                          className='ml-auto flex items-center gap-1.5'
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => e.stopPropagation()}
                        >
                          {isRoot && (
                            <Button
                              type='button'
                              size='sm'
                              variant='outline'
                              className='h-7 gap-1 px-2.5 text-xs'
                              onClick={() =>
                                openEditModelGroup(name, ratioValue)
                              }
                            >
                              <Pencil className='size-3' />
                              {t('Edit group')}
                            </Button>
                          )}
                          {canEdit && list.length > 0 && (
                            <Button
                              type='button'
                              size='sm'
                              variant='outline'
                              className='h-7 gap-1 px-2.5 text-xs'
                              onClick={() =>
                                void navigate({
                                  search: {
                                    group: name,
                                    focus: filter || undefined,
                                  },
                                  state: true,
                                })
                              }
                            >
                              <Settings2 className='size-3.5' />
                              {t('Routing settings')}
                            </Button>
                          )}
                        </div>
                      </div>

                      {/* Collapsible group body */}
                      {!isCollapsed && (
                        <div className='divide-y'>
                          {list.length === 0 ? (
                            <div className='text-muted-foreground flex items-center justify-between px-5 py-4 text-xs'>
                              <span>
                                {t(
                                  'No channels bound to this group yet. Bind channels from the Channels page to activate routing.'
                                )}
                              </span>
                              <Link
                                to='/channels'
                                className='text-primary font-medium hover:underline'
                              >
                                {t('Channels')}
                              </Link>
                            </div>
                          ) : (
                            <>
                              <div className='flex flex-wrap items-center gap-2 px-5 py-2 text-xs'>
                                <span className='inline-flex items-center gap-1.5 font-semibold'>
                                  <Radio className='size-3.5 text-blue-500' />
                                  {t('User traffic · last 60s')}
                                </span>
                                {traffic.get(name)?.map((r) => (
                                  <span
                                    key={r.id}
                                    className='rounded-md bg-blue-500/10 px-2 py-0.5 font-semibold break-all text-blue-700 dark:text-blue-300'
                                  >
                                    #{r.id} {r.name}
                                  </span>
                                )) ?? (
                                  <span className='text-muted-foreground'>
                                    {t('No user traffic')}
                                  </span>
                                )}
                                {first && first.window_end > 0 && (
                                  <span className='text-muted-foreground ml-auto tabular-nums'>
                                    {new Date(
                                      (first.window_end - first.window * 60) *
                                        1000
                                    ).toLocaleTimeString()}{' '}
                                    –{' '}
                                    {new Date(
                                      first.window_end * 1000
                                    ).toLocaleTimeString()}
                                  </span>
                                )}
                              </div>
                              {fallbacks.has(name) ? (
                                <div
                                  role='alert'
                                  className='flex items-start gap-2 bg-red-500/10 px-4 py-2 text-sm font-bold text-red-700 dark:text-red-400'
                                >
                                  <AlertTriangle className='mt-0.5 size-4 shrink-0' />
                                  <span className='break-all'>
                                    {t(
                                      'All channels failed the health checks. Using manual priorities and weights.'
                                    )}{' '}
                                    ·{' '}
                                    {[...(fallbacks.get(name) ?? [])]
                                      .sort()
                                      .join(', ')}
                                  </span>
                                </div>
                              ) : (
                                blockedGroups.has(name) && (
                                  <div
                                    role='status'
                                    className='flex items-center gap-2 bg-amber-500/10 px-4 py-2 text-sm text-amber-800 dark:text-amber-300'
                                  >
                                    <AlertTriangle className='size-4 shrink-0' />
                                    {t(
                                      'No eligible channel. Using configured priorities.'
                                    )}
                                  </div>
                                )
                              )}
                              {list.map((r) => (
                                <ChannelLine
                                  key={r.id}
                                  row={r}
                                  edit={setEditingChannel}
                                />
                              ))}
                            </>
                          )}
                        </div>
                      )}
                    </section>
                  )
                })}
              </TabsContent>
            </Tabs>
          )}
        </SectionPageLayout.Content>
      </SectionPageLayout>

      {editingChannel && (
        <ChannelEditor
          channel={editingChannel}
          close={(saved) => {
            setEditingChannel(undefined)
            if (saved) {
              void client.invalidateQueries({ queryKey: ['route-overview'] })
            }
          }}
        />
      )}

      {isRoot && (
        <>
          <ModelGroupEditDialog
            open={groupDialogOpen}
            onOpenChange={setGroupDialogOpen}
            group={editingModelGroup}
            existingNames={groups}
            channelCount={
              editingModelGroup
                ? (rowsByGroup.get(editingModelGroup.name)?.length ?? 0)
                : 0
            }
            isSaving={groupConfig.isSaving}
            onSave={groupConfig.saveModelGroup}
            onDelete={groupConfig.deleteModelGroup}
          />

          <AutoGroupConfigDialog
            open={autoDialogOpen}
            onOpenChange={setAutoDialogOpen}
            defaultUseAutoGroup={groupConfig.defaultUseAutoGroup}
            autoGroups={groupConfig.autoGroups}
            availableGroups={groups}
            isSaving={groupConfig.isSaving}
            onSave={groupConfig.saveAutoGroupConfig}
          />
        </>
      )}
    </RouteUsageProvider>
  )
}
