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
import { UserMultiple02Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  Activity,
  Box,
  CreditCard,
  FileCheck2,
  FileText,
  FlaskConical,
  Key,
  LayoutDashboard,
  Library,
  ListTodo,
  MessageSquare,
  Network,
  Radio,
  ReceiptText,
  ClipboardList,
  ServerCog,
  Settings,
  Ticket,
  User,
  BarChart3,
  Users,
  Wallet,
} from 'lucide-react'
import { createElement } from 'react'
import { useTranslation } from 'react-i18next'

import type { SidebarData } from '@/components/layout/types'
import { canVisitAdminPage } from '@/lib/admin-permissions'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

function ReferralNavIcon(props: { className?: string }) {
  return createElement(HugeiconsIcon, {
    icon: UserMultiple02Icon,
    strokeWidth: 2,
    className: props.className,
  })
}

/**
 * Root navigation groups for the application sidebar.
 *
 * These are shown when the URL does not match any nested sidebar view
 * registered in `layout/lib/sidebar-view-registry.ts`.
 */
export function useSidebarData(): SidebarData {
  const { t } = useTranslation()

  const user = useAuthStore((s) => s.auth.user)
  const data: SidebarData = {
    navGroups: [
      {
        id: 'utilities',
        title: t('Utilities'),
        items: [
          {
            title: t('Conversation'),
            url: '/playground',
            icon: FlaskConical,
          },
          {
            title: t('Chat'),
            icon: MessageSquare,
            type: 'chat-presets',
          },
        ],
      },
      {
        id: 'general',
        title: t('General'),
        items: [
          {
            title: t('Overview'),
            url: '/dashboard/overview',
            icon: Activity,
          },
          {
            title: t('Dashboard'),
            url: '/dashboard/models',
            icon: LayoutDashboard,
          },
          {
            title: t('API Keys'),
            url: '/keys',
            icon: Key,
          },
          {
            title: t('Usage Logs'),
            url: '/usage-logs/common',
            icon: FileText,
          },
          {
            title: t('Task Logs'),
            url: '/usage-logs/task',
            activeUrls: ['/usage-logs/drawing'],
            configUrls: ['/usage-logs/drawing', '/usage-logs/task'],
            icon: ListTodo,
          },
        ],
      },
      {
        id: 'personal',
        title: t('Personal'),
        items: [
          {
            title: t('Wallet'),
            url: '/wallet',
            icon: Wallet,
          },
          {
            title: t('My Orders'),
            url: '/orders',
            icon: ReceiptText,
          },
          {
            title: t('Referrals'),
            url: '/referrals',
            icon: ReferralNavIcon,
          },
          {
            title: t('Profile'),
            url: '/profile',
            icon: User,
          },
        ],
      },
      {
        id: 'admin',
        title: t('Admin'),
        items: [
          {
            title: t('Channels'),
            url: '/channels',
            icon: Radio,
          },
          { title: t('Smart routing'), url: '/smart-routing', icon: Network },
          {
            title: t('Routing strategy library'),
            url: '/smart-routing/strategies',
            icon: Library,
          },
          {
            title: t('Models'),
            url: '/models/metadata',
            icon: Box,
          },
          {
            title: t('Users'),
            url: '/users',
            icon: Users,
          },
          {
            title: t('Redemption Codes'),
            url: '/redemption-codes',
            icon: Ticket,
          },
          {
            title: t('Subscriptions'),
            url: '/subscriptions',
            icon: CreditCard,
          },
          {
            title: t('Order Management'),
            url: '/order-management',
            icon: ClipboardList,
            requiredRole: ROLE.ADMIN,
          },
          {
            title: t('Invoice Management'),
            url: '/invoice-management',
            icon: FileCheck2,
          },
          {
            title: t('Billing Statistics'),
            url: '/billing-statistics',
            icon: BarChart3,
          },
          {
            title: t('System Info'),
            url: '/system-info',
            icon: ServerCog,
            requiredRole: ROLE.SUPER_ADMIN,
          },
          {
            title: t('System Settings'),
            url: '/system-settings/site',
            activeUrls: ['/system-settings'],
            icon: Settings,
          },
        ],
      },
    ],
  }
  for (const group of data.navGroups) {
    if (group.id === 'admin') {
      group.items = group.items.filter(
        (item) =>
          'url' in item &&
          typeof item.url === 'string' &&
          canVisitAdminPage(user, item.url)
      )
    }
  }
  data.navGroups = data.navGroups.filter((group) => group.items.length > 0)
  return data
}
