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
import { getRouteApi, Link } from '@tanstack/react-router'
import { ArrowUpRight, Layers } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { cn } from '@/lib/utils'

import { getGroups } from '../api'
import { parseGroupsList } from '../lib'
import { routingForChannelGroup } from '../lib/group-navigation'
import type { Channel } from '../types'
import { useChannelRouting } from './channel-routing-context'
import { useChannels } from './channels-provider'

const channelsRoute = getRouteApi('/_authenticated/channels/')

export function ChannelGroupShortcut() {
  const { t } = useTranslation()
  const routing = useChannelRouting()
  const { sensitiveVisible } = useChannels()
  const [open, setOpen] = useState(false)
  const navigate = channelsRoute.useNavigate()
  const channelList = channelsRoute.useSearch()
  const canOpen = !!routing?.canViewRouting && sensitiveVisible
  const { data, isPending, isError } = useQuery({
    queryKey: ['groups'],
    queryFn: getGroups,
    enabled: canOpen && open,
  })
  if (!canOpen) return null

  // Include live bindings while the configured directory loads.
  const groups = [...new Set([...(data?.data ?? []), ...routing.groupNames])]
  function openOverview(group?: string) {
    setOpen(false)
    void navigate(routingForChannelGroup(group, channelList))
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type='button'
            variant='outline'
            size='sm'
            title={t('Groups & Routing')}
          />
        }
      >
        <Layers data-icon='inline-start' />
        {t('Group')}
        <ArrowUpRight className='text-primary' data-icon='inline-end' />
      </PopoverTrigger>
      <PopoverContent className='w-64 max-w-[90vw] p-0' align='start'>
        <Command>
          <CommandInput placeholder={t('Filter by group')} />
          <CommandList>
            <CommandEmpty>
              {isPending && !groups.length
                ? t('Loading')
                : t('No results found.')}
            </CommandEmpty>
            <CommandGroup heading={t('Groups & Routing')}>
              <CommandItem
                value={t('All Groups')}
                onSelect={() => openOverview()}
              >
                {t('All Groups')}
                <ArrowUpRight aria-hidden className='ml-auto' />
              </CommandItem>
              {groups.map((group) => (
                <CommandItem
                  key={group}
                  value={group}
                  onSelect={() => openOverview(group)}
                >
                  <span className='min-w-0 truncate' title={group}>
                    {group}
                  </span>
                  <ArrowUpRight aria-hidden className='ml-auto' />
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
          {isError && !groups.length && (
            <p className='text-muted-foreground px-3 py-2 text-xs'>
              {t('Failed to load')}
            </p>
          )}
        </Command>
      </PopoverContent>
    </Popover>
  )
}

export function ChannelGroupLink({ group }: { group: string }) {
  const { t } = useTranslation()
  const { sensitiveVisible } = useChannels()
  const routing = useChannelRouting()
  const channelList = channelsRoute.useSearch()
  const chip =
    'inline-flex min-w-0 max-w-full items-center gap-1 rounded-md bg-muted/70 px-2 py-1 text-xs font-medium'
  if (!sensitiveVisible || !routing?.canViewRouting) {
    return (
      <span className={cn(chip, 'text-muted-foreground')}>
        <span className='truncate'>{sensitiveVisible ? group : '••••'}</span>
      </span>
    )
  }
  return (
    <Link
      {...routingForChannelGroup(group, channelList)}
      className={cn(
        chip,
        'text-primary hover:bg-primary/15 focus-visible:ring-ring focus-visible:ring-2'
      )}
      title={`${t('Groups & Routing')} · ${group}`}
    >
      <span className='truncate'>{group}</span>
      <ArrowUpRight aria-hidden className='size-3 shrink-0' />
    </Link>
  )
}

export function ChannelGroupPillsCell({ channel }: { channel: Channel }) {
  const groups = parseGroupsList(channel.group)
  if (!groups.length) return <span className='text-muted-foreground'>—</span>
  return (
    <div className='flex min-w-0 flex-wrap gap-1'>
      {groups.map((name) => (
        <ChannelGroupLink key={name} group={name} />
      ))}
    </div>
  )
}
