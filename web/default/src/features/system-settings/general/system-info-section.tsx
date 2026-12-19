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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'

import { FormDirtyIndicator } from '../components/form-dirty-indicator'
import { FormNavigationGuard } from '../components/form-navigation-guard'
import {
  SettingsCategoryCard,
  SettingsForm,
  SettingsFormGrid,
  SettingsFormGridItem,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useSettingsForm } from '../hooks/use-settings-form'
import { useUpdateOption } from '../hooks/use-update-option'

const _systemInfoSchema = z.object({
  SystemName: z.string().min(1),
  ServerAddress: z.string().optional(),
  Logo: z.string().url().optional().or(z.literal('')),
  Footer: z.string().optional(),
  HomePageStyle: z.enum(['standard', 'whale', 'bulls']),
  HomePageContent: z.string().optional(),
  HomeDownloadURL: z.string().optional(),
  HomeQQGroup: z.string().optional(),
  HomeQQInviteURL: z.string().optional(),

  legal: z.object({
    user_agreement: z.string().optional(),
    privacy_policy: z.string().optional(),
  }),
})

type SystemInfoFormValues = z.infer<typeof _systemInfoSchema>

type SystemInfoSectionProps = {
  defaultValues: SystemInfoFormValues
}

function normalizeValue(value: unknown): string {
  if (value === undefined || value === null) return ''
  return typeof value === 'string' ? value : String(value)
}

export function SystemInfoSection({ defaultValues }: SystemInfoSectionProps) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()

  const styles = [
    { value: 'standard', label: t('Standard homepage') },
    { value: 'whale', label: t('Whale Leap') },
    { value: 'bulls', label: t('Three Bulls in Motion') },
  ]
  const normalizedDefaults: SystemInfoFormValues = {
    SystemName: normalizeValue(defaultValues.SystemName),
    ServerAddress: normalizeValue(defaultValues.ServerAddress),
    Logo: normalizeValue(defaultValues.Logo),
    Footer: normalizeValue(defaultValues.Footer),
    HomePageStyle:
      defaultValues.HomePageStyle === 'bulls' ||
      defaultValues.HomePageStyle === 'standard'
        ? defaultValues.HomePageStyle
        : 'whale',
    HomePageContent: normalizeValue(defaultValues.HomePageContent),
    HomeDownloadURL: normalizeValue(defaultValues.HomeDownloadURL),
    HomeQQGroup: normalizeValue(defaultValues.HomeQQGroup),
    HomeQQInviteURL: normalizeValue(defaultValues.HomeQQInviteURL),
    legal: {
      user_agreement: normalizeValue(defaultValues.legal?.user_agreement),
      privacy_policy: normalizeValue(defaultValues.legal?.privacy_policy),
    },
  }

  const homeLink = z
    .string()
    .trim()
    .refine((value) => {
      if (!value) return true
      if (
        value.length > 2048 ||
        !/^https?:\/\/[^/]/i.test(value) ||
        /[\s\\]/.test(value)
      ) {
        return false
      }
      try {
        const url = new URL(value)
        return !url.username && !url.password
      } catch {
        return false
      }
    }, t('Provide a valid URL starting with http:// or https://'))
    .optional()
  const systemInfoSchemaWithI18n = z.object({
    SystemName: z.string().min(1, {
      error: () => t('System name is required'),
    }),
    ServerAddress: z.string().optional(),
    Logo: z.string().url().optional().or(z.literal('')),
    Footer: z.string().optional(),
    HomePageStyle: z.enum(['standard', 'whale', 'bulls']),
    HomePageContent: z.string().optional(),
    HomeDownloadURL: homeLink,
    HomeQQGroup: z
      .string()
      .trim()
      .regex(/^[0-9]{0,20}$/, t('Enter up to 20 digits'))
      .optional(),
    HomeQQInviteURL: homeLink,
    legal: z.object({
      user_agreement: z.string().optional(),
      privacy_policy: z.string().optional(),
    }),
  })

  const { form, handleSubmit, handleReset, isDirty, isSubmitting } =
    useSettingsForm<SystemInfoFormValues>({
      resolver: zodResolver(systemInfoSchemaWithI18n) as Resolver<
        SystemInfoFormValues,
        unknown,
        SystemInfoFormValues
      >,
      defaultValues: normalizedDefaults,
      onSubmit: async (_data, changedFields) => {
        for (const [key, value] of Object.entries(changedFields)) {
          let v = normalizeValue(value)
          if (key === 'ServerAddress') {
            v = v.replace(/\/+$/, '')
          }
          await updateOption.mutateAsync({
            key,
            value: v,
          })
        }
      },
    })

  return (
    <>
      <FormNavigationGuard when={isDirty} />

      <SettingsSection title={t('System Information')}>
        <Form {...form}>
          <SettingsForm onSubmit={handleSubmit}>
            <SettingsPageFormActions
              onSave={handleSubmit}
              onReset={handleReset}
              isSaving={isSubmitting || updateOption.isPending}
              isResetDisabled={!isDirty}
            />
            <FormDirtyIndicator isDirty={isDirty} />

            {/* 1. Brand & Domain */}
            <SettingsCategoryCard
              title={t('Brand & Domain')}
              description={t(
                'Core site name, public callback address, and brand logo displayed in headers and browser tabs.'
              )}
            >
              <SettingsFormGrid>
                <FormField
                  control={form.control}
                  name='SystemName'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('System Name')}</FormLabel>
                      <FormControl>
                        <Input placeholder={t('New API')} {...field} />
                      </FormControl>
                      <FormDescription>
                        {t('The name displayed across the application')}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='ServerAddress'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Server Address')}</FormLabel>
                      <FormControl>
                        <Input
                          placeholder='https://yourdomain.com'
                          {...field}
                        />
                      </FormControl>
                      <FormDescription>
                        {t(
                          'The public URL of your server, used for OAuth callbacks, webhooks, and other external integrations'
                        )}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <SettingsFormGridItem span='full'>
                  <FormField
                    control={form.control}
                    name='Logo'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Logo URL')}</FormLabel>
                        <FormControl>
                          <Input
                            placeholder={t('https://example.com/logo.png')}
                            {...field}
                          />
                        </FormControl>
                        <FormDescription>
                          {t('URL to your logo image (optional)')}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </SettingsFormGridItem>

                <SettingsFormGridItem span='full'>
                  <FormField
                    control={form.control}
                    name='Footer'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Footer')}</FormLabel>
                        <FormControl>
                          <Textarea
                            placeholder={t(
                              '© 2025 Your Company. All rights reserved.'
                            )}
                            rows={3}
                            {...field}
                          />
                        </FormControl>
                        <FormDescription>
                          {t('Footer text displayed at the bottom of pages')}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </SettingsFormGridItem>
              </SettingsFormGrid>
            </SettingsCategoryCard>

            {/* 2. Homepage & Entry Links */}
            <SettingsCategoryCard
              title={t('Homepage & Entry Links')}
              description={t(
                'Choose the landing theme (Whale Leap, Three Bulls, or Standard), client download links, community group, or custom homepage markup.'
              )}
            >
              <SettingsFormGrid>
                <FormField
                  control={form.control}
                  name='HomePageStyle'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Home page style')}</FormLabel>
                      <Select
                        items={styles}
                        value={field.value}
                        onValueChange={field.onChange}
                      >
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent alignItemWithTrigger={false}>
                          {styles.map(({ value, label }) => (
                            <SelectItem key={value} value={value}>
                              {label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormDescription>
                        {t('Custom home page content overrides this style.')}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                {(
                  [
                    ['HomeDownloadURL', t('Hi AI download URL')],
                    ['HomeQQGroup', t('QQ group number')],
                    ['HomeQQInviteURL', t('QQ group invite URL')],
                  ] as const
                ).map(([name, label]) => (
                  <FormField
                    key={name}
                    control={form.control}
                    name={name}
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{label}</FormLabel>
                        <FormControl>
                          <Input
                            {...field}
                            inputMode={
                              name === 'HomeQQGroup' ? 'numeric' : 'url'
                            }
                          />
                        </FormControl>
                        <FormDescription>
                          {t(
                            'Leave blank to hide this action on the built-in homepage.'
                          )}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                ))}

                <SettingsFormGridItem span='full'>
                  <FormField
                    control={form.control}
                    name='HomePageContent'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Home Page Content')}</FormLabel>
                        <FormControl>
                          <Textarea
                            placeholder={t('Welcome to our New API...')}
                            rows={4}
                            {...field}
                          />
                        </FormControl>
                        <FormDescription>
                          {t(
                            'Content displayed on the home page (supports Markdown)'
                          )}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </SettingsFormGridItem>
              </SettingsFormGrid>
            </SettingsCategoryCard>

            {/* 3. Legal & Compliance */}
            <SettingsCategoryCard
              title={t('Legal & Compliance')}
              description={t(
                'Terms of service and privacy policy shown during account sign-up. Leave blank to disable.'
              )}
            >
              <SettingsFormGrid>
                <FormField
                  control={form.control}
                  name='legal.user_agreement'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('User Agreement')}</FormLabel>
                      <FormControl>
                        <Textarea
                          placeholder={t(
                            'Provide Markdown, HTML, or an external URL for the user agreement'
                          )}
                          rows={4}
                          {...field}
                        />
                      </FormControl>
                      <FormDescription>
                        {t(
                          'Leave empty to disable the agreement requirement. Supports Markdown, HTML, or a full URL to redirect users.'
                        )}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='legal.privacy_policy'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Privacy Policy')}</FormLabel>
                      <FormControl>
                        <Textarea
                          placeholder={t(
                            'Provide Markdown, HTML, or an external URL for the privacy policy'
                          )}
                          rows={4}
                          {...field}
                        />
                      </FormControl>
                      <FormDescription>
                        {t(
                          'Leave empty to disable the privacy policy requirement. Supports Markdown, HTML, or a full URL to redirect users.'
                        )}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </SettingsFormGrid>
            </SettingsCategoryCard>
          </SettingsForm>
        </Form>
      </SettingsSection>
    </>
  )
}
