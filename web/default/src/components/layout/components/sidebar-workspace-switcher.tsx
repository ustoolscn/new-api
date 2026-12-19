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
import { useNavigate } from '@tanstack/react-router'
import { Layers, ShieldCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { SidebarHeader, useSidebar } from '@/components/ui/sidebar'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

import type { SidebarWorkspace } from '../types'

interface SidebarWorkspaceSwitcherProps {
  workspace: SidebarWorkspace
  adminDefaultUrl: string | null
}

/**
 * Dual-perspective workspace switcher (Developer Workspace vs Platform Admin).
 * Only rendered for accounts with admin capabilities.
 */
export function SidebarWorkspaceSwitcher({
  workspace,
  adminDefaultUrl,
}: SidebarWorkspaceSwitcherProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { state, isMobile, setOpenMobile } = useSidebar()
  const isCollapsed = state === 'collapsed' && !isMobile

  const switchTo = (target: SidebarWorkspace) => {
    if (target === workspace) return
    setOpenMobile(false)
    if (target === 'admin') {
      void navigate({ to: (adminDefaultUrl || '/channels') as never })
    } else {
      void navigate({
        to: '/dashboard/$section',
        params: { section: 'overview' },
      })
    }
  }

  if (isCollapsed) {
    const nextWorkspace: SidebarWorkspace =
      workspace === 'admin' ? 'developer' : 'admin'
    const label =
      nextWorkspace === 'admin'
        ? t('Switch to Admin Console')
        : t('Switch to Workspace')

    return (
      <SidebarHeader className='px-1.5 pt-2 pb-1'>
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type='button'
                onClick={() => switchTo(nextWorkspace)}
                aria-label={label}
                className={cn(
                  'mx-auto flex size-8 items-center justify-center rounded-lg border transition-colors',
                  workspace === 'admin'
                    ? 'border-primary/40 bg-primary/15 text-primary'
                    : 'border-sidebar-border bg-sidebar-accent/50 text-sidebar-foreground hover:bg-sidebar-accent'
                )}
              />
            }
          >
            {workspace === 'admin' ? (
              <ShieldCheck className='size-4' />
            ) : (
              <Layers className='size-4' />
            )}
          </TooltipTrigger>
          <TooltipContent side='right'>{label}</TooltipContent>
        </Tooltip>
      </SidebarHeader>
    )
  }

  return (
    <SidebarHeader className='px-2.5 pt-2.5 pb-1'>
      <div
        role='tablist'
        aria-label={t('Workspace switcher')}
        className='border-sidebar-border/80 bg-sidebar-accent/40 grid grid-cols-2 gap-1 rounded-xl border p-1'
      >
        <button
          type='button'
          role='tab'
          aria-selected={workspace === 'developer'}
          onClick={() => switchTo('developer')}
          className={cn(
            'flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium transition-all',
            workspace === 'developer'
              ? 'bg-background text-foreground shadow-xs ring-1 ring-black/5 dark:ring-white/10'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          <Layers className='size-3.5 shrink-0' />
          <span className='truncate'>{t('Workspace')}</span>
        </button>

        <button
          type='button'
          role='tab'
          aria-selected={workspace === 'admin'}
          onClick={() => switchTo('admin')}
          className={cn(
            'flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium transition-all',
            workspace === 'admin'
              ? 'bg-primary text-primary-foreground shadow-xs'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          <ShieldCheck className='size-3.5 shrink-0' />
          <span className='truncate'>{t('Admin')}</span>
        </button>
      </div>
    </SidebarHeader>
  )
}
