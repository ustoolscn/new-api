/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CheckSquare,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { getEnabledModels } from '@/features/channels/api'
import { cn } from '@/lib/utils'

import {
  createModel,
  getModels,
  getOpenRouterCatalog,
  getOpenRouterModelDescriptions,
  getVendors,
  translateModelDescriptionsBatch,
  updateOpenRouterMetadata,
} from '../../api'
import { modelsQueryKeys, vendorsQueryKeys } from '../../lib'
import {
  loadBatchPages,
  selectedBatchRows,
  selectedPriceChanges,
} from '../../lib/openrouter-batch'
import {
  findMatchingVendorId,
  formatContextLength,
  formatUsdPerMillion,
  matchOpenRouterModel,
} from '../../lib/openrouter-match'
import {
  buildOpenRouterBillingFormula,
  useModelPricingMap,
} from '../../lib/use-model-pricing-map'
import type { Model, ModelModality, OpenRouterCatalogModel } from '../../types'
import { serializeModalities } from '../model-capabilities-badge'

export type OpenRouterSyncFieldKey =
  | 'description'
  | 'vendorIcon'
  | 'capabilities'
  | 'tags'
  | 'endpoints'
  | 'pricing'

type OverwriteMode = 'fill_empty' | 'overwrite'

type BatchSyncFieldsState = Record<OpenRouterSyncFieldKey, boolean>

type SyncRowPlan = {
  modelName: string
  localModel?: Model
  source: OpenRouterCatalogModel
  billingExpr: string | null
  tierCount: number
  updates: {
    description: boolean
    vendor: boolean
    icon: boolean
    modelType: boolean
    inputModalities: boolean
    outputModalities: boolean
    contextLength: boolean
    maxOutputTokens: boolean
    tags: boolean
    endpoints: boolean
    pricing: boolean
  }
  hasMetaChanges: boolean
  hasPriceChanges: boolean
  hasAnyChanges: boolean
  changeLabels: string[]
}

export type OpenRouterBatchSyncDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  scopedModels?: Model[]
  defaultOnlyUnset?: boolean
  onCompleted?: () => void
}

function isTruncatedText(text: string | undefined): boolean {
  const trimmed = (text || '').trim()
  return trimmed.endsWith('...') || trimmed.endsWith('…')
}

export function OpenRouterBatchSyncDialog({
  open,
  onOpenChange,
  scopedModels,
  defaultOnlyUnset = false,
  onCompleted,
}: OpenRouterBatchSyncDialogProps) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const isZhUI = (i18n.language || '').toLowerCase().startsWith('zh')
  const isScoped = scopedModels !== undefined

  const {
    canManagePricing,
    configuredModelNames,
    applyBillingFormulas,
    isLoading: loadingPrices,
  } = useModelPricingMap()

  const [fields, setFields] = useState<BatchSyncFieldsState>({
    description: true,
    vendorIcon: true,
    capabilities: true,
    tags: true,
    endpoints: false,
    pricing: canManagePricing,
  })
  const [overwriteMode, setOverwriteMode] =
    useState<OverwriteMode>('fill_empty')
  const [fetchFullDesc, setFetchFullDesc] = useState(true)
  const [translateZh, setTranslateZh] = useState(isZhUI)
  const [multiplierInput, setMultiplierInput] = useState('1')
  const [search, setSearch] = useState('')
  const [onlyPending, setOnlyPending] = useState(defaultOnlyUnset)
  const [selection, setSelection] = useState<Set<string> | null>(null)
  const [refreshingCatalog, setRefreshingCatalog] = useState(false)
  const [applying, setApplying] = useState(false)
  const [progressText, setProgressText] = useState('')

  useEffect(() => {
    if (!open) {
      setSelection(null)
      setOverwriteMode('fill_empty')
      return
    }
    setOnlyPending(isScoped ? false : defaultOnlyUnset)
    setSearch('')
    setProgressText('')
    setFields((prev) => ({
      ...prev,
      pricing: canManagePricing ? prev.pricing : false,
    }))
  }, [open, defaultOnlyUnset, isScoped, canManagePricing])

  const multiplier = useMemo(() => {
    const parsed = Number(multiplierInput)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 1
  }, [multiplierInput])

  const catalogQuery = useQuery({
    queryKey: ['models', 'openrouter-catalog'],
    enabled: open,
    staleTime: 10 * 60 * 1000,
    queryFn: async () => {
      const res = await getOpenRouterCatalog()
      if (!res.success || !res.data) {
        throw new Error(res.message || 'Failed to fetch OpenRouter catalog')
      }
      return res.data
    },
  })

  const localModelsQuery = useQuery({
    queryKey: ['models', 'batch-sync-all'],
    enabled: open && !isScoped,
    staleTime: 30 * 1000,
    queryFn: () => loadBatchPages(getModels),
  })

  const enabledModelsQuery = useQuery({
    queryKey: ['enabled-models'],
    enabled: open && !isScoped,
    staleTime: 60 * 1000,
    queryFn: getEnabledModels,
  })

  const vendorsQuery = useQuery({
    queryKey: vendorsQueryKeys.list({ batch: true }),
    enabled: open,
    staleTime: 5 * 60 * 1000,
    queryFn: () => loadBatchPages(getVendors),
  })

  const catalog = useMemo(
    () => catalogQuery.data?.items ?? [],
    [catalogQuery.data?.items]
  )
  const aiTranslateAvailable = Boolean(
    catalogQuery.data?.ai_translate_available
  )
  const vendors = useMemo(
    () => vendorsQuery.data ?? [],
    [vendorsQuery.data]
  )

  useEffect(() => {
    if (open && !aiTranslateAvailable) {
      setTranslateZh(false)
    }
  }, [open, aiTranslateAvailable])

  const localModelByName = useMemo(() => {
    const map = new Map<string, Model>()
    const list = isScoped
      ? (scopedModels ?? [])
      : (localModelsQuery.data ?? [])
    for (const m of list) {
      if (m.model_name?.trim()) {
        map.set(m.model_name.trim(), m)
      }
    }
    return map
  }, [isScoped, scopedModels, localModelsQuery.data])

  const targetModelNames = useMemo(() => {
    if (isScoped && scopedModels) {
      return [...new Set(scopedModels.map((m) => m.model_name.trim()).filter(Boolean))]
    }
    const set = new Set<string>()
    for (const name of localModelByName.keys()) {
      set.add(name)
    }
    for (const name of enabledModelsQuery.data?.data ?? []) {
      if (name?.trim()) set.add(name.trim())
    }
    return [...set].sort((a, b) => a.localeCompare(b))
  }, [isScoped, scopedModels, localModelByName, enabledModelsQuery.data?.data])

  const matchedRows = useMemo<SyncRowPlan[]>(() => {
    if (catalog.length === 0) return []
    const overwrite = overwriteMode === 'overwrite'
    const rows: SyncRowPlan[] = []

    for (const modelName of targetModelNames) {
      const match = matchOpenRouterModel(catalog, modelName)
      const best = match.candidates[0]
      if (!best) continue

      const localModel = localModelByName.get(modelName)
      const matchedVendorId = findMatchingVendorId(vendors, best.provider)
      const billingExpr = fields.pricing && canManagePricing
        ? buildOpenRouterBillingFormula(best, multiplier)
        : null
      const tierCount = (best.pricing_tiers?.length ?? 0) + 1

      const updDesc =
        fields.description &&
        Boolean(best.description?.trim()) &&
        (overwrite || !localModel?.description?.trim())
      const updVendor =
        fields.vendorIcon &&
        Boolean(matchedVendorId) &&
        (overwrite || !localModel?.vendor_id)
      const updIcon =
        fields.vendorIcon &&
        Boolean(best.icon?.trim()) &&
        (overwrite || !localModel?.icon?.trim())
      const updType =
        fields.capabilities &&
        Boolean(best.model_type?.trim()) &&
        (overwrite || !localModel?.model_type?.trim())
      const updInMod =
        fields.capabilities &&
        (best.input_modalities?.length ?? 0) > 0 &&
        (overwrite || !localModel?.input_modalities?.trim())
      const updOutMod =
        fields.capabilities &&
        (best.output_modalities?.length ?? 0) > 0 &&
        (overwrite || !localModel?.output_modalities?.trim())
      const updCtx =
        fields.capabilities &&
        best.context_length > 0 &&
        (overwrite || !localModel?.context_length)
      const updMaxOut =
        fields.capabilities &&
        best.max_completion_tokens > 0 &&
        (overwrite || !localModel?.max_output_tokens)
      const updTags =
        fields.tags &&
        best.tags.length > 0 &&
        (overwrite || !localModel?.tags?.trim())
      const updEndpoints =
        fields.endpoints &&
        Boolean(best.endpoints?.trim()) &&
        (overwrite || !localModel?.endpoints?.trim())
      const updPricing =
        fields.pricing &&
        canManagePricing &&
        Boolean(billingExpr) &&
        (overwrite || !configuredModelNames.has(modelName))

      const hasMetaChanges =
        updDesc ||
        updVendor ||
        updIcon ||
        updType ||
        updInMod ||
        updOutMod ||
        updCtx ||
        updMaxOut ||
        updTags ||
        updEndpoints
      const hasPriceChanges = updPricing

      const changeLabels: string[] = []
      if (updDesc) changeLabels.push(t('Description'))
      if (updVendor || updIcon) changeLabels.push(t('Vendor & Icon'))
      if (updType || updInMod || updOutMod || updCtx || updMaxOut) {
        changeLabels.push(t('Capabilities'))
      }
      if (updTags) changeLabels.push(t('Tags'))
      if (updEndpoints) changeLabels.push(t('Endpoints'))
      if (updPricing) changeLabels.push(t('Pricing'))

      rows.push({
        modelName,
        localModel,
        source: best,
        billingExpr,
        tierCount,
        updates: {
          description: updDesc,
          vendor: updVendor,
          icon: updIcon,
          modelType: updType,
          inputModalities: updInMod,
          outputModalities: updOutMod,
          contextLength: updCtx,
          maxOutputTokens: updMaxOut,
          tags: updTags,
          endpoints: updEndpoints,
          pricing: updPricing,
        },
        hasMetaChanges,
        hasPriceChanges,
        hasAnyChanges: hasMetaChanges || hasPriceChanges,
        changeLabels,
      })
    }
    return rows
  }, [
    catalog,
    targetModelNames,
    localModelByName,
    vendors,
    multiplier,
    fields,
    overwriteMode,
    canManagePricing,
    configuredModelNames,
    t,
  ])

  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return matchedRows.filter((row) => {
      if (onlyPending && !row.hasAnyChanges) return false
      if (!q) return true
      const hay =
        `${row.modelName} ${row.source.id} ${row.source.name} ${row.source.provider}`.toLowerCase()
      return hay.includes(q)
    })
  }, [matchedRows, onlyPending, search])

  // Follow pending rows until the first manual selection. Field and mode
  // changes can then narrow the plan, but cannot reselect excluded models.
  const anyFieldEnabled = Object.values(fields).some(Boolean)
  const selectedPlans = selectedBatchRows(visibleRows, selection)
  const selectedNames = new Set(selectedPlans.map((row) => row.modelName))
  const selectableRows = visibleRows.filter((row) => row.hasAnyChanges)
  const allVisibleSelected =
    selectableRows.length > 0 &&
    selectableRows.every((row) => selectedNames.has(row.modelName))

  const toggleField = (key: OpenRouterSyncFieldKey) => {
    if (key === 'pricing' && !canManagePricing) return
    setFields((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  const applyPreset = (preset: 'all' | 'info_only' | 'price_only') => {
    if (preset === 'all') {
      setFields({
        description: true,
        vendorIcon: true,
        capabilities: true,
        tags: true,
        endpoints: true,
        pricing: canManagePricing,
      })
    } else if (preset === 'info_only') {
      setFields({
        description: true,
        vendorIcon: true,
        capabilities: true,
        tags: true,
        endpoints: false,
        pricing: false,
      })
    } else if (preset === 'price_only' && canManagePricing) {
      setFields({
        description: false,
        vendorIcon: false,
        capabilities: false,
        tags: false,
        endpoints: false,
        pricing: true,
      })
    }
  }

  const toggleRow = (name: string) => {
    setSelection((prev) => {
      const next = new Set(prev ?? selectedNames)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  const toggleAllVisible = () => {
    setSelection((prev) => {
      const next = new Set(prev ?? selectedNames)
      if (allVisibleSelected) {
        for (const r of selectableRows) next.delete(r.modelName)
      } else {
        for (const r of selectableRows) next.add(r.modelName)
      }
      return next
    })
  }

  const handleRefreshCatalog = async () => {
    setRefreshingCatalog(true)
    try {
      const res = await getOpenRouterCatalog({ refresh: true })
      if (!res.success || !res.data) {
        throw new Error(res.message || t('Failed to load OpenRouter catalog'))
      }
      queryClient.setQueryData(['models', 'openrouter-catalog'], res.data)
      toast.success(
        t('OpenRouter catalog refreshed ({{count}} models)', {
          count: res.data.total,
        })
      )
    } catch {
      toast.error(t('Failed to load OpenRouter catalog'))
    } finally {
      setRefreshingCatalog(false)
    }
  }

  const handleApply = async () => {
    if (applying || selectedPlans.length === 0) return
    setApplying(true)
    try {
      // Step 1: Fetch untruncated descriptions if needed
      const descMap = new Map<string, string>()
      const descPlans = selectedPlans.filter((p) => p.updates.description)
      for (const p of descPlans) {
        descMap.set(p.source.id, (p.source.description || '').trim())
      }

      if (descPlans.length > 0 && fetchFullDesc) {
        const truncatedIds = [
          ...new Set(
            descPlans
              .filter((p) => isTruncatedText(p.source.description))
              .map((p) => p.source.id)
          ),
        ]
        if (truncatedIds.length > 0) {
          setProgressText(
            t('Fetching full descriptions ({{count}})...', {
              count: truncatedIds.length,
            })
          )
          const batchSize = 40
          for (let i = 0; i < truncatedIds.length; i += batchSize) {
            const chunk = truncatedIds.slice(i, i + batchSize)
            try {
              const res = await getOpenRouterModelDescriptions(chunk)
              if (res.success && res.data?.descriptions) {
                for (const [id, fullDesc] of Object.entries(
                  res.data.descriptions
                )) {
                  if (fullDesc.trim()) {
                    descMap.set(id, fullDesc.trim())
                  }
                }
              }
            } catch {
              // Keep catalog description fallback silently
            }
          }
        }
      }

      // Step 2: Translate descriptions to Simplified Chinese if requested
      if (descPlans.length > 0 && translateZh && aiTranslateAvailable) {
        const toTranslate: Record<string, string> = {}
        for (const [id, text] of descMap.entries()) {
          if (text && !/[\u4e00-\u9fff]/.test(text)) {
            toTranslate[id] = text
          }
        }
        const translateCount = Object.keys(toTranslate).length
        if (translateCount > 0) {
          setProgressText(
            t('Translating descriptions ({{count}})...', {
              count: translateCount,
            })
          )
          try {
            const res = await translateModelDescriptionsBatch(toTranslate)
            if (res.success && res.data?.descriptions) {
              for (const [id, zh] of Object.entries(res.data.descriptions)) {
                if (zh.trim()) {
                  descMap.set(id, zh.trim())
                }
              }
            }
          } catch {
            // Keep English descriptions silently if translation fails
          }
        }
      }

      // Step 3: Persist metadata changes
      const metaPlans = selectedPlans.filter((p) => p.hasMetaChanges)
      let metaSucceeded = 0
      let metaFailed = 0

      for (let idx = 0; idx < metaPlans.length; idx++) {
        const plan = metaPlans[idx]
        setProgressText(
          t('Syncing model metadata ({{current}}/{{total}})...', {
            current: idx + 1,
            total: metaPlans.length,
          })
        )
        try {
          const matchedVendorId = findMatchingVendorId(
            vendors,
            plan.source.provider
          )
          const resolvedDesc =
            descMap.get(plan.source.id) ??
            (plan.source.description || '').trim()

          const { updates, source } = plan
          const patch: Partial<Model> = {}
          if (updates.description) patch.description = resolvedDesc
          if (updates.icon) patch.icon = source.icon
          if (updates.tags) patch.tags = source.tags.join(',')
          if (updates.vendor) patch.vendor_id = matchedVendorId
          if (updates.endpoints) patch.endpoints = source.endpoints
          if (updates.modelType) patch.model_type = source.model_type
          if (updates.inputModalities) {
            patch.input_modalities = serializeModalities(source.input_modalities as ModelModality[])
          }
          if (updates.outputModalities) {
            patch.output_modalities = serializeModalities(source.output_modalities as ModelModality[])
          }
          if (updates.contextLength) patch.context_length = source.context_length
          if (updates.maxOutputTokens) patch.max_output_tokens = source.max_completion_tokens

          if (plan.localModel) {
            const changed = await updateOpenRouterMetadata(
              { ...patch, id: plan.localModel.id, model_name: plan.localModel.model_name },
              overwriteMode === 'overwrite'
            )
            if (changed) metaSucceeded++
          } else {
            const res = await createModel({
              ...patch,
              model_name: plan.modelName,
              status: 1,
              sync_official: 0,
            })
            if (res.success) metaSucceeded++
            else metaFailed++
          }
        } catch {
          metaFailed += 1
        }
      }

      // Step 4: Persist pricing changes in one batch
      const pricePlans = selectedPriceChanges(
        selectedPlans,
        fields.pricing && canManagePricing
      )
      let pricesSaved = 0
      if (pricePlans.length > 0 && canManagePricing) {
        setProgressText(
          t('Syncing pricing formulas ({{count}})...', {
            count: pricePlans.length,
          })
        )
        pricesSaved = await applyBillingFormulas(
          pricePlans,
          overwriteMode === 'fill_empty'
        )
      }

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: modelsQueryKeys.lists() }),
        queryClient.invalidateQueries({ queryKey: ['models', 'detail'] }),
        queryClient.invalidateQueries({ queryKey: modelsQueryKeys.missing() }),
        queryClient.invalidateQueries({ queryKey: ['models', 'batch-sync-all'] }),
      ])

      if (metaFailed > 0) {
        toast.warning(
          t(
            'Synced {{meta}} metadata and {{price}} prices, {{failed}} failed',
            {
              meta: metaSucceeded,
              price: pricesSaved,
              failed: metaFailed,
            }
          )
        )
      } else {
        toast.success(
          t('Synced {{count}} models from OpenRouter ({{meta}} metadata, {{price}} prices)', {
            count: selectedPlans.length,
            meta: metaSucceeded,
            price: pricesSaved,
          })
        )
      }
      onOpenChange(false)
      onCompleted?.()
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : t('Operation failed')
      )
    } finally {
      setApplying(false)
      setProgressText('')
    }
  }

  const isLoading =
    catalogQuery.isLoading ||
    (fields.pricing && canManagePricing && loadingPrices) ||
    (fields.vendorIcon && vendorsQuery.isLoading) ||
    (!isScoped && (localModelsQuery.isLoading || enabledModelsQuery.isLoading))

  const modelsFailed = !isScoped && localModelsQuery.isError

  const fieldItems: Array<{
    key: OpenRouterSyncFieldKey
    label: string
    hint: string
    disabled?: boolean
  }> = [
    {
      key: 'description',
      label: t('Description'),
      hint: t('Model summary & full description'),
    },
    {
      key: 'vendorIcon',
      label: t('Vendor & Icon'),
      hint: t('Provider assignment & icon'),
    },
    {
      key: 'capabilities',
      label: t('Capabilities & Context'),
      hint: t('Type, modalities, context & max output'),
    },
    {
      key: 'tags',
      label: t('Tags'),
      hint: t('Context & capability tags'),
    },
    {
      key: 'endpoints',
      label: t('Endpoints'),
      hint: t('Default API endpoint mappings'),
    },
    {
      key: 'pricing',
      label: t('Pricing Formula'),
      hint: canManagePricing
        ? t('Per-token & multi-tier formulas')
        : t('Super Admin only'),
      disabled: !canManagePricing,
    },
  ]

  const unmatchedCount = Math.max(
    0,
    targetModelNames.length - matchedRows.length
  )

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!applying) onOpenChange(next)
      }}
      title={t('Batch Sync from OpenRouter')}
      description={
        isScoped
          ? t(
              'Choose which fields to sync from OpenRouter for {{count}} selected model(s).',
              { count: targetModelNames.length }
            )
          : t(
              'Choose which fields to batch sync from OpenRouter across your models (toggle pricing, description, capabilities, tags, and endpoints independently).'
            )
      }
      contentClassName='sm:max-w-4xl'
      contentHeight='auto'
      bodyClassName={cn('space-y-3.5', applying && 'pointer-events-none opacity-70')}
      footer={
        <div className='flex w-full flex-wrap items-center justify-between gap-2'>
          <div className='text-muted-foreground text-xs'>
            {progressText ||
              t('{{selected}} models queued for sync', {
                selected: selectedPlans.length,
              })}
          </div>
          <div className='flex items-center gap-2'>
            <Button
              type='button'
              variant='outline'
              disabled={applying}
              onClick={() => onOpenChange(false)}
            >
              {t('Cancel')}
            </Button>
            <Button
              type='button'
              disabled={
                applying ||
                isLoading ||
                modelsFailed ||
                !anyFieldEnabled ||
                selectedPlans.length === 0
              }
              onClick={() => void handleApply()}
              className='gap-1.5'
            >
              {applying ? (
                <Loader2 className='size-4 animate-spin' />
              ) : (
                <Sparkles className='size-4' />
              )}
              {t('Sync {{count}} models', { count: selectedPlans.length })}
            </Button>
          </div>
        </div>
      }
    >
      {/* Sync Field Selector */}
      <div className='border-border/70 bg-muted/20 space-y-2.5 rounded-lg border p-3'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div className='flex items-center gap-1.5 text-xs font-semibold'>
            <CheckSquare className='text-primary size-3.5' />
            <span>{t('Sync Fields')}</span>
          </div>
          <div className='flex flex-wrap items-center gap-1.5'>
            <Button
              type='button'
              variant='outline'
              size='sm'
              className='h-6 px-2 text-[11px]'
              onClick={() => applyPreset('all')}
            >
              {t('All')}
            </Button>
            <Button
              type='button'
              variant='outline'
              size='sm'
              className='h-6 px-2 text-[11px]'
              onClick={() => applyPreset('info_only')}
            >
              {t('Info only (no price)')}
            </Button>
            {canManagePricing ? (
              <Button
                type='button'
                variant='outline'
                size='sm'
                className='h-6 px-2 text-[11px]'
                onClick={() => applyPreset('price_only')}
              >
                {t('Price only')}
              </Button>
            ) : null}
          </div>
        </div>

        <div className='grid grid-cols-2 gap-2 sm:grid-cols-3'>
          {fieldItems.map((item) => {
            const checked = fields[item.key]
            return (
              <label
                key={item.key}
                className={cn(
                  'flex items-start gap-2 rounded-md border px-2.5 py-2 text-xs transition-colors',
                  item.disabled
                    ? 'cursor-not-allowed opacity-50'
                    : 'hover:bg-muted/40 cursor-pointer',
                  checked && !item.disabled
                    ? 'border-primary/40 bg-primary/5'
                    : 'border-border/70 bg-background/60'
                )}
              >
                <Checkbox
                  checked={checked}
                  disabled={item.disabled}
                  onCheckedChange={() => toggleField(item.key)}
                  className='mt-0.5'
                />
                <div className='min-w-0'>
                  <div className='font-medium leading-tight'>{item.label}</div>
                  <div className='text-muted-foreground mt-0.5 text-[11px] leading-tight'>
                    {item.hint}
                  </div>
                </div>
              </label>
            )
          })}
        </div>

        {/* Sub-options row */}
        <div className='border-border/60 flex flex-wrap items-center justify-between gap-3 border-t pt-2.5 text-xs'>
          <div className='flex flex-wrap items-center gap-3'>
            <RadioGroup
              value={overwriteMode}
              onValueChange={(v) => setOverwriteMode(v as OverwriteMode)}
              className='flex flex-wrap items-center gap-3'
            >
              <div className='flex items-center gap-1.5'>
                <RadioGroupItem value='fill_empty' id='or-sync-fill-empty' />
                <Label
                  htmlFor='or-sync-fill-empty'
                  className='cursor-pointer text-xs font-normal'
                >
                  {t('Fill empty fields only')}
                </Label>
              </div>
              <div className='flex items-center gap-1.5'>
                <RadioGroupItem value='overwrite' id='or-sync-overwrite' />
                <Label
                  htmlFor='or-sync-overwrite'
                  className='cursor-pointer text-xs font-normal'
                >
                  {t('Overwrite existing fields')}
                </Label>
              </div>
            </RadioGroup>
          </div>

          <div className='flex flex-wrap items-center gap-3'>
            {fields.description ? (
              <>
                <label className='flex cursor-pointer items-center gap-1.5'>
                  <Checkbox
                    checked={fetchFullDesc}
                    onCheckedChange={(v) => setFetchFullDesc(Boolean(v))}
                  />
                  <span>{t('Fetch full descriptions')}</span>
                </label>
                {aiTranslateAvailable ? (
                  <label className='flex cursor-pointer items-center gap-1.5'>
                    <Checkbox
                      checked={translateZh}
                      onCheckedChange={(v) => setTranslateZh(Boolean(v))}
                    />
                    <span>{t('Translate to Chinese')}</span>
                  </label>
                ) : null}
              </>
            ) : null}

            {fields.pricing && canManagePricing ? (
              <div className='flex items-center gap-1.5'>
                <span className='text-muted-foreground'>
                  {t('Price multiplier')}
                </span>
                <Input
                  type='number'
                  step='0.1'
                  min='0.01'
                  value={multiplierInput}
                  onChange={(e) => setMultiplierInput(e.target.value)}
                  className='h-7 w-16 px-2 font-mono text-xs tabular-nums'
                />
                <span className='text-muted-foreground'>×</span>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Filter & toolbar */}
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='relative min-w-[220px] flex-1'>
          <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2' />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('Filter matched models...')}
            className='h-8 pl-8 text-xs'
          />
        </div>

        <div className='flex flex-wrap items-center gap-2'>
          <label className='text-muted-foreground flex cursor-pointer items-center gap-1.5 text-xs'>
            <Checkbox
              checked={onlyPending}
              onCheckedChange={(v) => setOnlyPending(Boolean(v))}
            />
            <span>{t('Only models with updates')}</span>
          </label>

          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={applying || refreshingCatalog}
            onClick={() => void handleRefreshCatalog()}
            className='h-8 gap-1.5 px-2.5 text-xs'
          >
            <RefreshCw
              className={cn('size-3.5', refreshingCatalog && 'animate-spin')}
            />
            {t('Refresh Catalog')}
          </Button>
        </div>
      </div>

      {/* Matched Models Table */}
      <div className='border-border/70 overflow-hidden rounded-lg border'>
        <div className='bg-muted/40 border-border/70 flex items-center justify-between border-b px-3 py-2 text-xs'>
          <label className='flex cursor-pointer items-center gap-2 font-medium'>
            <Checkbox
              checked={allVisibleSelected}
              onCheckedChange={toggleAllVisible}
              disabled={selectableRows.length === 0}
            />
            <span>
              {t('Select all ({{count}})', { count: selectableRows.length })}
            </span>
          </label>
          <div className='text-muted-foreground flex items-center gap-2'>
            <span>
              {t('Matched: {{matched}}', { matched: matchedRows.length })}
            </span>
            {unmatchedCount > 0 ? (
              <span>
                · {t('Unmatched: {{count}}', { count: unmatchedCount })}
              </span>
            ) : null}
          </div>
        </div>

        <div className='max-h-[300px] overflow-y-auto'>
          {(() => {
            if (isLoading) {
              return (
                <div className='text-muted-foreground flex items-center justify-center gap-2 py-12 text-sm'>
                  <Loader2 className='size-4 animate-spin' />
                  <span>{t('Loading OpenRouter catalog...')}</span>
                </div>
              )
            }
            if (modelsFailed) {
              return (
                <div className='text-destructive py-12 text-center text-sm'>
                  {t('Failed to fetch models')}
                </div>
              )
            }
            if (!anyFieldEnabled) {
              return (
                <div className='text-muted-foreground py-12 text-center text-sm'>
                  {t('Select at least one sync field above.')}
                </div>
              )
            }
            if (visibleRows.length === 0) {
              return (
                <div className='text-muted-foreground py-12 text-center text-sm'>
                  {t('No matching OpenRouter models found.')}
                </div>
              )
            }
            return (
              <div className='divide-border/60 divide-y'>
                {visibleRows.map((row) => {
                  const checked = selectedNames.has(row.modelName)
                  return (
                    <label
                      key={row.modelName}
                      className={cn(
                        'hover:bg-muted/35 flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-xs transition-colors',
                        checked && row.hasAnyChanges && 'bg-primary/5',
                        !row.hasAnyChanges && 'opacity-60'
                      )}
                    >
                      <div className='flex min-w-0 items-start gap-2.5'>
                        <Checkbox
                          checked={checked}
                          disabled={!row.hasAnyChanges}
                          onCheckedChange={() => toggleRow(row.modelName)}
                          className='mt-0.5'
                        />
                        <div className='min-w-0'>
                          <div className='flex flex-wrap items-center gap-1.5'>
                            <span className='font-mono font-medium'>
                              {row.modelName}
                            </span>
                            <span className='text-muted-foreground text-[11px]'>
                              ← {row.source.id}
                            </span>
                            {!row.localModel && row.hasMetaChanges ? (
                              <Badge
                                variant='outline'
                                className='h-4 px-1 text-[10px]'
                              >
                                {t('New')}
                              </Badge>
                            ) : null}
                          </div>
                          <div className='mt-1 flex flex-wrap items-center gap-1'>
                            {row.hasAnyChanges ? (
                              row.changeLabels.map((label) => (
                                <Badge
                                  key={label}
                                  variant='secondary'
                                  className='h-4 px-1.5 text-[10px] font-normal'
                                >
                                  {label}
                                </Badge>
                              ))
                            ) : (
                              <span className='text-muted-foreground text-[11px]'>
                                {t('Up to date')}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className='text-muted-foreground flex shrink-0 flex-col items-end gap-0.5 font-mono text-[11px] tabular-nums'>
                        <span>
                          {formatContextLength(row.source.context_length)}
                        </span>
                        {row.source.prompt_per_million != null ? (
                          <span>
                            {formatUsdPerMillion(
                              row.source.prompt_per_million * multiplier
                            )}{' '}
                            /{' '}
                            {formatUsdPerMillion(
                              (row.source.completion_per_million ??
                                row.source.prompt_per_million) * multiplier
                            )}
                            {row.tierCount > 1 ? ` · ${row.tierCount}T` : ''}
                          </span>
                        ) : null}
                      </div>
                    </label>
                  )
                })}
              </div>
            )
          })()}
        </div>
      </div>
    </Dialog>
  )
}
