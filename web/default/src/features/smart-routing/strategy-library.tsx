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
import { useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { CopyPlus, Pencil, Plus, Save, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'

import { rankings } from './rankings'
import {
  schema,
  strategy,
  balancedStrategy,
  strategyDefaults,
  type Policy,
  type SharedStrategy,
} from './strategy'
import { StrategyFields, StrategyTabs } from './strategy-fields'
import {
  useDefaultQuestion,
  useRouteStrategies,
  strategiesKey,
  strategiesUrl,
} from './use-route-strategies'

export function StrategyLibrary(props: {
  active: boolean
  canEdit: boolean
  initialStrategyId?: number
}) {
  const { t } = useTranslation()
  const query = useRouteStrategies({ enabled: props.active })
  if (query.data) {
    return <LibraryEditor {...query.data} {...props} />
  }
  if (query.isError) {
    return (
      <Button variant='outline' onClick={() => void query.refetch()}>
        {t('Retry')}
      </Button>
    )
  }
  return t('Loading')
}

function initialValues(item: SharedStrategy): Policy {
  return {
    ...item.settings,
    enabled: false,
    auto: false,
    email: false,
    rules: [],
  }
}

function LibraryEditor({
  items,
  active,
  canEdit,
  initialStrategyId,
}: {
  items: SharedStrategy[]
  active: boolean
  canEdit: boolean
  initialStrategyId?: number
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const question = useDefaultQuestion()
  const defaultLabel = t('Default strategy')
  const displayName = (item: Pick<SharedStrategy, 'is_default' | 'name'>) =>
    item.is_default ? defaultLabel : item.name
  const blank = (): SharedStrategy => ({
    id: 0,
    name: '',
    revision: '',
    is_default: false,
    groups: [],
    settings: strategyDefaults(balancedStrategy(), question),
  })
  // Hold the loaded revision until the user explicitly selects a different
  // strategy. A background refresh must never rebase an unsaved edit.
  const [selected, setSelected] = useState<SharedStrategy>(
    () => items.find((p) => p.id === initialStrategyId) ?? items[0] ?? blank()
  )
  const [name, setName] = useState(selected.name)
  const [tab, setTab] = useState('strategy')
  const [deletion, setDeletion] = useState({ open: false, target: selected })
  const [pending, setPending] = useState<SharedStrategy>()
  const [removing, setRemoving] = useState(false)
  const [handledInitialId, setHandledInitialId] = useState<number | undefined>(
    initialStrategyId
  )
  const form = useForm<Policy>({
    resolver: zodResolver(schema),
    defaultValues: initialValues(selected),
  })
  const { isDirty, isSubmitting } = form.formState
  const busy = isSubmitting || removing
  const liveSelected = items.find((p) => p.id === selected.id)
  const linkedGroups = liveSelected?.groups ?? selected.groups
  const changed = isDirty || (!selected.is_default && name !== selected.name)
  const outdated =
    !!selected.id &&
    !items.some((p) => p.id === selected.id && p.revision === selected.revision)
  const open = useCallback(
    (item: SharedStrategy) => {
      setSelected(item)
      setPending(undefined)
      setName(item.name)
      setTab('strategy')
      form.reset(initialValues(item))
    },
    [form]
  )
  function choose(item: SharedStrategy) {
    if (changed) {
      setPending(item)
    } else {
      open(item)
    }
  }
  // Browser navigation can hide this panel while a dialog is portalled to body.
  // Dismiss the confirmation without discarding the editor draft.
  useEffect(() => {
    if (active) {
      return
    }
    setPending(undefined)
    setDeletion((dialog) => (dialog.open ? { ...dialog, open: false } : dialog))
  }, [active])
  useEffect(() => {
    if (
      !active ||
      !initialStrategyId ||
      initialStrategyId === handledInitialId
    ) {
      return
    }
    const target = items.find((p) => p.id === initialStrategyId)
    if (!target) {
      return
    }
    setHandledInitialId(initialStrategyId)
    if (target.id === selected.id) {
      return
    }
    if (changed) {
      setPending(target)
    } else {
      open(target)
    }
  }, [
    active,
    initialStrategyId,
    handledInitialId,
    items,
    selected.id,
    changed,
    open,
  ])
  function refresh() {
    return Promise.all(
      [
        strategiesKey,
        ['route-overview'],
        ['group-routing'],
        ['route-channel-editor'],
      ].map((queryKey) => client.invalidateQueries({ queryKey }))
    )
  }
  const save = form.handleSubmit(
    async (values) => {
      const key = selected.is_default ? selected.name : name.trim()
      if (
        !selected.is_default &&
        (!key ||
          key === defaultLabel ||
          items.some(
            (p) =>
              p.id !== selected.id &&
              (p.name === key || (p.is_default && key === p.name))
          ))
      ) {
        setTab('strategy')
        toast.error(t('Choose a unique strategy name'))
        return
      }
      if (
        values.iq &&
        (!values.question.trim() ||
          !values.keywords.split(/[,，\n]/).some((word) => word.trim()))
      ) {
        setTab('iq')
        toast.error(t('Enter a question and at least one keyword.'))
        return
      }
      try {
        const { data } = await api.put<{
          success: boolean
          message: string
          data: SharedStrategy
        }>(strategiesUrl, {
          id: selected.id,
          revision: selected.revision,
          name: key,
          settings: strategy.parse(values),
        })
        if (!data.success) {
          toast.error(data.message || t('Failed'))
          await refresh()
          return
        }
        await refresh()
        open({
          ...data.data,
          is_default: !!data.data.is_default,
          groups: data.data.groups ?? linkedGroups,
          settings: strategyDefaults(data.data.settings, question),
        })
        toast.success(t('Saved successfully'))
      } catch {
        toast.error(t('Failed'))
      }
    },
    (errors) => {
      if (
        Object.keys(errors).some(
          (key) =>
            key.startsWith('iq') || key === 'keywords' || key === 'question'
        )
      ) {
        setTab('iq')
      } else if (
        errors.parallel_limit ||
        errors.cost_band_percent ||
        errors.rank_order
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
  async function remove() {
    if (!active || !canEdit || !deletion.open || busy) return
    const { target } = deletion
    if (target.is_default) return
    setRemoving(true)
    try {
      const { data } = await api.delete(strategiesUrl, {
        params: { id: target.id, revision: target.revision },
      })
      if (data.success) {
        open(items.find((p) => p.id !== target.id) ?? blank())
        toast.success(t('Deleted successfully'))
      } else {
        toast.error(data.message || t('Failed'))
      }
      await refresh()
    } catch {
      toast.error(t('Failed'))
    } finally {
      setDeletion({ open: false, target })
      setRemoving(false)
    }
  }
  const deleteTargetGroups =
    items.find((p) => p.id === deletion.target.id)?.groups ??
    deletion.target.groups
  let saveHint = t('Saving updates all groups linked to this strategy.')
  if (selected.is_default) {
    saveHint = t(
      'Saving updates all groups using the default strategy, including unconfigured groups.'
    )
  } else if (linkedGroups.length > 0) {
    saveHint = t('Saving updates all {{count}} groups using this strategy.', {
      count: linkedGroups.length,
    })
  }
  return (
    <div className='grid max-w-7xl items-start gap-5 text-sm lg:grid-cols-[17rem_minmax(0,1fr)]'>
      <aside className='min-w-0 space-y-3 rounded-xl border p-3'>
        <div className='flex items-center justify-between gap-2'>
          <h2 className='font-semibold'>
            {t('Saved strategies')} · {items.length}
          </h2>
          {canEdit && (
            <Button size='sm' disabled={busy} onClick={() => choose(blank())}>
              <Plus />
              {t('New strategy')}
            </Button>
          )}
        </div>
        <div className='grid max-h-[45dvh] gap-1.5 overflow-y-auto sm:grid-cols-2 lg:max-h-[58dvh] lg:grid-cols-1'>
          {items.map((p) => (
            <button
              key={p.id}
              type='button'
              disabled={busy}
              aria-pressed={selected.id === p.id}
              className='hover:bg-muted/50 aria-pressed:border-primary/35 aria-pressed:bg-primary/5 min-w-0 cursor-pointer space-y-1 rounded-lg border border-transparent p-2.5 text-left'
              onClick={() => choose(p)}
            >
              <span className='flex items-center gap-1.5 font-medium break-all'>
                <span className='min-w-0 flex-1'>{displayName(p)}</span>
                {p.is_default && (
                  <span className='bg-primary/10 text-primary shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium'>
                    {t('Default')}
                  </span>
                )}
              </span>
              <span className='text-muted-foreground block text-xs'>
                {p.settings.rank_order
                  .map((key) => t(rankings[key]))
                  .join(' → ')}
              </span>
              <span className='text-muted-foreground flex flex-wrap gap-1.5 text-xs tabular-nums'>
                <span>≥ {p.settings.success}%</span>
                {p.settings.rank_order[0] === 'cost' &&
                  p.settings.cost_band_percent > 0 && (
                    <span>
                      · {t('Cost multiplier')} +{p.settings.cost_band_percent}%
                    </span>
                  )}
                <span>· TTFT P50 ≤ {p.settings.latency / 1000} s</span>
              </span>
              <span className='text-muted-foreground block text-xs tabular-nums'>
                {t('Groups')} · {p.groups.length}
              </span>
            </button>
          ))}
        </div>
      </aside>
      {(canEdit || selected.id > 0) && (
        <form
          className='min-w-0 space-y-4'
          noValidate
          onSubmit={(event) => {
            if (!canEdit || busy || outdated) event.preventDefault()
            else void save(event)
          }}
        >
          <div className='flex flex-wrap items-center justify-between gap-3'>
            {selected.is_default ? (
              <div className='min-w-0 flex-1 space-y-1'>
                <div className='flex flex-wrap items-center gap-2'>
                  <h3 className='text-base font-semibold'>{defaultLabel}</h3>
                  <span className='bg-primary/10 text-primary rounded-full px-2.5 py-0.5 text-xs font-medium'>
                    {t('Default')}
                  </span>
                </div>
                <p className='text-muted-foreground text-xs'>
                  {t(
                    'All groups without another strategy assigned use this default strategy.'
                  )}
                </p>
              </div>
            ) : (
              <label className='min-w-0 flex-1 space-y-1.5 text-sm font-medium'>
                <span className='flex items-center gap-1.5'>
                  <Pencil className='size-3.5' />
                  {t('Strategy name')}
                </span>
                <Input
                  className='max-w-sm'
                  required
                  disabled={!canEdit || busy}
                  maxLength={40}
                  value={name}
                  placeholder={t('Strategy name')}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
            )}
            {canEdit && !!selected.id && (
              <div className='flex flex-wrap gap-2'>
                <Button
                  type='button'
                  variant='outline'
                  disabled={busy}
                  onClick={() => {
                    const settings = strategy.safeParse(form.getValues())
                    if (settings.success) {
                      open({ ...blank(), settings: settings.data })
                    } else {
                      toast.error(
                        t(
                          'Check values. The window must cover at least one probe interval.'
                        )
                      )
                    }
                  }}
                >
                  <CopyPlus />
                  {t('Save as strategy')}
                </Button>
                {!selected.is_default && (
                  <Button
                    type='button'
                    variant='ghost'
                    className='text-destructive'
                    disabled={busy || outdated}
                    onClick={() =>
                      setDeletion({ open: true, target: selected })
                    }
                  >
                    <Trash2 />
                    {t('Delete')}
                  </Button>
                )}
              </div>
            )}
          </div>
          {selected.id > 0 && (
            <div className='text-muted-foreground flex flex-wrap items-center gap-2 text-xs'>
              <span>
                {t('Groups')} ({linkedGroups.length})
              </span>
              {linkedGroups.length > 0 ? (
                linkedGroups.map((group) =>
                  canEdit && !changed ? (
                    <Link
                      key={group}
                      to='/smart-routing'
                      search={{ group }}
                      className='bg-primary/10 text-primary hover:bg-primary/15 rounded-full px-2.5 py-1 font-medium'
                    >
                      {group}
                    </Link>
                  ) : (
                    <span
                      key={group}
                      className='bg-primary/10 text-primary rounded-full px-2.5 py-1 font-medium'
                    >
                      {group}
                    </span>
                  )
                )
              ) : (
                <span>{t('No groups using this strategy yet.')}</span>
              )}
            </div>
          )}
          <StrategyTabs tab={tab} setTab={setTab} />
          <fieldset disabled={!canEdit || busy} className='min-w-0'>
            <StrategyFields form={form} tab={tab} library selector={null} />
          </fieldset>
          {outdated && (
            <div className='text-destructive text-sm font-medium'>
              {t('This strategy changed. Reselect it or save a copy.')}
            </div>
          )}
          <div className='bg-background bottom-0 flex flex-wrap items-center gap-3 border-t py-3 sm:sticky'>
            <p className='text-muted-foreground min-w-48 flex-1 text-xs'>
              {saveHint}
            </p>
            {canEdit && (
              <Button type='submit' disabled={busy || outdated}>
                <Save />
                {t('Save')}
              </Button>
            )}
          </div>
        </form>
      )}
      <ConfirmDialog
        open={deletion.open}
        onOpenChange={(open) => setDeletion({ ...deletion, open })}
        title={t('Delete strategy “{{name}}”?', {
          name: displayName(deletion.target),
        })}
        desc={
          deleteTargetGroups.length > 0
            ? t(
                '{{count}} groups ({{groups}}) will automatically switch back to the default strategy.',
                {
                  count: deleteTargetGroups.length,
                  groups: deleteTargetGroups.join(', '),
                }
              )
            : t(
                'This strategy is not used by any group and will be permanently deleted.'
              )
        }
        destructive
        confirmText={t('Delete')}
        handleConfirm={() => void remove()}
        isLoading={removing}
      />
      <ConfirmDialog
        open={!!pending}
        onOpenChange={(visible) => {
          if (!visible) setPending(undefined)
        }}
        title={t('Unsaved changes')}
        desc={t('Discard your changes and switch strategies?')}
        handleConfirm={() => {
          if (pending) open(pending)
        }}
      />
    </div>
  )
}
