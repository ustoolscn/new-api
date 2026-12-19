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
import type { ModelSettings } from '../types'
import { createSectionRegistry } from '../utils/section-registry'
import { GrokSettingsCard } from './grok-settings-card'
import { UnifiedModelsRoutingSection } from './unified-models-routing-section'

const MODELS_SECTIONS = [
  {
    id: 'routing-reliability',
    titleKey: 'Models & Routing',
    build: (settings: ModelSettings) => (
      <UnifiedModelsRoutingSection settings={settings} />
    ),
  },
  {
    id: 'global',
    titleKey: 'Models & Routing',
    build: (settings: ModelSettings) => (
      <UnifiedModelsRoutingSection
        settings={settings}
        initialAdvancedTab='protocol'
      />
    ),
  },
  {
    id: 'channel-affinity',
    titleKey: 'Models & Routing',
    build: (settings: ModelSettings) => (
      <UnifiedModelsRoutingSection
        settings={settings}
        initialAdvancedTab='affinity'
      />
    ),
  },
  {
    id: 'claude',
    titleKey: 'Models & Routing',
    build: (settings: ModelSettings) => (
      <UnifiedModelsRoutingSection
        settings={settings}
        initialAdvancedTab='claude'
      />
    ),
  },
  {
    id: 'gemini',
    titleKey: 'Models & Routing',
    build: (settings: ModelSettings) => (
      <UnifiedModelsRoutingSection
        settings={settings}
        initialAdvancedTab='gemini'
      />
    ),
  },
  {
    id: 'grok',
    titleKey: 'Grok',
    build: (settings: ModelSettings) => (
      <GrokSettingsCard
        defaultValues={{
          'grok.violation_deduction_enabled':
            settings['grok.violation_deduction_enabled'] ?? true,
          'grok.violation_deduction_amount':
            settings['grok.violation_deduction_amount'] ?? 0.05,
        }}
      />
    ),
  },
] as const

export type ModelSectionId = (typeof MODELS_SECTIONS)[number]['id']

const modelsRegistry = createSectionRegistry<ModelSectionId, ModelSettings>({
  sections: MODELS_SECTIONS,
  defaultSection: 'routing-reliability',
  basePath: '/system-settings/models',
  urlStyle: 'path',
})

export const MODELS_SECTION_IDS = modelsRegistry.sectionIds
export const MODELS_DEFAULT_SECTION = modelsRegistry.defaultSection
export const getModelsSectionNavItems = modelsRegistry.getSectionNavItems
export const getModelsSectionContent = modelsRegistry.getSectionContent
export const getModelsSectionMeta = modelsRegistry.getSectionMeta
