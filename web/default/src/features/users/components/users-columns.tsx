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
import type { ColumnDef } from '@tanstack/react-table'
import { UserPlus, UsersRound } from 'lucide-react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { BadgeCell, DataTableColumnHeader } from '@/components/data-table'
import { GroupBadge } from '@/components/group-badge'
import { LongText } from '@/components/long-text'
import { StatusBadge } from '@/components/status-badge'
import { TableId } from '@/components/table-id'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { formatQuota, formatTimestamp } from '@/lib/format'

import {
  USER_STATUS,
  USER_STATUSES,
  USER_ROLES,
  isUserDeleted,
} from '../constants'
import type { User } from '../types'
import { DataTableRowActions } from './data-table-row-actions'
import { UserQuotaCell } from './user-quota-cell'

export function useUsersColumns(options?: {
  onOpenReferral?: (user: User) => void
  onAddInvitee?: (user: User) => void
}): ColumnDef<User>[] {
  const { t } = useTranslation()
  const onOpenReferral = options?.onOpenReferral
  const onAddInvitee = options?.onAddInvitee
  return useMemo(
    () => [
    {
      id: 'select',
      header: ({ table }) => (
        <Checkbox
          checked={table.getIsAllPageRowsSelected()}
          indeterminate={table.getIsSomePageRowsSelected()}
          onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
          aria-label='Select all'
          className='translate-y-[2px]'
        />
      ),
      cell: ({ row }) => (
        <Checkbox
          checked={row.getIsSelected()}
          onCheckedChange={(value) => row.toggleSelected(!!value)}
          aria-label='Select row'
          className='translate-y-[2px]'
        />
      ),
      enableSorting: false,
      enableHiding: false,
      size: 40,
    },
    {
      accessorKey: 'id',
      header: t('ID'),
      cell: ({ row }) => {
        return (
          <TableId
            value={row.getValue('id') as number}
            className='w-[60px] text-sm'
          />
        )
      },
      size: 80,
      meta: { mobileOrder: 10 },
    },
    {
      accessorKey: 'username',
      header: t('Username'),
      cell: ({ row }) => {
        const username = row.getValue('username') as string
        const displayName = row.original.display_name
        const remark = row.original.remark

        return (
          <div className='flex min-w-[130px] flex-col gap-0.5'>
            <div className='flex items-center gap-1.5'>
              <LongText className='max-w-[150px] font-medium'>
                {username}
              </LongText>
              {remark && (
                <Tooltip>
                  <TooltipTrigger
                    render={<StatusBadge variant='success' copyable={false} />}
                  >
                    <LongText className='max-w-[72px]'>{remark}</LongText>
                  </TooltipTrigger>
                  <TooltipContent>
                    <p className='text-xs'>{remark}</p>
                  </TooltipContent>
                </Tooltip>
              )}
            </div>
            {displayName && displayName !== username && (
              <LongText className='text-muted-foreground max-w-[160px] text-xs'>
                {displayName}
              </LongText>
            )}
          </div>
        )
      },
      enableHiding: false,
      size: 180,
      meta: { mobileTitle: true },
    },
    {
      accessorKey: 'status',
      header: t('Status'),
      cell: ({ row }) => {
        const user = row.original
        const requestCount = user.request_count

        const statusConfig = isUserDeleted(user)
          ? USER_STATUSES[USER_STATUS.DELETED]
          : USER_STATUSES[user.status as keyof typeof USER_STATUSES]

        if (!statusConfig) {
          return null
        }

        return (
          <Tooltip>
            <TooltipTrigger render={<div className='-ml-1.5 cursor-help' />}>
              <StatusBadge
                label={t(statusConfig.labelKey)}
                variant={statusConfig.variant}
                copyable={false}
              />
            </TooltipTrigger>
            <TooltipContent>
              <p className='text-xs'>
                {t('Requests:')} {requestCount.toLocaleString()}
              </p>
            </TooltipContent>
          </Tooltip>
        )
      },
      filterFn: (row, id, value) => {
        return value.includes(String(row.getValue(id)))
      },
      enableSorting: false,
      size: 120,
      meta: { mobileBadge: true },
    },
    {
      accessorKey: 'email',
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('Email')} />
      ),
      cell: ({ row }) => {
        const email = row.getValue('email') as string | undefined
        return (
          <LongText className='text-muted-foreground max-w-[180px] text-sm'>
            {email || '-'}
          </LongText>
        )
      },
      enableSorting: false,
      size: 210,
      meta: { label: t('Email'), mobileOrder: 40 },
    },
    {
      accessorKey: 'phone',
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('Phone Number')} />
      ),
      cell: ({ row }) => {
        const phone = row.getValue('phone') as string | undefined
        return (
          <LongText className='text-muted-foreground max-w-[140px] font-mono text-sm'>
            {phone || '-'}
          </LongText>
        )
      },
      enableSorting: false,
      size: 170,
      meta: { label: t('Phone Number'), mobileOrder: 45 },
    },
    {
      id: 'quota',
      accessorKey: 'quota',
      header: t('Quota'),
      cell: ({ row }) => {
        const user = row.original
        return (
          <div className='min-w-[160px] max-w-[220px]'>
            <UserQuotaCell used={user.used_quota} remaining={user.quota} />
          </div>
        )
      },
      size: 210,
      minSize: 160,
      meta: { mobileOrder: 50 },
    },
    {
      accessorKey: 'last_ip',
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('IP Address')} />
      ),
      cell: ({ row }) => {
        const lastIp = row.getValue('last_ip') as string | undefined
        return (
          <LongText className='text-muted-foreground max-w-[140px] font-mono text-sm'>
            {lastIp || '-'}
          </LongText>
        )
      },
      enableSorting: false,
      meta: { label: t('IP Address'), mobileHidden: true },
    },
    {
      accessorKey: 'group',
      header: t('Membership Group'),
      cell: ({ row }) => {
        const group = row.getValue('group') as string
        return (
          <BadgeCell>
            <GroupBadge group={group} />
          </BadgeCell>
        )
      },
      filterFn: (row, id, value) => {
        const group = String(row.getValue(id) || t('Membership Group')).toLowerCase()
        const searchValue = String(value).toLowerCase()
        return group.includes(searchValue)
      },
      size: 130,
      meta: { mobileOrder: 30 },
    },
    {
      accessorKey: 'role',
      header: t('Role'),
      cell: ({ row }) => {
        const roleValue = row.getValue('role') as number
        const roleConfig = USER_ROLES[roleValue as keyof typeof USER_ROLES]

        if (!roleConfig) {
          return null
        }

        return (
          <div className='flex items-center gap-x-2'>
            {roleConfig.icon && (
              <roleConfig.icon size={16} className='text-muted-foreground' />
            )}
            <span className='text-sm'>{t(roleConfig.labelKey)}</span>
          </div>
        )
      },
      filterFn: (row, id, value) => {
        return value.includes(String(row.getValue(id)))
      },
      enableSorting: false,
      size: 120,
      meta: { mobileOrder: 20 },
    },
    {
      id: 'invite_info',
      header: t('Referrals & Commission'),
      cell: ({ row }) => {
        const user = row.original
        const inviteCount = user.invite_count ?? user.aff_count ?? 0
        const revenueQuota =
          user.referral_revenue_total ??
          (user.aff_history_quota || 0) + (user.referral_commission_total || 0)
        const pendingQuota = user.referral_pending_quota ?? user.aff_quota ?? 0
        const inviterId = user.inviter_id || 0

        return (
          <div className='flex items-center gap-1'>
            <button
              type='button'
              onClick={() => onOpenReferral?.(user)}
              className='border-border/60 bg-muted/35 hover:border-primary/40 hover:bg-primary/5 group flex cursor-pointer flex-col items-start gap-0.5 rounded-md border px-2 py-1 text-left transition-colors'
              title={t('View referral & commission details')}
            >
              <div className='flex items-center gap-1.5 text-xs tabular-nums'>
                <UsersRound className='text-primary/80 size-3 shrink-0' />
                <span className='font-medium'>
                  {t('Invited')} {inviteCount}
                </span>
                <span className='text-muted-foreground'>·</span>
                <span className='text-primary font-mono font-medium'>
                  {formatQuota(revenueQuota)}
                </span>
              </div>
              {pendingQuota > 0 || inviterId > 0 ? (
                <div className='text-muted-foreground flex items-center gap-2 font-mono text-[10px]'>
                  {pendingQuota > 0 ? (
                    <span className='text-amber-600 dark:text-amber-400'>
                      {t('Pending')}: {formatQuota(pendingQuota)}
                    </span>
                  ) : null}
                  {inviterId > 0 ? (
                    <span>
                      {t('Inviter')}: #{inviterId}
                    </span>
                  ) : null}
                </div>
              ) : null}
            </button>

            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type='button'
                    onClick={() => onAddInvitee?.(user)}
                    className='text-muted-foreground hover:border-primary/40 hover:bg-primary/5 hover:text-primary inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md border border-transparent transition-colors'
                    aria-label={t('Add invitee')}
                  />
                }
              >
                <UserPlus className='size-3.5' />
              </TooltipTrigger>
              <TooltipContent>{t('Add invitee')}</TooltipContent>
            </Tooltip>
          </div>
        )
      },
      size: 215,
      enableSorting: false,
      meta: { label: t('Referrals & Commission'), mobileHidden: true },
    },
    {
      accessorKey: 'created_at',
      header: t('Created At'),
      cell: ({ row }) => {
        const ts = row.getValue('created_at') as number | undefined
        return (
          <span className='text-muted-foreground whitespace-nowrap text-sm tabular-nums'>
            {ts ? formatTimestamp(ts) : '-'}
          </span>
        )
      },
      size: 160,
      meta: { label: t('Created At'), mobileHidden: true },
    },
    {
      accessorKey: 'last_login_at',
      header: t('Last Login'),
      cell: ({ row }) => {
        const ts = row.getValue('last_login_at') as number | undefined
        return (
          <span className='text-muted-foreground whitespace-nowrap text-sm tabular-nums'>
            {ts ? formatTimestamp(ts) : '-'}
          </span>
        )
      },
      size: 160,
      meta: { label: t('Last Login'), mobileHidden: true },
    },
    {
      id: 'actions',
      header: () => t('Actions'),
      cell: ({ row }) => <DataTableRowActions row={row} />,
      meta: { pinned: 'right' as const },
    },
    ],
    [onAddInvitee, onOpenReferral, t]
  )
}
