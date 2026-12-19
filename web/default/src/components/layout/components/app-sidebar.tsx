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
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'

import { Sidebar, SidebarContent, SidebarRail } from '@/components/ui/sidebar'
import { useLayout } from '@/context/layout-provider'
import { useSidebarView } from '@/hooks/use-sidebar-view'
import { MOTION_TRANSITION, MOTION_VARIANTS } from '@/lib/motion'

import { NavGroup } from './nav-group'
import { SidebarAccountFooter } from './sidebar-account-footer'
import { SidebarViewHeader } from './sidebar-view-header'
import { SidebarWorkspaceSwitcher } from './sidebar-workspace-switcher'

/**
 * Dual-perspective console sidebar:
 * - Top: Admin/Developer workspace switcher (or drill-in header for System Settings)
 * - Middle: Clean single-screen navigation groups
 * - Bottom: Compact live credit balance + account menu
 */
export function AppSidebar() {
  const { collapsible, variant } = useLayout()
  const {
    key,
    view,
    navGroups,
    workspace,
    hasAdminWorkspace,
    adminDefaultUrl,
  } = useSidebarView()
  const shouldReduce = useReducedMotion()

  return (
    <Sidebar collapsible={collapsible} variant={variant}>
      {view ? (
        <SidebarViewHeader view={view} />
      ) : (
        hasAdminWorkspace && (
          <SidebarWorkspaceSwitcher
            workspace={workspace}
            adminDefaultUrl={adminDefaultUrl}
          />
        )
      )}

      <SidebarContent className='py-1.5'>
        <AnimatePresence mode='wait' initial={false}>
          <motion.div
            key={key}
            initial={
              shouldReduce ? false : MOTION_VARIANTS.sidebarSlide.initial
            }
            animate={MOTION_VARIANTS.sidebarSlide.animate}
            exit={shouldReduce ? undefined : MOTION_VARIANTS.sidebarSlide.exit}
            transition={MOTION_TRANSITION.fast}
            className='flex flex-col'
          >
            {navGroups.map((props) => (
              <NavGroup key={props.id || props.title} {...props} />
            ))}
          </motion.div>
        </AnimatePresence>
      </SidebarContent>

      {view?.id !== 'system-settings' && <SidebarAccountFooter />}
      <SidebarRail />
    </Sidebar>
  )
}
