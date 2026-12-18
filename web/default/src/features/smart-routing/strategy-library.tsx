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
import { CopyPlus, Pencil, Plus, Save, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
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
  type StrategySource,
} from './strategy'
import { StrategyFields, StrategyTabs, selectClass } from './strategy-fields'
import {
  useDefaultQuestion,
  useRouteStrategies,
  strategiesKey,
  strategiesUrl,
} from './use-route-strategies'

export function StrategyLibrary(props: { active: boolean; canEdit: boolean }) {
  const { t } = useTranslation()
  const query = useRouteStrategies({ sources: true, enabled: props.active })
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
  sources,
  active,
  canEdit,
}: {
  items: SharedStrategy[]
  sources: StrategySource[]
  active: boolean
  canEdit: boolean
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const question = useDefaultQuestion()
  const blank = () => ({
    id: 0,
    name: '',
    revision: '',
    settings: strategyDefaults(balancedStrategy(), question),
  })
  // Hold the loaded revision until the user explicitly selects a different
  // template. A background refresh must never rebase an unsaved edit.
  const [selected, setSelected] = useState<SharedStrategy>(
    () => items[0] ?? blank()
  )
  const [name, setName] = useState(selected.name)
  const [tab, setTab] = useState('strategy')
  const [deletion, setDeletion] = useState({ open: false, target: selected })
  const [pending, setPending] = useState<SharedStrategy>()
  const [removing, setRemoving] = useState(false)
  // Browser navigation can hide this panel while a dialog is portalled to body.
  // Dismiss the confirmation without discarding the editor draft.
  useEffect(() => {
    if (active) return
    setPending(undefined)
    setDeletion((dialog) => (dialog.open ? { ...dialog, open: false } : dialog))
  }, [active])
  const form = useForm<Policy>({
    resolver: zodResolver(schema),
    defaultValues: initialValues(selected),
  })
  const { isDirty, isSubmitting } = form.formState
  const busy = isSubmitting || removing
  const linkedGroups = [
    ...new Set(
      sources.filter((s) => s.strategy_id === selected.id).map((s) => s.group)
    ),
  ]
  const changed = isDirty || name !== selected.name
  const outdated =
    !!selected.id &&
    !items.some((p) => p.id === selected.id && p.revision === selected.revision)
  function open(item: SharedStrategy) {
    setSelected(item)
    setPending(undefined)
    setName(item.name)
    setTab('strategy')
    form.reset(initialValues(item))
  }
  function choose(item: SharedStrategy) {
    if (changed) setPending(item)
    else open(item)
  }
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
      const key = name.trim()
      if (!key || items.some((p) => p.id !== selected.id && p.name === key)) {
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
              <span className='block font-medium break-all'>{p.name}</span>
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
            </button>
          ))}
          {!items.length && (
            <p className='text-muted-foreground py-3 text-center text-xs'>
              {t('No saved strategies yet')}
            </p>
          )}
        </div>
        {canEdit && !!sources.length && (
          <label className='block space-y-2 border-t pt-3 text-xs font-medium'>
            {t('Import from a group')}
            <select
              value=''
              disabled={busy}
              className={selectClass}
              onChange={(e) => {
                const source = sources[Number(e.target.value)]
                if (!source || !e.target.value) return
                choose({
                  id: 0,
                  revision: '',
                  name: source.name || source.group,
                  settings: source.settings,
                })
              }}
            >
              <option value=''>{t('Select a group strategy')}</option>
              {sources.map((p, index) => (
                <option key={JSON.stringify([p.group, p.name])} value={index}>
                  {p.group} · {p.name || t('Current settings')}
                </option>
              ))}
            </select>
          </label>
        )}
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
                <Button
                  type='button'
                  variant='ghost'
                  className='text-destructive'
                  disabled={busy || outdated}
                  onClick={() => setDeletion({ open: true, target: selected })}
                >
                  <Trash2 />
                  {t('Delete')}
                </Button>
              </div>
            )}
          </div>
          {linkedGroups.length > 0 && (
            <div className='flex flex-wrap gap-2 items-center text-xs text-muted-foreground'>
              {t('Groups')}
              {linkedGroups.map((group) => (
                <span
                  key={group}
                  className='rounded-full bg-primary/10 text-primary px-2.5 py-1 font-medium'
                >
                  {group}
                </span>
              ))}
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
              {t('Saving updates all groups linked to this strategy.')}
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
        title={t('Delete strategy “{{name}}”?', { name: deletion.target.name })}
        desc={t(
          'Linked groups will keep their current settings as local strategies.'
        )}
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
