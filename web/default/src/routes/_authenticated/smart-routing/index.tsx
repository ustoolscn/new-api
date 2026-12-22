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
import { createFileRoute, redirect } from '@tanstack/react-router'
import z from 'zod'

import { SmartRouting } from '@/features/smart-routing'
import { hasPermission, canVisitAdminPage } from '@/lib/admin-permissions'
import { useAuthStore } from '@/stores/auth-store'

export const Route = createFileRoute('/_authenticated/smart-routing/')({
  beforeLoad: ({ search }) => {
    const { auth } = useAuthStore.getState()

    if (
      !canVisitAdminPage(auth.user, '/smart-routing') ||
      (search.group && !hasPermission(auth.user, 'routing', 'write'))
    ) {
      throw redirect({
        to: '/403',
      })
    }
  },
  validateSearch: z.object({
    // Overview selection is read-only. The existing group parameter opens
    // the settings editor and continues to require routing write access.
    focus: z.string().optional().catch(undefined),
    group: z.string().optional().catch(undefined),
    tab: z
      .enum(['membership', 'groups', 'history', 'strategies'])
      .optional()
      .catch(undefined),
    strategy: z.coerce.number().int().positive().optional().catch(undefined),
  }),
  component: SmartRouting,
})
