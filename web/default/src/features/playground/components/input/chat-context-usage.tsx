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
import { Loader2, Minimize2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { cn } from '@/lib/utils'

import {
  estimateConversationTokens,
  guessModelContextWindow,
} from '../../lib/storage/conversation-store'
import type { Message } from '../../types'

function formatTokenCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`
  return String(n)
}

type ChatContextUsageProps = {
  messages: Message[]
  model: string
  systemPrompt?: string
  disabled?: boolean
  isCompacting?: boolean
  onCompact: () => Promise<void>
}

/**
 * Z-API-style circular context-window meter with one-click conversation compaction.
 */
export function ChatContextUsage({
  messages,
  model,
  systemPrompt,
  disabled = false,
  isCompacting = false,
  onCompact,
}: ChatContextUsageProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)

  const stats = useMemo(
    () => estimateConversationTokens(messages, systemPrompt),
    [messages, systemPrompt]
  )
  const capacity = useMemo(() => guessModelContextWindow(model), [model])
  const percent = Math.min(100, Math.ceil((stats.total / capacity) * 100))
  const canCompact = messages.length >= 4 && !disabled && !isCompacting

  const ringColor =
    percent >= 85
      ? 'text-destructive'
      : percent >= 60
        ? 'text-amber-500'
        : 'text-primary'

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={t('Context usage')}
        title={t('Context usage')}
        className='text-muted-foreground hover:bg-muted/70 hover:text-foreground inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2 font-mono text-[11px] tabular-nums transition-colors'
      >
        {isCompacting ? (
          <Loader2 className='text-primary size-3.5 animate-spin' />
        ) : (
          <svg
            width='14'
            height='14'
            viewBox='0 0 24 24'
            aria-hidden='true'
            className={cn('shrink-0', ringColor)}
          >
            <circle
              cx='12'
              cy='12'
              r='9'
              fill='none'
              stroke='currentColor'
              opacity='0.22'
              strokeWidth='3'
            />
            <circle
              cx='12'
              cy='12'
              r='9'
              fill='none'
              stroke='currentColor'
              strokeWidth='3'
              strokeDasharray={`${percent * 0.5655} 56.55`}
              transform='rotate(-90 12 12)'
            />
          </svg>
        )}
        <span>{percent}%</span>
      </PopoverTrigger>

      <PopoverContent align='end' side='top' sideOffset={8} className='w-72 p-3.5'>
        <div className='flex items-center justify-between'>
          <span className='text-foreground text-xs font-semibold'>
            {t('Context usage')}
          </span>
          <span className={cn('font-mono text-xs font-semibold tabular-nums', ringColor)}>
            {percent}%
          </span>
        </div>

        <dl className='mt-3 grid grid-cols-2 gap-y-1.5 text-xs'>
          <dt className='text-muted-foreground'>{t('Estimated tokens')}</dt>
          <dd className='text-right font-mono tabular-nums'>
            {formatTokenCount(stats.total)}
          </dd>
          <dt className='text-muted-foreground'>{t('Model window')}</dt>
          <dd className='text-right font-mono tabular-nums'>
            {formatTokenCount(capacity)}
          </dd>
          <dt className='text-muted-foreground'>{t('History & prompt')}</dt>
          <dd className='text-right font-mono tabular-nums'>
            {formatTokenCount(stats.history + stats.system)}
          </dd>
          {stats.images > 0 && (
            <>
              <dt className='text-muted-foreground'>{t('Images')}</dt>
              <dd className='text-right font-mono tabular-nums'>
                {formatTokenCount(stats.images)}
              </dd>
            </>
          )}
        </dl>

        <Button
          type='button'
          size='sm'
          variant='outline'
          disabled={!canCompact}
          onClick={async () => {
            await onCompact()
            setOpen(false)
          }}
          className='mt-3 w-full gap-1.5'
        >
          {isCompacting ? (
            <Loader2 className='size-3.5 animate-spin' />
          ) : (
            <Minimize2 className='size-3.5' />
          )}
          <span>{t('Compact context')}</span>
        </Button>
        <p className='text-muted-foreground mt-2 text-[10.5px] leading-relaxed'>
          {t(
            'Summarizes earlier turns into a compact memory note using the current model so long chats stay fast and focused.'
          )}
        </p>
      </PopoverContent>
    </Popover>
  )
}
