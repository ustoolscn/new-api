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
import { useEffect } from 'react'
import { useForm } from 'react-hook-form'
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
import { Textarea } from '@/components/ui/textarea'

import {
  SettingsCategoryCard,
  SettingsForm,
  SettingsSwitchContent,
  SettingsSwitchItem,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useUpdateOption } from '../hooks/use-update-option'

const createSensitiveSchema = (t: (key: string) => string) =>
  z.object({
    CheckSensitiveEnabled: z.boolean(),
    CheckSensitiveOnPromptEnabled: z.boolean(),
    SensitiveWords: z.string().optional(),
    ModerationEnabled: z.boolean(),
    ModerationModel: z.string().optional(),
    ModerationBaseURL: z.string().optional(),
    ModerationAPIKey: z.string().optional(),
    ModerationTimeoutSeconds: z
      .number()
      .int({
        error: t(
          'Moderation timeout must be a whole number between 1 and 120 seconds'
        ),
      })
      .min(1, {
        error: t(
          'Moderation timeout must be a whole number between 1 and 120 seconds'
        ),
      })
      .max(120, {
        error: t(
          'Moderation timeout must be a whole number between 1 and 120 seconds'
        ),
      }),
    ModerationFailureMode: z.string().optional(),
    ModerationBlockCategories: z.string().optional(),
  })

type SensitiveFormValues = z.infer<ReturnType<typeof createSensitiveSchema>>

type SensitiveWordsSectionProps = {
  defaultValues: SensitiveFormValues
}

export function SensitiveWordsSection({
  defaultValues,
}: SensitiveWordsSectionProps) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()
  const sensitiveSchema = createSensitiveSchema(t)
  const form = useForm<SensitiveFormValues>({
    resolver: zodResolver(sensitiveSchema),
    defaultValues,
  })

  useEffect(() => {
    form.reset(defaultValues)
  }, [defaultValues, form])

  const onSubmit = async (values: SensitiveFormValues) => {
    const updates = Object.entries(values).filter(
      ([key, value]) =>
        value !== defaultValues[key as keyof SensitiveFormValues]
    )

    for (const [key, value] of updates) {
      await updateOption.mutateAsync({ key, value: value ?? '' })
    }
  }

  const sensitiveEnabled = form.watch('CheckSensitiveEnabled')
  const moderationEnabled = form.watch('ModerationEnabled')

  return (
    <SettingsSection title={t('Sensitive Words')}>
      <Form {...form}>
        <SettingsForm onSubmit={form.handleSubmit(onSubmit)}>
          <SettingsPageFormActions
            onSave={form.handleSubmit(onSubmit)}
            isSaving={updateOption.isPending}
            saveLabel='Save sensitive words'
          />

          <SettingsCategoryCard
            title={t('Keyword Filtering')}
            description={t(
              'Block requests containing specified keywords locally before forwarding to upstream models.'
            )}
          >
            <div className='space-y-4'>
              <div className='divide-border/50 divide-y'>
                <FormField
                  control={form.control}
                  name='CheckSensitiveEnabled'
                  render={({ field }) => (
                    <SettingsSwitchItem className='pt-0'>
                      <SettingsSwitchContent>
                        <FormLabel>{t('Enable filtering')}</FormLabel>
                        <FormDescription>
                          {t(
                            'Blocks messages when sensitive keywords are detected.'
                          )}
                        </FormDescription>
                      </SettingsSwitchContent>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                    </SettingsSwitchItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='CheckSensitiveOnPromptEnabled'
                  render={({ field }) => (
                    <SettingsSwitchItem className='pb-0'>
                      <SettingsSwitchContent>
                        <FormLabel>{t('Inspect user prompts')}</FormLabel>
                        <FormDescription>
                          {t(
                            'When enabled, prompts are scanned before reaching upstream models.'
                          )}
                        </FormDescription>
                      </SettingsSwitchContent>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                    </SettingsSwitchItem>
                  )}
                />
              </div>

              {sensitiveEnabled ? (
                <div className='border-border/60 border-t pt-4'>
                  <FormField
                    control={form.control}
                    name='SensitiveWords'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Blocked keywords')}</FormLabel>
                        <FormControl>
                          <Textarea
                            rows={8}
                            placeholder={t('Enter one keyword per line')}
                            {...field}
                          />
                        </FormControl>
                        <FormDescription>
                          {t(
                            'Each line represents one keyword. Leave blank to disable the list but keep the switch states.'
                          )}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              ) : null}
            </div>
          </SettingsCategoryCard>

          <SettingsCategoryCard
            title={t('AI Content Moderation')}
            description={t(
              'Call an OpenAI-compatible moderation model to inspect prompt text and images before routing.'
            )}
          >
            <div className='space-y-4'>
              <FormField
                control={form.control}
                name='ModerationEnabled'
                render={({ field }) => (
                  <SettingsSwitchItem className='py-0'>
                    <SettingsSwitchContent>
                      <FormLabel>{t('Enable moderation model')}</FormLabel>
                      <FormDescription>
                        {t(
                          'Use OpenAI moderation to inspect prompt text and images before routing.'
                        )}
                      </FormDescription>
                    </SettingsSwitchContent>
                    <FormControl>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                  </SettingsSwitchItem>
                )}
              />

              {moderationEnabled ? (
                <div className='border-border/60 space-y-4 border-t pt-4'>
                  <div className='grid gap-4 md:grid-cols-2'>
                    <FormField
                      control={form.control}
                      name='ModerationBaseURL'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('Moderation API Base URL')}</FormLabel>
                          <FormControl>
                            <Input
                              placeholder='https://api.openai.com/v1'
                              {...field}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name='ModerationModel'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('Moderation Model')}</FormLabel>
                          <FormControl>
                            <Input
                              placeholder='omni-moderation-latest'
                              {...field}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name='ModerationAPIKey'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('Moderation API Key')}</FormLabel>
                          <FormControl>
                            <Input
                              type='password'
                              placeholder={t('Leave blank to keep unchanged')}
                              autoComplete='off'
                              {...field}
                            />
                          </FormControl>
                          <FormDescription>
                            {t(
                              'This key is stored server-side and is not returned after saving.'
                            )}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name='ModerationTimeoutSeconds'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('Moderation Timeout')}</FormLabel>
                          <FormControl>
                            <Input
                              type='number'
                              min={1}
                              max={120}
                              value={field.value}
                              onChange={(event) =>
                                field.onChange(Number(event.target.value))
                              }
                            />
                          </FormControl>
                          <FormDescription>{t('Seconds')}</FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name='ModerationFailureMode'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('Moderation Failure Mode')}</FormLabel>
                          <FormControl>
                            <Input placeholder='open' {...field} />
                          </FormControl>
                          <FormDescription>
                            {t(
                              'Use open to allow requests when moderation is unavailable, or closed to reject them.'
                            )}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>

                  <FormField
                    control={form.control}
                    name='ModerationBlockCategories'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>
                          {t('Blocked Moderation Categories')}
                        </FormLabel>
                        <FormControl>
                          <Textarea
                            rows={5}
                            placeholder={
                              'sexual/minors\nself-harm/instructions\nillicit/violent'
                            }
                            {...field}
                          />
                        </FormControl>
                        <FormDescription>
                          {t(
                            'One category per line. Flagged categories outside this list are logged as warnings.'
                          )}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              ) : null}
            </div>
          </SettingsCategoryCard>
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
