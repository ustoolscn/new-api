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
import type { HistoryState } from '@tanstack/react-router'
import z from 'zod'

export const channelsSearchSchema = z.object({
  page: z.number().optional().catch(1),
  pageSize: z.number().optional().catch(undefined),
  filter: z.string().optional().catch(''),
  status: z.array(z.string()).optional().catch([]),
  type: z.array(z.string()).optional().catch([]),
  group: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .catch(undefined),
  model: z.string().optional().catch(''),
  panel: z
    .enum(['group-ratios', 'strategies', 'history'])
    .optional()
    .catch(undefined),
  routingGroup: z.string().optional().catch(undefined),
})

// Keep the source list in this history entry only. Channel search text can
// include a key, so it must never be appended to a shared routing URL.
declare module '@tanstack/react-router' {
  interface HistoryState {
    channelList?: Omit<ChannelsSearch, 'group'>
  }
}

type ChannelsSearch = z.infer<typeof channelsSearchSchema>

export function routingForChannelGroup(
  name: string | undefined,
  source: ChannelsSearch
) {
  const { group: _legacyGroup, ...channelList } = source
  return {
    to: '/smart-routing' as const,
    search: { focus: name || undefined },
    state: { channelList } satisfies HistoryState,
  }
}

// Older bookmarks used the table's serialized single-select filter.
export function legacyGroupDestination(
  search: ChannelsSearch,
  canView: boolean
) {
  const { group, ...channelList } = search
  if (group === undefined) return
  const name = Array.isArray(group) ? group[0] : group
  if (!canView || !name || name === 'all') {
    return { to: '/channels' as const, search: channelList }
  }
  return routingForChannelGroup(name, channelList)
}
