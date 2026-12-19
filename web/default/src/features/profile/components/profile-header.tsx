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
import { Activity, BarChart3, WalletCards } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/status-badge'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { IconBadge, type IconBadgeTone } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { getUserAvatarFallback, getUserAvatarStyle } from '@/lib/avatar'
import { formatCompactNumber, formatQuota } from '@/lib/format'
import { getRoleLabel } from '@/lib/roles'

import { getDisplayName } from '../lib'
import type { UserProfile } from '../types'

// ============================================================================
// Profile Header Component
// ============================================================================

interface ProfileHeaderProps {
  profile: UserProfile | null
  loading: boolean
}

export function ProfileHeader({ profile, loading }: ProfileHeaderProps) {
  const { t } = useTranslation()

  if (loading) {
    return (
      <div
        data-hairline-surface=''
        className='border-border/70 bg-card/65 grid grid-cols-1 divide-y overflow-hidden rounded-xl border lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:divide-x lg:divide-y-0'
      >
        <div className='flex items-center gap-3.5 px-5 py-4'>
          <Skeleton className='size-12 shrink-0 rounded-xl' />
          <div className='min-w-0 flex-1 space-y-2'>
            <Skeleton className='h-6 w-44' />
            <Skeleton className='h-3.5 w-60' />
          </div>
        </div>
        <div className='divide-border/60 grid grid-cols-3 divide-x'>
          {['balance', 'usage', 'requests'].map((key) => (
            <div key={key} className='px-4 py-3.5'>
              <Skeleton className='h-3 w-16' />
              <Skeleton className='mt-2 h-6 w-24' />
            </div>
          ))}
        </div>
      </div>
    )
  }

  if (!profile) return null

  const displayName = getDisplayName(profile)
  const avatarName = profile.username || displayName
  const avatarFallback = getUserAvatarFallback(avatarName)
  const avatarFallbackStyle = getUserAvatarStyle(avatarName)
  const roleLabel = getRoleLabel(profile.role)
  const stats: {
    label: string
    value: string
    icon: typeof WalletCards
    tone: IconBadgeTone
  }[] = [
    {
      label: t('Current Balance'),
      value: formatQuota(profile.quota),
      icon: WalletCards,
      tone: 'success',
    },
    {
      label: t('Total Usage'),
      value: formatQuota(profile.used_quota),
      icon: BarChart3,
      tone: 'info',
    },
    {
      label: t('API Requests'),
      value: formatCompactNumber(profile.request_count),
      icon: Activity,
      tone: 'chart-4',
    },
  ]

  return (
    <section
      data-hairline-surface=''
      className='border-border/70 bg-card/65 divide-border/60 grid grid-cols-1 divide-y overflow-hidden rounded-xl border lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:divide-x lg:divide-y-0'
    >
      <div className='flex items-center gap-3.5 px-5 py-4'>
        <Avatar className='ring-border/60 size-12 shrink-0 rounded-xl text-sm ring-1'>
          <AvatarFallback
            className='rounded-xl font-semibold text-white'
            style={avatarFallbackStyle}
          >
            {avatarFallback}
          </AvatarFallback>
        </Avatar>

        <div className='min-w-0 flex-1 space-y-1'>
          <div className='flex min-w-0 flex-wrap items-center gap-2'>
            <h1 className='truncate text-lg font-semibold tracking-tight sm:text-xl'>
              {displayName}
            </h1>
            <StatusBadge
              label={roleLabel}
              variant='neutral'
              copyable={false}
            />
            <StatusBadge
              label={`${t('User ID')} ${profile.id}`}
              variant='info'
              copyText={String(profile.id)}
            />
          </div>

          <div className='text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs'>
            <span className='truncate font-mono'>@{profile.username}</span>
            {profile.email && (
              <>
                <span aria-hidden>·</span>
                <span className='truncate'>{profile.email}</span>
              </>
            )}
            {profile.group && (
              <>
                <span aria-hidden>·</span>
                <span className='truncate'>{profile.group}</span>
              </>
            )}
          </div>
        </div>
      </div>

      <div className='divide-border/60 grid grid-cols-3 divide-x'>
        {stats.map((item) => (
          <div
            key={item.label}
            className='flex min-w-0 flex-col justify-center px-4 py-3.5'
          >
            <div className='flex items-center gap-1.5'>
              <IconBadge tone={item.tone} size='stat'>
                <item.icon />
              </IconBadge>
              <span className='text-muted-foreground truncate text-[11px] font-medium tracking-wider uppercase'>
                {item.label}
              </span>
            </div>
            <div className='text-foreground mt-1.5 truncate font-mono text-lg font-semibold tracking-tight tabular-nums sm:text-xl'>
              {item.value}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}
