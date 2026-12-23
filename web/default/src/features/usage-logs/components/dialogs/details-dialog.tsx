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
import { useQuery } from '@tanstack/react-query'
import type { TFunction } from 'i18next'
import {
  Copy,
  Check,
  Route,
  Settings2,
  AlertTriangle,
  Headphones,
  Monitor,
  Cloud,
  Globe,
  ShieldCheck,
  UserCog,
  Info,
  LogIn,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  sideDrawerContentClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
} from '@/components/drawer-layout'
import { StatusBadge, type StatusBadgeProps } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { IconBadge, type IconBadgeTone } from '@/components/ui/icon-badge'
import { Label } from '@/components/ui/label'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { DynamicPricingBreakdown } from '@/features/pricing/components/dynamic-pricing-breakdown'
import { formatAllowance } from '@/features/subscriptions/lib/format'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { formatBillingCurrencyFromUSD } from '@/lib/currency'
import {
  formatLogQuota,
  formatTokens,
  formatUseTime,
  logDurationMs,
} from '@/lib/format'
import { cn } from '@/lib/utils'

import { getLogRequestSnapshot } from '../../api'
import type { UsageLog } from '../../data/schema'
import {
  parseLogOther,
  formatTrafficSize,
  getLogModels,
  getLogTransport,
  getLogTrafficBytes,
  getParamOverrideActionLabel,
  parseAuditLine,
  decodeBillingExprB64,
  getTieredBillingSummary,
  hasAnyCacheTokens,
  isViolationFeeLog,
  getFirstResponseTimeColor,
  getResponseTimeColor,
  renderAuditContent,
} from '../../lib/format'
import { getFailureInfo } from '../../lib/log-failure'
import { getUncachedInputTokens } from '../../lib/tokens'
import {
  getLogTypeConfig,
  isPerCallBilling,
  isTimingLogType,
} from '../../lib/utils'
import {
  USAGE_BILLING_PATH,
  type LogOtherData,
  type ModerationResult,
  type RequestSnapshot,
} from '../../types'
import { ReasoningLevelBadge } from '../model-badge'

// Maps a channel-update changed-field token (as recorded by the backend audit)
// to its i18n label key for display in the audit details.
const CHANNEL_FIELD_LABELS: Record<string, string> = {
  status: 'Status',
  models: 'Models',
  group: 'Group',
  type: 'Type',
  base_url: 'Base URL',
  key: 'Key',
}

function timingTextColorClass(
  variant: 'success' | 'warning' | 'danger'
): string {
  if (variant === 'success') return 'text-emerald-600'
  if (variant === 'warning') return 'text-amber-600'
  return 'text-rose-600'
}

function DetailRow(props: {
  label: React.ReactNode
  value: React.ReactNode
  mono?: boolean
  muted?: boolean
}) {
  return (
    <div className='grid min-w-0 grid-cols-[5.25rem_minmax(0,1fr)] gap-2 text-sm sm:grid-cols-[7rem_minmax(0,1fr)] sm:gap-3'>
      <span className='text-muted-foreground min-w-0 text-xs'>
        {props.label}
      </span>
      <span
        className={cn(
          'max-w-full min-w-0 text-xs break-all sm:wrap-break-word',
          props.mono && 'font-mono',
          props.muted && 'text-muted-foreground'
        )}
      >
        {props.value}
      </span>
    </div>
  )
}

function DetailSection(props: {
  icon?: React.ReactNode
  iconTone?: IconBadgeTone
  label: string
  variant?: 'default' | 'danger'
  children: React.ReactNode
}) {
  const isDanger = props.variant === 'danger'
  const iconTone = isDanger ? 'destructive' : props.iconTone
  return (
    <div className='min-w-0 space-y-1.5'>
      <Label
        className={cn(
          'flex items-center gap-1.5 text-xs font-semibold',
          isDanger && 'text-red-500'
        )}
      >
        {props.icon && (
          <IconBadge tone={iconTone} size='xs'>
            {props.icon}
          </IconBadge>
        )}
        {props.label}
      </Label>
      <div
        className={cn(
          'min-w-0 space-y-1 overflow-hidden rounded-md border p-2.5 max-sm:p-2',
          isDanger
            ? 'border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950/20'
            : 'bg-muted/30'
        )}
      >
        {props.children}
      </div>
    </div>
  )
}

function formatRatio(ratio: number | undefined): string {
  if (ratio == null) return '-'
  return ratio.toFixed(4)
}

function formatBillingFormulaPart(
  tokens: number,
  price: number,
  label: string
): string {
  if (tokens <= 0 || price <= 0) return ''
  return `${tokens.toLocaleString()} ${label} × ${formatBillingCurrencyFromUSD(price, { digitsLarge: 4, digitsSmall: 6, abbreviate: false })}/M`
}

function billingTokensForField(
  field: string,
  log: UsageLog,
  other: LogOtherData
): number {
  switch (field) {
    case 'inputPrice':
      return getUncachedInputTokens(log.prompt_tokens || 0, other)
    case 'outputPrice':
      return log.completion_tokens || 0
    case 'cacheReadPrice':
      return other.cache_tokens || 0
    case 'cacheCreatePrice':
      return other.cache_creation_tokens || 0
    case 'cacheCreate1hPrice':
      return other.cache_creation_tokens_1h || 0
    case 'imagePrice':
      return other.image_output || 0
    case 'audioInputPrice':
      return other.audio_input || 0
    case 'audioOutputPrice':
      return other.audio_output || 0
    default:
      return 0
  }
}

function formatSnapshotValue(value: unknown): string {
  if (value == null || value === '') return '-'
  if (typeof value === 'string') return value
  return JSON.stringify(value, null, 2)
}

function SnapshotImage({ src, index }: { src: string; index: number }) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  if (!/^data:image\/(png|jpeg|gif|webp);base64,/.test(src)) return null

  return (
    <button
      type='button'
      aria-expanded={expanded}
      title={expanded ? t('Collapse') : t('Expand')}
      className={cn(
        'bg-muted/30 flex flex-col items-center gap-1 overflow-hidden rounded-md border p-1 text-xs',
        expanded ? 'w-full cursor-zoom-out' : 'cursor-zoom-in'
      )}
      onClick={() => setExpanded(!expanded)}
    >
      <img
        src={src}
        alt={`${t('Image')} ${index}`}
        loading='lazy'
        className={cn(
          'object-contain',
          expanded ? 'max-h-[65vh] w-full' : 'size-24'
        )}
      />
      {t('Image')} {index}
    </button>
  )
}

function RequestSnapshotSection(props: {
  log: UsageLog
  snapshot: RequestSnapshot | null
  onCopy: (text: string) => void
  copiedText: string | null
}) {
  const { t } = useTranslation()
  const snapshotQuery = useQuery({
    queryKey: [
      'usage-log-request-snapshot',
      props.log.id,
      props.log.request_id,
      props.log.created_at,
      props.log.type,
      props.log.channel,
    ],
    queryFn: ({ signal }) => getLogRequestSnapshot(props.log, signal),
    enabled: !props.snapshot,
    staleTime: Infinity,
    gcTime: 0,
  })
  const snapshot = props.snapshot ?? snapshotQuery.data
  const copyText = useMemo(() => JSON.stringify(snapshot, null, 2), [snapshot])
  if (!snapshot) {
    return (
      <DetailSection label={t('Request Snapshot')}>
        {snapshotQuery.isPending && (
          <p role='status' className='text-muted-foreground text-sm'>
            {t('Loading...')}
          </p>
        )}
        {snapshotQuery.isError && (
          <div className='flex items-center gap-2'>
            <span role='alert' className='text-muted-foreground text-sm'>
              {t('Failed to load logs')}
            </span>
            <Button
              variant='outline'
              size='sm'
              onClick={() => snapshotQuery.refetch()}
            >
              {t('Retry')}
            </Button>
          </div>
        )}
        {snapshotQuery.isSuccess && (
          <p className='text-muted-foreground text-sm'>
            {t('No data available')}
          </p>
        )}
      </DetailSection>
    )
  }
  const headersText = formatSnapshotValue(snapshot.headers)
  const bodyText = formatSnapshotValue(snapshot.body ?? snapshot.body_preview)

  return (
    <DetailSection label={t('Request Snapshot')}>
      <div className='relative min-w-0'>
        <Button
          variant='ghost'
          size='sm'
          className='absolute top-0 right-0 h-5 w-5 p-0'
          onClick={() => props.onCopy(copyText)}
          title={t('Copy to clipboard')}
          aria-label={t('Copy to clipboard')}
        >
          {props.copiedText === copyText ? (
            <Check className='size-3 text-green-600' />
          ) : (
            <Copy className='size-3' />
          )}
        </Button>
        <div className='min-w-0 space-y-1 pr-6'>
          <DetailRow
            label={t('Request')}
            value={`${snapshot.method || '-'} ${snapshot.path || '-'}${snapshot.query ? `?${snapshot.query}` : ''}`}
            mono
          />
          {snapshot.content_type && (
            <DetailRow
              label={t('Content Type')}
              value={snapshot.content_type}
              mono
            />
          )}
          {snapshot.content_length != null && (
            <DetailRow
              label={t('Content Length')}
              value={String(snapshot.content_length)}
              mono
            />
          )}
          {snapshot.body_error && (
            <DetailRow label={t('Body Error')} value={snapshot.body_error} />
          )}
          {snapshot.body_truncated && (
            <DetailRow label={t('Body Status')} value={t('Truncated')} />
          )}
        </div>
        {snapshot.headers && (
          <div className='mt-2 min-w-0'>
            <Label className='text-muted-foreground text-xs'>
              {t('Request Headers')}
            </Label>
            <pre className='bg-background/60 mt-1 max-h-48 overflow-auto rounded border p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap'>
              {headersText}
            </pre>
          </div>
        )}
        {!!snapshot.images?.length && (
          <div className='mt-2 flex min-w-0 flex-wrap gap-2'>
            {Object.entries(snapshot.images).map(([id, src]) => (
              <SnapshotImage key={id} src={src} index={Number(id) + 1} />
            ))}
          </div>
        )}
        {(snapshot.body != null || snapshot.body_preview) && (
          <div className='mt-2 min-w-0'>
            <Label className='text-muted-foreground text-xs'>
              {t('Request Parameters')}
            </Label>
            <pre className='bg-background/60 mt-1 max-h-72 overflow-auto rounded border p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap'>
              {bodyText}
            </pre>
          </div>
        )}
      </div>
    </DetailSection>
  )
}

function ModerationSection(props: {
  moderation?: ModerationResult
  error?: string
  onCopy: (text: string) => void
  copiedText: string | null
}) {
  const { t } = useTranslation()
  const moderation = props.moderation
  const copyText = JSON.stringify(
    { moderation, moderation_error: props.error },
    null,
    2
  )

  return (
    <DetailSection
      icon={<ShieldCheck className='size-3.5' />}
      label={t('Moderation Result')}
      variant={moderation?.action === 'block' ? 'danger' : 'default'}
    >
      <div className='relative min-w-0'>
        <Button
          variant='ghost'
          size='sm'
          className='absolute top-0 right-0 h-5 w-5 p-0'
          onClick={() => props.onCopy(copyText)}
          title={t('Copy to clipboard')}
          aria-label={t('Copy to clipboard')}
        >
          {props.copiedText === copyText ? (
            <Check className='size-3 text-green-600' />
          ) : (
            <Copy className='size-3' />
          )}
        </Button>
        <div className='min-w-0 space-y-1 pr-6'>
          {moderation?.action && (
            <DetailRow label={t('Action')} value={moderation.action} mono />
          )}
          {moderation?.model && (
            <DetailRow label={t('Model')} value={moderation.model} mono />
          )}
          {moderation?.input_types?.length ? (
            <DetailRow
              label={t('Input Types')}
              value={moderation.input_types.join(', ')}
            />
          ) : null}
          {moderation?.blocked_categories?.length ? (
            <DetailRow
              label={t('Blocked Categories')}
              value={moderation.blocked_categories.join(', ')}
            />
          ) : null}
          {moderation?.flagged_categories?.length ? (
            <DetailRow
              label={t('Flagged Categories')}
              value={moderation.flagged_categories.join(', ')}
            />
          ) : null}
          {props.error && (
            <DetailRow label={t('Moderation Error')} value={props.error} />
          )}
          {moderation?.error && (
            <DetailRow label={t('Moderation Error')} value={moderation.error} />
          )}
        </div>
        {moderation?.category_scores && (
          <div className='mt-2 min-w-0'>
            <Label className='text-muted-foreground text-xs'>
              {t('Category Scores')}
            </Label>
            <pre className='bg-background/60 mt-1 max-h-48 overflow-auto rounded border p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap'>
              {JSON.stringify(moderation.category_scores, null, 2)}
            </pre>
          </div>
        )}
      </div>
    </DetailSection>
  )
}

function getUsageBillingPathLabel(
  t: TFunction,
  adminInfo: LogOtherData['admin_info']
): string {
  switch (adminInfo?.usage_billing_path) {
    case USAGE_BILLING_PATH.LOCAL:
      return t('Local Billing')
    case USAGE_BILLING_PATH.OPENAI:
      return t('Upstream Response (billing-usage-openai)')
    case USAGE_BILLING_PATH.OPENAI_ESTIMATED:
      return t('Upstream Response (billing-usage-openai-estimated)')
    case USAGE_BILLING_PATH.ANTHROPIC:
      return t('Upstream Response (billing-usage-anthropic)')
    case USAGE_BILLING_PATH.ANTHROPIC_ESTIMATED:
      return t('Upstream Response (billing-usage-anthropic-estimated)')
    case USAGE_BILLING_PATH.GEMINI:
      return t('Upstream Response (billing-usage-gemini)')
    case USAGE_BILLING_PATH.GEMINI_ESTIMATED:
      return t('Upstream Response (billing-usage-gemini-estimated)')
    case USAGE_BILLING_PATH.UPSTREAM:
      return t('Upstream Response')
    default:
      return adminInfo?.local_count_tokens
        ? t('Local Billing')
        : t('Upstream Response')
  }
}

function isUsageBillingPathLocal(
  adminInfo: LogOtherData['admin_info']
): boolean {
  if (adminInfo?.usage_billing_path) {
    return adminInfo.usage_billing_path === USAGE_BILLING_PATH.LOCAL
  }
  return adminInfo?.local_count_tokens === true
}

function quotaSaturationKindLabel(
  kind: 'overflow' | 'underflow' | 'nan',
  t: (key: string) => string
): string {
  if (kind === 'overflow') return t('Overflow')
  if (kind === 'underflow') return t('Underflow')
  return t('Invalid (NaN)')
}

function BillingBreakdown(props: {
  log: UsageLog
  other: LogOtherData
  isAdmin: boolean
}) {
  const { t } = useTranslation()
  const { log, other, isAdmin } = props
  const isPerCall = isPerCallBilling(other.model_price)
  const isClaude = other.claude === true
  const isTieredExpr = other.billing_mode === 'tiered_expr'
  const tieredSummary = getTieredBillingSummary(other)

  const rows: Array<{ label: string; value: string }> = []
  const priceOpts = { digitsLarge: 4, digitsSmall: 6, abbreviate: false }
  const fmtPrice = (usd: number) => formatBillingCurrencyFromUSD(usd, priceOpts)
  const baseInputUSD = other.model_ratio != null ? other.model_ratio * 2.0 : 0
  let formula: string | null = null

  if (isTieredExpr) {
    rows.push({
      label: t('Billing Mode'),
      value: t('Dynamic Pricing'),
    })
    if (tieredSummary) {
      if (tieredSummary.tier.label) {
        rows.push({
          label: t('Matched Tier'),
          value: tieredSummary.tier.label,
        })
      }
      for (const entry of tieredSummary.priceEntries) {
        rows.push({
          label: t(entry.shortLabel),
          value: `${fmtPrice(entry.price)}/M`,
        })
      }
      const terms = tieredSummary.priceEntries
        .map((entry) => {
          const tokens = billingTokensForField(entry.field, log, other)
          return formatBillingFormulaPart(
            tokens,
            entry.price,
            t(entry.shortLabel)
          )
        })
        .filter(Boolean)
      const groupRatio = effectiveRatio(other)
      const requestRatio = other.request_multiplier
      if (terms.length > 0 && groupRatio != null && requestRatio != null) {
        formula = `(${terms.join(' + ')}) / 1,000,000 × ${formatRatio(groupRatio)}x × ${formatRatio(requestRatio)}x = ${formatLogQuota(log.quota)}`
      }
    } else {
      rows.push({
        label: t('Matched Tier'),
        value: t('No matching results'),
      })
    }
  } else if (isPerCall) {
    rows.push({ label: t('Billing Mode'), value: t('Per-call') })
    if (other.model_price != null) {
      rows.push({
        label: t('Model Price'),
        value: fmtPrice(other.model_price),
      })
    }
  } else {
    rows.push({ label: t('Billing Mode'), value: t('Per-token') })
    if (other.model_ratio != null) {
      rows.push({
        label: t('Input'),
        value: `${fmtPrice(baseInputUSD)}/M`,
      })
    }
    if (other.completion_ratio != null && other.model_ratio != null) {
      rows.push({
        label: t('Output'),
        value: `${fmtPrice(baseInputUSD * other.completion_ratio)}/M`,
      })
    }
  }

  const userGR = other.user_group_ratio
  const isUserGR = userGR != null && Number.isFinite(userGR) && userGR !== -1
  const effectiveGR = isUserGR ? userGR : other.group_ratio
  if (effectiveGR != null && Number.isFinite(effectiveGR)) {
    rows.push({
      label: isUserGR ? t('User Exclusive Ratio') : t('Group Ratio'),
      value: `${formatRatio(effectiveGR)}x`,
    })
  }

  if (formula) {
    rows.push({ label: t('Billing Formula'), value: formula })
  }

  if (!isTieredExpr && isClaude && hasAnyCacheTokens(other)) {
    if (other.cache_ratio != null && other.cache_ratio !== 1) {
      rows.push({
        label: t('Cache Read'),
        value: `${fmtPrice(baseInputUSD * other.cache_ratio)}/M`,
      })
    }
    if (
      other.cache_creation_ratio != null &&
      other.cache_creation_ratio !== 1
    ) {
      rows.push({
        label: t('Cache Creation'),
        value: `${fmtPrice(baseInputUSD * other.cache_creation_ratio)}/M`,
      })
    }
    if (
      other.cache_creation_ratio_5m != null &&
      other.cache_creation_ratio_5m !== 0
    ) {
      rows.push({
        label: t('Cache Creation (5m)'),
        value: `${fmtPrice(baseInputUSD * other.cache_creation_ratio_5m)}/M`,
      })
    }
    if (
      other.cache_creation_ratio_1h != null &&
      other.cache_creation_ratio_1h !== 0
    ) {
      rows.push({
        label: t('Cache Creation (1h)'),
        value: `${fmtPrice(baseInputUSD * other.cache_creation_ratio_1h)}/M`,
      })
    }
  }

  if (!isTieredExpr) {
    if (other.audio_ratio != null && other.audio_ratio !== 1) {
      rows.push({
        label: t('Audio input'),
        value: `${fmtPrice(baseInputUSD * other.audio_ratio)}/M`,
      })
    }

    if (
      other.audio_completion_ratio != null &&
      other.audio_completion_ratio !== 1
    ) {
      rows.push({
        label: t('Audio output'),
        value: `${fmtPrice(baseInputUSD * other.audio_completion_ratio)}/M`,
      })
    }

    if (other.image_ratio != null && other.image_ratio !== 1) {
      rows.push({
        label: t('Image input'),
        value: `${fmtPrice(baseInputUSD * other.image_ratio)}/M`,
      })
    }
  }

  if (other.web_search && other.web_search_call_count) {
    rows.push({
      label: t('Web Search'),
      value: `${other.web_search_call_count}x${other.web_search_price ? ` (${fmtPrice(other.web_search_price)})` : ''}`,
    })
  }

  if (other.file_search && other.file_search_call_count) {
    rows.push({
      label: t('File Search'),
      value: `${other.file_search_call_count}x${other.file_search_price ? ` (${fmtPrice(other.file_search_price)})` : ''}`,
    })
  }

  if (other.image_generation_call && other.image_generation_call_price) {
    rows.push({
      label: t('Image Generation'),
      value: fmtPrice(other.image_generation_call_price),
    })
  }

  if (other.audio_input_seperate_price && other.audio_input_price) {
    rows.push({
      label: t('Audio Input Price'),
      value: fmtPrice(other.audio_input_price),
    })
  }

  if (isAdmin && other.admin_info) {
    rows.push({
      label: t('Billing Path'),
      value: getUsageBillingPathLabel(t, other.admin_info),
    })
  }

  rows.push({
    label: t('Total Cost'),
    value: formatLogQuota(log.quota),
  })

  if (rows.length === 0) return null

  return (
    <DetailSection label={t('Billing Details')}>
      {rows.map((row) => (
        <DetailRow key={row.label} label={row.label} value={row.value} mono />
      ))}
    </DetailSection>
  )
}

function effectiveRatio(other: LogOtherData): number | null {
  const userGR = other.user_group_ratio
  if (userGR != null && Number.isFinite(userGR) && userGR !== -1) return userGR
  return other.group_ratio != null && Number.isFinite(other.group_ratio)
    ? other.group_ratio
    : null
}

function TokenBreakdown(props: { log: UsageLog; other: LogOtherData }) {
  const { t } = useTranslation()
  const { log, other } = props

  const promptTokens = log.prompt_tokens || 0
  const completionTokens = log.completion_tokens || 0
  const cacheRead = other.cache_tokens || 0
  const cacheWrite = other.cache_creation_tokens || 0
  const cacheWrite5m = other.cache_creation_tokens_5m || 0
  const cacheWrite1h = other.cache_creation_tokens_1h || 0
  const hasTokens = promptTokens > 0 || completionTokens > 0

  if (!hasTokens) return null

  const rows: Array<{ label: string; value: string }> = []

  rows.push({
    label: t('Input Tokens'),
    value: getUncachedInputTokens(promptTokens, other).toLocaleString(),
  })
  rows.push({
    label: t('Output Tokens'),
    value: completionTokens.toLocaleString(),
  })

  if (cacheRead > 0) {
    rows.push({
      label: t('Cache Read'),
      value: cacheRead.toLocaleString(),
    })
  }

  if (cacheWrite > 0 && cacheWrite5m === 0 && cacheWrite1h === 0) {
    rows.push({
      label: t('Cache Write'),
      value: cacheWrite.toLocaleString(),
    })
  }

  if (cacheWrite5m > 0) {
    rows.push({
      label: t('Cache Write (5m)'),
      value: cacheWrite5m.toLocaleString(),
    })
  }

  if (cacheWrite1h > 0) {
    rows.push({
      label: t('Cache Write (1h)'),
      value: cacheWrite1h.toLocaleString(),
    })
  }

  if (other.image && other.image_output) {
    rows.push({
      label: t('Image Tokens'),
      value: other.image_output.toLocaleString(),
    })
  }

  return (
    <DetailSection label={t('Token Breakdown')}>
      {rows.map((row) => (
        <DetailRow key={row.label} label={row.label} value={row.value} mono />
      ))}
    </DetailSection>
  )
}

interface DetailsDialogProps {
  log: UsageLog
  isAdmin: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function DetailsDialog(props: DetailsDialogProps) {
  const { t } = useTranslation()
  const { copiedText, copyToClipboard } = useCopyToClipboard({ notify: false })
  const details = props.log.content ?? ''
  const other = parseLogOther(props.log.other)
  const models = getLogModels(props.log.model_name, other, props.isAdmin)
  const typeConfig = getLogTypeConfig(props.log.type)

  const isViolation = isViolationFeeLog(other)
  const isRefund = props.log.type === 6
  const isConsume = props.log.type === 2
  const isTopup = props.log.type === 1
  const isManage = props.log.type === 3
  const isSubscription =
    other?.billing_source === 'subscription' ||
    other?.billing_source === 'hybrid'
  let walletReason = other?.wallet_fallback_reason
  if (walletReason === 'scope_mismatch') {
    walletReason = t(
      'Request group or model is outside subscription scope; billed to wallet.'
    )
  } else if (walletReason === 'window_exhausted') {
    walletReason = t('Subscription window quota exhausted; billed to wallet.')
  }
  const isHybrid = other?.billing_source === 'hybrid'
  const allowance = (value: number) =>
    formatAllowance(value, other?.subscription_billing_unit, t, formatLogQuota)
  const isTieredBilling =
    isConsume &&
    !isViolation &&
    other?.billing_mode === 'tiered_expr' &&
    !!other?.expr_b64
  const hasAudioTokens = other?.ws || other?.audio
  const showTiming = isTimingLogType(props.log.type)
  const showAdminIp =
    !!props.log.ip && (showTiming || (props.isAdmin && isTopup))
  const adminInfo = other?.admin_info
  const transport = getLogTransport(other, props.isAdmin, t)
  const failure = getFailureInfo(other, props.isAdmin, t)
  const requestSnapshot =
    props.isAdmin && adminInfo?.request_snapshot
      ? adminInfo.request_snapshot
      : null
  const moderation = props.isAdmin
    ? other?.moderation || adminInfo?.moderation
    : undefined
  const moderationError =
    props.isAdmin && (adminInfo?.moderation_error || other?.moderation_error)
      ? adminInfo?.moderation_error || other?.moderation_error
      : undefined
  const topupAuditFields =
    isTopup && props.isAdmin && adminInfo
      ? ([
          adminInfo.payment_method && {
            label: t('Order Payment Method'),
            value: adminInfo.payment_method,
          },
          adminInfo.callback_payment_method && {
            label: t('Callback Payment Method'),
            value: adminInfo.callback_payment_method,
          },
          adminInfo.caller_ip && {
            label: t('Callback Caller IP'),
            value: adminInfo.caller_ip,
          },
          adminInfo.server_ip && {
            label: t('Server IP'),
            value: adminInfo.server_ip,
          },
          adminInfo.node_name && {
            label: t('Node Name'),
            value: adminInfo.node_name,
          },
          adminInfo.version && {
            label: t('System Version'),
            value: adminInfo.version,
          },
        ].filter(Boolean) as Array<{ label: string; value: string }>)
      : []
  const showLegacyTopupWarning = isTopup && props.isAdmin && !adminInfo
  const showTopupAuditSection =
    isTopup &&
    props.isAdmin &&
    (topupAuditFields.length > 0 || showLegacyTopupWarning)
  const manageOperator = (() => {
    if (!isManage || !props.isAdmin || !adminInfo) return null
    const username = adminInfo.admin_username
    const id = adminInfo.admin_id
    const hasUsername = username != null && String(username).trim() !== ''
    const hasId = id != null && String(id).trim() !== ''
    if (!hasUsername && !hasId) return null
    if (hasUsername && hasId) return `${username} (ID: ${id})`
    if (hasUsername) return String(username)
    return `ID: ${id}`
  })()
  const authMethodLabel = (() => {
    if (!isManage || !props.isAdmin || !adminInfo?.auth_method) return ''
    if (adminInfo.auth_method === 'access_token') return t('Access Token')
    if (adminInfo.auth_method === 'session') return t('Session')
    return String(adminInfo.auth_method)
  })()

  // Localized operation text rendered from the language-independent op
  // descriptor (shared by audit type=3 and login type=7).
  const operationText = renderAuditContent(other, t)
  const auditRoute = isManage && props.isAdmin ? other?.audit_info : undefined
  // Channel update records which fields changed (stable field tokens); render
  // them with their localized labels for admins.
  const changedFieldTokens =
    isManage &&
    props.isAdmin &&
    Array.isArray(other?.op?.params?.changed_fields)
      ? (other.op.params.changed_fields as string[])
      : []
  const changedFieldsText = changedFieldTokens
    .map((field) => t(CHANNEL_FIELD_LABELS[field] ?? field))
    .join(', ')
  const showManageAuditSection =
    isManage && props.isAdmin && (operationText != null || auditRoute != null)

  // Login audit (type=7); visible to the log owner, not admin-only.
  const isLogin = props.log.type === 7
  const loginAuditFields = isLogin
    ? ([
        other?.login_method && {
          label: t('Login Method'),
          value: String(other.login_method),
        },
        props.log.ip && {
          label: t('IP Address'),
          value: props.log.ip,
        },
        other?.user_agent && {
          label: t('User Agent'),
          value: String(other.user_agent),
        },
      ].filter(Boolean) as Array<{ label: string; value: string }>)
    : []

  const conversionChain =
    other && Array.isArray(other.request_conversion)
      ? other.request_conversion.filter(Boolean)
      : []
  const conversionLabel =
    conversionChain.length <= 1
      ? t('Native format')
      : conversionChain.join(' -> ')
  const showConversion =
    props.isAdmin &&
    props.log.type !== 6 &&
    (other?.request_path || conversionChain.length > 0)

  const useChannel = other?.admin_info?.use_channel
  const channelChain =
    useChannel && useChannel.length > 0 ? useChannel.join(' → ') : undefined

  const totalTimeMs = logDurationMs(props.log.use_time, other?.use_time_ms)
  const totalSeconds = totalTimeMs / 1000
  const ttftMs =
    typeof other?.frt === 'number' && other.frt >= 0 ? other.frt : null
  const ttftPct =
    totalTimeMs > 0 && ttftMs !== null && ttftMs <= totalTimeMs
      ? Math.min(100, Math.max(4, Math.round((ttftMs / totalTimeMs) * 100)))
      : 0
  const cacheReadTokens = Number(other?.cache_tokens ?? 0)
  const promptTokensTotal = Number(props.log.prompt_tokens ?? 0)
  const cacheHitPct =
    promptTokensTotal > 0 && cacheReadTokens > 0
      ? Math.min(100, Math.round((cacheReadTokens / promptTokensTotal) * 100))
      : null
  const logTraffic = getLogTrafficBytes(props.log, other)

  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange}>
      <SheetContent
        side='right'
        className={sideDrawerContentClassName(
          isTieredBilling ? 'sm:max-w-3xl' : 'sm:max-w-xl'
        )}
      >
        <SheetHeader className={sideDrawerHeaderClassName()}>
          <div className='flex items-center justify-between gap-2 pe-6'>
            <SheetTitle className='flex min-w-0 items-center gap-2 text-base'>
              <span className='truncate'>
                {props.log.model_name || t('Log Details')}
              </span>
              <StatusBadge
                label={t(typeConfig.label)}
                variant={typeConfig.color as StatusBadgeProps['variant']}
                size='sm'
                copyable={false}
              />
            </SheetTitle>
          </div>
          <SheetDescription className='sr-only'>
            {t('View the complete details for this log entry')}
          </SheetDescription>
        </SheetHeader>

        <div className={sideDrawerFormClassName('gap-3')}>
          {/* Diagnostic Telemetry Strip (cost + timing waterfall + cache hit) */}
          {showTiming && (
            <div className='border-border/80 bg-muted/25 space-y-2.5 rounded-xl border p-3'>
              <div className='grid grid-cols-3 gap-2'>
                <div>
                  <div className='text-muted-foreground text-[11px]'>
                    {other?.subscription_billing_unit
                      ? t('Subscription Consumed')
                      : t('Cost')}
                  </div>
                  <div className='font-mono text-sm font-semibold tabular-nums'>
                    {other?.subscription_billing_unit
                      ? allowance(other.subscription_consumed ?? 0)
                      : formatLogQuota(props.log.quota)}
                  </div>
                </div>
                <div>
                  <div className='text-muted-foreground text-[11px]'>
                    {t('Tokens')}
                  </div>
                  <div className='font-mono text-sm font-semibold tabular-nums'>
                    {formatTokens(
                      (props.log.prompt_tokens || 0) +
                        (props.log.completion_tokens || 0)
                    )}
                  </div>
                </div>
                <div>
                  <div className='text-muted-foreground text-[11px]'>
                    {t('Duration')}
                  </div>
                  <div className='font-mono text-sm font-semibold tabular-nums'>
                    {formatUseTime(totalSeconds)}
                  </div>
                </div>
              </div>

              {totalTimeMs > 0 && ttftMs !== null && ttftMs <= totalTimeMs && (
                <div className='space-y-1'>
                  <div className='text-muted-foreground flex items-center justify-between text-[11px]'>
                    <span>
                      TTFT{' '}
                      <strong className='text-foreground font-mono'>
                        {formatUseTime(ttftMs / 1000)}
                      </strong>
                    </span>
                    <span>
                      {t('Generation')}{' '}
                      <strong className='text-foreground font-mono'>
                        {formatUseTime((totalTimeMs - ttftMs) / 1000)}
                      </strong>
                    </span>
                  </div>
                  <div className='bg-muted flex h-2 overflow-hidden rounded-full'>
                    <div
                      className='h-full bg-amber-500/85'
                      style={{ width: `${ttftPct}%` }}
                    />
                    <div
                      className='bg-primary/85 h-full flex-1'
                      style={{ width: `${100 - ttftPct}%` }}
                    />
                  </div>
                </div>
              )}

              {cacheHitPct !== null && (
                <div className='space-y-1'>
                  <div className='text-muted-foreground flex items-center justify-between text-[11px]'>
                    <span>{t('Cache hit')}</span>
                    <span className='font-mono font-semibold text-emerald-500'>
                      {cacheHitPct}% ({formatTokens(cacheReadTokens)})
                    </span>
                  </div>
                  <div className='bg-muted h-1.5 overflow-hidden rounded-full'>
                    <div
                      className='h-full rounded-full bg-emerald-500'
                      style={{ width: `${cacheHitPct}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {renderLogDetails()}
        </div>
      </SheetContent>
    </Sheet>
  )

  function renderLogDetails() {
    return (
      <div className='w-full max-w-full min-w-0 space-y-2.5 overflow-x-hidden py-1 sm:space-y-3'>
        {/* Overview section - key identifiers */}
        <div className='min-w-0 space-y-1'>
          {props.log.request_id && (
            <DetailRow
              label={t('Request ID')}
              value={props.log.request_id}
              mono
            />
          )}
          {props.log.upstream_request_id && (
            <DetailRow
              label={t('Upstream Request ID')}
              value={props.log.upstream_request_id}
              mono
            />
          )}
          {(models.upstreamModel || models.responseModel) && (
            <DetailRow
              label={t('Request Model')}
              value={props.log.model_name}
              mono
            />
          )}
          {models.upstreamModel && (
            <DetailRow
              label={t('Upstream Request Model')}
              value={models.upstreamModel}
              mono
            />
          )}
          {models.responseModel && (
            <DetailRow
              label={t('Response Model')}
              value={
                <bdi
                  className={cn(
                    models.responseModelMismatch &&
                      'font-medium text-amber-700 dark:text-amber-400'
                  )}
                >
                  {models.responseModel}
                </bdi>
              }
              mono
            />
          )}

          {models.reasoningEffort && (
            <DetailRow
              label={t('Reasoning level')}
              value={<ReasoningLevelBadge level={models.reasoningEffort} />}
            />
          )}

          {props.isAdmin && props.log.channel > 0 && (
            <DetailRow
              label={t('Channel')}
              value={
                <span>
                  {props.log.channel}
                  {props.log.channel_name && (
                    <span className='text-muted-foreground'>
                      {' '}
                      ({props.log.channel_name})
                    </span>
                  )}
                </span>
              }
              mono
            />
          )}

          {channelChain && props.isAdmin && (
            <DetailRow label={t('Retry Chain')} value={channelChain} mono />
          )}

          {props.log.token_name && (
            <DetailRow label={t('Token')} value={props.log.token_name} mono />
          )}

          {(props.log.group || other?.group) && (
            <DetailRow
              label={t('Group')}
              value={props.log.group || other?.group || ''}
              mono
            />
          )}

          {showAdminIp && (
            <DetailRow
              label={t('IP Address')}
              value={
                <span className='flex items-center gap-1'>
                  <Globe className='size-3 text-amber-500' aria-hidden='true' />
                  {props.log.ip}
                </span>
              }
              mono
            />
          )}

          {transport && (
            <DetailRow
              label={t('Transport')}
              value={
                <span className='inline-flex flex-wrap items-center gap-1.5'>
                  <span
                    className={cn(
                      'inline-flex items-center rounded border px-1.5 py-px font-mono text-[11px] leading-tight font-semibold',
                      transport.badge === 'WS'
                        ? 'border-violet-500/25 bg-violet-500/12 text-violet-700 dark:border-violet-400/30 dark:bg-violet-400/15 dark:text-violet-300'
                        : 'border-sky-500/25 bg-sky-500/12 text-sky-700 dark:border-sky-400/30 dark:bg-sky-400/15 dark:text-sky-300'
                    )}
                  >
                    {transport.badge}
                  </span>
                  <span>{transport.label}</span>
                </span>
              }
            />
          )}

          {logTraffic && (
            <DetailRow
              label={t('Traffic')}
              value={
                <span className='font-mono tabular-nums'>
                  <span className='font-medium'>
                    {formatTrafficSize(logTraffic.totalBytes)}
                  </span>
                  <span className='text-muted-foreground ml-1.5'>
                    ({t('Upload')} {formatTrafficSize(logTraffic.reqBytes)} /{' '}
                    {t('Download')} {formatTrafficSize(logTraffic.respBytes)})
                  </span>
                </span>
              }
            />
          )}

          {showTiming && other?.first_event_ms != null && (
            <DetailRow
              label={t('First stream event')}
              value={formatUseTime(other.first_event_ms / 1000)}
            />
          )}
          {showTiming && other?.first_reasoning_ms != null && (
            <DetailRow
              label={t('First reasoning output')}
              value={formatUseTime(other.first_reasoning_ms / 1000)}
            />
          )}
          {showTiming && other?.first_text_ms != null && (
            <DetailRow
              label={t('First text output')}
              value={formatUseTime(other.first_text_ms / 1000)}
            />
          )}
          {showTiming && other?.first_tool_ms != null && (
            <DetailRow
              label={t('First tool call')}
              value={formatUseTime(other.first_tool_ms / 1000)}
            />
          )}
          {showTiming && (totalTimeMs > 0 || other?.use_time_ms === 0) && (
            <DetailRow
              label={t('Response Time')}
              value={
                <span
                  className={cn(
                    'font-medium',
                    timingTextColorClass(
                      getResponseTimeColor(
                        totalSeconds,
                        props.log.completion_tokens
                      )
                    )
                  )}
                >
                  {formatUseTime(totalSeconds)}
                  {props.log.is_stream &&
                    other?.frt != null &&
                    other.frt >= 0 && (
                      <span
                        className={cn(
                          'font-normal',
                          timingTextColorClass(
                            getFirstResponseTimeColor(other.frt / 1000)
                          )
                        )}
                      >
                        {' '}
                        (FRT: {formatUseTime(other.frt / 1000)})
                      </span>
                    )}
                </span>
              }
            />
          )}
        </div>

        {/* Request conversion (admin only, not for refund) */}
        {showConversion && (
          <DetailSection label={t('Request Conversion')}>
            <div className='relative min-w-0'>
              <Button
                variant='ghost'
                size='sm'
                className='absolute top-0 right-0 h-5 w-5 p-0'
                onClick={() => copyToClipboard(conversionLabel)}
                title={t('Copy to clipboard')}
                aria-label={t('Copy to clipboard')}
              >
                {copiedText === conversionLabel ? (
                  <Check className='size-3 text-green-600' />
                ) : (
                  <Copy className='size-3' />
                )}
              </Button>
              <div className='min-w-0 space-y-1 pr-6'>
                {other?.request_path && (
                  <DetailRow
                    label={t('Path')}
                    value={other.request_path}
                    mono
                  />
                )}
                <div className='flex min-w-0 items-center gap-1.5 text-xs'>
                  <Route
                    className='text-muted-foreground size-3'
                    aria-hidden='true'
                  />
                  <span className='min-w-0 break-all sm:wrap-break-word'>
                    {conversionLabel}
                  </span>
                </div>
              </div>
            </div>
          </DetailSection>
        )}

        {failure && (
          <DetailSection label={t('Failure source')}>
            <DetailRow
              label={t('Source')}
              value={
                <span
                  className={cn(
                    'inline-flex items-center rounded border px-1.5 py-px text-[11px] leading-tight font-medium',
                    failure.source === 'client' &&
                      'border-slate-500/20 bg-slate-500/10 text-slate-700 dark:border-slate-400/25 dark:text-slate-300',
                    failure.source === 'gateway' &&
                      'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:border-amber-400/25 dark:text-amber-300',
                    failure.source === 'upstream' &&
                      'border-red-500/25 bg-red-500/10 text-red-700 dark:border-red-400/25 dark:text-red-300',
                    failure.source === 'unknown' &&
                      'border-border bg-muted text-muted-foreground'
                  )}
                >
                  {failure.label}
                </span>
              }
            />
            {failure.status != null && (
              <DetailRow
                label={t('Status code')}
                value={
                  <span className='bg-muted rounded px-1.5 py-px font-mono text-[11px] font-semibold'>
                    {failure.status}
                  </span>
                }
              />
            )}
            {failure.upstreamStatus != null && (
              <DetailRow
                label={t('Upstream HTTP status')}
                value={
                  <span className='bg-muted rounded px-1.5 py-px font-mono text-[11px] font-semibold'>
                    {failure.upstreamStatus}
                  </span>
                }
              />
            )}
            <DetailRow label={t('Observed event')} value={failure.reason} />
          </DetailSection>
        )}
        {props.open &&
          props.isAdmin &&
          (requestSnapshot || props.log.has_request_snapshot) && (
            <RequestSnapshotSection
              log={props.log}
              snapshot={requestSnapshot}
              onCopy={copyToClipboard}
              copiedText={copiedText}
            />
          )}

        {(moderation || moderationError) && (
          <ModerationSection
            moderation={moderation}
            error={moderationError}
            onCopy={copyToClipboard}
            copiedText={copiedText}
          />
        )}

        {/* Quota saturation marker (admin only) */}
        {props.isAdmin && adminInfo?.usage_adjustment && (
          <DetailSection label={t('Usage adjustment audit')}>
            <DetailRow
              label={t('Cost before usage adjustment')}
              value={
                adminInfo.usage_adjustment.original_quota == null
                  ? '—'
                  : formatLogQuota(adminInfo.usage_adjustment.original_quota)
              }
              mono
            />
            <DetailRow
              label={t('Cost after usage adjustment')}
              value={formatLogQuota(
                adminInfo.usage_adjustment.adjusted_quota ?? props.log.quota
              )}
              mono
            />
            <DetailRow
              label={t('Status')}
              value={adminInfo.usage_adjustment.status}
            />
            <DetailRow
              label={t('Cache adjustment (%)')}
              value={`${adminInfo.usage_adjustment.cache_percent.toFixed(4)}% [${adminInfo.usage_adjustment.rule.cache_min}, ${adminInfo.usage_adjustment.rule.cache_max}]`}
              mono
            />
            <DetailRow
              label={t('Output adjustment (%)')}
              value={`${adminInfo.usage_adjustment.output_percent.toFixed(4)}% [${adminInfo.usage_adjustment.rule.output_min}, ${adminInfo.usage_adjustment.rule.output_max}]`}
              mono
            />
            <p className='text-muted-foreground text-xs'>
              {t('Upstream usage → Billed usage')}
            </p>
            {Object.entries(adminInfo.usage_adjustment.records).map(
              ([protocol, record]) => (
                <div key={protocol} className='space-y-1'>
                  <p className='text-xs font-medium'>{protocol}</p>
                  {[
                    { key: 'input', label: t('Total Input Tokens') },
                    { key: 'uncached', label: t('Input Tokens') },
                    { key: 'cache_read', label: t('Cache Read') },
                    { key: 'cache_write', label: t('Cache Write') },
                    { key: 'output', label: t('Output Tokens') },
                  ].map((row) => (
                    <DetailRow
                      key={row.key}
                      label={row.label}
                      value={`${record.original[row.key as keyof typeof record.original].toLocaleString()} → ${record.adjusted[row.key as keyof typeof record.adjusted].toLocaleString()}`}
                      mono
                    />
                  ))}
                </div>
              )
            )}
          </DetailSection>
        )}
        {props.isAdmin && other?.admin_info?.quota_saturation && (
          <DetailSection
            icon={<AlertTriangle className='size-3.5' aria-hidden='true' />}
            label={t('Quota clamped')}
            variant='danger'
          >
            <p className='mb-1 text-xs wrap-break-word'>
              {t('Quota saturation protection triggered')}
            </p>
            <DetailRow
              label={t('Kind')}
              value={quotaSaturationKindLabel(
                other.admin_info.quota_saturation.kind,
                t
              )}
            />
            <DetailRow
              label={t('Original value')}
              value={String(other.admin_info.quota_saturation.original)}
              mono
            />
            <DetailRow
              label={t('Clamped to')}
              value={String(other.admin_info.quota_saturation.clamped)}
              mono
            />
            <DetailRow
              label={t('Operation')}
              value={other.admin_info.quota_saturation.op}
              mono
            />
          </DetailSection>
        )}

        {/* Reject reason (admin only) */}
        {props.isAdmin && other?.reject_reason && (
          <DetailSection
            icon={<AlertTriangle className='size-3.5' aria-hidden='true' />}
            label={t('Reject Reason')}
            variant='danger'
          >
            <p className='text-xs wrap-break-word'>{other.reject_reason}</p>
          </DetailSection>
        )}

        {/* Violation fee info */}
        {isViolation && other && (
          <DetailSection
            icon={<AlertTriangle className='size-3.5' aria-hidden='true' />}
            label={t('Violation Fee')}
            variant='danger'
          >
            {other.violation_fee_code && (
              <DetailRow
                label={t('Violation Code')}
                value={other.violation_fee_code}
                mono
              />
            )}
            {other.violation_fee_marker && (
              <DetailRow
                label={t('Violation Marker')}
                value={other.violation_fee_marker}
              />
            )}
            <DetailRow
              label={t('Fee Amount')}
              value={formatLogQuota(other.fee_quota ?? props.log.quota)}
              mono
            />
          </DetailSection>
        )}

        {/* Refund details (type=6) */}
        {isRefund && other && (other.task_id || other.reason) && (
          <DetailSection label={t('Refund Details')}>
            {other.task_id && (
              <DetailRow label={t('Task ID')} value={other.task_id} mono />
            )}
            {other.reason && (
              <DetailRow label={t('Reason')} value={other.reason} />
            )}
          </DetailSection>
        )}

        {/* Top-up audit info (type=1, admin only) */}
        {showTopupAuditSection && (
          <DetailSection
            icon={<ShieldCheck className='size-3.5' aria-hidden='true' />}
            iconTone='success'
            label={t('Top-up Audit Info')}
          >
            {topupAuditFields.map((field) => (
              <DetailRow
                key={field.label}
                label={field.label}
                value={field.value}
                mono
              />
            ))}
            {showLegacyTopupWarning && (
              <div className='flex items-start gap-1.5 text-xs text-amber-600 dark:text-amber-400'>
                <Info className='mt-0.5 size-3.5 shrink-0' aria-hidden='true' />
                <span>
                  {t(
                    'This historical record predates audit-info tracking and cannot be backfilled. The current instance already records server IP, callback IP, payment method, and system version for new top-ups going forward.'
                  )}
                </span>
              </div>
            )}
          </DetailSection>
        )}

        {/* Manage operator (type=3, admin only) */}
        {manageOperator && (
          <DetailRow
            label={
              <span className='flex items-center gap-1.5'>
                <UserCog
                  className='text-muted-foreground size-3.5'
                  aria-hidden='true'
                />
                {t('Operator Admin')}
              </span>
            }
            value={manageOperator}
            mono
          />
        )}

        {/* Operation audit info (type=3, admin only) */}
        {showManageAuditSection && (
          <DetailSection
            icon={<ShieldCheck className='size-3.5' aria-hidden='true' />}
            iconTone='info'
            label={t('Operation Audit Info')}
          >
            {operationText != null && (
              <DetailRow label={t('Operation')} value={operationText} />
            )}
            {authMethodLabel !== '' && (
              <DetailRow
                label={t('Authentication Method')}
                value={authMethodLabel}
              />
            )}
            {changedFieldsText !== '' && (
              <DetailRow
                label={t('Changed Fields')}
                value={changedFieldsText}
              />
            )}
            {auditRoute?.method && auditRoute?.route && (
              <DetailRow
                label={t('Request')}
                value={`${auditRoute.method} ${auditRoute.route}`}
                mono
              />
            )}
            {auditRoute?.status != null && (
              <DetailRow
                label={t('Result')}
                value={
                  auditRoute.success
                    ? `${t('Success')} (${auditRoute.status})`
                    : `${t('Failed')} (${auditRoute.status})`
                }
                mono
              />
            )}
          </DetailSection>
        )}

        {/* Login audit info (type=7) */}
        {isLogin && loginAuditFields.length > 0 && (
          <DetailSection
            icon={<LogIn className='size-3.5' aria-hidden='true' />}
            iconTone='info'
            label={t('Login Info')}
          >
            {operationText != null && (
              <DetailRow label={t('Operation')} value={operationText} />
            )}
            {loginAuditFields.map((field) => (
              <DetailRow
                key={field.label}
                label={field.label}
                value={field.value}
                mono
              />
            ))}
          </DetailSection>
        )}

        {/* Audio/WebSocket token breakdown */}
        {hasAudioTokens && other && (
          <DetailSection
            icon={<Headphones className='size-3.5' aria-hidden='true' />}
            iconTone='chart-4'
            label={t('Audio Tokens')}
          >
            {other.audio_input != null && other.audio_input > 0 && (
              <DetailRow
                label={t('Audio Input')}
                value={formatTokens(other.audio_input)}
                mono
              />
            )}
            {other.audio_output != null && other.audio_output > 0 && (
              <DetailRow
                label={t('Audio Output')}
                value={formatTokens(other.audio_output)}
                mono
              />
            )}
            {other.text_input != null && other.text_input > 0 && (
              <DetailRow
                label={t('Text Input')}
                value={formatTokens(other.text_input)}
                mono
              />
            )}
            {other.text_output != null && other.text_output > 0 && (
              <DetailRow
                label={t('Text Output')}
                value={formatTokens(other.text_output)}
                mono
              />
            )}
          </DetailSection>
        )}

        {/* System prompt override */}
        {other?.is_system_prompt_overwritten && (
          <DetailRow
            label={t('System Prompt')}
            value={
              <StatusBadge
                label={t('Overwritten')}
                variant='orange'
                size='sm'
                copyable={false}
              />
            }
          />
        )}

        {/* Token breakdown (for consume/error types with token data) */}
        {isDisplayableType(props.log.type) && other && (
          <TokenBreakdown log={props.log} other={other} />
        )}

        {/* Billing breakdown (consume type) */}
        {isConsume && other && !isViolation && (
          <BillingBreakdown
            log={props.log}
            other={other}
            isAdmin={props.isAdmin}
          />
        )}

        {/* Tiered pricing breakdown (when billing_mode is tiered_expr) */}
        {isTieredBilling && other?.expr_b64 && (
          <DetailSection label={t('Dynamic Pricing')}>
            <DynamicPricingBreakdown
              compact
              billingExpr={decodeBillingExprB64(other.expr_b64)}
              matchedTierLabel={other.matched_tier}
              hideCacheColumns={!hasAnyCacheTokens(other)}
            />
          </DetailSection>
        )}

        {/* Admin billing mode indicator for non-consume */}
        {props.isAdmin &&
          !isConsume &&
          props.log.type !== 6 &&
          other?.admin_info && (
            <DetailRow
              label={t('Billing Path')}
              value={
                <span className='flex items-center gap-1'>
                  {isUsageBillingPathLocal(other.admin_info) ? (
                    <Monitor className='size-3 text-blue-500' />
                  ) : (
                    <Cloud className='size-3 text-emerald-500' />
                  )}
                  <span className='text-xs'>
                    {getUsageBillingPathLabel(t, other.admin_info)}
                  </span>
                </span>
              }
            />
          )}

        {/* Stream status details (admin only) */}
        {props.isAdmin &&
          other?.stream_status &&
          other.stream_status.status !== 'ok' && (
            <DetailSection label={t('Stream Status')}>
              <DetailRow
                label={t('Status')}
                value={
                  <StatusBadge
                    label={other.stream_status.status || t('Error')}
                    variant='red'
                    size='sm'
                    copyable={false}
                  />
                }
              />
              {other.stream_status.end_reason && (
                <DetailRow
                  label={t('End Reason')}
                  value={other.stream_status.end_reason}
                />
              )}
              {(other.stream_status.error_count ?? 0) > 0 && (
                <DetailRow
                  label={t('Soft Errors')}
                  value={String(other.stream_status.error_count)}
                />
              )}
              {other.stream_status.end_error && (
                <DetailRow
                  label={t('End Error')}
                  value={other.stream_status.end_error}
                />
              )}
              {Array.isArray(other.stream_status.errors) &&
                other.stream_status.errors.length > 0 && (
                  <pre className='bg-background/60 mt-1 max-h-32 overflow-y-auto rounded border p-2 font-mono text-[11px] leading-relaxed wrap-break-word whitespace-pre-wrap'>
                    {other.stream_status.errors.join('\n')}
                  </pre>
                )}
            </DetailSection>
          )}

        {/* Subscription billing details */}
        {isSubscription && other && (
          <DetailSection
            label={
              isHybrid
                ? t('Subscription + Wallet Billing')
                : t('Subscription Billing')
            }
          >
            {other.subscription_plan_id && (
              <DetailRow
                label={t('Plan')}
                value={`#${other.subscription_plan_id} ${other.subscription_plan_title || ''}`.trim()}
              />
            )}
            {other.subscription_id && (
              <DetailRow
                label={t('Instance')}
                value={`#${other.subscription_id}`}
                mono
              />
            )}
            {other.subscription_pre_consumed != null && (
              <DetailRow
                label={t('Pre-consumed')}
                value={allowance(other.subscription_pre_consumed)}
                mono
              />
            )}
            {other.subscription_post_delta != null &&
              other.subscription_post_delta !== 0 && (
                <DetailRow
                  label={t('Post Delta')}
                  value={allowance(other.subscription_post_delta)}
                  mono
                />
              )}
            {other.subscription_consumed != null && (
              <DetailRow
                label={t('Subscription Consumed')}
                value={allowance(other.subscription_consumed)}
                mono
              />
            )}
            {isHybrid && other.wallet_quota_deducted != null && (
              <DetailRow
                label={t('Wallet Remainder')}
                value={formatLogQuota(other.wallet_quota_deducted)}
                mono
              />
            )}
            {Array.isArray(other.subscription_allocations) &&
              other.subscription_allocations.length > 1 &&
              other.subscription_allocations.map((alloc) => (
                <DetailRow
                  key={`${alloc.user_subscription_id}-${alloc.plan_id}`}
                  label={`${alloc.plan_title || `#${alloc.plan_id}`} (#${alloc.user_subscription_id})`}
                  value={formatAllowance(
                    alloc.consumed,
                    alloc.billing_unit,
                    t,
                    formatLogQuota
                  )}
                  mono
                />
              ))}
            {other.subscription_remain != null && (
              <DetailRow
                label={t('Remaining')}
                value={`${allowance(other.subscription_remain)}${other.subscription_total != null ? ` / ${allowance(other.subscription_total)}` : ''}`}
                mono
              />
            )}
          </DetailSection>
        )}

        {!isSubscription && walletReason && (
          <DetailSection label={t('Wallet Billing Note')}>
            <DetailRow label={t('Reason')} value={walletReason} />
          </DetailSection>
        )}

        {/* Param override */}
        {other?.po && Array.isArray(other.po) && other.po.length > 0 && (
          <DetailSection
            icon={<Settings2 className='size-3.5' aria-hidden='true' />}
            iconTone='chart-3'
            label={`${t('Param Override')} (${other.po.length})`}
          >
            {other.po.filter(Boolean).map((line) => {
              const parsed = parseAuditLine(line)
              if (!parsed) return null
              return (
                <div
                  key={`${parsed.action}-${parsed.content}`}
                  className='bg-background/60 flex min-w-0 flex-col gap-1.5 rounded border p-2 sm:flex-row sm:items-start sm:gap-2'
                >
                  <StatusBadge
                    variant='neutral'
                    label={getParamOverrideActionLabel(parsed.action, t)}
                    className='shrink-0 font-medium'
                    copyable={false}
                  />
                  <span className='min-w-0 font-mono text-[11px] leading-relaxed break-all sm:wrap-break-word'>
                    {parsed.content}
                  </span>
                </div>
              )
            })}
          </DetailSection>
        )}

        {/* Content */}
        {details && (
          <div className='space-y-1.5'>
            <Label className='text-xs font-semibold'>{t('Content')}</Label>
            <div className='bg-muted/30 relative min-w-0 overflow-hidden rounded-md border p-2.5'>
              <Button
                variant='ghost'
                size='sm'
                className='absolute top-1.5 right-1.5 h-5 w-5 p-0'
                onClick={() => copyToClipboard(details)}
                title={t('Copy to clipboard')}
                aria-label={t('Copy to clipboard')}
              >
                {copiedText === details ? (
                  <Check className='size-3 text-green-600' />
                ) : (
                  <Copy className='size-3' />
                )}
              </Button>
              <p className='min-w-0 pr-6 text-xs leading-relaxed break-all whitespace-pre-wrap sm:wrap-break-word'>
                {details}
              </p>
            </div>
          </div>
        )}
      </div>
    )
  }
}

function isDisplayableType(type: number): boolean {
  return [0, 2, 5, 6].includes(type)
}
