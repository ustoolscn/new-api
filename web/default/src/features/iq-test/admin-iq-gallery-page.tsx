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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Expand,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Timer,
  Trash2,
  XCircle,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog as BaseDialog,
  DialogContent,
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { hasPermission } from '@/lib/admin-permissions'
import dayjs from '@/lib/dayjs'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import {
  getAdminResults,
  getSchedule,
  moderate,
  runNow,
  saveSchedules,
  type PelicanResult,
  type Schedule,
  type Settings,
} from './api'
import { Illustration } from './index'

const SCHEDULE_INTERVAL_PRESETS = [30, 60, 360, 1440] as const

const PROMPT_PRESETS = [
  {
    key: 'ocean',
    labelKey: 'Ocean Whale SVG',
    prompt:
      'Create a self-contained animated SVG (960x540 viewBox) depicting a humpback whale breaching out of bioluminescent deep ocean waves under a starry sky, with smooth looping water ripples and rising bubbles.',
  },
  {
    key: 'clock',
    labelKey: 'Mechanical Clock SVG',
    prompt:
      'Create a self-contained animated SVG (960x540 viewBox) of an intricate brass mechanical skeleton clock with interlocking rotating gears, a swinging pendulum, and sweeping hands.',
  },
  {
    key: 'city',
    labelKey: 'Cyber Skyline SVG',
    prompt:
      'Create a self-contained animated SVG (960x540 viewBox) of a minimalist isometric twilight skyline with glowing train tracks, drifting clouds, and pulsing window lights.',
  },
] as const

export function AdminIQGalleryPage({
  variant = 'page',
  id,
}: {
  variant?: 'page' | 'card'
  id?: string
} = {}) {
  const { t } = useTranslation()
  const [tab, setTab] = useState<'tasks' | 'gallery'>('tasks')
  const queryClient = useQueryClient()

  const canWrite = useAuthStore((s) =>
    hasPermission(s.auth.user, 'iq_test', 'write')
  )

  // Task manager states
  const [taskGroupFilter, setTaskGroupFilter] = useState('')
  const [taskModeFilter, setTaskModeFilter] = useState<
    'all' | 'scheduled' | 'manual'
  >('all')
  const [editingTask, setEditingTask] = useState<{
    index: number
    draft: Schedule
  } | null>(null)
  const [removingTaskIndex, setRemovingTaskIndex] = useState<number | null>(
    null
  )

  // Gallery manager states
  const [cursors, setCursors] = useState<string[]>([])
  const [galleryGroupFilter, setGalleryGroupFilter] = useState('')
  const [galleryVisFilter, setGalleryVisFilter] = useState<
    'all' | 'visible' | 'hidden'
  >('all')
  const [previewResult, setPreviewResult] = useState<PelicanResult | null>(null)
  const [removingResult, setRemovingResult] = useState<PelicanResult | null>(
    null
  )

  const before = cursors.at(-1)

  const settingsQuery = useQuery({
    queryKey: ['channel', 'iq-test'],
    queryFn: getSchedule,
    refetchInterval: editingTask || removingTaskIndex !== null ? false : 5000,
  })

  const resultsQuery = useQuery({
    queryKey: ['channel', 'iq-results', before],
    queryFn: () => getAdminResults(before),
    refetchInterval: previewResult || removingResult ? false : 15000,
  })

  const saveMutation = useMutation({
    mutationFn: saveSchedules,
    onSuccess: async () => {
      await settingsQuery.refetch()
      setEditingTask(null)
      setRemovingTaskIndex(null)
      toast.success(t('Saved successfully'))
    },
    onError: (err: Error) => toast.error(err.message || t('Operation failed')),
  })

  const runMutation = useMutation({
    mutationFn: runNow,
    onSuccess: async () => {
      toast.success(t('Submitted'))
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['channel', 'iq-test'] }),
        queryClient.invalidateQueries({ queryKey: ['channel', 'iq-results'] }),
      ])
    },
    onError: (err: Error) => toast.error(err.message || t('Operation failed')),
  })

  const moderateMutation = useMutation({
    mutationFn: moderate,
    onSuccess: async (_data, vars) => {
      if (vars.action === 'delete') {
        setRemovingResult(null)
        if (previewResult?.id === vars.id) setPreviewResult(null)
      } else if (previewResult?.id === vars.id) {
        setPreviewResult((prev) =>
          prev ? { ...prev, hidden: vars.action === 'hide' } : null
        )
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['channel', 'iq-results'] }),
        queryClient.invalidateQueries({ queryKey: ['iq-test'] }),
      ])
    },
    onError: (err: Error) => toast.error(err.message || t('Operation failed')),
  })

  const settings = settingsQuery.data
  const tasks = useMemo(() => settings?.tasks ?? [], [settings?.tasks])
  const schedules = useMemo(() => tasks.map((item) => item.schedule), [tasks])
  const galleryItems = useMemo(
    () => resultsQuery.data?.items ?? [],
    [resultsQuery.data?.items]
  )

  // KPI summary metrics
  const scheduledCount = useMemo(
    () => tasks.filter((item) => item.schedule.enabled).length,
    [tasks]
  )
  const activeRunCount = useMemo(
    () =>
      tasks.filter(
        (item) => item.status === 'running' || item.status === 'pending'
      ).length,
    [tasks]
  )
  const hiddenResultCount = useMemo(
    () => galleryItems.filter((item) => item.hidden).length,
    [galleryItems]
  )
  const taskGroups = useMemo(
    () => [...new Set(tasks.map((item) => item.schedule.group))].sort(),
    [tasks]
  )
  const galleryGroups = useMemo(
    () => [...new Set(galleryItems.map((item) => item.group))].sort(),
    [galleryItems]
  )

  const filteredTasks = useMemo(() => {
    return tasks
      .map((task, idx) => ({ task, idx }))
      .filter(({ task }) => {
        if (taskGroupFilter && task.schedule.group !== taskGroupFilter) {
          return false
        }
        if (taskModeFilter === 'scheduled' && !task.schedule.enabled) {
          return false
        }
        if (taskModeFilter === 'manual' && task.schedule.enabled) {
          return false
        }
        return true
      })
  }, [taskGroupFilter, taskModeFilter, tasks])

  const filteredResults = useMemo(() => {
    return galleryItems.filter((item) => {
      if (galleryGroupFilter && item.group !== galleryGroupFilter) return false
      if (galleryVisFilter === 'visible' && item.hidden) return false
      if (galleryVisFilter === 'hidden' && !item.hidden) return false
      return true
    })
  }, [galleryGroupFilter, galleryItems, galleryVisFilter])

  const openCreateTask = () => {
    if (!settings) return
    const targetGroups = Object.keys(settings.targets).sort()
    const firstGroup = targetGroups[0] ?? ''
    const firstModel = firstGroup ? (settings.targets[firstGroup]?.[0] ?? '') : ''
    setEditingTask({
      index: schedules.length,
      draft: {
        group: firstGroup,
        model: firstModel,
        enabled: false,
        minutes: 60,
        prompt: settings.default_prompt,
        reasoning_effort: 'default',
      },
    })
  }

  const handleSaveDraft = (draft: Schedule) => {
    if (!editingTask) return
    if (
      schedules.some(
        (s, i) =>
          i !== editingTask.index &&
          s.group === draft.group &&
          s.model === draft.model
      )
    ) {
      toast.error(`${t('Duplicate')} · ${draft.group} / ${draft.model}`)
      return
    }
    const next = [...schedules]
    next[editingTask.index] = draft
    saveMutation.mutate(next)
  }

  const handleRefresh = () => {
    void Promise.all([settingsQuery.refetch(), resultsQuery.refetch()])
  }

  const isRefreshing = settingsQuery.isFetching || resultsQuery.isFetching
  const lastGalleryItem = galleryItems.at(-1)

  const statusMeta = {
    pending: {
      label: t('Submitted'),
      dot: 'bg-sky-500 animate-pulse',
      text: 'text-sky-700 dark:text-sky-300',
    },
    running: {
      label: t('Running'),
      dot: 'bg-primary animate-pulse',
      text: 'text-primary',
    },
    failed: {
      label: t('Failed'),
      dot: 'bg-rose-500',
      text: 'text-destructive',
    },
    succeeded: {
      label: t('Success'),
      dot: 'bg-emerald-500',
      text: 'text-emerald-700 dark:text-emerald-300',
    },
  } as const

  const actionControls = (
    <div className='flex items-center gap-2'>
      <Button
        variant='outline'
        size='sm'
        render={<Link to='/service-status' />}
      >
        <ExternalLink data-icon='inline-start' />
        <span className='max-sm:hidden'>{t('View public results')}</span>
      </Button>
      {canWrite && (
        <Button
          type='button'
          size='sm'
          disabled={!settings}
          onClick={openCreateTask}
        >
          <Plus data-icon='inline-start' />
          <span>{t('Add test')}</span>
        </Button>
      )}
      <Button
        type='button'
        size='icon-sm'
        variant='outline'
        title={t('Refresh')}
        aria-label={t('Refresh')}
        disabled={isRefreshing}
        onClick={handleRefresh}
      >
        <RefreshCw
          className={cn('size-3.5', isRefreshing && 'animate-spin')}
        />
      </Button>
    </div>
  )

  const bodyContent = (
    <div className='space-y-4'>
          {/* Compact 4-cell hairline KPI bar */}
          <div
            data-hairline-surface=''
            className='bg-card/85 grid grid-cols-2 divide-x divide-y rounded-xl border sm:grid-cols-4 sm:divide-y-0'
          >
            <div className='px-4 py-2.5'>
              <div className='text-muted-foreground text-[11px]'>
                {t('Test tasks')}
              </div>
              <div className='mt-0.5 flex items-baseline gap-2 tabular-nums'>
                <span className='text-lg font-semibold'>{tasks.length}</span>
                <span className='text-muted-foreground text-xs'>
                  {t('{{count}} scheduled', { count: scheduledCount })}
                </span>
              </div>
            </div>

            <div className='px-4 py-2.5'>
              <div className='text-muted-foreground text-[11px]'>
                {t('Active runs')}
              </div>
              <div className='mt-0.5 flex items-center gap-2 tabular-nums'>
                <span
                  className={cn(
                    'size-2 rounded-full',
                    activeRunCount > 0
                      ? 'bg-primary animate-pulse'
                      : 'bg-emerald-500'
                  )}
                />
                <span className='text-lg font-semibold'>{activeRunCount}</span>
                <span className='text-muted-foreground text-xs'>
                  {activeRunCount > 0 ? t('Running') : t('Idle')}
                </span>
              </div>
            </div>

            <div className='px-4 py-2.5'>
              <div className='text-muted-foreground text-[11px]'>
                {t('Gallery artworks')}
              </div>
              <div className='mt-0.5 flex items-baseline gap-2 tabular-nums'>
                <span className='text-lg font-semibold'>
                  {galleryItems.length}
                </span>
                <span className='text-muted-foreground text-xs'>
                  {hiddenResultCount > 0
                    ? t('{{count}} hidden', { count: hiddenResultCount })
                    : t('All public')}
                </span>
              </div>
            </div>

            <div className='px-4 py-2.5'>
              <div className='text-muted-foreground text-[11px]'>
                {t('Covered groups')}
              </div>
              <div className='mt-0.5 flex items-baseline gap-2 tabular-nums'>
                <span className='text-lg font-semibold'>
                  {taskGroups.length}
                </span>
                <span className='text-muted-foreground text-xs'>
                  / {Object.keys(settings?.targets ?? {}).length}{' '}
                  {t('Available')}
                </span>
              </div>
            </div>
          </div>

          {/* Flat 2-tab bar with 0px header jitter */}
          <Tabs
            value={tab}
            onValueChange={(value) =>
              setTab(value === 'gallery' ? 'gallery' : 'tasks')
            }
            className='gap-4'
          >
            <div className='flex flex-wrap items-center justify-between gap-2 border-b pb-1'>
              <TabsList
                aria-label={t('IQ Gallery')}
                variant='line'
                className='max-w-full flex-wrap justify-start gap-x-5 gap-y-2 p-0 group-data-horizontal/tabs:h-auto'
              >
                <TabsTrigger className='h-8 flex-none px-0' value='tasks'>
                  {t('Test tasks')}
                  <span className='text-muted-foreground ml-1.5 font-mono text-xs'>
                    {tasks.length}
                  </span>
                </TabsTrigger>
                <TabsTrigger className='h-8 flex-none px-0' value='gallery'>
                  {t('Artwork gallery')}
                  <span className='text-muted-foreground ml-1.5 font-mono text-xs'>
                    {galleryItems.length}
                  </span>
                </TabsTrigger>
              </TabsList>
            </div>

            {/* TAB 1: Test Tasks */}
            <TabsContent value='tasks' className='space-y-3'>
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <div className='flex flex-wrap items-center gap-1.5'>
                  {['', ...taskGroups].map((grp) => (
                    <button
                      key={grp || '__all'}
                      type='button'
                      aria-pressed={taskGroupFilter === grp}
                      onClick={() => setTaskGroupFilter(grp)}
                      className='hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground cursor-pointer rounded-full border px-3 py-1 text-xs font-medium transition-colors'
                    >
                      {grp || t('All Groups')}
                    </button>
                  ))}
                </div>

                <div className='bg-muted/60 inline-flex rounded-lg p-0.5 text-xs'>
                  {(
                    [
                      ['all', t('All')],
                      ['scheduled', t('Scheduled test')],
                      ['manual', t('Manual only')],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type='button'
                      onClick={() => setTaskModeFilter(val)}
                      className={cn(
                        'cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                        taskModeFilter === val
                          ? 'bg-background text-foreground shadow-xs'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {settingsQuery.isPending && (
                <div className='text-muted-foreground flex items-center gap-2 py-10 text-sm'>
                  <Loader2 className='size-4 animate-spin' />
                  <span>{t('Loading...')}</span>
                </div>
              )}
              {settingsQuery.isError && (
                <p className='text-destructive text-sm'>{t('Request failed')}</p>
              )}
              {settingsQuery.isSuccess && filteredTasks.length === 0 && (
                <div className='bg-card/60 flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed py-12 text-center'>
                  <Sparkles className='text-muted-foreground/60 size-7' />
                  <p className='text-muted-foreground text-sm'>
                    {tasks.length === 0
                      ? t('No visual IQ test tasks configured yet.')
                      : t('No tasks match the current filter.')}
                  </p>
                  {canWrite && tasks.length === 0 && (
                    <Button
                      size='sm'
                      variant='outline'
                      className='mt-1 h-8 gap-1.5 text-xs'
                      onClick={openCreateTask}
                    >
                      <Plus className='size-3.5' />
                      {t('Add test')}
                    </Button>
                  )}
                </div>
              )}
              {settingsQuery.isSuccess && filteredTasks.length > 0 && (
                <div className='grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3'>
                  {filteredTasks.map(({ task, idx }) => {
                    const s = task.schedule
                    const busy =
                      task.status === 'pending' || task.status === 'running'
                    const st = task.status ? statusMeta[task.status] : null
                    return (
                      <article
                        key={`${s.group}::${s.model}`}
                        data-hairline-surface=''
                        className='bg-card/90 flex flex-col justify-between gap-3 rounded-xl border p-4'
                      >
                        <div className='space-y-2.5'>
                          <div className='flex items-start justify-between gap-2'>
                            <div className='min-w-0 space-y-1'>
                              <div className='flex flex-wrap items-center gap-1.5'>
                                <Badge
                                  variant='secondary'
                                  className='h-5 px-1.5 font-mono text-[11px]'
                                >
                                  {s.group}
                                </Badge>
                                <Badge
                                  variant='outline'
                                  className='h-5 px-1.5 text-[10px] font-normal'
                                >
                                  {t('Reasoning level')}:{' '}
                                  {s.reasoning_effort === 'default'
                                    ? t('Default')
                                    : s.reasoning_effort}
                                </Badge>
                              </div>
                              <h3
                                className='truncate font-mono text-sm font-semibold'
                                title={s.model}
                              >
                                {s.model}
                              </h3>
                            </div>

                            <Badge
                              variant='outline'
                              className={cn(
                                'h-6 shrink-0 gap-1 px-2 text-[11px] font-normal',
                                s.enabled
                                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                  : 'text-muted-foreground'
                              )}
                            >
                              <Timer className='size-3' />
                              {s.enabled
                                ? `${s.minutes} ${t('minutes')}`
                                : t('Manual only')}
                            </Badge>
                          </div>

                          <div className='bg-muted/35 text-muted-foreground rounded-lg border px-2.5 py-2 text-xs leading-relaxed'>
                            <p className='line-clamp-2'>{s.prompt}</p>
                          </div>

                          <div className='flex flex-wrap items-center justify-between gap-2 text-[11px]'>
                            {st ? (
                              <span
                                className={cn(
                                  'inline-flex items-center gap-1.5 font-medium',
                                  st.text
                                )}
                              >
                                <i className={cn('size-1.5 rounded-full', st.dot)} />
                                {st.label}
                              </span>
                            ) : (
                              <span className='text-muted-foreground'>
                                {t('Not run yet')}
                              </span>
                            )}
                            {task.updated_at ? (
                              <span className='text-muted-foreground inline-flex items-center gap-1 tabular-nums'>
                                <Clock className='size-3' />
                                {dayjs
                                  .unix(task.updated_at)
                                  .format('MM-DD HH:mm:ss')}
                              </span>
                            ) : null}
                          </div>

                          {task.error && (
                            <div className='text-destructive rounded-md bg-rose-500/10 px-2.5 py-1.5 text-[11px]'>
                              <p className='line-clamp-2'>{task.error}</p>
                            </div>
                          )}
                        </div>

                        {canWrite && (
                          <div className='flex items-center justify-between gap-2 border-t pt-2.5'>
                            <Button
                              type='button'
                              size='sm'
                              variant='outline'
                              className='h-8 gap-1.5 text-xs'
                              disabled={busy || runMutation.isPending}
                              onClick={() => runMutation.mutate(s)}
                            >
                              {busy ? (
                                <Loader2 className='size-3.5 animate-spin' />
                              ) : (
                                <Play className='size-3.5' />
                              )}
                              {busy ? t('Running') : t('Run now')}
                            </Button>

                            <div className='flex items-center gap-1'>
                              <Button
                                type='button'
                                size='icon'
                                variant='ghost'
                                className='size-8'
                                title={t('Edit')}
                                aria-label={t('Edit')}
                                onClick={() =>
                                  setEditingTask({ index: idx, draft: s })
                                }
                              >
                                <Pencil className='size-3.5' />
                              </Button>
                              <Button
                                type='button'
                                size='icon'
                                variant='ghost'
                                className='text-muted-foreground hover:text-destructive size-8'
                                title={t('Remove')}
                                aria-label={t('Remove')}
                                onClick={() => setRemovingTaskIndex(idx)}
                              >
                                <Trash2 className='size-3.5' />
                              </Button>
                            </div>
                          </div>
                        )}
                      </article>
                    )
                  })}
                </div>
              )}
            </TabsContent>

            {/* TAB 2: Artwork Gallery */}
            <TabsContent value='gallery' className='space-y-3'>
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <div className='flex flex-wrap items-center gap-1.5'>
                  {['', ...galleryGroups].map((grp) => (
                    <button
                      key={grp || '__all'}
                      type='button'
                      aria-pressed={galleryGroupFilter === grp}
                      onClick={() => setGalleryGroupFilter(grp)}
                      className='hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground cursor-pointer rounded-full border px-3 py-1 text-xs font-medium transition-colors'
                    >
                      {grp || t('All Groups')}
                    </button>
                  ))}
                </div>

                <div className='flex items-center gap-2'>
                  <div className='bg-muted/60 inline-flex rounded-lg p-0.5 text-xs'>
                    {(
                      [
                        ['all', t('All')],
                        ['visible', t('Public')],
                        ['hidden', t('Hidden')],
                      ] as const
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type='button'
                        onClick={() => setGalleryVisFilter(val)}
                        className={cn(
                          'cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                          galleryVisFilter === val
                            ? 'bg-background text-foreground shadow-xs'
                            : 'text-muted-foreground hover:text-foreground'
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {resultsQuery.isPending && (
                <div className='text-muted-foreground flex items-center gap-2 py-10 text-sm'>
                  <Loader2 className='size-4 animate-spin' />
                  <span>{t('Loading...')}</span>
                </div>
              )}
              {resultsQuery.isError && (
                <p className='text-destructive text-sm'>{t('Request failed')}</p>
              )}
              {resultsQuery.isSuccess && filteredResults.length === 0 && (
                <div className='bg-card/60 flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed py-12 text-center'>
                  <Sparkles className='text-muted-foreground/60 size-7' />
                  <p className='text-muted-foreground text-sm'>
                    {t('No test results yet')}
                  </p>
                </div>
              )}
              {resultsQuery.isSuccess && filteredResults.length > 0 && (
                <div className='grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3'>
                  {filteredResults.map((item) => (
                    <article
                      key={item.id}
                      data-hairline-surface=''
                      className='bg-card/90 flex flex-col overflow-hidden rounded-xl border'
                    >
                      {/* Stage */}
                      <div className='group relative border-b'>
                        <Illustration
                          result={item}
                          suspended={!!previewResult || !!removingResult}
                        />
                        <div className='pointer-events-none absolute top-2 left-2 flex items-center gap-1.5'>
                          <Badge
                            variant='secondary'
                            className='bg-background/85 h-5 border px-1.5 font-mono text-[10px] backdrop-blur-xs'
                          >
                            {item.group}
                          </Badge>
                          {item.hidden ? (
                            <Badge
                              variant='outline'
                              className='bg-background/85 h-5 gap-1 border-amber-500/40 px-1.5 text-[10px] text-amber-700 backdrop-blur-xs dark:text-amber-300'
                            >
                              <EyeOff className='size-2.5' />
                              {t('Hidden')}
                            </Badge>
                          ) : (
                            <Badge
                              variant='outline'
                              className='bg-background/85 h-5 gap-1 border-emerald-500/40 px-1.5 text-[10px] text-emerald-700 backdrop-blur-xs dark:text-emerald-300'
                            >
                              <CheckCircle2 className='size-2.5' />
                              {t('Public')}
                            </Badge>
                          )}
                        </div>
                        <Button
                          type='button'
                          size='icon'
                          variant='secondary'
                          className='bg-background/85 hover:bg-background absolute top-2 right-2 size-7 border opacity-85 shadow-xs transition-opacity group-hover:opacity-100'
                          title={t('Expand preview')}
                          aria-label={t('Expand preview')}
                          onClick={() => setPreviewResult(item)}
                        >
                          <Expand className='size-3.5' />
                        </Button>
                      </div>

                      {/* Metadata */}
                      <div className='flex flex-1 flex-col justify-between gap-2.5 p-3.5'>
                        <div className='flex items-start justify-between gap-2'>
                          <div className='min-w-0 space-y-0.5'>
                            <div
                              className='truncate font-mono text-sm font-semibold'
                              title={item.model}
                            >
                              {item.model}
                            </div>
                            <div className='text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] tabular-nums'>
                              <span>
                                {t('Reasoning level')}:{' '}
                                {item.reasoning_effort === 'default'
                                  ? t('Default')
                                  : item.reasoning_effort || t('Not recorded')}
                              </span>
                              <span>·</span>
                              <time>
                                {dayjs
                                  .unix(item.tested_at)
                                  .format('YYYY-MM-DD HH:mm')}
                              </time>
                            </div>
                          </div>
                          {!!item.duration_ms && (
                            <span className='bg-muted text-muted-foreground inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[11px] tabular-nums'>
                              <Timer className='size-3' />
                              {(item.duration_ms / 1000).toFixed(1)}s
                            </span>
                          )}
                        </div>

                        <div className='flex items-center justify-between gap-2 border-t pt-2.5'>
                          <Button
                            type='button'
                            size='sm'
                            variant='outline'
                            className='h-7 gap-1 px-2.5 text-xs'
                            onClick={() => setPreviewResult(item)}
                          >
                            <Expand className='size-3' />
                            {t('Preview')}
                          </Button>
                          {canWrite && (
                            <div className='flex items-center gap-1'>
                              <Button
                                type='button'
                                size='sm'
                                variant='outline'
                                className='h-7 gap-1 px-2.5 text-xs'
                                disabled={moderateMutation.isPending}
                                onClick={() =>
                                  moderateMutation.mutate({
                                    id: item.id,
                                    action: item.hidden ? 'show' : 'hide',
                                  })
                                }
                              >
                                {item.hidden ? (
                                  <>
                                    <Eye className='size-3' />
                                    {t('Show')}
                                  </>
                                ) : (
                                  <>
                                    <EyeOff className='size-3' />
                                    {t('Hide')}
                                  </>
                                )}
                              </Button>
                              <Button
                                type='button'
                                size='icon'
                                variant='ghost'
                                className='text-muted-foreground hover:text-destructive size-7'
                                title={t('Delete')}
                                aria-label={t('Delete')}
                                disabled={moderateMutation.isPending}
                                onClick={() => setRemovingResult(item)}
                              >
                                <Trash2 className='size-3.5' />
                              </Button>
                            </div>
                          )}
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}

              {(before || resultsQuery.data?.more) && (
                <div className='flex items-center justify-end gap-2 pt-1'>
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    className='h-8 gap-1 text-xs'
                    disabled={!before}
                    onClick={() => setCursors((prev) => prev.slice(0, -1))}
                  >
                    <ChevronLeft className='size-3.5' />
                    {t('Previous')}
                  </Button>
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    className='h-8 gap-1 text-xs'
                    disabled={!resultsQuery.data?.more || !lastGalleryItem}
                    onClick={() => {
                      if (lastGalleryItem) {
                        setCursors((prev) => [...prev, lastGalleryItem.id])
                      }
                    }}
                  >
                    {t('Next')}
                    <ChevronRight className='size-3.5' />
                  </Button>
                </div>
              )}
            </TabsContent>
          </Tabs>
        </div>
  )

  const dialogs = (
    <>
      {/* Create / Edit Task Dialog */}
      {settings && editingTask && (
        <TaskEditDialog
          open={!!editingTask}
          onOpenChange={(open) => {
            if (!open) setEditingTask(null)
          }}
          settings={settings}
          draft={editingTask.draft}
          isEdit={editingTask.index < schedules.length}
          pending={saveMutation.isPending}
          onSave={handleSaveDraft}
        />
      )}

      {/* Fullscreen Sandbox Preview Modal */}
      <BaseDialog
        open={!!previewResult}
        onOpenChange={(open) => {
          if (!open) setPreviewResult(null)
        }}
      >
        <DialogContent className='max-h-[94dvh] auto-rows-max grid-cols-1 overflow-y-auto sm:max-w-4xl'>
          {previewResult && (
            <>
              <DialogHeader className='pr-8'>
                <DialogTitle className='flex flex-wrap items-center gap-2 text-sm'>
                  <Badge variant='secondary' className='font-mono text-xs'>
                    {previewResult.group}
                  </Badge>
                  <span className='font-mono font-semibold'>
                    {previewResult.model}
                  </span>
                  {previewResult.hidden ? (
                    <Badge
                      variant='outline'
                      className='gap-1 border-amber-500/40 text-[11px] text-amber-700 dark:text-amber-300'
                    >
                      <XCircle className='size-3' />
                      {t('Hidden')}
                    </Badge>
                  ) : (
                    <Badge
                      variant='outline'
                      className='gap-1 border-emerald-500/40 text-[11px] text-emerald-700 dark:text-emerald-300'
                    >
                      <CheckCircle2 className='size-3' />
                      {t('Public')}
                    </Badge>
                  )}
                  {!!previewResult.duration_ms && (
                    <span className='text-muted-foreground ml-auto font-mono text-xs font-normal tabular-nums'>
                      {(previewResult.duration_ms / 1000).toFixed(1)}s ·{' '}
                      {dayjs
                        .unix(previewResult.tested_at)
                        .format('YYYY-MM-DD HH:mm:ss')}
                    </span>
                  )}
                </DialogTitle>
              </DialogHeader>
              <div className='overflow-hidden rounded-lg border'>
                <Illustration
                  result={previewResult}
                  controls
                  suspended={!!removingResult}
                />
              </div>
              {canWrite && (
                <div className='flex items-center justify-end gap-2'>
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    disabled={moderateMutation.isPending}
                    onClick={() =>
                      moderateMutation.mutate({
                        id: previewResult.id,
                        action: previewResult.hidden ? 'show' : 'hide',
                      })
                    }
                  >
                    {previewResult.hidden ? (
                      <>
                        <Eye className='mr-1.5 size-3.5' />
                        {t('Show')}
                      </>
                    ) : (
                      <>
                        <EyeOff className='mr-1.5 size-3.5' />
                        {t('Hide')}
                      </>
                    )}
                  </Button>
                  <Button
                    type='button'
                    size='sm'
                    variant='destructive'
                    disabled={moderateMutation.isPending}
                    onClick={() => setRemovingResult(previewResult)}
                  >
                    <Trash2 className='mr-1.5 size-3.5' />
                    {t('Delete')}
                  </Button>
                </div>
              )}
            </>
          )}
        </DialogContent>
      </BaseDialog>

      {/* Delete Task Confirm */}
      <ConfirmDialog
        open={removingTaskIndex !== null}
        onOpenChange={(open) => {
          if (!open) setRemovingTaskIndex(null)
        }}
        title={t('Remove')}
        desc={
          removingTaskIndex === null
            ? ''
            : `${schedules[removingTaskIndex]?.group ?? ''} / ${schedules[removingTaskIndex]?.model ?? ''}`
        }
        destructive
        confirmText={t('Remove')}
        isLoading={saveMutation.isPending}
        handleConfirm={() => {
          if (removingTaskIndex === null) return
          saveMutation.mutate(
            schedules.filter((_, idx) => idx !== removingTaskIndex)
          )
        }}
      />

      {/* Delete Artwork Confirm */}
      <ConfirmDialog
        open={!!removingResult}
        onOpenChange={(open) => {
          if (!open) setRemovingResult(null)
        }}
        title={`${t('Delete')} · ${removingResult?.group ?? ''}`}
        desc={t('This action cannot be undone.')}
        destructive
        confirmText={t('Delete')}
        isLoading={moderateMutation.isPending}
        handleConfirm={() => {
          if (removingResult) {
            moderateMutation.mutate({ id: removingResult.id, action: 'delete' })
          }
        }}
      />
    </>
  )

  if (variant === 'card') {
    return (
      <section
        id={id}
        data-hairline-surface=''
        className='bg-card border-border/75 overflow-hidden rounded-xl border'
      >
        <div className='bg-muted/25 border-border/60 flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3.5'>
          <div className='flex min-w-0 items-center gap-2'>
            <h3 className='text-foreground text-sm font-semibold tracking-tight'>
              {t('IQ Gallery')}
            </h3>
            <FieldHelpTooltip>
              {t(
                'Schedule or run visual SVG / HTML benchmark tests per group and model. Published artworks appear in the public Service Status gallery.'
              )}
            </FieldHelpTooltip>
            <span className='text-muted-foreground hidden font-mono text-xs sm:inline'>
              /service-status
            </span>
          </div>
          {actionControls}
        </div>
        <div className='p-5'>{bodyContent}</div>
        {dialogs}
      </section>
    )
  }

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        <span className='inline-flex items-center gap-1.5'>
          <span>{t('IQ Gallery')}</span>
          <FieldHelpTooltip>
            {t(
              'Schedule or run visual SVG / HTML benchmark tests per group and model. Published artworks appear in the public Service Status gallery.'
            )}
          </FieldHelpTooltip>
        </span>
      </SectionPageLayout.Title>
      <SectionPageLayout.Actions>{actionControls}</SectionPageLayout.Actions>
      <SectionPageLayout.Content>{bodyContent}</SectionPageLayout.Content>
      {dialogs}
    </SectionPageLayout>
  )
}

function TaskEditDialog({
  open,
  onOpenChange,
  settings,
  draft,
  isEdit,
  pending,
  onSave,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  settings: Settings
  draft: Schedule
  isEdit: boolean
  pending: boolean
  onSave: (schedule: Schedule) => void
}) {
  const { t } = useTranslation()
  const [formState, setFormState] = useState<Schedule>(draft)
  const [minutesText, setMinutesText] = useState(String(draft.minutes || 60))

  useEffect(() => {
    if (!open) return
    setFormState(draft)
    setMinutesText(String(draft.minutes || 60))
  }, [draft, open])

  const groupNames = useMemo(
    () => Object.keys(settings.targets).sort(),
    [settings.targets]
  )
  const models = useMemo(() => {
    if (!formState.group || !Object.hasOwn(settings.targets, formState.group)) {
      return []
    }
    return settings.targets[formState.group] ?? []
  }, [formState.group, settings.targets])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const mins = Number.parseInt(minutesText.trim() || '60', 10)
    if (formState.enabled && (!Number.isFinite(mins) || mins < 1 || mins > 10080)) {
      toast.error(t('Interval must be between 1 and 10080 minutes'))
      return
    }
    onSave({
      ...formState,
      minutes: Number.isFinite(mins) && mins >= 1 ? mins : 60,
    })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        <span className='inline-flex items-center gap-1.5'>
          <span>{isEdit ? t('Edit test') : t('Add test')}</span>
          <FieldHelpTooltip>
            {t(
              'Enabling the test or changing the target starts a run. Each run uses upstream quota and publishes the group, model and drawing.'
            )}
          </FieldHelpTooltip>
        </span>
      }
      contentClassName='sm:max-w-[560px]'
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
          <Button
            type='submit'
            form='iq-gallery-task-form'
            disabled={
              pending ||
              !formState.prompt.trim() ||
              !formState.group ||
              !models.includes(formState.model)
            }
          >
            {pending ? t('Saving...') : t('Save')}
          </Button>
        </>
      }
    >
      <form
        id='iq-gallery-task-form'
        onSubmit={handleSubmit}
        className='space-y-4'
      >
        <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
          <div className='space-y-1.5'>
            <Label className='text-xs'>{t('Group')}</Label>
            <Select
              value={formState.group || null}
              onValueChange={(nextGroup) => {
                const g = nextGroup ?? ''
                const nextModels =
                  g && Object.hasOwn(settings.targets, g)
                    ? settings.targets[g]
                    : []
                setFormState((prev) => ({
                  ...prev,
                  group: g,
                  model: nextModels.includes(prev.model)
                    ? prev.model
                    : (nextModels[0] ?? ''),
                }))
              }}
            >
              <SelectTrigger className='w-full text-xs'>
                <SelectValue placeholder={t('Select a group')} />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  {groupNames.map((g) => (
                    <SelectItem key={g} value={g}>
                      {g}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <div className='space-y-1.5'>
            <Label className='text-xs'>{t('Model')}</Label>
            <Select
              value={formState.model || null}
              onValueChange={(m) =>
                setFormState((prev) => ({ ...prev, model: m ?? '' }))
              }
              disabled={!formState.group}
            >
              <SelectTrigger className='w-full font-mono text-xs'>
                <SelectValue placeholder={t('Select a model')} />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  {models.map((m) => (
                    <SelectItem key={m} value={m} className='font-mono text-xs'>
                      {m}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className='space-y-1.5'>
          <Label className='text-xs'>{t('Reasoning level')}</Label>
          <Select
            value={formState.reasoning_effort || 'default'}
            onValueChange={(val) =>
              setFormState((prev) => ({
                ...prev,
                reasoning_effort: val || 'default',
              }))
            }
          >
            <SelectTrigger className='w-full text-xs'>
              <SelectValue>
                {formState.reasoning_effort === 'default'
                  ? t('Default')
                  : formState.reasoning_effort}
              </SelectValue>
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                {settings.efforts.map((level) => (
                  <SelectItem key={level} value={level}>
                    {level === 'default' ? t('Default') : level}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        <div className='space-y-1.5'>
          <div className='flex flex-wrap items-center justify-between gap-1.5'>
            <Label htmlFor='iq-gallery-prompt' className='flex items-center gap-1 text-xs'>
              <span>{t('Test prompt')}</span>
              <FieldHelpTooltip>
                {t(
                  'Use self-contained HTML with inline SVG, CSS, JavaScript or canvas. Embed all assets.'
                )}
              </FieldHelpTooltip>
            </Label>
            <div className='flex flex-wrap items-center gap-1'>
              {PROMPT_PRESETS.map((preset) => (
                <button
                  key={preset.key}
                  type='button'
                  onClick={() =>
                    setFormState((prev) => ({ ...prev, prompt: preset.prompt }))
                  }
                  className='border-border/70 text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer rounded border px-1.5 py-0.5 text-[10px] transition-colors'
                >
                  {t(preset.labelKey)}
                </button>
              ))}
              <button
                type='button'
                onClick={() =>
                  setFormState((prev) => ({
                    ...prev,
                    prompt: settings.default_prompt,
                  }))
                }
                className='text-primary hover:bg-primary/10 inline-flex cursor-pointer items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px]'
              >
                <RotateCcw className='size-2.5' />
                {t('Reset to default')}
              </button>
            </div>
          </div>
          <Textarea
            id='iq-gallery-prompt'
            rows={4}
            className='min-h-24 text-xs'
            value={formState.prompt}
            onChange={(e) =>
              setFormState((prev) => ({ ...prev, prompt: e.target.value }))
            }
            required
          />
        </div>

        <div className='bg-muted/30 space-y-3 rounded-lg border p-3'>
          <div className='flex items-center justify-between gap-2'>
            <Label htmlFor='iq-gallery-enabled' className='text-xs font-medium'>
              {t('Scheduled test')}
            </Label>
            <Switch
              id='iq-gallery-enabled'
              checked={formState.enabled}
              onCheckedChange={(enabled) =>
                setFormState((prev) => ({
                  ...prev,
                  enabled,
                  minutes: prev.minutes || 60,
                }))
              }
            />
          </div>

          {formState.enabled && (
            <div className='space-y-1.5'>
              <div className='flex items-center justify-between gap-1'>
                <Label className='text-xs'>{t('Interval (minutes)')}</Label>
                <div className='flex items-center gap-1'>
                  {SCHEDULE_INTERVAL_PRESETS.map((min) => (
                    <button
                      key={min}
                      type='button'
                      onClick={() => setMinutesText(String(min))}
                      className={cn(
                        'cursor-pointer rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors',
                        minutesText === String(min)
                          ? 'border-primary bg-primary/10 text-primary font-semibold'
                          : 'border-border/70 text-muted-foreground hover:bg-muted'
                      )}
                    >
                      {min >= 60 ? `${min / 60}h` : `${min}m`}
                    </button>
                  ))}
                </div>
              </div>
              <div className='flex items-center gap-2'>
                <Input
                  type='number'
                  min={1}
                  max={10080}
                  step={1}
                  required
                  value={minutesText}
                  onChange={(e) => setMinutesText(e.target.value)}
                  className='h-8 font-mono text-xs tabular-nums'
                />
                <span className='text-muted-foreground shrink-0 whitespace-nowrap text-xs'>
                  {t('minutes')}
                </span>
              </div>
            </div>
          )}
        </div>
      </form>
    </Dialog>
  )
}
