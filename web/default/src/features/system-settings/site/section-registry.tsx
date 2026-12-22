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
import { lazy, Suspense } from 'react'

import { Skeleton } from '@/components/ui/skeleton'

import { SystemInfoSection } from '../general/system-info-section'
import {
  parseHeaderNavModules,
  serializeHeaderNavModules,
} from '../maintenance/config'
import type { SiteSettings } from '../types'
import { createSectionRegistry } from '../utils/section-registry'
import { AITranslationSection } from './ai-translation-section'

// The sidebar needs only section names. Loading the navigation editor
// eagerly also pulls the full IQ gallery and layout back into the sidebar.
const HeaderNavigationSection = lazy(async () => ({
  default: (await import('../maintenance/header-navigation-section'))
    .HeaderNavigationSection,
}))

const SITE_SECTIONS = [
  {
    id: 'system-info',
    titleKey: 'System Information',
    build: (settings: SiteSettings) => (
      <SystemInfoSection
        defaultValues={{
          SystemName: settings.SystemName,
          Logo: settings.Logo,
          Footer: settings.Footer,
          HomePageContent: settings.HomePageContent,
          HomePageStyle: settings.HomePageStyle,
          HomeDownloadURL: settings.HomeDownloadURL,
          HomeQQGroup: settings.HomeQQGroup,
          HomeQQInviteURL: settings.HomeQQInviteURL,
          ServerAddress: settings.ServerAddress,
          legal: {
            user_agreement: settings['legal.user_agreement'],
            privacy_policy: settings['legal.privacy_policy'],
          },
        }}
      />
    ),
  },
  {
    id: 'header-navigation',
    titleKey: 'Header navigation',
    build: (settings: SiteSettings) => {
      const headerNavConfig = parseHeaderNavModules(settings.HeaderNavModules)
      const headerNavSerialized = serializeHeaderNavModules(headerNavConfig)
      return (
        <Suspense fallback={<Skeleton className='h-40 w-full' />}>
          <HeaderNavigationSection
            config={headerNavConfig}
            initialSerialized={headerNavSerialized}
            rankingsDisplayMultiplier={settings.RankingsDisplayMultiplier}
            rankingsDisplayJitterRatio={settings.RankingsDisplayJitterRatio}
            docsLink={settings['general_setting.docs_link']}
            about={settings.About}
          />
        </Suspense>
      )
    },
  },
  {
    id: 'ai-translation',
    titleKey: 'AI automatic translation',
    build: (settings: SiteSettings) => (
      <AITranslationSection
        defaultValues={{
          AITranslationEnabled: settings.AITranslationEnabled,
          AITranslationBaseURL: settings.AITranslationBaseURL,
          AITranslationAPIKey: settings.AITranslationAPIKey,
          AITranslationModel: settings.AITranslationModel,
          AITranslationTimeoutSeconds: settings.AITranslationTimeoutSeconds,
        }}
      />
    ),
  },
] as const

export type SiteSectionId = (typeof SITE_SECTIONS)[number]['id']

const siteRegistry = createSectionRegistry<SiteSectionId, SiteSettings>({
  sections: SITE_SECTIONS,
  defaultSection: 'system-info',
  basePath: '/system-settings/site',
  urlStyle: 'path',
})

export const SITE_SECTION_IDS = siteRegistry.sectionIds
export const SITE_DEFAULT_SECTION = siteRegistry.defaultSection
export const getSiteSectionNavItems = siteRegistry.getSectionNavItems
export const getSiteSectionContent = siteRegistry.getSectionContent
export const getSiteSectionMeta = siteRegistry.getSectionMeta
