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
import { getRouteApi } from '@tanstack/react-router'
import {
  ArrowUpDown,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  ChevronsLeft,
  ChevronsRight,
  ChevronsUpDown,
  Database,
  Eye,
  EyeOff,
  Filter,
  Search,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { PageFooterPortal } from '@/components/layout/components/page-footer'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { useDebounce } from '@/hooks'
import { getLobeIcon } from '@/lib/lobe-icon'
import { cn, getPageNumbers } from '@/lib/utils'

import { getChannels, searchChannels } from '../api'
import { DEFAULT_PAGE_SIZE } from '../constants'
import {
  channelsQueryKeys,
  getChannelTypeIcon,
  getChannelTypeLabel,
  groupChannelsByTag,
} from '../lib'
import type { ChannelSortBy, ChannelSortOrder } from '../types'
import { ChannelGroupShortcut } from './channel-group-links'
import { ChannelTagGroupCard } from './channel-tag-group-card'
import { useChannels } from './channels-provider'
import { DataTableBulkActions } from './data-table-bulk-actions'

const route = getRouteApi('/_authenticated/channels/')
const CHANNELS_STATUS_FILTER_STORAGE_KEY = 'channel-status-filter'
const CHANNELS_SORT_STORAGE_KEY = 'channels:sort-preset'
const PAGE_SIZE_OPTIONS = [10, 20, 30, 50, 100] as const

type StatusFilterValue = 'all' | 'enabled' | 'disabled'
type SortPresetValue = 'priority' | 'id' | 'balance' | 'response_time'

const SORT_PRESETS: Record<
  SortPresetValue,
  {
    labelKey: string
    idSort?: boolean
    sortBy?: ChannelSortBy
    sortOrder?: ChannelSortOrder
  }
> = {
  priority: {
    labelKey: 'Priority',
  },
  id: {
    labelKey: 'ID',
    idSort: true,
  },
  balance: {
    labelKey: 'Balance',
    sortBy: 'balance',
    sortOrder: 'desc',
  },
  response_time: {
    labelKey: 'Response Time',
    sortBy: 'response_time',
    sortOrder: 'asc',
  },
}

const PAGE_SIZE_ITEMS = PAGE_SIZE_OPTIONS.map((size) => ({
  value: String(size),
  label: size,
}))

function resolveInitialStatus(
  urlStatus: string[] | undefined
): StatusFilterValue {
  const first = urlStatus?.[0]
  if (first === 'enabled' || first === 'disabled') {
    return first
  }
  if (urlStatus !== undefined) {
    return 'all'
  }
  const stored = localStorage.getItem(CHANNELS_STATUS_FILTER_STORAGE_KEY)
  if (stored === 'enabled' || stored === 'disabled') {
    return stored
  }
  return 'all'
}

function resolveInitialSortPreset(): SortPresetValue {
  const stored = localStorage.getItem(CHANNELS_SORT_STORAGE_KEY)
  if (
    stored === 'priority' ||
    stored === 'id' ||
    stored === 'balance' ||
    stored === 'response_time'
  ) {
    return stored
  }
  if (localStorage.getItem('channels-id-sort') === 'true') {
    return 'id'
  }
  return 'priority'
}

function TagGroupListSkeleton() {
  return (
    <div className='space-y-2.5'>
      {[1, 2, 3, 4, 5, 6].map((index) => (
        <div
          key={`channel-group-skeleton-${index}`}
          className='border-border/70 bg-card/60 flex items-center justify-between gap-4 rounded-xl border px-4 py-3'
        >
          <div className='flex min-w-0 flex-1 items-center gap-3'>
            <Skeleton className='size-4 rounded' />
            <Skeleton className='size-7 rounded-lg' />
            <Skeleton className='h-4 w-28' />
            <Skeleton className='h-5 w-16 rounded-full' />
          </div>
          <div className='hidden items-center gap-4 md:flex'>
            <Skeleton className='h-5 w-36 rounded-md' />
            <Skeleton className='h-4 w-16' />
            <Skeleton className='h-4 w-24' />
            <Skeleton className='h-7 w-14 rounded-md' />
          </div>
        </div>
      ))}
    </div>
  )
}

export function ChannelsTable() {
  const { t } = useTranslation()
  const { batchMode, sensitiveVisible, setSensitiveVisible } = useChannels()
  const search = route.useSearch()
  const navigate = route.useNavigate()

  const page = Math.max(1, search.page ?? 1)
  const pageSize =
    search.pageSize && search.pageSize > 0 ? search.pageSize : DEFAULT_PAGE_SIZE
  const keyword = search.filter ?? ''
  const modelKeyword = search.model ?? ''
  const statusFilter = resolveInitialStatus(search.status)
  const selectedType =
    search.type?.[0] && search.type[0] !== 'all' ? search.type[0] : undefined

  // Local input drafts with IME-safe debounce
  const [keywordDraft, setKeywordDraft] = useState(keyword)
  const [modelDraft, setModelDraft] = useState(modelKeyword)
  const [isComposingKeyword, setIsComposingKeyword] = useState(false)
  const [isComposingModel, setIsComposingModel] = useState(false)
  const [typePopoverOpen, setTypePopoverOpen] = useState(false)
  const [sortPreset, setSortPreset] = useState<SortPresetValue>(
    resolveInitialSortPreset
  )
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set())
  const [collapsedDuringSearch, setCollapsedDuringSearch] = useState<
    Set<string>
  >(() => new Set())
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set())

  useEffect(() => {
    setKeywordDraft(keyword)
  }, [keyword])

  useEffect(() => {
    setModelDraft(modelKeyword)
  }, [modelKeyword])

  const debouncedKeyword = useDebounce(keywordDraft, 400)
  const debouncedModel = useDebounce(modelDraft, 400)

  const updateSearch = useCallback(
    (
      patch: Partial<{
        page: number | undefined
        pageSize: number | undefined
        filter: string | undefined
        model: string | undefined
        status: string[] | undefined
        type: string[] | undefined
      }>
    ) => {
      void navigate({
        search: (prev) => ({
          ...prev,
          ...patch,
        }),
        replace: true,
        resetScroll: false,
      })
    },
    [navigate]
  )

  useEffect(() => {
    if (isComposingKeyword || debouncedKeyword === keyword) return
    updateSearch({
      filter: debouncedKeyword.trim() ? debouncedKeyword : undefined,
      page: undefined,
    })
  }, [debouncedKeyword, isComposingKeyword, keyword, updateSearch])

  useEffect(() => {
    if (isComposingModel || debouncedModel === modelKeyword) return
    updateSearch({
      model: debouncedModel.trim() ? debouncedModel : undefined,
      page: undefined,
    })
  }, [debouncedModel, isComposingModel, modelKeyword, updateSearch])

  useEffect(() => {
    if (!batchMode) {
      setSelectedIds(new Set())
    }
  }, [batchMode])

  const isSearching = Boolean(keyword.trim() || modelKeyword.trim())

  useEffect(() => {
    if (!isSearching) {
      setCollapsedDuringSearch(new Set())
    }
  }, [isSearching])

  const activeSort = SORT_PRESETS[sortPreset]
  const statusQueryValue = statusFilter === 'all' ? undefined : statusFilter
  const typeQueryValue = selectedType ? Number(selectedType) : undefined

  const { data, isLoading, isFetching } = useQuery({
    queryKey: channelsQueryKeys.list({
      keyword: keyword.trim() || undefined,
      model: modelKeyword.trim() || undefined,
      status: statusQueryValue,
      type: typeQueryValue,
      tag_mode: true,
      id_sort: activeSort.idSort,
      sort_by: activeSort.sortBy,
      sort_order: activeSort.sortOrder,
      p: page,
      page_size: pageSize,
    }),
    queryFn: async () => {
      if (isSearching) {
        return searchChannels({
          keyword: keyword.trim() || undefined,
          model: modelKeyword.trim() || undefined,
          status: statusQueryValue,
          type: typeQueryValue,
          tag_mode: true,
          id_sort: activeSort.idSort,
          sort_by: activeSort.sortBy,
          sort_order: activeSort.sortOrder,
          p: page,
          page_size: pageSize,
        })
      }
      return getChannels({
        status: statusQueryValue,
        type: typeQueryValue,
        tag_mode: true,
        id_sort: activeSort.idSort,
        sort_by: activeSort.sortBy,
        sort_order: activeSort.sortOrder,
        p: page,
        page_size: pageSize,
      })
    },
    placeholderData: (previousData) => previousData,
  })

  const rawChannels = useMemo(() => data?.data?.items ?? [], [data])
  const tagGroups = useMemo(
    () => groupChannelsByTag(rawChannels),
    [rawChannels]
  )
  const totalGroups = data?.data?.total ?? 0
  const typeCounts = data?.data?.type_counts
  const totalPages = Math.max(1, Math.ceil(totalGroups / pageSize))

  useEffect(() => {
    if (!isLoading && page > totalPages) {
      updateSearch({ page: totalPages === 1 ? undefined : totalPages })
    }
  }, [isLoading, page, totalPages, updateSearch])

  const totalChannelsCount = useMemo(() => {
    if (!typeCounts) return rawChannels.length
    if (selectedType) {
      return Number(typeCounts[selectedType]) || rawChannels.length
    }
    return Object.values(typeCounts).reduce(
      (sum, count) => sum + (Number(count) || 0),
      0
    )
  }, [rawChannels.length, selectedType, typeCounts])

  const typeOptions = useMemo(() => {
    const counts = typeCounts ?? {}
    const items = Object.entries(counts)
      .map(([type, count]) => ({
        type: Number(type),
        count: Number(count) || 0,
      }))
      .filter((item) => item.type > 0 && item.count > 0)
      .sort((a, b) =>
        t(getChannelTypeLabel(a.type)).localeCompare(
          t(getChannelTypeLabel(b.type))
        )
      )

    if (selectedType) {
      const selectedId = Number(selectedType)
      if (selectedId > 0 && !items.some((item) => item.type === selectedId)) {
        items.push({
          type: selectedId,
          count: Number(counts[selectedType]) || 0,
        })
      }
    }

    return items
  }, [selectedType, t, typeCounts])

  const sortSelectItems = useMemo(
    () =>
      (Object.keys(SORT_PRESETS) as SortPresetValue[]).map((key) => ({
        value: key,
        label: t(SORT_PRESETS[key].labelKey),
      })),
    [t]
  )

  const autoExpandSingle = tagGroups.length === 1

  const isGroupExpanded = useCallback(
    (key: string) => {
      if (isSearching) {
        return !collapsedDuringSearch.has(key)
      }
      if (autoExpandSingle && expandedKeys.size === 0) {
        return !collapsedDuringSearch.has(key)
      }
      return expandedKeys.has(key)
    },
    [autoExpandSingle, collapsedDuringSearch, expandedKeys, isSearching]
  )

  const allExpanded =
    tagGroups.length > 0 &&
    tagGroups.every((group) => isGroupExpanded(group.key))

  const handleToggleGroupExpand = useCallback(
    (key: string) => {
      if (isSearching || (autoExpandSingle && expandedKeys.size === 0)) {
        setCollapsedDuringSearch((prev) => {
          const next = new Set(prev)
          if (next.has(key)) next.delete(key)
          else next.add(key)
          return next
        })
        return
      }
      setExpandedKeys((prev) => {
        const next = new Set(prev)
        if (next.has(key)) next.delete(key)
        else next.add(key)
        return next
      })
    },
    [autoExpandSingle, expandedKeys.size, isSearching]
  )

  const handleToggleExpandAll = () => {
    if (allExpanded) {
      if (isSearching || autoExpandSingle) {
        setCollapsedDuringSearch(new Set(tagGroups.map((group) => group.key)))
      }
      setExpandedKeys(new Set())
      return
    }
    setCollapsedDuringSearch(new Set())
    setExpandedKeys(new Set(tagGroups.map((group) => group.key)))
  }

  const handleStatusChange = (nextStatus: StatusFilterValue) => {
    localStorage.setItem(CHANNELS_STATUS_FILTER_STORAGE_KEY, nextStatus)
    updateSearch({
      status: nextStatus === 'all' ? [] : [nextStatus],
      page: undefined,
    })
  }

  const handleTypeSelect = (nextType: string | undefined) => {
    setTypePopoverOpen(false)
    updateSearch({
      type: nextType ? [nextType] : undefined,
      page: undefined,
    })
  }

  const handleSortChange = (value: string | null) => {
    if (!value) return
    const next = value as SortPresetValue
    setSortPreset(next)
    localStorage.setItem(CHANNELS_SORT_STORAGE_KEY, next)
    updateSearch({ page: undefined })
  }

  const hasActiveFilters = Boolean(
    keyword.trim() ||
    modelKeyword.trim() ||
    statusFilter !== 'all' ||
    selectedType
  )

  const handleResetFilters = () => {
    setKeywordDraft('')
    setModelDraft('')
    localStorage.setItem(CHANNELS_STATUS_FILTER_STORAGE_KEY, 'all')
    updateSearch({
      filter: undefined,
      model: undefined,
      status: [],
      type: undefined,
      page: undefined,
    })
  }

  // Batch selection across current page channels (stable channel IDs)
  const pageChannelIds = useMemo(
    () => rawChannels.map((channel) => channel.id),
    [rawChannels]
  )
  const selectedPageCount = pageChannelIds.filter((id) =>
    selectedIds.has(id)
  ).length
  const allPageSelected =
    pageChannelIds.length > 0 && selectedPageCount === pageChannelIds.length
  const somePageSelected = selectedPageCount > 0 && !allPageSelected

  const handleToggleSelectChannel = useCallback(
    (channelId: number, checked: boolean) => {
      setSelectedIds((prev) => {
        const next = new Set(prev)
        if (checked) next.add(channelId)
        else next.delete(channelId)
        return next
      })
    },
    []
  )

  const handleToggleSelectGroup = useCallback(
    (ids: number[], checked: boolean) => {
      setSelectedIds((prev) => {
        const next = new Set(prev)
        for (const id of ids) {
          if (checked) next.add(id)
          else next.delete(id)
        }
        return next
      })
    },
    []
  )

  const handleToggleSelectPage = (checked: boolean) => {
    handleToggleSelectGroup(pageChannelIds, checked)
  }

  const selectedIdArray = useMemo(() => [...selectedIds], [selectedIds])
  const pageNumbers = getPageNumbers(page, totalPages)
  const isFetchingOnly = isFetching && !isLoading

  const selectedTypeLabel = selectedType
    ? t(getChannelTypeLabel(Number(selectedType)))
    : null

  let listContent: React.ReactNode
  if (isLoading) {
    listContent = <TagGroupListSkeleton />
  } else if (tagGroups.length === 0) {
    listContent = (
      <div className='border-border/70 bg-card/60 rounded-xl border p-8'>
        <Empty className='border-none p-0'>
          <EmptyHeader>
            <EmptyMedia variant='icon'>
              <Database className='size-6' />
            </EmptyMedia>
            <EmptyTitle>{t('No Channels Found')}</EmptyTitle>
            <EmptyDescription>
              {hasActiveFilters
                ? t('Try adjusting your search or filter criteria.')
                : t(
                    'No channels available. Create your first channel to get started.'
                  )}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    )
  } else {
    listContent = (
      <div className='space-y-2.5'>
        {tagGroups.map((group) => (
          <ChannelTagGroupCard
            key={group.isUntagged ? '__untagged__' : group.key}
            group={group}
            expanded={isGroupExpanded(group.key)}
            onToggleExpand={() => handleToggleGroupExpand(group.key)}
            batchMode={batchMode}
            selectedIds={selectedIds}
            onToggleSelectChannel={handleToggleSelectChannel}
            onToggleSelectGroup={handleToggleSelectGroup}
          />
        ))}
      </div>
    )
  }

  return (
    <>
      <div className='space-y-3'>
        {/* Compact single-row filter & utility toolbar */}
        <div className='flex flex-wrap items-center gap-2'>
          {/* Keyword search */}
          <div className='relative w-full sm:w-[240px] lg:w-[270px]'>
            <Search
              aria-hidden
              className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2'
            />
            <Input
              value={keywordDraft}
              onChange={(e) => setKeywordDraft(e.target.value)}
              onCompositionStart={() => setIsComposingKeyword(true)}
              onCompositionEnd={(e) => {
                setIsComposingKeyword(false)
                setKeywordDraft(e.currentTarget.value)
              }}
              placeholder={t('Filter by name, tag, ID, or key...')}
              className='h-7 rounded-md pr-7 pl-8 text-xs'
            />
            {keywordDraft && (
              <button
                type='button'
                onClick={() => {
                  setKeywordDraft('')
                  updateSearch({ filter: undefined, page: undefined })
                }}
                aria-label={t('Clear')}
                className='text-muted-foreground hover:text-foreground absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer'
              >
                <X className='size-3.5' />
              </button>
            )}
          </div>

          {/* Model search */}
          <div className='relative w-full sm:w-[160px] lg:w-[175px]'>
            <Input
              value={modelDraft}
              onChange={(e) => setModelDraft(e.target.value)}
              onCompositionStart={() => setIsComposingModel(true)}
              onCompositionEnd={(e) => {
                setIsComposingModel(false)
                setModelDraft(e.currentTarget.value)
              }}
              placeholder={t('Filter by model...')}
              className='h-7 rounded-md pr-7 text-xs'
            />
            {modelDraft && (
              <button
                type='button'
                onClick={() => {
                  setModelDraft('')
                  updateSearch({ model: undefined, page: undefined })
                }}
                aria-label={t('Clear')}
                className='text-muted-foreground hover:text-foreground absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer'
              >
                <X className='size-3.5' />
              </button>
            )}
          </div>

          {/* Segmented status filter */}
          <div
            role='group'
            aria-label={t('Status')}
            className='border-border/70 bg-muted/35 inline-flex h-7 shrink-0 items-center rounded-md border p-0.5'
          >
            {(
              [
                ['all', t('All')],
                ['enabled', t('Enabled')],
                ['disabled', t('Disabled')],
              ] as const
            ).map(([value, label]) => {
              const active = statusFilter === value
              return (
                <button
                  key={value}
                  type='button'
                  aria-pressed={active}
                  onClick={() => handleStatusChange(value)}
                  className={cn(
                    'h-full cursor-pointer rounded-sm px-2.5 text-xs font-medium whitespace-nowrap transition-colors',
                    active
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {label}
                </button>
              )
            })}
          </div>

          {/* Provider type filter popover */}
          <Popover open={typePopoverOpen} onOpenChange={setTypePopoverOpen}>
            <PopoverTrigger
              render={
                <Button
                  type='button'
                  variant={selectedType ? 'secondary' : 'outline'}
                  size='sm'
                />
              }
            >
              <Filter data-icon='inline-start' />
              <span>{selectedTypeLabel ?? t('Type')}</span>
            </PopoverTrigger>
            <PopoverContent className='w-60 p-0' align='start'>
              <Command>
                <CommandInput placeholder={t('Type')} />
                <CommandList>
                  <CommandEmpty>{t('No results found.')}</CommandEmpty>
                  <CommandGroup>
                    <CommandItem
                      value={t('All Types')}
                      onSelect={() => handleTypeSelect(undefined)}
                    >
                      <Check
                        className={cn(
                          'mr-2 size-3.5',
                          !selectedType ? 'opacity-100' : 'opacity-0'
                        )}
                      />
                      <span className='flex-1 truncate'>{t('All Types')}</span>
                      <span className='text-muted-foreground font-mono text-xs tabular-nums'>
                        {Object.values(typeCounts ?? {}).reduce(
                          (sum, count) => sum + (Number(count) || 0),
                          0
                        )}
                      </span>
                    </CommandItem>
                    {typeOptions.map((item) => {
                      const label = t(getChannelTypeLabel(item.type))
                      const iconName = getChannelTypeIcon(item.type)
                      const isSelected = selectedType === String(item.type)
                      return (
                        <CommandItem
                          key={item.type}
                          value={label}
                          onSelect={() => handleTypeSelect(String(item.type))}
                        >
                          <Check
                            className={cn(
                              'mr-2 size-3.5',
                              isSelected ? 'opacity-100' : 'opacity-0'
                            )}
                          />
                          <span className='mr-2 inline-flex size-4 shrink-0 items-center justify-center'>
                            {getLobeIcon(`${iconName}.Color`, 15)}
                          </span>
                          <span className='flex-1 truncate'>{label}</span>
                          <span className='text-muted-foreground font-mono text-xs tabular-nums'>
                            {item.count}
                          </span>
                        </CommandItem>
                      )
                    })}
                  </CommandGroup>
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>

          {hasActiveFilters && (
            <Button
              type='button'
              variant='ghost'
              size='sm'
              onClick={handleResetFilters}
              className='text-muted-foreground hover:text-foreground'
            >
              <span>{t('Reset')}</span>
              <X data-icon='inline-end' />
            </Button>
          )}

          {/* Right utility controls */}
          <div className='ms-auto flex shrink-0 items-center gap-1.5'>
            <Select
              items={sortSelectItems}
              value={sortPreset}
              onValueChange={handleSortChange}
            >
              <SelectTrigger
                aria-label={t('Sort')}
                className='h-7 w-[128px] gap-1.5 pr-2.5 text-xs'
              >
                <ArrowUpDown className='text-muted-foreground size-3.5 shrink-0' />
                <SelectValue />
              </SelectTrigger>
              <SelectContent align='end' alignItemWithTrigger={false}>
                <SelectGroup>
                  {sortSelectItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>

            {tagGroups.length > 0 && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type='button'
                      variant='outline'
                      size='icon-sm'
                      onClick={handleToggleExpandAll}
                      aria-label={
                        allExpanded ? t('Collapse All') : t('Expand All')
                      }
                    />
                  }
                >
                  {allExpanded ? (
                    <ChevronsDownUp className='size-4' />
                  ) : (
                    <ChevronsUpDown className='size-4' />
                  )}
                </TooltipTrigger>
                <TooltipContent>
                  {allExpanded ? t('Collapse All') : t('Expand All')}
                </TooltipContent>
              </Tooltip>
            )}

            <ChannelGroupShortcut />

            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type='button'
                    variant='ghost'
                    size='icon-sm'
                    onClick={() => setSensitiveVisible(!sensitiveVisible)}
                    aria-label={sensitiveVisible ? t('Hide') : t('Show')}
                    className='text-muted-foreground hover:text-foreground'
                  />
                }
              >
                {sensitiveVisible ? (
                  <Eye className='size-4' />
                ) : (
                  <EyeOff className='size-4' />
                )}
              </TooltipTrigger>
              <TooltipContent>
                {sensitiveVisible ? t('Hide') : t('Show')}
              </TooltipContent>
            </Tooltip>
          </div>
        </div>

        {/* Column guide bar & batch page select */}
        {!isLoading && tagGroups.length > 0 && (
          <div className='text-muted-foreground flex min-h-7 items-center justify-between gap-3 px-4 text-[11px] font-medium'>
            <div className='flex items-center gap-3'>
              {batchMode ? (
                <label className='text-foreground flex cursor-pointer items-center gap-2 text-xs font-medium'>
                  <Checkbox
                    checked={allPageSelected}
                    indeterminate={somePageSelected}
                    onCheckedChange={(checked) =>
                      handleToggleSelectPage(Boolean(checked))
                    }
                    aria-label={t('Select all')}
                  />
                  <span>
                    {t('Select all')} ({selectedPageCount}/
                    {pageChannelIds.length})
                  </span>
                </label>
              ) : (
                <span className='tabular-nums'>
                  {t('{{groups}} tag groups · {{channels}} channels', {
                    groups: totalGroups,
                    channels: totalChannelsCount,
                  })}
                </span>
              )}
            </div>

            <div className='hidden items-center gap-x-3 lg:flex'>
              <span className='w-[290px]'>{t('Groups')}</span>
              <span className='w-[88px] text-right'>{t('Models')}</span>
              <span className='w-[136px] text-right'>{t('Used Quota')}</span>
              <span className='w-[68px] text-right'>{t('Actions')}</span>
            </div>
          </div>
        )}

        {/* Main tag-grouped channel list */}
        <div
          className={cn(
            'transition-opacity duration-150',
            isFetchingOnly && 'pointer-events-none opacity-60'
          )}
        >
          {listContent}
        </div>
      </div>

      {/* Floating bulk actions toolbar */}
      {batchMode && (
        <DataTableBulkActions
          selectedIds={selectedIdArray}
          onClearSelection={() => setSelectedIds(new Set())}
        />
      )}

      {/* Footer pagination aligned with global console style */}
      <PageFooterPortal>
        <div className='@container/pagination flex min-w-0 items-center justify-end overflow-clip'>
          <div className='flex min-w-0 shrink-0 items-center gap-2 @xl/pagination:gap-3'>
            <div className='flex shrink-0 items-baseline gap-1.5 text-xs font-medium whitespace-nowrap sm:text-sm'>
              <span className='text-muted-foreground/80'>{t('Total:')}</span>
              <span className='text-foreground tabular-nums'>
                {totalGroups.toLocaleString()}
              </span>
              <span className='text-muted-foreground text-xs'>
                {t('tag groups')}
              </span>
            </div>

            <div className='flex shrink-0 items-center gap-1.5 @lg/pagination:gap-2'>
              <p className='text-muted-foreground/80 hidden text-sm font-medium whitespace-nowrap @2xl/pagination:block'>
                {t('Groups per page')}
              </p>
              <Select
                items={PAGE_SIZE_ITEMS}
                value={String(pageSize)}
                onValueChange={(value) => {
                  const nextSize = Number(value)
                  if (!nextSize) return
                  updateSearch({
                    pageSize:
                      nextSize === DEFAULT_PAGE_SIZE ? undefined : nextSize,
                    page: undefined,
                  })
                }}
              >
                <SelectTrigger className='text-foreground h-8 w-[64px] font-medium tabular-nums sm:w-[70px]'>
                  <SelectValue placeholder={pageSize} />
                </SelectTrigger>
                <SelectContent side='top' alignItemWithTrigger={false}>
                  <SelectGroup>
                    {PAGE_SIZE_OPTIONS.map((size) => (
                      <SelectItem key={size} value={String(size)}>
                        {size}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>

            <div className='flex min-w-0 shrink-0 items-center gap-1 @lg/pagination:gap-1.5 @xl/pagination:gap-2'>
              <Button
                type='button'
                variant='outline'
                className='text-muted-foreground hover:text-foreground disabled:text-muted-foreground/50 size-8 p-0 @max-lg/pagination:hidden'
                onClick={() => updateSearch({ page: undefined })}
                disabled={page <= 1}
              >
                <span className='sr-only'>{t('Go to first page')}</span>
                <ChevronsLeft className='size-4' />
              </Button>
              <Button
                type='button'
                variant='outline'
                className='text-muted-foreground hover:text-foreground disabled:text-muted-foreground/50 size-8 p-0'
                onClick={() =>
                  updateSearch({ page: page - 1 <= 1 ? undefined : page - 1 })
                }
                disabled={page <= 1}
              >
                <span className='sr-only'>{t('Go to previous page')}</span>
                <ChevronLeft className='size-4' />
              </Button>

              {pageNumbers.map((pageNumber, idx) => {
                const pageKey =
                  pageNumber === '...'
                    ? `ellipsis-${idx < pageNumbers.length / 2 ? 'left' : 'right'}`
                    : `page-${pageNumber}`
                return (
                  <div key={pageKey} className='flex items-center'>
                    {pageNumber === '...' ? (
                      <span className='text-muted-foreground/60 px-0.5 text-sm @lg/pagination:px-1'>
                        ...
                      </span>
                    ) : (
                      <Button
                        type='button'
                        variant={page === pageNumber ? 'default' : 'outline'}
                        className={cn(
                          'h-8 min-w-8 px-2 tabular-nums',
                          page === pageNumber
                            ? 'font-semibold'
                            : 'text-muted-foreground hover:text-foreground'
                        )}
                        onClick={() =>
                          updateSearch({
                            page:
                              pageNumber === 1 ? undefined : Number(pageNumber),
                          })
                        }
                      >
                        <span className='sr-only'>
                          {t('Go to page {{page}}', { page: pageNumber })}
                        </span>
                        {pageNumber}
                      </Button>
                    )}
                  </div>
                )
              })}

              <Button
                type='button'
                variant='outline'
                className='text-muted-foreground hover:text-foreground disabled:text-muted-foreground/50 size-8 p-0'
                onClick={() => updateSearch({ page: page + 1 })}
                disabled={page >= totalPages}
              >
                <span className='sr-only'>{t('Go to next page')}</span>
                <ChevronRight className='size-4' />
              </Button>
              <Button
                type='button'
                variant='outline'
                className='text-muted-foreground hover:text-foreground disabled:text-muted-foreground/50 size-8 p-0 @max-lg/pagination:hidden'
                onClick={() => updateSearch({ page: totalPages })}
                disabled={page >= totalPages}
              >
                <span className='sr-only'>{t('Go to last page')}</span>
                <ChevronsRight className='size-4' />
              </Button>
            </div>
          </div>
        </div>
      </PageFooterPortal>
    </>
  )
}
