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
import { useQuery } from '@tanstack/react-query'
import { Check, Copy, RefreshCw, Search } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { getAllBillingHistory, isApiSuccess } from '@/features/wallet/api'
import {
  formatTimestamp,
  getPaymentMethodName,
} from '@/features/wallet/lib/billing'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { formatNumber } from '@/lib/format'

import {
  AdminOrderActions,
  PaymentStatus,
} from './components/admin-order-actions'
import { ListPagination } from './components/list-pagination'

const emptyFilters = { keyword: '', username: '', userId: '' }
const pageSize = 20

export function OrderManagement() {
  const { t } = useTranslation()
  const { copyToClipboard, copiedText } = useCopyToClipboard({ notify: false })
  const [page, setPage] = useState(1)
  const [draft, setDraft] = useState(emptyFilters)
  const [filters, setFilters] = useState(emptyFilters)
  const orders = useQuery({
    queryKey: ['admin-orders', filters, page],
    queryFn: async () => {
      const result = await getAllBillingHistory(
        page,
        pageSize,
        filters.keyword,
        filters.username,
        filters.userId
      )
      if (!isApiSuccess(result) || !result.data) {
        throw new Error(result.message || t('Failed to load billing history'))
      }
      return result.data
    },
    retry: false,
    refetchOnWindowFocus: false,
  })
  const items = orders.data?.items ?? []

  function applyFilters(next: typeof emptyFilters) {
    setPage(1)
    setFilters(next)
    setDraft(next)
  }

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Order Management')}</SectionPageLayout.Title>
      <SectionPageLayout.Description>
        {t(
          'Search by order number, username or user ID. Select a user to see all their orders.'
        )}
      </SectionPageLayout.Description>
      <SectionPageLayout.Content>
        <Card className='mx-auto w-full max-w-7xl' data-card-hover='false'>
          <CardHeader>
            <form
              className='grid gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1.2fr_1fr_auto] lg:items-end'
              onSubmit={(event) => {
                event.preventDefault()
                applyFilters({
                  keyword: draft.keyword.trim(),
                  username: draft.username.trim(),
                  userId: draft.userId.trim(),
                })
              }}
            >
              <div className='grid gap-2'>
                <Label htmlFor='order-number'>{t('Order number')}</Label>
                <Input
                  id='order-number'
                  maxLength={255}
                  value={draft.keyword}
                  onChange={(event) =>
                    setDraft({ ...draft, keyword: event.target.value })
                  }
                />
              </div>
              <div className='grid gap-2'>
                <Label htmlFor='order-username'>{t('Username')}</Label>
                <Input
                  id='order-username'
                  value={draft.username}
                  onChange={(event) =>
                    setDraft({ ...draft, username: event.target.value })
                  }
                />
              </div>
              <div className='grid gap-2'>
                <Label htmlFor='order-user-id'>{t('User ID')}</Label>
                <Input
                  id='order-user-id'
                  inputMode='numeric'
                  pattern='[1-9][0-9]*'
                  value={draft.userId}
                  onChange={(event) =>
                    setDraft({ ...draft, userId: event.target.value })
                  }
                />
              </div>
              <div className='flex items-end gap-2'>
                <Button type='submit'>
                  <Search aria-hidden />
                  {t('Search')}
                </Button>
                <Button
                  type='button'
                  variant='outline'
                  onClick={() => applyFilters(emptyFilters)}
                >
                  {t('Reset')}
                </Button>
                <Button
                  type='button'
                  variant='outline'
                  size='icon'
                  aria-label={t('Refresh')}
                  disabled={orders.isFetching}
                  onClick={() => void orders.refetch()}
                >
                  <RefreshCw aria-hidden />
                </Button>
              </div>
            </form>
          </CardHeader>
          <CardContent className='px-0'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className='pl-5'>{t('Order number')}</TableHead>
                  <TableHead>{t('User')}</TableHead>
                  <TableHead>{t('Created at')}</TableHead>
                  <TableHead>{t('Payment Method')}</TableHead>
                  <TableHead className='text-right'>
                    {t('Payment amount')}
                  </TableHead>
                  <TableHead>{t('Status')}</TableHead>
                  <TableHead className='pr-5 text-right'>
                    {t('Actions')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((order) => (
                  <TableRow key={order.id}>
                    <TableCell className='pl-5'>
                      <div className='flex items-center gap-1'>
                        <code className='font-mono text-xs'>
                          {order.trade_no}
                        </code>
                        <Button
                          type='button'
                          variant='ghost'
                          size='icon-sm'
                          aria-label={t('Copy')}
                          onClick={() => void copyToClipboard(order.trade_no)}
                        >
                          {copiedText === order.trade_no ? (
                            <Check aria-hidden />
                          ) : (
                            <Copy aria-hidden />
                          )}
                        </Button>
                      </div>
                    </TableCell>
                    <TableCell>
                      <button
                        type='button'
                        className='hover:text-primary cursor-pointer text-left hover:underline'
                        onClick={() =>
                          applyFilters({
                            ...emptyFilters,
                            userId: String(order.user_id),
                          })
                        }
                      >
                        <span className='block font-medium'>
                          {order.username || t('Unknown')}
                        </span>
                        <span className='text-muted-foreground text-xs'>
                          #{order.user_id}
                        </span>
                      </button>
                    </TableCell>
                    <TableCell>{formatTimestamp(order.create_time)}</TableCell>
                    <TableCell>
                      {getPaymentMethodName(order.payment_method, t) || '—'}
                    </TableCell>
                    <TableCell className='text-right font-medium tabular-nums'>
                      {order.payment_provider === 'epay'
                        ? `¥${order.money.toFixed(2)}`
                        : formatNumber(order.money)}
                    </TableCell>
                    <TableCell>
                      <PaymentStatus order={order} />
                    </TableCell>
                    <TableCell className='pr-5'>
                      <div className='flex justify-end'>
                        <AdminOrderActions
                          order={order}
                          onSubmit={() => void orders.refetch()}
                        />
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {orders.isPending && <Spinner className='mx-auto my-12' />}
            {orders.isError && (
              <p role='alert' className='text-destructive py-12 text-center'>
                {orders.error.message}
              </p>
            )}
            {orders.isSuccess && !items.length && (
              <p className='text-muted-foreground py-12 text-center'>
                {t('No billing records found')}
              </p>
            )}
            <ListPagination
              page={page}
              pageSize={pageSize}
              total={orders.data?.total ?? 0}
              disabled={orders.isFetching}
              onPageChange={setPage}
            />
          </CardContent>
        </Card>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
