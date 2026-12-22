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
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { StatusBadge } from '@/components/status-badge'
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { completeOrder, isApiSuccess } from '@/features/wallet/api'
import { getStatusConfig } from '@/features/wallet/lib/billing'
import type { TopupRecord } from '@/features/wallet/types'

import { AdminRefundAction } from './refund-action'

type Props = { order: TopupRecord; onSubmit: () => void }

export function PaymentStatus(props: { order: TopupRecord }) {
  const { t } = useTranslation()
  const config = getStatusConfig(props.order.status)
  if (props.order.refund_status === 'transferred') {
    return (
      <StatusBadge
        label={t('Transferred to balance')}
        variant='info'
        showDot
        copyable={false}
      />
    )
  }
  const refunded = props.order.refund_status === 'success'
  return (
    <StatusBadge
      label={
        refunded
          ? t('Refunded {{amount}}', {
              amount: `¥${(props.order.refund_cents / 100).toFixed(2)}`,
            })
          : t(config.label)
      }
      variant={refunded ? 'info' : config.variant}
      showDot
      copyable={false}
    />
  )
}

export function AdminOrderActions(props: Props) {
  const { t } = useTranslation()
  if (props.order.status === 'pending') {
    return <CompleteOrderAction {...props} />
  }
  if (props.order.status !== 'success') return null
  if (props.order.invoice_request_id > 0) {
    return (
      <span className='text-muted-foreground text-xs'>
        {t('Invoice pending or issued · No refund')}
      </span>
    )
  }
  return <AdminRefundAction {...props} />
}

function CompleteOrderAction(props: Props) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const completion = useMutation({
    mutationFn: () => completeOrder({ trade_no: props.order.trade_no }),
    retry: false,
    onSuccess: (response) => {
      if (!isApiSuccess(response)) {
        toast.error(response.message || t('Failed to complete order'))
        return
      }
      setOpen(false)
      toast.success(t('Order completed successfully'))
      props.onSubmit()
    },
    onError: () => toast.error(t('Failed to complete order')),
  })
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger
        render={
          <Button size='sm' variant='outline' disabled={completion.isPending} />
        }
      >
        {t('Complete Order')}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('Complete Order')}</AlertDialogTitle>
          <AlertDialogDescription className='break-all'>
            {t('User ID')} #{props.order.user_id} · {t('Order number')}{' '}
            {props.order.trade_no}
            <br />
            {t(
              'Are you sure you want to manually complete this order? The user will be credited with the corresponding quota.'
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={completion.isPending}>
            {t('Cancel')}
          </AlertDialogCancel>
          <AlertDialogAction
            disabled={completion.isPending}
            onClick={() => completion.mutate()}
          >
            {t('Confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
