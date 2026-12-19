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
import { useMemo } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import * as z from 'zod'

import { PasswordInput } from '@/components/password-input'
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
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

import {
  SettingsCategoryCard,
  SettingsForm,
  SettingsFormGrid,
  SettingsSwitchContent,
  SettingsSwitchItem,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useResetForm } from '../hooks/use-reset-form'
import { useUpdateOption } from '../hooks/use-update-option'

type SmtpSecurityMode = 'none' | 'ssl_tls' | 'starttls'

function getSmtpSecurityMode(values: {
  SMTPSSLEnabled: boolean
  SMTPStartTLSEnabled: boolean
}): SmtpSecurityMode {
  if (values.SMTPSSLEnabled) return 'ssl_tls'
  if (values.SMTPStartTLSEnabled) return 'starttls'
  return 'none'
}

const createBasicAuthSchema = (t: (key: string) => string) =>
  z.object({
    PasswordLoginEnabled: z.boolean(),
    PasswordRegisterEnabled: z.boolean(),
    EmailVerificationEnabled: z.boolean(),
    PhoneRegisterEnabled: z.boolean(),
    SMSVerificationEnabled: z.boolean(),
    SMSAccessKeyId: z.string(),
    SMSAccessKeySecret: z.string(),
    SMSSignName: z.string(),
    SMSTemplateCode: z.string(),
    SMSTemplateParam: z.string(),
    SMSSchemeName: z.string(),
    SMSCodeLength: z.string(),
    SMSValidTime: z.string(),
    SMSInterval: z.string(),
    RegisterEnabled: z.boolean(),
    EmailDomainRestrictionEnabled: z.boolean(),
    EmailAliasRestrictionEnabled: z.boolean(),
    EmailDomainWhitelist: z.string(),
    SMTPServer: z.string(),
    SMTPPort: z.string().refine((value) => {
      const trimmed = value.trim()
      if (!trimmed) return true
      return /^\d+$/.test(trimmed)
    }, t('Port must be a positive integer')),
    SMTPAccount: z.string(),
    SMTPFrom: z.string().refine((value) => {
      const trimmed = value.trim()
      if (!trimmed) return true
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)
    }, t('Enter a valid email or leave blank')),
    SMTPToken: z.string(),
    SMTPSSLEnabled: z.boolean(),
    SMTPStartTLSEnabled: z.boolean(),
    SMTPInsecureSkipVerify: z.boolean(),
    SMTPForceAuthLogin: z.boolean(),
  })

type BasicAuthFormValues = z.infer<ReturnType<typeof createBasicAuthSchema>>

type BasicAuthSectionProps = {
  defaultValues: BasicAuthFormValues
}

export function BasicAuthSection({ defaultValues }: BasicAuthSectionProps) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()
  const basicAuthSchema = useMemo(() => createBasicAuthSchema(t), [t])

  const formDefaults = useMemo<BasicAuthFormValues>(
    () => ({
      ...defaultValues,
      EmailDomainWhitelist: defaultValues.EmailDomainWhitelist.split(',')
        .map((domain) => domain.trim())
        .filter(Boolean)
        .join('\n'),
    }),
    [defaultValues]
  )

  const form = useForm<BasicAuthFormValues>({
    resolver: zodResolver(basicAuthSchema),
    defaultValues: formDefaults,
  })

  useResetForm(form, formDefaults)

  const onSubmit = async (data: BasicAuthFormValues) => {
    const securityMode = getSmtpSecurityMode(data)
    const normalizedData: BasicAuthFormValues = {
      ...data,
      SMTPServer: data.SMTPServer.trim(),
      SMTPPort: data.SMTPPort.trim(),
      SMTPAccount: data.SMTPAccount.trim(),
      SMTPFrom: data.SMTPFrom.trim(),
      SMTPToken: data.SMTPToken.trim(),
      SMTPSSLEnabled: securityMode === 'ssl_tls',
      SMTPStartTLSEnabled: securityMode === 'starttls',
    }
    const updates: Array<{ key: string; value: string | boolean }> = []

    Object.entries(normalizedData).forEach(([key, value]) => {
      if (key === 'EmailDomainWhitelist') {
        if (typeof value !== 'string') return
        const domains = value
          .split('\n')
          .map((domain) => domain.trim())
          .filter(Boolean)
          .join(',')
        if (domains !== defaultValues.EmailDomainWhitelist) {
          updates.push({ key, value: domains })
        }
      } else if (key === 'SMTPToken') {
        if (
          typeof value === 'string' &&
          value &&
          value !== defaultValues.SMTPToken.trim()
        ) {
          updates.push({ key, value })
        }
      } else if (value !== defaultValues[key as keyof typeof defaultValues]) {
        updates.push({ key, value })
      }
    })

    for (const update of updates) {
      await updateOption.mutateAsync(update)
    }
  }

  const emailVerificationEnabled = form.watch('EmailVerificationEnabled')
  const smsEnabled = form.watch('SMSVerificationEnabled')
  const phoneRegisterEnabled = form.watch('PhoneRegisterEnabled')
  const emailDomainRestrictionEnabled = form.watch(
    'EmailDomainRestrictionEnabled'
  )
  const hasSmtpConfig = Boolean(
    form.watch('SMTPServer')?.trim() || form.watch('SMTPAccount')?.trim()
  )
  const showSmtpConfig = emailVerificationEnabled || hasSmtpConfig

  return (
    <SettingsSection title={t('Basic Authentication')}>
      <Form {...form}>
        <SettingsForm onSubmit={form.handleSubmit(onSubmit)} autoComplete='off'>
          <SettingsPageFormActions
            onSave={form.handleSubmit(onSubmit)}
            isSaving={updateOption.isPending}
          />

          {/* 1. Password Sign-in & Open Registration */}
          <SettingsCategoryCard
            title={t('Sign-in & Registration')}
            description={t(
              'Control whether users can sign in with passwords and whether new account registration is open.'
            )}
            contentClassName='divide-border/60 divide-y py-2'
          >
            <FormField
              control={form.control}
              name='PasswordLoginEnabled'
              render={({ field }) => (
                <SettingsSwitchItem>
                  <SettingsSwitchContent>
                    <FormLabel>{t('Password Login')}</FormLabel>
                    <FormDescription>
                      {t('Allow users to log in with password')}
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
              name='RegisterEnabled'
              render={({ field }) => (
                <SettingsSwitchItem>
                  <SettingsSwitchContent>
                    <FormLabel>{t('Registration Enabled')}</FormLabel>
                    <FormDescription>
                      {t('Allow new users to register')}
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
              name='PasswordRegisterEnabled'
              render={({ field }) => (
                <SettingsSwitchItem>
                  <SettingsSwitchContent>
                    <FormLabel>{t('Password Registration')}</FormLabel>
                    <FormDescription>
                      {t('Allow registration with password')}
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
          </SettingsCategoryCard>

          {/* 2. Email Registration, Restrictions & SMTP Delivery (unified, parallel to Phone + SMS) */}
          <SettingsCategoryCard
            title={t('Email Verification & SMTP')}
            description={t(
              'Configure email verification registration, domain/alias restrictions, and the SMTP server used for verification and alert emails.'
            )}
            contentClassName='space-y-4'
          >
            <div className='divide-border/60 divide-y'>
              <FormField
                control={form.control}
                name='EmailVerificationEnabled'
                render={({ field }) => (
                  <SettingsSwitchItem className='pt-0'>
                    <SettingsSwitchContent>
                      <FormLabel>{t('Email Registration')}</FormLabel>
                      <FormDescription>
                        {t('Allow users to register with email verification')}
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
                name='EmailDomainRestrictionEnabled'
                render={({ field }) => (
                  <SettingsSwitchItem>
                    <SettingsSwitchContent>
                      <FormLabel>{t('Email Domain Restriction')}</FormLabel>
                      <FormDescription>
                        {t('Only allow specific email domains')}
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
                name='EmailAliasRestrictionEnabled'
                render={({ field }) => (
                  <SettingsSwitchItem className='pb-0'>
                    <SettingsSwitchContent>
                      <FormLabel>{t('Email Alias Restriction')}</FormLabel>
                      <FormDescription>
                        {t('Block email aliases (e.g., user+alias@domain.com)')}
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

            {emailDomainRestrictionEnabled ? (
              <div className='border-border/60 border-t pt-4'>
                <FormField
                  control={form.control}
                  name='EmailDomainWhitelist'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Email Domain Whitelist')}</FormLabel>
                      <FormControl>
                        <Textarea
                          placeholder={t('example.com&#10;company.com')}
                          rows={3}
                          {...field}
                        />
                      </FormControl>
                      <FormDescription>
                        {t(
                          'One domain per line (only used when domain restriction is enabled)'
                        )}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
            ) : null}

            {/* SMTP Delivery Settings */}
            <div className='border-border/60 space-y-4 border-t pt-4'>
              <div>
                <h4 className='text-sm font-medium'>{t('SMTP Email')}</h4>
                <p className='text-muted-foreground mt-0.5 text-xs'>
                  {showSmtpConfig
                    ? t(
                        'Used to send email verification codes, password resets, and low-balance notifications.'
                      )
                    : t(
                        'Configure your SMTP mail server to enable verification codes and system email alerts.'
                      )}
                </p>
              </div>

              <div className='grid gap-4 md:grid-cols-2'>
                <FormField
                  control={form.control}
                  name='SMTPServer'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('SMTP Host')}</FormLabel>
                      <FormControl>
                        <Input
                          autoComplete='off'
                          placeholder={t('smtp.example.com')}
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='SMTPPort'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Port')}</FormLabel>
                      <FormControl>
                        <Input
                          autoComplete='off'
                          type='number'
                          placeholder='587'
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='SMTPAccount'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Username')}</FormLabel>
                      <FormControl>
                        <Input
                          autoComplete='off'
                          placeholder={t('noreply@example.com')}
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='SMTPFrom'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('From Address')}</FormLabel>
                      <FormControl>
                        <Input
                          autoComplete='off'
                          placeholder={t('noreply@example.com')}
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='SMTPToken'
                  render={({ field }) => (
                    <FormItem className='md:col-span-2'>
                      <FormLabel>{t('Password / Access Token')}</FormLabel>
                      <FormControl>
                        <PasswordInput
                          autoComplete='new-password'
                          placeholder={t('Enter new token to update')}
                          {...field}
                        />
                      </FormControl>
                      <FormDescription>
                        {t('Leave blank to keep the existing credential')}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <FormItem>
                <FormLabel>{t('SMTP encryption')}</FormLabel>
                <FormControl>
                  <RadioGroup
                    value={getSmtpSecurityMode({
                      SMTPSSLEnabled: form.watch('SMTPSSLEnabled'),
                      SMTPStartTLSEnabled: form.watch('SMTPStartTLSEnabled'),
                    })}
                    onValueChange={(value) => {
                      const mode = value as SmtpSecurityMode
                      form.setValue('SMTPSSLEnabled', mode === 'ssl_tls', {
                        shouldDirty: true,
                      })
                      form.setValue('SMTPStartTLSEnabled', mode === 'starttls', {
                        shouldDirty: true,
                      })
                    }}
                    className='flex flex-wrap gap-5 pt-1'
                  >
                    <div className='flex items-center gap-2'>
                      <RadioGroupItem value='none' id='auth-smtp-none' />
                      <Label
                        htmlFor='auth-smtp-none'
                        className='cursor-pointer font-normal'
                      >
                        {t('No encryption')}
                      </Label>
                    </div>
                    <div className='flex items-center gap-2'>
                      <RadioGroupItem value='ssl_tls' id='auth-smtp-ssl' />
                      <Label
                        htmlFor='auth-smtp-ssl'
                        className='cursor-pointer font-normal'
                      >
                        {t('SSL/TLS')}
                      </Label>
                    </div>
                    <div className='flex items-center gap-2'>
                      <RadioGroupItem
                        value='starttls'
                        id='auth-smtp-starttls'
                      />
                      <Label
                        htmlFor='auth-smtp-starttls'
                        className='cursor-pointer font-normal'
                      >
                        {t('STARTTLS')}
                      </Label>
                    </div>
                  </RadioGroup>
                </FormControl>
              </FormItem>

              <div className='border-border/60 divide-border/50 divide-y border-t pt-2'>
                <FormField
                  control={form.control}
                  name='SMTPInsecureSkipVerify'
                  render={({ field }) => (
                    <SettingsSwitchItem className='pt-0'>
                      <SettingsSwitchContent>
                        <FormLabel>
                          {t('Skip SMTP TLS certificate verification')}
                        </FormLabel>
                        <FormDescription>
                          {t(
                            'Allow self-signed or hostname-mismatched SMTP certificates'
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
                  name='SMTPForceAuthLogin'
                  render={({ field }) => (
                    <SettingsSwitchItem className='pb-0'>
                      <SettingsSwitchContent>
                        <FormLabel>{t('Force AUTH LOGIN')}</FormLabel>
                        <FormDescription>
                          {t(
                            'Force SMTP authentication using AUTH LOGIN method'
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
            </div>
          </SettingsCategoryCard>

          {/* 3. Phone Registration & Aliyun SMS Verification */}
          <SettingsCategoryCard
            title={t('Phone Registration & SMS')}
            description={t(
              'Enable phone number sign-up and configure Aliyun SMS credentials and templates for verification codes.'
            )}
            contentClassName='space-y-4'
          >
            <div className='divide-border/60 divide-y'>
              <FormField
                control={form.control}
                name='PhoneRegisterEnabled'
                render={({ field }) => (
                  <SettingsSwitchItem className='pt-0'>
                    <SettingsSwitchContent>
                      <FormLabel>{t('Phone Registration')}</FormLabel>
                      <FormDescription>
                        {t('Allow users to register with phone verification')}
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
                name='SMSVerificationEnabled'
                render={({ field }) => (
                  <SettingsSwitchItem className='pb-0'>
                    <SettingsSwitchContent>
                      <FormLabel>{t('SMS Verification Service')}</FormLabel>
                      <FormDescription>
                        {t('Enable Aliyun SMS delivery for phone verification')}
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

            {smsEnabled || phoneRegisterEnabled ? (
              <SettingsFormGrid className='border-border/60 border-t pt-4'>
                <FormField
                  control={form.control}
                  name='SMSAccessKeyId'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('SMS AccessKey ID')}</FormLabel>
                      <FormControl>
                        <Input
                          placeholder={t('Enter AccessKey ID')}
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='SMSAccessKeySecret'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('SMS AccessKey Secret')}</FormLabel>
                      <FormControl>
                        <PasswordInput
                          placeholder={t('Leave blank to keep existing secret')}
                          autoComplete='new-password'
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='SMSSignName'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('SMS Sign Name')}</FormLabel>
                      <FormControl>
                        <Input
                          placeholder={t('Enter SMS sign name')}
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='SMSTemplateCode'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('SMS Template Code')}</FormLabel>
                      <FormControl>
                        <Input
                          placeholder={t('Enter SMS template code')}
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='SMSSchemeName'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('SMS Scheme Name')}</FormLabel>
                      <FormControl>
                        <Input placeholder={t('Default scheme')} {...field} />
                      </FormControl>
                      <FormDescription>{t('Optional')}</FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='SMSCodeLength'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('SMS Code Length')}</FormLabel>
                      <FormControl>
                        <Input inputMode='numeric' placeholder='6' {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='SMSValidTime'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('SMS Valid Time (seconds)')}</FormLabel>
                      <FormControl>
                        <Input
                          inputMode='numeric'
                          placeholder='300'
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='SMSInterval'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('SMS Send Interval (seconds)')}</FormLabel>
                      <FormControl>
                        <Input
                          inputMode='numeric'
                          placeholder='60'
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='SMSTemplateParam'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('SMS Template Parameters')}</FormLabel>
                      <FormControl>
                        <Textarea
                          placeholder='{"code":"##code##","min":"##min##"}'
                          rows={3}
                          {...field}
                        />
                      </FormControl>
                      <FormDescription>
                        {t('Use ##code## and ##min## as placeholders')}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </SettingsFormGrid>
            ) : null}
          </SettingsCategoryCard>
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
