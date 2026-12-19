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
import { Link, useNavigate } from '@tanstack/react-router'
import {
  ChevronsUpDown,
  LogOut,
  Plus,
  Settings,
  User,
  Wallet,
} from 'lucide-react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { SignOutDialog } from '@/components/sign-out-dialog'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { SidebarFooter, useSidebar } from '@/components/ui/sidebar'
import useDialogState from '@/hooks/use-dialog'
import { useIsSidebarModuleVisible } from '@/hooks/use-sidebar-config'
import { useUserDisplay } from '@/hooks/use-user-display'
import { getUserAvatarFallback, getUserAvatarStyle } from '@/lib/avatar'
import { formatQuota } from '@/lib/format'
import { ROLE } from '@/lib/roles'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

/**
 * Compact balance readout + account menu anchored at the bottom of the sidebar
 * (Vercel / Linear / Anthropic console pattern).
 */
export function SidebarAccountFooter() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [signOutOpen, setSignOutOpen] = useDialogState()
  const { state, isMobile, setOpenMobile } = useSidebar()
  const isCollapsed = state === 'collapsed' && !isMobile

  const user = useAuthStore((s) => s.auth.user)
  const { displayName, roleLabel } = useUserDisplay(user)
  const isSuperAdmin = user?.role === ROLE.SUPER_ADMIN
  const isWalletVisible = useIsSidebarModuleVisible('/wallet')
  const remainQuota = Number(user?.quota ?? 0)

  const avatarName = user?.username || displayName
  const avatarFallback = getUserAvatarFallback(avatarName)
  const avatarStyle = useMemo(
    () => getUserAvatarStyle(avatarName),
    [avatarName]
  )

  return (
    <>
      <SidebarFooter className='border-sidebar-border/60 gap-2 border-t p-2'>
        {!isCollapsed && isWalletVisible && (
          <div className='border-sidebar-border/70 bg-sidebar-accent/40 flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2'>
            <div className='min-w-0'>
              <div className='text-muted-foreground text-[10px] font-medium tracking-wider uppercase'>
                {t('Credit remaining')}
              </div>
              <div className='text-foreground mt-0.5 truncate font-mono text-sm font-semibold tabular-nums'>
                {formatQuota(remainQuota)}
              </div>
            </div>
            <Link
              to='/wallet'
              onClick={() => setOpenMobile(false)}
              title={t('Top up')}
              aria-label={t('Top up')}
              className='bg-primary/12 text-primary hover:bg-primary hover:text-primary-foreground flex size-7 shrink-0 items-center justify-center rounded-lg transition-colors'
            >
              <Plus className='size-3.5' />
            </Link>
          </div>
        )}

        <DropdownMenu modal={false}>
          <DropdownMenuTrigger
            render={
              <button
                type='button'
                className={cn(
                  'hover:bg-sidebar-accent flex w-full items-center gap-2.5 rounded-xl p-1.5 text-left transition-colors outline-none',
                  isCollapsed && 'justify-center px-0'
                )}
              />
            }
          >
            <Avatar className='size-7 shrink-0'>
              <AvatarFallback
                className='text-[11px] font-semibold text-white'
                style={avatarStyle}
              >
                {avatarFallback}
              </AvatarFallback>
            </Avatar>
            {!isCollapsed && (
              <>
                <div className='min-w-0 flex-1'>
                  <div className='text-foreground truncate text-xs font-semibold'>
                    {displayName}
                  </div>
                  <div className='text-muted-foreground truncate text-[11px]'>
                    {user?.group ? `${roleLabel} · ${user.group}` : roleLabel}
                  </div>
                </div>
                <ChevronsUpDown className='text-muted-foreground size-3.5 shrink-0' />
              </>
            )}
          </DropdownMenuTrigger>

          <DropdownMenuContent
            side={isCollapsed ? 'right' : 'top'}
            align={isCollapsed ? 'end' : 'start'}
            sideOffset={8}
            className='w-56'
          >
            <div className='px-2 py-1.5'>
              <p className='text-foreground truncate text-sm font-medium'>
                {displayName}
              </p>
              <p className='text-muted-foreground truncate text-xs'>
                {user?.email || `@${user?.username ?? ''}`}
              </p>
            </div>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => {
                setOpenMobile(false)
                void navigate({ to: '/profile' })
              }}
            >
              <User className='size-4' />
              {t('Profile')}
            </DropdownMenuItem>
            {isWalletVisible && (
              <DropdownMenuItem
                onClick={() => {
                  setOpenMobile(false)
                  void navigate({ to: '/wallet' })
                }}
              >
                <Wallet className='size-4' />
                {t('Wallet')}
              </DropdownMenuItem>
            )}
            {isSuperAdmin && (
              <DropdownMenuItem
                onClick={() => {
                  setOpenMobile(false)
                  void navigate({
                    to: '/system-settings/site/$section',
                    params: { section: 'system-info' },
                  })
                }}
              >
                <Settings className='size-4' />
                {t('System Settings')}
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant='destructive'
              onClick={() => setSignOutOpen(true)}
            >
              <LogOut className='size-4' />
              {t('Sign out')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarFooter>

      <SignOutDialog open={!!signOutOpen} onOpenChange={setSignOutOpen} />
    </>
  )
}
