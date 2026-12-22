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
import { Link } from '@tanstack/react-router'
import {
  ChevronDown,
  ChevronUp,
  GripVertical,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import * as z from 'zod'

import { Button } from '@/components/ui/button'
import { FieldHelpTooltip } from '@/components/ui/field-help-tooltip'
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
import { HEADER_NAV_KEYS, type HeaderNavKey } from '@/lib/nav-modules'
import { cn } from '@/lib/utils'

import { FormDirtyIndicator } from '../components/form-dirty-indicator'
import {
  SettingsCategoryCard,
  SettingsForm,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useResetForm } from '../hooks/use-reset-form'
import { useUpdateOption } from '../hooks/use-update-option'
import {
  HEADER_NAV_DEFAULT,
  type HeaderNavModulesConfig,
  serializeHeaderNavModules,
} from './config'

const headerNavSchema = z.object({
  order: z.array(z.enum(HEADER_NAV_KEYS)),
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
  | 'order'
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
  order: config.order,
  home: config.home,
  console: config.console,
  pricingEnabled: config.pricing.enabled,
  pricingRequireAuth: config.pricing.requireAuth,
  rankingsEnabled: config.rankings.enabled,
  rankingsRequireAuth: config.rankings.requireAuth,
  rankingsDisplayMultiplier: parseDisplayNumber(multiplier, 1),
  rankingsDisplayJitterRatio: parseDisplayNumber(jitterRatio, 0),
  docs: config.docs,
  docsLink: docsLink ?? '',
  serviceStatus: config.serviceStatus,
  about: config.about,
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

  useResetForm(form, formDefaults)

  const order = form.watch('order')
  const [dragging, setDragging] = useState<HeaderNavKey>()
  const [target, setTarget] = useState<HeaderNavKey>()

  function moveEntry(key: HeaderNavKey, to: number) {
    const from = order.indexOf(key)
    if (from === to || from < 0 || to < 0 || to >= order.length) return
    const next = [...order]
    next.splice(from, 1)
    next.splice(to, 0, key)
    form.setValue('order', next, { shouldDirty: true })
  }

  function endDrag() {
    setDragging(undefined)
    setTarget(undefined)
  }

  const onSubmit = async (values: HeaderNavFormValues) => {
    const payload: HeaderNavModulesConfig = {
      ...config,
      order: values.order,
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
      ),
      { keepDefaultValues: true }
    )
  }

  const currentDocsLink = form.watch('docsLink')?.trim()
  const hasAboutContent = Boolean(form.watch('aboutContent')?.trim())

  const navRows: Record<
    HeaderNavKey,
    {
      enabledKey: HeaderNavBooleanKey
      requireAuthKey?: HeaderNavBooleanKey
      title: string
      path: string
      description: string
      fixedAuthLabel?: string
    }
  > = {
    home: {
      enabledKey: 'home',
      title: t('Home'),
      path: '/',
      description: t('Landing page with system overview.'),
      fixedAuthLabel: t('Public'),
    },
    console: {
      enabledKey: 'console',
      title: t('Console'),
      path: '/dashboard',
      description: t('User dashboard and quota controls.'),
      fixedAuthLabel: t('Login required'),
    },
    pricing: {
      enabledKey: 'pricingEnabled',
      requireAuthKey: 'pricingRequireAuth',
      title: t('Model Square'),
      path: '/pricing',
      description: t('Public model catalog and pricing page.'),
    },
    rankings: {
      enabledKey: 'rankingsEnabled',
      requireAuthKey: 'rankingsRequireAuth',
      title: t('Rankings'),
      path: '/rankings',
      description: t('Public rankings page based on live usage data.'),
    },
    serviceStatus: {
      enabledKey: 'serviceStatus',
      title: t('Service Status'),
      path: '/service-status',
      description: t('Public service health, performance, and IQ gallery.'),
      fixedAuthLabel: t('Public'),
    },
    docs: {
      enabledKey: 'docs',
      title: t('Docs'),
      path: currentDocsLink || t('External link'),
      description: t('Documentation or external knowledge base.'),
      fixedAuthLabel: t('Public'),
    },
    about: {
      enabledKey: 'about',
      title: t('About'),
      path: '/about',
      description: t('Static page or embedded URL describing the platform.'),
      fixedAuthLabel: t('Public'),
    },
  }

  const scrollToGallery = () => {
    document
      .querySelector('#iq-gallery-card')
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
              <div className='bg-muted/30 text-muted-foreground hidden grid-cols-[minmax(0,1fr)_64px_120px_64px] items-center gap-3 px-4 py-2 text-[11px] font-medium tracking-wider uppercase sm:grid'>
                <span>{t('Navigation Entry')}</span>
                <span className='text-center'>{t('Visible')}</span>
                <span className='text-right'>{t('Access Rule')}</span>
                <span className='text-center'>{t('Sort Order')}</span>
              </div>

              {order.map((key, index) => {
                const row = navRows[key]
                const enabled = Boolean(form.watch(row.enabledKey))
                return (
                  <div
                    key={key}
                    onDragOver={(event) => {
                      if (!dragging) return
                      event.preventDefault()
                      event.dataTransfer.dropEffect = 'move'
                      setTarget(key)
                    }}
                    onDrop={(event) => {
                      if (!dragging) return
                      event.preventDefault()
                      moveEntry(dragging, index)
                      endDrag()
                    }}
                    className={cn(
                      'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-4 py-2.5 sm:grid-cols-[minmax(0,1fr)_64px_120px_64px] sm:gap-3',
                      target === key && 'bg-primary/5',
                      dragging === key && 'opacity-50'
                    )}
                  >
                    <div className='flex min-w-0 items-center gap-2'>
                      <span
                        draggable
                        aria-hidden
                        onDragStart={(event) => {
                          event.dataTransfer.effectAllowed = 'move'
                          event.dataTransfer.setData('text/plain', key)
                          setDragging(key)
                        }}
                        onDragEnd={endDrag}
                        className='text-muted-foreground hidden shrink-0 cursor-grab py-1 active:cursor-grabbing sm:block'
                      >
                        <GripVertical className='size-4' />
                      </span>
                      <div className='flex min-w-0 flex-wrap items-center gap-2'>
                        <span className='text-foreground text-sm font-medium'>
                          {row.title}
                        </span>
                        <FieldHelpTooltip>{row.description}</FieldHelpTooltip>
                        <span className='text-muted-foreground max-w-full truncate font-mono text-[11px]'>
                          {row.path}
                        </span>
                        {key === 'serviceStatus' && (
                          <>
                            <Link
                              to='/system-settings/operations/$section'
                              params={{ section: 'alerts' }}
                              hash='service-status-display'
                              className='text-primary inline-flex items-center gap-1 text-xs hover:underline'
                            >
                              <SlidersHorizontal className='size-3' />
                              {t('Service Status display')}
                            </Link>
                            <button
                              type='button'
                              onClick={scrollToGallery}
                              className='text-primary inline-flex items-center gap-1 text-xs hover:underline'
                            >
                              <Sparkles className='size-3' />
                              {t('IQ Gallery')}
                            </button>
                          </>
                        )}
                        {row.enabledKey === 'about' && hasAboutContent && (
                          <span className='bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-[10px] font-medium'>
                            {t('Configured')}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className='flex items-center gap-2 sm:justify-center'>
                      <span className='text-muted-foreground text-xs sm:hidden'>
                        {t('Visible')}
                      </span>
                      <FormField
                        control={form.control}
                        name={row.enabledKey}
                        render={({ field }) => (
                          <FormItem>
                            <FormControl>
                              <Switch
                                checked={field.value}
                                onCheckedChange={field.onChange}
                                aria-label={row.title}
                              />
                            </FormControl>
                          </FormItem>
                        )}
                      />
                    </div>

                    <div className='flex items-center justify-end gap-2'>
                      <span className='text-muted-foreground text-xs sm:hidden'>
                        {t('Access Rule')}
                      </span>
                      {row.requireAuthKey ? (
                        <FormField
                          control={form.control}
                          name={row.requireAuthKey}
                          render={({ field }) => (
                            <FormItem className='inline-flex items-center gap-2'>
                              <FormLabel className='text-muted-foreground cursor-pointer text-xs font-normal'>
                                {t('Login required')}
                              </FormLabel>
                              <FormControl>
                                <Switch
                                  checked={field.value}
                                  onCheckedChange={field.onChange}
                                  aria-label={`${row.title} · ${t('Login required')}`}
                                  disabled={!enabled}
                                />
                              </FormControl>
                            </FormItem>
                          )}
                        />
                      ) : (
                        <span className='text-muted-foreground text-xs'>
                          {row.fixedAuthLabel}
                        </span>
                      )}
                    </div>
                    <div className='col-start-2 row-start-1 flex justify-center gap-1 sm:col-start-4'>
                      <Button
                        type='button'
                        variant='ghost'
                        size='icon-sm'
                        aria-label={`${t('Move up')} ${row.title}`}
                        disabled={index === 0}
                        onClick={() => moveEntry(key, index - 1)}
                      >
                        <ChevronUp />
                      </Button>
                      <Button
                        type='button'
                        variant='ghost'
                        size='icon-sm'
                        aria-label={`${t('Move down')} ${row.title}`}
                        disabled={index === order.length - 1}
                        onClick={() => moveEntry(key, index + 1)}
                      >
                        <ChevronDown />
                      </Button>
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
