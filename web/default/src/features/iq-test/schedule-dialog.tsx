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
import { useMutation, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import dayjs from '@/lib/dayjs'

import { getSchedule, saveSchedule, type Schedule } from './api'

export function ScheduleDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<Schedule>()
  const settings = useQuery({
    queryKey: ['channel', 'iq-test'],
    queryFn: getSchedule,
    enabled: open,
    refetchInterval: open ? 15000 : false,
  })
  const schedule = draft ?? settings.data?.schedule
  const targets = settings.data?.targets ?? {}
  const models =
    schedule && Object.hasOwn(targets, schedule.group)
      ? targets[schedule.group]
      : []
  const save = useMutation({
    mutationFn: saveSchedule,
    onSuccess: () => {
      toast.success(t('Saved successfully'))
      void settings.refetch()
      setDraft(undefined)
      onOpenChange(false)
    },
  })
  const status = {
    pending: t('Pending'),
    running: t('Running'),
    failed: t('Failed'),
    succeeded: t('Success'),
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setDraft(undefined)
        onOpenChange(next)
      }}
    >
      <DialogContent className='max-h-[90vh] overflow-auto sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>
            {t('IQ Test')} · {t('Pelican test')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'Enabling the test or changing the target starts a run. Each run uses upstream quota and publishes the group, model and drawing.'
            )}
          </DialogDescription>
        </DialogHeader>
        {settings.isPending && <p>{t('Loading...')}</p>}
        {settings.isError && <p role='alert'>{t('Request failed')}</p>}
        {schedule && (
          <form
            className='grid gap-4'
            onSubmit={(e) => {
              e.preventDefault()
              save.mutate(schedule)
            }}
          >
            <div className='flex items-center justify-between'>
              <Label htmlFor='iq-enabled'>{t('Enabled')}</Label>
              <Switch
                id='iq-enabled'
                checked={schedule.enabled}
                onCheckedChange={(enabled) =>
                  setDraft({ ...schedule, enabled })
                }
              />
            </div>
            <label className='grid min-w-0 gap-2'>
              {t('Group')}
              <select
                className='bg-background h-9 w-full rounded-md border px-2'
                required={schedule.enabled}
                value={schedule.group}
                onChange={(e) =>
                  setDraft({ ...schedule, group: e.target.value, model: '' })
                }
              >
                <option value=''>{t('Select a group')}</option>
                {Object.keys(targets)
                  .sort()
                  .map((group) => (
                    <option key={group} value={group}>
                      {group}
                    </option>
                  ))}
              </select>
            </label>
            <label className='grid min-w-0 gap-2'>
              {t('Model')}
              <select
                className='bg-background h-9 w-full rounded-md border px-2'
                required={schedule.enabled}
                value={schedule.model}
                onChange={(e) =>
                  setDraft({ ...schedule, model: e.target.value })
                }
              >
                <option value=''>{t('Select a model')}</option>
                {models.map((model) => (
                  <option key={model} value={model}>
                    {model}
                  </option>
                ))}
              </select>
            </label>
            <label className='grid gap-2'>
              {t('Interval (minutes)')}
              <Input
                type='number'
                min={1}
                max={10080}
                required
                step={1}
                value={schedule.minutes || ''}
                onChange={(e) =>
                  setDraft({ ...schedule, minutes: Number(e.target.value) })
                }
              />
            </label>
            {settings.data?.status && (
              <div className='bg-muted rounded-md p-3 text-xs'>
                {status[settings.data.status]} ·{' '}
                {dayjs
                  .unix(settings.data.updated_at ?? 0)
                  .format('YYYY-MM-DD HH:mm:ss')}
                {settings.data.error && (
                  <p className='text-destructive mt-1'>{settings.data.error}</p>
                )}
              </div>
            )}
            <DialogFooter className='items-center'>
              <Link
                to='/service-status'
                className='text-primary mr-auto underline'
              >
                {t('View public results')}
              </Link>
              <Button
                type='submit'
                disabled={
                  save.isPending ||
                  (schedule.enabled && !models.includes(schedule.model))
                }
              >
                {t('Save')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
