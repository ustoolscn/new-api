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
import { z } from 'zod'

import type { AdminPermissionMatrix } from '@/lib/admin-permissions'

// ============================================================================
// User Schema & Types
// ============================================================================

/** User status: 1 = enabled, 2 = disabled, 3+ = other states */
export const userStatusSchema = z.number()
export type UserStatus = z.infer<typeof userStatusSchema>

/** User role: 1 = common user, 10 = admin, 100 = root */
export const userRoleSchema = z.number()
export type UserRole = z.infer<typeof userRoleSchema>

export const userSchema = z.object({
  id: z.number(),
  username: z.string(),
  display_name: z.string(),
  password: z.string().optional(),
  github_id: z.string().optional(),
  oidc_id: z.string().optional(),
  wechat_id: z.string().optional(),
  telegram_id: z.string().optional(),
  email: z.string().optional(),
  phone: z.string().optional(),
  quota: z.number(),
  used_quota: z.number(),
  request_count: z.number(),
  group: z.string(),
  aff_code: z.string().optional(),
  aff_count: z.number().optional(),
  aff_quota: z.number().optional(),
  aff_history_quota: z.number().optional(),
  inviter_id: z.number().optional(),
  invite_count: z.number().optional(),
  referral_commission_total: z.number().optional(),
  referral_pending_quota: z.number().optional(),
  referral_revenue_total: z.number().optional(),
  linux_do_id: z.string().optional(),
  status: userStatusSchema,
  role: userRoleSchema,
  created_at: z.number().optional(),
  updated_at: z.number().optional(),
  last_login_at: z.number().optional(),
  last_ip: z.string().optional(),
  DeletedAt: z.any().nullable().optional(),
  remark: z.string().optional(),
  admin_permissions: z
    .record(z.string(), z.record(z.string(), z.boolean()))
    .optional(),
})
export type User = z.infer<typeof userSchema>

export const userListSchema = z.array(userSchema)

// ============================================================================
// API Request/Response Types
// ============================================================================

/** Generic API response */
export interface ApiResponse<T = unknown> {
  success: boolean
  message?: string
  data?: T
}

export type UserSortBy =
  | 'id'
  | 'username'
  | 'quota'
  | 'group'
  | 'created_at'
  | 'last_login_at'

export type UserSortOrder = 'asc' | 'desc'

export interface GetUsersParams {
  p?: number
  page_size?: number
  sort_by?: UserSortBy
  sort_order?: UserSortOrder
}

export interface GetUsersResponse {
  success: boolean
  message?: string
  data?: {
    items: User[]
    total: number
    page: number
    page_size: number
  }
}

export interface RegisteredDevice {
  id: number
  user_id: number
  username: string
  email: string
  phone: string
  fingerprint_hash: string
  first_ip: string
  user_agent: string
  source: string
  first_seen_at: number
  last_seen_at: number
  banned: boolean
  banned_at: number
  device_user_count: number
  device_record_count: number
  ip_user_count: number
  ip_record_count: number
}

export interface GetRegisteredDevicesParams {
  keyword?: string
  status?: 'true' | 'false' | ''
  duplicate?: 'device' | 'ip' | ''
  p?: number
  page_size?: number
}

export interface GetRegisteredDevicesResponse {
  success: boolean
  message?: string
  data?: {
    items: RegisteredDevice[]
    total: number
    page: number
    page_size: number
  }
}

export type UserRegistrationStatsGranularity = 'day' | 'month' | 'year'

export interface UserRegistrationStatisticsItem {
  bucket_start: number
  bucket_label: string
  registration_count: number
}

export interface UserRegistrationStatisticsResult {
  start_timestamp: number
  end_timestamp: number
  granularity: UserRegistrationStatsGranularity
  total_registrations: number
  items: UserRegistrationStatisticsItem[]
}

export interface GetUserRegistrationStatisticsParams {
  start_timestamp: number
  end_timestamp: number
  granularity: UserRegistrationStatsGranularity
}

export interface ReferralInviterSummary {
  id: number
  username: string
  display_name: string
  invite_count: number
  rewarded_invite_count: number
  invite_reward_quota: number
  invite_reward_pending_quota: number
  invite_reward_total_quota: number
  invitee_consume_total: number
  pending_quota: number
  claimed_quota: number
  total_quota: number
}

export interface GetReferralInvitersParams {
  keyword?: string
  p?: number
  page_size?: number
}

export interface GetReferralInvitersResponse {
  success: boolean
  message?: string
  data?: {
    items: ReferralInviterSummary[]
    total: number
    page: number
    page_size: number
  }
}

export interface SearchUsersParams {
  keyword?: string
  group?: string
  role?: string
  status?: string
  has_referrals?: boolean
  p?: number
  page_size?: number
  sort_by?: UserSortBy
  sort_order?: UserSortOrder
}

export interface UserFormData {
  username: string
  display_name: string
  password?: string
  role?: number // Only used when creating user
  quota?: number // Only used when updating user
  group?: string // Only used when updating user
  remark?: string // Only used when updating user
  admin_permissions?: AdminPermissionMatrix
}

export type ManageUserAction =
  | 'promote'
  | 'demote'
  | 'enable'
  | 'disable'
  | 'delete'
  | 'add_quota'

export type QuotaAdjustMode = 'add' | 'subtract' | 'override'

export interface ManageUserQuotaPayload {
  id: number
  action: 'add_quota'
  mode: QuotaAdjustMode
  value: number
}

// ============================================================================
// Dialog Types
// ============================================================================

export type UsersDialogType =
  | 'create'
  | 'update'
  | 'delete'
  | 'referral'
  | 'add-invitee'
