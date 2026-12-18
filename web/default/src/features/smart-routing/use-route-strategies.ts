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
import { useTranslation } from 'react-i18next'

import { api } from '@/lib/api'

import {
  strategyDefaults,
  type SharedStrategy,
  type StrategySource,
} from './strategy'

export const strategiesUrl = '/api/channel/group-routing/strategies'
export const strategiesKey = ['route-strategies'] as const

export function useDefaultQuestion() {
  const { t } = useTranslation()
  return t(
    'There are 12 candies. Give away 5 and receive 2. Reply only with the remaining number followed by #.'
  )
}

export function useRouteStrategies(
  options: { sources?: boolean; enabled?: boolean } = {}
) {
  const defaultQuestion = useDefaultQuestion()
  const sources = options.sources ?? false
  return useQuery({
    queryKey: [...strategiesKey, sources],
    enabled: options.enabled,
    queryFn: async ({ signal }) => {
      const { data } = await api.get<{
        success: boolean
        message: string
        data: { items: SharedStrategy[]; sources?: StrategySource[] }
      }>(strategiesUrl, { params: { sources }, signal })
      if (!data.success) throw new Error(data.message)
      return {
        items: data.data.items.map((item) => ({
          ...item,
          settings: strategyDefaults(item.settings, defaultQuestion),
        })),
        sources: (data.data.sources ?? []).map((item) => ({
          ...item,
          settings: strategyDefaults(item.settings, defaultQuestion),
        })),
      }
    },
    gcTime: 0,
  })
}
