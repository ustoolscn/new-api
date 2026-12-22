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

import { requireClientIPBlacklistResponseData } from './security/client-ip-blacklist-utils'
import type {
  ClientIPBlacklistSettingsResponse,
  FetchUpstreamRatiosRequest,
  GenerateAITranslationsResponse,
  UpdateAITranslationSettingsRequest,
  UpdateClientIPBlacklistRequest,
  LogCleanupTask,
  SystemOptionsResponse,
  SystemTaskListResponse,
  SystemTaskResponse,
  UpdateOptionRequest,
  UpdateOptionResponse,
  UpstreamChannelsResponse,
  UpstreamRatiosResponse,
} from './types'

export async function getSystemOptions() {
  const res = await api.get<SystemOptionsResponse>('/api/option/')
  return res.data
}

function requireSuccessfulOptionUpdate(
  response: UpdateOptionResponse
): UpdateOptionResponse {
  if (!response.success) {
    throw new Error(response.message)
  }
  return response
}

export async function updateSystemOption(request: UpdateOptionRequest) {
  const res = await api.put<UpdateOptionResponse>('/api/option/', request)
  return requireSuccessfulOptionUpdate(res.data)
}

export async function deleteModelGroup(name: string): Promise<void> {
  const res = await api.delete<UpdateOptionResponse>(
    '/api/option/model-group',
    {
      params: { name },
    }
  )
  requireSuccessfulOptionUpdate(res.data)
}

export async function getClientIPBlacklistSettings() {
  const res = await api.get<ClientIPBlacklistSettingsResponse>(
    '/api/option/client-ip-blacklist'
  )
  return requireClientIPBlacklistResponseData(res.data)
}

export async function updateClientIPBlacklistSettings(
  request: UpdateClientIPBlacklistRequest
) {
  const res = await api.put<ClientIPBlacklistSettingsResponse>(
    '/api/option/client-ip-blacklist',
    request,
    { skipBusinessError: true, skipErrorHandler: true }
  )
  return requireClientIPBlacklistResponseData(res.data)
}

export async function startLogCleanupTask(targetTimestamp: number) {
  const res = await api.post<SystemTaskResponse<LogCleanupTask>>(
    '/api/system-task/log-cleanup',
    null,
    {
      params: { target_timestamp: targetTimestamp },
    }
  )
  return res.data
}

export async function getCurrentLogCleanupTask() {
  const res = await api.get<SystemTaskResponse<LogCleanupTask | null>>(
    '/api/system-task/current',
    {
      params: { type: 'log_cleanup' },
    }
  )
  return res.data
}

export async function getSystemTask(taskId: string) {
  const res = await api.get<SystemTaskResponse<LogCleanupTask>>(
    `/api/system-task/${taskId}`
  )
  return res.data
}

export async function listSystemTasks(limit = 20) {
  const res = await api.get<SystemTaskListResponse>('/api/system-task/list', {
    params: { limit },
  })
  return res.data
}

export async function resetModelRatios() {
  const res = await api.post<UpdateOptionResponse>(
    '/api/option/rest_model_ratio'
  )
  return res.data
}

export async function generateAITranslations() {
  const res = await api.post<GenerateAITranslationsResponse>(
    '/api/option/ai_translation/generate'
  )
  return res.data
}

export async function updateAITranslationSettings(
  request: UpdateAITranslationSettingsRequest
) {
  const res = await api.put<UpdateOptionResponse>(
    '/api/option/ai_translation/settings',
    request
  )
  return res.data
}

export async function getUpstreamChannels() {
  const res = await api.get<UpstreamChannelsResponse>(
    '/api/ratio_sync/channels'
  )
  return res.data
}

export async function fetchUpstreamRatios(request: FetchUpstreamRatiosRequest) {
  const res = await api.post<UpstreamRatiosResponse>(
    '/api/ratio_sync/fetch',
    request
  )
  return res.data
}
