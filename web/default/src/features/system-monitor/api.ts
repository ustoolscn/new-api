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
import { api } from '@/lib/api'

import type { Report } from './metrics'
import type { NodeReport } from './resources'

export async function getMonitorReport(minutes: number, signal: AbortSignal) {
  const response = await api.get<{
    success: boolean
    data: Report
    message?: string
  }>('/api/system-monitor', { params: { minutes }, signal })
  if (!response.data.success || !response.data.data) {
    throw new Error(response.data.message)
  }
  return response.data.data
}

export async function measureRoundTrip(signal: AbortSignal) {
  const start = performance.now()
  await api.get('/api/system-monitor/ping', { signal, timeout: 10000 })
  return Math.round(performance.now() - start)
}

export async function getNodeResources(signal: AbortSignal) {
  const { data } = await api.get<{
    success: boolean
    data: NodeReport
    message?: string
  }>('/api/system-monitor/resources', { signal })
  if (!data.success || !data.data) throw new Error(data.message)
  return data.data
}
