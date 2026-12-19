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
import { Copy01Icon, MoneyReceive02Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { SectionPageLayout } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { IconBadge } from '@/components/ui/icon-badge'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/components/ui/input-group'
import { Skeleton } from '@/components/ui/skeleton'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { getSelf } from '@/lib/api'
import { formatQuota } from '@/lib/format'
import { useAuthStore, type AuthUser } from '@/stores/auth-store'

import {
  claimInviteRewards,
  claimReferralCommissions,
  getReferralCode,
  getReferralOverview,
} from './api'
import { InviteeConsumeCard } from './components/invitee-consume-card'
import { ReferralRewardsCard } from './components/referral-rewards-card'

const PAGE_SIZE = 10

interface ReferralsContentProps {
  onClaimSuccess?: () => void | Promise<void>
}

export function ReferralsContent({ onClaimSuccess }: ReferralsContentProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const setUser = useAuthStore((state) => state.auth.setUser)
  const { copyToClipboard } = useCopyToClipboard()

  const codeQuery = useQuery({
    queryKey: ['referral-code'],
    queryFn: async () => {
      const response = await getReferralCode()
      if (!response.success || !response.data) {
        throw new Error(response.message || t('Failed to load referral code'))
      }
      return response.data
    },
  })

  const overviewQuery = useQuery({
    queryKey: ['referrals', PAGE_SIZE],
    queryFn: async () => {
      const response = await getReferralOverview(1, PAGE_SIZE)
      if (!response.success || !response.data) {
        throw new Error(
          response.message || t('Failed to load referral information')
        )
      }
      return response.data
    },
    placeholderData: keepPreviousData,
  })

  const refreshCurrentUser = async () => {
    const response = await getSelf()
    if (response.success && response.data) {
      setUser(response.data as AuthUser)
    }
  }

  const refreshReferralData = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['referrals'] }),
      refreshCurrentUser(),
      onClaimSuccess?.(),
    ])
  }

  const inviteRewardMutation = useMutation({
    mutationFn: claimInviteRewards,
    onSuccess: async (response) => {
      if (!response.success) {
        toast.error(response.message || t('Failed to claim invite rewards'))
        return
      }
      toast.success(response.message || t('Invite rewards claimed'))
      await refreshReferralData()
    },
    onError: () => {
      toast.error(t('Failed to claim invite rewards'))
    },
  })

  const claimMutation = useMutation({
    mutationFn: claimReferralCommissions,
    onSuccess: async (response) => {
      if (!response.success) {
        toast.error(response.message || t('Failed to claim commission'))
        return
      }
      toast.success(response.message || t('Commission claimed'))
      await refreshReferralData()
    },
    onError: () => {
      toast.error(t('Failed to claim commission'))
    },
  })

  const referralLink =
    codeQuery.data && typeof window !== 'undefined'
      ? `${window.location.origin}/sign-up?aff=${codeQuery.data}`
      : ''
  const overview = overviewQuery.data
  const stats = [
    {
      label: t('Invited users'),
      value: String(overview?.invite_count ?? 0),
    },
    {
      label: t('Rewarded invites'),
      value: String(overview?.rewarded_invite_count ?? 0),
    },
    {
      label: t('Reward per invite'),
      value: formatQuota(overview?.invite_reward_quota ?? 0),
    },
    {
      label: t('Commission rate'),
      value: `${overview?.commission_rate ?? 0}%`,
    },
  ]

  return (
    <div className='flex w-full flex-col gap-3'>
      {/* Compact top bar: referral link + 4 key metrics in one unified hairline strip */}
      <section
        data-hairline-surface=''
        className='bg-card divide-border/70 grid grid-cols-1 divide-y overflow-hidden rounded-xl border xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] xl:divide-x xl:divide-y-0'
      >
        <div className='flex flex-wrap items-center gap-3 px-4 py-2.5'>
          <div className='flex shrink-0 items-center gap-2'>
            <IconBadge tone='primary' size='sm'>
              <HugeiconsIcon icon={MoneyReceive02Icon} strokeWidth={1.8} />
            </IconBadge>
            <span className='text-sm font-semibold whitespace-nowrap'>
              {t('Your referral link')}
            </span>
          </div>
          <div className='min-w-[220px] flex-1'>
            {codeQuery.isLoading ? (
              <Skeleton className='h-8 w-full' />
            ) : (
              <InputGroup className='h-8'>
                <InputGroupInput
                  value={referralLink}
                  readOnly
                  aria-label={t('Referral link')}
                  className='h-8 font-mono text-xs'
                />
                <InputGroupAddon align='inline-end'>
                  <InputGroupButton
                    size='icon-xs'
                    onClick={() => copyToClipboard(referralLink)}
                    disabled={!referralLink}
                    aria-label={t('Copy referral link')}
                  >
                    <HugeiconsIcon icon={Copy01Icon} strokeWidth={2} />
                  </InputGroupButton>
                </InputGroupAddon>
              </InputGroup>
            )}
          </div>
        </div>

        <div className='divide-border/70 grid grid-cols-2 divide-x divide-y sm:grid-cols-4 sm:divide-y-0'>
          {stats.map((stat) => (
            <div key={stat.label} className='flex flex-col justify-center px-3.5 py-2'>
              <span className='text-muted-foreground truncate text-[11px]'>
                {stat.label}
              </span>
              {overviewQuery.isLoading ? (
                <Skeleton className='mt-1 h-5 w-14' />
              ) : (
                <span className='text-foreground mt-0.5 font-mono text-base font-bold tabular-nums'>
                  {stat.value}
                </span>
              )}
            </div>
          ))}
        </div>
      </section>

      <ReferralRewardsCard
        overview={overview}
        loading={overviewQuery.isLoading}
        claimingInviteRewards={inviteRewardMutation.isPending}
        claimingCommission={claimMutation.isPending}
        onClaimInviteRewards={() =>
          inviteRewardMutation.mutate(
            overview?.invite_reward_pending_quota ?? 0
          )
        }
        onClaimCommission={() => claimMutation.mutate()}
      />

      {overviewQuery.isError ? (
        <Card data-card-hover='false'>
          <CardContent className='flex flex-col items-center gap-3 py-10 text-center'>
            <p className='font-medium'>
              {t('Failed to load referral information')}
            </p>
            <Button
              type='button'
              variant='outline'
              onClick={() => overviewQuery.refetch()}
            >
              {t('Retry')}
            </Button>
          </CardContent>
        </Card>
      ) : null}

      <InviteeConsumeCard />
    </div>
  )
}

export function Referrals() {
  const { t } = useTranslation()

  return (
    <SectionPageLayout hideHeader>
      <SectionPageLayout.Title>{t('Referrals')}</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <div className='flex w-full flex-col gap-4'>
          <ReferralsContent />
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
