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
import { AlertCircle, Info, Undo2, Wallet } from 'lucide-react'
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
import { IconBadge } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { formatAllowance } from '@/features/subscriptions/lib/format'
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
        <span className='text-warning inline-flex items-center gap-1.5 font-medium'>
          <span
            className='bg-warning size-1.5 animate-pulse rounded-full'
            aria-hidden
          />
          {order.refund_status === 'processing'
            ? t('Processing...')
            : t('Awaiting refund verification')}
        </span>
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
  order: { id: number; user_id?: number; trade_no?: string }
  transfer?: boolean
  subscription?: boolean
  onSubmit: () => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const order = props.order
  const refundTarget = props.subscription ? 'subscription' : 'topup'
  const target = props.transfer ? 'transfer' : refundTarget
  const quoteQuery = useQuery({
    queryKey: ['refund-quote', target, order.user_id, order.id, order.trade_no],
    queryFn: () => previewRefund(order.id, target),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  const quote = quoteQuery.data?.data
  const tradeNo = quote?.trade_no ?? order.trade_no
  const subId =
    quote?.subscription_id ?? (props.subscription ? order.id : undefined)

  const refundTitle = subId ? t('Refund subscription') : t('Refund Details')
  const refund = useMutation({
    mutationFn: (confirmed: RefundQuote) =>
      submitRefund(order.id, confirmed, target),
    retry: false,
    onSuccess: (response, confirmed) => {
      if (!response.success) {
        toast.error(response.message || t('Request failed'))
        return
      }
      if (confirmed.wallet_transfer) {
        toast.success(
          t('Transferred {{amount}} to balance', {
            amount: formatWalletUSD(confirmed.refund_usd),
          })
        )
        return
      }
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
            {props.transfer ? t('Transfer to Balance') : refundTitle}
          </DialogTitle>
          <DialogDescription className='flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 text-xs'>
            {order.user_id && (
              <span className='bg-muted text-foreground rounded px-1.5 py-0.5 font-mono'>
                {t('User ID')} #{order.user_id}
              </span>
            )}
            {subId && (
              <span className='bg-muted text-foreground rounded px-1.5 py-0.5 font-mono'>
                {t('Subscription')} #{subId}
              </span>
            )}
            {tradeNo && (
              <span className='text-muted-foreground w-full font-mono break-all'>
                {t('Order number')}: {tradeNo}
              </span>
            )}
          </DialogDescription>
        </DialogHeader>

        {quoteQuery.isPending && <RefundBreakdownSkeleton />}

        {!quoteQuery.isPending && !quote && (
          <div
            role='alert'
            className='border-destructive/25 bg-destructive/10 text-destructive flex items-start gap-2.5 rounded-xl border p-3.5 text-sm'
          >
            <AlertCircle className='mt-0.5 size-4 shrink-0' aria-hidden />
            <span>{quoteQuery.data?.message || t('Request failed')}</span>
          </div>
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
              {props.transfer ? t('Confirm transfer') : t('Confirm refund')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function RefundBreakdownSkeleton() {
  return (
    <div className='space-y-3'>
      <div className='bg-muted/30 border-border/70 space-y-3 rounded-xl border p-4'>
        <div className='flex justify-between gap-4'>
          <Skeleton className='h-4 w-28' />
          <Skeleton className='h-4 w-16' />
        </div>
        <div className='flex justify-between gap-4'>
          <Skeleton className='h-4 w-36' />
          <Skeleton className='h-4 w-16' />
        </div>
        <div className='flex justify-between gap-4'>
          <Skeleton className='h-4 w-24' />
          <Skeleton className='h-4 w-16' />
        </div>
        <div className='flex justify-between gap-4 border-t pt-3'>
          <Skeleton className='h-5 w-32' />
          <Skeleton className='h-6 w-20' />
        </div>
      </div>
      <Skeleton className='h-12 w-full rounded-lg' />
    </div>
  )
}

function RefundBreakdown({ quote }: { quote: RefundQuote }) {
  const { t } = useTranslation()
  const usage = quote.subscription_used_quota ?? 0
  const total = quote.subscription_total_units ?? 0
  const metered = Boolean(quote.subscription_billing_unit && total > 0)
  const destination = quote.balance_refund
    ? t('Refund to wallet')
    : t('Refund to original payment method')
  const money = (cents: number, usd?: string) =>
    quote.balance_refund ? formatWalletUSD(usd) : yuan(cents)

  return (
    <div className='space-y-3'>
      <div className='bg-muted/30 border-border/70 overflow-hidden rounded-xl border'>
        <dl className='space-y-2.5 p-4 text-sm tabular-nums'>
          <div className='flex items-baseline justify-between gap-3'>
            <dt className='text-muted-foreground'>{t('Payment amount')}</dt>
            <dd className='text-foreground font-mono font-medium'>
              {money(quote.paid_cents, quote.paid_usd)}
            </dd>
          </div>
          <div className='flex items-baseline justify-between gap-3'>
            <dt className='text-muted-foreground'>
              {quote.subscription_id
                ? t('Cumulative subscription usage')
                : t('Usage at original price')}
              {metered && (
                <span className='text-muted-foreground mt-0.5 block text-xs tabular-nums'>
                  {usage.toLocaleString()} /{' '}
                  {formatAllowance(total, quote.subscription_billing_unit, t)} ·{' '}
                  {(usage / total).toLocaleString(undefined, {
                    style: 'percent',
                    maximumFractionDigits: 4,
                  })}
                </span>
              )}
              {!metered && !quote.balance_refund && (
                <span className='text-muted-foreground/80 mt-0.5 block font-mono text-xs'>
                  ${quote.used_usd} × ¥{quote.unit_price}/USD
                </span>
              )}
            </dt>
            <dd className='text-muted-foreground font-mono'>
              −{money(quote.used_cents, quote.used_usd)}
            </dd>
          </div>
          {!quote.wallet_transfer && (
            <>
              <div className='flex items-baseline justify-between gap-3'>
                <dt className='text-muted-foreground'>
                  {t('Refund before fee')}
                </dt>
                <dd className='text-foreground font-mono font-medium'>
                  {money(quote.gross_refund_cents, quote.remaining_usd)}
                </dd>
              </div>
              <div className='flex items-baseline justify-between gap-3'>
                <dt className='text-muted-foreground'>
                  {t('Refund fee (1%)')}
                </dt>
                <dd className='text-muted-foreground font-mono'>
                  −{money(quote.fee_cents, quote.fee_usd)}
                </dd>
              </div>
            </>
          )}
        </dl>

        <div className='bg-background/80 flex items-center justify-between gap-3 border-t px-4 py-3.5 tabular-nums'>
          <div className='flex min-w-0 items-center gap-2'>
            <IconBadge
              tone={quote.balance_refund ? 'info' : 'primary'}
              size='sm'
            >
              {quote.balance_refund ? <Wallet /> : <Undo2 />}
            </IconBadge>
            <span className='text-foreground text-sm font-semibold'>
              {quote.wallet_transfer ? t('Transfer to Balance') : destination}
            </span>
          </div>
          <strong className='text-foreground shrink-0 font-mono text-xl font-semibold tracking-tight'>
            {money(quote.refund_cents, quote.refund_usd)}
          </strong>
        </div>
      </div>

      <div className='bg-muted/40 border-border/60 text-muted-foreground flex items-start gap-2 rounded-lg border px-3 py-2.5 text-xs leading-relaxed'>
        <Info className='mt-0.5 size-3.5 shrink-0' aria-hidden />
        <p>
          {quote.wallet_transfer &&
            t(
              'This ends your subscription immediately. The unused payment goes to your wallet with no fee. You cannot reverse the transfer or request a cash refund.'
            )}
          {!quote.wallet_transfer &&
            metered &&
            t(
              'Refunding ends this plan. The unused share of the original payment is refundable, less the fee.'
            )}
          {!quote.wallet_transfer &&
            !metered &&
            Boolean(quote.subscription_id) &&
            t(
              'Refunding ends this subscription. Usage from all billing cycles is deducted from the amount paid. Bonus quota has no cash value.'
            )}
          {!quote.subscription_id &&
            t(
              'The remaining {{amount}} USD from this order will be removed. The oldest credits are used first. Refunded orders cannot be invoiced.',
              { amount: quote.remaining_usd }
            )}
        </p>
      </div>
    </div>
  )
}
