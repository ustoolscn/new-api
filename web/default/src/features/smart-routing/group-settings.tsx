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
import { useForm, type UseFormRegister } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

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

import { CacheRate } from './cache-rate'
import { alarm, ProbeHistory, type Check } from './probe-history'
import { RouteUsageButton } from './route-usage'
import {
  schema,
  strategy,
  balancedStrategy,
  strategyDefaults,
  groupCopy,
  sameStrategy,
  type Policy,
  type Preset,
  type SharedStrategy,
} from './strategy'
import { StrategyFields, StrategyTabs, selectClass } from './strategy-fields'
import { useDefaultQuestion, useRouteStrategies } from './use-route-strategies'

type Member = {
  balance_source: Policy['rules'][number]['balance_source']
  balance_currency: Policy['rules'][number]['balance_currency'] | ''
  balance_floor: number
  cost?: number | null
  id: number
  name: string
  models: string[]
  enabled: boolean
  priority: number
  weight: number
}
export type Health = {
  cache_hit_rate?: number | null
  cache_p10?: { input: number; read: number }
  ttft_samples?: number
  cache_samples?: number
  cache_ignored?: number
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
  recovery_pending?: boolean
  recovery_required?: number
  pending_models?: Record<string, number>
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
  channel_users: number
  users: number
  probes: number
  total_ms: number | null
  ttft: number | null
  rate: number
  balance: number | null
  balance_raw?: number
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
  model_health?: Record<number, Health>
  levels?: Record<number, number>
}
const url = '/api/channel/group-routing'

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

function Metrics({ health: h, minutes }: { health?: Health; minutes: number }) {
  const { t } = useTranslation()
  if (!h || (!h.channel_users && !h.probes)) {
    return <span className='text-muted-foreground'>{t('No data')}</span>
  }
  return (
    <div className='flex flex-wrap gap-x-4 gap-y-1 text-sm tabular-nums'>
      <span>
        {t('Requests')} {h.users} · {t('Channel requests')} {h.channel_users}
      </span>
      <span>
        {t('Probes')} {h.probes}
      </span>
      <CacheRate inline health={h} minutes={minutes} />
      <span>
        {t('Success rate')}{' '}
        <strong className={h.rate_bad ? alarm : undefined}>
          {h.rate.toFixed(2)}%
        </strong>
      </span>
      {(h.ttft != null || h.total_ms == null) && (
        <span>
          {h.ttft_samples
            ? `TTFT P50 · ${t('Requests')} ${h.ttft_samples}`
            : h.ttft == null
              ? 'TTFT'
              : t('Bucketed TTFT median')}{' '}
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
      {h.recovery_pending ? (
        <strong className='text-amber-600'>
          {t('Awaiting recovery')} {h.recovery_count}/{h.recovery_required}
        </strong>
      ) : (
        h.bad && <strong className='text-destructive'>{t('Warning')}</strong>
      )}{' '}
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
  const library = useRouteStrategies()
  const defaultQuestion = useDefaultQuestion()
  const form = useForm<Policy>({
    resolver: zodResolver(schema),
    defaultValues: {
      ...policy,
      ...strategyDefaults(policy, defaultQuestion),
      ...(!policy.rules?.length ? balancedStrategy() : {}),
      rules: channels.map((c) => channelDefaults(c, policy)),
    },
  })
  const {
    register,
    formState: { isSubmitting },
  } = form
  const [presets, setPresets] = useState<Preset[]>(() =>
    (policy.presets ?? []).map((p) => ({
      ...p,
      settings: strategyDefaults(p.settings, defaultQuestion),
    }))
  )
  const [imported, setImported] = useState<SharedStrategy>()
  const [selected, setSelected] = useState(policy.active_preset ?? '')
  const [name, setName] = useState('')
  const localKey = selected ? `local:${selected}` : ''
  const chosen = imported
    ? groupCopy(imported, presets)
    : presets.find((p) => p.name === selected)
  const current = strategy.safeParse(form.watch())
  const matches =
    chosen && current.success && sameStrategy(current.data, chosen.settings)
  function choose(value: string) {
    const shared = library.data?.items.find(
      (item) => `shared:${item.id}` === value
    )
    const local = presets.find((item) => `local:${item.name}` === value)
    const preset = shared ?? local
    if (preset) form.reset({ ...form.getValues(), ...preset.settings })
    setImported(shared)
    setSelected(local?.name ?? '')
    setName('')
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
    const item = { name: key, settings: current.data, local: true }
    setPresets(
      update
        ? presets.map((p) => (p.name === key ? item : p))
        : [...presets, item]
    )
    setImported(undefined)
    setSelected(key)
    setName('')
  }
  const rules = form.watch('rules')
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
        const active =
          chosen && matches && p.iq === chosen.settings.iq ? chosen.name : ''
        const saved =
          imported && active && chosen && !presets.includes(chosen)
            ? [...presets.filter((item) => item.name !== chosen.name), chosen]
            : presets
        const { data } = await api.put(
          url,
          { ...p, presets: saved, active_preset: active },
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
      } else if (
        errors.cost_band_percent ||
        errors.rank_order ||
        errors.parallel_limit
      ) {
        setTab('strategy')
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
      <StrategyTabs tab={tab} setTab={setTab} channelCount={channels.length} />
      <StrategyFields
        form={form}
        tab={tab}
        selector={
          <label className='space-y-1.5 text-sm font-medium'>
            {t('Saved strategies')}
            <select
              aria-label={t('Saved strategies')}
              className={selectClass}
              value={imported ? `shared:${imported.id}` : localKey}
              onChange={(e) => choose(e.target.value)}
            >
              <option value=''>{t('Custom')}</option>
              {!!library.data?.items.length && (
                <optgroup label={t('Routing strategy library')}>
                  {library.data.items.map((item) => (
                    <option key={item.id} value={`shared:${item.id}`}>
                      {item.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {!!presets.length && (
                <optgroup label={t('This group')}>
                  {presets.map((p) => (
                    <option key={p.name} value={`local:${p.name}`}>
                      {p.name}
                      {p.strategy_id
                        ? ' · ' + t('Routing strategy library')
                        : ''}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
        }
      >
        <div className='space-y-2 border-b pb-4'>
          {library.isError && (
            <span className={alarm}>
              {t('Routing strategy library')} · {t('Failed to load')}
            </span>
          )}
          {imported ? (
            <p className='text-muted-foreground text-xs'>
              {matches
                ? t(
                    'Saving this group links it to “{{name}}”. Future changes sync automatically.',
                    { name: imported.name }
                  )
                : t('Changes will be saved as custom settings.')}
            </p>
          ) : (
            <>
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
                    {chosen.strategy_id ? (
                      <a
                        className='text-primary text-xs hover:underline'
                        href='/smart-routing?tab=strategies'
                      >
                        {t('Routing strategy library')} ·{' '}
                        {library.data?.items.find(
                          (item) => item.id === chosen.strategy_id
                        )?.name ?? chosen.name}{' '}
                        ↗
                      </a>
                    ) : (
                      <>
                        <Button
                          type='button'
                          variant='outline'
                          disabled={!name.trim() || name.trim() === selected}
                          onClick={() => {
                            const key = name.trim()
                            if (presets.some((p) => p.name === key)) {
                              toast.error(t('Choose a unique strategy name'))
                              return
                            }
                            setPresets(
                              presets.map((p) =>
                                p === chosen
                                  ? { ...p, name: key, local: true }
                                  : p
                              )
                            )
                            setSelected(key)
                            setName('')
                          }}
                        >
                          {t('Rename')}
                        </Button>
                        <Button
                          type='button'
                          variant='outline'
                          disabled={!!matches}
                          onClick={() => capture(true)}
                        >
                          {t('Update strategy')}
                        </Button>
                      </>
                    )}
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
                  {chosen.strategy_id
                    ? t('Changes will be saved as custom settings.')
                    : t(
                        'Edited settings will be saved as custom unless you update the strategy.'
                      )}
                </p>
              )}
            </>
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
      </StrategyFields>
      <div hidden={tab !== 'preview'} className='space-y-4'>
        <h3 className='font-semibold'>
          {t('Channels')} · {channels.length}{' '}
          <span className='text-muted-foreground ml-3 font-normal'>
            {t('Group Ratio')} ×{snapshot.group_ratio}
          </span>
        </h3>
        <div className='bg-muted space-y-3 rounded-lg p-3'>
          <Metrics health={overall} minutes={snapshot.policy.window} />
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
                    <div
                      key={id}
                      className='bg-background w-full rounded border p-2'
                    >
                      <strong>
                        #{id} · {level}
                      </strong>
                      <Metrics
                        health={snapshot.model_health?.[Number(id)]}
                        minutes={snapshot.policy.window}
                      />
                    </div>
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
                'Skip a probe if any group used this channel during the last interval.'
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
      <div className='bg-background bottom-0 flex items-center justify-end gap-2 border-t py-3 sm:sticky'>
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
    cost: rule?.cost ?? c.cost ?? null,
    image: !!rule?.image,
    balance_source: rule?.balance_source ?? c.balance_source ?? '',
    balance_currency: rule?.balance_currency || c.balance_currency || 'USD',
    balance_floor: rule?.balance_floor ?? c.balance_floor ?? 0,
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
  const savedRule = channelDefaults(
    snapshot.channels.find((item) => item.id === c.id) ?? c,
    snapshot.policy
  )
  const preview =
    rule?.balance_currency !== savedRule.balance_currency ||
    rule?.balance_floor !== savedRule.balance_floor
  let balance =
    savedRule.balance_source === rule?.balance_source ? h : undefined
  if (
    preview &&
    balance?.balance_raw != null &&
    balance.balance_unit !== 'unlimited'
  ) {
    const amount =
      rule.balance_currency === 'CNY'
        ? balance.balance_raw / 7
        : balance.balance_raw
    balance = {
      ...balance,
      balance: amount,
      balance_low: amount <= 0 || amount < rule.balance_floor,
    }
  }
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
          {t('Cost multiplier (all groups)')}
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
      {!compact && (
        <p className='text-muted-foreground text-xs'>
          {t(
            'Cost and balance settings apply to every group using this channel.'
          )}
        </p>
      )}
      <div className='grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4'>
        <label className='space-y-1 text-xs'>
          {t('Balance source')}
          <select
            className={selectClass}
            {...register(`rules.${i}.balance_source`)}
          >
            <option value=''>{t('Disabled')}</option>
            <option value='newapi'>New API · Token</option>
            <option value='billing'>New API · Billing</option>
            <option value='sub2api'>Sub2API</option>
            <option value='change2pro'>Change2Pro</option>
            <option value='apikeyfan'>APIKEY.FAN</option>
          </select>
        </label>
        {rule?.balance_source && (
          <>
            <label className='space-y-1 text-xs'>
              {t('Upstream currency')}
              <select
                aria-label={t('Upstream currency')}
                className={selectClass}
                {...register(`rules.${i}.balance_currency`)}
              >
                <option value='USD'>{t('US dollar')} (USD)</option>
                <option value='CNY'>{t('Chinese yuan')} (CNY)</option>
              </select>
              {rule.balance_currency === 'CNY' && (
                <small className='text-muted-foreground block'>
                  7 CNY = 1 USD
                </small>
              )}
            </label>
            <label className='space-y-1 text-xs'>
              {t('Low balance threshold')} (USD)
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
                {t('Balance')} {preview && t('Preview')}
              </span>{' '}
              <BalanceReading health={balance} />
            </div>
          </>
        )}
      </div>
      <div className='flex flex-wrap justify-between gap-2'>
        <Metrics health={h} minutes={snapshot.policy.window} />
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
            {t(
              'Cost and balance settings apply to every group using this channel.'
            )}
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
