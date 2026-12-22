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
  Activity,
  BarChart3,
  Box,
  ClipboardList,
  CreditCard,
  FileCheck2,
  FileText,
  FlaskConical,
  Key,
  LayoutDashboard,
  MessageSquare,
  Gauge,
  Network,
  Radio,
  ServerCog,
  Settings,
  Share2,
  Ticket,
  Users,
  Wallet,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { SidebarData } from '@/components/layout/types'
import { canVisitAdminPage } from '@/lib/admin-permissions'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

/**
 * Root navigation groups partitioned into two clean workspaces:
 *   1. `developer` — 6 high-frequency core items that fit in one screen without scroll.
 *      Orders, Invoices, Subscriptions, and Referrals are unified under Billing (`/wallet`),
 *      Task logs live as a tab inside Usage Logs, and Account/Profile lives in the sidebar footer.
 *   2. `admin` — Operations console organized into 4 focused domain groups, visible only to admins
 *      via the top Workspace Switcher.
 */
export function useSidebarData(): SidebarData {
  const { t } = useTranslation()
  const user = useAuthStore((s) => s.auth.user)

  const data: SidebarData = {
    navGroups: [
      // ── Developer Workspace (6 core items) ───────────────────────────────
      {
        id: 'general',
        workspace: 'developer',
        title: t('Workspace'),
        items: [
          {
            title: t('Overview'),
            url: '/dashboard/overview',
            icon: Activity,
          },
          {
            title: t('Dashboard'),
            url: '/dashboard/models',
            activeUrls: ['/dashboard/flow', '/dashboard/users'],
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
            activeUrls: ['/usage-logs/task'],
            configUrls: ['/usage-logs/common', '/usage-logs/task'],
            icon: FileText,
          },
        ],
      },
      {
        id: 'billing-tools',
        workspace: 'developer',
        title: t('Billing & Tools'),
        items: [
          {
            title: t('Wallet'),
            url: '/wallet',
            activeUrls: ['/orders'],
            configUrls: ['/wallet', '/orders'],
            icon: Wallet,
          },
          {
            title: t('Referrals'),
            url: '/referrals',
            icon: Share2,
          },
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

      // ── Platform Operations Workspace (Admin Only) ───────────────────────
      {
        id: 'admin-routing',
        workspace: 'admin',
        title: t('Routing & Models'),
        items: [
          {
            title: t('Channels'),
            url: '/channels',
            icon: Radio,
          },
          {
            title: t('Groups & Routing'),
            url: '/smart-routing',
            icon: Network,
          },
          {
            title: t('Models'),
            url: '/models/metadata',
            icon: Box,
          },
        ],
      },
      {
        id: 'admin-users',
        workspace: 'admin',
        title: t('Users & Access'),
        items: [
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
        ],
      },
      {
        id: 'admin-finance',
        workspace: 'admin',
        title: t('Revenue & Orders'),
        items: [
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
        ],
      },
      {
        id: 'admin-platform',
        workspace: 'admin',
        title: t('Platform'),
        items: [
          {
            title: t('System monitor'),
            url: '/system-monitor',
            icon: Gauge,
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
    if (group.workspace === 'admin') {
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
