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
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { BadgeCell } from '@/components/data-table'
import { GroupBadge } from '@/components/group-badge'
import { StatusBadge } from '@/components/status-badge'
import { TableId } from '@/components/table-id'

import {
  formatDuration,
  formatSubscriptionPrice,
  formatAllowance,
  formatWindowRuleSummary,
  getEffectiveBillingOptions,
} from '../lib'
import type { PlanRecord } from '../types'
import { DataTableRowActions } from './data-table-row-actions'

export function useSubscriptionsColumns(): ColumnDef<PlanRecord>[] {
  const { t } = useTranslation()

  return useMemo(
    (): ColumnDef<PlanRecord>[] => [
      {
        accessorFn: (row) => row.plan.id,
        id: 'id',
        header: t('ID'),
        meta: { mobileHidden: true },
        cell: ({ row }) => <TableId value={row.original.plan.id} />,
        size: 60,
      },
      {
        accessorFn: (row) => row.plan.title,
        id: 'title',
        header: t('Plan'),
        meta: { mobileTitle: true },
        cell: ({ row }) => {
          const plan = row.original.plan
          return (
            <div className='max-w-full min-w-0'>
              <div className='truncate font-medium'>{plan.title}</div>
              {plan.subtitle && (
                <div className='text-muted-foreground truncate text-xs'>
                  {plan.subtitle}
                </div>
              )}
            </div>
          )
        },
        size: 190,
      },
      {
        accessorFn: (row) => row.plan.price_amount,
        id: 'price',
        header: t('Price & Duration'),
        cell: ({ row }) => {
          const plan = row.original.plan
          const options = getEffectiveBillingOptions(plan)
          const minPrice = options.reduce(
            (min, o) => (o.price_amount < min ? o.price_amount : min),
            options[0]?.price_amount ?? plan.price_amount
          )
          return (
            <div className='min-w-0 tabular-nums'>
              <div className='font-semibold text-emerald-600'>
                {formatSubscriptionPrice(minPrice, plan.currency)}
                {options.length > 1 && (
                  <span className='text-muted-foreground ml-1 text-xs font-normal'>
                    {t('from')}
                  </span>
                )}
              </div>
              <div className='text-muted-foreground text-xs'>
                {options.length > 1
                  ? t('{{count}} billing cycles', { count: options.length })
                  : formatDuration(plan, t)}
              </div>
            </div>
          )
        },
        size: 130,
      },
      {
        id: 'quota_windows',
        header: t('Quota Windows'),
        meta: { mobileHidden: true },
        cell: ({ row }) => {
          const plan = row.original.plan
          const windows = plan.quota_windows || []
          if (windows.length === 0) {
            const total = Number(plan.total_amount || 0)
            return (
              <span className='text-muted-foreground text-xs'>
                {total > 0
                  ? formatAllowance(total, plan.billing_unit, t)
                  : t('Unlimited')}
              </span>
            )
          }
          return (
            <div className='flex flex-col gap-0.5 text-xs tabular-nums'>
              {windows.slice(0, 3).map((w) => (
                <span key={w.key} className='truncate'>
                  {formatWindowRuleSummary(w, t, plan.billing_unit)}
                </span>
              ))}
              {windows.length > 3 && (
                <span className='text-muted-foreground'>
                  +{windows.length - 3} {t('more')}
                </span>
              )}
            </div>
          )
        },
        size: 190,
      },
      {
        id: 'scope',
        header: t('Applicable Scope'),
        meta: { mobileHidden: true },
        cell: ({ row }) => {
          const plan = row.original.plan
          const groups = plan.allowed_groups || []
          const modelRules = plan.model_rules || []
          const modelTypes = plan.allowed_model_types || []
          const hasGroupLimit = groups.length > 0
          const hasModelLimit =
            (plan.model_scope_mode !== 'all' && modelRules.length > 0) ||
            modelTypes.length > 0

          const scopeParts: string[] = []
          if (modelRules.length && plan.model_scope_mode === 'allowlist') {
            scopeParts.push(
              t('Models: {{count}} allowed', { count: modelRules.length })
            )
          }
          if (modelRules.length && plan.model_scope_mode === 'denylist') {
            scopeParts.push(
              t('Models: {{count}} excluded', { count: modelRules.length })
            )
          }
          if (modelTypes.length) {
            scopeParts.push(modelTypes.map((mt) => mt.toUpperCase()).join('/'))
          }
          if (!hasGroupLimit && !hasModelLimit) {
            return (
              <span className='text-muted-foreground text-xs'>
                {t('All groups & models')}
              </span>
            )
          }

          return (
            <div className='flex flex-col gap-1'>
              {hasGroupLimit && (
                <BadgeCell>
                  {groups.slice(0, 2).map((g) => (
                    <GroupBadge key={g} group={g} />
                  ))}
                  {groups.length > 2 && (
                    <StatusBadge
                      label={`+${groups.length - 2}`}
                      variant='neutral'
                      copyable={false}
                    />
                  )}
                </BadgeCell>
              )}
              {hasModelLimit && (
                <span className='text-muted-foreground truncate text-xs'>
                  {scopeParts.join(' · ')}
                </span>
              )}
            </div>
          )
        },
        size: 180,
      },
      {
        id: 'stats',
        header: t('Subscribers & Usage'),
        meta: { mobileHidden: true },
        cell: ({ row }) => {
          const stats = row.original.stats
          if (!stats) {
            return <span className='text-muted-foreground text-xs'>-</span>
          }
          return (
            <div className='text-xs tabular-nums'>
              <div className='font-medium'>
                {t('{{count}} active', { count: stats.active_count })}
                {stats.scheduled_count > 0 && (
                  <span className='text-muted-foreground ml-1 font-normal'>
                    (+{stats.scheduled_count} {t('queued')})
                  </span>
                )}
              </div>
              <div className='text-muted-foreground'>
                {formatSubscriptionPrice(stats.total_revenue_usd, 'USD')} /{' '}
                {formatAllowance(
                  stats.total_consumed_quota,
                  row.original.plan.billing_unit,
                  t
                )}
              </div>
            </div>
          )
        },
        size: 160,
      },
      {
        accessorFn: (row) => row.plan.sort_order,
        id: 'sort_order',
        header: t('Priority'),
        meta: { mobileHidden: true },
        cell: ({ row }) => (
          <span className='text-muted-foreground'>
            {row.original.plan.sort_order}
          </span>
        ),
        size: 80,
      },
      {
        accessorFn: (row) => row.plan.enabled,
        id: 'enabled',
        header: t('Status'),
        meta: { mobileBadge: true },
        cell: ({ row }) =>
          row.original.plan.enabled ? (
            <StatusBadge
              label={t('Enable')}
              variant='success'
              copyable={false}
              className='-ml-1.5'
            />
          ) : (
            <StatusBadge
              label={t('Disable')}
              variant='neutral'
              copyable={false}
              className='-ml-1.5'
            />
          ),
        size: 80,
      },
      {
        id: 'actions',
        header: () => t('Actions'),
        cell: ({ row }) => <DataTableRowActions row={row} />,
        meta: { pinned: 'right' as const },
      },
    ],
    [t]
  )
}
