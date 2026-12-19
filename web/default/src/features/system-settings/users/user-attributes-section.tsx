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
import { Code2, Palette } from 'lucide-react'
import { useEffect, useState, type ChangeEvent } from 'react'
import { useForm, type Resolver } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import * as z from 'zod'

import { Button } from '@/components/ui/button'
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
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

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
import { useUpdateOption } from '../hooks/use-update-option'
import { RateLimitVisualEditor } from '../request-limits/rate-limit-visual-editor'

const isValidRateLimitJSON = (value: string | undefined) => {
  if (!value || value.trim() === '') return true
  try {
    const parsed = JSON.parse(value)
    if (typeof parsed !== 'object' || Array.isArray(parsed)) return false
    for (const [, val] of Object.entries(parsed)) {
      if (!Array.isArray(val) || val.length !== 2) return false
      if (typeof val[0] !== 'number' || typeof val[1] !== 'number') return false
      if (val[0] < 0 || val[1] < 1) return false
      if (val[0] > 2147483647 || val[1] > 2147483647) return false
    }
    return true
  } catch {
    return false
  }
}

const isValidConcurrencyJSON = (value: string | undefined) => {
  if (!value || value.trim() === '') return true
  try {
    const parsed = JSON.parse(value)
    if (typeof parsed !== 'object' || Array.isArray(parsed)) return false
    for (const [, val] of Object.entries(parsed)) {
      if (typeof val !== 'number') return false
      if (val < 0 || val > 2147483647) return false
    }
    return true
  } catch {
    return false
  }
}

const createUserAttributesSchema = (t: (key: string) => string) =>
  z.object({
    QuotaForNewUser: z.coerce.number().min(0),
    QuotaForInviter: z.coerce.number().min(0),
    QuotaForInvitee: z.coerce.number().min(0),
    referral_commission_rate: z.coerce.number().min(0).max(100),
    ModelRequestRateLimitEnabled: z.boolean(),
    ModelRequestRateLimitDurationMinutes: z.coerce.number().min(0),
    ModelRequestRateLimitCount: z.coerce.number().min(0).max(100000000),
    ModelRequestRateLimitSuccessCount: z.coerce.number().min(1).max(100000000),
    ModelRequestRateLimitGroup: z
      .string()
      .optional()
      .refine(isValidRateLimitJSON, {
        message: t('Invalid JSON format or values out of allowed range'),
      }),
    ModelRequestConcurrencyLimitEnabled: z.boolean(),
    ModelRequestConcurrencyLimitCount: z.coerce.number().min(0).max(100000000),
    ModelRequestConcurrencyLimitGroup: z
      .string()
      .optional()
      .refine(isValidConcurrencyJSON, {
        message: t('Invalid JSON format or values out of allowed range'),
      }),
    max_user_tokens: z.coerce.number().min(1),
  })

export type UserAttributesFormValues = z.infer<
  ReturnType<typeof createUserAttributesSchema>
>

type QuotaInputValue = number | ''

type UserAttributesSectionProps = {
  defaultValues: UserAttributesFormValues
}

export function UserAttributesSection({
  defaultValues,
}: UserAttributesSectionProps) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()
  const [useVisualEditor, setUseVisualEditor] = useState(true)

  const schema = createUserAttributesSchema(t)

  const form = useForm<UserAttributesFormValues>({
    resolver: zodResolver(schema) as Resolver<UserAttributesFormValues>,
    mode: 'onChange',
    defaultValues,
  })

  useEffect(() => {
    form.reset(defaultValues)
  }, [defaultValues, form])

  const handleNumberChange =
    (onChange: (value: QuotaInputValue) => void) =>
    (event: ChangeEvent<HTMLInputElement>) => {
      const value = event.currentTarget.valueAsNumber
      onChange(Number.isNaN(value) ? '' : value)
    }

  const concurrencyGroupValue =
    form.watch('ModelRequestConcurrencyLimitGroup') || ''

  const setConcurrencyGroupValue = (value: string) => {
    form.setValue('ModelRequestConcurrencyLimitGroup', value, {
      shouldDirty: true,
      shouldTouch: true,
      shouldValidate: true,
    })
  }

  const onSubmit = async (values: UserAttributesFormValues) => {
    const keyMap: Record<keyof UserAttributesFormValues, string> = {
      QuotaForNewUser: 'QuotaForNewUser',
      QuotaForInviter: 'QuotaForInviter',
      QuotaForInvitee: 'QuotaForInvitee',
      referral_commission_rate: 'payment_setting.referral_commission_rate',
      ModelRequestRateLimitEnabled: 'ModelRequestRateLimitEnabled',
      ModelRequestRateLimitDurationMinutes:
        'ModelRequestRateLimitDurationMinutes',
      ModelRequestRateLimitCount: 'ModelRequestRateLimitCount',
      ModelRequestRateLimitSuccessCount: 'ModelRequestRateLimitSuccessCount',
      ModelRequestRateLimitGroup: 'ModelRequestRateLimitGroup',
      ModelRequestConcurrencyLimitEnabled:
        'ModelRequestConcurrencyLimitEnabled',
      ModelRequestConcurrencyLimitCount: 'ModelRequestConcurrencyLimitCount',
      ModelRequestConcurrencyLimitGroup: 'ModelRequestConcurrencyLimitGroup',
      max_user_tokens: 'token_setting.max_user_tokens',
    }

    const entries = Object.entries(values) as Array<
      [keyof UserAttributesFormValues, string | number | boolean | undefined]
    >

    for (const [fieldKey, value] of entries) {
      if (value !== defaultValues[fieldKey]) {
        await updateOption.mutateAsync({
          key: keyMap[fieldKey],
          value: value ?? '',
        })
      }
    }
  }

  const rateLimitEnabled = form.watch('ModelRequestRateLimitEnabled')
  const concurrencyLimitEnabled = form.watch(
    'ModelRequestConcurrencyLimitEnabled'
  )
  const { isDirty, isSubmitting } = form.formState

  return (
    <SettingsSection title={t('User Attributes')}>
      <FormNavigationGuard when={isDirty} />

      <Form {...form}>
        <SettingsForm onSubmit={form.handleSubmit(onSubmit)}>
          <SettingsPageFormActions
            onSave={form.handleSubmit(onSubmit)}
            isSaving={updateOption.isPending || isSubmitting}
          />
          <FormDirtyIndicator isDirty={isDirty} />

          {/* 1. New User Bonus & Referral Rewards */}
          <SettingsCategoryCard
            title={t('New User Bonus & Referrals')}
            description={t(
              'Define starting quota granted on sign-up as well as invitation bonuses and top-up commission rate.'
            )}
          >
            <div className='grid items-start gap-4 md:grid-cols-2'>
              <FormField
                control={form.control}
                name='QuotaForNewUser'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('New User Quota')}</FormLabel>
                    <FormControl>
                      <QuotaCurrencyInput
                        value={field.value}
                        onChange={(raw) => field.onChange(raw === '' ? 0 : raw)}
                        onBlur={field.onBlur}
                        name={field.name}
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'Initial credit granted to newly registered users, automatically converted to internal quota units.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='referral_commission_rate'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Referral commission rate')}</FormLabel>
                    <FormControl>
                      <div className='flex items-center gap-2'>
                        <Input
                          type='number'
                          min={0}
                          max={100}
                          step='0.01'
                          value={field.value ?? ''}
                          onChange={handleNumberChange(field.onChange)}
                          name={field.name}
                          onBlur={field.onBlur}
                          ref={field.ref}
                        />
                        <span className='text-muted-foreground shrink-0 text-sm'>
                          %
                        </span>
                      </div>
                    </FormControl>
                    <FormDescription>
                      {t(
                        'Percentage of an invited user’s credited top-up balance that becomes claimable commission.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='QuotaForInviter'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Inviter Reward')}</FormLabel>
                    <FormControl>
                      <QuotaCurrencyInput
                        value={field.value}
                        onChange={(raw) => field.onChange(raw === '' ? 0 : raw)}
                        onBlur={field.onBlur}
                        name={field.name}
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'Credit awarded to the inviter when a referral signs up.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='QuotaForInvitee'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Invitee Reward')}</FormLabel>
                    <FormControl>
                      <QuotaCurrencyInput
                        value={field.value}
                        onChange={(raw) => field.onChange(raw === '' ? 0 : raw)}
                        onBlur={field.onBlur}
                        name={field.name}
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'Extra credit awarded to newly invited users on sign-up.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          </SettingsCategoryCard>

          {/* 2. Unified Default Rate (RPM), Concurrency & Token Limits */}
          <SettingsCategoryCard
            title={t('Default Rate, Concurrency & Token Limits')}
            description={t(
              'Configure per-user default request rate (RPM), simultaneous in-flight concurrency cap, and maximum API keys per account.'
            )}
          >
            <div className='space-y-4'>
              <div className='divide-border/50 divide-y'>
                <FormField
                  control={form.control}
                  name='ModelRequestRateLimitEnabled'
                  render={({ field }) => (
                    <SettingsSwitchItem className='pt-0'>
                      <SettingsSwitchContent>
                        <FormLabel>{t('Enable rate limiting')}</FormLabel>
                        <FormDescription>
                          {t(
                            'This controls model request rate limiting. Web/API route throttling is configured by environment variables and may still return 429.'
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
                  name='ModelRequestConcurrencyLimitEnabled'
                  render={({ field }) => (
                    <SettingsSwitchItem className='pb-0'>
                      <SettingsSwitchContent>
                        <FormLabel>
                          {t('Enable concurrency limiting')}
                        </FormLabel>
                        <FormDescription>
                          {t(
                            'Restrict how many model requests each user can run at the same time.'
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

              {rateLimitEnabled ? (
                <div className='border-border/60 grid items-start gap-4 border-t pt-4 md:grid-cols-3'>
                  <FormField
                    control={form.control}
                    name='ModelRequestRateLimitDurationMinutes'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Limit period')}</FormLabel>
                        <FormControl>
                          <div className='flex items-center gap-2'>
                            <Input
                              type='number'
                              min={0}
                              step={1}
                              value={field.value ?? 0}
                              onChange={(e) =>
                                field.onChange(parseInt(e.target.value) || 0)
                              }
                            />
                            <span className='text-muted-foreground shrink-0 text-sm'>
                              {t('minutes')}
                            </span>
                          </div>
                        </FormControl>
                        <FormDescription>
                          {t('Time window for rate limiting')}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name='ModelRequestRateLimitCount'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Max requests per period')}</FormLabel>
                        <FormControl>
                          <div className='flex items-center gap-2'>
                            <Input
                              type='number'
                              min={0}
                              max={100000000}
                              step={1}
                              value={field.value ?? 0}
                              onChange={(e) =>
                                field.onChange(parseInt(e.target.value) || 0)
                              }
                            />
                            <span className='text-muted-foreground shrink-0 text-sm'>
                              {t('times')}
                            </span>
                          </div>
                        </FormControl>
                        <FormDescription>
                          {t('Including failed requests, 0 = unlimited')}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name='ModelRequestRateLimitSuccessCount'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Max successful requests')}</FormLabel>
                        <FormControl>
                          <div className='flex items-center gap-2'>
                            <Input
                              type='number'
                              min={1}
                              max={100000000}
                              step={1}
                              value={field.value ?? 1}
                              onChange={(e) =>
                                field.onChange(parseInt(e.target.value) || 1)
                              }
                            />
                            <span className='text-muted-foreground shrink-0 text-sm'>
                              {t('times')}
                            </span>
                          </div>
                        </FormControl>
                        <FormDescription>
                          {t('Only successful requests')}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              ) : null}

              <div className='border-border/60 grid items-start gap-4 border-t pt-4 md:grid-cols-2'>
                {concurrencyLimitEnabled ? (
                  <FormField
                    control={form.control}
                    name='ModelRequestConcurrencyLimitCount'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Max concurrent requests')}</FormLabel>
                        <FormControl>
                          <div className='flex items-center gap-2'>
                            <Input
                              type='number'
                              min={0}
                              max={100000000}
                              step={1}
                              value={field.value ?? 0}
                              onChange={(e) =>
                                field.onChange(parseInt(e.target.value) || 0)
                              }
                            />
                            <span className='text-muted-foreground shrink-0 text-sm'>
                              {t('requests')}
                            </span>
                          </div>
                        </FormControl>
                        <FormDescription>
                          {t(
                            'Concurrent in-flight model requests per user, 0 = unlimited'
                          )}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                ) : null}

                <FormField
                  control={form.control}
                  name='max_user_tokens'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Maximum tokens per user')}</FormLabel>
                      <FormControl>
                        <Input
                          type='number'
                          min={1}
                          step={1}
                          value={field.value ?? 1000}
                          onChange={(e) =>
                            field.onChange(Number.parseInt(e.target.value) || 1)
                          }
                        />
                      </FormControl>
                      <FormDescription>
                        {t(
                          'Maximum number of tokens each user can create. Default 1000. Setting too large may affect performance.'
                        )}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
            </div>
          </SettingsCategoryCard>

          {/* 4. Per-Group Rate & Concurrency Overrides */}
          <SettingsCategoryCard
            title={t('Per-Group Overrides')}
            description={t(
              'Assign custom rate and concurrency ceilings to specific user groups such as VIP or default.'
            )}
          >
            <FormField
              control={form.control}
              name='ModelRequestRateLimitGroup'
              render={({ field }) => (
                <FormItem>
                  <div className='flex items-center justify-between'>
                    <FormLabel>{t('Group-based rate limits')}</FormLabel>
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      onClick={() => setUseVisualEditor(!useVisualEditor)}
                    >
                      {useVisualEditor ? (
                        <>
                          <Code2 className='mr-2 h-4 w-4' />
                          {t('JSON Mode')}
                        </>
                      ) : (
                        <>
                          <Palette className='mr-2 h-4 w-4' />
                          {t('Visual Mode')}
                        </>
                      )}
                    </Button>
                  </div>
                  <FormControl>
                    {useVisualEditor ? (
                      <RateLimitVisualEditor
                        value={field.value || ''}
                        onChange={field.onChange}
                        concurrencyValue={concurrencyGroupValue}
                        onConcurrencyChange={setConcurrencyGroupValue}
                      />
                    ) : (
                      <div className='grid items-start gap-4 lg:grid-cols-2'>
                        <div className='space-y-2'>
                          <Label className='text-sm'>
                            {t('Group-based rate limits')}
                          </Label>
                          <Textarea
                            rows={6}
                            placeholder={`{\n  "default": [200, 100],\n  "vip": [0, 1000]\n}`}
                            className='font-mono text-sm'
                            {...field}
                          />
                        </div>
                        <div className='space-y-2'>
                          <Label className='text-sm'>
                            {t('Max concurrent requests')}
                          </Label>
                          <Textarea
                            rows={6}
                            placeholder={`{\n  "default": 2,\n  "vip": 10\n}`}
                            className='font-mono text-sm'
                            value={concurrencyGroupValue}
                            onChange={(e) =>
                              setConcurrencyGroupValue(e.target.value)
                            }
                          />
                        </div>
                      </div>
                    )}
                  </FormControl>
                  {!useVisualEditor && (
                    <FormDescription>
                      <div className='space-y-1 text-xs'>
                        <p className='font-semibold'>{t('Format:')}</p>
                        <ul className='list-inside list-disc space-y-0.5 pl-2'>
                          <li>
                            {t('JSON object:')}{' '}
                            {`{"groupName": [maxRequests, maxSuccess]}`}
                          </li>
                          <li>
                            {t('Example:')}{' '}
                            {`{"default": [200, 100], "vip": [0, 1000]}`}
                          </li>
                          <li>
                            {t(
                              'maxRequests ≥ 0, maxSuccess ≥ 1, both ≤ 2,147,483,647'
                            )}
                          </li>
                          <li>
                            {t(
                              'Group config overrides global limits, shares the same period'
                            )}
                          </li>
                        </ul>
                      </div>
                    </FormDescription>
                  )}
                  <FormMessage />
                  {form.formState.errors.ModelRequestConcurrencyLimitGroup
                    ?.message && (
                    <p className='text-destructive text-sm font-medium'>
                      {
                        form.formState.errors.ModelRequestConcurrencyLimitGroup
                          .message
                      }
                    </p>
                  )}
                </FormItem>
              )}
            />
          </SettingsCategoryCard>
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
