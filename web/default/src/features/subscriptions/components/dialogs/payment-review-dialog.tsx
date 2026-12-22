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
import {
  Field,
  FieldLabel,
  FieldGroup,
  FieldError,
  FieldDescription,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'

import {
  getSubscriptionPaymentHistory,
  reviewSubscriptionPayment,
  type SubscriptionPaymentReview,
} from '../../api'
import { formatTimestamp } from '../../lib'
import type { UserSubscription } from '../../types'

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
          <DialogDescription>
            {t('User ID')} #{sub.user_id} · {t('Subscription')} #{sub.id} ·{' '}
            {formatTimestamp(sub.start_time)}
          </DialogDescription>
        </DialogHeader>
        {history.isPending && <Spinner />}
        <form onSubmit={save} className='flex flex-col gap-4'>
          {data && (
            <FieldGroup className='gap-4' onChange={() => setConfirmed(false)}>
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
                  <FieldDescription>
                    {t('Payment amount')} {data.balance ? '$' : '¥'}
                    {order.money.toFixed(2)} ·{' '}
                    {formatTimestamp(order.complete_time)}
                  </FieldDescription>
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
                  <div className='grid grid-cols-2 gap-3'>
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
              <div className='grid grid-cols-2 gap-3'>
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
              <FieldDescription>
                {t(
                  'Recorded minimum usage is {{units}} quota units. Include all earlier cycles.',
                  { units: data.known_usage.toLocaleString() }
                )}
              </FieldDescription>
            </FieldGroup>
          )}
          {data && (
            <Field orientation='horizontal'>
              <Checkbox
                checked={confirmed}
                id='confirm-history'
                onCheckedChange={setConfirmed}
              />
              <FieldLabel
                htmlFor='confirm-history'
                className='text-sm leading-5 font-normal'
              >
                {t(
                  'I verified the order, original rate and lifetime usage. Save this record and preview the refund without sending money.'
                )}
              </FieldLabel>
            </Field>
          )}
          {failure && (
            <FieldError role='alert'>
              {failure.message || t('Request failed')}
            </FieldError>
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
