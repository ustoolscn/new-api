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
import { Undo2 } from 'lucide-react'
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
import { Spinner } from '@/components/ui/spinner'

import { checkRefund, previewRefund, submitRefund } from '../api'
import type { RefundQuote, UserOrder } from '../types'

type RefundProps = {
  order: UserOrder
  onSubmit: () => void
}

function yuan(cents: number): string {
  return `¥${(cents / 100).toFixed(2)}`
}

export function RefundAction(props: RefundProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const order = props.order

  if (order.refund_status === 'success') {
    return (
      <span className='font-medium tabular-nums'>
        {t('Refunded {{amount}}', { amount: yuan(order.refund_cents) })}
      </span>
    )
  }
  if (
    order.refund_status === 'review' ||
    order.refund_status === 'processing'
  ) {
    return <PendingRefund order={order} />
  }
  if (order.refund_exhausted) {
    return (
      <span className='text-muted-foreground text-sm'>
        {t('No refundable amount')}
      </span>
    )
  }
  if (!order.refund_available) return '—'

  return (
    <>
      <Button
        type='button'
        size='sm'
        variant='outline'
        onClick={() => setOpen(true)}
      >
        <Undo2 data-icon='inline-start' aria-hidden='true' />
        {t('Refund')}
      </Button>
      {open && <RefundDialog {...props} onClose={() => setOpen(false)} />}
    </>
  )
}

function PendingRefund(props: { order: UserOrder }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const check = useMutation({
    mutationFn: () => checkRefund(props.order.id),
    retry: false,
    onSuccess: (response) => {
      if (response.data?.status === 'failed') {
        toast.error(t('Refund declined. Your balance has been restored.'))
      } else if (response.data?.status === 'review') {
        toast.info(t('Awaiting refund verification'))
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['orders'] }),
  })
  return (
    <div className='flex items-center justify-end gap-2 text-xs'>
      {props.order.refund_status === 'processing'
        ? t('Processing...')
        : t('Awaiting refund verification')}
      <Button
        size='xs'
        variant='outline'
        disabled={check.isPending}
        onClick={() => check.mutate()}
      >
        {check.isPending && <Spinner data-icon='inline-start' />}
        {t('Refresh')}
      </Button>
    </div>
  )
}

function RefundDialog(props: RefundProps & { onClose: () => void }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const order = props.order
  const quoteQuery = useQuery({
    queryKey: ['refund-quote', order.id, order.trade_no],
    queryFn: () => previewRefund(order.id),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  const quote = quoteQuery.data?.data
  const refund = useMutation({
    mutationFn: (confirmed: RefundQuote) => submitRefund(order.id, confirmed),
    retry: false,
    onSuccess: (response, confirmed) => {
      if (!response.success) return
      switch (response.data?.status) {
        case 'success':
          toast.success(
            t('Refunded {{amount}}', { amount: yuan(confirmed.refund_cents) })
          )
          break
        case 'failed':
          toast.error(t('Refund declined. Your balance has been restored.'))
          break
        default:
          toast.info(t('Awaiting refund verification'))
      }
    },
    onSettled: () => {
      props.onSubmit()
      props.onClose()
      void queryClient.invalidateQueries({ queryKey: ['orders'] })
    },
  })

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !refund.isPending) props.onClose()
      }}
    >
      <DialogContent
        showCloseButton={!refund.isPending}
        className='sm:max-w-md'
      >
        <DialogHeader>
          <DialogTitle>{t('Refund Details')}</DialogTitle>
          <DialogDescription className='break-all'>
            {t('Order number')} · {order.trade_no}
          </DialogDescription>
        </DialogHeader>
        {quoteQuery.isPending && <Spinner className='mx-auto' />}
        {!quoteQuery.isPending && !quote && (
          <p role='alert' className='text-muted-foreground text-sm'>
            {quoteQuery.data?.message || t('Request failed')}
          </p>
        )}
        {quote && (
          <>
            <dl className='bg-muted/40 space-y-3 rounded-lg border p-4 text-sm tabular-nums'>
              <div className='flex justify-between gap-3'>
                <dt>{t('Payment amount')}</dt>
                <dd>{yuan(quote.paid_cents)}</dd>
              </div>
              <div className='flex justify-between gap-3'>
                <dt>
                  {t('Usage at original price')}
                  <span className='text-muted-foreground mt-1 block text-xs'>
                    ${quote.used_usd} × ¥{quote.unit_price}/USD
                  </span>
                </dt>
                <dd>−{yuan(quote.used_cents)}</dd>
              </div>
              <div className='flex justify-between gap-3'>
                <dt>{t('Refund before fee')}</dt>
                <dd>{yuan(quote.gross_refund_cents)}</dd>
              </div>
              <div className='flex justify-between gap-3'>
                <dt>{t('Refund fee (1%)')}</dt>
                <dd>−{yuan(quote.fee_cents)}</dd>
              </div>
              <div className='flex items-baseline justify-between gap-3 border-t pt-3 font-semibold'>
                <dt>{t('Refund to original payment method')}</dt>
                <dd className='text-xl'>{yuan(quote.refund_cents)}</dd>
              </div>
            </dl>
            <p className='text-muted-foreground text-sm'>
              {t(
                'The remaining {{amount}} USD from this order will be removed. The oldest credits are used first. Refunded orders cannot be invoiced.',
                { amount: quote.remaining_usd }
              )}
            </p>
          </>
        )}
        <DialogFooter>
          <Button
            type='button'
            variant='outline'
            disabled={refund.isPending}
            onClick={props.onClose}
          >
            {t('Cancel')}
          </Button>
          {quote && (
            <Button
              type='button'
              disabled={refund.isPending || quoteQuery.isFetching}
              onClick={() => refund.mutate(quote)}
            >
              {refund.isPending && <Spinner data-icon='inline-start' />}
              {t('Confirm refund')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
