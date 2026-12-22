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
import type { TopupRecord } from '@/features/wallet/types'
import { hasPermission } from '@/lib/admin-permissions'
import { useAuthStore } from '@/stores/auth-store'

import { previewRefund, submitRefund } from '../api'
import { formatWalletUSD } from '../lib/format'
import type { RefundQuote } from '../types'

type RefundProps = {
  order: TopupRecord
  onSubmit: () => void
}

function yuan(cents: number): string {
  return `¥${(cents / 100).toFixed(2)}`
}

export function AdminRefundAction(props: RefundProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const order = props.order
  const canRefund = useAuthStore((s) =>
    hasPermission(s.auth.user, 'refunds', 'write')
  )

  if (
    order.refund_status === 'review' ||
    order.refund_status === 'processing'
  ) {
    return (
      <div className='flex items-center justify-end gap-2 text-xs'>
        {order.refund_status === 'processing'
          ? t('Processing...')
          : t('Awaiting refund verification')}
        <Button
          type='button'
          size='xs'
          variant='outline'
          onClick={props.onSubmit}
        >
          {t('Refresh')}
        </Button>
      </div>
    )
  }
  if (!order.refund_available || !canRefund) return null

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

export function RefundDialog(props: {
  order: { id: number; user_id: number; trade_no?: string }
  subscription?: boolean
  onSubmit: () => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const order = props.order
  const quoteQuery = useQuery({
    queryKey: [
      'refund-quote',
      props.subscription,
      order.user_id,
      order.id,
      order.trade_no,
    ],
    queryFn: () => previewRefund(order.id, props.subscription),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  const quote = quoteQuery.data?.data
  const tradeNo = quote?.trade_no ?? order.trade_no
  const subId =
    quote?.subscription_id ?? (props.subscription ? order.id : undefined)

  const refund = useMutation({
    mutationFn: (confirmed: RefundQuote) =>
      submitRefund(order.id, confirmed, props.subscription),
    retry: false,
    onSuccess: (response, confirmed) => {
      if (!response.success) return
      switch (response.data?.status) {
        case 'success':
          toast.success(
            t('Refunded {{amount}}', {
              amount: confirmed.balance_refund
                ? formatWalletUSD(confirmed.refund_usd)
                : yuan(confirmed.refund_cents),
            })
          )
          break
        case 'failed':
          toast.error(
            confirmed.subscription_id
              ? t('Refund declined. The subscription has been restored.')
              : t('Refund declined. The user’s balance has been restored.')
          )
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
          <DialogTitle>
            {subId ? t('Refund subscription') : t('Refund Details')}
          </DialogTitle>
          <DialogDescription className='break-all'>
            {t('User ID')} #{order.user_id}
            {subId && (
              <>
                {' '}
                · {t('Subscription')} #{subId}
              </>
            )}
            {tradeNo && (
              <span className='block'>
                {t('Order number')} {tradeNo}
              </span>
            )}
          </DialogDescription>
        </DialogHeader>
        {quoteQuery.isPending && <Spinner className='mx-auto' />}
        {!quoteQuery.isPending && !quote && (
          <p role='alert' className='text-muted-foreground text-sm'>
            {quoteQuery.data?.message || t('Request failed')}
          </p>
        )}
        {quote && <RefundBreakdown quote={quote} />}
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

function RefundBreakdown({ quote }: { quote: RefundQuote }) {
  const { t } = useTranslation()
  const money = (cents: number, usd?: string) =>
    quote.balance_refund ? formatWalletUSD(usd) : yuan(cents)
  return (
    <>
      <dl className='bg-muted/40 space-y-3 rounded-lg border p-4 text-sm tabular-nums'>
        <div className='flex justify-between gap-3'>
          <dt>{t('Payment amount')}</dt>
          <dd>{money(quote.paid_cents, quote.paid_usd)}</dd>
        </div>
        <div className='flex justify-between gap-3'>
          <dt>
            {quote.subscription_id
              ? t('Cumulative subscription usage')
              : t('Usage at original price')}
            {!quote.balance_refund && (
              <span className='text-muted-foreground mt-1 block text-xs'>
                ${quote.used_usd} × ¥{quote.unit_price}/USD
              </span>
            )}
          </dt>
          <dd>−{money(quote.used_cents, quote.used_usd)}</dd>
        </div>
        <div className='flex justify-between gap-3'>
          <dt>{t('Refund before fee')}</dt>
          <dd>{money(quote.gross_refund_cents, quote.remaining_usd)}</dd>
        </div>
        <div className='flex justify-between gap-3'>
          <dt>{t('Refund fee (1%)')}</dt>
          <dd>−{money(quote.fee_cents, quote.fee_usd)}</dd>
        </div>
        <div className='flex items-baseline justify-between gap-3 border-t pt-3 font-semibold'>
          <dt>
            {quote.balance_refund
              ? t('Refund to wallet')
              : t('Refund to original payment method')}
          </dt>
          <dd className='text-xl'>
            {money(quote.refund_cents, quote.refund_usd)}
          </dd>
        </div>
      </dl>
      <p className='text-muted-foreground text-sm'>
        {quote.subscription_id
          ? t(
              'Refunding ends this subscription. Usage from all billing cycles is deducted from the amount paid. Bonus quota has no cash value.'
            )
          : t(
              'The remaining {{amount}} USD from this order will be removed. The oldest credits are used first. Refunded orders cannot be invoiced.',
              { amount: quote.remaining_usd }
            )}
      </p>
    </>
  )
}
