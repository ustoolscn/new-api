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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, Plus, Tag, Building2, Globe } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { TagInput } from '@/components/tag-input'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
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
import { Textarea } from '@/components/ui/textarea'

import { getModel, getVendors, updateModel } from '../../api'
import { ENDPOINT_TEMPLATES } from '../../constants'
import { modelsQueryKeys, parseModelTags, vendorsQueryKeys } from '../../lib'
import type { Model } from '../../types'

export type BatchEditMode = 'vendor' | 'endpoints' | 'tags' | null

type BatchEditModelsDialogProps = {
  mode: BatchEditMode
  models: Model[]
  onOpenChange: (open: boolean) => void
  onCompleted: () => void
}

function parseEndpointsObject(raw: string | undefined): Record<string, unknown> {
  if (!raw?.trim()) return {}
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    // ignore invalid json
  }
  return {}
}

export function BatchEditModelsDialog({
  mode,
  models,
  onOpenChange,
  onCompleted,
}: BatchEditModelsDialogProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const open = mode !== null

  const [submitting, setSubmitting] = useState(false)
  const [vendorId, setVendorId] = useState<string>('')
  const [selectedEndpointKeys, setSelectedEndpointKeys] = useState<string[]>([])
  const [customEndpointsJson, setCustomEndpointsJson] = useState('')
  const [endpointMergeMode, setEndpointMergeMode] = useState<'merge' | 'replace'>(
    'merge'
  )
  const [tags, setTags] = useState<string[]>([])
  const [tagMergeMode, setTagMergeMode] = useState<'append' | 'replace' | 'remove'>(
    'append'
  )

  const { data: vendorsData } = useQuery({
    queryKey: vendorsQueryKeys.list(),
    queryFn: () => getVendors({ page_size: 1000 }),
    enabled: open && mode === 'vendor',
  })
  const vendors = vendorsData?.data?.items ?? []

  useEffect(() => {
    if (open) {
      setVendorId('')
      setSelectedEndpointKeys([])
      setCustomEndpointsJson('')
      setEndpointMergeMode('merge')
      setTags([])
      setTagMergeMode('append')
    }
  }, [open, mode])

  const toggleEndpointKey = (key: string) => {
    setSelectedEndpointKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    )
  }

  const handleSubmit = async () => {
    if (models.length === 0 || !mode) return

    let nextEndpointPatch: Record<string, unknown> = {}
    if (mode === 'endpoints') {
      for (const key of selectedEndpointKeys) {
        if (ENDPOINT_TEMPLATES[key]) {
          nextEndpointPatch[key] = ENDPOINT_TEMPLATES[key]
        }
      }
      if (customEndpointsJson.trim()) {
        try {
          const parsed = JSON.parse(customEndpointsJson.trim())
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            toast.error(t('Invalid JSON format'))
            return
          }
          nextEndpointPatch = {
            ...nextEndpointPatch,
            ...(parsed as Record<string, unknown>),
          }
        } catch {
          toast.error(t('Invalid JSON format'))
          return
        }
      }
      if (Object.keys(nextEndpointPatch).length === 0) {
        toast.error(t('Select at least one endpoint or enter valid JSON'))
        return
      }
    }

    if (mode === 'vendor' && !vendorId) {
      toast.error(t('Please select a vendor'))
      return
    }

    if (mode === 'tags' && tags.length === 0 && tagMergeMode !== 'replace') {
      toast.error(t('Please enter at least one tag'))
      return
    }

    setSubmitting(true)
    let succeeded = 0
    let failed = 0

    try {
      for (const item of models) {
        try {
          // Fetch latest detail to avoid clobbering fields not in the list projection
          const detailRes = await getModel(item.id)
          const full = detailRes.success && detailRes.data ? detailRes.data : item

          const payload: Partial<Model> & { id: number } = {
            id: full.id,
            model_name: full.model_name,
            description: full.description || '',
            icon: full.icon || '',
            tags: full.tags || '',
            vendor_id: full.vendor_id,
            endpoints: full.endpoints || '',
            name_rule: full.name_rule ?? 0,
            status: full.status ?? 1,
            sync_official: 0,
          }

          if (mode === 'vendor') {
            payload.vendor_id = Number.parseInt(vendorId, 10)
          } else if (mode === 'endpoints') {
            const merged =
              endpointMergeMode === 'merge'
                ? {
                    ...parseEndpointsObject(full.endpoints),
                    ...nextEndpointPatch,
                  }
                : nextEndpointPatch
            payload.endpoints = JSON.stringify(merged, null, 2)
          } else if (mode === 'tags') {
            const existingTags = parseModelTags(full.tags)
            let updatedTags: string[]
            if (tagMergeMode === 'append') {
              updatedTags = [...new Set([...existingTags, ...tags])]
            } else if (tagMergeMode === 'remove') {
              const removeSet = new Set(tags)
              updatedTags = existingTags.filter((tag) => !removeSet.has(tag))
            } else {
              updatedTags = [...new Set(tags)]
            }
            payload.tags = updatedTags.join(',')
          }

          const res = await updateModel(payload)
          if (res.success) succeeded += 1
          else failed += 1
        } catch {
          failed += 1
        }
      }

      await queryClient.invalidateQueries({ queryKey: modelsQueryKeys.lists() })
      if (failed === 0) {
        toast.success(
          t('Updated {{count}} models successfully', { count: succeeded })
        )
      } else {
        toast.warning(
          t('Updated {{succeeded}} models, {{failed}} failed', {
            succeeded,
            failed,
          })
        )
      }
      onOpenChange(false)
      onCompleted()
    } finally {
      setSubmitting(false)
    }
  }

  const title =
    mode === 'vendor'
      ? t('Batch Edit Vendor')
      : mode === 'endpoints'
        ? t('Batch Edit Endpoints')
        : t('Batch Edit Tags')

  const description = t('Apply changes to {{count}} selected model(s).', {
    count: models.length,
  })

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      contentClassName='sm:max-w-xl'
      contentHeight='auto'
      bodyClassName='space-y-4'
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            disabled={submitting}
            onClick={() => onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='button'
            disabled={submitting}
            onClick={() => void handleSubmit()}
          >
            {submitting ? (
              <Loader2 className='mr-1.5 size-4 animate-spin' />
            ) : mode === 'vendor' ? (
              <Building2 className='mr-1.5 size-4' />
            ) : mode === 'endpoints' ? (
              <Globe className='mr-1.5 size-4' />
            ) : (
              <Tag className='mr-1.5 size-4' />
            )}
            {t('Apply to {{count}} models', { count: models.length })}
          </Button>
        </>
      }
    >
      {/* Selected models preview */}
      <div className='bg-muted/30 flex flex-wrap items-center gap-1.5 rounded-lg border px-3 py-2'>
        {models.slice(0, 6).map((m) => (
          <Badge key={m.id} variant='secondary' className='font-mono text-[11px]'>
            {m.model_name}
          </Badge>
        ))}
        {models.length > 6 ? (
          <span className='text-muted-foreground text-xs'>
            +{models.length - 6} {t('more')}
          </span>
        ) : null}
      </div>

      {mode === 'vendor' ? (
        <div className='space-y-2'>
          <Label>{t('Target Vendor')}</Label>
          <Select
            value={vendorId || null}
            onValueChange={(v) => setVendorId(typeof v === 'string' ? v : '')}
          >
            <SelectTrigger className='w-full'>
              <SelectValue placeholder={t('Select vendor')} />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                {vendors.map((v) => (
                  <SelectItem key={v.id} value={String(v.id)}>
                    {v.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
      ) : null}

      {mode === 'endpoints' ? (
        <div className='space-y-4'>
          <div className='space-y-2'>
            <Label>{t('Update Mode')}</Label>
            <RadioGroup
              value={endpointMergeMode}
              onValueChange={(v) =>
                setEndpointMergeMode(v as 'merge' | 'replace')
              }
              className='flex flex-wrap gap-4'
            >
              <div className='flex items-center space-x-2'>
                <RadioGroupItem value='merge' id='ep-merge' />
                <Label htmlFor='ep-merge' className='cursor-pointer font-normal'>
                  {t('Merge with existing endpoints')}
                </Label>
              </div>
              <div className='flex items-center space-x-2'>
                <RadioGroupItem value='replace' id='ep-replace' />
                <Label
                  htmlFor='ep-replace'
                  className='cursor-pointer font-normal'
                >
                  {t('Replace all endpoints')}
                </Label>
              </div>
            </RadioGroup>
          </div>

          <div className='space-y-2'>
            <Label>{t('Endpoint Templates')}</Label>
            <div className='grid grid-cols-2 gap-2'>
              {Object.keys(ENDPOINT_TEMPLATES).map((key) => {
                const checked = selectedEndpointKeys.includes(key)
                return (
                  <label
                    key={key}
                    className='hover:bg-muted/40 flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs'
                  >
                    <Checkbox
                      checked={checked}
                      onCheckedChange={() => toggleEndpointKey(key)}
                    />
                    <span className='font-mono'>{key}</span>
                  </label>
                )
              })}
            </div>
          </div>

          <div className='space-y-2'>
            <Label>{t('Custom Endpoints JSON (Optional)')}</Label>
            <Textarea
              rows={4}
              value={customEndpointsJson}
              onChange={(e) => setCustomEndpointsJson(e.target.value)}
              placeholder='{"openai": {"path": "/v1/chat/completions", "method": "POST"}}'
              className='font-mono text-xs'
            />
          </div>
        </div>
      ) : null}

      {mode === 'tags' ? (
        <div className='space-y-4'>
          <div className='space-y-2'>
            <Label>{t('Update Mode')}</Label>
            <RadioGroup
              value={tagMergeMode}
              onValueChange={(v) =>
                setTagMergeMode(v as 'append' | 'replace' | 'remove')
              }
              className='flex flex-wrap gap-4'
            >
              <div className='flex items-center space-x-2'>
                <RadioGroupItem value='append' id='tag-append' />
                <Label
                  htmlFor='tag-append'
                  className='cursor-pointer font-normal'
                >
                  {t('Append tags')}
                </Label>
              </div>
              <div className='flex items-center space-x-2'>
                <RadioGroupItem value='replace' id='tag-replace' />
                <Label
                  htmlFor='tag-replace'
                  className='cursor-pointer font-normal'
                >
                  {t('Replace all tags')}
                </Label>
              </div>
              <div className='flex items-center space-x-2'>
                <RadioGroupItem value='remove' id='tag-remove' />
                <Label
                  htmlFor='tag-remove'
                  className='cursor-pointer font-normal'
                >
                  {t('Remove tags')}
                </Label>
              </div>
            </RadioGroup>
          </div>

          <div className='space-y-2'>
            <Label>{t('Tags')}</Label>
            <TagInput
              value={tags}
              onChange={setTags}
              placeholder={t('Add tags...')}
            />
            <p className='text-muted-foreground text-xs'>
              {t('Press Enter or comma to add tags')}
            </p>
          </div>
        </div>
      ) : null}
    </Dialog>
  )
}

export { Plus }
