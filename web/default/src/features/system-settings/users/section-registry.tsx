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
import { createSectionRegistry } from '../utils/section-registry'
import { UserAttributesSection } from './user-attributes-section'

export type UserAttributesSettings = {
  QuotaForNewUser: number
  QuotaForInviter: number
  QuotaForInvitee: number
  'payment_setting.referral_commission_rate': number
  ModelRequestRateLimitEnabled: boolean
  ModelRequestRateLimitCount: number
  ModelRequestRateLimitSuccessCount: number
  ModelRequestRateLimitDurationMinutes: number
  ModelRequestRateLimitGroup: string
  ModelRequestConcurrencyLimitEnabled: boolean
  ModelRequestConcurrencyLimitCount: number
  ModelRequestConcurrencyLimitGroup: string
  'token_setting.max_user_tokens': number
}

const USER_ATTRIBUTES_SECTIONS = [
  {
    id: 'defaults',
    titleKey: 'User Attributes',
    build: (settings: UserAttributesSettings) => (
      <UserAttributesSection
        defaultValues={{
          QuotaForNewUser: settings.QuotaForNewUser,
          QuotaForInviter: settings.QuotaForInviter,
          QuotaForInvitee: settings.QuotaForInvitee,
          referral_commission_rate:
            settings['payment_setting.referral_commission_rate'],
          ModelRequestRateLimitEnabled: settings.ModelRequestRateLimitEnabled,
          ModelRequestRateLimitCount: settings.ModelRequestRateLimitCount,
          ModelRequestRateLimitSuccessCount:
            settings.ModelRequestRateLimitSuccessCount,
          ModelRequestRateLimitDurationMinutes:
            settings.ModelRequestRateLimitDurationMinutes,
          ModelRequestRateLimitGroup: settings.ModelRequestRateLimitGroup,
          ModelRequestConcurrencyLimitEnabled:
            settings.ModelRequestConcurrencyLimitEnabled,
          ModelRequestConcurrencyLimitCount:
            settings.ModelRequestConcurrencyLimitCount,
          ModelRequestConcurrencyLimitGroup:
            settings.ModelRequestConcurrencyLimitGroup,
          max_user_tokens: settings['token_setting.max_user_tokens'],
        }}
      />
    ),
  },
] as const

export type UserAttributesSectionId =
  (typeof USER_ATTRIBUTES_SECTIONS)[number]['id']

const userAttributesRegistry = createSectionRegistry<
  UserAttributesSectionId,
  UserAttributesSettings
>({
  sections: USER_ATTRIBUTES_SECTIONS,
  defaultSection: 'defaults',
  basePath: '/system-settings/users',
  urlStyle: 'path',
})

export const USER_ATTRIBUTES_SECTION_IDS = userAttributesRegistry.sectionIds
export const USER_ATTRIBUTES_DEFAULT_SECTION =
  userAttributesRegistry.defaultSection
export const getUserAttributesSectionNavItems =
  userAttributesRegistry.getSectionNavItems
export const getUserAttributesSectionContent =
  userAttributesRegistry.getSectionContent
export const getUserAttributesSectionMeta =
  userAttributesRegistry.getSectionMeta
