/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import { useTranslation } from 'react-i18next'

import type { RouteLatency } from './latency'
import type { Check } from './probe-history'

export type Health = {
  latency?: RouteLatency
  cache_hit_rate?: number | null
  cache_p10?: { input: number; read: number }
  ttft_samples?: number
  cache_samples?: number
  cache_ignored?: number
  latency_bad: boolean
  latency_limit: number
  success_limit: number
  rate_total?: number
  rate_passed?: number
  rate_probes?: number
  rate_probe_passed?: number
  rate_minimum?: number
  rate_window?: number
  short_bad?: boolean
  long_total?: number
  long_passed?: number
  long_probes?: number
  long_probe_passed?: number
  long_minimum?: number
  long_rate?: number
  long_bad?: boolean
  long_limit?: number
  long_days?: number
  probe_passed?: number
  slow_limit: number
  slow_count: number
  slow_timed: number
  slow_rate: number
  slow_ms: number
  slow_window: number
  slow_bad: boolean
  iq_latest_bad: boolean
  recovered?: boolean
  recovery_pending?: boolean
  recovery_required?: number
  pending_models?: Record<string, number>
  recovery_count?: number
  enough: boolean
  iq_window: number
  iq_count: number
  iq_passed: number
  iq_minimum: number
  iq_success: number
  iq_bad: boolean
  iq_history?: Check[]
  history?: Check[]
  history_minutes?: number
  passed: number
  iq_at: number
  iq_verdict: string
  channel_users: number
  users: number
  probes: number
  total_ms: number | null
  ttft: number | null
  rate: number
  balance: number | null
  balance_raw?: number
  balance_seconds?: number | null
  balance_low: boolean
  balance_at: number
  balance_unit: string
  rate_bad: boolean
  bad: boolean
  ready: boolean
  last_probe: number
  probe_ok: boolean
}

export function BalanceSummary({ health: h }: { health?: Health }) {
  const { t } = useTranslation()
  if (!h) return <>—</>
  if (h.balance == null) return <>{t('Unknown')}</>
  if (h.balance_unit === 'unlimited') return <>{t('Unlimited')}</>
  if (h.balance_unit !== 'USD') {
    return (
      <>
        {h.balance.toLocaleString(undefined, { maximumFractionDigits: 6 })}{' '}
        {h.balance_unit === 'upstream' ? t('Upstream units') : h.balance_unit}
      </>
    )
  }
  const small = Math.abs(h.balance) < 0.01
  return (
    <>
      $
      {h.balance.toLocaleString(undefined, {
        minimumFractionDigits: 2,
        maximumFractionDigits: small ? 6 : 2,
      })}
    </>
  )
}

export function BalanceReading({ health: h }: { health?: Health }) {
  const { t } = useTranslation()
  let display = t('Unknown')
  if (h?.balance != null) {
    const unit =
      h.balance_unit === 'upstream' ? t('Upstream units') : h.balance_unit
    display =
      h.balance_unit === 'unlimited'
        ? t('Unlimited')
        : `${h.balance.toLocaleString(undefined, { maximumFractionDigits: 6 })} ${unit}`
  }
  return (
    <span
      className={
        h?.balance_low
          ? 'font-bold text-red-700 dark:text-red-400'
          : 'tabular-nums'
      }
    >
      {display}
      {h?.balance_seconds != null && (
        <small
          className={
            h.balance_seconds < 1800
              ? 'block !font-bold text-red-700 dark:text-red-400'
              : 'block'
          }
        >
          {t('Estimated time left')}{' '}
          {h.balance_seconds < 60 && h.balance_seconds > 0
            ? '<1'
            : Math.floor(h.balance_seconds / 60).toLocaleString()}{' '}
          {t('Minutes')}
        </small>
      )}
      {h?.balance_low && <small className='block'>{t('Low balance')}</small>}
      {h?.balance_at ? (
        <small className='text-muted-foreground block'>
          {new Date(h.balance_at * 1000).toLocaleTimeString()}
        </small>
      ) : null}
    </span>
  )
}
