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
import {
  Coins01Icon,
  UserMultiple02Icon,
  WalletAdd02Icon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { formatQuota } from '@/lib/format'

import type { ReferralOverview } from '../types'

type ReferralRewardsCardProps = {
  overview?: ReferralOverview
  loading: boolean
  readonly?: boolean
  claimingInviteRewards?: boolean
  claimingCommission?: boolean
  onClaimInviteRewards?: () => void
  onClaimCommission?: () => void
}

type RewardMetricProps = {
  label: string
  value: string
}

function RewardMetric(props: RewardMetricProps) {
  return (
    <div className='flex items-baseline gap-1.5 whitespace-nowrap'>
      <span className='text-muted-foreground text-xs'>{props.label}</span>
      <span className='text-foreground font-mono text-sm font-semibold tabular-nums'>
        {props.value}
      </span>
    </div>
  )
}

export function ReferralRewardsCard(props: ReferralRewardsCardProps) {
  const { t } = useTranslation()
  const invitePending = props.overview?.invite_reward_pending_quota ?? 0
  const commissionPending = props.overview?.pending_quota ?? 0
  const claimEnabled = props.overview?.claim_enabled === true

  if (props.loading) {
    return (
      <section
        data-hairline-surface=''
        className='bg-card divide-border/70 grid grid-cols-1 divide-y overflow-hidden rounded-xl border lg:grid-cols-2 lg:divide-x lg:divide-y-0'
      >
        {[0, 1].map((index) => (
          <div key={index} className='px-4 py-3.5'>
            <Skeleton className='h-4 w-32' />
            <Skeleton className='mt-2 h-6 w-full' />
          </div>
        ))}
      </section>
    )
  }

  return (
    <section
      data-hairline-surface=''
      className='bg-card divide-border/70 grid grid-cols-1 divide-y overflow-hidden rounded-xl border lg:grid-cols-2 lg:divide-x lg:divide-y-0'
    >
      {/* Registration rewards */}
      <div className='flex flex-wrap items-center justify-between gap-3 px-4 py-3'>
        <div className='min-w-0 flex-1 space-y-1.5'>
          <div className='flex flex-wrap items-center gap-2'>
            <IconBadge tone='primary' size='sm'>
              <HugeiconsIcon icon={UserMultiple02Icon} strokeWidth={1.8} />
            </IconBadge>
            <h3 className='text-sm font-semibold'>
              {t('Registration rewards')}
            </h3>
            <span className='text-muted-foreground text-xs'>
              {t('{{amount}} for each rewarded invite', {
                amount: formatQuota(props.overview?.invite_reward_quota ?? 0),
              })}
            </span>
          </div>
          <div className='flex flex-wrap items-center gap-x-5 gap-y-1'>
            <RewardMetric
              label={t('Pending rewards')}
              value={formatQuota(invitePending)}
            />
            <RewardMetric
              label={t('Total earned')}
              value={formatQuota(
                props.overview?.invite_reward_total_quota ?? 0
              )}
            />
            <RewardMetric
              label={t('Rewarded invites')}
              value={String(props.overview?.rewarded_invite_count ?? 0)}
            />
          </div>
        </div>
        {!props.readonly ? (
          <Button
            type='button'
            size='sm'
            className='h-8 shrink-0 gap-1.5 px-3.5 text-xs'
            disabled={
              invitePending <= 0 || !claimEnabled || props.claimingInviteRewards
            }
            onClick={props.onClaimInviteRewards}
          >
            {props.claimingInviteRewards ? (
              <Spinner data-icon='inline-start' />
            ) : (
              <HugeiconsIcon
                icon={WalletAdd02Icon}
                strokeWidth={2}
                data-icon='inline-start'
              />
            )}
            {invitePending > 0
              ? t('Claim {{amount}}', {
                  amount: formatQuota(invitePending),
                })
              : t('Nothing to claim')}
          </Button>
        ) : null}
      </div>

      {/* Top-up commissions */}
      <div className='flex flex-wrap items-center justify-between gap-3 px-4 py-3'>
        <div className='min-w-0 flex-1 space-y-1.5'>
          <div className='flex flex-wrap items-center gap-2'>
            <IconBadge tone='success' size='sm'>
              <HugeiconsIcon icon={Coins01Icon} strokeWidth={1.8} />
            </IconBadge>
            <h3 className='text-sm font-semibold'>{t('Top-up commissions')}</h3>
            <span className='text-muted-foreground text-xs'>
              {t(
                '{{rate}}% of eligible top-ups and externally paid subscriptions',
                {
                  rate: props.overview?.commission_rate ?? 0,
                }
              )}
            </span>
          </div>
          <div className='flex flex-wrap items-center gap-x-5 gap-y-1'>
            <RewardMetric
              label={t('Pending commission')}
              value={formatQuota(commissionPending)}
            />
            <RewardMetric
              label={t('Claimed')}
              value={formatQuota(props.overview?.claimed_quota ?? 0)}
            />
            <RewardMetric
              label={t('Total commission')}
              value={formatQuota(props.overview?.total_quota ?? 0)}
            />
          </div>
          {commissionPending < 0 ? (
            <p className='text-xs text-amber-700 dark:text-amber-400'>
              {t(
                'Refunds reduced the commission balance. Future commissions will cover the shortfall. The wallet balance is unchanged.'
              )}
            </p>
          ) : null}
        </div>
        {!props.readonly ? (
          <Button
            type='button'
            size='sm'
            className='h-8 shrink-0 gap-1.5 px-3.5 text-xs'
            disabled={
              commissionPending <= 0 ||
              !claimEnabled ||
              props.claimingCommission
            }
            onClick={props.onClaimCommission}
          >
            {props.claimingCommission ? (
              <Spinner data-icon='inline-start' />
            ) : (
              <HugeiconsIcon
                icon={WalletAdd02Icon}
                strokeWidth={2}
                data-icon='inline-start'
              />
            )}
            {commissionPending > 0
              ? t('Claim {{amount}}', {
                  amount: formatQuota(commissionPending),
                })
              : t('Nothing to claim')}
          </Button>
        ) : null}
      </div>
    </section>
  )
}
