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
import { api } from '@/lib/api'

import type {
  ApiResponse,
  CreateInvoiceRequestInput,
  InvoiceRequest,
  InvoiceStatus,
  InvoiceDecision,
  PageData,
  RefundQuote,
  RefundStatus,
  UserOrder,
} from './types'

type ListParams = {
  page: number
  pageSize: number
  status?: string
  keyword?: string
}

export async function getUserOrders(
  params: ListParams
): Promise<ApiResponse<PageData<UserOrder>>> {
  const response = await api.get('/api/user/orders', {
    params: {
      p: params.page,
      page_size: params.pageSize,
      keyword: params.keyword || undefined,
    },
  })
  return response.data
}

type RefundTarget = 'topup' | 'subscription' | 'transfer'

function refundPath(id: number, target: RefundTarget) {
  if (target === 'transfer') return `/api/subscription/orders/${id}/transfer`
  return target === 'subscription'
    ? `/api/subscription/admin/user_subscriptions/${id}/refund`
    : `/api/user/topup/${id}/refund`
}

export async function previewRefund(
  orderId: number,
  target: RefundTarget = 'topup'
): Promise<ApiResponse<RefundQuote>> {
  const response = await api.get(refundPath(orderId, target), {
    skipBusinessError: true,
  })
  return response.data
}

export async function submitRefund(
  orderId: number,
  quote: RefundQuote,
  target: RefundTarget = 'topup'
): Promise<ApiResponse<{ status: RefundStatus }>> {
  const response = await api.post(refundPath(orderId, target), {
    trade_no: quote.trade_no,
    refund_cents: quote.refund_cents,
    refund_quota: quote.refund_quota,
    subscription_id: quote.subscription_id,
    subscription_used_quota: quote.subscription_used_quota,
    subscription_billing_unit: quote.subscription_billing_unit,
    subscription_total_units: quote.subscription_total_units,
    balance_refund: quote.balance_refund,
    wallet_transfer: quote.wallet_transfer,
  })
  return response.data
}

export async function createInvoiceRequest(
  input: CreateInvoiceRequestInput
): Promise<
  ApiResponse<InvoiceRequest> & { unavailable_top_up_ids?: number[] }
> {
  const response = await api.post('/api/user/invoices', input, {
    skipBusinessError: true,
  })
  return response.data
}

export async function getUserInvoiceRequests(
  params: ListParams
): Promise<ApiResponse<PageData<InvoiceRequest>>> {
  const response = await api.get('/api/user/invoices', {
    params: {
      p: params.page,
      page_size: params.pageSize,
      status: params.status || undefined,
    },
  })
  return response.data
}

export async function getAdminInvoiceRequests(
  params: ListParams
): Promise<ApiResponse<PageData<InvoiceRequest>>> {
  const response = await api.get('/api/user/invoices/admin', {
    params: {
      p: params.page,
      page_size: params.pageSize,
      status: params.status || undefined,
    },
  })
  return response.data
}

export async function submitInvoiceDecision(
  requestId: number,
  input: InvoiceDecision
): Promise<ApiResponse<null>> {
  const base = `/api/user/invoices/admin/${requestId}`
  if ('file' in input) {
    const body = new FormData()
    body.append('action', input.action)
    body.append('remark', input.remark)
    body.append('file', input.file)
    const response = await api.post(`${base}/upload`, body)
    return response.data
  }
  const path = input.action === 'issue' ? 'issue' : 'review'
  const response = await api.post(`${base}/${path}`, input)
  return response.data
}

export async function downloadInvoiceFile(id: number, admin: boolean) {
  const response = await api.get<Blob>(
    `/api/user/invoices/${admin ? 'admin/' : ''}${id}/file`,
    { responseType: 'blob' }
  )
  if (response.data.type !== 'application/pdf') throw new Error('Invalid PDF')
  const url = URL.createObjectURL(response.data)
  const link = document.createElement('a')
  link.href = url
  link.download = `invoice-${id}.pdf`
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const invoiceStatuses: InvoiceStatus[] = [
  'pending',
  'approved',
  'rejected',
  'issued',
]
