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
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { z } from 'zod'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'

import { ProbeHistory, type Check } from './probe-history'

const schema = z
  .object({
    enabled: z.boolean(),
    auto: z.boolean(),
    parallel: z.boolean(),
    parallel_limit: z.number().int().min(2).max(100),
    iq: z.boolean(),
    iq_minimum: z.number().int().min(1).max(30),
    iq_success: z.number().min(0.01).max(100),
    iq_interval: z.number().int().min(1).max(60),
    question: z.string(),
    keywords: z.string(),
    email: z.boolean(),
    interval: z.number().int().min(1).max(60),
    window: z.number().int().min(1).max(120),
    minimum: z.number().int().min(1).max(100000),
    success: z.number().positive().max(100),
    image_latency: z.number().int().min(1).max(600000),
    latency: z.number().int().min(1).max(120000),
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
  iq_window: number
  iq_count: number
  iq_passed: number
  iq_minimum: number
  iq_success: number
  iq_bad: boolean
  iq_history?: Check[]
  probe_history?: Check[]
  probe_passed: number
  iq_at: number
  iq_verdict: string
  users: number
  probes: number
  total_ms: number | null
  ttft: number | null
  rate: number
  balance: number | null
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
  group_ratio: number
  channels: Member[]
  policy: Policy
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
          key={JSON.stringify([
            query.data.policy,
            query.data.channels.map((c) => c.id),
          ])}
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
        {t('Success rate')} <strong>{h.rate.toFixed(2)}%</strong>
      </span>
      {(h.ttft != null || h.total_ms == null) && (
        <span>
          {t('Median first-token response')}{' '}
          <strong>{h.ttft !== null ? `${Math.round(h.ttft)} ms` : '—'}</strong>
        </span>
      )}
      {h.total_ms != null && (
        <span>
          {t('Median image time')} <strong>{h.total_ms} ms</strong>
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
  const { channels, policy, overall, health, levels } = snapshot
  const form = useForm<Policy>({
    resolver: zodResolver(schema),
    defaultValues: {
      ...policy,
      image_latency: policy.image_latency || 120000,
      parallel: !!policy.parallel,
      parallel_limit: policy.parallel_limit || 2,
      iq: !!policy.iq,
      iq_minimum: policy.iq_minimum || 3,
      iq_success: policy.iq_success || 80,
      iq_interval: policy.iq_interval || 5,
      question:
        policy.question ||
        t(
          'There are 12 candies. Give away 5 and receive 2. Reply only with the remaining number followed by #.'
        ),
      keywords: policy.keywords || '9#',
      rules: channels.map((c) => {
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
      }),
    },
  })
  const {
    register,
    formState: { isSubmitting },
  } = form
  const rules = form.watch('rules')
  const [parallel, iq] = form.watch(['parallel', 'iq'])
  const [iqInterval, iqMinimum, windowMinutes] = form.watch([
    'iq_interval',
    'iq_minimum',
    'window',
  ])
  const fields = [
    ['interval', t('Probe interval (min)'), 1, 60],
    ['window', t('Window (min)'), 1, 120],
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
          (!p.rules.some((r) => r.model) ||
            !p.question.trim() ||
            !p.keywords.split(/[,，\n]/).some((k) => k.trim()))
        ) {
          toast.error(
            t('Choose a probe model and enter a question and keywords.')
          )
          return
        }
        const { data } = await api.put(url, p, { params: { group } })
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
    () =>
      toast.error(
        t('Check values. The window must cover at least one probe interval.')
      )
  )
  return (
    <form
      className='space-y-6 text-sm'
      onSubmit={(e) => {
        e.stopPropagation()
        void save(e)
      }}
    >
      <section className='space-y-5 rounded-xl border p-5'>
        <h3 className='font-semibold'>
          {t('Smart routing')} · {t('Settings')}
        </h3>
        <div className='flex flex-wrap gap-4'>
          {toggles.map(([key, label]) => (
            <label key={key} className='flex items-center gap-2'>
              <input type='checkbox' {...register(key)} />
              {label}
            </label>
          ))}
        </div>
        <div className='grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6'>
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
        <div className='space-y-4 border-t pt-4'>
          <div className='flex flex-wrap items-center gap-4'>
            <label className='flex gap-2 items-center font-medium'>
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
      <section className='space-y-4 rounded-xl border p-5'>
        <div className='flex flex-wrap items-center gap-4'>
          <label className='flex gap-2 items-center font-medium'>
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
            <p className='text-xs text-muted-foreground'>
              {t('Window (min)')} ·{' '}
              {Math.max(
                windowMinutes || 0,
                (iqInterval || 0) * Math.max(5, (iqMinimum || 0) + 1)
              )}{' '}
              ·{' '}
              {t(
                'IQ checks run independently. Failover requires enough samples below the pass rate threshold.'
              )}
            </p>
            <div className='grid sm:grid-cols-2 gap-4'>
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
      <h3 className='font-semibold'>
        {t('Channels')} · {channels.length}{' '}
        <span className='font-normal text-muted-foreground ml-3'>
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
      <div className='text-sm space-y-2'>
        <p>
          {t(
            'Disabled channels with a probe model are tested. Automatic failover re-enables selected channels site-wide, including manually disabled ones.'
          )}
        </p>
        <details className='text-xs text-muted-foreground space-y-3'>
          <summary className='cursor-pointer'>
            {t('Priority')} · {t('Cost multiplier')} · {t('Balance')}
          </summary>
          <p className='text-sm text-muted-foreground'>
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
              'Cost uses the same base price. Set all candidate costs to compare profit, success rate and latency during automatic routing.'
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
      {channels.map((c, i) => {
        const h = health?.[c.id]
        const cost = rules[i]?.cost
        return (
          <section key={c.id} className='space-y-3 rounded-lg border p-5'>
            <div className='grid grid-cols-2 items-end gap-3 lg:grid-cols-[2fr_1fr_1fr_1fr_2fr]'>
              <div className='col-span-2 min-w-0 self-center font-medium break-words lg:col-span-1'>
                #{c.id} {c.name} {!c.enabled && t('Disabled')}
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
                    setValueAs: (v) =>
                      v === '' || v == null ? null : Number(v),
                  })}
                />
              </label>
              <label className='col-span-2 text-xs lg:col-span-1'>
                {t('Probe model')}
                <select
                  className={selectClass}
                  {...register(`rules.${i}.model`)}
                >
                  <option value=''>{t('Disabled')}</option>
                  {c.models.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className='flex flex-wrap items-center gap-3'>
              <label className='inline-flex gap-2 items-center text-sm font-medium'>
                <input type='checkbox' {...register(`rules.${i}.image`)} />
                {t('Image generation')}
              </label>
              {rules[i]?.image && (
                <small className='text-muted-foreground'>
                  {t(
                    'One paid image per idle interval. Uses total time and skips IQ checks.'
                  )}
                </small>
              )}
            </div>
            <div className='grid grid-cols-1 sm:grid-cols-3 gap-4'>
              <label className='text-xs space-y-1'>
                {t('Balance source')}
                <select
                  className={selectClass}
                  {...register(`rules.${i}.balance_source`)}
                >
                  <option value=''>{t('Disabled')}</option>
                  <option value='newapi'>New API · USD</option>
                  <option value='billing'>
                    New API · {t('Upstream units')}
                  </option>
                  <option value='sub2api'>Sub2API · USD</option>
                  <option value='change2pro'>Change2Pro · USD</option>
                  <option value='apikeyfan'>APIKEY.FAN · USD</option>
                </select>
              </label>
              {rules[i]?.balance_source && (
                <>
                  <label className='text-xs space-y-1'>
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
                    <span className='text-muted-foreground'>
                      {t('Balance')}
                    </span>{' '}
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
            {h && <ProbeHistory health={h} windowMinutes={policy.window} />}
          </section>
        )
      })}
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
        h?.balance_low ? 'text-destructive font-medium' : 'tabular-nums'
      }
    >
      {display}
      {h?.balance_low && <small className='block'>{t('Low balance')}</small>}
      {h?.balance_at ? (
        <small className='block text-muted-foreground'>
          {new Date(h.balance_at * 1000).toLocaleTimeString()}
        </small>
      ) : null}
    </span>
  )
}
