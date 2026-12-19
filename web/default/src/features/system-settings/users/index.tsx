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
import { SettingsPage } from '../components/settings-page'
import {
  USER_ATTRIBUTES_DEFAULT_SECTION,
  getUserAttributesSectionContent,
  getUserAttributesSectionMeta,
  type UserAttributesSettings,
} from './section-registry.tsx'

const defaultUserAttributesSettings: UserAttributesSettings = {
  QuotaForNewUser: 0,
  QuotaForInviter: 0,
  QuotaForInvitee: 0,
  'payment_setting.referral_commission_rate': 0,
  ModelRequestRateLimitEnabled: false,
  ModelRequestRateLimitCount: 0,
  ModelRequestRateLimitSuccessCount: 1000,
  ModelRequestRateLimitDurationMinutes: 1,
  ModelRequestRateLimitGroup: '',
  ModelRequestConcurrencyLimitEnabled: false,
  ModelRequestConcurrencyLimitCount: 0,
  ModelRequestConcurrencyLimitGroup: '',
  'token_setting.max_user_tokens': 1000,
}

export function UserAttributesPage() {
  return (
    <SettingsPage
      routePath='/_authenticated/system-settings/users/$section'
      defaultSettings={defaultUserAttributesSettings}
      defaultSection={USER_ATTRIBUTES_DEFAULT_SECTION}
      getSectionContent={getUserAttributesSectionContent}
      getSectionMeta={getUserAttributesSectionMeta}
    />
  )
}
