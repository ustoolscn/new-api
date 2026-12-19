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

import { ChartColumn } from 'lucide-react'
import {
  createContext,
  lazy,
  Suspense,
  useContext,
  useState,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import type { ChannelUsageTarget } from '@/features/channels/types'
import { hasPermission } from '@/lib/admin-permissions'
import { useAuthStore } from '@/stores/auth-store'

const ChannelUsageDrawer = lazy(async () => ({
  default: (
    await import('@/features/channels/components/drawers/channel-usage-drawer')
  ).ChannelUsageDrawer,
}))
const UsageContext = createContext<
  ((target: ChannelUsageTarget) => void) | null
>(null)

export function RouteUsageProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<ChannelUsageTarget | null>(null)
  const { t } = useTranslation()
  return (
    <UsageContext.Provider value={setTarget}>
      {children}
      {target && (
        <Suspense fallback={<div role='status'>{t('Loading')}</div>}>
          <ChannelUsageDrawer
            sensitiveVisible
            open
            target={target}
            onOpenChange={(open) => {
              if (!open) {
                setTarget(null)
              }
            }}
          />
        </Suspense>
      )}
    </UsageContext.Provider>
  )
}

export function RouteUsageButton({
  channel,
}: {
  channel: { id: number; name: string }
}) {
  const show = useContext(UsageContext)
  const allowed = useAuthStore((s) =>
    hasPermission(s.auth.user, 'channel', 'read')
  )
  const { t } = useTranslation()
  if (!allowed) return null
  return (
    <Button
      type='button'
      size='sm'
      variant='outline'
      className='w-fit text-xs'
      title={t('All groups for this channel')}
      onClick={() =>
        show?.({
          scope: 'channel',
          channelId: channel.id,
          channelName: channel.name,
        })
      }
    >
      <ChartColumn />
      {t('Usage and profit')}
    </Button>
  )
}
