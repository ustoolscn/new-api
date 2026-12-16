/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Play, Plus, Timer, Eye, EyeOff, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import dayjs from '@/lib/dayjs'

import {
  getSchedule,
  saveSchedules,
  runNow,
  getAdminResults,
  moderate,
  type Schedule,
  type Settings,
  type PelicanResult,
} from './api'
import { Caption, Illustration } from './index'

export function ScheduleDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const [results, setResults] = useState(false)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[92dvh] max-w-[96vw] grid-cols-1 gap-4 overflow-y-auto sm:max-w-3xl'>
        <DialogHeader className='pr-5 text-left'>
          <DialogTitle>{t('IQ Test')}</DialogTitle>
          <DialogDescription>
            {t(
              'Enabling the test or changing the target starts a run. Each run uses upstream quota and publishes the group, model and drawing.'
            )}
          </DialogDescription>
        </DialogHeader>
        <div className='flex flex-wrap items-center gap-2'>
          <Button
            size='sm'
            variant={results ? 'outline' : 'default'}
            onClick={() => setResults(false)}
          >
            {t('Test tasks')}
          </Button>
          <Button
            size='sm'
            variant={results ? 'default' : 'outline'}
            onClick={() => setResults(true)}
          >
            {t('Test results')}
          </Button>
          <Link
            className='text-primary ml-auto text-xs underline'
            to='/service-status'
          >
            {t('View public results')}
          </Link>
        </div>
        {results ? <ResultManager open={open} /> : <TaskManager />}
      </DialogContent>
    </Dialog>
  )
}

function RunTestButton({
  schedule,
  busy,
}: {
  schedule: Schedule
  busy: boolean
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const run = useMutation({
    mutationFn: runNow,
    onSuccess: async () => {
      toast.success(t('Submitted'))
      await client.invalidateQueries({ queryKey: ['channel', 'iq-test'] })
    },
    onError: (e) => toast.error(e.message),
  })
  return (
    <Button
      className='h-10 flex-1 sm:flex-none'
      disabled={busy || run.isPending}
      onClick={() => run.mutate(schedule)}
    >
      <Play />
      {t('Run now')}
    </Button>
  )
}

function TaskManager() {
  const { t } = useTranslation()
  const [editing, setEditing] = useState<{ index: number; draft: Schedule }>()
  const [remove, setRemove] = useState<number>()
  const settings = useQuery({
    queryKey: ['channel', 'iq-test'],
    queryFn: getSchedule,
    refetchInterval: editing || remove !== undefined ? false : 5000,
  })
  const save = useMutation({
    mutationFn: saveSchedules,
    onSuccess: async () => {
      await settings.refetch()
      setEditing(undefined)
      setRemove(undefined)
      toast.success(t('Saved successfully'))
    },
    onError: (e) => toast.error(e.message),
  })
  if (!settings.data) {
    return <p>{settings.isError ? t('Request failed') : t('Loading...')}</p>
  }
  const data = settings.data
  const schedules = data.tasks.map((task) => task.schedule)
  if (editing) {
    return (
      <ScheduleForm
        settings={data}
        draft={editing.draft}
        pending={save.isPending}
        onCancel={() => setEditing(undefined)}
        onSave={(draft) => {
          if (
            schedules.some(
              (s, i) =>
                i !== editing.index &&
                s.group === draft.group &&
                s.model === draft.model
            )
          ) {
            toast.error(`${t('Duplicate')} · ${draft.group} / ${draft.model}`)
            return
          }
          schedules[editing.index] = draft
          save.mutate(schedules)
        }}
      />
    )
  }
  const labels = {
    pending: t('Submitted'),
    running: t('Running'),
    failed: t('Failed'),
    succeeded: t('Success'),
  }
  return (
    <div className='grid min-w-0 gap-3'>
      <Button
        variant='outline'
        className='h-10 border-dashed'
        onClick={() =>
          setEditing({
            index: schedules.length,
            draft: {
              group: '',
              model: '',
              enabled: false,
              minutes: 60,
              prompt: data.default_prompt,
              reasoning_effort: 'default',
            },
          })
        }
      >
        <Plus />
        {t('Add test')}
      </Button>
      {data.tasks.map(({ schedule: s, status, updated_at, error }, i) => (
        <article
          className='min-w-0 space-y-3 rounded-xl border p-4'
          key={JSON.stringify([s.group, s.model])}
        >
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <h3 className='min-w-0 font-semibold wrap-anywhere'>
              {s.group}{' '}
              <span className='text-muted-foreground text-sm font-normal'>
                / {s.model}
              </span>
            </h3>
            <span className='bg-muted inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs'>
              <Timer size={13} />
              {s.enabled ? `${s.minutes} ${t('Minutes')}` : t('Manual only')}
            </span>
          </div>
          <p className='text-muted-foreground text-xs'>
            {t('Reasoning level')} ·{' '}
            {s.reasoning_effort === 'default'
              ? t('Default')
              : s.reasoning_effort}
            {status && (
              <>
                {' '}
                · {labels[status]} ·{' '}
                {dayjs.unix(updated_at ?? 0).format('MM-DD HH:mm:ss')}
              </>
            )}
          </p>
          {error && <p className='text-destructive text-xs'>{error}</p>}
          <div className='flex flex-wrap gap-2'>
            <RunTestButton
              schedule={s}
              busy={status === 'pending' || status === 'running'}
            />
            <Button
              className='h-10'
              variant='outline'
              onClick={() => setEditing({ index: i, draft: s })}
            >
              {t('Edit')}
            </Button>
            <Button
              className='h-10'
              variant='ghost'
              aria-label={t('Remove')}
              onClick={() => setRemove(i)}
            >
              <Trash2 />
            </Button>
          </div>
        </article>
      ))}
      <ConfirmDialog
        open={remove !== undefined}
        onOpenChange={(open) => {
          if (!open) setRemove(undefined)
        }}
        title={t('Remove')}
        desc={
          remove === undefined
            ? ''
            : `${schedules[remove]?.group} / ${schedules[remove]?.model}`
        }
        destructive
        confirmText={t('Remove')}
        isLoading={save.isPending}
        handleConfirm={() =>
          save.mutate(schedules.filter((_, i) => i !== remove))
        }
      />
    </div>
  )
}

function ScheduleForm({
  settings,
  draft,
  pending,
  onSave,
  onCancel,
}: {
  settings: Settings
  draft: Schedule
  pending: boolean
  onSave: (s: Schedule) => void
  onCancel: () => void
}) {
  const { t } = useTranslation()
  const [s, set] = useState(draft)
  const models = Object.hasOwn(settings.targets, s.group)
    ? settings.targets[s.group]
    : []
  const select =
    'bg-background h-10 w-full min-w-0 rounded-md border px-2 text-sm'
  return (
    <form
      className='grid min-w-0 gap-4 text-sm'
      onSubmit={(event) => {
        event.preventDefault()
        onSave(s)
      }}
    >
      <div className='grid min-w-0 gap-3 sm:grid-cols-2'>
        <label className='grid min-w-0 gap-2'>
          {t('Group')}
          <select
            className={select}
            required
            value={s.group}
            onChange={(e) => set({ ...s, group: e.target.value, model: '' })}
          >
            <option value=''>{t('Select a group')}</option>
            {Object.keys(settings.targets)
              .sort()
              .map((g) => (
                <option key={g}>{g}</option>
              ))}
          </select>
        </label>
        <label className='grid min-w-0 gap-2'>
          {t('Model')}
          <select
            className={select}
            required
            value={s.model}
            onChange={(e) => set({ ...s, model: e.target.value })}
          >
            <option value=''>{t('Select a model')}</option>
            {models.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
      </div>
      <label className='grid min-w-0 gap-2'>
        {t('Reasoning level')}
        <select
          className={select}
          value={s.reasoning_effort}
          onChange={(e) => set({ ...s, reasoning_effort: e.target.value })}
        >
          {settings.efforts.map((level) => (
            <option value={level} key={level}>
              {level === 'default' ? t('Default') : level}
            </option>
          ))}
        </select>
      </label>
      <div className='grid gap-2'>
        <div className='flex items-center justify-between'>
          <label htmlFor='iq-prompt'>{t('Test prompt')}</label>
          <Button
            type='button'
            size='sm'
            variant='ghost'
            onClick={() => set({ ...s, prompt: settings.default_prompt })}
          >
            {t('Reset to default')}
          </Button>
        </div>
        <Textarea
          id='iq-prompt'
          rows={4}
          className='min-h-28'
          value={s.prompt}
          onChange={(e) => set({ ...s, prompt: e.target.value })}
          required
        />
        <p className='text-muted-foreground text-xs'>
          {t(
            'Use self-contained HTML with inline SVG, CSS, JavaScript or canvas. Embed all assets.'
          )}
        </p>
      </div>
      <div className='bg-muted/40 grid gap-3 rounded-lg p-3'>
        <div className='flex items-center justify-between'>
          <label htmlFor='iq-enabled'>{t('Scheduled test')}</label>
          <Switch
            id='iq-enabled'
            checked={s.enabled}
            onCheckedChange={(enabled) =>
              set({ ...s, enabled, minutes: s.minutes || 60 })
            }
          />
        </div>
        {s.enabled && (
          <label className='grid gap-2'>
            {t('Interval (minutes)')}
            <Input
              type='number'
              min={1}
              max={10080}
              required
              value={s.minutes || ''}
              onChange={(e) => set({ ...s, minutes: Number(e.target.value) })}
            />
          </label>
        )}
      </div>
      <div className='flex justify-end gap-2'>
        <Button type='button' variant='outline' onClick={onCancel}>
          {t('Cancel')}
        </Button>
        <Button
          type='submit'
          disabled={pending || !s.prompt.trim() || !models.includes(s.model)}
        >
          {t('Save')}
        </Button>
      </div>
    </form>
  )
}

function ResultManager({ open }: { open: boolean }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [cursors, setCursors] = useState<string[]>([])
  const [remove, setRemove] = useState<PelicanResult>()
  const before = cursors.at(-1)
  const results = useQuery({
    queryKey: ['channel', 'iq-results', before],
    queryFn: () => getAdminResults(before),
    refetchInterval: 15000,
  })
  const action = useMutation({
    mutationFn: moderate,
    onSuccess: async () => {
      setRemove(undefined)
      await Promise.all([
        client.invalidateQueries({ queryKey: ['channel', 'iq-results'] }),
        client.invalidateQueries({ queryKey: ['iq-test'] }),
      ])
    },
    onError: (e) => toast.error(e.message),
  })
  const items = results.data?.items ?? []
  const last = items.at(-1)
  return (
    <div className='grid min-w-0 gap-3'>
      {results.isPending && <p>{t('Loading...')}</p>}
      {results.isError && <p role='alert'>{t('Request failed')}</p>}
      {results.data && !items.length && <p>{t('No test results yet')}</p>}
      <div className='grid min-w-0 gap-3 sm:grid-cols-2'>
        {items.map((item) => (
          <article
            key={item.id}
            className='min-w-0 overflow-hidden rounded-xl border'
          >
            <div className='flex justify-between gap-2 p-3 text-sm font-medium'>
              <span className='truncate'>{item.group}</span>
              {item.hidden && (
                <EyeOff className='size-4' aria-label={t('Hidden')} />
              )}
            </div>
            <div className='border-y'>
              <Illustration
                result={item}
                controls
                suspended={!open || !!remove}
              />
            </div>
            <Caption result={item} />
            <div className='flex gap-2 px-3 pb-3'>
              <Button
                className='h-10 flex-1'
                variant='outline'
                disabled={action.isPending}
                onClick={() =>
                  action.mutate({
                    id: item.id,
                    action: item.hidden ? 'show' : 'hide',
                  })
                }
              >
                {item.hidden ? <Eye /> : <EyeOff />}
                {item.hidden ? t('Show') : t('Hide')}
              </Button>
              <Button
                className='text-destructive h-10'
                variant='ghost'
                disabled={action.isPending}
                onClick={() => setRemove(item)}
              >
                <Trash2 />
                {t('Delete')}
              </Button>
            </div>
          </article>
        ))}
      </div>
      <div className='flex justify-between'>
        <Button
          disabled={!before}
          variant='outline'
          onClick={() => setCursors(cursors.slice(0, -1))}
        >
          {t('Previous')}
        </Button>
        <Button
          disabled={!results.data?.more}
          variant='outline'
          onClick={() => {
            if (last) setCursors([...cursors, last.id])
          }}
        >
          {t('Next')}
        </Button>
      </div>
      <ConfirmDialog
        open={!!remove}
        onOpenChange={(open) => {
          if (!open) setRemove(undefined)
        }}
        title={`${t('Delete')} · ${remove?.group ?? ''}`}
        desc={t('This action cannot be undone.')}
        destructive
        confirmText={t('Delete')}
        isLoading={action.isPending}
        handleConfirm={() => {
          if (remove) action.mutate({ id: remove.id, action: 'delete' })
        }}
      />
    </div>
  )
}
