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
import { ChevronRight, Gift } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Skeleton } from '@/components/ui/skeleton'
import { formatQuota } from '@/lib/format'

import type { UserWalletData } from '../types'

interface WalletStatsCardProps {
  user: UserWalletData | null
  loading?: boolean
  pendingReferralQuota?: number
  onOpenReferrals?: () => void
}

export function WalletStatsCard(props: WalletStatsCardProps) {
  const { t } = useTranslation()
  if (props.loading) {
    return (
      <div
        data-hairline-surface=''
        className='bg-card divide-border/70 grid grid-cols-3 divide-x overflow-hidden rounded-xl border'
      >
        {['balance', 'usage', 'requests'].map((key) => (
          <div key={key} className='px-5 py-3.5'>
            <Skeleton className='h-3 w-20' />
            <Skeleton className='mt-2 h-6 w-24' />
          </div>
        ))}
      </div>
    )
  }

  const pendingRewards = props.pendingReferralQuota ?? 0

  return (
    <section
      data-hairline-surface=''
      className='bg-card divide-border/70 grid grid-cols-1 divide-y overflow-hidden rounded-xl border sm:grid-cols-3 sm:divide-x sm:divide-y-0'
    >
      <div className='flex items-center justify-between gap-3 px-5 py-3.5'>
        <div>
          <div className='text-muted-foreground text-[11px] font-medium tracking-wider uppercase'>
            {t('Current Balance')}
          </div>
          <div className='text-foreground mt-1 font-mono text-2xl font-bold tracking-tight tabular-nums'>
            {formatQuota(props.user?.quota ?? 0)}
          </div>
        </div>
        {pendingRewards > 0 && props.onOpenReferrals ? (
          <button
            type='button'
            onClick={props.onOpenReferrals}
            className='group border-primary/25 bg-primary/10 text-primary hover:bg-primary/16 inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors'
          >
            <Gift className='size-3.5' />
            <span className='font-mono tabular-nums'>
              +{formatQuota(pendingRewards)}
            </span>
            <ChevronRight className='size-3 transition-transform group-hover:translate-x-0.5' />
          </button>
        ) : (
          <span className='text-muted-foreground text-xs'>
            {t('Remaining quota')}
          </span>
        )}
      </div>

      <div className='flex items-center justify-between gap-3 px-5 py-3.5'>
        <div>
          <div className='text-muted-foreground text-[11px] font-medium tracking-wider uppercase'>
            {t('Total Usage')}
          </div>
          <div className='text-foreground mt-1 font-mono text-2xl font-bold tracking-tight tabular-nums'>
            {formatQuota(props.user?.used_quota ?? 0)}
          </div>
        </div>
        <span className='text-muted-foreground text-xs'>
          {t('Total consumed quota')}
        </span>
      </div>

      <div className='flex items-center justify-between gap-3 px-5 py-3.5'>
        <div>
          <div className='text-muted-foreground text-[11px] font-medium tracking-wider uppercase'>
            {t('API Requests')}
          </div>
          <div className='text-foreground mt-1 font-mono text-2xl font-bold tracking-tight tabular-nums'>
            {(props.user?.request_count ?? 0).toLocaleString()}
          </div>
        </div>
        <span className='text-muted-foreground text-xs'>
          {t('Total requests made')}
        </span>
      </div>
    </section>
  )
}
