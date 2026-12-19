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
import { Link, useLocation, useNavigate } from '@tanstack/react-router'
import { ChevronLeft, Layers, Menu, Plus, ShieldCheck, Wallet } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { LanguageSwitcher } from '@/components/language-switcher'
import { HeaderNotificationBell } from '@/components/notification-popover'
import { ProfileDropdown } from '@/components/profile-dropdown'
import { ThemeSwitch } from '@/components/theme-switch'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { getReferralOverview } from '@/features/referrals/api'
import { SYSTEM_SETTINGS_DOMAINS } from '@/features/system-settings/config/settings-domains'
import { useSidebarView } from '@/hooks/use-sidebar-view'
import { useTopNavLinks } from '@/hooks/use-top-nav-links'
import { formatQuota } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import type { NavItem, TopNavLink } from '../types'
import { SystemBrand } from './system-brand'

type AppHeaderProps = {
  navLinks?: TopNavLink[]
  showTopNav?: boolean
  leftContent?: React.ReactNode
  showSearch?: boolean
  rightContent?: React.ReactNode
  showNotifications?: boolean
  showProfileDropdown?: boolean
}

type FlatNavTab = {
  title: string
  url: string
  icon?: React.ElementType
  isExternal?: boolean
}

function isTabActive(pathname: string, url: string): boolean {
  if (url === '/dashboard/overview') {
    return pathname === '/dashboard' || pathname === '/dashboard/overview'
  }
  if (url === '/dashboard/models') {
    return (
      pathname === '/dashboard/models' ||
      pathname === '/dashboard/flow' ||
      pathname === '/dashboard/users'
    )
  }
  if (url === '/usage-logs') {
    return pathname === '/usage-logs' || pathname.startsWith('/usage-logs/')
  }
  if (url === '/channels') {
    return pathname === '/channels' || pathname.startsWith('/channels/')
  }
  if (url === '/smart-routing') {
    return pathname === '/smart-routing' || pathname.startsWith('/smart-routing/')
  }
  const matchedDomain = SYSTEM_SETTINGS_DOMAINS.find((d) => d.defaultUrl === url)
  if (matchedDomain) {
    return matchedDomain.prefixes.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
    )
  }
  return pathname === url || pathname.startsWith(`${url}/`)
}

export function AppHeader({
  rightContent,
  showNotifications = true,
  showProfileDropdown = true,
}: AppHeaderProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const pathname = useLocation({ select: (l) => l.pathname })
  const user = useAuthStore((s) => s.auth.user)
  const { workspace, hasAdminWorkspace, adminDefaultUrl, navGroups, view } =
    useSidebarView()
  const topNavLinks = useTopNavLinks()
  const publicPortalLinks = useMemo(
    () => topNavLinks.filter((link) => link.href !== '/dashboard'),
    [topNavLinks]
  )
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)

  const flatTabs = useMemo<FlatNavTab[]>(() => {
    const tabs: FlatNavTab[] = []
    if (view?.id === 'system-settings') {
      return SYSTEM_SETTINGS_DOMAINS.map((domain) => ({
        title: t(domain.titleKey),
        url: domain.defaultUrl,
      }))
    }
    for (const group of navGroups) {
      for (const item of group.items as NavItem[]) {
        if ('url' in item && typeof item.url === 'string') {
          tabs.push({
            title: item.title,
            url: item.url,
            icon: item.icon,
            isExternal:
              item.url.startsWith('http://') || item.url.startsWith('https://'),
          })
        }
      }
    }
    return tabs
  }, [navGroups, t, view?.id])

  const hasReferralsTab = useMemo(
    () => flatTabs.some((tab) => tab.url === '/referrals'),
    [flatTabs]
  )

  const referralBadgeQuery = useQuery({
    queryKey: ['referrals', 'header-badge'],
    enabled: Boolean(user && hasReferralsTab),
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const response = await getReferralOverview(1, 1)
      if (!response.success || !response.data) return null
      return response.data
    },
  })

  const hasClaimableReferrals =
    (referralBadgeQuery.data?.invite_reward_pending_quota ?? 0) +
      (referralBadgeQuery.data?.pending_quota ?? 0) >
    0

  const handleWorkspaceSwitch = (target: 'developer' | 'admin') => {
    if (target === workspace && view?.id !== 'system-settings') return
    if (target === 'developer') {
      void navigate({
        to: '/dashboard/$section',
        params: { section: 'overview' },
      })
    } else {
      void navigate({ to: (adminDefaultUrl || '/channels') as never })
    }
  }

  return (
    <header
      data-cinematic-header='console'
      className='border-border/70 bg-background/80 sticky top-0 z-40 w-full shrink-0 border-b backdrop-blur-xl'
    >
      {/* Row 1: Brand + Workspace Switch + Global Utility Bar */}
      <div className='mx-auto flex h-13 w-full max-w-[1440px] items-center gap-3 px-4 sm:px-6 lg:px-8'>
        <Button
          type='button'
          variant='ghost'
          size='icon-sm'
          className='lg:hidden'
          onClick={() => setMobileMenuOpen(true)}
          aria-label={t('Navigation')}
        >
          <Menu className='size-4' />
        </Button>

        <div className='flex shrink-0 items-center gap-2'>
          <SystemBrand variant='inline' />
        </div>

        {hasAdminWorkspace && (
          <>
            <span
              className='text-border hidden select-none sm:inline'
              aria-hidden='true'
            >
              /
            </span>
            <div
              role='tablist'
              aria-label={t('Workspace')}
              className='bg-muted/60 hidden items-center rounded-lg border p-0.5 sm:inline-flex'
            >
              <button
                type='button'
                role='tab'
                aria-selected={
                  workspace === 'developer' && view?.id !== 'system-settings'
                }
                onClick={() => handleWorkspaceSwitch('developer')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-all',
                  workspace === 'developer' && view?.id !== 'system-settings'
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <Layers className='size-3.5' />
                <span>{t('Workspace')}</span>
              </button>
              <button
                type='button'
                role='tab'
                aria-selected={
                  workspace === 'admin' || view?.id === 'system-settings'
                }
                onClick={() => handleWorkspaceSwitch('admin')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-all',
                  workspace === 'admin' || view?.id === 'system-settings'
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <ShieldCheck className='size-3.5' />
                <span>{t('Admin')}</span>
              </button>
            </div>
          </>
        )}

        {publicPortalLinks.length > 0 && (
          <nav
            aria-label={t('Top Navigation')}
            className='ml-1 hidden items-center gap-0.5 lg:flex'
          >
            {publicPortalLinks.map((link) => {
              const linkKey = `${link.href}:${link.title}`
              const linkClass =
                'text-muted-foreground hover:text-foreground hover:bg-muted/50 inline-flex h-8 shrink-0 items-center rounded-md px-2.5 text-xs font-medium whitespace-nowrap transition-colors'
              if (link.external) {
                return (
                  <a
                    key={linkKey}
                    href={link.href}
                    target='_blank'
                    rel='noopener noreferrer'
                    className={linkClass}
                  >
                    {link.title}
                  </a>
                )
              }
              return (
                <Link key={linkKey} to={link.href as never} className={linkClass}>
                  {link.title}
                </Link>
              )
            })}
          </nav>
        )}

        {rightContent ?? (
          <div className='ms-auto flex items-center gap-1.5 sm:gap-2'>
            {user ? (
              <Link
                to='/wallet'
                className='border-border/80 bg-card/80 hover:border-primary/40 hover:bg-muted/50 hidden items-center gap-2 rounded-full border py-1 pr-1.5 pl-3 text-xs transition-colors sm:inline-flex'
                title={t('Current Balance')}
              >
                <Wallet className='text-muted-foreground size-3.5' />
                <span className='font-mono font-semibold tabular-nums'>
                  {formatQuota(user.quota ?? 0)}
                </span>
                <span className='bg-primary/12 text-primary flex size-5 items-center justify-center rounded-full'>
                  <Plus className='size-3' />
                </span>
              </Link>
            ) : null}

            {showNotifications && <HeaderNotificationBell />}
            <ThemeSwitch />
            <LanguageSwitcher />
            {showProfileDropdown && <ProfileDropdown />}
          </div>
        )}
      </div>

      {/* Row 2: Integrated Horizontal Workspace Navigation Tabs */}
      <div className='border-border/50 hidden border-t lg:block'>
        <nav
          aria-label={t('Primary navigation')}
          className='mx-auto flex h-10 w-full max-w-[1440px] items-center gap-1 px-4 sm:px-6 lg:px-8'
        >
          {view?.id === 'system-settings' && (
            <Link
              to={(adminDefaultUrl || '/channels') as never}
              className='border-border/70 bg-background/70 text-foreground/80 hover:border-primary/35 hover:bg-primary/8 hover:text-primary mr-2 inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors'
            >
              <ChevronLeft className='size-3.5' />
              <span>{t('Admin')}</span>
            </Link>
          )}
          {flatTabs.map((tab) => {
            const active = !tab.isExternal && isTabActive(pathname, tab.url)
            const Icon = tab.icon
            if (tab.isExternal) {
              return (
                <a
                  key={tab.url}
                  href={tab.url}
                  target='_blank'
                  rel='noopener noreferrer'
                  className='text-muted-foreground hover:text-foreground relative inline-flex h-10 shrink-0 items-center gap-1.5 px-3 text-[13px] font-medium transition-colors'
                >
                  {Icon ? <Icon className='size-3.5 opacity-75' /> : null}
                  <span>{tab.title}</span>
                </a>
              )
            }
            return (
              <Link
                key={tab.url}
                to={tab.url as never}
                className={cn(
                  'relative inline-flex h-10 shrink-0 items-center gap-1.5 px-3 text-[13px] font-medium transition-colors',
                  active
                    ? 'text-foreground font-semibold'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {Icon ? (
                  <Icon
                    className={cn(
                      'size-3.5',
                      active ? 'text-primary' : 'opacity-70'
                    )}
                  />
                ) : null}
                <span>{tab.title}</span>
                {tab.url === '/referrals' && hasClaimableReferrals ? (
                  <Badge
                    variant='secondary'
                    className='border-emerald-500/25 bg-emerald-500/12 ml-0.5 px-1.5 py-0 text-[10px] leading-4 font-semibold text-emerald-600 dark:text-emerald-400'
                  >
                    {t('Claimable')}
                  </Badge>
                ) : null}
                {active && (
                  <span
                    aria-hidden='true'
                    className='bg-primary absolute inset-x-2 bottom-0 h-[2px] rounded-full'
                  />
                )}
              </Link>
            )
          })}
        </nav>
      </div>

      {/* Mobile Navigation Sheet */}
      <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
        <SheetContent side='left' className='w-72 p-4'>
          <SheetHeader className='pb-3 text-left'>
            <SheetTitle>
              <SystemBrand variant='inline' />
            </SheetTitle>
          </SheetHeader>
          {hasAdminWorkspace && (
            <div className='bg-muted/60 mb-4 grid grid-cols-2 rounded-lg border p-0.5'>
              <button
                type='button'
                onClick={() => {
                  handleWorkspaceSwitch('developer')
                  setMobileMenuOpen(false)
                }}
                className={cn(
                  'rounded-md py-1.5 text-xs font-medium',
                  workspace === 'developer'
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground'
                )}
              >
                {t('Workspace')}
              </button>
              <button
                type='button'
                onClick={() => {
                  handleWorkspaceSwitch('admin')
                  setMobileMenuOpen(false)
                }}
                className={cn(
                  'rounded-md py-1.5 text-xs font-medium',
                  workspace === 'admin'
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground'
                )}
              >
                {t('Admin')}
              </button>
            </div>
          )}
          <nav className='flex flex-col gap-1'>
            {flatTabs.map((tab) => {
              const active = !tab.isExternal && isTabActive(pathname, tab.url)
              const Icon = tab.icon
              return (
                <Link
                  key={tab.url}
                  to={tab.url as never}
                  onClick={() => setMobileMenuOpen(false)}
                  className={cn(
                    'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                    active
                      ? 'bg-primary/10 text-primary'
                      : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                  )}
                >
                  {Icon ? <Icon className='size-4' /> : null}
                  <span>{tab.title}</span>
                  {tab.url === '/referrals' && hasClaimableReferrals ? (
                    <Badge
                      variant='secondary'
                      className='border-emerald-500/25 bg-emerald-500/12 ml-auto px-1.5 py-0 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400'
                    >
                      {t('Claimable')}
                    </Badge>
                  ) : null}
                </Link>
              )
            })}
            {publicPortalLinks.length > 0 && (
              <div className='border-border/60 mt-3 border-t pt-3'>
                {publicPortalLinks.map((link) => {
                  const linkKey = `${link.href}:${link.title}`
                  const itemClass =
                    'text-muted-foreground hover:bg-muted hover:text-foreground flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors'
                  if (link.external) {
                    return (
                      <a
                        key={linkKey}
                        href={link.href}
                        target='_blank'
                        rel='noopener noreferrer'
                        onClick={() => setMobileMenuOpen(false)}
                        className={itemClass}
                      >
                        <span>{link.title}</span>
                      </a>
                    )
                  }
                  return (
                    <Link
                      key={linkKey}
                      to={link.href as never}
                      onClick={() => setMobileMenuOpen(false)}
                      className={itemClass}
                    >
                      <span>{link.title}</span>
                    </Link>
                  )
                })}
              </div>
            )}
          </nav>
        </SheetContent>
      </Sheet>
    </header>
  )
}
