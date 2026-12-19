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
import type { ReferralOverview } from '@/features/referrals/types'
import type { PermissionCatalog } from '@/lib/admin-permissions'
import { api } from '@/lib/api'

import type {
  User,
  GetUsersParams,
  GetUsersResponse,
  SearchUsersParams,
  UserFormData,
  ManageUserAction,
  ManageUserQuotaPayload,
  ApiResponse,
  GetRegisteredDevicesParams,
  GetRegisteredDevicesResponse,
  GetUserRegistrationStatisticsParams,
  UserRegistrationStatisticsResult,
  GetReferralInvitersParams,
  GetReferralInvitersResponse,
} from './types'

// ============================================================================
// User Management APIs
// ============================================================================

/**
 * Get paginated users list
 */
export async function getUsers(
  params: GetUsersParams = {}
): Promise<GetUsersResponse> {
  const { p = 1, page_size = 10, sort_by, sort_order } = params
  const res = await api.get('/api/user/', {
    params: {
      p,
      page_size,
      sort_by,
      sort_order,
    },
  })
  return res.data
}

/**
 * Search users by keyword or group
 */
export async function searchUsers(
  params: SearchUsersParams
): Promise<GetUsersResponse> {
  const {
    keyword = '',
    group = '',
    role = '',
    status = '',
    has_referrals = false,
    p = 1,
    page_size = 10,
    sort_by,
    sort_order,
  } = params
  const queryParams = new URLSearchParams()
  queryParams.set('keyword', keyword)
  queryParams.set('group', group)
  if (role) queryParams.set('role', role)
  if (status) queryParams.set('status', status)
  if (has_referrals) queryParams.set('has_referrals', 'true')
  queryParams.set('p', String(p))
  queryParams.set('page_size', String(page_size))
  if (sort_by) queryParams.set('sort_by', sort_by)
  if (sort_order) queryParams.set('sort_order', sort_order)
  const res = await api.get(`/api/user/search?${queryParams.toString()}`)
  return res.data
}

export async function getRegisteredDevices(
  params: GetRegisteredDevicesParams = {}
): Promise<GetRegisteredDevicesResponse> {
  const queryParams = new URLSearchParams()
  queryParams.set('p', String(params.p ?? 1))
  queryParams.set('page_size', String(params.page_size ?? 20))
  if (params.keyword) queryParams.set('keyword', params.keyword)
  if (params.status) queryParams.set('status', params.status)
  if (params.duplicate) queryParams.set('duplicate', params.duplicate)
  const res = await api.get(`/api/user/device?${queryParams.toString()}`)
  return res.data
}

export async function setRegisteredDeviceBanned(
  id: number,
  banned: boolean
): Promise<ApiResponse> {
  const action = banned ? 'ban' : 'unban'
  const res = await api.post(`/api/user/device/${id}/${action}`)
  return res.data
}

export async function getUserRegistrationStatistics(
  params: GetUserRegistrationStatisticsParams
): Promise<ApiResponse<UserRegistrationStatisticsResult>> {
  const res = await api.get('/api/user/registration-statistics', { params })
  return res.data
}

export async function getReferralInviters(
  params: GetReferralInvitersParams = {}
): Promise<GetReferralInvitersResponse> {
  const res = await api.get('/api/user/referrals/admin', {
    params: {
      p: params.p ?? 1,
      page_size: params.page_size ?? 20,
      keyword: params.keyword?.trim() || undefined,
    },
  })
  return res.data
}

export async function getAdminReferralOverview(
  userId: number,
  page: number,
  pageSize: number
): Promise<ApiResponse<ReferralOverview>> {
  const res = await api.get(`/api/user/referrals/admin/${userId}`, {
    params: { p: page, page_size: pageSize },
  })
  return res.data
}

/**
 * Get single user by ID
 */
export async function assignReferralInvitee(
  inviterId: number,
  payload: { user_id?: number; username?: string }
): Promise<ApiResponse<{ inviter_id: number; invitee_id: number }>> {
  const res = await api.post(
    `/api/user/referrals/admin/${inviterId}/invitees`,
    payload
  )
  return res.data
}

export async function getUser(id: number): Promise<ApiResponse<User>> {
  const res = await api.get(`/api/user/${id}`)
  return res.data
}

/**
 * Create a new user
 */
export async function createUser(
  data: UserFormData
): Promise<ApiResponse<User>> {
  const res = await api.post('/api/user/', data)
  return res.data
}

/**
 * Update an existing user
 */
export async function updateUser(
  data: UserFormData & { id: number }
): Promise<ApiResponse<Partial<User>>> {
  const res = await api.put('/api/user/', data)
  return res.data
}

/**
 * Delete a single user (hard delete)
 */
export async function deleteUser(id: number): Promise<ApiResponse> {
  const res = await api.delete(`/api/user/${id}/`)
  return res.data
}

/**
 * Manage user (promote, demote, enable, disable, delete)
 */
export async function manageUser(
  id: number,
  action: ManageUserAction
): Promise<ApiResponse<Partial<User>>> {
  const res = await api.post('/api/user/manage', { id, action })
  return res.data
}

/**
 * Adjust user quota atomically (add/subtract/override)
 */
export async function adjustUserQuota(
  payload: ManageUserQuotaPayload
): Promise<ApiResponse<Partial<User>>> {
  const res = await api.post('/api/user/manage', payload)
  return res.data
}

/**
 * Reset user's Passkey registration
 */
export async function resetUserPasskey(id: number): Promise<ApiResponse> {
  const res = await api.delete(`/api/user/${id}/reset_passkey`)
  return res.data
}

/**
 * Reset user's Two-Factor Authentication setup
 */
export async function resetUserTwoFA(id: number): Promise<ApiResponse> {
  const res = await api.delete(`/api/user/${id}/2fa`)
  return res.data
}

/**
 * Get model/channel groups
 */
export async function getGroups(): Promise<ApiResponse<string[]>> {
  const res = await api.get('/api/group/')
  return res.data
}

/**
 * Get user role / user groups (includes pure user roles from TopupGroupRatio / GroupGroupRatio / GroupSpecialUsableGroup)
 */
export async function getUserRoleGroups(): Promise<ApiResponse<string[]>> {
  const res = await api.get('/api/group/', { params: { scope: 'user' } })
  return res.data
}

/**
 * Get the permission catalog (resources, actions, and role baselines).
 * Source of truth lives in the backend authz package.
 */
export async function getPermissionCatalog(): Promise<PermissionCatalog> {
  const res = await api.get('/api/authz/catalog')
  return {
    resources: res.data?.data?.resources ?? [],
    roles: res.data?.data?.roles ?? [],
  }
}

// ============================================================================
// Admin Binding Management APIs
// ============================================================================

export interface OAuthBinding {
  provider_id: string
  provider_name: string
  user_id?: number
  external_id?: string
}

/**
 * Get user's custom OAuth bindings (admin)
 */
export async function getUserOAuthBindings(
  userId: number
): Promise<ApiResponse<OAuthBinding[]>> {
  const res = await api.get(`/api/user/${userId}/oauth/bindings`)
  return res.data
}

/**
 * Clear a user's built-in binding (admin)
 */
export async function adminClearUserBinding(
  userId: number,
  bindingType: string
): Promise<ApiResponse> {
  const res = await api.delete(`/api/user/${userId}/bindings/${bindingType}`)
  return res.data
}

/**
 * Unbind custom OAuth for a user (admin)
 */
export async function adminUnbindCustomOAuth(
  userId: number,
  providerId: string
): Promise<ApiResponse> {
  const res = await api.delete(
    `/api/user/${userId}/oauth/bindings/${providerId}`
  )
  return res.data
}
