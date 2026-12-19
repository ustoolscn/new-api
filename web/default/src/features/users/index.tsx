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
import { BarChart3 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { hasPermission } from '@/lib/admin-permissions'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { AddReferralInviteeDialog } from './components/add-referral-invitee-dialog'
import { CompactUserUsageCard } from './components/compact-user-usage-card'
import { RegistrationStatistics } from './components/registration-statistics'
import { UserReferralDrawer } from './components/user-referral-drawer'
import { UsersDeleteDialog } from './components/users-delete-dialog'
import { UsersMutateDrawer } from './components/users-mutate-drawer'
import { UsersPrimaryButtons } from './components/users-primary-buttons'
import { UsersProvider, useUsers } from './components/users-provider'
import { UsersTable } from './components/users-table'
import type { ReferralInviterSummary, User } from './types'

function toReferralSummary(user: User): ReferralInviterSummary {
  const inviteCount = user.invite_count ?? user.aff_count ?? 0
  const rewardQuota = user.aff_history_quota ?? 0
  const commissionQuota = user.referral_commission_total ?? 0
  const pendingQuota = user.referral_pending_quota ?? user.aff_quota ?? 0
  return {
    id: user.id,
    username: user.username,
    display_name: user.display_name || user.username,
    invite_count: inviteCount,
    rewarded_invite_count: user.aff_count ?? inviteCount,
    invite_reward_quota: rewardQuota,
    invite_reward_pending_quota: user.aff_quota ?? 0,
    invite_reward_total_quota: rewardQuota,
    invitee_consume_total: 0,
    pending_quota: pendingQuota,
    claimed_quota: rewardQuota,
    total_quota:
      user.referral_revenue_total ?? rewardQuota + commissionQuota,
  }
}

function UsersContent() {
  const { t } = useTranslation()
  const { open, setOpen, currentRow, triggerRefresh } = useUsers()
  const user = useAuthStore((state) => state.auth.user)
  const canViewUsageStats = hasPermission(user, 'dashboard', 'read')
  const [chartsExpanded, setChartsExpanded] = useState(true)

  const referralSummary = useMemo(
    () => (currentRow ? toReferralSummary(currentRow) : null),
    [currentRow]
  )

  return (
    <>
      <SectionPageLayout>
        <SectionPageLayout.Title>{t('Users')}</SectionPageLayout.Title>
        <SectionPageLayout.Actions>
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='gap-1.5'
            onClick={() => setChartsExpanded((prev) => !prev)}
          >
            <BarChart3 className='size-3.5' />
            <span>
              {chartsExpanded ? t('Hide stats') : t('Show stats')}
            </span>
          </Button>
          <UsersPrimaryButtons />
        </SectionPageLayout.Actions>
        <SectionPageLayout.Content>
          <div className='flex w-full flex-col gap-3'>
            {/* Compact dual mini analytics cards (~170px equal height, side-by-side) */}
            {chartsExpanded ? (
              <div
                className={cn(
                  'grid grid-cols-1 gap-3',
                  canViewUsageStats && 'lg:grid-cols-2'
                )}
              >
                <RegistrationStatistics compact />
                {canViewUsageStats ? <CompactUserUsageCard /> : null}
              </div>
            ) : null}

            {/* Single unified Users table with inline Membership Group + Referrals & Commission column + has_referrals quick filter */}
            <UsersTable />
          </div>
        </SectionPageLayout.Content>
      </SectionPageLayout>

      <UsersMutateDrawer
        open={open === 'create' || open === 'update'}
        onOpenChange={(isOpen) => !isOpen && setOpen(null)}
        currentRow={open === 'update' ? currentRow || undefined : undefined}
      />
      <UsersDeleteDialog />

      <UserReferralDrawer
        user={open === 'referral' ? referralSummary : null}
        onOpenChange={(isOpen) => !isOpen && setOpen(null)}
      />
      <AddReferralInviteeDialog
        inviterId={currentRow?.id ?? 0}
        inviterName={
          currentRow
            ? currentRow.display_name || currentRow.username
            : undefined
        }
        open={open === 'add-invitee' && currentRow !== null}
        onOpenChange={(isOpen) => !isOpen && setOpen(null)}
        onSuccess={triggerRefresh}
      />
    </>
  )
}

export function Users() {
  return (
    <UsersProvider>
      <UsersContent />
    </UsersProvider>
  )
}
