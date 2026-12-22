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
import { useQuery, useMutation } from '@tanstack/react-query'
import { AlertCircle, Gauge, Info, Receipt } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import { Field, FieldLabel, FieldGroup } from '@/components/ui/field'
import { IconBadge } from '@/components/ui/icon-badge'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'

import {
  getSubscriptionPaymentHistory,
  reviewSubscriptionPayment,
  type SubscriptionPaymentReview,
} from '../../api'
import { formatTimestamp } from '../../lib'
import type { UserSubscription } from '../../types'

function PaymentReviewSkeleton() {
  return (
    <div className='space-y-4'>
      <div className='bg-muted/25 border-border/70 space-y-3 rounded-xl border p-3.5'>
        <Skeleton className='h-4 w-28' />
        <Skeleton className='h-9 w-full rounded-md' />
        <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
          <Skeleton className='h-9 w-full rounded-md' />
          <Skeleton className='h-9 w-full rounded-md' />
        </div>
      </div>
      <div className='bg-muted/25 border-border/70 space-y-3 rounded-xl border p-3.5'>
        <Skeleton className='h-4 w-32' />
        <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
          <Skeleton className='h-9 w-full rounded-md' />
          <Skeleton className='h-9 w-full rounded-md' />
        </div>
      </div>
      <Skeleton className='h-14 w-full rounded-xl' />
    </div>
  )
}

export function PaymentReviewDialog({
  sub,
  onClose,
  onVerified,
}: {
  sub: UserSubscription
  onClose: () => void
  onVerified: () => void
}) {
  const { t } = useTranslation()
  const [selection, setSelection] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const history = useQuery({
    queryKey: ['subscription-payment-history', sub.user_id, sub.id],
    queryFn: ({ signal }) => getSubscriptionPaymentHistory(sub.id, signal),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  const review = useMutation({
    mutationFn: (input: SubscriptionPaymentReview) =>
      reviewSubscriptionPayment(sub.id, input),
    onSuccess: onVerified,
    retry: false,
  })
  const data = history.data
  const trade = data?.orders.length === 1 ? data.orders[0].trade_no : selection
  const order = data?.orders.find((o) => o.trade_no === trade)

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!confirmed || !data || !order || review.isPending) return
    const form = new FormData(event.currentTarget)
    const read = (name: string) => String(form.get(name) ?? '').trim()
    review.mutate({
      trade_no: order.trade_no,
      platform_trade_no: read('platform_trade_no'),
      merchant_id: read('merchant_id'),
      unit_price: Number(read('unit_price')),
      quota_per_unit: Number(read('quota_per_unit')),
      used_usd: read('used_usd'),
      known_usage: data.known_usage,
      cycle: data.cycle,
      confirmed,
    })
  }

  const failure = history.error ?? review.error

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !review.isPending) onClose()
      }}
    >
      <DialogContent
        className='max-h-[90dvh] overflow-y-auto sm:max-w-lg'
        showCloseButton={!review.isPending}
      >
        <DialogHeader>
          <DialogTitle>{t('Verify historical payment')}</DialogTitle>
          <DialogDescription className='flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 text-xs'>
            <span className='bg-muted text-foreground rounded px-1.5 py-0.5 font-mono'>
              {t('User ID')} #{sub.user_id}
            </span>
            <span className='bg-muted text-foreground rounded px-1.5 py-0.5 font-mono'>
              {t('Subscription')} #{sub.id}
            </span>
            <span className='text-muted-foreground font-mono'>
              {formatTimestamp(sub.start_time)}
            </span>
          </DialogDescription>
        </DialogHeader>

        {history.isPending && <PaymentReviewSkeleton />}

        <form onSubmit={save} className='flex flex-col gap-4'>
          {data && (
            <FieldGroup className='gap-4' onChange={() => setConfirmed(false)}>
              <div className='bg-muted/25 border-border/70 space-y-3.5 rounded-xl border p-3.5'>
                <div className='flex items-center gap-2 border-b pb-2'>
                  <IconBadge tone='info' size='xs'>
                    <Receipt />
                  </IconBadge>
                  <h4 className='text-foreground text-xs font-semibold'>
                    {t('Payment')}
                  </h4>
                </div>

                <Field>
                  <FieldLabel htmlFor='historical-order'>
                    {t('Order number')}
                  </FieldLabel>
                  <Select
                    value={trade}
                    onValueChange={(value) => {
                      setConfirmed(false)
                      setSelection(value ?? '')
                    }}
                    disabled={data.orders.length === 1}
                  >
                    <SelectTrigger id='historical-order' className='w-full'>
                      <SelectValue placeholder={t('Select an order')} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {data.orders.map((row) => (
                          <SelectItem key={row.trade_no} value={row.trade_no}>
                            {row.trade_no}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  {order && (
                    <div className='bg-background/80 border-border/60 mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs tabular-nums'>
                      <span className='text-muted-foreground'>
                        {t('Payment amount')}
                      </span>
                      <span className='flex items-center gap-2 font-mono'>
                        <strong className='text-foreground font-semibold'>
                          {data.balance ? '$' : '¥'}
                          {order.money.toFixed(2)}
                        </strong>
                        <span className='text-muted-foreground'>
                          · {formatTimestamp(order.complete_time)}
                        </span>
                      </span>
                    </div>
                  )}
                </Field>

                {!data.balance && (
                  <>
                    <Field>
                      <FieldLabel htmlFor='platform_trade_no'>
                        {t('Epay transaction ID')}
                      </FieldLabel>
                      <Input
                        required
                        autoComplete='off'
                        id='platform_trade_no'
                        name='platform_trade_no'
                        maxLength={100}
                      />
                    </Field>
                    <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                      <Field>
                        <FieldLabel htmlFor='merchant_id'>
                          {t('Epay merchant ID')}
                        </FieldLabel>
                        <Input
                          required
                          autoComplete='off'
                          id='merchant_id'
                          name='merchant_id'
                          inputMode='numeric'
                        />
                      </Field>
                      <Field>
                        <FieldLabel htmlFor='unit_price'>
                          {t('Original rate (CNY/USD)')}
                        </FieldLabel>
                        <Input
                          required
                          id='unit_price'
                          name='unit_price'
                          type='number'
                          step='any'
                          min='0.00000001'
                        />
                      </Field>
                    </div>
                  </>
                )}
              </div>

              <div className='bg-muted/25 border-border/70 space-y-3.5 rounded-xl border p-3.5'>
                <div className='flex items-center gap-2 border-b pb-2'>
                  <IconBadge tone='chart-3' size='xs'>
                    <Gauge />
                  </IconBadge>
                  <h4 className='text-foreground text-xs font-semibold'>
                    {t('Quota')} · {t('Usage')}
                  </h4>
                </div>

                <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                  <Field>
                    <FieldLabel htmlFor='quota_per_unit'>
                      {t('Original quota per USD')}
                    </FieldLabel>
                    <Input
                      required
                      id='quota_per_unit'
                      type='number'
                      min='0.00000001'
                      step='any'
                      name='quota_per_unit'
                      defaultValue={data.quota_per_unit}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor='used_usd'>
                      {t('Lifetime usage (USD)')}
                    </FieldLabel>
                    <Input
                      required
                      id='used_usd'
                      name='used_usd'
                      type='number'
                      min='0'
                      step='any'
                    />
                  </Field>
                </div>

                <div className='bg-background/70 border-border/60 text-muted-foreground flex items-start gap-2 rounded-lg border px-3 py-2 text-xs leading-relaxed'>
                  <Info className='mt-0.5 size-3.5 shrink-0' aria-hidden />
                  <span>
                    {t(
                      'Recorded minimum usage is {{units}} quota units. Include all earlier cycles.',
                      { units: data.known_usage.toLocaleString() }
                    )}
                  </span>
                </div>
              </div>
            </FieldGroup>
          )}

          {data && (
            <label
              htmlFor='confirm-history'
              className={cn(
                'flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 text-sm leading-5 transition-colors',
                confirmed
                  ? 'border-primary/45 bg-primary/5'
                  : 'border-border/70 bg-muted/20 hover:bg-muted/35'
              )}
            >
              <Checkbox
                checked={confirmed}
                id='confirm-history'
                className='mt-0.5'
                onCheckedChange={(checked) => setConfirmed(checked === true)}
              />
              <span className='text-foreground/90 font-normal'>
                {t(
                  'I verified the order, original rate and lifetime usage. Save this record and preview the refund without sending money.'
                )}
              </span>
            </label>
          )}

          {failure && (
            <div
              role='alert'
              className='border-destructive/25 bg-destructive/10 text-destructive flex items-start gap-2.5 rounded-xl border p-3 text-sm'
            >
              <AlertCircle className='mt-0.5 size-4 shrink-0' aria-hidden />
              <span>{failure.message || t('Request failed')}</span>
            </div>
          )}

          <DialogFooter>
            <Button
              type='button'
              variant='outline'
              disabled={review.isPending}
              onClick={onClose}
            >
              {t('Cancel')}
            </Button>
            {data && (
              <Button
                type='submit'
                disabled={!order || !confirmed || review.isPending}
              >
                {review.isPending && <Spinner data-icon='inline-start' />}
                {t('Save and preview refund')}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
