/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Activity,
  BookmarkPlus,
  BookOpen,
  Brain,
  CheckCircle2,
  Copy,
  FlaskConical,
  Loader2,
  Play,
  Radio,
  Wallet,
  XCircle,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { FieldHelpTooltip } from '@/components/ui/field-help-tooltip'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import {
  BalanceReading,
  type Health,
} from '@/features/smart-routing/balance-reading'
import { getGroups } from '@/features/users/api'
import { hasPermission } from '@/lib/admin-permissions'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import {
  IQ_QUESTION_BANK_QUERY_KEY,
  IQQuestionBankDialog,
  type IQQuestionItem,
} from './iq-question-bank-dialog'

type ChannelProbeGroupBinding = {
  group: string
  auto: boolean
  managed: boolean
  strategy_name?: string
  users: number
}

export type ChannelProbeSnapshot = {
  channel_id: number
  channel_type?: number
  claude_code_mimic?: boolean
  claude_code_cli_version?: string
  claude_code_profile_source?: string
  name: string
  enabled: boolean
  models: string[]
  groups: string[]
  cost: number | null
  probe_model: string
  probe_image: boolean
  probe_interval?: number
  auto_recover?: boolean
  iq_enabled?: boolean
  iq_interval?: number
  iq_question?: string
  iq_keywords?: string
  balance_source: string
  balance_currency: string
  balance_floor: number
  health?: Health
  bindings: ChannelProbeGroupBinding[]
}

type IQTestResponse = {
  passed: boolean
  verdict: string
  reply: string
  matched_keyword?: string
  matched_keywords: string[]
  missing_keywords: string[]
  keywords: string[]
  channel_id: number
  channel_name: string
  group: string
  model: string
  ttft_ms: number
  duration_ms: number
  error?: string
}

type BalanceTestResult =
  | {
      available: true
      unit: string
      amount: number
      currency: string
      amount_usd: number
    }
  | { available: false; reason: string; http_status?: number }

function BalanceTestFeedback({ result }: { result: BalanceTestResult }) {
  const { t } = useTranslation()
  if (result.available) {
    const format = (value: number) =>
      value.toLocaleString(undefined, { maximumFractionDigits: 6 })
    return (
      <div
        role='status'
        className='flex flex-wrap items-center gap-1.5 text-xs text-emerald-700 tabular-nums dark:text-emerald-400'
      >
        <CheckCircle2 className='size-3.5' />
        <span>{t('Test balance')}</span>
        {result.unit === 'unlimited' ? (
          <strong>{t('Unlimited')}</strong>
        ) : (
          <>
            <strong>
              {format(result.amount)}{' '}
              {result.unit === 'CNY' ? 'CNY' : result.currency}
            </strong>
            {result.currency !== 'USD' && (
              <span>≈ {format(result.amount_usd)} USD</span>
            )}
            {result.unit === 'CNY' && result.currency !== 'CNY' && (
              <span className='text-amber-700 dark:text-amber-400'>
                {t('The upstream reports CNY. Check the selected currency.')}
              </span>
            )}
          </>
        )}
      </div>
    )
  }
  let message = t('No balance returned. Check the selected balance source.')
  switch (result.reason) {
    case 'http':
      message =
        result.http_status === 401 || result.http_status === 403
          ? t(
              'Access denied (HTTP {{status}}). Check the API key and its permissions.',
              { status: result.http_status }
            )
          : t('Balance endpoint returned HTTP {{status}}.', {
              status: result.http_status,
            })
      break
    case 'endpoint':
      message = t('This balance source does not support the channel URL.')
      break
    case 'currency':
      message = t('Unsupported or inconsistent balance currency.')
      break
    case 'inactive':
    case 'key':
      message = t('No active API key for this channel.')
      break
    case 'timeout':
      message = t('The balance request timed out.')
      break
    case 'network':
      message = t('Connection failed')
      break
    case 'format':
      message = t('The response does not match this balance source.')
      break
    case 'busy':
      message = t('Balance checks are busy. Try again shortly.')
      break
    case 'request':
      message = t('Request failed')
      break
  }
  return (
    <div
      role='alert'
      className='text-destructive flex items-center gap-1.5 text-xs'
    >
      <XCircle className='size-3.5 shrink-0' />
      <span>
        {t('Test failed')} · {message}
      </span>
    </div>
  )
}

const BALANCE_SOURCES = [
  { value: '', labelKey: 'Disabled' },
  { value: 'newapi', labelKey: 'New API · Token' },
  { value: 'billing', labelKey: 'Billing · API Key' },
  { value: 'sub2api', labelKey: 'Sub2API · API Key' },
  { value: 'change2pro', labelKey: 'Change2Pro · API Key' },
  { value: 'apikeyfan', labelKey: 'APIKEY.FAN · API Key' },
] as const

const PROBE_INTERVAL_PRESETS = [0, 1, 5, 15, 60] as const
const IQ_INTERVAL_PRESETS = [1, 5, 15, 30, 60] as const

function normalizeBalanceSource(raw: string | undefined): string {
  if (!raw) return ''
  if (raw === 'api') return 'newapi'
  if (raw === 'apikey_fan') return 'apikeyfan'
  return raw
}

export function ChannelProbeConfigDialog({
  channelId,
  channelName,
  open,
  onOpenChange,
}: {
  channelId: number | null
  channelName?: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  const [probeModel, setProbeModel] = useState('')
  const [probeImage, setProbeImage] = useState(false)
  const [probeIntervalText, setProbeIntervalText] = useState('5')
  const [autoRecover, setAutoRecover] = useState(false)

  const [iqEnabled, setIqEnabled] = useState(false)
  const [iqIntervalText, setIqIntervalText] = useState('15')
  const [iqQuestion, setIqQuestion] = useState('')
  const [iqKeywords, setIqKeywords] = useState('')

  const [costText, setCostText] = useState('')
  const [balanceSource, setBalanceSource] = useState('')
  const [balanceCurrency, setBalanceCurrency] = useState('USD')
  const [balanceFloorText, setBalanceFloorText] = useState('0')

  const canTestBalance = useAuthStore((s) =>
    hasPermission(s.auth.user, 'channel', 'operate')
  )
  const {
    mutate: testBalance,
    reset: clearBalanceTest,
    data: balanceTest,
    isPending: testingBalance,
    isError: balanceTestFailed,
  } = useMutation({
    mutationFn: async () => {
      const { data } = await api.post<{
        success: boolean
        data?: BalanceTestResult
      }>(
        `/api/channel/${channelId}/probe-settings/test-balance`,
        { balance_source: balanceSource, balance_currency: balanceCurrency },
        { skipBusinessError: true, skipErrorHandler: true }
      )
      if (!data.success || !data.data) throw new Error(t('Request failed'))
      return data.data
    },
    retry: false,
  })

  // Detach the previous mutation, including an in-flight response, whenever
  // the preview would refer to a different channel or draft.
  useEffect(() => {
    clearBalanceTest()
  }, [open, channelId, balanceSource, balanceCurrency, clearBalanceTest])

  // Question bank & inline live test state
  const [bankDialogOpen, setBankDialogOpen] = useState(false)
  const [selectedBankId, setSelectedBankId] = useState<string>('')
  const [saveTitleOpen, setSaveTitleOpen] = useState(false)
  const [newBankTitle, setNewBankTitle] = useState('')

  const [testerOpen, setTesterOpen] = useState(false)
  const [testTargetMode, setTestTargetMode] = useState<'channel' | 'group'>(
    'channel'
  )
  const [testGroup, setTestGroup] = useState('')
  const [testModel, setTestModel] = useState('')
  const [testResult, setTestResult] = useState<IQTestResponse | null>(null)

  const query = useQuery({
    queryKey: ['channel-probe-settings', channelId],
    enabled: open && Boolean(channelId),
    queryFn: async () => {
      const { data } = await api.get<{
        success: boolean
        message?: string
        data: ChannelProbeSnapshot
      }>(`/api/channel/${channelId}/probe-settings`)
      if (!data.success) {
        throw new Error(data.message || t('Failed to load'))
      }
      return data.data
    },
    staleTime: 0,
  })

  const questionBankQuery = useQuery({
    queryKey: IQ_QUESTION_BANK_QUERY_KEY,
    enabled: open,
    staleTime: 60_000,
    queryFn: async () => {
      const { data } = await api.get<{
        success: boolean
        data?: { items: IQQuestionItem[] }
      }>('/api/channel/iq-questions')
      return data.data?.items ?? []
    },
  })

  const groupsQuery = useQuery({
    queryKey: ['channel-iq-test-groups'],
    enabled: open && testerOpen,
    staleTime: 60_000,
    queryFn: async () => {
      const res = await getGroups()
      return Array.isArray(res.data) ? res.data.filter(Boolean) : []
    },
  })

  const allModelsQuery = useQuery({
    queryKey: ['channel-iq-test-all-models'],
    enabled: open && testerOpen && testTargetMode === 'group',
    staleTime: 60_000,
    queryFn: async () => {
      const { data } = await api.get<{
        success: boolean
        data?: string[]
      }>('/api/channel/models_enabled')
      return Array.isArray(data.data) ? data.data.filter(Boolean) : []
    },
  })

  const questionBank = useMemo(
    () => questionBankQuery.data ?? [],
    [questionBankQuery.data]
  )

  useEffect(() => {
    const d = query.data
    if (!d) return
    setProbeModel(d.probe_model || '')
    setProbeImage(Boolean(d.probe_image))
    setProbeIntervalText(String(d.probe_interval ?? 0))
    setAutoRecover(Boolean(d.auto_recover))
    setIqEnabled(Boolean(d.iq_enabled))
    setIqIntervalText(
      String(d.iq_interval && d.iq_interval > 0 ? d.iq_interval : 15)
    )
    setIqQuestion(d.iq_question || '')
    setIqKeywords(d.iq_keywords || '')
    setCostText(d.cost != null ? String(d.cost) : '')
    setBalanceSource(normalizeBalanceSource(d.balance_source))
    setBalanceCurrency(d.balance_currency || 'USD')
    setBalanceFloorText(String(d.balance_floor ?? 0))
    setTestTargetMode('channel')
    setTestGroup(d.groups?.[0] || 'default')
    setTestModel(d.probe_model || d.models?.[0] || '')
    setTestResult(null)
    setSelectedBankId('')
    setSaveTitleOpen(false)
    setNewBankTitle('')
  }, [query.data])

  // Keep matched bank selection in sync if user edits or opens dialog
  useEffect(() => {
    if (!iqQuestion.trim()) {
      setSelectedBankId('')
      return
    }
    const matched = questionBank.find(
      (item) =>
        item.question.trim() === iqQuestion.trim() &&
        item.keywords.trim() === iqKeywords.trim()
    )
    setSelectedBankId(matched?.id ?? '')
  }, [iqKeywords, iqQuestion, questionBank])

  const selectableTestModels = useMemo(() => {
    const base =
      testTargetMode === 'group' && allModelsQuery.data?.length
        ? allModelsQuery.data
        : (query.data?.models ?? [])
    const set = new Set<string>(base)
    if (testModel) set.add(testModel)
    return [...set]
  }, [allModelsQuery.data, query.data?.models, testModel, testTargetMode])

  const selectableGroups = useMemo(() => {
    const set = new Set<string>([
      ...(query.data?.groups ?? []),
      ...(groupsQuery.data ?? []),
    ])
    if (testGroup) set.add(testGroup)
    return [...set]
  }, [groupsQuery.data, query.data?.groups, testGroup])

  const saveToBankMutation = useMutation({
    mutationFn: async (title: string) => {
      const q = iqQuestion.trim()
      const kw = iqKeywords.trim()
      if (!q || !kw) {
        throw new Error(
          t('Enter both question and keywords before saving to bank')
        )
      }
      const nextItem: IQQuestionItem = {
        id: `custom_${Date.now()}`,
        title: title.trim() || q.slice(0, 18),
        category: t('Custom'),
        question: q,
        keywords: kw,
      }
      const nextList = [...questionBank, nextItem]
      const { data } = await api.put<{
        success: boolean
        message?: string
        data?: { items: IQQuestionItem[] }
      }>('/api/channel/iq-questions', { items: nextList })
      if (!data.success) {
        throw new Error(data.message || t('Operation failed'))
      }
      return data.data?.items ?? nextList
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(IQ_QUESTION_BANK_QUERY_KEY, saved)
      setSaveTitleOpen(false)
      setNewBankTitle('')
      toast.success(t('Saved to question bank'))
    },
    onError: (err: Error) => {
      toast.error(err.message || t('Operation failed'))
    },
  })

  const runTestMutation = useMutation({
    mutationFn: async () => {
      const q = iqQuestion.trim()
      if (!q) {
        throw new Error(t('Question prompt is required'))
      }
      const m = testModel.trim()
      if (!m) {
        throw new Error(t('Please select a model to test'))
      }
      const payload =
        testTargetMode === 'channel'
          ? {
              channel_id: channelId,
              model: m,
              question: q,
              keywords: iqKeywords.trim(),
            }
          : {
              group: testGroup || 'default',
              model: m,
              question: q,
              keywords: iqKeywords.trim(),
            }
      const { data } = await api.post<{
        success: boolean
        message?: string
        data?: IQTestResponse
      }>('/api/channel/iq-probe/test', payload)
      if (!data.success || !data.data) {
        throw new Error(data.message || t('Test failed'))
      }
      return data.data
    },
    onSuccess: (res) => {
      setTestResult(res)
    },
    onError: (err: Error) => {
      toast.error(err.message || t('Test failed'))
    },
  })

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!channelId) return
      const trimmedCost = costText.trim()
      const parsedCost =
        trimmedCost === '' ? null : Number.parseFloat(trimmedCost)
      if (
        parsedCost !== null &&
        (!Number.isFinite(parsedCost) || parsedCost < 0)
      ) {
        throw new Error(t('Cost must be a non-negative number'))
      }
      const parsedFloor = Number.parseFloat(balanceFloorText.trim() || '0')
      if (!Number.isFinite(parsedFloor) || parsedFloor < 0) {
        throw new Error(t('Balance floor must be a non-negative number'))
      }
      const parsedProbeInterval = Number.parseInt(
        probeIntervalText.trim() || '0',
        10
      )
      if (
        !Number.isFinite(parsedProbeInterval) ||
        parsedProbeInterval < 0 ||
        parsedProbeInterval > 1440
      ) {
        throw new Error(t('Probe interval must be between 0 and 1440 minutes'))
      }
      const parsedIqInterval = Number.parseInt(iqIntervalText.trim() || '1', 10)
      if (
        iqEnabled &&
        !probeImage &&
        (!Number.isFinite(parsedIqInterval) ||
          parsedIqInterval < 1 ||
          parsedIqInterval > 1440)
      ) {
        throw new Error(t('IQ interval must be between 1 and 1440 minutes'))
      }
      if (iqEnabled && !probeImage) {
        if (
          !iqQuestion.trim() ||
          !iqKeywords.split(/[,，\n]/).some((w) => w.trim())
        ) {
          throw new Error(t('Enter a question and at least one keyword.'))
        }
      }
      const { data } = await api.put<{ success: boolean; message?: string }>(
        `/api/channel/${channelId}/probe-settings`,
        {
          cost: parsedCost,
          probe_model: probeModel,
          probe_image: probeImage,
          probe_interval: parsedProbeInterval,
          auto_recover: autoRecover,
          iq_enabled: iqEnabled && !probeImage,
          iq_interval:
            Number.isFinite(parsedIqInterval) && parsedIqInterval > 0
              ? parsedIqInterval
              : 1,
          iq_question: iqQuestion.trim(),
          iq_keywords: iqKeywords.trim(),
          balance_source: balanceSource,
          balance_currency: balanceCurrency || 'USD',
          balance_floor: parsedFloor,
        }
      )
      if (!data.success) {
        throw new Error(data.message || t('Operation failed'))
      }
    },
    onSuccess: async () => {
      toast.success(t('Channel probe & monitoring settings saved'))
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['route-overview'] }),
        queryClient.invalidateQueries({
          queryKey: ['channel-probe-settings', channelId],
        }),
        queryClient.invalidateQueries({ queryKey: ['group-routing'] }),
        queryClient.invalidateQueries({ queryKey: ['route-channel-editor'] }),
      ])
      onOpenChange(false)
    },
    onError: (err: Error) => {
      toast.error(err.message || t('Operation failed'))
    },
  })

  const applyBankItem = (item: IQQuestionItem) => {
    setSelectedBankId(item.id)
    setIqQuestion(item.question)
    setIqKeywords(item.keywords)
  }

  const snapshot = query.data
  const health = snapshot?.health
  const ratePct =
    health && (health.channel_users + health.probes > 0 || health.rate > 0)
      ? Math.round(health.rate * 1000) / 10
      : null

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className='sm:max-w-[720px]'>
          <DialogHeader>
            <DialogTitle className='flex flex-wrap items-center gap-x-2 gap-y-1 pr-7'>
              <span>{t('Channel Probe, IQ & Cost Settings')}</span>
              {channelId ? (
                <span className='text-muted-foreground order-last w-full truncate font-mono text-sm font-normal sm:order-none sm:w-auto sm:max-w-[48%]'>
                  #{channelId} {snapshot?.name || channelName || ''}
                </span>
              ) : null}
              <FieldHelpTooltip>
                {t(
                  'Configure cost, balance polling, active health probe interval, and IQ checks once per channel. Group smart routing consumes this shared output automatically.'
                )}
              </FieldHelpTooltip>
            </DialogTitle>
          </DialogHeader>

          {query.isLoading && (
            <div className='text-muted-foreground flex items-center justify-center gap-2 py-10 text-sm'>
              <Loader2 className='size-4 animate-spin' />
              <span>{t('Loading')}</span>
            </div>
          )}
          {query.isError && (
            <div className='text-destructive py-8 text-center text-sm'>
              {(query.error as Error)?.message || t('Failed to load')}
            </div>
          )}
          {query.isSuccess && snapshot && (
            <div className='max-h-[72vh] space-y-3 overflow-y-auto pr-1'>
              {/* 0. Shared health readout */}
              <div className='border-border/70 bg-muted/25 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2 text-xs'>
                <div className='flex items-center gap-1.5 font-semibold'>
                  <Activity className='text-primary size-3.5' />
                  <span>{t('Unified Channel Health Output')}</span>
                </div>
                <div className='flex flex-wrap items-center gap-3 tabular-nums'>
                  <span>
                    {t('Success rate')}:{' '}
                    <strong className='font-mono'>
                      {ratePct != null ? `${ratePct}%` : '—'}
                    </strong>
                  </span>
                  <span>
                    TTFT:{' '}
                    <strong className='font-mono'>
                      {health?.ttft != null
                        ? `${Math.round(health.ttft)} ms`
                        : '—'}
                    </strong>
                  </span>
                  <span>
                    {t('Samples')}:{' '}
                    <strong className='font-mono'>
                      {health?.channel_users ?? 0} + {health?.probes ?? 0}
                    </strong>
                  </span>
                </div>
              </div>

              {/* 1. Channel Cost & Upstream Balance */}
              <div className='border-border/70 space-y-2.5 rounded-lg border p-3.5'>
                <div className='flex items-center justify-between gap-2'>
                  <div className='flex items-center gap-1.5 text-xs font-semibold'>
                    <Wallet className='text-primary size-3.5' />
                    <span>{t('Channel Cost & Upstream Balance')}</span>
                  </div>
                  {health ? <BalanceReading health={health} /> : null}
                </div>

                <div className='grid grid-cols-3 gap-3 sm:grid-cols-[1fr_1.8fr_0.8fr_1fr]'>
                  <div className='space-y-1'>
                    <Label className='text-xs'>{t('Cost multiplier')}</Label>
                    <Input
                      type='number'
                      step='any'
                      min='0'
                      value={costText}
                      onChange={(e) => setCostText(e.target.value)}
                      placeholder='0.75'
                      className='h-8 font-mono text-xs tabular-nums'
                    />
                  </div>
                  <div className='order-first col-span-full min-w-0 space-y-1 sm:order-none sm:col-span-1'>
                    <Label className='text-xs'>{t('Balance source')}</Label>
                    <div className='flex items-center gap-1.5'>
                      <Select
                        value={balanceSource}
                        onValueChange={(v) => setBalanceSource(v ?? '')}
                      >
                        <SelectTrigger className='h-8 min-w-0 flex-1 text-xs'>
                          <SelectValue>
                            {t(
                              BALANCE_SOURCES.find(
                                (s) => s.value === balanceSource
                              )?.labelKey ?? 'Disabled'
                            )}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent alignItemWithTrigger={false}>
                          {BALANCE_SOURCES.map((src) => (
                            <SelectItem
                              key={src.value || 'none'}
                              value={src.value}
                            >
                              {t(src.labelKey)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {canTestBalance && (
                        <Button
                          type='button'
                          size='sm'
                          variant='outline'
                          className='h-8 shrink-0 px-2 text-xs'
                          disabled={
                            !channelId || !balanceSource || testingBalance
                          }
                          aria-label={t('Test balance')}
                          aria-busy={testingBalance}
                          onClick={() => testBalance()}
                        >
                          {testingBalance && (
                            <Loader2 className='size-3.5 animate-spin' />
                          )}
                          {t('Test')}
                        </Button>
                      )}
                    </div>
                  </div>
                  <div className='space-y-1'>
                    <Label className='text-xs'>{t('Currency')}</Label>
                    <Select
                      value={balanceCurrency}
                      onValueChange={(v) => setBalanceCurrency(v || 'USD')}
                      disabled={!balanceSource}
                    >
                      <SelectTrigger className='h-8 w-full text-xs'>
                        <SelectValue>
                          {balanceCurrency === 'CNY' ? 'CNY' : 'USD'}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent alignItemWithTrigger={false}>
                        <SelectItem value='USD'>USD ($)</SelectItem>
                        <SelectItem value='CNY'>CNY (¥)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className='space-y-1'>
                    <Label className='text-xs'>
                      {t('Balance floor (USD)')}
                    </Label>
                    <Input
                      type='number'
                      step='any'
                      min='0'
                      value={balanceFloorText}
                      onChange={(e) => setBalanceFloorText(e.target.value)}
                      disabled={!balanceSource}
                      className='h-8 font-mono text-xs tabular-nums'
                    />
                  </div>
                </div>
                {canTestBalance && (balanceTest || balanceTestFailed) && (
                  <BalanceTestFeedback
                    result={
                      balanceTest ?? { available: false, reason: 'request' }
                    }
                  />
                )}
              </div>

              {/* 2. Active Health Probe & Custom Interval */}
              <div className='border-border/70 space-y-2.5 rounded-lg border p-3.5'>
                <div className='flex items-center justify-between gap-2'>
                  <div className='flex items-center gap-1.5 text-xs font-semibold'>
                    <Radio className='text-primary size-3.5' />
                    <span>{t('Active Health Probe & Schedule')}</span>
                    <FieldHelpTooltip>
                      {t('Passive user traffic is always collected for free')}
                    </FieldHelpTooltip>
                  </div>
                </div>

                <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                  <div className='space-y-1'>
                    <Label className='text-xs'>{t('Active probe model')}</Label>
                    <Select
                      value={probeModel}
                      onValueChange={(v) => {
                        const next = v ?? ''
                        setProbeModel(next)
                        if (next && !testModel) setTestModel(next)
                      }}
                    >
                      <SelectTrigger className='h-8 w-full font-mono text-xs'>
                        <SelectValue>
                          {probeModel || t('Passive only (no active probe)')}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent alignItemWithTrigger={false}>
                        <SelectItem value=''>
                          {t('Passive only (no active probe)')}
                        </SelectItem>
                        {snapshot.models.map((m) => (
                          <SelectItem key={m} value={m} className='font-mono'>
                            {m}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className='space-y-1'>
                    <div className='flex items-center justify-between gap-1'>
                      <Label className='flex items-center gap-1 text-xs'>
                        <span>{t('Probe interval')}</span>
                        <FieldHelpTooltip>
                          {t(
                            'Enter minutes manually (0 = passive only, 1–1440 = periodic active probe shared across all groups).'
                          )}
                        </FieldHelpTooltip>
                      </Label>
                      <div className='flex items-center gap-1'>
                        {PROBE_INTERVAL_PRESETS.map((min) => (
                          <button
                            key={min}
                            type='button'
                            disabled={!probeModel}
                            onClick={() => setProbeIntervalText(String(min))}
                            className={cn(
                              'rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors disabled:opacity-40',
                              probeIntervalText === String(min)
                                ? 'border-primary bg-primary/10 text-primary font-semibold'
                                : 'border-border/70 text-muted-foreground hover:bg-muted'
                            )}
                          >
                            {min === 0 ? t('Passive') : `${min}m`}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className='flex items-center gap-1.5'>
                      <Input
                        type='number'
                        min={0}
                        max={1440}
                        step={1}
                        value={probeIntervalText}
                        onChange={(e) => setProbeIntervalText(e.target.value)}
                        disabled={!probeModel}
                        placeholder='0'
                        className='h-8 font-mono text-xs tabular-nums'
                      />
                      <span className='text-muted-foreground shrink-0 text-xs whitespace-nowrap'>
                        {t('minutes')}
                      </span>
                    </div>
                  </div>
                </div>

                <div className='grid grid-cols-1 gap-2.5 sm:grid-cols-2'>
                  <div className='bg-muted/25 flex items-center justify-between gap-2 rounded-md border px-3 py-2'>
                    <div className='flex items-center gap-1.5'>
                      <span className='text-xs font-medium'>
                        {t('Image channel probe mode')}
                      </span>
                      <FieldHelpTooltip>
                        {t('Measure full image duration, skip text IQ')}
                      </FieldHelpTooltip>
                    </div>
                    <Switch
                      checked={probeImage}
                      onCheckedChange={(checked) => {
                        setProbeImage(checked)
                        if (checked) setIqEnabled(false)
                      }}
                    />
                  </div>
                  <div className='bg-muted/25 flex items-center justify-between gap-2 rounded-md border px-3 py-2'>
                    <div className='flex items-center gap-1.5'>
                      <span className='text-xs font-medium'>
                        {t('Auto-recover when healthy')}
                      </span>
                      <FieldHelpTooltip>
                        {t(
                          'Re-enable disabled channel after consecutive probes pass'
                        )}
                      </FieldHelpTooltip>
                    </div>
                    <Switch
                      checked={autoRecover}
                      onCheckedChange={setAutoRecover}
                      disabled={!probeModel}
                    />
                  </div>
                </div>

                {snapshot.channel_type === 14 && (
                  <div className='bg-muted/25 flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs'>
                    <div className='flex items-center gap-2'>
                      <span className='font-medium'>
                        {t('Mimic Claude Code client')}
                      </span>
                      <Badge
                        variant={
                          snapshot.claude_code_mimic ? 'default' : 'secondary'
                        }
                        className='h-5 px-1.5 text-[10px] font-medium'
                      >
                        {snapshot.claude_code_mimic
                          ? t('Enabled')
                          : t('Disabled')}
                      </Badge>
                      {snapshot.claude_code_mimic &&
                        snapshot.claude_code_cli_version && (
                          <span className='text-muted-foreground font-mono text-[11px]'>
                            claude-cli/{snapshot.claude_code_cli_version}
                          </span>
                        )}
                    </div>
                    <span className='text-muted-foreground text-[11px]'>
                      {snapshot.claude_code_mimic
                        ? t(
                            'Applied automatically to non-Claude Code traffic and probes'
                          )
                        : t(
                            'Enable in Channel Edit Settings if upstream restricts to Claude Code clients'
                          )}
                    </span>
                  </div>
                )}
              </div>

              {/* 3. Channel IQ Verification: Custom Frequency + Question Bank + Live Test */}
              <div className='border-border/70 space-y-2.5 rounded-lg border p-3.5'>
                <div className='flex flex-wrap items-center justify-between gap-2'>
                  <div className='flex items-center gap-1.5 text-xs font-semibold'>
                    <Brain className='text-primary size-3.5' />
                    <span>{t('Channel IQ Verification')}</span>
                    <FieldHelpTooltip>
                      {`${t('Optionally verify model answer quality periodically on this channel for smart routing.')}\n${t('Note: Public IQ Gallery tests remain group-scoped on the Service Status page and are separate from per-channel probe settings.')}`}
                    </FieldHelpTooltip>
                  </div>
                  <div className='flex items-center gap-2'>
                    {!probeImage && (
                      <Button
                        type='button'
                        size='sm'
                        variant={testerOpen ? 'secondary' : 'outline'}
                        className='h-7 gap-1 px-2 text-[11px]'
                        onClick={() => setTesterOpen((prev) => !prev)}
                      >
                        <FlaskConical className='size-3' />
                        {t('Live test')}
                      </Button>
                    )}
                    <Switch
                      checked={iqEnabled}
                      onCheckedChange={setIqEnabled}
                      disabled={!probeModel || probeImage}
                    />
                  </div>
                </div>

                {!probeImage && (iqEnabled || testerOpen) ? (
                  <div className='space-y-2.5'>
                    {/* Interval + Question Bank Picker */}
                    <div className='grid grid-cols-1 gap-2.5 sm:grid-cols-[210px_1fr]'>
                      <div className='space-y-1'>
                        <div className='flex items-center justify-between gap-1'>
                          <Label className='text-xs'>
                            {t('IQ check interval')}
                          </Label>
                          <div className='flex items-center gap-0.5'>
                            {IQ_INTERVAL_PRESETS.map((min) => (
                              <button
                                key={min}
                                type='button'
                                onClick={() => setIqIntervalText(String(min))}
                                className={cn(
                                  'rounded border px-1 py-0.5 font-mono text-[10px] transition-colors',
                                  iqIntervalText === String(min)
                                    ? 'border-primary bg-primary/10 text-primary font-semibold'
                                    : 'border-border/70 text-muted-foreground hover:bg-muted'
                                )}
                              >
                                {min}m
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className='flex items-center gap-1.5'>
                          <Input
                            type='number'
                            min={1}
                            max={1440}
                            step={1}
                            value={iqIntervalText}
                            onChange={(e) => setIqIntervalText(e.target.value)}
                            placeholder='15'
                            className='h-8 font-mono text-xs tabular-nums'
                          />
                          <span className='text-muted-foreground shrink-0 text-xs whitespace-nowrap'>
                            {t('minutes')}
                          </span>
                        </div>
                      </div>

                      <div className='space-y-1'>
                        <div className='flex items-center justify-between gap-1'>
                          <Label className='text-xs'>
                            {t('Pick from question bank')}
                          </Label>
                          <div className='flex items-center gap-1'>
                            <Button
                              type='button'
                              variant='ghost'
                              size='sm'
                              className='h-5 gap-1 px-1.5 text-[11px]'
                              disabled={
                                !iqQuestion.trim() || !iqKeywords.trim()
                              }
                              onClick={() => setSaveTitleOpen((prev) => !prev)}
                            >
                              <BookmarkPlus className='size-3' />
                              {t('Save to bank')}
                            </Button>
                            <Button
                              type='button'
                              variant='ghost'
                              size='sm'
                              className='h-5 gap-1 px-1.5 text-[11px]'
                              onClick={() => setBankDialogOpen(true)}
                            >
                              <BookOpen className='size-3' />
                              {t('Manage bank')}
                            </Button>
                          </div>
                        </div>
                        <Select
                          value={selectedBankId || null}
                          onValueChange={(id) => {
                            const found = questionBank.find((q) => q.id === id)
                            if (found) applyBankItem(found)
                          }}
                        >
                          <SelectTrigger className='h-8 w-full text-xs'>
                            <SelectValue
                              placeholder={t(
                                'Choose a preset question or write your own below...'
                              )}
                            >
                              {selectedBankId
                                ? (() => {
                                    const cur = questionBank.find(
                                      (q) => q.id === selectedBankId
                                    )
                                    return cur
                                      ? `[${cur.category}] ${cur.title}`
                                      : undefined
                                  })()
                                : undefined}
                            </SelectValue>
                          </SelectTrigger>
                          <SelectContent alignItemWithTrigger={false}>
                            <SelectGroup>
                              {questionBank.map((item) => (
                                <SelectItem key={item.id} value={item.id}>
                                  <span className='text-muted-foreground mr-1.5 font-mono text-[10px]'>
                                    [{item.category}]
                                  </span>
                                  <span>{item.title}</span>
                                </SelectItem>
                              ))}
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>

                    {saveTitleOpen && (
                      <div className='bg-muted/30 flex items-center gap-2 rounded-md border px-2.5 py-2'>
                        <Input
                          value={newBankTitle}
                          onChange={(e) => setNewBankTitle(e.target.value)}
                          placeholder={t('Title for this question (optional)')}
                          className='h-7 flex-1 text-xs'
                        />
                        <Button
                          type='button'
                          size='sm'
                          className='h-7 text-xs'
                          disabled={saveToBankMutation.isPending}
                          onClick={() =>
                            saveToBankMutation.mutate(newBankTitle)
                          }
                        >
                          {saveToBankMutation.isPending ? (
                            <Loader2 className='mr-1 size-3 animate-spin' />
                          ) : null}
                          {t('Confirm save')}
                        </Button>
                      </div>
                    )}

                    <div className='space-y-1'>
                      <Label className='text-xs'>
                        {t('Verification prompt')}
                      </Label>
                      <Textarea
                        rows={2}
                        value={iqQuestion}
                        onChange={(e) => setIqQuestion(e.target.value)}
                        placeholder={t(
                          'Enter a custom question or select one from the question bank above'
                        )}
                        className='min-h-[60px] text-xs'
                      />
                    </div>

                    <div className='space-y-1'>
                      <Label className='flex items-center gap-1 text-xs'>
                        <span>{t('Expected keywords (comma-separated)')}</span>
                        <FieldHelpTooltip>
                          {t(
                            'Reply passes if it contains any comma-separated keyword (case-insensitive).'
                          )}
                        </FieldHelpTooltip>
                      </Label>
                      <Input
                        value={iqKeywords}
                        onChange={(e) => setIqKeywords(e.target.value)}
                        placeholder='408, ANSWER:408'
                        className='h-8 font-mono text-xs'
                      />
                    </div>

                    {/* Inline Live Test Runner */}
                    {testerOpen && (
                      <div className='border-primary/25 bg-primary/[0.03] space-y-2.5 rounded-lg border p-3'>
                        <div className='flex flex-wrap items-center gap-2'>
                          <div className='bg-muted inline-flex rounded-md p-0.5 text-[11px]'>
                            <button
                              type='button'
                              onClick={() => {
                                setTestTargetMode('channel')
                                setTestModel(
                                  probeModel || snapshot.models[0] || ''
                                )
                              }}
                              className={cn(
                                'cursor-pointer rounded px-2 py-1 font-medium transition-colors',
                                testTargetMode === 'channel'
                                  ? 'bg-background text-foreground shadow-xs'
                                  : 'text-muted-foreground'
                              )}
                            >
                              {t('This channel')} #{channelId}
                            </button>
                            <button
                              type='button'
                              onClick={() => setTestTargetMode('group')}
                              className={cn(
                                'cursor-pointer rounded px-2 py-1 font-medium transition-colors',
                                testTargetMode === 'group'
                                  ? 'bg-background text-foreground shadow-xs'
                                  : 'text-muted-foreground'
                              )}
                            >
                              {t('By group')}
                            </button>
                          </div>

                          {testTargetMode === 'group' && (
                            <Select
                              value={testGroup || null}
                              onValueChange={(v) => setTestGroup(v ?? '')}
                            >
                              <SelectTrigger className='h-7 w-32 text-xs'>
                                <SelectValue placeholder={t('Group')} />
                              </SelectTrigger>
                              <SelectContent alignItemWithTrigger={false}>
                                <SelectGroup>
                                  {selectableGroups.map((g) => (
                                    <SelectItem key={g} value={g}>
                                      {g}
                                    </SelectItem>
                                  ))}
                                </SelectGroup>
                              </SelectContent>
                            </Select>
                          )}

                          <Select
                            value={testModel || null}
                            onValueChange={(v) => setTestModel(v ?? '')}
                          >
                            <SelectTrigger className='h-7 min-w-[170px] flex-1 font-mono text-xs'>
                              <SelectValue placeholder={t('Select model')} />
                            </SelectTrigger>
                            <SelectContent alignItemWithTrigger={false}>
                              <SelectGroup>
                                {selectableTestModels.map((m) => (
                                  <SelectItem
                                    key={m}
                                    value={m}
                                    className='font-mono text-xs'
                                  >
                                    {m}
                                  </SelectItem>
                                ))}
                              </SelectGroup>
                            </SelectContent>
                          </Select>

                          <Button
                            type='button'
                            size='sm'
                            className='h-7 gap-1 px-2.5 text-xs'
                            disabled={
                              runTestMutation.isPending ||
                              !iqQuestion.trim() ||
                              !testModel
                            }
                            onClick={() => runTestMutation.mutate()}
                          >
                            {runTestMutation.isPending ? (
                              <Loader2 className='size-3 animate-spin' />
                            ) : (
                              <Play className='size-3' />
                            )}
                            {t('Run test')}
                          </Button>
                        </div>

                        {testResult && (
                          <div className='bg-background/90 space-y-2 rounded-md border p-2.5 text-xs'>
                            <div className='flex flex-wrap items-center justify-between gap-2'>
                              <div className='flex flex-wrap items-center gap-2'>
                                {!testResult.error && testResult.passed ? (
                                  <Badge className='gap-1 border-emerald-500/30 bg-emerald-500/15 text-[11px] text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300'>
                                    <CheckCircle2 className='size-3' />
                                    {t('Passed')}
                                  </Badge>
                                ) : (
                                  <Badge
                                    variant='destructive'
                                    className='gap-1 text-[11px]'
                                  >
                                    <XCircle className='size-3' />
                                    {testResult.error
                                      ? t('Error')
                                      : t('Failed')}
                                  </Badge>
                                )}
                                <span className='text-muted-foreground font-mono text-[11px]'>
                                  #{testResult.channel_id}{' '}
                                  {testResult.channel_name}
                                  {testResult.group
                                    ? ` · ${testResult.group}`
                                    : ''}{' '}
                                  · {testResult.model}
                                </span>
                                <span className='text-muted-foreground font-mono text-[11px] tabular-nums'>
                                  TTFT {testResult.ttft_ms} ms ·{' '}
                                  {testResult.duration_ms} ms
                                </span>
                              </div>
                              {testResult.reply && (
                                <Button
                                  type='button'
                                  size='sm'
                                  variant='ghost'
                                  className='h-6 gap-1 px-1.5 text-[11px]'
                                  onClick={() => {
                                    void navigator.clipboard.writeText(
                                      testResult.reply
                                    )
                                    toast.success(t('Copied'))
                                  }}
                                >
                                  <Copy className='size-3' />
                                  {t('Copy')}
                                </Button>
                              )}
                            </div>

                            {testResult.keywords.length > 0 && (
                              <div className='flex flex-wrap items-center gap-1'>
                                <span className='text-muted-foreground text-[11px]'>
                                  {t('Keywords')}:
                                </span>
                                {testResult.matched_keywords.map((kw) => (
                                  <Badge
                                    key={`m-${kw}`}
                                    variant='outline'
                                    className='border-emerald-500/40 bg-emerald-500/10 font-mono text-[10px] text-emerald-700 dark:text-emerald-300'
                                  >
                                    ✓ {kw}
                                  </Badge>
                                ))}
                                {testResult.missing_keywords.map((kw) => (
                                  <Badge
                                    key={`x-${kw}`}
                                    variant='outline'
                                    className='text-muted-foreground font-mono text-[10px]'
                                  >
                                    × {kw}
                                  </Badge>
                                ))}
                              </div>
                            )}

                            {testResult.error ? (
                              <pre className='text-destructive max-h-40 overflow-y-auto rounded bg-rose-500/10 p-2 font-mono text-[11px] break-words whitespace-pre-wrap'>
                                {testResult.error}
                              </pre>
                            ) : (
                              <div className='space-y-1'>
                                <div className='text-muted-foreground text-[11px] font-medium'>
                                  {t('Full model output')}
                                </div>
                                <pre className='bg-muted/35 max-h-48 overflow-y-auto rounded border p-2.5 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap'>
                                  {testResult.reply || t('(Empty reply)')}
                                </pre>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ) : null}
              </div>

              {snapshot.bindings.length > 0 ? (
                <div className='text-muted-foreground flex flex-wrap items-center gap-1.5 text-[11px]'>
                  <span>{t('Shared with groups:')}</span>
                  {snapshot.bindings.map((b) => (
                    <Badge
                      key={b.group}
                      variant='secondary'
                      className='h-5 px-1.5 font-mono text-[10px] font-normal'
                    >
                      {b.group}
                    </Badge>
                  ))}
                </div>
              ) : null}
            </div>
          )}

          <DialogFooter>
            <Button
              type='button'
              variant='outline'
              onClick={() => onOpenChange(false)}
            >
              {t('Cancel')}
            </Button>
            <Button
              type='button'
              disabled={
                query.isLoading || query.isError || saveMutation.isPending
              }
              onClick={() => saveMutation.mutate()}
            >
              {saveMutation.isPending ? (
                <Loader2 className='size-4 animate-spin' />
              ) : null}
              {t('Save Changes')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <IQQuestionBankDialog
        open={bankDialogOpen}
        onOpenChange={setBankDialogOpen}
        items={questionBank}
        onSelectQuestion={(item) => {
          applyBankItem(item)
          toast.success(t('Question applied'))
        }}
      />
    </>
  )
}
