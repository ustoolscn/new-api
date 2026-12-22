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
import {
  useQuery,
  useQueryClient,
  keepPreviousData,
} from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  Brain,
  ExternalLink,
  Radio,
  SlidersHorizontal,
  Wallet,
} from 'lucide-react'
import { useState } from 'react'
import { useForm, type UseFormRegister } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogContent,
} from '@/components/ui/dialog'
import { FieldHelpTooltip } from '@/components/ui/field-help-tooltip'
import { Input } from '@/components/ui/input'
import { ChannelProbeConfigDialog } from '@/features/channels/components/dialogs/channel-probe-config-dialog'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { BalanceReading, type Health } from './balance-reading'
import { CacheRate } from './cache-rate'
import { alarm, ChannelRateSources, ProbeHistory } from './probe-history'
import { RouteUsageButton } from './route-usage'
import { schema, strategyDefaults, type Policy } from './strategy'
import { StrategyFields, StrategyTabs, selectClass } from './strategy-fields'
import { strategiesKey, useRouteStrategies } from './use-route-strategies'

export { BalanceReading, type Health }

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
  probe_configured?: boolean
  probe_model?: string
  probe_image?: boolean
  probe_interval?: number
  auto_recover?: boolean
  iq_enabled?: boolean
  iq_interval?: number
  iq_question?: string
  iq_keywords?: string
}

type Snapshot = {
  revision: string
  group_ratio: number
  channels: Member[]
  policy: Policy & {
    strategy_id?: number
    strategy_revision?: string
    strategy_name?: string
    strategy_is_default?: boolean
  }
  health?: Record<number, Health>
  overall?: Health
  model_health?: Record<number, Health>
  levels?: Record<number, number>
}

const url = '/api/channel/group-routing'

const BALANCE_SOURCE_LABELS: Record<string, string> = {
  newapi: 'New API · Token',
  billing: 'New API · Billing',
  sub2api: 'Sub2API',
  change2pro: 'Change2Pro',
  apikeyfan: 'APIKEY.FAN',
}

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
  if (!h || (!h.channel_users && !h.probes && !h.rate_total && !h.long_total)) {
    return <span className='text-muted-foreground'>{t('No data')}</span>
  }
  let ttftLabel = h.ttft == null ? 'TTFT' : t('Bucketed TTFT median')
  if (h.ttft_samples) {
    ttftLabel = `TTFT P50 · ${t('Requests')} ${h.ttft_samples}`
  }
  return (
    <div className='flex flex-wrap gap-x-4 gap-y-1 text-sm tabular-nums'>
      <ChannelRateSources health={h} />
      <CacheRate inline health={h} minutes={minutes} />
      <span>
        {h.rate_total == null
          ? t('Success rate (including probes)')
          : t('Short-term success rate')}{' '}
        <strong className={(h.short_bad ?? h.rate_bad) ? alarm : undefined}>
          {h.rate_total === 0 ? '—' : `${h.rate.toFixed(2)}%`}
        </strong>
        {!!h.rate_total && ` · ${h.rate_passed}/${h.rate_total}`}
      </span>
      {!!h.long_days && (
        <span>
          {t('Long-term success rate')}{' '}
          {t('{{days}} days', { days: h.long_days })}{' '}
          <strong className={h.long_bad ? alarm : undefined}>
            {h.long_total ? `${h.long_rate?.toFixed(2)}%` : '—'}
          </strong>
          {!!h.long_total && ` · ${h.long_passed}/${h.long_total}`}
          {!!h.long_probes && (
            <>
              {' '}
              ·{' '}
              {t('Including probes {{fraction}}', {
                fraction: `${h.long_probe_passed}/${h.long_probes}`,
              })}
            </>
          )}
        </span>
      )}
      {(h.ttft != null || h.total_ms == null) && (
        <span>
          {ttftLabel}{' '}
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
  const client = useQueryClient()
  const [{ channels: rawChannels, policy: rawPolicy, revision }] =
    useState(snapshot)
  const channels = Array.isArray(rawChannels) ? rawChannels : []
  const policy = (rawPolicy ?? { rules: [] }) as Snapshot['policy']
  const { overall, levels } = snapshot
  const [tab, setTab] = useState('strategy')
  const [channelIndex, setChannelIndex] = useState(0)
  const [probeDialogChannel, setProbeDialogChannel] = useState<{
    id: number
    name: string
  } | null>(null)
  const library = useRouteStrategies()
  // Preserve the initial editable revision while live health snapshots refresh.
  const [defaultValues] = useState(() => {
    const rules = new Map(policy.rules?.map((rule) => [rule.id, rule]))
    return {
      ...policy,
      ...strategyDefaults(policy),
      rules: channels.map((c) => channelDefaults(c, rules.get(c.id))),
    }
  })
  const form = useForm<Policy>({ resolver: zodResolver(schema), defaultValues })
  const {
    register,
    formState: { isSubmitting },
  } = form
  const items = library.data?.items ?? []
  const [strategyId, setStrategyId] = useState(policy.strategy_id ?? 0)
  const [strategyRevision, setStrategyRevision] = useState(
    policy.strategy_revision ?? ''
  )
  const selectedStrategy =
    items.find((item) => item.id === strategyId) ??
    items.find((item) => item.is_default)
  const effectiveStrategyId = selectedStrategy?.id ?? strategyId
  const effectiveStrategyRevision =
    strategyId === selectedStrategy?.id && strategyRevision
      ? strategyRevision
      : (selectedStrategy?.revision ?? strategyRevision)
  const displayStrategyName = (item: { is_default?: boolean; name?: string }) =>
    item.is_default ? t('Default strategy') : (item.name ?? '')
  function choose(id: number) {
    const item = items.find((entry) => entry.id === id)
    if (!item) return
    setStrategyId(item.id)
    setStrategyRevision(item.revision)
    form.reset({ ...form.getValues(), ...item.settings })
  }
  const needsAlertEmail = useAuthStore(
    (s) => s.auth.user?.role === ROLE.SUPER_ADMIN && s.auth.user.email === ''
  )
  const toggles = [
    ['enabled', t('Enabled')],
    ['auto', t('Automatic failover')],
    [
      'email',
      t(
        'Email the root administrator on failover or loss of all healthy channels'
      ),
    ],
  ] as const
  const [models] = useState(() =>
    [...new Set(channels.flatMap((c) => c.models ?? []))].sort()
  )
  const activeChannel = channels[channelIndex]
  const preview = Object.entries(levels ?? {}).sort((a, b) => b[1] - a[1])
  const save = form.handleSubmit(
    async (p) => {
      try {
        const { data } = await api.put(
          url,
          {
            ...p,
            strategy_id: effectiveStrategyId,
            strategy_revision: effectiveStrategyRevision,
          },
          { params: { group, revision, preserve_channel: true } }
        )
        if (!data.success) {
          toast.error(data.message || t('Failed'))
          return
        }
        await client.invalidateQueries({ queryKey: strategiesKey })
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
      } else if (Object.keys(errors).some((k) => k.startsWith('iq'))) {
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
      toast.error(t('Check values and try again.'))
    }
  )
  return (
    <>
      <form
        noValidate
        className='mx-auto max-w-6xl space-y-4 text-sm'
        onSubmit={(e) => {
          e.stopPropagation()
          void save(e)
        }}
      >
        <StrategyTabs
          tab={tab}
          setTab={setTab}
          channelCount={channels.length}
        />
        <StrategyFields
          form={form}
          tab={tab}
          readOnly
          selector={
            <div className='space-y-2 border-b pb-4'>
              <div className='flex flex-wrap items-end gap-3'>
                <label className='min-w-56 flex-1 space-y-1.5 text-sm font-medium sm:max-w-sm'>
                  <span className='inline-flex items-center gap-1.5'>
                    {t('Routing Strategy')}
                    <FieldHelpTooltip>
                      {t(
                        'Strategies are managed in the routing strategy library. Editing a strategy updates every group using it.'
                      )}
                    </FieldHelpTooltip>
                  </span>
                  <select
                    aria-label={t('Routing Strategy')}
                    className={selectClass}
                    value={effectiveStrategyId || ''}
                    onChange={(e) => choose(Number(e.target.value))}
                  >
                    {items.length > 0 ? (
                      items.map((item) => (
                        <option key={item.id} value={item.id}>
                          {displayStrategyName(item)}
                        </option>
                      ))
                    ) : (
                      <option value={effectiveStrategyId || ''}>
                        {displayStrategyName({
                          is_default: policy.strategy_is_default ?? true,
                          name: policy.strategy_name,
                        })}
                      </option>
                    )}
                  </select>
                </label>
                <Link
                  to='/smart-routing'
                  search={{
                    tab: 'strategies',
                    strategy: effectiveStrategyId || undefined,
                  }}
                  className='text-primary inline-flex h-9 items-center gap-1.5 text-sm font-medium hover:underline'
                >
                  {t('Edit in strategy library')}
                  <ExternalLink className='size-3.5' />
                </Link>
              </div>
              {library.isError && (
                <span className={alarm}>
                  {t('Routing strategy library')} · {t('Failed to load')}
                </span>
              )}
            </div>
          }
        >
          <div className='flex flex-wrap gap-4'>
            {toggles.map(([key, label]) => (
              <div key={key} className='flex items-center gap-1.5'>
                <label className='flex items-center gap-2'>
                  <input type='checkbox' {...register(key)} />
                  {label}
                </label>
                {key === 'email' && (
                  <FieldHelpTooltip>
                    {t(
                      'Only alert for a channel serving this model in this group. Send a message when a health issue causes a switch, or once per outage when no healthy channel remains.'
                    )}
                  </FieldHelpTooltip>
                )}
              </div>
            ))}
            {needsAlertEmail && (
              <Link to='/profile' className='text-primary underline'>
                {t(
                  'Bind an email address to your account to receive routing alerts.'
                )}
              </Link>
            )}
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
          {activeChannel && (
            <ChannelFields
              group={group}
              key={activeChannel.id}
              c={
                snapshot.channels.find(
                  (item) => item.id === activeChannel.id
                ) ?? activeChannel
              }
              i={channelIndex}
              register={register}
              snapshot={snapshot}
              onOpenProbeConfig={(ch) =>
                setProbeDialogChannel({ id: ch.id, name: ch.name })
              }
            />
          )}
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

      <ChannelProbeConfigDialog
        channelId={probeDialogChannel?.id ?? null}
        channelName={probeDialogChannel?.name}
        open={probeDialogChannel !== null}
        onOpenChange={(open) => {
          if (!open) setProbeDialogChannel(null)
        }}
      />
    </>
  )
}

function channelDefaults(c: Member, rule?: Policy['rules'][number]) {
  const savedModel = rule && c.models?.includes(rule.model) ? rule.model : ''
  return {
    id: c.id,
    cost: rule?.cost ?? c.cost ?? null,
    image: !!(c.probe_configured ? c.probe_image : rule?.image),
    balance_source: rule?.balance_source ?? c.balance_source ?? '',
    balance_currency: rule?.balance_currency || c.balance_currency || 'USD',
    balance_floor: rule?.balance_floor ?? c.balance_floor ?? 0,
    priority: rule?.priority ?? c.priority,
    weight: rule?.weight ?? c.weight,
    model: c.probe_configured && c.probe_model ? c.probe_model : savedModel,
  }
}

function ChannelFields({
  group,
  c,
  i,
  register,
  snapshot,
  onOpenProbeConfig,
  compact = false,
}: {
  group: string
  c: Member
  i: number
  register: UseFormRegister<Policy>
  snapshot: Snapshot
  onOpenProbeConfig: (channel: Member) => void
  compact?: boolean
}) {
  const { t } = useTranslation()
  const h = snapshot.health?.[c.id]
  const cost = c.cost ?? null
  const probeModel = c.probe_model || ''
  const probeImage = Boolean(c.probe_image)
  const probeInterval = c.probe_interval ?? 0
  const iqEnabled = Boolean(c.iq_enabled) && !probeImage && Boolean(probeModel)
  const iqInterval = c.iq_interval ?? 0
  const iqQuestion = (c.iq_question ?? '').trim()
  const balanceSourceLabel =
    BALANCE_SOURCE_LABELS[c.balance_source] || c.balance_source || ''

  return (
    <section key={c.id} className='bg-card space-y-4 rounded-xl border p-4'>
      <div className='flex min-w-0 flex-wrap items-center justify-between gap-2 font-semibold break-words'>
        <span>
          #{c.id} {c.name}{' '}
          {!c.enabled && (
            <Badge variant='secondary' className='ml-1 text-[11px] font-normal'>
              {t('Disabled')}
            </Badge>
          )}
        </span>
        {!compact && (
          <div>
            <RouteUsageButton channel={c} />
          </div>
        )}
      </div>

      {/* Group-scoped routing weights */}
      <div className='grid grid-cols-2 gap-3 sm:max-w-md'>
        <label className='space-y-1 text-xs'>
          <span className='flex h-4 items-center gap-1'>
            {t('Priority')}
            <FieldHelpTooltip>
              {t(
                'Higher priority wins. Equal priorities share traffic by weight.'
              )}
            </FieldHelpTooltip>
          </span>
          <Input
            type='number'
            required
            min={-1000000}
            max={1000000}
            {...register(`rules.${i}.priority`, { valueAsNumber: true })}
          />
        </label>
        <label className='space-y-1 text-xs'>
          <span className='flex h-4 items-center'>{t('Weight')}</span>
          <Input
            type='number'
            required
            min={0}
            max={1000000}
            {...register(`rules.${i}.weight`, { valueAsNumber: true })}
          />
        </label>
      </div>

      {/* Read-only summary of channel-owned collection settings */}
      <div className='bg-muted/30 space-y-2.5 rounded-lg border p-3'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div className='flex items-center gap-1.5 text-xs font-semibold'>
            <Radio className='text-primary size-3.5' />
            <span>{t('Channel collection settings')}</span>
            <FieldHelpTooltip>
              {t(
                'Cost, balance monitoring, active probe schedule, and IQ test prompt are configured once on the channel and shared across all groups.'
              )}
            </FieldHelpTooltip>
          </div>
          <Button
            type='button'
            size='sm'
            variant='outline'
            className='h-7 gap-1.5 px-2.5 text-xs'
            onClick={() => onOpenProbeConfig(c)}
          >
            <SlidersHorizontal className='size-3.5' />
            {t('Configure channel probe')}
          </Button>
        </div>

        <div className='grid grid-cols-2 gap-2.5 text-xs lg:grid-cols-4'>
          <div className='bg-background/80 space-y-0.5 rounded-md border px-2.5 py-2'>
            <div className='text-muted-foreground'>{t('Cost multiplier')}</div>
            <div className='font-mono font-semibold tabular-nums'>
              {cost != null ? `×${cost}` : '—'}
            </div>
          </div>

          <div className='bg-background/80 space-y-0.5 rounded-md border px-2.5 py-2'>
            <div className='text-muted-foreground flex items-center gap-1'>
              <span>{t('Active probe')}</span>
              {probeImage && (
                <Badge
                  variant='secondary'
                  className='h-4 px-1 text-[10px] font-normal'
                >
                  {t('Image')}
                </Badge>
              )}
            </div>
            {probeModel ? (
              <>
                <div
                  className='truncate font-mono font-medium'
                  title={probeModel}
                >
                  {probeModel}
                </div>
                <div className='text-muted-foreground tabular-nums'>
                  {probeInterval > 0
                    ? `${probeInterval} ${t('minutes')}`
                    : t('Passive only')}
                </div>
              </>
            ) : (
              <div className='text-muted-foreground'>{t('Passive only')}</div>
            )}
          </div>

          <div className='bg-background/80 space-y-0.5 rounded-md border px-2.5 py-2'>
            <div className='text-muted-foreground flex items-center gap-1'>
              <Brain className='size-3' />
              <span>{t('IQ checks')}</span>
            </div>
            {iqEnabled ? (
              <>
                <div className='font-medium text-emerald-600 tabular-nums dark:text-emerald-400'>
                  {t('Enabled')} · {iqInterval} {t('minutes')}
                </div>
                {iqQuestion && (
                  <div
                    className='text-muted-foreground truncate'
                    title={iqQuestion}
                  >
                    {iqQuestion}
                  </div>
                )}
              </>
            ) : (
              <div className='text-muted-foreground'>{t('Disabled')}</div>
            )}
          </div>

          <div className='bg-background/80 space-y-0.5 rounded-md border px-2.5 py-2'>
            <div className='text-muted-foreground flex items-center gap-1'>
              <Wallet className='size-3' />
              <span>{t('Balance')}</span>
            </div>
            {balanceSourceLabel ? (
              <>
                <div className='font-medium'>
                  <BalanceReading health={h} />
                </div>
                <div className='text-muted-foreground truncate tabular-nums'>
                  {balanceSourceLabel} · ≥ {c.balance_floor ?? 0} USD
                </div>
              </>
            ) : (
              <div className='text-muted-foreground'>{t('Disabled')}</div>
            )}
          </div>
        </div>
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
  const [probeDialogOpen, setProbeDialogOpen] = useState(false)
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
    <>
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
                'Adjust priority and weight for this group. Probe schedules, IQ prompts, cost, and balance are managed per channel.'
              )}
            </DialogDescription>
          </DialogHeader>
          {query.data && c ? (
            <ChannelForm
              group={group}
              c={c}
              snapshot={query.data}
              onOpenProbeConfig={() => setProbeDialogOpen(true)}
              close={close}
            />
          ) : (
            fallback
          )}
        </DialogContent>
      </Dialog>

      <ChannelProbeConfigDialog
        channelId={id}
        channelName={c?.name || channel.name}
        open={probeDialogOpen}
        onOpenChange={(open) => {
          setProbeDialogOpen(open)
          if (!open) {
            void query.refetch()
          }
        }}
      />
    </>
  )
}

function ChannelForm({
  c,
  group,
  snapshot,
  onOpenProbeConfig,
  close,
}: {
  c: Member
  group: string
  snapshot: Snapshot
  onOpenProbeConfig: () => void
  close: (saved: boolean) => void
}) {
  const { t } = useTranslation()
  const [initial] = useState(snapshot)
  const [defaultValues] = useState(() => ({
    rules: [
      channelDefaults(
        c,
        initial.policy.rules?.find((rule) => rule.id === c.id)
      ),
    ],
  }))
  const form = useForm<Policy>({ defaultValues })
  const save = form.handleSubmit(async ({ rules }) => {
    try {
      const { data } = await api.put(
        url,
        { rule: rules[0], revision: initial.revision },
        { params: { group, channel_id: c.id, preserve_channel: true } }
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
        register={form.register}
        snapshot={snapshot}
        onOpenProbeConfig={onOpenProbeConfig}
        compact
      />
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
