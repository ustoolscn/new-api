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
import { getRouteApi } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { FormDescriptionModeProvider } from '@/components/ui/form'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { SettingsPageProvider } from '@/features/system-settings/components/settings-page-context'
import {
  getOptionValue,
  useSystemOptions,
} from '@/features/system-settings/hooks/use-system-options'
import { RatioSettingsCard } from '@/features/system-settings/models/ratio-settings-card'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { ModelsDialogs } from './components/models-dialogs'
import { ModelsPrimaryButtons } from './components/models-primary-buttons'
import { ModelsProvider } from './components/models-provider'
import { ModelsTable } from './components/models-table'
import { UnsetModelsTable } from './components/unset-models-table'

type ModelsViewTab = 'metadata' | 'unset-models' | 'tool-prices'

const route = getRouteApi('/_authenticated/models/$section')

const defaultModelPricingOptions = {
  ModelPrice: '',
  ModelRatio: '',
  CacheRatio: '',
  CreateCacheRatio: '',
  CompletionRatio: '',
  ImageRatio: '',
  AudioRatio: '',
  AudioCompletionRatio: '',
  ExposeRatioEnabled: false,
  'billing_setting.billing_mode': '{}',
  'billing_setting.billing_expr': '{}',
  'billing_setting.video_price': '{}',
  'tool_price_setting.prices': '{}',
  TopupGroupRatio: '',
  GroupRatio: '',
  UserUsableGroups: '',
  GroupGroupRatio: '',
  AutoGroups: '',
  DefaultUseAutoGroup: false,
  'group_ratio_setting.group_special_usable_group': '{}',
}

function ToolPricesPanel() {
  const { t } = useTranslation()
  const { data, isLoading } = useSystemOptions()

  const settings = useMemo(
    () => getOptionValue(data?.data, defaultModelPricingOptions),
    [data?.data]
  )

  if (isLoading) {
    return (
      <div className='text-muted-foreground flex min-h-40 items-center justify-center text-sm'>
        {t('Loading settings...')}
      </div>
    )
  }

  return (
    <RatioSettingsCard
      key='tool-prices'
      titleKey='Tool prices'
      modelDefaults={{
        ModelPrice: settings.ModelPrice,
        ModelRatio: settings.ModelRatio,
        CacheRatio: settings.CacheRatio,
        CreateCacheRatio: settings.CreateCacheRatio,
        CompletionRatio: settings.CompletionRatio,
        ImageRatio: settings.ImageRatio,
        AudioRatio: settings.AudioRatio,
        AudioCompletionRatio: settings.AudioCompletionRatio,
        ExposeRatioEnabled: settings.ExposeRatioEnabled,
        BillingMode: settings['billing_setting.billing_mode'],
        BillingExpr: settings['billing_setting.billing_expr'],
        VideoPrice: settings['billing_setting.video_price'],
      }}
      groupDefaults={{
        TopupGroupRatio: settings.TopupGroupRatio,
        GroupRatio: settings.GroupRatio,
        UserUsableGroups: settings.UserUsableGroups,
        GroupGroupRatio: settings.GroupGroupRatio,
        AutoGroups: settings.AutoGroups,
        DefaultUseAutoGroup: settings.DefaultUseAutoGroup,
        GroupSpecialUsableGroup:
          settings['group_ratio_setting.group_special_usable_group'],
      }}
      toolPricesDefault={settings['tool_price_setting.prices']}
      visibleTabs={['tool-prices']}
    />
  )
}

function ModelsContent() {
  const { t } = useTranslation()
  const user = useAuthStore((s) => s.auth.user)
  const canEditPricing = user?.role === ROLE.SUPER_ADMIN
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const [actionsContainer, setActionsContainer] =
    useState<HTMLDivElement | null>(null)
  const [titleStatusContainer, setTitleStatusContainer] =
    useState<HTMLSpanElement | null>(null)

  const rawTab = search.tab
  const activeTab: ModelsViewTab =
    rawTab === 'unset-models'
      ? 'unset-models'
      : canEditPricing && rawTab === 'tool-prices'
        ? 'tool-prices'
        : 'metadata'

  const handleTabChange = (next: string) => {
    const tab = next as ModelsViewTab
    void navigate({
      search: (prev) => ({
        ...prev,
        tab: tab === 'metadata' ? undefined : tab,
      }),
      resetScroll: false,
    })
  }

  return (
    <FormDescriptionModeProvider mode='tooltip'>
      <SettingsPageProvider
        actionsContainer={actionsContainer}
        titleStatusContainer={titleStatusContainer}
      >
        <SectionPageLayout>
          <SectionPageLayout.Title>
            <span className='inline-flex max-w-full min-w-0 items-center gap-2 align-middle'>
              <span className='truncate'>{t('Models')}</span>
              <span
                ref={setTitleStatusContainer}
                className='inline-flex min-w-0 shrink-0 items-center'
              />
            </span>
          </SectionPageLayout.Title>
          <SectionPageLayout.Actions>
            {activeTab === 'tool-prices' ? (
              <div
                ref={setActionsContainer}
                className='flex flex-wrap items-center justify-end gap-2'
              />
            ) : (
              <ModelsPrimaryButtons
                defaultOnlyUnset={activeTab === 'unset-models'}
              />
            )}
          </SectionPageLayout.Actions>
          <SectionPageLayout.Content>
            <div className='flex w-full flex-col gap-4'>
              <Tabs value={activeTab} onValueChange={handleTabChange}>
                <div className='border-border/70 border-b'>
                  <TabsList
                    variant='line'
                    className='h-9 w-fit max-w-full flex-wrap justify-start gap-1 rounded-none bg-transparent p-0'
                  >
                    <TabsTrigger
                      value='metadata'
                      className='flex-none rounded-none px-3 py-2 text-xs font-medium after:bg-primary after:bottom-0'
                    >
                      {t('Model Metadata')}
                    </TabsTrigger>
                    <TabsTrigger
                      value='unset-models'
                      className='flex-none rounded-none px-3 py-2 text-xs font-medium after:bg-primary after:bottom-0'
                    >
                      {t('Unset Models')}
                    </TabsTrigger>
                    {canEditPricing ? (
                      <TabsTrigger
                        value='tool-prices'
                        className='flex-none rounded-none px-3 py-2 text-xs font-medium after:bg-primary after:bottom-0'
                      >
                        {t('Tool prices')}
                      </TabsTrigger>
                    ) : null}
                  </TabsList>
                </div>
              </Tabs>

              {activeTab === 'metadata' ? (
                <ModelsTable />
              ) : activeTab === 'unset-models' ? (
                <UnsetModelsTable />
              ) : (
                <ToolPricesPanel />
              )}
            </div>
          </SectionPageLayout.Content>
        </SectionPageLayout>

        <ModelsDialogs />
      </SettingsPageProvider>
    </FormDescriptionModeProvider>
  )
}

export function Models() {
  return (
    <ModelsProvider>
      <ModelsContent />
    </ModelsProvider>
  )
}
