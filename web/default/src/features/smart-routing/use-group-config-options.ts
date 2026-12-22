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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useMemo } from 'react'

import { channelsQueryKeys } from '@/features/channels/lib/channel-actions'
import {
  deleteModelGroup,
  getSystemOptions,
} from '@/features/system-settings/api'
import { getOptionValue } from '@/features/system-settings/hooks/use-system-options'
import { useUpdateOption } from '@/features/system-settings/hooks/use-update-option'
import { safeJsonParse } from '@/features/system-settings/utils/json-parser'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

export type ModelGroupConfig = {
  name: string
  ratio: number
  selectable: boolean
  description: string
}

export function useGroupConfigOptions() {
  const isRoot = useAuthStore((s) => s.auth.user?.role === ROLE.SUPER_ADMIN)
  const optionsQuery = useQuery({
    queryKey: ['system-options'],
    queryFn: getSystemOptions,
    enabled: isRoot,
    staleTime: 5 * 60 * 1000,
  })
  const updateOption = useUpdateOption()
  const queryClient = useQueryClient()

  const parsedOptions = useMemo(
    () =>
      getOptionValue(optionsQuery.data?.data, {
        GroupRatio: '{}',
        UserUsableGroups: '{}',
        AutoGroups: '["default"]',
        DefaultUseAutoGroup: false,
        TopupGroupRatio: '{}',
        GroupGroupRatio: '{}',
        'group_ratio_setting.group_special_usable_group': '{}',
      }),
    [optionsQuery.data?.data]
  )

  const rawGroupRatio = parsedOptions.GroupRatio
  const rawUserUsableGroups = parsedOptions.UserUsableGroups
  const rawAutoGroups = parsedOptions.AutoGroups
  const defaultUseAutoGroup = parsedOptions.DefaultUseAutoGroup
  const rawTopupGroupRatio = parsedOptions.TopupGroupRatio
  const rawGroupGroupRatio = parsedOptions.GroupGroupRatio
  const rawGroupSpecialUsableGroup =
    parsedOptions['group_ratio_setting.group_special_usable_group']

  const groupRatioMap = useMemo(
    () =>
      safeJsonParse<Record<string, number>>(rawGroupRatio, {
        fallback: {},
        silent: true,
      }),
    [rawGroupRatio]
  )

  const userUsableMap = useMemo(
    () =>
      safeJsonParse<Record<string, string>>(rawUserUsableGroups, {
        fallback: {},
        silent: true,
      }),
    [rawUserUsableGroups]
  )

  const autoGroups = useMemo(() => {
    const parsed = safeJsonParse<unknown>(rawAutoGroups, {
      fallback: ['default'],
      silent: true,
    })
    return Array.isArray(parsed)
      ? parsed.filter(
          (item): item is string => typeof item === 'string' && !!item
        )
      : []
  }, [rawAutoGroups])

  const modelGroups = useMemo<ModelGroupConfig[]>(() => {
    const names = new Set<string>([
      ...Object.keys(groupRatioMap),
      ...Object.keys(userUsableMap).filter((k) => k !== 'auto'),
    ])
    return [...names]
      .filter((name) => name && name !== 'auto')
      .sort((a, b) => {
        if (a === 'default') return -1
        if (b === 'default') return 1
        return a.localeCompare(b)
      })
      .map((name) => {
        const rawRatio = Number(groupRatioMap[name])
        return {
          name,
          ratio: Number.isFinite(rawRatio) ? rawRatio : 1,
          selectable: Object.hasOwn(userUsableMap, name),
          description: userUsableMap[name] ?? '',
        }
      })
  }, [groupRatioMap, userUsableMap])

  const modelGroupMap = useMemo(() => {
    const map = new Map<string, ModelGroupConfig>()
    for (const item of modelGroups) {
      map.set(item.name, item)
    }
    return map
  }, [modelGroups])

  const invalidateAll = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['system-options'] }),
      queryClient.invalidateQueries({ queryKey: ['route-overview'] }),
      queryClient.invalidateQueries({ queryKey: ['groups'] }),
    ])
  }, [queryClient])

  const saveModelGroup = useCallback(
    async (payload: {
      originalName?: string
      name: string
      ratio: number
      selectable: boolean
      description: string
    }) => {
      const trimmed = payload.name.trim()
      if (!trimmed) throw new Error('Group name is required')
      if (trimmed === 'auto') {
        throw new Error('auto is reserved for system auto-group')
      }

      const nextRatio = { ...groupRatioMap }
      const nextUsable = { ...userUsableMap }
      let nextAuto = [...autoGroups]
      let autoChanged = false

      if (payload.originalName && payload.originalName !== trimmed) {
        delete nextRatio[payload.originalName]
        delete nextUsable[payload.originalName]
        if (nextAuto.includes(payload.originalName)) {
          nextAuto = nextAuto.map((g) =>
            g === payload.originalName ? trimmed : g
          )
          autoChanged = true
        }
      }

      nextRatio[trimmed] = payload.ratio
      if (payload.selectable) {
        nextUsable[trimmed] = payload.description.trim()
      } else {
        delete nextUsable[trimmed]
      }

      await updateOption.mutateAsync({
        key: 'GroupRatio',
        value: JSON.stringify(nextRatio),
      })
      await updateOption.mutateAsync({
        key: 'UserUsableGroups',
        value: JSON.stringify(nextUsable),
      })
      if (autoChanged) {
        await updateOption.mutateAsync({
          key: 'AutoGroups',
          value: JSON.stringify(nextAuto),
        })
      }
      await invalidateAll()
    },
    [autoGroups, groupRatioMap, invalidateAll, updateOption, userUsableMap]
  )

  const deleteGroup = useMutation({
    mutationFn: deleteModelGroup,
    onSuccess: async (_, name) => {
      await Promise.all([
        invalidateAll(),
        queryClient.invalidateQueries({ queryKey: channelsQueryKeys.all }),
        queryClient.invalidateQueries({ queryKey: ['route-strategies'] }),
        queryClient.invalidateQueries({
          queryKey: ['route-channel-editor', name],
        }),
        queryClient.invalidateQueries({
          queryKey: ['prefill_groups', 'model'],
        }),
        queryClient.invalidateQueries({ queryKey: ['playground-groups'] }),
        queryClient.invalidateQueries({ queryKey: ['playground-models'] }),
        queryClient.invalidateQueries({ queryKey: ['pricing'] }),
        queryClient.invalidateQueries({ queryKey: ['service-status'] }),
      ])
    },
  })

  const saveAutoGroupConfig = useCallback(
    async (payload: { defaultUseAutoGroup: boolean; autoGroups: string[] }) => {
      const cleaned = payload.autoGroups.filter((g) => g && g !== 'auto')
      const effectiveAutoGroups =
        payload.defaultUseAutoGroup && cleaned.length === 0
          ? [modelGroups[0]?.name || 'default']
          : cleaned

      await updateOption.mutateAsync({
        key: 'DefaultUseAutoGroup',
        value: payload.defaultUseAutoGroup,
      })
      await updateOption.mutateAsync({
        key: 'AutoGroups',
        value: JSON.stringify(effectiveAutoGroups),
      })
      await invalidateAll()
    },
    [invalidateAll, modelGroups, updateOption]
  )

  const saveMembershipConfig = useCallback(
    async (payload: {
      TopupGroupRatio: string
      GroupGroupRatio: string
      GroupSpecialUsableGroup: string
    }) => {
      await updateOption.mutateAsync({
        key: 'TopupGroupRatio',
        value: JSON.stringify(JSON.parse(payload.TopupGroupRatio)),
      })
      await updateOption.mutateAsync({
        key: 'GroupGroupRatio',
        value: JSON.stringify(JSON.parse(payload.GroupGroupRatio)),
      })
      await updateOption.mutateAsync({
        key: 'group_ratio_setting.group_special_usable_group',
        value: JSON.stringify(JSON.parse(payload.GroupSpecialUsableGroup)),
      })
      await invalidateAll()
    },
    [invalidateAll, updateOption]
  )

  return {
    isRoot,
    isLoading: optionsQuery.isLoading,
    isSaving: updateOption.isPending || deleteGroup.isPending,
    modelGroups,
    modelGroupMap,
    autoGroups,
    defaultUseAutoGroup,
    rawTopupGroupRatio,
    rawGroupGroupRatio,
    rawGroupSpecialUsableGroup,
    saveModelGroup,
    deleteModelGroup: deleteGroup.mutateAsync,
    saveAutoGroupConfig,
    saveMembershipConfig,
  }
}
