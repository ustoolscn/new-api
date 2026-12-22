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
  hidden?: boolean
  reasoning_effort?: string
  group: string
  model: string
  html: string
  tested_at: number
}

export type PelicanIndexEntry = Pick<
  PelicanResult,
  'id' | 'group' | 'tested_at'
>

export interface Schedule {
  group: string
  model: string
  minutes: number
  enabled: boolean
  prompt: string
  reasoning_effort: string
}

interface Task {
  schedule: Schedule
  status?: 'pending' | 'running' | 'succeeded' | 'failed'
  updated_at?: number
  error?: string
}

export interface Settings {
  tasks: Task[]
  targets: Record<string, string[]>
  default_prompt: string
  efforts: string[]
}

export async function getResults() {
  const { data } = await api.get<ResponseData<PelicanIndexEntry[]>>(
    '/api/iq-test',
    {
      params: { view: 'index' },
    }
  )
  if (!data.success) throw new Error(data.message)
  return data.data
}

export async function getResultPage(
  group: string,
  entries: PelicanIndexEntry[],
  signal: AbortSignal
): Promise<PelicanResult[]> {
  // Public pages accept at most three IDs. Fetch only the requested works
  // and start both parts of a five-item history page together.
  if (entries.length > 3) {
    const batches: Promise<PelicanResult[]>[] = []
    for (let i = 0; i < entries.length; i += 3) {
      batches.push(getResultPage(group, entries.slice(i, i + 3), signal))
    }
    return (await Promise.all(batches)).flat()
  }
  // During a rolling update an older server can still return full results.
  if (entries.every((item): item is PelicanResult => 'html' in item)) {
    return entries
  }
  const { data } = await api.get<ResponseData<PelicanResult[]>>(
    '/api/iq-test/page',
    {
      params: { group, ids: entries.map((entry) => entry.id).join(',') },
      signal,
    }
  )
  if (!data.success) throw new Error(data.message)
  return data.data
}

export async function getSchedule() {
  const { data } = await api.get<ResponseData<Settings>>('/api/channel/iq-test')
  if (!data.success) throw new Error(data.message)
  return data.data
}

export async function saveSchedules(schedules: Schedule[]) {
  const { data } = await api.put<ResponseData<null>>('/api/channel/iq-test', {
    schedules,
  })
  if (!data.success) throw new Error(data.message)
}

export async function runNow({ group, model }: Schedule) {
  const { data } = await api.post<ResponseData<null>>(
    '/api/channel/iq-test/run',
    { group, model }
  )
  if (!data.success) throw new Error(data.message)
}

export async function getAdminResults(before?: string) {
  const { data } = await api.get<
    ResponseData<{ items: PelicanResult[]; more: boolean }>
  >('/api/channel/iq-test/results', { params: { before } })
  if (!data.success) throw new Error(data.message)
  return data.data
}

export async function moderate({
  id,
  action,
}: {
  id: string
  action: 'hide' | 'show' | 'delete'
}) {
  const { data } = await api.post<ResponseData<null>>(
    `/api/channel/iq-test/results/${id}/${action}`
  )
  if (!data.success) throw new Error(data.message)
}
