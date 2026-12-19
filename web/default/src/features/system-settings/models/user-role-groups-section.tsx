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
import { ArrowRight, Plus, ShieldCheck, Trash2, Users } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { FieldHelpTooltip } from '@/components/ui/field-help-tooltip'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

import { safeJsonParse } from '../utils/json-parser'

type ModelGroupRef = {
  name: string
  ratio: number
}

type UserRoleGroupsSectionProps = {
  modelGroups: ModelGroupRef[]
  topupGroupRatio: string
  groupGroupRatio: string
  groupSpecialUsableGroup: string
  onChange: (
    field: 'TopupGroupRatio' | 'GroupGroupRatio' | 'GroupSpecialUsableGroup',
    value: string
  ) => void
  headerExtra?: ReactNode
}

type VisibilityAction = 'allow' | 'hide'

type VisibilityEntry = {
  rawKey: string
  action: VisibilityAction
  groupName: string
  description: string
}

const sectionCardClassName =
  'relative shadow-sm ring-0 before:pointer-events-none before:absolute before:inset-0 before:rounded-xl before:border before:border-border/90'
const sectionHeaderClassName = 'border-b bg-muted/20'

function parseRatioMap(value: string): Record<string, number> {
  return safeJsonParse<Record<string, number>>(value, {
    fallback: {},
    silent: true,
  })
}

function parseNestedRatioMap(
  value: string
): Record<string, Record<string, number>> {
  return safeJsonParse<Record<string, Record<string, number>>>(value, {
    fallback: {},
    silent: true,
  })
}

function parseSpecialUsableMap(
  value: string
): Record<string, Record<string, string>> {
  return safeJsonParse<Record<string, Record<string, string>>>(value, {
    fallback: {},
    silent: true,
  })
}

function parseSpecialEntry(rawKey: string, desc: string): VisibilityEntry {
  if (rawKey.startsWith('-:')) {
    return {
      rawKey,
      action: 'hide',
      groupName: rawKey.slice(2),
      description: desc,
    }
  }
  if (rawKey.startsWith('+:')) {
    return {
      rawKey,
      action: 'allow',
      groupName: rawKey.slice(2),
      description: desc,
    }
  }
  return {
    rawKey,
    action: 'allow',
    groupName: rawKey,
    description: desc,
  }
}

function encodeSpecialKey(action: VisibilityAction, groupName: string): string {
  return `${action === 'hide' ? '-:' : '+:'}${groupName}`
}

function formatRatioDeltaBadge(
  baseRatio: number | undefined,
  overrideRatio: number
): { label: string; tone: 'discount' | 'markup' | 'same' } | null {
  if (
    baseRatio === undefined ||
    !Number.isFinite(baseRatio) ||
    baseRatio <= 0 ||
    !Number.isFinite(overrideRatio)
  ) {
    return null
  }
  const pct = Math.round((overrideRatio / baseRatio) * 100)
  if (pct === 100) {
    return { label: '100%', tone: 'same' }
  }
  if (pct < 100) {
    return { label: `-${100 - pct}%`, tone: 'discount' }
  }
  return { label: `+${pct - 100}%`, tone: 'markup' }
}

export function UserRoleGroupsSection({
  modelGroups,
  topupGroupRatio,
  groupGroupRatio,
  groupSpecialUsableGroup,
  onChange,
  headerExtra,
}: UserRoleGroupsSectionProps) {
  const { t } = useTranslation()
  const [newRoleName, setNewRoleName] = useState('')

  const topupMap = useMemo(() => parseRatioMap(topupGroupRatio), [topupGroupRatio])
  const overrideMap = useMemo(
    () => parseNestedRatioMap(groupGroupRatio),
    [groupGroupRatio]
  )
  const specialMap = useMemo(
    () => parseSpecialUsableMap(groupSpecialUsableGroup),
    [groupSpecialUsableGroup]
  )

  const modelGroupByName = useMemo(() => {
    const map = new Map<string, number>()
    for (const g of modelGroups) {
      map.set(g.name, g.ratio)
    }
    return map
  }, [modelGroups])

  const roleNames = useMemo(() => {
    const set = new Set<string>([
      ...Object.keys(topupMap),
      ...Object.keys(overrideMap),
      ...Object.keys(specialMap),
    ])
    return [...set].sort((a, b) => {
      if (a === 'default') return -1
      if (b === 'default') return 1
      return a.localeCompare(b)
    })
  }, [topupMap, overrideMap, specialMap])

  const emitTopup = (next: Record<string, number>) => {
    onChange('TopupGroupRatio', JSON.stringify(next, null, 2))
  }

  const emitOverrides = (next: Record<string, Record<string, number>>) => {
    const cleaned: Record<string, Record<string, number>> = {}
    for (const [role, rules] of Object.entries(next)) {
      if (Object.keys(rules).length > 0) {
        cleaned[role] = rules
      }
    }
    onChange('GroupGroupRatio', JSON.stringify(cleaned, null, 2))
  }

  const emitSpecial = (next: Record<string, Record<string, string>>) => {
    const cleaned: Record<string, Record<string, string>> = {}
    for (const [role, rules] of Object.entries(next)) {
      if (Object.keys(rules).length > 0) {
        cleaned[role] = rules
      }
    }
    onChange('GroupSpecialUsableGroup', JSON.stringify(cleaned, null, 2))
  }

  const handleAddRole = () => {
    const trimmed = newRoleName.trim()
    if (!trimmed) return
    if (!Object.hasOwn(topupMap, trimmed)) {
      emitTopup({ ...topupMap, [trimmed]: 1 })
    }
    setNewRoleName('')
  }

  const handleRemoveRole = (role: string) => {
    const nextTopup = { ...topupMap }
    delete nextTopup[role]
    emitTopup(nextTopup)

    if (Object.hasOwn(overrideMap, role)) {
      const nextOverrides = { ...overrideMap }
      delete nextOverrides[role]
      emitOverrides(nextOverrides)
    }

    if (Object.hasOwn(specialMap, role)) {
      const nextSpecial = { ...specialMap }
      delete nextSpecial[role]
      emitSpecial(nextSpecial)
    }
  }

  const handleTopupRatioChange = (role: string, raw: string) => {
    const num = Number(raw)
    if (!Number.isFinite(num) || num < 0) return
    emitTopup({ ...topupMap, [role]: num })
  }

  const handleAddModelOverride = (role: string, targetModelGroup: string) => {
    const roleRules = { ...(overrideMap[role] ?? {}) }
    if (Object.hasOwn(roleRules, targetModelGroup)) return
    const base = modelGroupByName.get(targetModelGroup) ?? 1
    const suggested = Number((base * 0.8).toFixed(4))
    roleRules[targetModelGroup] = suggested
    emitOverrides({ ...overrideMap, [role]: roleRules })
    if (!Object.hasOwn(topupMap, role)) {
      emitTopup({ ...topupMap, [role]: 1 })
    }
  }

  const handleUpdateModelOverride = (
    role: string,
    oldTarget: string,
    newTarget: string,
    ratio: number
  ) => {
    if (!Number.isFinite(ratio) || ratio < 0) return
    const roleRules = { ...(overrideMap[role] ?? {}) }
    if (oldTarget !== newTarget) {
      delete roleRules[oldTarget]
    }
    roleRules[newTarget] = ratio
    emitOverrides({ ...overrideMap, [role]: roleRules })
  }

  const handleRemoveModelOverride = (role: string, targetModelGroup: string) => {
    const roleRules = { ...(overrideMap[role] ?? {}) }
    delete roleRules[targetModelGroup]
    emitOverrides({ ...overrideMap, [role]: roleRules })
  }

  const handleAddVisibilityRule = (role: string, targetModelGroup: string) => {
    const roleRules = { ...(specialMap[role] ?? {}) }
    const key = encodeSpecialKey('allow', targetModelGroup)
    if (Object.hasOwn(roleRules, key)) return
    roleRules[key] = targetModelGroup
    emitSpecial({ ...specialMap, [role]: roleRules })
    if (!Object.hasOwn(topupMap, role)) {
      emitTopup({ ...topupMap, [role]: 1 })
    }
  }

  const handleUpdateVisibilityRule = (
    role: string,
    oldRawKey: string,
    action: VisibilityAction,
    groupName: string,
    description: string
  ) => {
    const roleRules = { ...(specialMap[role] ?? {}) }
    delete roleRules[oldRawKey]
    const nextKey = encodeSpecialKey(action, groupName)
    roleRules[nextKey] = action === 'hide' ? '' : description
    emitSpecial({ ...specialMap, [role]: roleRules })
  }

  const handleRemoveVisibilityRule = (role: string, rawKey: string) => {
    const roleRules = { ...(specialMap[role] ?? {}) }
    delete roleRules[rawKey]
    emitSpecial({ ...specialMap, [role]: roleRules })
  }

  return (
    <Card className={sectionCardClassName}>
      <CardHeader className={`${sectionHeaderClassName} py-3`}>
        <div className='flex flex-wrap items-center justify-between gap-2.5'>
          <CardTitle className='flex items-center gap-1.5 text-sm'>
            <Users className='text-primary h-4 w-4' />
            <span>{t('Membership Groups & Benefits')}</span>
            <FieldHelpTooltip>
              {t(
                'Define user membership tiers (e.g. default, vip, svip) separately from model/channel groups and system admin roles. Each tier can set its own top-up multiplier, custom billing multiplier when calling specific model groups (e.g. 0.8x instead of 1x), and extra visible or hidden model groups.'
              )}
            </FieldHelpTooltip>
          </CardTitle>
          <div className='flex flex-wrap items-center gap-2'>
            <Input
              value={newRoleName}
              onChange={(e) => setNewRoleName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  handleAddRole()
                }
              }}
              placeholder={t('Tier name (e.g. vip, svip)')}
              className='h-8 w-40 text-xs'
            />
            <Button
              type='button'
              size='sm'
              className='h-8 text-xs'
              onClick={handleAddRole}
              disabled={!newRoleName.trim()}
            >
              <Plus className='mr-1 h-3.5 w-3.5' />
              {t('Add membership group')}
            </Button>
            {headerExtra}
          </div>
        </div>
      </CardHeader>

      <CardContent className='space-y-3 pt-3'>
        {roleNames.length === 0 ? (
          <div className='text-muted-foreground rounded-lg border border-dashed px-4 py-6 text-center text-xs'>
            {t(
              'No membership groups configured yet. Add a tier above (such as vip or svip) to customize its recharge multiplier and per-model-group billing ratios.'
            )}
          </div>
        ) : (
          roleNames.map((role) => {
            const topupVal = topupMap[role] ?? 1
            const overrides = Object.entries(overrideMap[role] ?? {})
            const visibilityEntries = Object.entries(specialMap[role] ?? {}).map(
              ([rawKey, desc]) => parseSpecialEntry(rawKey, String(desc ?? ''))
            )
            const usedOverrideTargets = new Set(overrides.map(([k]) => k))
            const availableOverrideTargets = modelGroups.filter(
              (g) => !usedOverrideTargets.has(g.name)
            )
            const usedVisibilityTargets = new Set(
              visibilityEntries.map((e) => e.groupName)
            )
            const availableVisibilityTargets = modelGroups.filter(
              (g) => !usedVisibilityTargets.has(g.name)
            )

            return (
              <div
                key={role}
                className='border-border/80 bg-background/50 overflow-hidden rounded-xl border'
              >
                {/* Role Header */}
                <div className='bg-muted/25 border-border/60 flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3'>
                  <div className='flex flex-wrap items-center gap-2'>
                    <Badge
                      variant='secondary'
                      className='font-mono text-xs font-semibold'
                    >
                      {role}
                    </Badge>
                    <span className='text-muted-foreground text-xs'>
                      {t('{{count}} custom ratios', {
                        count: overrides.length,
                      })}
                    </span>
                    {visibilityEntries.length > 0 && (
                      <span className='text-muted-foreground text-xs'>
                        ·{' '}
                        {t('{{count}} visibility rules', {
                          count: visibilityEntries.length,
                        })}
                      </span>
                    )}
                  </div>

                  <div className='flex items-center gap-3'>
                    <div className='flex items-center gap-1.5'>
                      <span className='text-muted-foreground text-xs'>
                        {t('Top-up ratio')}
                      </span>
                      <Input
                        type='number'
                        step='any'
                        min='0'
                        value={String(topupVal)}
                        onChange={(e) =>
                          handleTopupRatioChange(role, e.target.value)
                        }
                        className='h-7 w-20 text-right font-mono text-xs tabular-nums'
                        aria-label={`${role} top-up ratio`}
                      />
                      <span className='text-muted-foreground text-xs'>x</span>
                    </div>
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon'
                      className='text-muted-foreground hover:text-destructive h-7 w-7'
                      onClick={() => handleRemoveRole(role)}
                      aria-label={t('Delete membership group')}
                    >
                      <Trash2 className='h-3.5 w-3.5' />
                    </Button>
                  </div>
                </div>

                {/* Role Body */}
                <div className='divide-border/50 divide-y'>
                  {/* Section A: Model Group Ratio Overrides */}
                  <div className='space-y-2 px-4 py-2.5'>
                    <div className='flex flex-wrap items-center justify-between gap-2'>
                      <div className='flex items-center gap-1.5'>
                        <p className='text-xs font-medium'>
                          {t('Custom model-group billing ratios')}
                        </p>
                        <FieldHelpTooltip>
                          {t(
                            'Override the base ratio when users with this role call a specific model/channel group.'
                          )}
                        </FieldHelpTooltip>
                      </div>
                      {availableOverrideTargets.length > 0 && (
                        <Select
                          value={null}
                          onValueChange={(target) => {
                            if (typeof target === 'string' && target) {
                              handleAddModelOverride(role, target)
                            }
                          }}
                        >
                          <SelectTrigger className='h-7 w-auto min-w-[165px] text-xs'>
                            <SelectValue
                              placeholder={t('+ Add model group ratio')}
                            />
                          </SelectTrigger>
                          <SelectContent alignItemWithTrigger={false}>
                            <SelectGroup>
                              {availableOverrideTargets.map((g) => (
                                <SelectItem key={g.name} value={g.name}>
                                  {g.name} ({t('Base {{ratio}}x', { ratio: g.ratio })})
                                </SelectItem>
                              ))}
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      )}
                    </div>

                    {overrides.length > 0 && (
                      <div className='space-y-1.5'>
                        {overrides.map(([targetGroup, overrideRatio]) => {
                          const baseRatio = modelGroupByName.get(targetGroup)
                          const delta = formatRatioDeltaBadge(
                            baseRatio,
                            overrideRatio
                          )
                          const targetOptions = [
                            targetGroup,
                            ...availableOverrideTargets.map((g) => g.name),
                          ]
                          return (
                            <div
                              key={targetGroup}
                              className='bg-muted/20 border-border/50 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2'
                            >
                              <Select
                                value={targetGroup}
                                onValueChange={(nextTarget) => {
                                  if (
                                    typeof nextTarget === 'string' &&
                                    nextTarget
                                  ) {
                                    handleUpdateModelOverride(
                                      role,
                                      targetGroup,
                                      nextTarget,
                                      overrideRatio
                                    )
                                  }
                                }}
                              >
                                <SelectTrigger className='h-7 w-40 font-mono text-xs'>
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent alignItemWithTrigger={false}>
                                  <SelectGroup>
                                    {targetOptions.map((opt) => (
                                      <SelectItem key={opt} value={opt}>
                                        {opt}
                                      </SelectItem>
                                    ))}
                                  </SelectGroup>
                                </SelectContent>
                              </Select>

                              <span className='text-muted-foreground text-xs tabular-nums'>
                                {baseRatio !== undefined
                                  ? t('Base {{ratio}}x', { ratio: baseRatio })
                                  : t('Unlisted model group')}
                              </span>

                              <ArrowRight className='text-muted-foreground h-3.5 w-3.5 shrink-0' />

                              <div className='flex items-center gap-1'>
                                <Input
                                  type='number'
                                  step='any'
                                  min='0'
                                  value={String(overrideRatio)}
                                  onChange={(e) => {
                                    const num = Number(e.target.value)
                                    if (Number.isFinite(num) && num >= 0) {
                                      handleUpdateModelOverride(
                                        role,
                                        targetGroup,
                                        targetGroup,
                                        num
                                      )
                                    }
                                  }}
                                  className='h-7 w-20 text-right font-mono text-xs tabular-nums'
                                />
                                <span className='text-muted-foreground text-xs'>
                                  x
                                </span>
                              </div>

                              {delta && (
                                <Badge
                                  variant='outline'
                                  className={
                                    delta.tone === 'discount'
                                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-[11px] tabular-nums'
                                      : delta.tone === 'markup'
                                        ? 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400 text-[11px] tabular-nums'
                                        : 'text-muted-foreground text-[11px] tabular-nums'
                                  }
                                >
                                  {delta.label}
                                </Badge>
                              )}

                              <Button
                                type='button'
                                variant='ghost'
                                size='icon'
                                className='text-muted-foreground hover:text-destructive ml-auto h-7 w-7'
                                onClick={() =>
                                  handleRemoveModelOverride(role, targetGroup)
                                }
                                aria-label={t('Delete')}
                              >
                                <Trash2 className='h-3.5 w-3.5' />
                              </Button>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>

                  {/* Section B: Model Group Visibility Permissions */}
                  <div className='space-y-2 px-4 py-2.5'>
                    <div className='flex flex-wrap items-center justify-between gap-2'>
                      <div className='flex items-center gap-1.5'>
                        <ShieldCheck className='text-muted-foreground h-3.5 w-3.5' />
                        <p className='text-xs font-medium'>
                          {t('Model-group visibility permissions')}
                        </p>
                        <FieldHelpTooltip>
                          {t(
                            'Special usable group rules make extra token groups visible to, or hide default ones from, users of a specific user group.'
                          )}
                        </FieldHelpTooltip>
                      </div>
                      {availableVisibilityTargets.length > 0 && (
                        <Select
                          value={null}
                          onValueChange={(target) => {
                            if (typeof target === 'string' && target) {
                              handleAddVisibilityRule(role, target)
                            }
                          }}
                        >
                          <SelectTrigger className='h-7 w-auto min-w-[165px] text-xs'>
                            <SelectValue
                              placeholder={t('+ Add visibility rule')}
                            />
                          </SelectTrigger>
                          <SelectContent alignItemWithTrigger={false}>
                            <SelectGroup>
                              {availableVisibilityTargets.map((g) => (
                                <SelectItem key={g.name} value={g.name}>
                                  {g.name}
                                </SelectItem>
                              ))}
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      )}
                    </div>

                    {visibilityEntries.length > 0 && (
                      <div className='space-y-2'>
                        {visibilityEntries.map((entry) => {
                          const groupChoices = [
                            entry.groupName,
                            ...availableVisibilityTargets.map((g) => g.name),
                          ]
                          return (
                            <div
                              key={entry.rawKey}
                              className='bg-muted/20 border-border/50 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2'
                            >
                              <Select
                                value={entry.action}
                                onValueChange={(nextAction) => {
                                  if (
                                    nextAction === 'allow' ||
                                    nextAction === 'hide'
                                  ) {
                                    handleUpdateVisibilityRule(
                                      role,
                                      entry.rawKey,
                                      nextAction,
                                      entry.groupName,
                                      entry.description
                                    )
                                  }
                                }}
                              >
                                <SelectTrigger className='h-7 w-28 text-xs'>
                                  <SelectValue>
                                    {entry.action === 'allow'
                                      ? t('Allow (+)')
                                      : t('Hide (-)')}
                                  </SelectValue>
                                </SelectTrigger>
                                <SelectContent alignItemWithTrigger={false}>
                                  <SelectGroup>
                                    <SelectItem value='allow'>
                                      {t('Allow (+)')}
                                    </SelectItem>
                                    <SelectItem value='hide'>
                                      {t('Hide (-)')}
                                    </SelectItem>
                                  </SelectGroup>
                                </SelectContent>
                              </Select>

                              <Select
                                value={entry.groupName}
                                onValueChange={(nextGroup) => {
                                  if (
                                    typeof nextGroup === 'string' &&
                                    nextGroup
                                  ) {
                                    handleUpdateVisibilityRule(
                                      role,
                                      entry.rawKey,
                                      entry.action,
                                      nextGroup,
                                      entry.description
                                    )
                                  }
                                }}
                              >
                                <SelectTrigger className='h-7 w-36 font-mono text-xs'>
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent alignItemWithTrigger={false}>
                                  <SelectGroup>
                                    {groupChoices.map((g) => (
                                      <SelectItem key={g} value={g}>
                                        {g}
                                      </SelectItem>
                                    ))}
                                  </SelectGroup>
                                </SelectContent>
                              </Select>

                              {entry.action === 'allow' && (
                                <Input
                                  value={entry.description}
                                  onChange={(e) =>
                                    handleUpdateVisibilityRule(
                                      role,
                                      entry.rawKey,
                                      entry.action,
                                      entry.groupName,
                                      e.target.value
                                    )
                                  }
                                  placeholder={t('Display description')}
                                  className='h-7 min-w-[140px] flex-1 text-xs'
                                />
                              )}

                              <Button
                                type='button'
                                variant='ghost'
                                size='icon'
                                className='text-muted-foreground hover:text-destructive ml-auto h-7 w-7'
                                onClick={() =>
                                  handleRemoveVisibilityRule(role, entry.rawKey)
                                }
                                aria-label={t('Delete')}
                              >
                                <Trash2 className='h-3.5 w-3.5' />
                              </Button>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )
          })
        )}
      </CardContent>
    </Card>
  )
}
