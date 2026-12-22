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
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'

import { Wallet, type WalletTab } from '@/features/wallet'

const walletSearchSchema = z.object({
  show_history: z.boolean().optional(),
  tab: z.enum(['recharge', 'subscriptions', 'orders', 'referrals']).optional(),
})

export const Route = createFileRoute('/_authenticated/wallet/')({
  validateSearch: walletSearchSchema,
  beforeLoad: ({ search }) => {
    if (search.tab === 'referrals') {
      throw redirect({
        to: '/referrals',
        replace: true,
      })
    }
  },
  component: RouteComponent,
})

function RouteComponent() {
  const { show_history, tab } = Route.useSearch()
  const navigate = useNavigate()
  const defaultTab = show_history ? 'orders' : 'recharge'
  const activeTab = tab && tab !== 'referrals' ? tab : defaultTab

  const handleTabChange = (nextTab: WalletTab) => {
    void navigate({
      to: '/wallet',
      search: nextTab === 'recharge' ? {} : { tab: nextTab },
      replace: true,
    })
  }

  return <Wallet activeTab={activeTab} onTabChange={handleTabChange} />
}
