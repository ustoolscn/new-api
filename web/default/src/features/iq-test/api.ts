/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { api } from '@/lib/api'

interface ResponseData<T> {
  success: boolean
  message: string
  data: T
}

export interface PelicanResult {
  id: string
  duration_ms?: number
  group: string
  model: string
  html: string
  tested_at: number
}

export interface Schedule {
  group: string
  model: string
  minutes: number
  enabled: boolean
}

interface Settings {
  schedule: Schedule
  targets: Record<string, string[]>
  status?: 'pending' | 'running' | 'succeeded' | 'failed'
  updated_at?: number
  error?: string
}

export async function getResults() {
  const { data } = await api.get<ResponseData<PelicanResult[]>>('/api/iq-test')
  if (!data.success) throw new Error(data.message)
  return data.data
}

export async function getSchedule() {
  const { data } = await api.get<ResponseData<Settings>>('/api/channel/iq-test')
  if (!data.success) throw new Error(data.message)
  return data.data
}

export async function saveSchedule(schedule: Schedule) {
  const { data } = await api.put<ResponseData<Schedule>>(
    '/api/channel/iq-test',
    schedule
  )
  if (!data.success) throw new Error(data.message)
  return data.data
}
