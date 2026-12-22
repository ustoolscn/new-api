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
import {
  ChevronLeft,
  ChevronRight,
  History,
  Plus,
  RefreshCw,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { formatRedemptionQuota, formatTimestampToDate } from '@/lib/format'
import { useAuthStore } from '@/stores/auth-store'

import { getRedemptionClaims } from '../api'
import { REDEMPTION_VALIDATION } from '../constants'
import type { Redemption } from '../types'
import { useRedemptions } from './redemptions-provider'

export function RedemptionClaimActions(props: { code: Redemption }) {
  const { t } = useTranslation()
  const { setCurrentRow, setOpen } = useRedemptions()
  return (
    <div className='flex flex-wrap items-center gap-1'>
      <Button
        size='sm'
        variant='outline'
        title={t('Claim history')}
        onClick={() => {
          setCurrentRow(props.code)
          setOpen('claims')
        }}
      >
        <History aria-hidden />
        {t('{{claimed}} / {{limit}} claimed', {
          claimed: props.code.claim_count,
          limit: props.code.claim_limit,
        })}
      </Button>
      <Button
        size='sm'
        variant='ghost'
        className='text-primary'
        disabled={
          props.code.claim_limit >= REDEMPTION_VALIDATION.CLAIM_LIMIT_MAX
        }
        onClick={() => {
          setCurrentRow(props.code)
          setOpen('restock')
        }}
      >
        <Plus aria-hidden />
        {t('Add claims')}
      </Button>
    </div>
  )
}

export function RedemptionClaimsDialog(props: { code: Redemption }) {
  const { t } = useTranslation()
  const { setOpen, triggerRefresh } = useRedemptions()
  const [page, setPage] = useState(1)
  const accountId = useAuthStore((state) => state.auth.user?.id)
  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['redemption-claims', accountId, props.code.id, page],
    queryFn: async () => {
      const response = await getRedemptionClaims(props.code.id, page)
      if (!response.success || !response.data) {
        throw new Error(response.message || t('Failed to load claim history'))
      }
      return response.data
    },
    retry: false,
    gcTime: 0,
  })
  const total = data?.total ?? props.code.claim_count
  const limit = data?.claim_limit ?? props.code.claim_limit
  const pageCount = data ? Math.ceil(total / data.page_size) : 0
  const awarded = data?.claimed_quota ?? props.code.claimed_quota

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          setOpen(null)
          if (
            total !== props.code.claim_count ||
            limit !== props.code.claim_limit
          ) {
            triggerRefresh()
          }
        }
      }}
    >
      <DialogContent className='max-h-[90dvh] overflow-y-auto sm:max-w-lg'>
        <DialogHeader className='min-w-0 pr-8'>
          <DialogTitle className='truncate leading-6'>
            {t('Claim history')} · {props.code.name}
          </DialogTitle>
          <DialogDescription>
            {t('{{claimed}} / {{limit}} claimed', { claimed: total, limit })} ·{' '}
            {t('Total awarded {{amount}}', {
              amount: formatRedemptionQuota(awarded),
            })}
          </DialogDescription>
        </DialogHeader>
        <div className='min-w-0' aria-live='polite'>
          {isLoading && <p>{t('Loading...')}</p>}
          {!isLoading && !data && (
            <p className='text-destructive'>
              {t('Failed to load claim history')}
            </p>
          )}
          {data && data.items.length === 0 && (
            <p className='text-muted-foreground py-6 text-center'>
              {t('No claims yet')}
            </p>
          )}
          {data && data.items.length > 0 && (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('User ID')}</TableHead>
                  <TableHead>{t('Redeemed at')}</TableHead>
                  <TableHead className='text-right'>{t('Quota')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className='[&>tr]:h-11'>
                {data.items.map((claim) => (
                  <TableRow key={claim.id}>
                    <TableCell>#{claim.user_id}</TableCell>
                    <TableCell className='whitespace-normal'>
                      {formatTimestampToDate(claim.redeemed_time)}
                    </TableCell>
                    <TableCell className='text-right font-medium'>
                      {formatRedemptionQuota(claim.quota)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
        <div className='flex items-center justify-between gap-2'>
          <Button
            size='sm'
            variant='outline'
            disabled={isFetching}
            onClick={() => void refetch()}
          >
            <RefreshCw aria-hidden /> {t('Refresh')}
          </Button>
          {pageCount > 1 && (
            <div className='flex items-center gap-2'>
              <Button
                size='icon-sm'
                variant='outline'
                aria-label={t('Previous page')}
                disabled={page === 1 || isFetching}
                onClick={() => setPage(page - 1)}
              >
                <ChevronLeft />
              </Button>
              <span className='text-muted-foreground text-xs tabular-nums'>
                {t('Page {{page}} of {{pageCount}}', { page, pageCount })}
              </span>
              <Button
                size='icon-sm'
                variant='outline'
                aria-label={t('Next page')}
                disabled={page >= pageCount || isFetching}
                onClick={() => setPage(page + 1)}
              >
                <ChevronRight />
              </Button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
