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
import { useLocation } from '@tanstack/react-router'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { resolveSidebarView } from '@/components/layout/lib/sidebar-view-registry'
import type {
  NavGroup,
  ResolvedSidebarView,
  SidebarWorkspace,
} from '@/components/layout/types'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { useSidebarConfig } from './use-sidebar-config'
import { useSidebarData } from './use-sidebar-data'

const ADMIN_PATH_PREFIXES = [
  '/channels',
  '/smart-routing',
  '/models',
  '/iq-gallery',
  '/users',
  '/redemption-codes',
  '/subscriptions',
  '/order-management',
  '/invoice-management',
  '/billing-statistics',
  '/system-monitor',
  '/system-info',
  '/system-settings',
]

export function isAdminRoutePath(pathname: string): boolean {
  return ADMIN_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  )
}

/**
 * Resolve the active sidebar view and workspace (`developer` vs `admin`)
 * for the current location.
 */
export function useSidebarView(): ResolvedSidebarView {
  const { t } = useTranslation()
  const pathname = useLocation({ select: (l) => l.pathname })
  const userRole = useAuthStore((s) => s.auth.user?.role)
  const rootSidebarData = useSidebarData()
  const configFilteredRoot = useSidebarConfig(rootSidebarData.navGroups)

  const { developerGroups, adminGroups, adminDefaultUrl } = useMemo(() => {
    const role = userRole ?? ROLE.GUEST
    const isAdmin = role >= ROLE.ADMIN
    const filtered = configFilteredRoot
      .filter((group) => (group.workspace === 'admin' ? isAdmin : true))
      .map((group) => {
        const items = group.items.filter(
          (item) => item.requiredRole === undefined || role >= item.requiredRole
        )
        return items.length === group.items.length ? group : { ...group, items }
      })
      .filter((group) => group.items.length > 0)

    const dev: NavGroup[] = []
    const adm: NavGroup[] = []
    for (const group of filtered) {
      if (group.workspace === 'admin') {
        adm.push(group)
      } else {
        dev.push(group)
      }
    }

    let firstAdminUrl: string | null = null
    for (const group of adm) {
      for (const item of group.items) {
        if ('url' in item && typeof item.url === 'string') {
          firstAdminUrl = item.url
          break
        }
      }
      if (firstAdminUrl) break
    }

    return {
      developerGroups: dev,
      adminGroups: adm,
      adminDefaultUrl: firstAdminUrl,
    }
  }, [configFilteredRoot, userRole])

  const hasAdminWorkspace = adminGroups.length > 0
  const workspace: SidebarWorkspace =
    hasAdminWorkspace && isAdminRoutePath(pathname) ? 'admin' : 'developer'

  const view = resolveSidebarView(pathname)

  if (view) {
    return {
      key: view.id,
      view,
      navGroups: view.getNavGroups(t),
      workspace: 'admin',
      hasAdminWorkspace,
      adminDefaultUrl,
    }
  }

  return {
    key: `__root_${workspace}`,
    view: null,
    navGroups: workspace === 'admin' ? adminGroups : developerGroups,
    workspace,
    hasAdminWorkspace,
    adminDefaultUrl,
  }
}
