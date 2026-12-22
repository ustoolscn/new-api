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
import { CircleAlert } from 'lucide-react'
import * as React from 'react'
import { useTranslation } from 'react-i18next'

import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

interface FieldHelpTooltipProps {
  children: React.ReactNode
  className?: string
  contentClassName?: string
  ariaLabel?: string
}

/**
 * Compact exclamation-circle help trigger that keeps setting descriptions out
 * of the vertical form grid until hovered, focused or tapped.
 */
export function FieldHelpTooltip({
  children,
  className,
  contentClassName,
  ariaLabel,
}: FieldHelpTooltipProps) {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState<'pointer' | 'tap' | null>(null)
  const triggerId = React.useId()

  if (children === null || children === undefined || children === '') {
    return null
  }

  return (
    <TooltipProvider delay={120}>
      <Tooltip
        open={open !== null}
        triggerId={triggerId}
        onOpenChange={(next, details) => {
          // A touch tap can end with a synthetic mouseleave.
          if (open === 'tap' && details.reason === 'trigger-hover') return
          setOpen(next ? 'pointer' : null)
        }}
      >
        <TooltipTrigger
          id={triggerId}
          closeOnClick={false}
          render={
            <button
              type='button'
              aria-label={ariaLabel ?? t('Details')}
              onMouseDown={(event) => {
                // Keep label clicks from toggling a sibling Switch or stealing focus
                event.preventDefault()
                event.stopPropagation()
              }}
              onClick={(event) => {
                event.preventDefault()
                event.stopPropagation()
                // Touch has no hover. A mouse press should keep the help
                // that already opened on hover visible.
                const tap =
                  (event.nativeEvent as PointerEvent).pointerType === 'touch'
                if (tap)
                  setOpen((visible) => (visible === 'tap' ? null : 'tap'))
                else setOpen('pointer')
              }}
              className={cn(
                'text-muted-foreground/65 hover:text-primary focus-visible:text-primary focus-visible:ring-ring inline-flex size-4 shrink-0 cursor-help items-center justify-center rounded-full transition-colors focus-visible:ring-1 focus-visible:outline-none',
                className
              )}
            />
          }
        >
          <CircleAlert className='size-3.5' />
        </TooltipTrigger>
        <TooltipContent
          side='top'
          align='start'
          className={cn(
            'block max-w-[min(20rem,calc(100vw-1rem))] px-3 py-2 text-left text-xs leading-relaxed font-normal whitespace-pre-line sm:max-w-sm',
            contentClassName
          )}
        >
          <div className='space-y-1'>{children}</div>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
