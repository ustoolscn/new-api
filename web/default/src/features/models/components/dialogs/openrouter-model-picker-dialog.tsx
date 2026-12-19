/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import { Check, Loader2, RefreshCw, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

import {
  formatContextLength,
  formatUsdPerMillion,
  matchOpenRouterModel,
} from '../../lib/openrouter-match'
import type { OpenRouterCatalogModel } from '../../types'

type OpenRouterModelPickerDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialQuery?: string
  catalog: OpenRouterCatalogModel[]
  loading: boolean
  refreshing: boolean
  errorMessage?: string | null
  onRefresh: () => void
  onSelect: (item: OpenRouterCatalogModel) => void
}

export function OpenRouterModelPickerDialog({
  open,
  onOpenChange,
  initialQuery = '',
  catalog,
  loading,
  refreshing,
  errorMessage,
  onRefresh,
  onSelect,
}: OpenRouterModelPickerDialogProps) {
  const { t } = useTranslation()
  const [query, setQuery] = useState(initialQuery)
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const matchInfo = useMemo(
    () => (initialQuery ? matchOpenRouterModel(catalog, initialQuery) : null),
    [catalog, initialQuery]
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return catalog.slice(0, 80)
    return catalog
      .filter((item) => {
        const haystack =
          `${item.id} ${item.slug} ${item.name} ${item.provider} ${item.tags.join(' ')}`.toLowerCase()
        return haystack.includes(q)
      })
      .slice(0, 80)
  }, [catalog, query])

  const selectedItem = useMemo(
    () => catalog.find((item) => item.id === selectedId) ?? null,
    [catalog, selectedId]
  )

  const handleConfirm = () => {
    if (!selectedItem) return
    onSelect(selectedItem)
    onOpenChange(false)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (nextOpen) {
          setQuery(initialQuery)
          setSelectedId(
            matchInfo?.status === 'matched'
              ? (matchInfo.candidates[0]?.id ?? null)
              : null
          )
        }
        onOpenChange(nextOpen)
      }}
      title={t('Select from OpenRouter Catalog')}
      description={t(
        'Parameters will be auto-filled into the form for review and editing before saving.'
      )}
      contentClassName='sm:max-w-3xl'
      contentHeight='auto'
      footer={
        <>
          <Button variant='outline' onClick={() => onOpenChange(false)}>
            {t('Cancel')}
          </Button>
          <Button disabled={!selectedItem} onClick={handleConfirm}>
            <Check className='size-4' />
            {t('Fill Parameters')}
          </Button>
        </>
      }
    >
      <div className='space-y-3'>
        <div className='flex items-center gap-2'>
          <div className='relative flex-1'>
            <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2' />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t(
                'Search OpenRouter model ID, name, or provider...'
              )}
              className='pl-8'
            />
          </div>
          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={loading || refreshing}
            onClick={onRefresh}
            className='shrink-0 gap-1.5'
          >
            <RefreshCw
              className={cn('size-3.5', refreshing && 'animate-spin')}
            />
            {t('Refresh Catalog')}
          </Button>
        </div>

        {errorMessage && (
          <div className='border-destructive/40 bg-destructive/10 text-destructive rounded-lg border px-3 py-2 text-xs'>
            {errorMessage}
          </div>
        )}

        <div className='border-border/70 max-h-[380px] overflow-y-auto rounded-lg border'>
          {loading ? (
            <div className='text-muted-foreground flex items-center justify-center gap-2 py-12 text-sm'>
              <Loader2 className='size-4 animate-spin' />
              {t('Loading OpenRouter catalog...')}
            </div>
          ) : filtered.length === 0 ? (
            <div className='text-muted-foreground py-12 text-center text-sm'>
              {t('No matching OpenRouter models found.')}
            </div>
          ) : (
            <div className='divide-border/60 divide-y'>
              {filtered.map((item) => {
                const isSelected = selectedId === item.id
                return (
                  <button
                    key={item.id}
                    type='button'
                    onClick={() => setSelectedId(item.id)}
                    onDoubleClick={() => {
                      onSelect(item)
                      onOpenChange(false)
                    }}
                    className={cn(
                      'hover:bg-muted/50 flex w-full flex-col gap-1.5 px-3.5 py-2.5 text-left transition-colors',
                      isSelected && 'bg-primary/8'
                    )}
                  >
                    <div className='flex flex-wrap items-center justify-between gap-2'>
                      <div className='flex min-w-0 items-center gap-2'>
                        <span className='text-foreground truncate text-sm font-medium'>
                          {item.name}
                        </span>
                        <span className='text-muted-foreground truncate font-mono text-xs'>
                          {item.id}
                        </span>
                      </div>
                      <div className='text-muted-foreground flex shrink-0 items-center gap-2 font-mono text-xs tabular-nums'>
                        <span>{formatContextLength(item.context_length)}</span>
                        <span>·</span>
                        <span>
                          {formatUsdPerMillion(item.prompt_per_million)} /{' '}
                          {formatUsdPerMillion(item.completion_per_million)}
                        </span>
                      </div>
                    </div>

                    <div className='flex flex-wrap items-center gap-1.5'>
                      {item.provider && (
                        <Badge variant='secondary' className='text-[11px]'>
                          {item.provider}
                        </Badge>
                      )}
                      {item.tags.slice(0, 5).map((tag) => (
                        <Badge
                          key={tag}
                          variant='outline'
                          className='text-[11px]'
                        >
                          {tag}
                        </Badge>
                      ))}
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </Dialog>
  )
}
