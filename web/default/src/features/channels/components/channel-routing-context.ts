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
import { createContext, useContext } from 'react'

import type { ChannelRow } from '@/features/smart-routing/channel-overview'

export type ChannelPanelType = 'group-ratios' | 'strategies' | 'history'

export type ChannelRoutingContextValue = {
  canViewRouting: boolean
  canEditRouting: boolean
  canEditGroupRatios: boolean
  isFetchingRouting: boolean
  rows: ChannelRow[]
  byChannelId: Map<number, ChannelRow[]>
  groupNames: string[]
  totalWarnings: number
  openChannelEditor: (target: {
    id: number
    group: string
    name: string
  }) => void
  openChannelProbeConfig: (target: { id: number; name: string }) => void
  openGroupSettings: (group: string) => void
  openPanel: (
    panel: ChannelPanelType | undefined,
    historyGroup?: string
  ) => void
  refetchRouting: () => void
}

export const ChannelRoutingContext =
  createContext<ChannelRoutingContextValue | null>(null)

export function useChannelRouting() {
  return useContext(ChannelRoutingContext)
}
