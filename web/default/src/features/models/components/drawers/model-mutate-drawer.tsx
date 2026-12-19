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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Languages, Loader2, Search, Sparkles } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import * as z from 'zod'

import {
  SideDrawerSection,
  sideDrawerContentClassName,
  sideDrawerFooterClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
  sideDrawerSwitchItemClassName,
} from '@/components/drawer-layout'
import { JsonEditor } from '@/components/json-editor'
import { TagInput } from '@/components/tag-input'
import { Button } from '@/components/ui/button'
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
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

import {
  createModel,
  getModel,
  getOpenRouterCatalog,
  getOpenRouterModelDescriptions,
  getVendors,
  translateModelMetadataToChinese,
  updateModel,
} from '../../api'
import { getNameRuleOptions, ENDPOINT_TEMPLATES } from '../../constants'
import { modelsQueryKeys, vendorsQueryKeys, parseModelTags } from '../../lib'
import {
  findMatchingVendorId,
  matchOpenRouterModel,
} from '../../lib/openrouter-match'
import {
  buildOpenRouterBillingFormula,
  convertEntryToFormula,
  useModelPricingMap,
} from '../../lib/use-model-pricing-map'
import type { Model, ModelModality, OpenRouterCatalogModel } from '../../types'
import {
  INPUT_MODALITY_OPTIONS,
  MODEL_TYPE_OPTIONS,
  ModalityIcon,
  OUTPUT_MODALITY_OPTIONS,
  parseModalities,
  serializeModalities,
} from '../model-capabilities-badge'
import { OpenRouterModelPickerDialog } from '../dialogs/openrouter-model-picker-dialog'
import { UnifiedFormulaPricingEditor } from './unified-formula-pricing-editor'

const modelDrawerFormSchema = z.object({
  id: z.number().optional(),
  model_name: z.string().min(1, 'Model name is required'),
  description: z.string(),
  icon: z.string(),
  tags: z.array(z.string()),
  vendor_id: z.number().optional(),
  endpoints: z.string(),
  model_type: z.string(),
  input_modalities: z.array(z.string()),
  output_modalities: z.array(z.string()),
  context_length: z.number().min(0),
  max_output_tokens: z.number().min(0),
  name_rule: z.number(),
  status: z.boolean(),
  sync_official: z.boolean(),
})

type ModelDrawerFormValues = z.infer<typeof modelDrawerFormSchema>

type ModelMutateDrawerProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  currentRow?: Model | null
}

export function ModelMutateDrawer({
  open,
  onOpenChange,
  currentRow,
}: ModelMutateDrawerProps) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const currentModelId = currentRow?.id
  const isEditing = Boolean(currentModelId)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [refreshingCatalog, setRefreshingCatalog] = useState(false)
  const [translatingZh, setTranslatingZh] = useState(false)
  const [matchedSourceId, setMatchedSourceId] = useState<string | null>(null)
  const applySeqRef = useRef(0)

  const { canManagePricing, pricingByModel, saveModelPricing } =
    useModelPricingMap()
  const [billingExpr, setBillingExpr] = useState('')
  const [formulaEditorVersion, setFormulaEditorVersion] = useState(0)
  const [pricingDirty, setPricingDirty] = useState(false)

  const openRouterQuery = useQuery({
    queryKey: ['models', 'openrouter-catalog'],
    queryFn: async () => {
      const res = await getOpenRouterCatalog()
      if (!res.success || !res.data) {
        throw new Error(res.message || 'Failed to fetch OpenRouter catalog')
      }
      return res.data
    },
    enabled: open,
    staleTime: 10 * 60 * 1000,
    retry: 1,
  })
  const openRouterCatalog = openRouterQuery.data?.items ?? []

  // Fetch vendors for dropdown
  const { data: vendorsData } = useQuery({
    queryKey: vendorsQueryKeys.list(),
    queryFn: () => getVendors({ page_size: 1000 }),
    enabled: open,
  })

  const vendors = vendorsData?.data?.items || []

  // Fetch model detail if editing
  const { data: modelData } = useQuery({
    queryKey: modelsQueryKeys.detail(currentModelId || 0),
    queryFn: () => {
      if (!currentModelId) {
        throw new Error('Model ID is required')
      }
      return getModel(currentModelId)
    },
    enabled: open && isEditing,
  })

  const form = useForm<ModelDrawerFormValues>({
    resolver: zodResolver(modelDrawerFormSchema),
    defaultValues: {
      model_name: '',
      description: '',
      icon: '',
      tags: [],
      vendor_id: undefined,
      endpoints: '',
      model_type: '',
      input_modalities: ['text'],
      output_modalities: ['text'],
      context_length: 0,
      max_output_tokens: 0,
      name_rule: 0,
      status: true,
      sync_official: false,
    },
  })

  // Load model data & unified billing formula for editing/creation.
  useEffect(() => {
    const syncPricingState = (modelName: string) => {
      const existing = pricingByModel.get(modelName.trim())
      setPricingDirty(false)
      setBillingExpr(convertEntryToFormula(existing))
      setFormulaEditorVersion((v) => v + 1)
    }

    if (open && isEditing && modelData?.data) {
      const model = modelData.data
      form.reset({
        id: model.id,
        model_name: model.model_name,
        description: model.description || '',
        icon: model.icon || '',
        tags: parseModelTags(model.tags),
        vendor_id: model.vendor_id,
        endpoints: model.endpoints || '',
        model_type: model.model_type || '',
        input_modalities: parseModalities(model.input_modalities),
        output_modalities: parseModalities(model.output_modalities),
        context_length: model.context_length || 0,
        max_output_tokens: model.max_output_tokens || 0,
        name_rule: model.name_rule || 0,
        status: model.status === 1,
        sync_official: model.sync_official === 1,
      })
      syncPricingState(model.model_name)
    } else if (open && !isEditing) {
      setMatchedSourceId(null)
      const initialName = currentRow?.model_name || ''
      form.reset({
        model_name: initialName,
        description: '',
        icon: '',
        tags: [],
        vendor_id: undefined,
        endpoints: '',
        model_type: '',
        input_modalities: ['text'],
        output_modalities: ['text'],
        context_length: 0,
        max_output_tokens: 0,
        name_rule: 0,
        status: true,
        sync_official: false,
      })
      syncPricingState(initialName)
    }
  }, [open, isEditing, modelData, currentRow, form, pricingByModel])

  const applyOpenRouterModel = useCallback(
    (item: OpenRouterCatalogModel) => {
      const currentName = form.getValues('model_name').trim()
      if (!currentName) {
        form.setValue('model_name', item.slug || item.id, {
          shouldDirty: true,
          shouldValidate: true,
        })
      }
      if (item.description) {
        form.setValue('description', item.description, { shouldDirty: true })
      }
      if (item.icon) {
        form.setValue('icon', item.icon, { shouldDirty: true })
      }
      const matchedVendorId = findMatchingVendorId(vendors, item.provider)
      if (matchedVendorId) {
        form.setValue('vendor_id', matchedVendorId, { shouldDirty: true })
      }
      if (item.tags.length > 0) {
        form.setValue('tags', item.tags, { shouldDirty: true })
      }
      if (item.endpoints) {
        form.setValue('endpoints', item.endpoints, { shouldDirty: true })
      }
      if (item.model_type) {
        form.setValue('model_type', item.model_type, { shouldDirty: true })
      }
      if (item.input_modalities?.length > 0) {
        form.setValue(
          'input_modalities',
          parseModalities(item.input_modalities),
          { shouldDirty: true }
        )
      }
      if (item.output_modalities?.length > 0) {
        form.setValue(
          'output_modalities',
          parseModalities(item.output_modalities),
          { shouldDirty: true }
        )
      }
      if (item.context_length > 0) {
        form.setValue('context_length', item.context_length, {
          shouldDirty: true,
        })
      }
      if (item.max_completion_tokens > 0) {
        form.setValue('max_output_tokens', item.max_completion_tokens, {
          shouldDirty: true,
        })
      }
      if (canManagePricing) {
        const nextExpr = buildOpenRouterBillingFormula(item)
        if (nextExpr) {
          setBillingExpr(nextExpr)
          setFormulaEditorVersion((v) => v + 1)
          setPricingDirty(true)
        }
      }
      setMatchedSourceId(item.id)
      toast.success(
        t('OpenRouter parameters & prices filled for {{model}}. Review and adjust before saving.', {
          model: item.name,
        })
      )

      const seq = ++applySeqRef.current
      const isZhUI = (i18n.language || '').toLowerCase().startsWith('zh')
      const initialDesc = (item.description || '').trim()
      const isTruncated =
        initialDesc.endsWith('...') || initialDesc.endsWith('…')
      const shouldTranslate =
        isZhUI && Boolean(openRouterQuery.data?.ai_translate_available)

      if (isTruncated || (shouldTranslate && initialDesc && !/[\u4e00-\u9fff]/.test(initialDesc))) {
        void (async () => {
          let activeDesc = initialDesc
          if (isTruncated) {
            try {
              const descRes = await getOpenRouterModelDescriptions([item.id])
              if (applySeqRef.current !== seq) return
              const full = descRes.data?.descriptions?.[item.id]?.trim()
              if (full && full !== initialDesc) {
                if (form.getValues('description').trim() === initialDesc) {
                  form.setValue('description', full, { shouldDirty: true })
                }
                activeDesc = full
              }
            } catch {
              // Fall back to catalog description silently.
            }
          }

          if (
            applySeqRef.current === seq &&
            shouldTranslate &&
            activeDesc &&
            !/[\u4e00-\u9fff]/.test(activeDesc)
          ) {
            setTranslatingZh(true)
            try {
              const res = await translateModelMetadataToChinese({
                model_id: item.id,
                description: activeDesc,
                tags: item.tags,
              })
              if (applySeqRef.current !== seq || !res.success || !res.data) {
                return
              }
              const currentFieldDesc = form.getValues('description').trim()
              if (
                res.data.description &&
                (currentFieldDesc === activeDesc ||
                  currentFieldDesc === initialDesc)
              ) {
                form.setValue('description', res.data.description, {
                  shouldDirty: true,
                })
              }
              if (res.data.tags?.length) {
                form.setValue('tags', res.data.tags, { shouldDirty: true })
              }
            } catch {
              // Keep English description silently if background auto-translation fails.
            } finally {
              if (applySeqRef.current === seq) {
                setTranslatingZh(false)
              }
            }
          }
        })()
      }
    },
    [
      canManagePricing,
      form,
      i18n.language,
      openRouterQuery.data?.ai_translate_available,
      t,
      vendors,
    ]
  )

  const handleTranslateToChinese = useCallback(async () => {
    const desc = form.getValues('description').trim()
    const tags = form.getValues('tags') || []
    if (!desc && tags.length === 0) {
      toast.info(t('No description or tags to translate'))
      return
    }
    setTranslatingZh(true)
    try {
      const res = await translateModelMetadataToChinese({
        model_id: matchedSourceId || undefined,
        description: desc,
        tags,
      })
      if (!res.success || !res.data) {
        throw new Error(res.message || t('Operation failed'))
      }
      if (res.data.tags?.length) {
        form.setValue('tags', res.data.tags, { shouldDirty: true })
      }
      if (res.data.description && res.data.description !== desc) {
        form.setValue('description', res.data.description, {
          shouldDirty: true,
        })
      }
      if (res.data.hint) {
        toast.info(res.data.hint)
      } else {
        toast.success(t('Translated description and tags to Chinese'))
      }
    } catch (error: unknown) {
      toast.error((error as Error)?.message || t('Operation failed'))
    } finally {
      setTranslatingZh(false)
    }
  }, [form, matchedSourceId, t])

  const handleRefreshOpenRouterCatalog = useCallback(async () => {
    setRefreshingCatalog(true)
    try {
      const res = await getOpenRouterCatalog({ refresh: true })
      if (!res.success || !res.data) {
        throw new Error(res.message || t('Operation failed'))
      }
      queryClient.setQueryData(['models', 'openrouter-catalog'], res.data)
      toast.success(
        t('OpenRouter catalog refreshed ({{count}} models)', {
          count: res.data.total,
        })
      )
    } catch (error: unknown) {
      toast.error((error as Error)?.message || t('Operation failed'))
    } finally {
      setRefreshingCatalog(false)
    }
  }, [queryClient, t])

  const handleAutoMatchOpenRouter = useCallback(async () => {
    const modelName = form.getValues('model_name').trim()
    let catalog = openRouterCatalog
    if (catalog.length === 0) {
      const res = await openRouterQuery.refetch()
      catalog = res.data?.items ?? []
    }
    if (catalog.length === 0) {
      toast.error(t('Unable to load OpenRouter catalog'))
      return
    }
    if (!modelName) {
      setPickerOpen(true)
      return
    }
    const result = matchOpenRouterModel(catalog, modelName)
    if (result.status === 'matched' && result.candidates[0]) {
      applyOpenRouterModel(result.candidates[0])
      return
    }
    if (result.status === 'ambiguous') {
      toast.info(
        t('Multiple OpenRouter candidates matched. Please choose one.')
      )
    } else {
      toast.info(
        t('No exact OpenRouter match found. Search the catalog manually.')
      )
    }
    setPickerOpen(true)
  }, [applyOpenRouterModel, form, openRouterCatalog, openRouterQuery, t])

  const onSubmit = useCallback(
    async (values: ModelDrawerFormValues): Promise<void> => {
      setIsSubmitting(true)
      try {
        const modelData = {
          ...values,
          id: isEditing ? currentModelId : undefined,
          tags: Array.isArray(values.tags) ? values.tags.join(',') : '',
          model_type: values.model_type || '',
          input_modalities: serializeModalities(
            values.input_modalities as ModelModality[]
          ),
          output_modalities: serializeModalities(
            values.output_modalities as ModelModality[]
          ),
          context_length: Number(values.context_length) || 0,
          max_output_tokens: Number(values.max_output_tokens) || 0,
          status: values.status ? 1 : 0,
          sync_official: 0,
        }

        const response =
          isEditing && currentModelId
            ? await updateModel({ ...modelData, id: currentModelId })
            : await createModel(modelData)

        if (response.success) {
          if (canManagePricing && pricingDirty) {
            const trimmed = billingExpr.trim()
            if (trimmed) {
              await saveModelPricing(values.model_name, {
                mode: 'formula',
                billingExpr: trimmed,
              })
            } else {
              await saveModelPricing(values.model_name, { mode: 'unset' })
            }
          }
          toast.success(
            isEditing ? t('Update succeeded') : t('Create succeeded')
          )
          void queryClient.invalidateQueries({
            queryKey: modelsQueryKeys.lists(),
          })
          void queryClient.invalidateQueries({
            queryKey: modelsQueryKeys.missing(),
          })
          onOpenChange(false)
        } else {
          toast.error(response.message || t('Operation failed'))
        }
      } catch (error: unknown) {
        toast.error((error as Error)?.message || t('Operation failed'))
      } finally {
        setIsSubmitting(false)
      }
    },
    [
      isEditing,
      currentModelId,
      canManagePricing,
      pricingDirty,
      billingExpr,
      saveModelPricing,
      queryClient,
      onOpenChange,
      t,
    ]
  )

  const handleFillEndpointTemplate = (templateKey: string) => {
    const template = ENDPOINT_TEMPLATES[templateKey]
    if (!template) return

    const currentValue = form.getValues('endpoints').trim()
    let currentEndpoints: Record<string, unknown> = {}
    if (currentValue) {
      try {
        const parsed = JSON.parse(currentValue)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          toast.error(t('Invalid JSON format'))
          return
        }
        currentEndpoints = parsed as Record<string, unknown>
      } catch {
        toast.error(t('Invalid JSON format'))
        return
      }
    }

    form.setValue(
      'endpoints',
      JSON.stringify({ ...currentEndpoints, [templateKey]: template }, null, 2),
      { shouldDirty: true, shouldValidate: true }
    )
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className={sideDrawerContentClassName('sm:max-w-2xl')}>
        <SheetHeader className={sideDrawerHeaderClassName()}>
          <SheetTitle>
            {isEditing ? t('Edit Model') : t('Create Model')}
          </SheetTitle>
          <SheetDescription>
            {isEditing
              ? t("Update model configuration and click save when you're done.")
              : t(
                  'Add a new model to the system by providing the necessary information.'
                )}
          </SheetDescription>
        </SheetHeader>

        <Form {...form}>
          <form
            id='model-form'
            onSubmit={form.handleSubmit(
              onSubmit as Parameters<typeof form.handleSubmit>[0]
            )}
            className={sideDrawerFormClassName()}
          >
            {/* OpenRouter Auto-fill Bar */}
            <SideDrawerSection>
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <div>
                  <h3 className='text-sm font-semibold'>
                    {t('OpenRouter Auto-Fill')}
                  </h3>
                  <p className='text-muted-foreground text-xs'>
                    {matchedSourceId
                      ? `${t('Filled from OpenRouter')}: ${matchedSourceId}`
                      : t(
                          'Pull description, vendor, icon, tags, and endpoints from OpenRouter and customize freely.'
                        )}
                  </p>
                </div>
                <div className='flex flex-wrap items-center gap-2'>
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    disabled={openRouterQuery.isFetching}
                    onClick={() => void handleAutoMatchOpenRouter()}
                    className='gap-1.5'
                  >
                    {openRouterQuery.isFetching ? (
                      <Loader2 className='size-3.5 animate-spin' />
                    ) : (
                      <Sparkles className='size-3.5' />
                    )}
                    {t('Auto-Fill by Name')}
                  </Button>
                  <Button
                    type='button'
                    variant='secondary'
                    size='sm'
                    onClick={() => setPickerOpen(true)}
                    className='gap-1.5'
                  >
                    <Search className='size-3.5' />
                    {t('Browse OpenRouter')}
                  </Button>
                </div>
              </div>
            </SideDrawerSection>

            {/* Model Type & Modalities (Z-API / OpenRouter capability spec) */}
            <SideDrawerSection>
              <h3 className='text-sm font-semibold'>
                {t('Model Type & Modalities')}
              </h3>

              <FormField
                control={form.control}
                name='model_type'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Model Type')}</FormLabel>
                    <div className='flex flex-wrap gap-1.5'>
                      <button
                        type='button'
                        onClick={() => field.onChange('')}
                        className={`cursor-pointer rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                          !field.value
                            ? 'border-primary bg-primary/10 text-primary'
                            : 'border-border/70 text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {t('Auto')}
                      </button>
                      {MODEL_TYPE_OPTIONS.map((opt) => {
                        const active = field.value === opt.value
                        return (
                          <button
                            key={opt.value}
                            type='button'
                            onClick={() => field.onChange(opt.value)}
                            className={`cursor-pointer rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                              active
                                ? 'border-primary bg-primary/10 text-primary'
                                : 'border-border/70 text-muted-foreground hover:text-foreground'
                            }`}
                          >
                            {t(opt.labelKey)}
                          </button>
                        )
                      })}
                    </div>
                  </FormItem>
                )}
              />

              <div className='grid grid-cols-1 items-start gap-3 sm:grid-cols-2'>
                <FormField
                  control={form.control}
                  name='input_modalities'
                  render={({ field }) => {
                    const selected = field.value ?? []
                    const toggle = (m: string) => {
                      const next = selected.includes(m)
                        ? selected.filter((x) => x !== m)
                        : [...selected, m]
                      field.onChange(next)
                    }
                    return (
                      <FormItem className='content-start'>
                        <FormLabel>{t('Supported Inputs')}</FormLabel>
                        <div className='flex flex-wrap items-start gap-1.5'>
                          {INPUT_MODALITY_OPTIONS.map((opt) => {
                            const active = selected.includes(opt.value)
                            return (
                              <button
                                key={opt.value}
                                type='button'
                                onClick={() => toggle(opt.value)}
                                className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-xs font-medium transition-colors ${
                                  active
                                    ? 'border-primary bg-primary/10 text-primary'
                                    : 'border-border/70 text-muted-foreground hover:text-foreground'
                                }`}
                              >
                                <ModalityIcon modality={opt.value} />
                                {t(opt.labelKey)}
                              </button>
                            )
                          })}
                        </div>
                      </FormItem>
                    )
                  }}
                />

                <FormField
                  control={form.control}
                  name='output_modalities'
                  render={({ field }) => {
                    const selected = field.value ?? []
                    const toggle = (m: string) => {
                      const next = selected.includes(m)
                        ? selected.filter((x) => x !== m)
                        : [...selected, m]
                      field.onChange(next)
                    }
                    return (
                      <FormItem className='content-start'>
                        <FormLabel>{t('Supported Outputs')}</FormLabel>
                        <div className='flex flex-wrap items-start gap-1.5'>
                          {OUTPUT_MODALITY_OPTIONS.map((opt) => {
                            const active = selected.includes(opt.value)
                            return (
                              <button
                                key={opt.value}
                                type='button'
                                onClick={() => toggle(opt.value)}
                                className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-xs font-medium transition-colors ${
                                  active
                                    ? 'border-primary bg-primary/10 text-primary'
                                    : 'border-border/70 text-muted-foreground hover:text-foreground'
                                }`}
                              >
                                <ModalityIcon modality={opt.value} />
                                {t(opt.labelKey)}
                              </button>
                            )
                          })}
                        </div>
                      </FormItem>
                    )
                  }}
                />
              </div>

              <div className='grid grid-cols-2 gap-3'>
                <FormField
                  control={form.control}
                  name='context_length'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Context Window')}</FormLabel>
                      <FormControl>
                        <Input
                          type='number'
                          min='0'
                          placeholder='128000'
                          className='h-8 font-mono text-xs tabular-nums'
                          value={field.value || ''}
                          onChange={(e) =>
                            field.onChange(
                              e.target.value ? Number(e.target.value) : 0
                            )
                          }
                        />
                      </FormControl>
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name='max_output_tokens'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Max Output Tokens')}</FormLabel>
                      <FormControl>
                        <Input
                          type='number'
                          min='0'
                          placeholder='16384'
                          className='h-8 font-mono text-xs tabular-nums'
                          value={field.value || ''}
                          onChange={(e) =>
                            field.onChange(
                              e.target.value ? Number(e.target.value) : 0
                            )
                          }
                        />
                      </FormControl>
                    </FormItem>
                  )}
                />
              </div>
            </SideDrawerSection>

            {/* Basic Information */}
            <SideDrawerSection>
              <h3 className='text-sm font-semibold'>
                {t('Basic Information')}
              </h3>

              <FormField
                control={form.control}
                name='model_name'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Model Name *')}</FormLabel>
                    <FormControl>
                      <Input
                        placeholder={t('gpt-4, claude-3-opus, etc.')}
                        {...field}
                      />
                    </FormControl>
                    <FormDescription>
                      {t('The unique identifier for this model')}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='description'
                render={({ field }) => (
                  <FormItem>
                    <div className='flex items-center justify-between gap-2'>
                      <FormLabel>{t('Description')}</FormLabel>
                      <Button
                        type='button'
                        variant='ghost'
                        size='sm'
                        disabled={translatingZh}
                        onClick={() => void handleTranslateToChinese()}
                        className='text-muted-foreground hover:text-foreground h-6 gap-1 px-2 text-xs'
                      >
                        {translatingZh ? (
                          <Loader2 className='size-3 animate-spin' />
                        ) : (
                          <Languages className='size-3' />
                        )}
                        {t('Translate to Chinese')}
                      </Button>
                    </div>
                    <FormControl>
                      <Textarea
                        placeholder={t('Describe this model...')}
                        rows={3}
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='icon'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Icon')}</FormLabel>
                    <FormControl>
                      <Input
                        placeholder={t('OpenAI, Anthropic, etc.')}
                        {...field}
                      />
                    </FormControl>
                    <FormDescription className='text-xs'>
                      {t('@lobehub/icons key')}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='vendor_id'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Vendor')}</FormLabel>
                    <Select
                      items={vendors.map((vendor) => ({
                        value: String(vendor.id),
                        label: vendor.name,
                      }))}
                      onValueChange={(value) =>
                        field.onChange(
                          value ? Number.parseInt(value) : undefined
                        )
                      }
                      value={field.value ? String(field.value) : null}
                    >
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder={t('Select vendor')} />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent alignItemWithTrigger={false}>
                        <SelectGroup>
                          {vendors.map((vendor) => (
                            <SelectItem
                              key={vendor.id}
                              value={String(vendor.id)}
                            >
                              {vendor.name}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='tags'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Tags')}</FormLabel>
                    <FormControl>
                      <TagInput
                        value={field.value || []}
                        onChange={field.onChange}
                        placeholder={t('Add tags...')}
                      />
                    </FormControl>
                    <FormDescription>
                      {t('Press Enter or comma to add tags')}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </SideDrawerSection>

            {/* Matching Configuration */}
            <SideDrawerSection>
              <h3 className='text-sm font-semibold'>{t('Matching Rules')}</h3>

              <FormField
                control={form.control}
                name='name_rule'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Name Rule')}</FormLabel>
                    <FormControl>
                      <RadioGroup
                        onValueChange={(value) =>
                          field.onChange(Number.parseInt(value))
                        }
                        value={String(field.value)}
                        className='grid grid-cols-2 gap-4'
                      >
                        {getNameRuleOptions(t).map((option) => (
                          <div
                            key={option.value}
                            className='flex items-center space-x-2'
                          >
                            <RadioGroupItem
                              value={String(option.value)}
                              id={`rule-${option.value}`}
                            />
                            <Label
                              htmlFor={`rule-${option.value}`}
                              className='cursor-pointer font-normal'
                            >
                              {option.label}
                            </Label>
                          </div>
                        ))}
                      </RadioGroup>
                    </FormControl>
                    <FormDescription>
                      {t('How this model name should match requests')}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </SideDrawerSection>

            {/* Endpoints Configuration */}
            <SideDrawerSection>
              <div className='flex items-center justify-between'>
                <h3 className='text-sm font-semibold'>{t('Endpoints')}</h3>
                <Select<string>
                  items={Object.keys(ENDPOINT_TEMPLATES).map((key) => ({
                    value: key,
                    label: key,
                  }))}
                  onValueChange={(v) =>
                    v !== null && handleFillEndpointTemplate(v)
                  }
                >
                  <SelectTrigger size='sm' className='w-[200px]'>
                    <SelectValue placeholder={t('Load template...')} />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectGroup>
                      {Object.keys(ENDPOINT_TEMPLATES).map((key) => (
                        <SelectItem key={key} value={key}>
                          {key}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>

              <FormField
                control={form.control}
                name='endpoints'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Endpoint Configuration')}</FormLabel>
                    <FormControl>
                      <JsonEditor
                        value={field.value || ''}
                        onChange={field.onChange}
                        keyPlaceholder='endpoint_type'
                        valuePlaceholder='{"path": "/v1/...", "method": "POST"}'
                        keyLabel='Endpoint Type'
                        valueLabel='Configuration'
                        valueType='any'
                        emptyMessage={t(
                          'No endpoints configured. Switch to JSON mode or add rows to define endpoints.'
                        )}
                      />
                    </FormControl>
                    <FormDescription>
                      {t('Define API endpoints for this model (JSON format)')}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </SideDrawerSection>

            {/* Unified Formula Pricing Configuration (Super Admin) */}
            {canManagePricing ? (
              <SideDrawerSection>
                <div>
                  <h3 className='text-sm font-semibold'>
                    {t('Unified Billing Formula')}
                  </h3>
                  <p className='text-muted-foreground text-xs'>
                    {t(
                      'Configure per-token, multi-tier, fixed per-call, or per-second video pricing in one unified formula.'
                    )}
                  </p>
                </div>

                <UnifiedFormulaPricingEditor
                  key={`${currentModelId ?? 'new'}-${formulaEditorVersion}`}
                  value={billingExpr}
                  onChange={(next) => {
                    setBillingExpr(next)
                    setPricingDirty(true)
                  }}
                />
              </SideDrawerSection>
            ) : null}

            {/* Status */}
            <SideDrawerSection>
              <h3 className='text-sm font-semibold'>{t('Status')}</h3>

              <FormField
                control={form.control}
                name='status'
                render={({ field }) => (
                  <FormItem className={sideDrawerSwitchItemClassName()}>
                    <div className='flex flex-col gap-0.5'>
                      <FormLabel className='text-base'>
                        {t('Enabled')}
                      </FormLabel>
                      <FormDescription>
                        {t('Enable or disable this model')}
                      </FormDescription>
                    </div>
                    <FormControl>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                  </FormItem>
                )}
              />
            </SideDrawerSection>
          </form>
        </Form>

        <OpenRouterModelPickerDialog
          open={pickerOpen}
          onOpenChange={setPickerOpen}
          initialQuery={form.getValues('model_name')}
          catalog={openRouterCatalog}
          loading={openRouterQuery.isLoading}
          refreshing={refreshingCatalog}
          errorMessage={
            openRouterQuery.error instanceof Error
              ? openRouterQuery.error.message
              : null
          }
          onRefresh={() => void handleRefreshOpenRouterCatalog()}
          onSelect={applyOpenRouterModel}
        />

        <SheetFooter className={sideDrawerFooterClassName()}>
          <SheetClose
            render={<Button variant='outline' disabled={isSubmitting} />}
          >
            {t('Cancel')}
          </SheetClose>
          <Button form='model-form' type='submit' disabled={isSubmitting}>
            {isSubmitting && <Loader2 className='mr-2 h-4 w-4 animate-spin' />}
            {isEditing ? t('Update Model') : t('Save changes')}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
