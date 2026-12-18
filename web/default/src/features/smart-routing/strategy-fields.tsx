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
import { Activity, Brain, Eye, Layers, SlidersHorizontal } from 'lucide-react'
import type { ReactNode } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'

import { RankOrder } from './rank-order'
import { balancedStrategy, type Policy } from './strategy'

export const selectClass =
  'bg-background h-9 w-full rounded-md border px-2 text-sm'

export function StrategyTabs({
  tab,
  setTab,
  channelCount,
}: {
  tab: string
  setTab: (tab: string) => void
  channelCount?: number
}) {
  const { t } = useTranslation()
  const tabs = [
    { key: 'strategy', label: t('Routing Strategy'), icon: SlidersHorizontal },
    { key: 'health', label: t('Health thresholds'), icon: Activity },
    { key: 'iq', label: t('IQ checks'), icon: Brain },
    ...(channelCount === undefined
      ? []
      : [
          {
            key: 'channels',
            label: `${t('Channels')} · ${channelCount}`,
            icon: Layers,
          },
          { key: 'preview', label: t('Preview'), icon: Eye },
        ]),
  ]
  return (
    <div
      role='group'
      aria-label={t('Settings')}
      className='bg-muted/60 flex flex-wrap gap-1 rounded-xl p-1.5'
    >
      {tabs.map(({ key, label, icon: Icon }) => (
        <button
          key={key}
          type='button'
          aria-pressed={tab === key}
          onClick={() => setTab(key)}
          className='text-muted-foreground hover:text-foreground aria-pressed:bg-background aria-pressed:text-foreground flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm aria-pressed:font-semibold aria-pressed:shadow-sm'
        >
          <Icon className='size-4' />
          {label}
        </button>
      ))}
    </div>
  )
}

export function StrategyFields({
  form,
  tab,
  selector,
  children,
  library = false,
}: {
  form: UseFormReturn<Policy>
  tab: string
  selector: ReactNode
  children?: ReactNode
  library?: boolean
}) {
  const { t } = useTranslation()
  const { register } = form
  const order = form.watch('rank_order')
  const [parallel, iq] = form.watch(['parallel', 'iq'])
  const [iqInterval, iqMinimum, windowMinutes] = form.watch([
    'iq_interval',
    'iq_minimum',
    'window',
  ])
  const [slowOff, slowWindow, interval, probeMinimum, minimum, auto] =
    form.watch([
      'disable_slow',
      'slow_window',
      'interval',
      'probe_minimum',
      'minimum',
      'auto',
    ])
  const fields = [
    ['interval', t('Probe interval (min)'), 1, 60],
    ['window', t('Window (min)'), 1, 120],
    ['hold_minutes', t('Minimum hold (min)'), 1, 1440],
    ['recovery_probes', t('Consecutive recovery probes'), 1, 30],
    ['minimum', t('Minimum samples'), 1, 100000],
    ['success', t('Minimum success (%)'), 0.01, 100],
    ['image_latency', t('Maximum image time (ms)'), 1, 600000],
    ['latency', t('Maximum request P50 TTFT (ms)'), 1, 120000],
  ] as const
  return (
    <>
      <div hidden={tab !== 'strategy'}>
        <section className='space-y-5 rounded-xl border p-5'>
          {selector}
          {children}
          <button
            type='button'
            className='text-primary text-sm hover:underline'
            onClick={() =>
              form.reset(
                { ...form.getValues(), ...balancedStrategy() },
                { keepDefaultValues: true }
              )
            }
          >
            {t('Apply balanced routing defaults')}
          </button>
          <RankOrder form={form} />
          {order[0] === 'cost' && (
            <div className='space-y-2'>
              <label className='flex items-center gap-3 text-sm'>
                {t('Cost band above the cheapest healthy channel (%)')}
                <Input
                  className='w-24'
                  type='number'
                  min={0}
                  max={100}
                  step={0.01}
                  required
                  {...register('cost_band_percent', { valueAsNumber: true })}
                />
              </label>
              <p className='text-muted-foreground text-xs'>
                {t(
                  'At 50%, costs from 0.10 through 0.15 share a tier when 0.10 is cheapest. Set 0 for exact costs.'
                )}
              </p>
            </div>
          )}
          <div className='space-y-4 border-t pt-4'>
            <div className='flex flex-wrap items-center gap-4'>
              <label className='flex items-center gap-2 font-medium'>
                <input type='checkbox' {...register('parallel')} />
                {t('Share traffic after failover')}
              </label>
              {parallel && (
                <label className='flex items-center gap-3'>
                  {t('Maximum channels')}
                  <Input
                    className='w-24'
                    type='number'
                    min={2}
                    max={100}
                    required
                    {...register('parallel_limit', { valueAsNumber: true })}
                  />
                </label>
              )}
            </div>
          </div>
        </section>
      </div>
      <div hidden={tab !== 'health'} className='space-y-4'>
        <section className='space-y-5 rounded-xl border p-5'>
          <div className='grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4'>
            {fields.map(([key, label, min, max]) => (
              <label key={key} className='space-y-1 text-xs'>
                {label}
                <Input
                  type='number'
                  required
                  min={min}
                  max={max}
                  step={key === 'success' ? 0.01 : 1}
                  {...register(key, { valueAsNumber: true })}
                />
              </label>
            ))}
          </div>
          <p className='text-muted-foreground text-xs'>
            {t(
              'P50 measures each channel attempt separately by model. Without request timings, the bucketed median applies.'
            )}
          </p>
          <div className='flex flex-wrap items-center gap-3'>
            <label className='flex items-center gap-2 text-xs'>
              {t('Minimum active probes')}
              <Input
                className='w-24'
                type='number'
                min={1}
                max={100000}
                required
                {...register('probe_minimum', { valueAsNumber: true })}
              />
            </label>
            <span className='text-muted-foreground text-xs'>
              {t(
                'Either total samples or active probes can qualify a channel.'
              )}
            </span>
            {Math.min(minimum, probeMinimum) * interval > windowMinutes && (
              <span className='text-xs text-amber-600'>
                {t(
                  'Idle channels may never collect enough probes in this window.'
                )}
              </span>
            )}
          </div>
          {(library || auto) && (
            <p className='text-muted-foreground text-xs'>
              {t(
                'Healthy channels stay selected during the hold. Recovery only overrides the rolling success rate.'
              )}
            </p>
          )}
        </section>
        <section className='space-y-3 rounded-xl border p-5'>
          <h4 className='font-medium'>{t('Cache hit rate')} P10</h4>
          <div className='grid gap-3 text-xs sm:grid-cols-2'>
            <label className='space-y-1'>
              {t('Minimum cache hit rate (%)')}
              <Input
                type='number'
                required
                min={0}
                max={100}
                step={0.01}
                {...register('cache_floor', { valueAsNumber: true })}
              />
            </label>
            <label className='space-y-1'>
              {t('Minimum requests with cache data')}
              <Input
                type='number'
                required
                min={1}
                max={100000}
                {...register('cache_minimum', { valueAsNumber: true })}
              />
            </label>
          </div>
          <p className='text-muted-foreground text-xs leading-relaxed'>
            {t(
              'With enough valid requests, P10 below the threshold marks the channel unhealthy. Set 0 to disable.'
            )}{' '}
            {t(
              'Requests below 50% cache hit rate are excluded from P10 and the sample count.'
            )}{' '}
            {t(
              'About 90% of eligible requests reach or exceed the P10 cache hit rate.'
            )}{' '}
            {t(
              'Only successful user requests with upstream measurements count. Probes and local estimates are excluded.'
            )}
          </p>
        </section>
        <section className='space-y-4 rounded-xl border p-5'>
          <div className='flex flex-wrap items-center gap-4'>
            <label className='flex items-center gap-2 font-medium'>
              <input
                type='checkbox'
                checked={!slowOff}
                onChange={(e) =>
                  form.setValue('disable_slow', !e.target.checked, {
                    shouldDirty: true,
                  })
                }
              />
              {t('Slow first tokens')}
            </label>
            {!slowOff && (
              <span className='text-muted-foreground text-xs'>
                {t(
                  'Both the slow count and percentage must reach their limits.'
                )}
              </span>
            )}
          </div>
          {!slowOff && (
            <div className='grid grid-cols-2 gap-3 text-xs sm:grid-cols-4'>
              <label className='space-y-1'>
                {t('Window (min)')}
                <Input
                  type='number'
                  min={1}
                  max={120}
                  required
                  {...register('slow_window', { valueAsNumber: true })}
                />
                {slowWindow > windowMinutes && (
                  <small>
                    {t('Window (min)')} ≤ {windowMinutes}
                  </small>
                )}
              </label>
              <label className='space-y-1'>
                {t('First token slower than')}
                <select
                  className={selectClass}
                  {...register('slow_ms', { valueAsNumber: true })}
                >
                  {[
                    1000, 1500, 2000, 2500, 3000, 4000, 5000, 7500, 10000,
                    15000, 20000, 30000, 45000, 60000, 90000, 120000,
                  ].map((ms) => (
                    <option key={ms} value={ms}>
                      {ms / 1000} s
                    </option>
                  ))}
                </select>
              </label>
              <label className='space-y-1'>
                {t('Minimum slow count')}
                <Input
                  type='number'
                  min={1}
                  max={100000}
                  required
                  {...register('slow_minimum', { valueAsNumber: true })}
                />
              </label>
              <label className='space-y-1'>
                {t('Slow share (%)')}
                <Input
                  type='number'
                  min={0.01}
                  max={100}
                  step={0.01}
                  required
                  {...register('slow_percent', { valueAsNumber: true })}
                />
              </label>
            </div>
          )}
        </section>
      </div>
      <div hidden={tab !== 'iq'}>
        <section className='space-y-4 rounded-xl border p-5'>
          <div className='flex flex-wrap items-center gap-4'>
            <label className='flex items-center gap-2 font-medium'>
              <input type='checkbox' {...register('iq')} />
              {t('IQ checks')}
            </label>
            {iq && (
              <label className='flex items-center gap-3'>
                {t('IQ interval (min)')}
                <Input
                  className='w-24'
                  type='number'
                  min={1}
                  max={60}
                  required
                  {...register('iq_interval', { valueAsNumber: true })}
                />
              </label>
            )}
            {iq && (
              <>
                <label className='flex items-center gap-2'>
                  {t('Minimum IQ pass rate (%)')}
                  <Input
                    className='w-24'
                    type='number'
                    min={0.01}
                    max={100}
                    step={0.01}
                    required
                    {...register('iq_success', { valueAsNumber: true })}
                  />
                </label>
                <label className='flex items-center gap-2'>
                  {t('Minimum samples')}
                  <Input
                    className='w-20'
                    type='number'
                    min={1}
                    max={30}
                    required
                    {...register('iq_minimum', { valueAsNumber: true })}
                  />
                </label>
              </>
            )}
          </div>
          {iq && (
            <>
              <p className='text-muted-foreground text-xs'>
                {t('Window (min)')} ·{' '}
                {Math.max(
                  windowMinutes || 0,
                  (iqInterval || 0) * Math.max(5, (iqMinimum || 0) + 1)
                )}{' '}
                ·{' '}
                {t(
                  'IQ checks run independently. Promotion requires a recent result and a passing rate.'
                )}
              </p>
              <label className='flex items-center gap-2'>
                <input type='checkbox' {...register('require_latest_iq')} />
                {t('Require the latest IQ check to pass')}
              </label>
              <div className='grid gap-4 sm:grid-cols-2'>
                <label className='block space-y-2'>
                  {t('Question')}
                  <textarea
                    required
                    maxLength={1024}
                    className='block w-full rounded-lg border p-3'
                    {...register('question')}
                  />
                </label>
                <label className='block space-y-2'>
                  {t('Accept any keyword (comma-separated)')}
                  <Input required maxLength={256} {...register('keywords')} />
                </label>
              </div>
            </>
          )}
        </section>
      </div>
    </>
  )
}
