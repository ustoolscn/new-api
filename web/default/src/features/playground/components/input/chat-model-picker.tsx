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
import {
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Loader2,
  Search,
  Sparkles,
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

function inferIconKey(modelName: string): string {
  const n = modelName.toLowerCase()
  if (n.includes('claude')) return 'Anthropic'
  if (n.includes('gpt') || n.includes('o1') || n.includes('o3') || n.includes('dall-e') || n.includes('sora')) return 'OpenAI'
  if (n.includes('gemini') || n.includes('veo') || n.includes('imagen')) return 'Google'
  if (n.includes('deepseek')) return 'DeepSeek'
  if (n.includes('qwen')) return 'Qwen'
  if (n.includes('glm')) return 'Zhipu'
  if (n.includes('grok')) return 'XAI'
  if (n.includes('kimi') || n.includes('moonshot')) return 'Moonshot'
  if (n.includes('flux')) return 'Flux'
  return 'OpenAI'
}

import { getUserModels } from '../../api'
import {
  isLikelyImageModel,
  isLikelyVideoModel,
} from '../../lib/storage/conversation-store'
import type {
  GroupOption,
  ModelCapabilityMeta,
  ModelOption,
  ReasoningEffort,
} from '../../types'

const REASONING_OPTIONS: Array<{ value: ReasoningEffort; labelKey: string }> = [
  { value: '', labelKey: 'Default' },
  { value: 'low', labelKey: 'Low' },
  { value: 'medium', labelKey: 'Medium' },
  { value: 'high', labelKey: 'High' },
]

type ChatModelPickerProps = {
  groups: GroupOption[]
  groupValue: string
  models: ModelOption[]
  modelValue: string
  reasoningEffort: ReasoningEffort
  capabilities?: Record<string, ModelCapabilityMeta>
  disabled?: boolean
  isLoading?: boolean
  onSelectGroupAndModel: (group: string, model: string) => void
  onReasoningChange: (effort: ReasoningEffort) => void
}

/**
 * Compact Z-API-inspired unified Group + Model + Reasoning Effort picker.
 * Hovering or clicking a group previews its models on the right; choosing a
 * model applies both group and model atomically.
 */
export function ChatModelPicker({
  groups,
  groupValue,
  models,
  modelValue,
  reasoningEffort,
  capabilities = {},
  disabled = false,
  isLoading = false,
  onSelectGroupAndModel,
  onReasoningChange,
}: ChatModelPickerProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [previewGroup, setPreviewGroup] = useState(groupValue || groups[0]?.value || '')
  const [search, setSearch] = useState('')

  const activePreviewGroup =
    previewGroup && groups.some((g) => g.value === previewGroup)
      ? previewGroup
      : groupValue || groups[0]?.value || ''

  const previewModelsQuery = useQuery({
    queryKey: ['playground-models', activePreviewGroup],
    queryFn: () => getUserModels(activePreviewGroup),
    enabled: open && activePreviewGroup !== '' && activePreviewGroup !== groupValue,
    staleTime: 60_000,
  })

  const previewModels =
    activePreviewGroup === groupValue
      ? models
      : (previewModelsQuery.data ?? [])

  const filteredModels = useMemo(() => {
    const q = search.trim().toLowerCase()
    const chatFirst = [...previewModels].sort((a, b) => {
      const aMedia =
        isLikelyImageModel(a.value, capabilities[a.value]) ||
        isLikelyVideoModel(a.value, capabilities[a.value])
          ? 1
          : 0
      const bMedia =
        isLikelyImageModel(b.value, capabilities[b.value]) ||
        isLikelyVideoModel(b.value, capabilities[b.value])
          ? 1
          : 0
      return aMedia - bMedia
    })
    if (!q) return chatFirst
    return chatFirst.filter((m) => m.label.toLowerCase().includes(q))
  }, [previewModels, search, capabilities])

  const reasoningLabel =
    reasoningEffort === 'low'
      ? t('Low')
      : reasoningEffort === 'medium'
        ? t('Medium')
        : reasoningEffort === 'high'
          ? t('High')
          : ''

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) {
          setPreviewGroup(groupValue || groups[0]?.value || '')
          setSearch('')
        }
      }}
    >
      <PopoverTrigger
        disabled={disabled}
        className='border-border/70 bg-background/80 hover:bg-muted/70 text-foreground inline-flex h-7 max-w-[240px] cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors disabled:opacity-50'
      >
        {modelValue ? (
          <span className='shrink-0'>
            {getLobeIcon(inferIconKey(modelValue), 14)}
          </span>
        ) : (
          <Sparkles className='text-primary size-3.5 shrink-0' />
        )}
        <span className='min-w-0 truncate font-mono text-[11.5px]'>
          {isLoading
            ? t('Loading...')
            : modelValue || t('Select model')}
        </span>
        {reasoningLabel && (
          <span className='bg-primary/10 text-primary hidden shrink-0 rounded px-1 py-0.5 text-[10px] font-medium sm:inline'>
            {reasoningLabel}
          </span>
        )}
        <ChevronDown className='text-muted-foreground size-3.5 shrink-0' />
      </PopoverTrigger>

      <PopoverContent
        align='end'
        side='top'
        sideOffset={8}
        className='w-[min(520px,calc(100vw-1.5rem))] overflow-hidden p-0'
      >
        {/* Top bar: Reasoning effort selector */}
        <div className='border-border/60 bg-muted/25 flex items-center justify-between gap-2 border-b px-3 py-2'>
          <span className='text-muted-foreground inline-flex items-center gap-1.5 text-[11px] font-medium'>
            <Brain className='text-primary size-3.5' />
            {t('Reasoning effort')}
          </span>
          <div className='bg-muted/70 inline-flex items-center rounded-md p-0.5'>
            {REASONING_OPTIONS.map((opt) => {
              const active = reasoningEffort === opt.value
              return (
                <button
                  key={opt.value || 'default'}
                  type='button'
                  onClick={() => onReasoningChange(opt.value)}
                  className={cn(
                    'cursor-pointer rounded px-2 py-0.5 text-[11px] font-medium transition-colors',
                    active
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {t(opt.labelKey)}
                </button>
              )
            })}
          </div>
        </div>

        {/* Cascading split pane: Groups (left) -> Models (right) */}
        <div className='grid h-[288px] grid-cols-[155px_minmax(0,1fr)] divide-x'>
          {/* Groups column */}
          <div className='bg-muted/15 flex min-h-0 flex-col'>
            <div className='text-muted-foreground px-3 pt-2.5 pb-1.5 text-[10px] font-medium tracking-wider uppercase'>
              {t('Group')}
            </div>
            <div className='min-h-0 flex-1 space-y-0.5 overflow-y-auto px-1.5 pb-2'>
              {groups.map((g) => {
                const isPreview = g.value === activePreviewGroup
                const isSelected = g.value === groupValue
                return (
                  <button
                    key={g.value}
                    type='button'
                    onMouseEnter={() => setPreviewGroup(g.value)}
                    onClick={() => setPreviewGroup(g.value)}
                    className={cn(
                      'flex w-full cursor-pointer items-center justify-between gap-1.5 rounded-md px-2 py-1.5 text-left text-xs transition-colors',
                      isPreview
                        ? 'bg-muted text-foreground font-medium'
                        : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground'
                    )}
                  >
                    <span className='min-w-0 truncate'>
                      {g.label}
                      {isSelected ? ' ·' : ''}
                    </span>
                    <span className='text-muted-foreground flex shrink-0 items-center gap-0.5 font-mono text-[10px]'>
                      {g.ratio}x
                      <ChevronRight className='size-3 opacity-60' />
                    </span>
                  </button>
                )
              })}
              {groups.length === 0 && (
                <p className='text-muted-foreground px-2 py-3 text-xs'>
                  {t('No groups')}
                </p>
              )}
            </div>
          </div>

          {/* Models column */}
          <div className='flex min-h-0 flex-col'>
            <div className='border-border/50 flex items-center gap-2 border-b px-2.5 py-2'>
              <div className='relative flex-1'>
                <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2' />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t('Search models...')}
                  className='h-7 pl-7 text-xs'
                />
              </div>
              <span className='text-muted-foreground shrink-0 font-mono text-[10px] tabular-nums'>
                {filteredModels.length}
              </span>
            </div>

            <div className='min-h-0 flex-1 space-y-0.5 overflow-y-auto p-1.5'>
              {previewModelsQuery.isLoading && activePreviewGroup !== groupValue ? (
                <div className='text-muted-foreground flex h-full items-center justify-center gap-1.5 text-xs'>
                  <Loader2 className='size-3.5 animate-spin' />
                  <span>{t('Loading...')}</span>
                </div>
              ) : filteredModels.length === 0 ? (
                <div className='text-muted-foreground flex h-full items-center justify-center text-xs'>
                  {t('No models available')}
                </div>
              ) : (
                filteredModels.map((m) => {
                  const isCurrent =
                    activePreviewGroup === groupValue && m.value === modelValue
                  const isImg = isLikelyImageModel(
                    m.value,
                    capabilities[m.value]
                  )
                  const isVid = isLikelyVideoModel(
                    m.value,
                    capabilities[m.value]
                  )
                  return (
                    <button
                      key={m.value}
                      type='button'
                      onClick={() => {
                        onSelectGroupAndModel(activePreviewGroup, m.value)
                        setOpen(false)
                      }}
                      className={cn(
                        'flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors',
                        isCurrent
                          ? 'bg-primary/10 text-primary font-medium'
                          : 'hover:bg-muted/70 text-foreground'
                      )}
                    >
                      <span className='shrink-0'>
                        {getLobeIcon(inferIconKey(m.value), 15)}
                      </span>
                      <span className='min-w-0 flex-1 truncate font-mono text-[11.5px]'>
                        {m.label}
                      </span>
                      {(isImg || isVid) && (
                        <span className='bg-muted text-muted-foreground shrink-0 rounded px-1 py-0.5 text-[9.5px]'>
                          {isVid ? 'VID' : 'IMG'}
                        </span>
                      )}
                      {isCurrent && <Check className='size-3.5 shrink-0' />}
                    </button>
                  )
                })
              )}
            </div>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
