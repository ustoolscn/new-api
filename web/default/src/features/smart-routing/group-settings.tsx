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
import { useQuery, keepPreviousData } from '@tanstack/react-query'
import { Activity, Brain, Layers, SlidersHorizontal, Eye } from 'lucide-react'
import { useState } from 'react'
import { useForm, type UseFormRegister } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { z } from 'zod'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogContent,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'

import { alarm, ProbeHistory, type Check } from './probe-history'
import { rankings } from './rankings'
import { RouteUsageButton } from './route-usage'

const strategy = z.object({
  ranking: z.enum(['cost', 'latency', 'success', 'priority']),
  require_latest_iq: z.boolean(),
  hold_minutes: z.number().int().min(1).max(1440),
  recovery_probes: z.number().int().min(1).max(30),
  probe_minimum: z.number().int().min(1).max(100000),
  disable_slow: z.boolean(),
  slow_ms: z.number().int().positive(),
  slow_minimum: z.number().int().min(1).max(100000),
  slow_percent: z.number().min(0.01).max(100),
  slow_window: z.number().int().min(1).max(120),
  parallel: z.boolean(),
  parallel_limit: z.number().int().min(2).max(100),
  iq: z.boolean(),
  iq_minimum: z.number().int().min(1).max(30),
  iq_success: z.number().min(0.01).max(100),
  iq_interval: z.number().int().min(1).max(60),
  question: z.string(),
  keywords: z.string(),
  interval: z.number().int().min(1).max(60),
  window: z.number().int().min(1).max(120),
  minimum: z.number().int().min(1).max(100000),
  success: z.number().positive().max(100),
  image_latency: z.number().int().min(1).max(600000),
  latency: z.number().int().min(1).max(120000),
})
type Preset = { name: string; settings: z.infer<typeof strategy> }
const schema = strategy
  .extend({
    enabled: z.boolean(),
    auto: z.boolean(),
    email: z.boolean(),
    rules: z.array(
      z.object({
        id: z.number(),
        image: z.boolean(),
        balance_source: z.enum([
          '',
          'newapi',
          'billing',
          'sub2api',
          'apikeyfan',
          'change2pro',
        ]),
        balance_floor: z.number().min(0).max(1e12),
        cost: z.number().min(0).max(1000000).nullable(),
        weight: z.number().int().min(0).max(1000000),
        priority: z.number().int().min(-1000000).max(1000000),
        model: z.string(),
      })
    ),
  })
  .refine((p) => p.window >= p.interval)
type Policy = z.infer<typeof schema>
type Member = {
  id: number
  name: string
  models: string[]
  enabled: boolean
  priority: number
  weight: number
}
export type Health = {
  latency_bad: boolean
  latency_limit: number
  success_limit: number
  slow_limit: number
  slow_count: number
  slow_timed: number
  slow_rate: number
  slow_ms: number
  slow_window: number
  slow_bad: boolean
  iq_latest_bad: boolean
  recovered?: boolean
  recovery_count?: number
  enough: boolean
  iq_window: number
  iq_count: number
  iq_passed: number
  iq_minimum: number
  iq_success: number
  iq_bad: boolean
  iq_history?: Check[]
  history?: Check[]
  history_minutes?: number
  passed: number
  iq_at: number
  iq_verdict: string
  users: number
  probes: number
  total_ms: number | null
  ttft: number | null
  rate: number
  balance: number | null
  balance_seconds?: number | null
  balance_low: boolean
  balance_at: number
  balance_unit: string
  rate_bad: boolean
  bad: boolean
  ready: boolean
  last_probe: number
  probe_ok: boolean
}
type Snapshot = {
  revision: string
  group_ratio: number
  channels: Member[]
  policy: Policy & { presets?: Preset[]; active_preset?: string }
  health?: Record<number, Health>
  overall?: Health
  levels?: Record<number, number>
}
const url = '/api/channel/group-routing'
const selectClass = 'bg-background h-9 w-full rounded-md border px-2 text-sm'

export function GroupSettings({
  group,
  close,
}: {
  group: string
  close: () => void
}) {
  const { t } = useTranslation()
  const [model, setModel] = useState('')
  const query = useQuery({
    queryKey: ['group-routing', group, model],
    queryFn: async () => {
      const { data } = await api.get<{
        success: boolean
        message: string
        data: Snapshot
      }>(url, { params: { group, model } })
      if (!data.success) throw new Error(data.message)
      return data.data
    },
    placeholderData: keepPreviousData,
    gcTime: 0,
    refetchInterval: 15000,
  })
  return (
    <div className='space-y-5'>
      {!query.data && (query.isError ? t('Failed to load') : t('Loading'))}
      {query.data && (
        <RouteEditor
          group={group}
          snapshot={query.data}
          model={model}
          setModel={setModel}
          close={close}
        />
      )}
    </div>
  )
}

function Metrics({ health: h }: { health?: Health }) {
  const { t } = useTranslation()
  if (!h || (!h.users && !h.probes)) {
    return <span className='text-muted-foreground'>{t('No data')}</span>
  }
  return (
    <div className='flex flex-wrap gap-x-4 gap-y-1 text-sm tabular-nums'>
      <span>
        {t('Requests')} {h.users}
      </span>
      <span>
        {t('Probes')} {h.probes}
      </span>
      <span>
        {t('Success rate')}{' '}
        <strong className={h.rate_bad ? alarm : undefined}>
          {h.rate.toFixed(2)}%
        </strong>
      </span>
      {(h.ttft != null || h.total_ms == null) && (
        <span>
          {t('Median first-token response')}{' '}
          <strong className={h.latency_bad ? alarm : undefined}>
            {h.ttft !== null ? `${Math.round(h.ttft)} ms` : '—'}
          </strong>
        </span>
      )}
      {h.total_ms != null && (
        <span>
          {t('Median image time')}{' '}
          <strong className={h.latency_bad ? alarm : undefined}>
            {h.total_ms} ms
          </strong>
        </span>
      )}
      {h.bad && <strong className='text-destructive'>{t('Warning')}</strong>}{' '}
      {h.ready && <strong className='text-emerald-600'>{t('Healthy')}</strong>}
    </div>
  )
}

function RouteEditor({
  group,
  snapshot,
  model,
  setModel,
  close,
}: {
  group: string
  snapshot: Snapshot
  model: string
  setModel: (model: string) => void
  close: () => void
}) {
  const { t } = useTranslation()
  const [{ channels, policy, revision }] = useState(snapshot)
  const { overall, levels } = snapshot
  const [tab, setTab] = useState('strategy')
  const [channelIndex, setChannelIndex] = useState(0)
  const tabs = [
    { key: 'strategy', label: t('Routing Strategy'), icon: SlidersHorizontal },
    { key: 'health', label: t('Health thresholds'), icon: Activity },
    { key: 'iq', label: t('IQ checks'), icon: Brain },
    {
      key: 'channels',
      label: `${t('Channels')} · ${channels.length}`,
      icon: Layers,
    },
    { key: 'preview', label: t('Preview'), icon: Eye },
  ]
  const form = useForm<Policy>({
    resolver: zodResolver(schema),
    defaultValues: {
      ...policy,
      image_latency: policy.image_latency || 120000,
      parallel: !!policy.parallel,
      parallel_limit: policy.parallel_limit || 2,
      iq: !!policy.iq,
      iq_minimum: policy.iq_minimum || 3,
      iq_success: policy.iq_success || 95,
      ranking: policy.ranking || 'cost',
      require_latest_iq: policy.require_latest_iq ?? true,
      hold_minutes: policy.hold_minutes || 10,
      recovery_probes: policy.recovery_probes || 3,
      probe_minimum: policy.probe_minimum || Math.min(5, policy.minimum),
      disable_slow: !!policy.disable_slow,
      slow_ms: policy.slow_ms || 10000,
      slow_minimum: policy.slow_minimum || 3,
      slow_percent: policy.slow_percent || 20,
      slow_window: policy.slow_window || Math.min(3, policy.window),
      iq_interval: policy.iq_interval || 5,
      question:
        policy.question ||
        t(
          'There are 12 candies. Give away 5 and receive 2. Reply only with the remaining number followed by #.'
        ),
      keywords: policy.keywords || '9#',
      rules: channels.map((c) => channelDefaults(c, policy)),
    },
  })
  const {
    register,
    formState: { isSubmitting },
  } = form
  const [presets, setPresets] = useState<Preset[]>(() =>
    (policy.presets ?? []).map((p) => ({
      name: p.name,
      settings: strategy.parse({
        ...p.settings,
        hold_minutes: p.settings.hold_minutes || 10,
        recovery_probes: p.settings.recovery_probes || 3,
      }),
    }))
  )
  const [selected, setSelected] = useState(policy.active_preset ?? '')
  const [name, setName] = useState('')
  const chosen = presets.find((p) => p.name === selected)
  const current = strategy.safeParse(form.watch())
  const matches =
    chosen &&
    current.success &&
    JSON.stringify(current.data) === JSON.stringify(chosen.settings)
  function choose(value: string) {
    const preset = presets.find((p) => p.name === value)
    if (preset) {
      form.reset({ ...form.getValues(), ...preset.settings })
    }
    setSelected(value)
  }
  function capture(update: boolean) {
    const key = update ? selected : name.trim()
    if (!key || (!update && presets.some((p) => p.name === key))) {
      toast.error(t('Choose a unique strategy name'))
      return
    }
    if (!current.success || current.data.window < current.data.interval) {
      toast.error(
        t('Check values. The window must cover at least one probe interval.')
      )
      return
    }
    const item = { name: key, settings: current.data }
    setPresets(
      update
        ? presets.map((p) => (p.name === key ? item : p))
        : [...presets, item]
    )
    setSelected(key)
    setName('')
  }
  const rules = form.watch('rules')
  const [parallel, iq] = form.watch(['parallel', 'iq'])
  const [iqInterval, iqMinimum, windowMinutes] = form.watch([
    'iq_interval',
    'iq_minimum',
    'window',
  ])
  const [slowOff, slowWindow, interval, probeMinimum, minimum, auto, ranking] =
    form.watch([
      'disable_slow',
      'slow_window',
      'interval',
      'probe_minimum',
      'minimum',
      'auto',
      'ranking',
    ])
  const fields = [
    ['interval', t('Probe interval (min)'), 1, 60],
    ['window', t('Window (min)'), 1, 120],
    ['hold_minutes', t('Minimum hold (min)'), 1, 1440],
    ['recovery_probes', t('Consecutive recovery probes'), 1, 30],
    ['minimum', t('Minimum samples'), 1, 100000],
    ['success', t('Minimum success (%)'), 0.01, 100],
    ['image_latency', t('Maximum image time (ms)'), 1, 600000],
    ['latency', t('Maximum TTFT (ms)'), 1, 120000],
  ] as const
  const toggles = [
    ['enabled', t('Enabled')],
    ['auto', t('Automatic failover')],
    ['email', t('Email root administrator')],
  ] as const
  const models = [...new Set(channels.flatMap((c) => c.models))].sort()
  const preview = Object.entries(levels ?? {}).sort((a, b) => b[1] - a[1])
  const save = form.handleSubmit(
    async (p) => {
      if (
        p.rules.every((r) => !r.model || r.image) &&
        p.rules.some((r) => r.image)
      ) {
        p.iq = false
      }
      try {
        if (
          p.iq &&
          (!p.rules.some((r) => r.model && !r.image) ||
            !p.question.trim() ||
            !p.keywords.split(/[,，\n]/).some((k) => k.trim()))
        ) {
          setTab('iq')
          toast.error(
            t('Choose a probe model and enter a question and keywords.')
          )
          return
        }
        const active = matches && p.iq === chosen?.settings.iq ? selected : ''
        const { data } = await api.put(
          url,
          { ...p, presets, active_preset: active },
          { params: { group, revision } }
        )
        if (!data.success) {
          toast.error(data.message || t('Failed'))
          return
        }
        toast.success(t('Saved successfully'))
        close()
      } catch {
        toast.error(t('Failed'))
      }
    },
    (errors) => {
      const idx = errors.rules?.findIndex?.(Boolean) ?? -1
      if (idx >= 0) {
        setTab('channels')
        setChannelIndex(idx)
      } else if (
        Object.keys(errors).some(
          (k) => k.startsWith('iq') || k === 'question' || k === 'keywords'
        )
      ) {
        setTab('iq')
      } else {
        setTab('health')
      }
      toast.error(
        t('Check values. The window must cover at least one probe interval.')
      )
    }
  )
  return (
    <form
      noValidate
      className='mx-auto max-w-6xl space-y-4 text-sm'
      onSubmit={(e) => {
        e.stopPropagation()
        void save(e)
      }}
    >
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
      <div hidden={tab !== 'strategy'}>
        <section className='space-y-5 rounded-xl border p-5'>
          <div className='grid gap-4 sm:grid-cols-2'>
            <label className='space-y-1.5 text-sm font-medium'>
              {t('Saved strategies')}
              <select
                aria-label={t('Saved strategies')}
                className={selectClass}
                value={selected}
                onChange={(e) => choose(e.target.value)}
              >
                <option value=''>{t('Custom')}</option>
                {presets.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label className='space-y-1.5 text-sm font-medium'>
              {t('Ranking')}
              <select className={selectClass} {...register('ranking')}>
                {Object.entries(rankings).map(([value, label]) => (
                  <option key={value} value={value}>
                    {t(label)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className='space-y-2 border-b pb-4'>
            <div className='flex flex-wrap items-center gap-2'>
              <Input
                className='max-w-52'
                aria-label={t('Strategy name')}
                placeholder={t('Strategy name')}
                maxLength={40}
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    capture(false)
                  }
                }}
              />
              <Button
                type='button'
                variant='outline'
                disabled={!name.trim()}
                onClick={() => capture(false)}
              >
                {t('Save as strategy')}
              </Button>
              {chosen && (
                <>
                  <Button
                    type='button'
                    variant='outline'
                    disabled={!!matches}
                    onClick={() => capture(true)}
                  >
                    {t('Update strategy')}
                  </Button>
                  <Button
                    type='button'
                    variant='ghost'
                    onClick={() => {
                      setPresets(presets.filter((p) => p.name !== selected))
                      setSelected('')
                    }}
                  >
                    {t('Delete')}
                  </Button>
                </>
              )}
            </div>
            <p className='text-muted-foreground text-xs'>
              {t(
                'Save changes to store strategies and apply the selected settings. Channel bindings and costs stay separate.'
              )}
            </p>
            {chosen && !matches && (
              <p className='text-xs text-amber-600'>
                {t(
                  'Edited settings will be saved as custom unless you update the strategy.'
                )}
              </p>
            )}
          </div>
          <div className='flex flex-wrap gap-4'>
            {toggles.map(([key, label]) => (
              <label key={key} className='flex items-center gap-2'>
                <input type='checkbox' {...register(key)} />
                {label}
              </label>
            ))}
          </div>
          {auto && ranking === 'cost' && (
            <p className='text-muted-foreground text-xs'>
              {t(
                'Unknown costs rank last. Parallel routing shares only the lowest cost tier.'
              )}
            </p>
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
          {auto && (
            <p className='text-muted-foreground text-xs'>
              {t(
                'Healthy channels stay selected during the hold. Recovery only overrides the rolling success rate.'
              )}
            </p>
          )}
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
      <div hidden={tab !== 'preview'} className='space-y-4'>
        <h3 className='font-semibold'>
          {t('Channels')} · {channels.length}{' '}
          <span className='text-muted-foreground ml-3 font-normal'>
            {t('Group Ratio')} ×{snapshot.group_ratio}
          </span>
        </h3>
        <div className='bg-muted space-y-3 rounded-lg p-3'>
          <Metrics health={overall} />
          <label className='flex flex-wrap items-center gap-2'>
            {t('Live priority by model')}
            <select
              className={`${selectClass} sm:w-56`}
              value={model}
              onChange={(e) => setModel(e.target.value)}
            >
              <option value=''>—</option>
              {models.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
          {model && (
            <div className='flex flex-wrap gap-2'>
              {preview.length
                ? preview.map(([id, level]) => (
                    <span
                      key={id}
                      className='bg-background rounded border px-2 py-1'
                    >
                      #{id} · {level}
                    </span>
                  ))
                : t('No data')}
            </div>
          )}
        </div>
      </div>
      <div hidden={tab !== 'channels'} className='space-y-4'>
        <div className='flex flex-wrap gap-2'>
          {channels.map((c, i) => (
            <button
              type='button'
              key={c.id}
              aria-pressed={i === channelIndex}
              onClick={() => setChannelIndex(i)}
              className='hover:bg-muted aria-pressed:bg-primary aria-pressed:text-primary-foreground cursor-pointer rounded-full border px-3 py-1.5 text-sm'
            >
              #{c.id} {c.name}
            </button>
          ))}
        </div>
        {channels.map(
          (c, i) =>
            i === channelIndex && (
              <ChannelFields
                group={group}
                key={c.id}
                c={c}
                i={i}
                register={register}
                snapshot={snapshot}
                rule={rules[i]}
              />
            )
        )}
        <div className='space-y-2 text-sm'>
          <p>
            {t(
              'Disabled channels with a probe model are tested. Automatic failover re-enables selected channels site-wide, including manually disabled ones.'
            )}
          </p>
          <details className='text-muted-foreground space-y-3 text-xs'>
            <summary className='cursor-pointer'>
              {t('Priority')} · {t('Cost multiplier')} · {t('Balance')}
            </summary>
            <p className='text-muted-foreground text-sm'>
              {t(
                'Higher priority wins. Equal priorities share traffic by weight. Streaming probes incur upstream costs.'
              )}
            </p>
            <p className='bg-muted rounded-lg p-4 text-sm'>
              {t(
                'Skip a probe if this channel received a user request in this group during the last interval.'
              )}
            </p>
            <p>
              {t(
                'Unknown costs rank last. Parallel routing shares only the lowest cost tier.'
              )}
            </p>
            <p className='text-muted-foreground'>
              {t(
                'Balances are checked every 5 minutes. Low balances trigger an administrator email. Low or unknown balances block promotion and recovery.'
              )}
            </p>
          </details>
        </div>
        {channels.length === 0 && <p>{t('No data')}</p>}
      </div>
      <div className='bg-background sticky bottom-0 flex items-center justify-end gap-2 border-t py-3'>
        <span className='text-muted-foreground mr-auto text-xs'>
          {t('Saving keeps the rolling history for each channel ID.')}
        </span>
        <Button type='button' variant='outline' onClick={close}>
          {t('Cancel')}
        </Button>
        <Button
          type='submit'
          disabled={isSubmitting || (!channels.length && !policy.enabled)}
        >
          {t('Save changes')}
        </Button>
      </div>
    </form>
  )
}

export function BalanceReading({ health: h }: { health?: Health }) {
  const { t } = useTranslation()
  let display = t('Unknown')
  if (h?.balance != null) {
    const unit =
      h.balance_unit === 'upstream' ? t('Upstream units') : h.balance_unit
    display =
      h.balance_unit === 'unlimited'
        ? t('Unlimited')
        : `${h.balance.toLocaleString(undefined, { maximumFractionDigits: 6 })} ${unit}`
  }
  return (
    <span
      className={
        h?.balance_low
          ? 'font-bold text-red-700 dark:text-red-400'
          : 'tabular-nums'
      }
    >
      {display}
      {h?.balance_seconds != null && (
        <small
          className={
            h.balance_seconds < 1800
              ? 'block !font-bold text-red-700 dark:text-red-400'
              : 'block'
          }
        >
          {t('Estimated time left')}{' '}
          {h.balance_seconds < 60 && h.balance_seconds > 0
            ? '<1'
            : Math.floor(h.balance_seconds / 60).toLocaleString()}{' '}
          {t('Minutes')}
        </small>
      )}
      {h?.balance_low && <small className='block'>{t('Low balance')}</small>}
      {h?.balance_at ? (
        <small className='text-muted-foreground block'>
          {new Date(h.balance_at * 1000).toLocaleTimeString()}
        </small>
      ) : null}
    </span>
  )
}

function channelDefaults(c: Member, policy: Policy) {
  const rule = policy.rules?.find((r) => r.id === c.id)
  return {
    id: c.id,
    cost: rule?.cost ?? null,
    image: !!rule?.image,
    balance_source: rule?.balance_source ?? '',
    balance_floor: rule?.balance_floor ?? 0,
    priority: rule?.priority ?? c.priority,
    weight: rule?.weight ?? c.weight,
    model: rule && c.models.includes(rule.model) ? rule.model : '',
  }
}

function ChannelFields({
  group,
  c,
  i,
  register,
  snapshot,
  rule,
  compact = false,
}: {
  group: string
  c: Member
  i: number
  register: UseFormRegister<Policy>
  snapshot: Snapshot
  rule: Policy['rules'][number]
  compact?: boolean
}) {
  const { t } = useTranslation()
  const h = snapshot.health?.[c.id]
  const cost = rule?.cost
  return (
    <section key={c.id} className='bg-card space-y-4 rounded-xl border p-4'>
      <div className='grid grid-cols-2 items-end gap-3 sm:grid-cols-3'>
        <div className='col-span-full flex min-w-0 flex-wrap items-center justify-between gap-2 self-center font-semibold break-words'>
          #{c.id} {c.name} {!c.enabled && t('Disabled')}
          {!compact && (
            <div>
              <RouteUsageButton channel={c} />
            </div>
          )}
        </div>
        <label className='text-xs'>
          {t('Priority')}
          <Input
            type='number'
            required
            min={-1000000}
            max={1000000}
            {...register(`rules.${i}.priority`, { valueAsNumber: true })}
          />
        </label>
        <label className='text-xs'>
          {t('Weight')}
          <Input
            type='number'
            required
            min={0}
            max={1000000}
            {...register(`rules.${i}.weight`, { valueAsNumber: true })}
          />
        </label>
        <label className='text-xs'>
          {t('Cost multiplier')}
          <Input
            type='number'
            min={0}
            max={1000000}
            step='any'
            placeholder='—'
            {...register(`rules.${i}.cost`, {
              setValueAs: (v) => (v === '' || v == null ? null : Number(v)),
            })}
          />
        </label>
        <label className='col-span-full text-xs'>
          {t('Probe model')}
          <select className={selectClass} {...register(`rules.${i}.model`)}>
            <option value=''>{t('Disabled')}</option>
            {c.models.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
      </div>
      <div className='flex flex-wrap items-center gap-3'>
        <label className='inline-flex items-center gap-2 text-sm font-medium'>
          <input type='checkbox' {...register(`rules.${i}.image`)} />
          {t('Image generation')}
        </label>
        {rule?.image && (
          <small className='text-muted-foreground'>
            {t(
              'One paid image per idle interval. Uses total time and skips IQ checks.'
            )}
          </small>
        )}
      </div>
      <div className='grid grid-cols-1 gap-4 sm:grid-cols-3'>
        <label className='space-y-1 text-xs'>
          {t('Balance source')}
          <select
            className={selectClass}
            {...register(`rules.${i}.balance_source`)}
          >
            <option value=''>{t('Disabled')}</option>
            <option value='newapi'>New API · USD</option>
            <option value='billing'>New API · {t('Upstream units')}</option>
            <option value='sub2api'>Sub2API · USD</option>
            <option value='change2pro'>Change2Pro · USD</option>
            <option value='apikeyfan'>APIKEY.FAN · USD</option>
          </select>
        </label>
        {rule?.balance_source && (
          <>
            <label className='space-y-1 text-xs'>
              {t('Low balance threshold')}
              <Input
                type='number'
                required
                step='any'
                min={0}
                max={1e12}
                {...register(`rules.${i}.balance_floor`, {
                  valueAsNumber: true,
                })}
              />
            </label>
            <div className='self-center text-sm'>
              <span className='text-muted-foreground'>{t('Balance')}</span>{' '}
              <BalanceReading health={h} />
            </div>
          </>
        )}
      </div>
      <div className='flex flex-wrap justify-between gap-2'>
        <Metrics health={h} />
        {cost != null && (
          <span className='text-sm tabular-nums'>
            {t('Gross profit per unit')} ×
            {Number((snapshot.group_ratio - cost).toFixed(6))}
          </span>
        )}
        {h?.last_probe ? (
          <span className='text-xs'>
            {t('Last probe')}{' '}
            {new Date(h.last_probe * 1000).toLocaleTimeString()} ·{' '}
            {h.probe_ok ? t('Success') : t('Failed')}
          </span>
        ) : null}
      </div>
      {!compact && h && (
        <ProbeHistory
          target={{ group, id: c.id }}
          health={h}
          windowMinutes={snapshot.policy.window}
        />
      )}
      {h?.enough === false && (
        <span className='text-xs text-amber-600'>
          {t('Insufficient samples')}
        </span>
      )}
    </section>
  )
}

export function ChannelEditor({
  channel,
  close,
}: {
  channel: { id: number; group: string; name: string }
  close: (saved: boolean) => void
}) {
  const { t } = useTranslation()
  const { group, id } = channel
  const query = useQuery({
    queryKey: ['route-channel-editor', group, id],
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const { data } = await api.get<{
        success: boolean
        data: Snapshot
        message: string
      }>(url, { params: { group } })
      if (!data.success) throw new Error(data.message)
      return data.data
    },
  })
  const fallback = query.isPending ? t('Loading') : t('Failed to load')
  const c = query.data?.channels.find((row) => row.id === id)
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close(false)
      }}
    >
      <DialogContent className='max-h-[90dvh] overflow-y-auto sm:max-w-2xl'>
        <DialogHeader>
          <DialogTitle>
            {t('Edit channel routing')} · {group}
          </DialogTitle>
          <DialogDescription>
            {t('Only this channel in this group will be updated.')}
          </DialogDescription>
        </DialogHeader>
        {query.data && c ? (
          <ChannelForm
            group={group}
            c={c}
            snapshot={query.data}
            close={close}
          />
        ) : (
          fallback
        )}
      </DialogContent>
    </Dialog>
  )
}

function ChannelForm({
  c,
  group,
  snapshot,
  close,
}: {
  c: Member
  group: string
  snapshot: Snapshot
  close: (saved: boolean) => void
}) {
  const { t } = useTranslation()
  const [initial] = useState(snapshot)
  const form = useForm<Policy>({
    defaultValues: { rules: [channelDefaults(c, initial.policy)] },
  })
  const save = form.handleSubmit(async ({ rules }) => {
    try {
      const { data } = await api.put(
        url,
        { rule: rules[0], revision: initial.revision },
        { params: { group, channel_id: c.id } }
      )
      if (!data.success) {
        toast.error(data.message || t('Failed'))
        return
      }
      toast.success(t('Saved successfully'))
      close(true)
    } catch {
      toast.error(t('Failed'))
    }
  })
  return (
    <form onSubmit={save} className='space-y-3'>
      <ChannelFields
        group={group}
        c={c}
        i={0}
        rule={form.watch('rules.0')}
        register={form.register}
        snapshot={initial}
        compact
      />
      {initial.policy.enabled && initial.policy.auto && !c.enabled && (
        <p className='text-xs text-amber-700'>
          {t(
            'Disabled channels with a probe model are tested. Automatic failover re-enables selected channels site-wide, including manually disabled ones.'
          )}
        </p>
      )}
      <div className='flex justify-end gap-2'>
        <Button type='button' variant='outline' onClick={() => close(false)}>
          {t('Cancel')}
        </Button>
        <Button type='submit' disabled={form.formState.isSubmitting}>
          {t('Save changes')}
        </Button>
      </div>
    </form>
  )
}
