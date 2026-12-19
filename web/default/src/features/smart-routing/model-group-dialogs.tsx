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
import {
  ArrowDown,
  ArrowUp,
  Code2,
  Eye,
  Plus,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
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
import { getSystemOptions } from '@/features/system-settings/api'
import { getOptionValue } from '@/features/system-settings/hooks/use-system-options'
import { useUpdateOption } from '@/features/system-settings/hooks/use-update-option'
import { UserRoleGroupsSection } from '@/features/system-settings/models/user-role-groups-section'
import { safeJsonParse } from '@/features/system-settings/utils/json-parser'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

export type ModelGroupConfig = {
  name: string
  ratio: number
  selectable: boolean
  description: string
}

export function useGroupConfigOptions() {
  const isRoot = useAuthStore((s) => s.auth.user?.role === ROLE.SUPER_ADMIN)
  const optionsQuery = useQuery({
    queryKey: ['system-options'],
    queryFn: getSystemOptions,
    enabled: isRoot,
    staleTime: 5 * 60 * 1000,
  })
  const updateOption = useUpdateOption()
  const queryClient = useQueryClient()

  const parsedOptions = useMemo(
    () =>
      getOptionValue(optionsQuery.data?.data, {
        GroupRatio: '{}',
        UserUsableGroups: '{}',
        AutoGroups: '["default"]',
        DefaultUseAutoGroup: false,
        TopupGroupRatio: '{}',
        GroupGroupRatio: '{}',
        'group_ratio_setting.group_special_usable_group': '{}',
      }),
    [optionsQuery.data?.data]
  )

  const rawGroupRatio = parsedOptions.GroupRatio
  const rawUserUsableGroups = parsedOptions.UserUsableGroups
  const rawAutoGroups = parsedOptions.AutoGroups
  const defaultUseAutoGroup = parsedOptions.DefaultUseAutoGroup
  const rawTopupGroupRatio = parsedOptions.TopupGroupRatio
  const rawGroupGroupRatio = parsedOptions.GroupGroupRatio
  const rawGroupSpecialUsableGroup =
    parsedOptions['group_ratio_setting.group_special_usable_group']

  const groupRatioMap = useMemo(
    () =>
      safeJsonParse<Record<string, number>>(rawGroupRatio, {
        fallback: {},
        silent: true,
      }),
    [rawGroupRatio]
  )

  const userUsableMap = useMemo(
    () =>
      safeJsonParse<Record<string, string>>(rawUserUsableGroups, {
        fallback: {},
        silent: true,
      }),
    [rawUserUsableGroups]
  )

  const autoGroups = useMemo(() => {
    const parsed = safeJsonParse<unknown>(rawAutoGroups, {
      fallback: ['default'],
      silent: true,
    })
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string' && !!item)
      : []
  }, [rawAutoGroups])

  const modelGroups = useMemo<ModelGroupConfig[]>(() => {
    const names = new Set<string>([
      ...Object.keys(groupRatioMap),
      ...Object.keys(userUsableMap).filter((k) => k !== 'auto'),
    ])
    return [...names]
      .filter((name) => name && name !== 'auto')
      .sort((a, b) => {
        if (a === 'default') return -1
        if (b === 'default') return 1
        return a.localeCompare(b)
      })
      .map((name) => {
        const rawRatio = Number(groupRatioMap[name])
        return {
          name,
          ratio: Number.isFinite(rawRatio) ? rawRatio : 1,
          selectable: Object.hasOwn(userUsableMap, name),
          description: userUsableMap[name] ?? '',
        }
      })
  }, [groupRatioMap, userUsableMap])

  const modelGroupMap = useMemo(() => {
    const map = new Map<string, ModelGroupConfig>()
    for (const item of modelGroups) {
      map.set(item.name, item)
    }
    return map
  }, [modelGroups])

  const invalidateAll = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['system-options'] }),
      queryClient.invalidateQueries({ queryKey: ['route-overview'] }),
      queryClient.invalidateQueries({ queryKey: ['groups'] }),
    ])
  }, [queryClient])

  const saveModelGroup = useCallback(
    async (payload: {
      originalName?: string
      name: string
      ratio: number
      selectable: boolean
      description: string
    }) => {
      const trimmed = payload.name.trim()
      if (!trimmed) throw new Error('Group name is required')
      if (trimmed === 'auto') {
        throw new Error('auto is reserved for system auto-group')
      }

      const nextRatio = { ...groupRatioMap }
      const nextUsable = { ...userUsableMap }
      let nextAuto = [...autoGroups]
      let autoChanged = false

      if (payload.originalName && payload.originalName !== trimmed) {
        delete nextRatio[payload.originalName]
        delete nextUsable[payload.originalName]
        if (nextAuto.includes(payload.originalName)) {
          nextAuto = nextAuto.map((g) =>
            g === payload.originalName ? trimmed : g
          )
          autoChanged = true
        }
      }

      nextRatio[trimmed] = payload.ratio
      if (payload.selectable) {
        nextUsable[trimmed] = payload.description.trim()
      } else {
        delete nextUsable[trimmed]
      }

      await updateOption.mutateAsync({
        key: 'GroupRatio',
        value: JSON.stringify(nextRatio),
      })
      await updateOption.mutateAsync({
        key: 'UserUsableGroups',
        value: JSON.stringify(nextUsable),
      })
      if (autoChanged) {
        await updateOption.mutateAsync({
          key: 'AutoGroups',
          value: JSON.stringify(nextAuto),
        })
      }
      await invalidateAll()
    },
    [autoGroups, groupRatioMap, invalidateAll, updateOption, userUsableMap]
  )

  const deleteModelGroup = useCallback(
    async (name: string) => {
      const nextRatio = { ...groupRatioMap }
      const nextUsable = { ...userUsableMap }
      delete nextRatio[name]
      delete nextUsable[name]
      const nextAuto = autoGroups.filter((g) => g !== name)

      await updateOption.mutateAsync({
        key: 'GroupRatio',
        value: JSON.stringify(nextRatio),
      })
      await updateOption.mutateAsync({
        key: 'UserUsableGroups',
        value: JSON.stringify(nextUsable),
      })
      if (nextAuto.length !== autoGroups.length) {
        await updateOption.mutateAsync({
          key: 'AutoGroups',
          value: JSON.stringify(nextAuto),
        })
      }
      await invalidateAll()
    },
    [autoGroups, groupRatioMap, invalidateAll, updateOption, userUsableMap]
  )

  const saveAutoGroupConfig = useCallback(
    async (payload: { defaultUseAutoGroup: boolean; autoGroups: string[] }) => {
      const cleaned = payload.autoGroups.filter((g) => g && g !== 'auto')
      const effectiveAutoGroups =
        payload.defaultUseAutoGroup && cleaned.length === 0
          ? [modelGroups[0]?.name || 'default']
          : cleaned

      await updateOption.mutateAsync({
        key: 'DefaultUseAutoGroup',
        value: payload.defaultUseAutoGroup,
      })
      await updateOption.mutateAsync({
        key: 'AutoGroups',
        value: JSON.stringify(effectiveAutoGroups),
      })
      await invalidateAll()
    },
    [invalidateAll, modelGroups, updateOption]
  )

  const saveMembershipConfig = useCallback(
    async (payload: {
      TopupGroupRatio: string
      GroupGroupRatio: string
      GroupSpecialUsableGroup: string
    }) => {
      await updateOption.mutateAsync({
        key: 'TopupGroupRatio',
        value: JSON.stringify(JSON.parse(payload.TopupGroupRatio)),
      })
      await updateOption.mutateAsync({
        key: 'GroupGroupRatio',
        value: JSON.stringify(JSON.parse(payload.GroupGroupRatio)),
      })
      await updateOption.mutateAsync({
        key: 'group_ratio_setting.group_special_usable_group',
        value: JSON.stringify(JSON.parse(payload.GroupSpecialUsableGroup)),
      })
      await invalidateAll()
    },
    [invalidateAll, updateOption]
  )

  return {
    isRoot,
    isLoading: optionsQuery.isLoading,
    isSaving: updateOption.isPending,
    modelGroups,
    modelGroupMap,
    autoGroups,
    defaultUseAutoGroup,
    rawTopupGroupRatio,
    rawGroupGroupRatio,
    rawGroupSpecialUsableGroup,
    saveModelGroup,
    deleteModelGroup,
    saveAutoGroupConfig,
    saveMembershipConfig,
  }
}

type ModelGroupEditDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  group: ModelGroupConfig | null
  existingNames: string[]
  channelCount?: number
  isSaving: boolean
  onSave: (payload: {
    originalName?: string
    name: string
    ratio: number
    selectable: boolean
    description: string
  }) => Promise<void>
  onDelete?: (name: string) => Promise<void>
}

export function ModelGroupEditDialog({
  open,
  onOpenChange,
  group,
  existingNames,
  channelCount = 0,
  isSaving,
  onSave,
  onDelete,
}: ModelGroupEditDialogProps) {
  const { t } = useTranslation()
  const isEdit = !!group
  const [name, setName] = useState('')
  const [ratio, setRatio] = useState('1')
  const [selectable, setSelectable] = useState(true)
  const [description, setDescription] = useState('')
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    setError('')
    setConfirmDeleteOpen(false)
    if (group) {
      setName(group.name)
      setRatio(String(group.ratio))
      setSelectable(group.selectable)
      setDescription(group.description)
    } else {
      setName('')
      setRatio('1')
      setSelectable(true)
      setDescription('')
    }
  }, [group, open])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) {
      setError(t('Group name is required'))
      return
    }
    if (trimmed === 'auto') {
      setError(
        t('auto is reserved for system auto-group and needs no manual creation.')
      )
      return
    }
    if (
      (!isEdit || trimmed !== group.name) &&
      existingNames.includes(trimmed)
    ) {
      setError(t('A group with this name already exists.'))
      return
    }
    const parsedRatio = Number(ratio)
    if (!Number.isFinite(parsedRatio) || parsedRatio < 0) {
      setError(t('Ratio must be a valid non-negative number.'))
      return
    }
    try {
      setError('')
      await onSave({
        originalName: group?.name,
        name: trimmed,
        ratio: parsedRatio,
        selectable,
        description,
      })
      toast.success(isEdit ? t('Group updated') : t('Group created'))
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Failed to save'))
    }
  }

  const handleConfirmDelete = async () => {
    if (!group || !onDelete) return
    try {
      await onDelete(group.name)
      toast.success(t('Group deleted'))
      setConfirmDeleteOpen(false)
      onOpenChange(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('Failed to delete'))
    }
  }

  const canDelete = isEdit && group.name !== 'default' && !!onDelete

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
        title={
          <span className='inline-flex items-center gap-1.5'>
            <span>
              {isEdit
                ? `${t('Edit group')} · ${group.name}`
                : t('Add model group')}
            </span>
            <FieldHelpTooltip>
              {t(
                'Configure pricing multiplier, user visibility, and display description for this model group.'
              )}
            </FieldHelpTooltip>
          </span>
        }
        contentClassName='sm:max-w-[440px]'
        contentHeight='auto'
        footer={
          <div className='flex w-full items-center justify-between gap-2'>
            <div>
              {canDelete && (
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  className='text-destructive hover:bg-destructive/10 hover:text-destructive'
                  disabled={isSaving}
                  onClick={() => setConfirmDeleteOpen(true)}
                >
                  <Trash2 className='mr-1.5 size-3.5' />
                  {t('Delete group')}
                </Button>
              )}
            </div>
            <div className='flex items-center gap-2'>
              <Button
                type='button'
                variant='outline'
                onClick={() => onOpenChange(false)}
              >
                {t('Cancel')}
              </Button>
              <Button
                type='submit'
                form='model-group-edit-form'
                disabled={isSaving}
              >
                {isSaving ? t('Saving...') : t('Save')}
              </Button>
            </div>
          </div>
        }
      >
        <form
          id='model-group-edit-form'
          onSubmit={handleSubmit}
          className='space-y-4'
        >
          <div className='space-y-1.5'>
            <Label htmlFor='mg-name'>{t('Group Name')}</Label>
            <Input
              id='mg-name'
              value={name}
              disabled={isEdit && group.name === 'default'}
              onChange={(e) => setName(e.target.value)}
              placeholder='e.g., standard, fast, claude-pro'
            />
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='mg-ratio'>{t('Group Ratio')}</Label>
            <div className='flex items-center gap-2'>
              <Input
                id='mg-ratio'
                type='number'
                min={0}
                step='0.01'
                value={ratio}
                onChange={(e) => setRatio(e.target.value)}
              />
              <span className='text-muted-foreground shrink-0 text-xs'>
                × {t('base price')}
              </span>
            </div>
          </div>

          <div className='flex items-center justify-between gap-4 rounded-lg border px-3 py-2.5'>
            <div className='flex items-center gap-1.5'>
              <Label htmlFor='mg-selectable' className='text-sm font-medium'>
                {t('User selectable')}
              </Label>
              <FieldHelpTooltip>
                {t(
                  'Allow users to pick this group when creating API keys and view it on pricing.'
                )}
              </FieldHelpTooltip>
            </div>
            <Switch
              id='mg-selectable'
              checked={selectable}
              onCheckedChange={setSelectable}
            />
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='mg-desc'>{t('Description')}</Label>
            <Input
              id='mg-desc'
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t(
                'Short description shown to users (e.g., High-speed official route)'
              )}
              disabled={!selectable}
            />
          </div>

          {error && <p className='text-destructive text-xs'>{error}</p>}
        </form>
      </Dialog>

      <ConfirmDialog
        open={confirmDeleteOpen}
        onOpenChange={setConfirmDeleteOpen}
        title={t('Delete model group?')}
        desc={
          channelCount > 0
            ? t(
                'This group currently has {{count}} bound channels. Deleting its pricing config will remove it from selectable groups while channel bindings remain untouched.',
                { count: channelCount }
              )
            : t(
                'Remove this group from group ratios and user-selectable groups.'
              )
        }
        destructive
        isLoading={isSaving}
        handleConfirm={handleConfirmDelete}
        confirmText={t('Delete')}
      />
    </>
  )
}

type AutoGroupConfigDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  defaultUseAutoGroup: boolean
  autoGroups: string[]
  availableGroups: string[]
  isSaving: boolean
  onSave: (payload: {
    defaultUseAutoGroup: boolean
    autoGroups: string[]
  }) => Promise<void>
}

export function AutoGroupConfigDialog({
  open,
  onOpenChange,
  defaultUseAutoGroup,
  autoGroups,
  availableGroups,
  isSaving,
  onSave,
}: AutoGroupConfigDialogProps) {
  const { t } = useTranslation()
  const [enabled, setEnabled] = useState(defaultUseAutoGroup)
  const [order, setOrder] = useState<string[]>(autoGroups)
  const [groupToAdd, setGroupToAdd] = useState<string>('')

  useEffect(() => {
    if (!open) return
    setEnabled(defaultUseAutoGroup)
    setOrder(autoGroups.filter((g) => g && g !== 'auto'))
    setGroupToAdd('')
  }, [autoGroups, defaultUseAutoGroup, open])

  const addableGroups = useMemo(
    () =>
      availableGroups.filter(
        (g) => g && g !== 'auto' && !order.includes(g)
      ),
    [availableGroups, order]
  )

  const move = (index: number, delta: -1 | 1) => {
    const target = index + delta
    if (target < 0 || target >= order.length) return
    const next = [...order]
    const [item] = next.splice(index, 1)
    next.splice(target, 0, item)
    setOrder(next)
  }

  const handleAdd = () => {
    if (!groupToAdd || order.includes(groupToAdd)) return
    setOrder([...order, groupToAdd])
    setGroupToAdd('')
  }

  const handleSave = async () => {
    try {
      await onSave({
        defaultUseAutoGroup: enabled,
        autoGroups: order,
      })
      toast.success(t('Auto group settings saved'))
      onOpenChange(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('Failed to save'))
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        <span className='inline-flex items-center gap-1.5'>
          <span>{t('Auto group settings')}</span>
          <FieldHelpTooltip>
            {t(
              'When enabled, the built-in "auto" group is provided automatically without manual creation and routes across groups in order.'
            )}
          </FieldHelpTooltip>
        </span>
      }
      contentClassName='sm:max-w-[460px]'
      contentHeight='auto'
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            onClick={() => onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button type='button' disabled={isSaving} onClick={handleSave}>
            {isSaving ? t('Saving...') : t('Save')}
          </Button>
        </>
      }
    >
      <div className='space-y-4'>
        <div className='flex items-center justify-between gap-4 rounded-lg border px-3.5 py-2.5'>
          <div className='flex items-center gap-1.5 text-sm font-medium'>
            <Sparkles className='text-primary size-3.5' />
            <span>{t('Enable built-in auto group')}</span>
            <FieldHelpTooltip>
              {t(
                'Automatically exposes the system "auto" group to users and assigns it as the default group for new tokens.'
              )}
            </FieldHelpTooltip>
          </div>
          <Switch checked={enabled} onCheckedChange={setEnabled} />
        </div>

        <div className='space-y-2'>
          <div className='flex items-center justify-between'>
            <Label className='text-xs font-medium'>
              {t('Auto group fallback order')}
            </Label>
            <span className='text-muted-foreground text-[11px]'>
              {t('Tried from top to bottom')}
            </span>
          </div>

          <div className='space-y-1.5 rounded-lg border p-2'>
            {order.length === 0 ? (
              <p className='text-muted-foreground py-3 text-center text-xs'>
                {t('No fallback groups configured yet.')}
              </p>
            ) : (
              order.map((groupName, idx) => (
                <div
                  key={groupName}
                  className='bg-muted/35 flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-sm'
                >
                  <div className='flex items-center gap-2'>
                    <Badge
                      variant='outline'
                      className='h-5 min-w-5 justify-center px-1 font-mono text-[11px]'
                    >
                      {idx + 1}
                    </Badge>
                    <span className='font-medium'>{groupName}</span>
                  </div>
                  <div className='flex items-center gap-0.5'>
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon'
                      className='size-7'
                      disabled={idx === 0}
                      onClick={() => move(idx, -1)}
                    >
                      <ArrowUp className='size-3.5' />
                    </Button>
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon'
                      className='size-7'
                      disabled={idx === order.length - 1}
                      onClick={() => move(idx, 1)}
                    >
                      <ArrowDown className='size-3.5' />
                    </Button>
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon'
                      className='text-muted-foreground hover:text-destructive size-7'
                      onClick={() =>
                        setOrder(order.filter((g) => g !== groupName))
                      }
                    >
                      <Trash2 className='size-3.5' />
                    </Button>
                  </div>
                </div>
              ))
            )}
          </div>

          {addableGroups.length > 0 && (
            <div className='flex items-center gap-2'>
              <Select
                items={addableGroups.map((g) => ({ value: g, label: g }))}
                value={groupToAdd || null}
                onValueChange={(next) => setGroupToAdd(next ?? '')}
              >
                <SelectTrigger className='flex-1'>
                  <SelectValue placeholder={t('Select a group to append')} />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    {addableGroups.map((g) => (
                      <SelectItem key={g} value={g}>
                        {g}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <Button
                type='button'
                variant='outline'
                size='sm'
                disabled={!groupToAdd}
                onClick={handleAdd}
              >
                <Plus className='mr-1 size-3.5' />
                {t('Add')}
              </Button>
            </div>
          )}
        </div>
      </div>
    </Dialog>
  )
}

type MembershipGroupsPanelProps = {
  modelGroups: ModelGroupConfig[]
  rawTopupGroupRatio: string
  rawGroupGroupRatio: string
  rawGroupSpecialUsableGroup: string
  isSaving: boolean
  onSave: (payload: {
    TopupGroupRatio: string
    GroupGroupRatio: string
    GroupSpecialUsableGroup: string
  }) => Promise<void>
}

export function MembershipGroupsPanel({
  modelGroups,
  rawTopupGroupRatio,
  rawGroupGroupRatio,
  rawGroupSpecialUsableGroup,
  isSaving,
  onSave,
}: MembershipGroupsPanelProps) {
  const { t } = useTranslation()
  const [mode, setMode] = useState<'visual' | 'json'>('visual')
  const [topup, setTopup] = useState(rawTopupGroupRatio)
  const [overrides, setOverrides] = useState(rawGroupGroupRatio)
  const [special, setSpecial] = useState(rawGroupSpecialUsableGroup)
  const [jsonError, setJsonError] = useState('')

  useEffect(() => {
    setTopup(rawTopupGroupRatio)
    setOverrides(rawGroupGroupRatio)
    setSpecial(rawGroupSpecialUsableGroup)
  }, [rawGroupGroupRatio, rawGroupSpecialUsableGroup, rawTopupGroupRatio])

  const isDirty = useMemo(() => {
    const norm = (s: string) => {
      try {
        return JSON.stringify(JSON.parse(s))
      } catch {
        return s.trim()
      }
    }
    return (
      norm(topup) !== norm(rawTopupGroupRatio) ||
      norm(overrides) !== norm(rawGroupGroupRatio) ||
      norm(special) !== norm(rawGroupSpecialUsableGroup)
    )
  }, [
    overrides,
    rawGroupGroupRatio,
    rawGroupSpecialUsableGroup,
    rawTopupGroupRatio,
    special,
    topup,
  ])

  const handleSave = async () => {
    try {
      JSON.parse(topup)
      JSON.parse(overrides)
      JSON.parse(special)
      setJsonError('')
    } catch {
      setJsonError(t('JSON is invalid. Please check the syntax.'))
      return
    }
    try {
      await onSave({
        TopupGroupRatio: topup,
        GroupGroupRatio: overrides,
        GroupSpecialUsableGroup: special,
      })
      toast.success(t('Membership groups saved'))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('Failed to save'))
    }
  }

  const actionControls = (
    <>
      <Button
        type='button'
        variant='outline'
        size='sm'
        className='h-8 gap-1.5 text-xs'
        onClick={() => setMode((m) => (m === 'visual' ? 'json' : 'visual'))}
      >
        {mode === 'visual' ? (
          <>
            <Code2 className='size-3.5' />
            JSON
          </>
        ) : (
          <>
            <Eye className='size-3.5' />
            {t('Visual')}
          </>
        )}
      </Button>
      <Button
        type='button'
        size='sm'
        className='h-8 gap-1.5 text-xs'
        disabled={isSaving || !isDirty}
        onClick={handleSave}
      >
        <Save className='size-3.5' />
        {isSaving ? t('Saving...') : t('Save changes')}
      </Button>
    </>
  )

  return (
    <div className='space-y-3'>
      {jsonError && <p className='text-destructive text-xs'>{jsonError}</p>}

      {mode === 'visual' ? (
        <UserRoleGroupsSection
          modelGroups={modelGroups.map((g) => ({ name: g.name, ratio: g.ratio }))}
          topupGroupRatio={topup}
          groupGroupRatio={overrides}
          groupSpecialUsableGroup={special}
          headerExtra={actionControls}
          onChange={(field, value) => {
            if (field === 'TopupGroupRatio') setTopup(value)
            else if (field === 'GroupGroupRatio') setOverrides(value)
            else if (field === 'GroupSpecialUsableGroup') setSpecial(value)
          }}
        />
      ) : (
        <div className='space-y-3'>
          <div className='flex items-center justify-end gap-2'>
            {actionControls}
          </div>
          <div className='grid gap-4 lg:grid-cols-3'>
            <div className='space-y-1.5'>
              <Label className='text-xs'>{t('Top-up group ratios')}</Label>
              <Textarea
                rows={10}
                className='font-mono text-xs'
                value={topup}
                onChange={(e) => setTopup(e.target.value)}
              />
            </div>
            <div className='space-y-1.5'>
              <Label className='text-xs'>{t('Inter-group overrides')}</Label>
              <Textarea
                rows={10}
                className='font-mono text-xs'
                value={overrides}
                onChange={(e) => setOverrides(e.target.value)}
              />
            </div>
            <div className='space-y-1.5'>
              <Label className='text-xs'>{t('Special usable group rules')}</Label>
              <Textarea
                rows={10}
                className='font-mono text-xs'
                value={special}
                onChange={(e) => setSpecial(e.target.value)}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
