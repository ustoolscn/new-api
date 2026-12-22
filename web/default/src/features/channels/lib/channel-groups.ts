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
import { CHANNEL_STATUS } from '../constants'
import type { Channel } from '../types'
import { parseGroupsList, parseModelsList } from './channel-utils'

export interface ChannelTagGroup {
  key: string
  tag: string | null
  isUntagged: boolean
  channels: Channel[]
  enabledCount: number
  disabledCount: number
  autoDisabledCount: number
  groups: string[]
  modelCount: number
  usedQuota: number
}

export interface ChannelAutoDisableInfo {
  reason: string
  time: number
}

/**
 * Group channels strictly by normalized tag.
 * Channels with empty/null/whitespace tags are grouped into a single untagged
 * group placed at the end of the returned list.
 */
export function groupChannelsByTag(channels: Channel[]): ChannelTagGroup[] {
  const namedOrder: string[] = []
  const buckets = new Map<string, Channel[]>()

  for (const channel of channels) {
    const normalizedTag = (channel.tag ?? '').trim()
    const existing = buckets.get(normalizedTag)
    if (existing) {
      existing.push(channel)
      continue
    }
    buckets.set(normalizedTag, [channel])
    if (normalizedTag !== '') {
      namedOrder.push(normalizedTag)
    }
  }

  const orderedKeys = [...namedOrder]
  if (buckets.has('')) {
    orderedKeys.push('')
  }

  return orderedKeys.map((key) => {
    const items = buckets.get(key) ?? []
    let enabledCount = 0
    let disabledCount = 0
    let autoDisabledCount = 0
    let usedQuota = 0
    const groupSet = new Set<string>()
    const modelSet = new Set<string>()

    for (const channel of items) {
      if (channel.status === CHANNEL_STATUS.ENABLED) {
        enabledCount += 1
      } else {
        disabledCount += 1
        if (channel.status === CHANNEL_STATUS.AUTO_DISABLED) {
          autoDisabledCount += 1
        }
      }

      usedQuota += Number(channel.used_quota) || 0

      for (const group of parseGroupsList(channel.group)) {
        groupSet.add(group)
      }
      for (const model of parseModelsList(channel.models)) {
        modelSet.add(model)
      }
    }

    const groups = [...groupSet].sort((a, b) => {
      if (a === 'default') return -1
      if (b === 'default') return 1
      return a.localeCompare(b)
    })

    const isUntagged = key === ''
    return {
      key,
      tag: isUntagged ? null : key,
      isUntagged,
      channels: items,
      enabledCount,
      disabledCount,
      autoDisabledCount,
      groups,
      modelCount: modelSet.size,
      usedQuota,
    }
  })
}

/**
 * Extract compact upstream host label from a channel base_url for quick scanning.
 */
export function extractChannelHost(
  baseUrl: string | null | undefined
): string | null {
  const raw = baseUrl?.trim()
  if (!raw) return null
  try {
    const withProtocol = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`
    const parsed = new URL(withProtocol)
    return parsed.host || raw
  } catch {
    return raw.replace(/^https?:\/\//i, '').replace(/\/+$/, '')
  }
}

/**
 * Parse auto-disable reason and timestamp from channel.other_info JSON.
 */
export function getChannelAutoDisableInfo(
  otherInfo: string | null | undefined
): ChannelAutoDisableInfo | null {
  if (!otherInfo) return null
  try {
    const parsed = JSON.parse(otherInfo) as {
      status_reason?: unknown
      status_time?: unknown
    }
    const reason =
      typeof parsed?.status_reason === 'string'
        ? parsed.status_reason.trim()
        : ''
    const time =
      typeof parsed?.status_time === 'number' ? parsed.status_time : 0
    if (!reason && !time) return null
    return { reason, time }
  } catch {
    return null
  }
}
