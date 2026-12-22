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
import { useEffect, useMemo, useState } from 'react'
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
import { UserRoleGroupsSection } from '@/features/system-settings/models/user-role-groups-section'

import type { ModelGroupConfig } from './use-group-config-options'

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
        t(
          'auto is reserved for system auto-group and needs no manual creation.'
        )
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
        title={`${t('Delete model group?')} · ${group?.name ?? ''}`}
        desc={
          channelCount > 0
            ? t(
                'This group will be removed from {{count}} channels. Channels left without a group will be disabled but kept.',
                { count: channelCount }
              )
            : t(
                'This group will be removed from all linked channels. Channels left without a group will be disabled but kept.'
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
      availableGroups.filter((g) => g && g !== 'auto' && !order.includes(g)),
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
          modelGroups={modelGroups.map((g) => ({
            name: g.name,
            ratio: g.ratio,
          }))}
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
              <Label className='text-xs'>
                {t('Special usable group rules')}
              </Label>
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
