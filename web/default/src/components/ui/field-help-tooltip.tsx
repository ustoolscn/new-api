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
 * of the vertical form grid until hovered or focused.
 */
export function FieldHelpTooltip({
  children,
  className,
  contentClassName,
  ariaLabel = 'Help',
}: FieldHelpTooltipProps) {
  if (children === null || children === undefined || children === '') {
    return null
  }

  return (
    <TooltipProvider delay={120}>
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type='button'
              aria-label={ariaLabel}
              onMouseDown={(event) => {
                // Keep label clicks from toggling a sibling Switch or stealing focus
                event.preventDefault()
                event.stopPropagation()
              }}
              onClick={(event) => {
                event.preventDefault()
                event.stopPropagation()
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
            'block max-w-xs px-3 py-2 text-left text-xs leading-relaxed font-normal whitespace-pre-line sm:max-w-sm',
            contentClassName
          )}
        >
          <div className='space-y-1'>{children}</div>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
