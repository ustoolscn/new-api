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

import { api } from '@/lib/api'

import { strategyDefaults, type SharedStrategy } from './strategy'

export const strategiesUrl = '/api/channel/group-routing/strategies'
export const strategiesKey = ['route-strategies'] as const

export function useRouteStrategies(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: strategiesKey,
    enabled: options.enabled,
    queryFn: async ({ signal }) => {
      const { data } = await api.get<{
        success: boolean
        message: string
        data: { items: SharedStrategy[] }
      }>(strategiesUrl, { signal })
      if (!data.success) throw new Error(data.message)
      return {
        items: (data.data.items ?? []).map((item) => ({
          ...item,
          is_default: !!item.is_default,
          groups: item.groups ?? [],
          settings: strategyDefaults(item.settings),
        })),
      }
    },
    gcTime: 0,
  })
}
