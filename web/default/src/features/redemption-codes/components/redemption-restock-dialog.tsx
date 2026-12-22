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
import { useMutation, useQuery } from '@tanstack/react-query'
import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { z } from 'zod'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'

import { getRedemption, restockRedemption } from '../api'
import { REDEMPTION_STATUS } from '../constants'
import { getClaimCountSchema } from '../lib/redemption-form'
import { isTimestampExpired } from '../lib/utils'
import type { Redemption } from '../types'
import { RedemptionQuota } from './redemption-quota'
import { useRedemptions } from './redemptions-provider'

export function RedemptionRestockDialog(props: { code: Redemption }) {
  const { t } = useTranslation()
  const { setOpen, triggerRefresh } = useRedemptions()
  // Stock can change while the list is open. Re-read it for this preview.
  const { data: code = props.code } = useQuery({
    queryKey: ['redemption-restock', props.code.id],
    queryFn: async () => {
      const result = await getRedemption(props.code.id)
      if (!result.success || !result.data) throw new Error(result.message)
      return result.data
    },
    gcTime: 0,
    retry: false,
  })
  const limit = code.claim_limit
  const countSchema = getClaimCountSchema(t, limit)
  const form = useForm({
    resolver: zodResolver(z.object({ count: countSchema })),
    defaultValues: { count: 0 },
  })
  const count = useWatch({ control: form.control, name: 'count' })
  const nextLimit = countSchema.safeParse(count).success ? limit + count : limit
  const blocked =
    code.status !== REDEMPTION_STATUS.ENABLED ||
    isTimestampExpired(code.expired_time)

  const restock = useMutation({
    mutationFn: (amount: number) => restockRedemption(props.code.id, amount),
    retry: false,
    onSuccess: (result) => {
      if (!result.success || !result.data) return
      toast.success(
        t('Claims added. New total {{limit}}.', {
          limit: result.data.claim_limit,
        })
      )
      setOpen(null)
      triggerRefresh()
    },
  })

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !restock.isPending) setOpen(null)
      }}
    >
      <DialogContent>
        <DialogHeader className='pr-8'>
          <DialogTitle className='leading-6'>
            {t('Add claims')} · {code.name}
          </DialogTitle>
          <DialogDescription>
            {t(
              'The code stays the same. Previous recipients cannot claim again.'
            )}
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form
            id='redemption-restock'
            className='grid gap-4'
            noValidate
            onSubmit={form.handleSubmit(({ count }) => restock.mutate(count))}
          >
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <span className='text-muted-foreground'>
                {t('Award per account')}
              </span>
              <RedemptionQuota code={code} />
            </div>
            <FormField
              control={form.control}
              name='count'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Additional claims')}</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      type='number'
                      inputMode='numeric'
                      min={1}
                      value={field.value || ''}
                      onChange={(event) =>
                        field.onChange(event.target.valueAsNumber || 0)
                      }
                      placeholder={t('Number of recipients')}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <dl
              className='bg-muted/50 grid gap-2 rounded-lg p-3 tabular-nums'
              aria-live='polite'
            >
              <div className='flex justify-between gap-2'>
                <dt>{t('Total claims')}</dt>
                <dd>
                  {limit} → {nextLimit}
                </dd>
              </div>
              <div className='flex justify-between gap-2'>
                <dt>{t('Remaining')}</dt>
                <dd>
                  {limit - code.claim_count} → {nextLimit - code.claim_count}
                </dd>
              </div>
            </dl>
            {blocked && (
              <p className='text-muted-foreground text-xs'>
                {t(
                  'Adding claims does not enable the code or extend its expiry.'
                )}
              </p>
            )}
          </form>
        </Form>
        <DialogFooter>
          <Button
            variant='outline'
            disabled={restock.isPending}
            onClick={() => setOpen(null)}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='submit'
            form='redemption-restock'
            disabled={restock.isPending}
          >
            {restock.isPending ? t('Saving...') : t('Add claims')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
