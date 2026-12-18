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
export const rankKeys = ['cost', 'success', 'latency', 'priority'] as const
export type RankKey = (typeof rankKeys)[number]

export const rankings = {
  cost: 'Cost multiplier',
  latency: 'Latency',
  success: 'Success rate',
  priority: 'Priority',
} as const

// Mirror RoutePolicy.rankOrder for policies saved before ordered criteria.
export function resolveRankOrder(policy: {
  rank_order?: (RankKey | 'cache')[]
  ranking?: RankKey | 'cache'
}): RankKey[] {
  if (policy.rank_order?.length) {
    const keys = policy.rank_order.filter(
      (key): key is RankKey => key !== 'cache'
    )
    return keys.length ? keys : ['priority', 'success', 'latency']
  }
  if (policy.ranking === 'cache') return ['priority', 'success', 'latency']
  const first = policy.ranking || 'cost'
  return [
    first,
    ...(['priority', 'success', 'latency'] as const).filter(
      (key) => key !== first
    ),
  ]
}

export function moveRank(order: RankKey[], from: number, to: number) {
  if (
    from === to ||
    from < 0 ||
    to < 0 ||
    from >= order.length ||
    to >= order.length
  ) {
    return order
  }
  const next = [...order]
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}
