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
import { Link } from '@tanstack/react-router'
import { ArrowUpRight } from 'lucide-react'
import { ChevronLeft } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { CinematicBackdrop } from '@/components/cinematic-backdrop'
import { LanguageSwitcher } from '@/components/language-switcher'
import { ThemeSwitch } from '@/components/theme-switch'
import { Skeleton } from '@/components/ui/skeleton'
import { useThemeCustomization } from '@/context/theme-customization-provider'
import bullsPlate from '@/features/home/assets/caldera.webp'
import whalePlate from '@/features/home/assets/ocean-horizon.webp'
import { useSystemConfig } from '@/hooks/use-system-config'
import { cn } from '@/lib/utils'

type AuthLayoutProps = {
  children: React.ReactNode
}

export function AuthLayout({ children }: AuthLayoutProps) {
  const { t } = useTranslation()
  const { systemName, logo, loading } = useSystemConfig()
  const { customization } = useThemeCustomization()

  const cinematicMode =
    customization.preset === 'whale-abyss' ||
    customization.preset === 'bulls-ember'
      ? customization.preset
      : null

  if (!cinematicMode) {
    return (
      <div className='relative grid h-svh max-w-none'>
        <Link
          to='/'
          className='absolute top-4 left-4 z-10 flex items-center gap-2 transition-opacity hover:opacity-80 sm:top-8 sm:left-8'
        >
          <div className='relative h-8 w-8'>
            {loading ? (
              <Skeleton className='absolute inset-0 rounded-full' />
            ) : (
              <img
                src={logo}
                alt={t('Logo')}
                className='h-8 w-8 rounded-full object-cover'
              />
            )}
          </div>
          {loading ? (
            <Skeleton className='h-6 w-24' />
          ) : (
            <h1 className='text-xl font-medium'>{systemName}</h1>
          )}
        </Link>
        <div className='absolute top-4 right-4 z-10 sm:top-8 sm:right-8'>
          <LanguageSwitcher regionalPrompt='never' />
        </div>
        <div className='container flex items-center pt-16 sm:pt-0'>
          <div className='mx-auto flex w-full flex-col justify-center space-y-2 px-4 py-8 sm:w-[480px] sm:p-8'>
            {children}
          </div>
        </div>
      </div>
    )
  }

  const isBulls = cinematicMode === 'bulls-ember'
  const plateSrc = isBulls ? bullsPlate : whalePlate

  return (
    <div className='bg-background relative grid min-h-svh w-full overflow-hidden lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.95fr)]'>
      {/* Left Cinematic Visual Stage (Desktop) */}
      <aside className='auth-cinematic-visual relative hidden flex-col justify-between p-10 text-white lg:flex xl:p-14'>
        <img
          src={plateSrc}
          alt=''
          aria-hidden='true'
          className='auth-cinematic-plate'
        />
        {/* Deep atmospheric vignette tuned per visual world */}
        <div
          aria-hidden='true'
          className={cn(
            'absolute inset-0',
            isBulls
              ? 'bg-[radial-gradient(ellipse_75%_65%_at_72%_28%,rgba(164,84,22,0.22),rgba(18,12,8,0.82)_72%),linear-gradient(180deg,rgba(14,10,7,0.45)_0%,rgba(14,10,7,0.18)_42%,rgba(14,10,7,0.86)_100%)]'
              : 'bg-[radial-gradient(ellipse_80%_65%_at_28%_22%,rgba(26,138,196,0.26),rgba(2,22,42,0.82)_72%),linear-gradient(180deg,rgba(2,20,38,0.42)_0%,rgba(2,24,44,0.16)_42%,rgba(1,16,32,0.88)_100%)]'
          )}
        />
        <CinematicBackdrop variant='stage' />

        {/* Architectural drafting border on Bulls / Subtle refractive inner frame on Whale */}
        <div
          aria-hidden='true'
          className={cn(
            'pointer-events-none absolute inset-6',
            isBulls
              ? 'border border-[#ffdf99]/20'
              : 'rounded-3xl border border-[#b4f0ff]/18'
          )}
        />

        {/* Brand mark */}
        <div className='relative z-10 flex items-center justify-between'>
          <Link
            to='/'
            className='group inline-flex items-center gap-3 transition-opacity hover:opacity-90'
          >
            <div className='relative size-9 overflow-hidden rounded-full ring-1 ring-white/30'>
              {loading ? (
                <Skeleton className='absolute inset-0 rounded-full' />
              ) : (
                <img
                  src={logo}
                  alt={t('Logo')}
                  className='size-9 rounded-full object-cover'
                />
              )}
            </div>
            {loading ? (
              <Skeleton className='h-6 w-28 bg-white/20' />
            ) : (
              <span className='text-lg font-semibold tracking-tight text-white'>
                {systemName}
              </span>
            )}
          </Link>

          <Link
            to='/pricing'
            className={cn(
              'inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium tracking-wider text-white/85 uppercase transition-colors hover:text-white',
              isBulls
                ? 'border border-[#ffdf99]/30 bg-black/25 hover:border-[#ffdf99]/60'
                : 'rounded-full border border-[#b4f0ff]/30 bg-white/10 hover:border-[#b4f0ff]/60'
            )}
          >
            {t('Model Square')}
            <ArrowUpRight className='size-3.5' />
          </Link>
        </div>

        {/* Hero Typography & World Pillars */}
        <div className='relative z-10 max-w-xl space-y-7'>
          <div className='flex items-center gap-3 text-xs font-medium tracking-[0.22em] uppercase'>
            <span
              className={cn(
                'cinematic-display text-2xl italic',
                isBulls ? 'text-[#ffdf99]' : 'text-[#9cecff]'
              )}
            >
              01
            </span>
            <span
              className={cn(
                'h-px w-12',
                isBulls ? 'bg-[#ffdf99]/60' : 'bg-[#9cecff]/60'
              )}
            />
            <span className='text-white/85'>
              {t('Fast, reliable API aggregation')}
            </span>
          </div>

          <h1
            className={cn(
              'cinematic-display text-[clamp(2.6rem,4.6vw,4.4rem)] leading-[1.02] tracking-tight',
              isBulls ? 'text-[#fff5db]' : 'text-white'
            )}
          >
            {loading ? (
              <Skeleton className='h-14 w-64 bg-white/20' />
            ) : (
              systemName || t('API aggregation')
            )}
          </h1>

          <p className='max-w-md text-sm leading-relaxed text-white/75 xl:text-base'>
            {t(
              'Discover curated AI models, compare pricing and capabilities, and choose the right model for every scenario.'
            )}
          </p>

          <div
            className={cn(
              'grid grid-cols-3 gap-4 pt-5',
              isBulls
                ? 'border-t border-[#ffdf99]/25'
                : 'border-t border-[#b4f0ff]/20'
            )}
          >
            <div>
              <div
                className={cn(
                  'cinematic-display text-xl font-semibold',
                  isBulls ? 'text-[#ffdf99]' : 'text-[#9cecff]'
                )}
              >
                01
              </div>
              <div className='mt-1 text-xs text-white/75'>
                {t('Text, image and video models')}
              </div>
            </div>
            <div>
              <div
                className={cn(
                  'cinematic-display text-xl font-semibold',
                  isBulls ? 'text-[#ffdf99]' : 'text-[#9cecff]'
                )}
              >
                02
              </div>
              <div className='mt-1 text-xs text-white/75'>
                {t('Service Status')}
              </div>
            </div>
            <div>
              <div
                className={cn(
                  'cinematic-display text-xl font-semibold',
                  isBulls ? 'text-[#ffdf99]' : 'text-[#9cecff]'
                )}
              >
                03
              </div>
              <div className='mt-1 text-xs text-white/75'>
                {t('One-click setup')}
              </div>
            </div>
          </div>
        </div>
      </aside>

      {/* Right Interactive Auth Stage */}
      <div className='relative flex min-h-svh flex-col justify-between px-5 py-6 sm:px-10 sm:py-8'>
        <CinematicBackdrop variant='console' className='lg:hidden' />

        {/* Subtle radial glow behind form card */}
        <div
          aria-hidden='true'
          className={cn(
            'pointer-events-none absolute inset-0',
            isBulls
              ? 'bg-[radial-gradient(ellipse_65%_48%_at_50%_0%,oklch(0.72_0.13_60/12%),transparent_70%)] dark:bg-[radial-gradient(ellipse_65%_48%_at_50%_0%,oklch(0.68_0.14_58/18%),transparent_70%)]'
              : 'bg-[radial-gradient(ellipse_65%_48%_at_50%_0%,oklch(0.68_0.13_220/12%),transparent_70%)] dark:bg-[radial-gradient(ellipse_65%_48%_at_50%_0%,oklch(0.62_0.14_218/20%),transparent_70%)]'
          )}
        />

        {/* Top bar */}
        <div className='relative z-10 flex items-center justify-between gap-2'>
          <Link
            to='/'
            className='flex items-center gap-2 transition-opacity hover:opacity-80 lg:invisible'
          >
            <div className='relative h-8 w-8'>
              {loading ? (
                <Skeleton className='absolute inset-0 rounded-full' />
              ) : (
                <img
                  src={logo}
                  alt={t('Logo')}
                  className='h-8 w-8 rounded-full object-cover'
                />
              )}
            </div>
            {loading ? (
              <Skeleton className='h-5 w-24' />
            ) : (
              <span className='cinematic-display text-xl font-semibold'>
                {systemName}
              </span>
            )}
          </Link>

          <div className='ms-auto flex items-center gap-1'>
            <ThemeSwitch />
            <LanguageSwitcher regionalPrompt='never' />
          </div>
        </div>

        {/* Form card container */}
        <div className='relative z-10 mx-auto my-auto flex w-full max-w-[460px] flex-col py-6'>
          <div
            data-slot='card'
            className='p-6 sm:p-8 [&_.text-2xl]:text-3xl [&_.text-2xl]:font-[var(--font-display)] [&_.text-2xl]:tracking-tight'
          >
            {children}
          </div>
        </div>

        <div className='text-muted-foreground/80 relative z-10 text-center text-xs'>
          <Link
            to='/'
            className='border-border/70 bg-background/70 hover:border-primary/35 hover:text-foreground inline-flex items-center gap-1 rounded-full border px-3 py-1 transition-colors'
          >
            <ChevronLeft className='size-3.5' />
            <span>{t('Home')}</span>
          </Link>
        </div>
      </div>
    </div>
  )
}
