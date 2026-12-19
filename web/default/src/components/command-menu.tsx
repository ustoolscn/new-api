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
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ChevronRight,
  FlaskConical,
  KeyRound,
  Laptop,
  Moon,
  Sparkles,
  Sun,
  Trophy,
  Wallet,
} from 'lucide-react'
import React from 'react'
import { useTranslation } from 'react-i18next'

import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/command'
import { useSearch } from '@/context/search-provider'
import { useTheme } from '@/context/theme-provider'
import { useSidebarConfig } from '@/hooks/use-sidebar-config'
import { useSidebarData } from '@/hooks/use-sidebar-data'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { ScrollArea } from './ui/scroll-area'

const SYSTEM_SETTINGS_QUICK_ENTRIES = [
  { url: '/system-settings/site/system-info', labelKey: 'Site & Branding' },
  { url: '/system-settings/auth/basic-auth', labelKey: 'Authentication' },
  { url: '/system-settings/billing/quota', labelKey: 'Billing & Payment' },
  { url: '/system-settings/models/global', labelKey: 'Models & Routing' },
  {
    url: '/system-settings/security/rate-limit',
    labelKey: 'Security & Limits',
  },
  { url: '/system-settings/content/dashboard', labelKey: 'Console Content' },
  { url: '/system-settings/operations/behavior', labelKey: 'Operations' },
] as const

export function CommandMenu() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { setTheme } = useTheme()
  const { open, setOpen } = useSearch()
  const userRole = useAuthStore((s) => s.auth.user?.role ?? ROLE.GUEST)
  const isAdmin = userRole >= ROLE.ADMIN
  const sidebarData = useSidebarData()
  const navGroups = useSidebarConfig(sidebarData.navGroups)

  const runCommand = React.useCallback(
    (command: () => unknown) => {
      setOpen(false)
      command()
    },
    [setOpen]
  )

  return (
    <CommandDialog modal open={open} onOpenChange={setOpen}>
      <Command>
        <CommandInput placeholder={t('Type a command or search...')} />
        <CommandList>
          <ScrollArea className='h-80 pe-1'>
            <CommandEmpty>{t('No results found.')}</CommandEmpty>

            <CommandGroup heading={t('Quick actions')}>
              <CommandItem
                onSelect={() => runCommand(() => navigate({ to: '/keys' }))}
              >
                <KeyRound className='text-primary size-4' />
                <span>{t('API Keys')}</span>
              </CommandItem>
              <CommandItem
                onSelect={() =>
                  runCommand(() =>
                    navigate({
                      to: '/usage-logs/$section',
                      params: { section: 'common' },
                      search: { type: ['5'] },
                    })
                  )
                }
              >
                <AlertTriangle className='text-destructive size-4' />
                <span>{t('Error logs')}</span>
              </CommandItem>
              <CommandItem
                onSelect={() => runCommand(() => navigate({ to: '/wallet' }))}
              >
                <Wallet className='text-primary size-4' />
                <span>{t('Wallet')}</span>
              </CommandItem>
              <CommandItem
                onSelect={() =>
                  runCommand(() => navigate({ to: '/playground' }))
                }
              >
                <FlaskConical className='size-4' />
                <span>{t('Conversation')}</span>
              </CommandItem>
              <CommandItem
                onSelect={() => runCommand(() => navigate({ to: '/pricing' }))}
              >
                <Sparkles className='size-4' />
                <span>{t('Model Square')}</span>
              </CommandItem>
              <CommandItem
                onSelect={() =>
                  runCommand(() => navigate({ to: '/service-status' }))
                }
              >
                <Activity className='size-4' />
                <span>{t('Service Status')}</span>
              </CommandItem>
              <CommandItem
                onSelect={() => runCommand(() => navigate({ to: '/rankings' }))}
              >
                <Trophy className='size-4' />
                <span>{t('Rankings')}</span>
              </CommandItem>
            </CommandGroup>

            <CommandSeparator />

            {navGroups.map((group) => (
              <CommandGroup key={group.id || group.title} heading={group.title}>
                {group.items.map((navItem) => {
                  if (navItem.url) {
                    return (
                      <CommandItem
                        key={navItem.url}
                        value={`${group.title} ${navItem.title}`}
                        onSelect={() => {
                          runCommand(() =>
                            navigate({ to: navItem.url as never })
                          )
                        }}
                      >
                        <div className='flex size-4 items-center justify-center'>
                          <ArrowRight className='text-muted-foreground/80 size-3' />
                        </div>
                        {navItem.title}
                      </CommandItem>
                    )
                  }

                  return navItem.items?.map((subItem) => (
                    <CommandItem
                      key={`${navItem.title}-${subItem.url}`}
                      value={`${navItem.title} ${subItem.title}`}
                      onSelect={() => {
                        runCommand(() => navigate({ to: subItem.url as never }))
                      }}
                    >
                      <div className='flex size-4 items-center justify-center'>
                        <ArrowRight className='text-muted-foreground/80 size-3' />
                      </div>
                      {navItem.title} <ChevronRight className='size-3' />{' '}
                      {subItem.title}
                    </CommandItem>
                  ))
                })}
              </CommandGroup>
            ))}

            {isAdmin && (
              <CommandGroup heading={t('System Settings')}>
                {SYSTEM_SETTINGS_QUICK_ENTRIES.map((entry) => (
                  <CommandItem
                    key={entry.url}
                    value={`${t('System Settings')} ${t(entry.labelKey)}`}
                    onSelect={() => {
                      runCommand(() => navigate({ to: entry.url as never }))
                    }}
                  >
                    <div className='flex size-4 items-center justify-center'>
                      <ArrowRight className='text-muted-foreground/80 size-3' />
                    </div>
                    {t('System Settings')} <ChevronRight className='size-3' />{' '}
                    {t(entry.labelKey)}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}

            <CommandSeparator />

            <CommandGroup heading={t('Theme')}>
              <CommandItem onSelect={() => runCommand(() => setTheme('light'))}>
                <Sun className='size-4' /> <span>{t('Light')}</span>
              </CommandItem>
              <CommandItem onSelect={() => runCommand(() => setTheme('dark'))}>
                <Moon className='size-4' />
                <span>{t('Dark')}</span>
              </CommandItem>
              <CommandItem
                onSelect={() => runCommand(() => setTheme('system'))}
              >
                <Laptop className='size-4' />
                <span>{t('System')}</span>
              </CommandItem>
            </CommandGroup>
          </ScrollArea>
        </CommandList>
      </Command>
    </CommandDialog>
  )
}
