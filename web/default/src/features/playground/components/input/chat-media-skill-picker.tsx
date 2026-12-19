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
import { useQueries } from '@tanstack/react-query'
import {
  Check,
  ChevronDown,
  ChevronRight,
  Film,
  ImagePlus,
  Loader2,
  Search,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { getLobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'

import { getUserModels } from '../../api'
import {
  isLikelyImageModel,
  isLikelyVideoModel,
} from '../../lib/storage/conversation-store'
import type {
  GroupOption,
  MediaSkillSelection,
  ModelCapabilityMeta,
  ModelOption,
} from '../../types'

function inferIconKey(modelName: string): string {
  const n = modelName.toLowerCase()
  if (n.includes('claude')) return 'Anthropic'
  if (n.includes('gpt') || n.includes('dall-e') || n.includes('sora')) {
    return 'OpenAI'
  }
  if (n.includes('gemini') || n.includes('veo') || n.includes('imagen')) {
    return 'Google'
  }
  if (n.includes('flux')) return 'Flux'
  if (n.includes('kling')) return 'Kling'
  if (n.includes('qwen') || n.includes('wan')) return 'Qwen'
  if (n.includes('grok')) return 'XAI'
  if (n.includes('seed') || n.includes('doubao') || n.includes('jimeng')) {
    return 'Doubao'
  }
  if (n.includes('minimax') || n.includes('hailuo')) return 'Minimax'
  if (n.includes('midjourney')) return 'Midjourney'
  return 'OpenAI'
}

interface ChatMediaSkillPickerProps {
  kind: 'image' | 'video'
  selection?: MediaSkillSelection
  groups: GroupOption[]
  activeGroup: string
  activeGroupModels: ModelOption[]
  capabilities: Record<string, ModelCapabilityMeta>
  disabled?: boolean
  onChange: (selection?: MediaSkillSelection) => void
}

/**
 * Z-API inspired cascading media skill selector for Image / Video generation.
 * Only lists groups that actually contain matching image or video models so
 * users never see empty groups or unrelated chat models.
 */
export function ChatMediaSkillPicker({
  kind,
  selection,
  groups,
  activeGroup,
  activeGroupModels,
  capabilities,
  disabled = false,
  onChange,
}: ChatMediaSkillPickerProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [previewGroup, setPreviewGroup] = useState(
    selection?.group || activeGroup || groups[0]?.value || ''
  )
  const [search, setSearch] = useState('')

  // Load models for all available groups when the popover opens (sharing cache with ChatModelPicker).
  const groupQueries = useQueries({
    queries: groups.map((g) => ({
      queryKey: ['playground-models', g.value] as const,
      queryFn: () => getUserModels(g.value),
      enabled: open && g.value !== '' && g.value !== activeGroup,
      staleTime: 60_000,
    })),
  })

  const isAnyGroupLoading = groupQueries.some((q) => q.isLoading)

  const matchedByGroup = useMemo(() => {
    const map: Record<string, ModelOption[]> = {}
    groups.forEach((g, idx) => {
      const raw =
        g.value === activeGroup
          ? activeGroupModels
          : (groupQueries[idx]?.data ?? [])
      map[g.value] = raw.filter((m) => {
        const meta = capabilities[m.value]
        if (kind === 'image') {
          return (
            isLikelyImageModel(m.value, meta) ||
            Boolean(meta?.outputModalities?.includes('image'))
          )
        }
        return (
          isLikelyVideoModel(m.value, meta) ||
          Boolean(meta?.outputModalities?.includes('video'))
        )
      })
    })
    return map
  }, [groups, activeGroup, activeGroupModels, groupQueries, capabilities, kind])

  const availableGroups = useMemo(
    () => groups.filter((g) => (matchedByGroup[g.value]?.length ?? 0) > 0),
    [groups, matchedByGroup]
  )

  const resolvedPreviewGroup = useMemo(() => {
    if (previewGroup && availableGroups.some((g) => g.value === previewGroup)) {
      return previewGroup
    }
    if (
      selection?.group &&
      availableGroups.some((g) => g.value === selection.group)
    ) {
      return selection.group
    }
    if (activeGroup && availableGroups.some((g) => g.value === activeGroup)) {
      return activeGroup
    }
    return availableGroups[0]?.value || ''
  }, [previewGroup, availableGroups, selection?.group, activeGroup])

  const matchedModels = useMemo(
    () =>
      resolvedPreviewGroup ? (matchedByGroup[resolvedPreviewGroup] ?? []) : [],
    [matchedByGroup, resolvedPreviewGroup]
  )

  const visibleModels = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return matchedModels
    return matchedModels.filter((m) => m.label.toLowerCase().includes(q))
  }, [matchedModels, search])

  const Icon = kind === 'image' ? ImagePlus : Film
  const label = kind === 'image' ? t('Image Skill') : t('Video Skill')
  const offLabel =
    kind === 'image'
      ? t('Turn off image generation')
      : t('Turn off video generation')
  const isEnabled = Boolean(selection?.model)

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) {
          setPreviewGroup(selection?.group || activeGroup || '')
          setSearch('')
        }
      }}
    >
      <PopoverTrigger
        disabled={disabled}
        title={isEnabled ? `${label} · ${selection?.model}` : label}
        className={cn(
          'inline-flex h-7 max-w-[190px] cursor-pointer items-center gap-1.5 rounded-lg border px-2 text-xs font-medium transition-colors disabled:opacity-50',
          isEnabled
            ? 'border-primary/40 bg-primary/10 text-primary hover:bg-primary/15'
            : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground border-transparent bg-transparent'
        )}
      >
        <Icon className='size-3.5 shrink-0' />
        <span className='shrink-0'>{label}</span>
        {isEnabled && (
          <span className='min-w-0 truncate font-mono text-[11px] opacity-90'>
            {selection?.model}
          </span>
        )}
        <ChevronDown className='size-3 shrink-0 opacity-65' />
      </PopoverTrigger>

      <PopoverContent
        align='start'
        side='top'
        sideOffset={8}
        className='w-[min(460px,calc(100vw-1.5rem))] overflow-hidden p-0'
      >
        <div className='grid h-[272px] grid-cols-[152px_minmax(0,1fr)] divide-x'>
          {/* Left pane: Turn off + Groups containing matching media models only */}
          <div className='bg-muted/15 flex min-h-0 flex-col p-1.5'>
            <button
              type='button'
              onClick={() => {
                onChange(undefined)
                setOpen(false)
              }}
              className={cn(
                'mb-2 flex w-full cursor-pointer items-center justify-between gap-1.5 rounded-md px-2.5 py-1.5 text-left text-xs font-medium transition-colors',
                !isEnabled
                  ? 'bg-primary/12 text-primary'
                  : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground'
              )}
            >
              <span className='truncate'>{offLabel}</span>
              {!isEnabled && <Check className='size-3.5 shrink-0' />}
            </button>

            <div className='text-muted-foreground flex items-center justify-between px-2 pb-1 text-[10px] font-medium tracking-wider uppercase'>
              <span>{t('Group')}</span>
              {isAnyGroupLoading ? (
                <Loader2 className='size-3 animate-spin opacity-70' />
              ) : null}
            </div>

            <div className='min-h-0 flex-1 space-y-0.5 overflow-y-auto'>
              {availableGroups.map((g) => {
                const isPreview = g.value === resolvedPreviewGroup
                const isSelectedGroup = selection?.group === g.value
                const count = matchedByGroup[g.value]?.length ?? 0
                return (
                  <button
                    key={g.value}
                    type='button'
                    onMouseEnter={() => setPreviewGroup(g.value)}
                    onClick={() => setPreviewGroup(g.value)}
                    className={cn(
                      'flex w-full cursor-pointer items-center justify-between gap-1.5 rounded-md px-2 py-1.5 text-left text-xs transition-colors',
                      isPreview
                        ? 'bg-accent text-accent-foreground font-medium'
                        : 'text-foreground/80 hover:bg-muted/60'
                    )}
                  >
                    <span className='min-w-0 truncate'>
                      {g.label}
                      {isSelectedGroup && (
                        <span className='bg-primary ml-1.5 inline-block size-1.5 rounded-full align-middle' />
                      )}
                    </span>
                    <span className='text-muted-foreground flex shrink-0 items-center gap-0.5 text-[10px] tabular-nums'>
                      <span>{count}</span>
                      <ChevronRight className='size-3 opacity-60' />
                    </span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Right pane: Matching media models in preview group */}
          <div className='flex min-h-0 flex-col'>
            <div className='border-border/50 flex items-center gap-1.5 border-b px-2.5 py-2'>
              <div className='relative flex-1'>
                <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2' />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t('Search models...')}
                  className='h-7 pl-7 text-xs'
                />
              </div>
            </div>

            <div className='min-h-0 flex-1 overflow-y-auto p-1.5'>
              {(() => {
                if (availableGroups.length === 0 && isAnyGroupLoading) {
                  return (
                    <div className='text-muted-foreground flex h-full items-center justify-center gap-1.5 text-xs'>
                      <Loader2 className='size-3.5 animate-spin' />
                      <span>{t('Loading...')}</span>
                    </div>
                  )
                }
                if (availableGroups.length === 0) {
                  return (
                    <div className='text-muted-foreground flex h-full flex-col items-center justify-center gap-1 px-4 text-center text-xs'>
                      <span className='text-foreground/80 font-medium'>
                        {kind === 'image'
                          ? t('No image models available')
                          : t('No video models available')}
                      </span>
                    </div>
                  )
                }
                if (visibleModels.length === 0) {
                  return (
                    <div className='text-muted-foreground flex h-full flex-col items-center justify-center gap-1.5 px-3 text-center text-xs'>
                      <span>{t('No matching models found')}</span>
                    </div>
                  )
                }
                return (
                  <div className='space-y-0.5'>
                    {visibleModels.map((m) => {
                      const isSelected =
                        selection?.group === resolvedPreviewGroup &&
                        selection?.model === m.value
                      return (
                        <button
                          key={m.value}
                          type='button'
                          onClick={() => {
                            onChange({
                              group: resolvedPreviewGroup,
                              model: m.value,
                            })
                            setOpen(false)
                          }}
                          className={cn(
                            'flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors',
                            isSelected
                              ? 'bg-primary/10 text-primary font-medium'
                              : 'text-foreground/90 hover:bg-muted/70'
                          )}
                        >
                          <span className='shrink-0'>
                            {getLobeIcon(inferIconKey(m.value), 15)}
                          </span>
                          <span className='min-w-0 flex-1 truncate font-mono text-[11.5px]'>
                            {m.label}
                          </span>
                          <span className='bg-muted text-muted-foreground shrink-0 rounded px-1 py-0.5 text-[9.5px] font-medium'>
                            {kind === 'image' ? 'IMG' : 'VID'}
                          </span>
                          {isSelected && <Check className='size-3.5 shrink-0' />}
                        </button>
                      )
                    })}
                  </div>
                )
              })()}
            </div>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
