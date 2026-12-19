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
import { Sparkles, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

import { SYSTEM_PROMPT_PRESETS } from '../../constants'

type SystemPromptPopoverProps = {
  value: string
  disabled?: boolean
  onChange: (value: string) => void
}

export function SystemPromptPopover({
  value,
  disabled = false,
  onChange,
}: SystemPromptPopoverProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const hasPrompt = value.trim().length > 0

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        disabled={disabled}
        className={cn(
          'inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors disabled:opacity-50',
          hasPrompt
            ? 'bg-primary/10 text-primary hover:bg-primary/15'
            : 'text-muted-foreground hover:bg-muted hover:text-foreground'
        )}
        title={t('System prompt')}
      >
        <Sparkles className='size-3.5' />
        <span className='hidden sm:inline'>{t('Persona')}</span>
        {hasPrompt && <span className='bg-primary size-1.5 rounded-full' />}
      </PopoverTrigger>

      <PopoverContent align='end' sideOffset={8} className='w-[360px] p-3.5'>
        <div className='flex items-center justify-between gap-2'>
          <span className='text-foreground text-xs font-semibold'>
            {t('System prompt & persona')}
          </span>
          {hasPrompt && (
            <Button
              type='button'
              variant='ghost'
              size='xs'
              className='text-muted-foreground h-6 gap-1 px-1.5 text-[11px]'
              onClick={() => onChange('')}
            >
              <X className='size-3' />
              {t('Clear')}
            </Button>
          )}
        </div>

        <div className='mt-2.5 flex flex-wrap gap-1.5'>
          {SYSTEM_PROMPT_PRESETS.map((preset) => {
            const isMatch = value.trim() === preset.prompt.trim()
            return (
              <button
                key={preset.id}
                type='button'
                onClick={() => onChange(preset.prompt)}
                className={cn(
                  'cursor-pointer rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors',
                  isMatch
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-border/70 text-muted-foreground hover:bg-muted hover:text-foreground'
                )}
              >
                {t(preset.labelKey)}
              </button>
            )
          })}
        </div>

        <Textarea
          rows={4}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={t(
            'Define role, tone, or output format for this conversation...'
          )}
          className='mt-2.5 resize-none text-xs leading-relaxed'
        />
      </PopoverContent>
    </Popover>
  )
}
