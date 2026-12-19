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
import { zodResolver } from '@hookform/resolvers/zod'
import type { Resolver } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import * as z from 'zod'

import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'

import { FormDirtyIndicator } from '../components/form-dirty-indicator'
import { FormNavigationGuard } from '../components/form-navigation-guard'
import { QuotaCurrencyInput } from '../components/quota-currency-input'
import {
  SettingsCategoryCard,
  SettingsForm,
  SettingsSwitchContent,
  SettingsSwitchItem,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useSettingsForm } from '../hooks/use-settings-form'
import { useUpdateOption } from '../hooks/use-update-option'

const quotaSchema = z.object({
  PreConsumedQuota: z.coerce.number().min(0),
  TopUpLink: z.string(),
  quota_setting: z.object({
    enable_free_model_pre_consume: z.boolean(),
  }),
})

type QuotaFormValues = z.infer<typeof quotaSchema>

type QuotaSettingsSectionProps = {
  defaultValues: QuotaFormValues
}

export function QuotaSettingsSection({
  defaultValues,
}: QuotaSettingsSectionProps) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()

  const { form, handleSubmit, isDirty, isSubmitting } =
    useSettingsForm<QuotaFormValues>({
      resolver: zodResolver(quotaSchema) as Resolver<
        QuotaFormValues,
        unknown,
        QuotaFormValues
      >,
      defaultValues,
      onSubmit: async (_data, changedFields) => {
        for (const [key, value] of Object.entries(changedFields)) {
          await updateOption.mutateAsync({
            key,
            value: value as string | number | boolean,
          })
        }
      },
    })

  return (
    <SettingsSection title={t('Pre-Consumption & Links')}>
      <FormNavigationGuard when={isDirty} />

      <Form {...form}>
        <SettingsForm onSubmit={handleSubmit}>
          <SettingsPageFormActions
            onSave={handleSubmit}
            isSaving={updateOption.isPending || isSubmitting}
          />
          <FormDirtyIndicator isDirty={isDirty} />

          <SettingsCategoryCard
            title={t('Request Pre-Consumption')}
            description={t(
              'Configure the quota reserved before each model request settles and an optional external top-up link.'
            )}
          >
            <div className='space-y-4'>
              <div className='grid items-start gap-4 md:grid-cols-2'>
                <FormField
                  control={form.control}
                  name='PreConsumedQuota'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Pre-Consumed Quota')}</FormLabel>
                      <FormControl>
                        <QuotaCurrencyInput
                          value={field.value}
                          onChange={(raw) =>
                            field.onChange(raw === '' ? 0 : raw)
                          }
                          name={field.name}
                          onBlur={field.onBlur}
                        />
                      </FormControl>
                      <FormDescription>
                        {t(
                          'Credit temporarily reserved before each request finishes and settles.'
                        )}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='TopUpLink'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Top-Up Link')}</FormLabel>
                      <FormControl>
                        <Input
                          placeholder={t('https://example.com/topup')}
                          {...field}
                        />
                      </FormControl>
                      <FormDescription>
                        {t('External link for users to purchase quota')}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <div className='border-border/60 border-t pt-3'>
                <FormField
                  control={form.control}
                  name='quota_setting.enable_free_model_pre_consume'
                  render={({ field }) => (
                    <SettingsSwitchItem className='py-0'>
                      <SettingsSwitchContent>
                        <FormLabel>
                          {t('Pre-Consume for Free Models')}
                        </FormLabel>
                        <FormDescription>
                          {t(
                            'When enabled, zero-cost models also pre-consume quota before final settlement.'
                          )}
                        </FormDescription>
                      </SettingsSwitchContent>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={field.onChange}
                          disabled={updateOption.isPending}
                        />
                      </FormControl>
                    </SettingsSwitchItem>
                  )}
                />
              </div>
            </div>
          </SettingsCategoryCard>
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
