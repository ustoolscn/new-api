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
import { Sparkles } from 'lucide-react'
import { useEffect, useMemo } from 'react'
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
import { AdminIQGalleryPage } from '@/features/iq-test/admin-iq-gallery-page'

import { FormDirtyIndicator } from '../components/form-dirty-indicator'
import {
  SettingsCategoryCard,
  SettingsForm,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useUpdateOption } from '../hooks/use-update-option'
import {
  HEADER_NAV_DEFAULT,
  type HeaderNavModulesConfig,
  serializeHeaderNavModules,
} from './config'

const headerNavSchema = z.object({
  home: z.boolean(),
  console: z.boolean(),
  pricingEnabled: z.boolean(),
  pricingRequireAuth: z.boolean(),
  rankingsEnabled: z.boolean(),
  rankingsRequireAuth: z.boolean(),
  rankingsDisplayMultiplier: z.number().min(0),
  rankingsDisplayJitterRatio: z.number().min(0),
  docs: z.boolean(),
  docsLink: z.string(),
  serviceStatus: z.boolean(),
  about: z.boolean(),
  aboutContent: z.string(),
})

type HeaderNavFormValues = z.infer<typeof headerNavSchema>
type HeaderNavBooleanKey = Exclude<
  keyof HeaderNavFormValues,
  | 'rankingsDisplayMultiplier'
  | 'rankingsDisplayJitterRatio'
  | 'docsLink'
  | 'aboutContent'
>

type HeaderNavigationSectionProps = {
  config: HeaderNavModulesConfig
  initialSerialized: string
  rankingsDisplayMultiplier: string
  rankingsDisplayJitterRatio: string
  docsLink: string
  about: string
}

const parseDisplayNumber = (value: string | undefined, fallback: number) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
}

const toOptionNumber = (value: number) => {
  if (!Number.isFinite(value) || value < 0) {
    return '0'
  }
  return String(value)
}

const toFormValues = (
  config: HeaderNavModulesConfig,
  multiplier: string,
  jitterRatio: string,
  docsLink: string,
  aboutContent: string
): HeaderNavFormValues => ({
  home:
    config.home === undefined ? HEADER_NAV_DEFAULT.home : Boolean(config.home),
  console:
    config.console === undefined
      ? HEADER_NAV_DEFAULT.console
      : Boolean(config.console),
  pricingEnabled:
    config.pricing?.enabled === undefined
      ? HEADER_NAV_DEFAULT.pricing.enabled
      : Boolean(config.pricing.enabled),
  pricingRequireAuth:
    config.pricing?.requireAuth === undefined
      ? HEADER_NAV_DEFAULT.pricing.requireAuth
      : Boolean(config.pricing.requireAuth),
  rankingsEnabled:
    config.rankings?.enabled === undefined
      ? HEADER_NAV_DEFAULT.rankings.enabled
      : Boolean(config.rankings.enabled),
  rankingsRequireAuth:
    config.rankings?.requireAuth === undefined
      ? HEADER_NAV_DEFAULT.rankings.requireAuth
      : Boolean(config.rankings.requireAuth),
  rankingsDisplayMultiplier: parseDisplayNumber(multiplier, 1),
  rankingsDisplayJitterRatio: parseDisplayNumber(jitterRatio, 0),
  docs:
    config.docs === undefined ? HEADER_NAV_DEFAULT.docs : Boolean(config.docs),
  docsLink: docsLink ?? '',
  serviceStatus:
    config.serviceStatus === undefined
      ? HEADER_NAV_DEFAULT.serviceStatus
      : Boolean(config.serviceStatus),
  about:
    config.about === undefined
      ? HEADER_NAV_DEFAULT.about
      : Boolean(config.about),
  aboutContent: aboutContent ?? '',
})

export function HeaderNavigationSection({
  config,
  initialSerialized,
  rankingsDisplayMultiplier,
  rankingsDisplayJitterRatio,
  docsLink,
  about,
}: HeaderNavigationSectionProps) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()
  const formDefaults = useMemo(
    () =>
      toFormValues(
        config,
        rankingsDisplayMultiplier,
        rankingsDisplayJitterRatio,
        docsLink,
        about
      ),
    [
      about,
      config,
      docsLink,
      rankingsDisplayJitterRatio,
      rankingsDisplayMultiplier,
    ]
  )

  const form = useForm<HeaderNavFormValues>({
    resolver: zodResolver(headerNavSchema),
    defaultValues: formDefaults,
  })

  useEffect(() => {
    form.reset(formDefaults)
  }, [formDefaults, form])

  const onSubmit = async (values: HeaderNavFormValues) => {
    const payload: HeaderNavModulesConfig = {
      ...config,
      home: values.home,
      console: values.console,
      docs: values.docs,
      serviceStatus: values.serviceStatus,
      about: values.about,
      pricing: {
        ...(config.pricing ?? HEADER_NAV_DEFAULT.pricing),
        enabled: values.pricingEnabled,
        requireAuth: values.pricingRequireAuth,
      },
      rankings: {
        ...(config.rankings ?? HEADER_NAV_DEFAULT.rankings),
        enabled: values.rankingsEnabled,
        requireAuth: values.rankingsRequireAuth,
      },
    }

    const serialized = serializeHeaderNavModules(payload)
    const updates: Array<{ key: string; value: string }> = []
    if (serialized !== initialSerialized) {
      updates.push({
        key: 'HeaderNavModules',
        value: serialized,
      })
    }

    const nextMultiplier = toOptionNumber(values.rankingsDisplayMultiplier)
    if (
      nextMultiplier !==
      toOptionNumber(parseDisplayNumber(rankingsDisplayMultiplier, 1))
    ) {
      updates.push({
        key: 'RankingsDisplayMultiplier',
        value: nextMultiplier,
      })
    }

    const nextJitterRatio = toOptionNumber(values.rankingsDisplayJitterRatio)
    if (
      nextJitterRatio !==
      toOptionNumber(parseDisplayNumber(rankingsDisplayJitterRatio, 0))
    ) {
      updates.push({
        key: 'RankingsDisplayJitterRatio',
        value: nextJitterRatio,
      })
    }

    if (values.docsLink !== (docsLink ?? '')) {
      updates.push({
        key: 'general_setting.docs_link',
        value: values.docsLink.trim(),
      })
    }

    if (values.aboutContent !== (about ?? '')) {
      updates.push({
        key: 'About',
        value: values.aboutContent,
      })
    }

    for (const update of updates) {
      await updateOption.mutateAsync(update)
    }
  }

  const resetToDefault = () => {
    form.reset(
      toFormValues(
        HEADER_NAV_DEFAULT,
        '1',
        '0',
        form.getValues('docsLink'),
        form.getValues('aboutContent')
      )
    )
  }

  const currentDocsLink = form.watch('docsLink')?.trim()
  const hasAboutContent = Boolean(form.watch('aboutContent')?.trim())

  const navRows: Array<{
    enabledKey: HeaderNavBooleanKey
    requireAuthKey?: HeaderNavBooleanKey
    title: string
    path: string
    description: string
    fixedAuthLabel?: string
  }> = [
    {
      enabledKey: 'home',
      title: t('Home'),
      path: '/',
      description: t('Landing page with system overview.'),
      fixedAuthLabel: t('Public'),
    },
    {
      enabledKey: 'console',
      title: t('Console'),
      path: '/dashboard',
      description: t('User dashboard and quota controls.'),
      fixedAuthLabel: t('Login required'),
    },
    {
      enabledKey: 'pricingEnabled',
      requireAuthKey: 'pricingRequireAuth',
      title: t('Model Square'),
      path: '/pricing',
      description: t('Public model catalog and pricing page.'),
    },
    {
      enabledKey: 'rankingsEnabled',
      requireAuthKey: 'rankingsRequireAuth',
      title: t('Rankings'),
      path: '/rankings',
      description: t('Public rankings page based on live usage data.'),
    },
    {
      enabledKey: 'serviceStatus',
      title: t('Service Status'),
      path: '/service-status',
      description: t('Public service health, performance, and IQ gallery.'),
      fixedAuthLabel: t('Public'),
    },
    {
      enabledKey: 'docs',
      title: t('Docs'),
      path: currentDocsLink || t('External link'),
      description: t('Documentation or external knowledge base.'),
      fixedAuthLabel: t('Public'),
    },
    {
      enabledKey: 'about',
      title: t('About'),
      path: '/about',
      description: t('Static page or embedded URL describing the platform.'),
      fixedAuthLabel: t('Public'),
    },
  ]

  const scrollToSection = (elementId: string) => {
    document
      .getElementById(elementId)
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <SettingsSection title={t('Header navigation')} className='gap-6'>
      <Form {...form}>
        <SettingsForm onSubmit={form.handleSubmit(onSubmit)}>
          <SettingsPageFormActions
            onSave={form.handleSubmit(onSubmit)}
            onReset={resetToDefault}
            isSaving={updateOption.isPending}
            resetLabel='Reset to default'
            saveLabel='Save navigation'
          />
          <FormDirtyIndicator isDirty={form.formState.isDirty} />

          {/* 1. Compact Header Nav Visibility & Access Table */}
          <SettingsCategoryCard
            title={t('Public Navigation Entries')}
            description={t(
              'Toggle which entries appear in the public top bar (including Home, Model Square, Rankings, Service Status, Docs, and About) and whether visitors must sign in.'
            )}
            contentClassName='p-0'
          >
            <div className='divide-border/60 divide-y'>
              <div className='bg-muted/30 text-muted-foreground hidden grid-cols-[minmax(0,1fr)_88px_150px] items-center gap-3 px-4 py-2 text-[11px] font-medium tracking-wider uppercase sm:grid'>
                <span>{t('Navigation Entry')}</span>
                <span className='text-center'>{t('Visible')}</span>
                <span className='text-right'>{t('Access Rule')}</span>
              </div>

              {navRows.map((row) => {
                const enabled = Boolean(form.watch(row.enabledKey))
                return (
                  <div
                    key={row.enabledKey}
                    className='flex flex-col gap-2 px-4 py-2.5 sm:grid sm:grid-cols-[minmax(0,1fr)_88px_150px] sm:items-center sm:gap-3'
                  >
                    <div className='min-w-0'>
                      <div className='flex flex-wrap items-center gap-2'>
                        <span className='text-foreground text-sm font-medium'>
                          {row.title}
                        </span>
                        <span className='text-muted-foreground max-w-[260px] truncate font-mono text-[11px]'>
                          {row.path}
                        </span>
                        {row.enabledKey === 'serviceStatus' && (
                          <button
                            type='button'
                            onClick={() => scrollToSection('iq-gallery-card')}
                            className='border-primary/25 bg-primary/5 text-primary hover:bg-primary/10 inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors'
                          >
                            <Sparkles className='size-3' />
                            {t('IQ Gallery')}
                          </button>
                        )}
                        {row.enabledKey === 'about' && hasAboutContent && (
                          <span className='bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-[10px] font-medium'>
                            {t('Configured')}
                          </span>
                        )}
                      </div>
                      <p className='text-muted-foreground truncate text-xs'>
                        {row.description}
                      </p>
                    </div>

                    <div className='flex items-center justify-between sm:justify-center'>
                      <span className='text-muted-foreground text-xs sm:hidden'>
                        {t('Visible')}
                      </span>
                      <FormField
                        control={form.control}
                        name={row.enabledKey}
                        render={({ field }) => (
                          <FormControl>
                            <Switch
                              checked={field.value}
                              onCheckedChange={field.onChange}
                              aria-label={row.title}
                            />
                          </FormControl>
                        )}
                      />
                    </div>

                    <div className='flex items-center justify-between sm:justify-end'>
                      <span className='text-muted-foreground text-xs sm:hidden'>
                        {t('Access Rule')}
                      </span>
                      {row.requireAuthKey ? (
                        <FormField
                          control={form.control}
                          name={row.requireAuthKey}
                          render={({ field }) => (
                            <label className='text-muted-foreground inline-flex cursor-pointer items-center gap-2 text-xs'>
                              <span>{t('Login required')}</span>
                              <FormControl>
                                <Switch
                                  checked={field.value}
                                  onCheckedChange={field.onChange}
                                  disabled={!enabled}
                                />
                              </FormControl>
                            </label>
                          )}
                        />
                      ) : (
                        <span className='text-muted-foreground text-xs'>
                          {row.fixedAuthLabel}
                        </span>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </SettingsCategoryCard>

          {/* 2. Docs Link, About Page Content & Public Display Scaling */}
          <SettingsCategoryCard
            title={t('Entry Content & Display')}
            description={t(
              'Configure the external Docs link, the public About page markup or iframe URL, and public request-count scaling for Rankings & Service Status.'
            )}
          >
            <div className='space-y-4'>
              <div className='grid items-start gap-4 md:grid-cols-2'>
                <FormField
                  control={form.control}
                  name='docsLink'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Documentation Link')}</FormLabel>
                      <FormControl>
                        <Input
                          placeholder={t('https://docs.example.com')}
                          {...field}
                        />
                      </FormControl>
                      <FormDescription>
                        {t('Link to your documentation site')}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <div className='grid grid-cols-2 items-start gap-3'>
                  <FormField
                    control={form.control}
                    name='rankingsDisplayMultiplier'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Display multiplier')}</FormLabel>
                        <FormControl>
                          <Input
                            type='number'
                            min='0'
                            step='0.01'
                            placeholder='1'
                            value={field.value}
                            onBlur={field.onBlur}
                            name={field.name}
                            ref={field.ref}
                            onChange={(event) =>
                              field.onChange(event.currentTarget.valueAsNumber)
                            }
                          />
                        </FormControl>
                        <FormDescription>
                          {t(
                            'Displayed value equals raw value multiplied by this number.'
                          )}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name='rankingsDisplayJitterRatio'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Random jitter ratio')}</FormLabel>
                        <FormControl>
                          <Input
                            type='number'
                            min='0'
                            step='0.01'
                            placeholder='0'
                            value={field.value}
                            onBlur={field.onBlur}
                            name={field.name}
                            ref={field.ref}
                            onChange={(event) =>
                              field.onChange(event.currentTarget.valueAsNumber)
                            }
                          />
                        </FormControl>
                        <FormDescription>
                          {t(
                            'Adds stable positive random noise. Example: 0.05 means up to 5%.'
                          )}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              </div>

              <FormField
                control={form.control}
                name='aboutContent'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('About Page Content')}</FormLabel>
                    <FormControl>
                      <Textarea
                        placeholder={t(
                          'Enter HTML code (e.g., <p>About us...</p>) or a URL (e.g., https://example.com) to embed as iframe'
                        )}
                        rows={3}
                        {...field}
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'Supports HTML markup or iframe embedding. Enter HTML code directly, or provide a complete URL to automatically embed it as an iframe.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          </SettingsCategoryCard>
        </SettingsForm>
      </Form>

      {/* 3. Service Status · IQ Gallery (SVG Benchmark Tasks & Public Artwork Moderation) */}
      <AdminIQGalleryPage variant='card' id='iq-gallery-card' />
    </SettingsSection>
  )
}
