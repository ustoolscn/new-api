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

import { FieldHelpTooltip } from '@/components/ui/field-help-tooltip'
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
    { key: 'iq', label: t('IQ thresholds'), icon: Brain },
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
  readOnly = false,
}: {
  form: UseFormReturn<Policy>
  tab: string
  selector: ReactNode
  children?: ReactNode
  library?: boolean
  readOnly?: boolean
}) {
  const { t } = useTranslation()
  const { register } = form
  const order = form.watch('rank_order')
  const [parallel, iq] = form.watch(['parallel', 'iq'])
  const windowMinutes = form.watch('window')
  const [shortSuccess, longSuccess] = form.watch([
    'short_success',
    'long_success',
  ])
  const [slowOff, slowWindow, auto] = form.watch([
    'disable_slow',
    'slow_window',
    'auto',
  ])
  const fields = [
    ['hold_minutes', t('Minimum hold (min)'), 1, 1440],
    ['recovery_probes', t('Consecutive recovery probes'), 1, 30],
    ['minimum', t('Minimum samples'), 1, 100000],
    ['image_latency', t('Maximum image time (ms)'), 1, 600000],
    ['latency', t('Maximum request P50 TTFT (ms)'), 1, 120000],
  ] as const
  return (
    <>
      <div hidden={tab !== 'strategy'}>
        <section className='space-y-5 rounded-xl border p-5'>
          {selector}
          {children}
          <fieldset
            disabled={readOnly}
            className={`min-w-0 space-y-5 ${readOnly ? 'opacity-80' : ''}`}
          >
            {!readOnly && (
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
            )}
            <RankOrder form={form} readOnly={readOnly} />
            {order[0] === 'cost' && (
              <div className='flex flex-wrap items-center gap-2'>
                <label className='flex items-center gap-2 text-sm'>
                  <span>
                    {t('Cost band above the cheapest healthy channel (%)')}
                  </span>
                  <FieldHelpTooltip>
                    {t(
                      'At 50%, costs from 0.10 through 0.15 share a tier when 0.10 is cheapest. Set 0 for exact costs.'
                    )}
                  </FieldHelpTooltip>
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
          </fieldset>
        </section>
      </div>
      <div hidden={tab !== 'health'} className='space-y-4'>
        <fieldset
          disabled={readOnly}
          className={`min-w-0 space-y-4 ${readOnly ? 'opacity-80' : ''}`}
        >
          <section className='space-y-4 rounded-xl border p-5'>
            <div className='space-y-1'>
              <h4 className='font-medium'>{t('Channel success rate')}</h4>
              <p className='text-muted-foreground text-xs leading-5'>
                {t(
                  'Each real request and routing probe counts once across all groups and models on the channel. Both windows use their own minimum sample count.'
                )}
              </p>
            </div>
            {(
              [
                [
                  t('Long-term success rate'),
                  'long_days',
                  t('Window (days)'),
                  7,
                  'long_minimum',
                  'long_success',
                ],
                [
                  t('Short-term success rate'),
                  'window',
                  t('Window (min)'),
                  1440,
                  'short_minimum',
                  'short_success',
                ],
              ] as const
            ).map(([label, period, unit, max, minimum, success]) => (
              <fieldset
                key={period}
                className='bg-muted/35 grid min-w-0 grid-cols-1 items-end gap-3 rounded-lg px-3 py-3 sm:grid-cols-3 xl:grid-cols-[1fr_repeat(3,minmax(0,1fr))]'
              >
                <legend className='sr-only'>{label}</legend>
                <span
                  aria-hidden
                  className='self-center text-sm font-medium sm:col-span-3 xl:col-span-1'
                >
                  {label}
                </span>
                {(
                  [
                    [period, unit, 1, max],
                    [minimum, t('Minimum samples'), 1, 100000],
                    [success, t('Minimum success (%)'), 0.01, 100],
                  ] as const
                ).map(([key, title, step, limit]) => (
                  <label key={key} className='space-y-1 text-xs'>
                    {title}
                    <Input
                      required
                      type='number'
                      min={step}
                      max={limit}
                      step={step}
                      {...register(key, { valueAsNumber: true })}
                    />
                  </label>
                ))}
              </fieldset>
            ))}
            {shortSuccess > longSuccess && (
              <p role='alert' className='text-destructive text-xs'>
                {t(
                  'Short-term minimum success cannot exceed the long-term minimum.'
                )}
              </p>
            )}
          </section>
          <section className='space-y-5 rounded-xl border p-5'>
            <p className='text-muted-foreground text-xs leading-5'>
              {t(
                'Measured timings include matching probes. Missing samples alone do not displace a serving channel.'
              )}
            </p>
            <div className='grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4'>
              {fields.map(([key, label, min, max]) => (
                <label key={key} className='space-y-1 text-xs'>
                  {label}
                  <Input
                    type='number'
                    required
                    min={min}
                    max={max}
                    step={1}
                    {...register(key, { valueAsNumber: true })}
                  />
                </label>
              ))}
            </div>
            <div className='flex flex-wrap items-center gap-3'>
              <label className='flex items-center gap-2 text-xs'>
                <span>{t('Minimum active probes')}</span>
                <FieldHelpTooltip>
                  {`${t('Either total samples or active probes can qualify a channel.')}\n${t('P50 includes user requests and matching probes with a measured first token.')}${library || auto ? `\n${t('After a health failure, consecutive successful probes are required even if old samples expire. Other health checks still apply.')}` : ''}`}
                </FieldHelpTooltip>
                <Input
                  className='w-24'
                  type='number'
                  min={1}
                  max={100000}
                  required
                  {...register('probe_minimum', { valueAsNumber: true })}
                />
              </label>
            </div>
          </section>
          <section className='space-y-4 rounded-xl border p-5'>
            <div className='flex flex-wrap items-center gap-2'>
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
              <FieldHelpTooltip>
                {t(
                  'Both the slow count and percentage must reach their limits.'
                )}
              </FieldHelpTooltip>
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
        </fieldset>
      </div>
      <div hidden={tab !== 'iq'}>
        <fieldset
          disabled={readOnly}
          className={`min-w-0 ${readOnly ? 'opacity-80' : ''}`}
        >
          <section className='space-y-4 rounded-xl border p-5'>
            <div className='flex flex-wrap items-center gap-4'>
              <label className='flex items-center gap-2 font-medium'>
                <input type='checkbox' {...register('iq')} />
                {t('Use IQ checks for routing decisions')}
              </label>
              <FieldHelpTooltip>
                {t(
                  'Probe intervals, IQ test prompts, and keywords are configured once per channel. This policy only sets the pass-rate thresholds for channels with IQ enabled.'
                )}
              </FieldHelpTooltip>
            </div>
            {iq && (
              <div className='space-y-4 border-t pt-4'>
                <div className='flex flex-wrap items-center gap-4'>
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
                </div>
                <label className='flex items-center gap-2'>
                  <input type='checkbox' {...register('require_latest_iq')} />
                  {t('Require the latest IQ check to pass')}
                </label>
              </div>
            )}
          </section>
        </fieldset>
      </div>
    </>
  )
}
