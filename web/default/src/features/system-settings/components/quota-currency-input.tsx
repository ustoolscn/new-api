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
import { useEffect, useState } from 'react'

import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
  type CurrencyConfig,
} from '@/stores/system-config-store'

function getActiveCurrencyUnit(currency: CurrencyConfig): {
  symbol: string
  unitLabel: string
  quotaPerDisplayUnit: number
} {
  const quotaPerUnit =
    currency.quotaPerUnit > 0
      ? currency.quotaPerUnit
      : DEFAULT_CURRENCY_CONFIG.quotaPerUnit

  if (currency.quotaDisplayType === 'CNY') {
    const rate =
      currency.usdExchangeRate > 0 ? currency.usdExchangeRate : 1
    return {
      symbol: '¥',
      unitLabel: 'CNY',
      quotaPerDisplayUnit: quotaPerUnit / rate,
    }
  }

  if (currency.quotaDisplayType === 'CUSTOM') {
    const rate =
      currency.customCurrencyExchangeRate > 0
        ? currency.customCurrencyExchangeRate
        : 1
    const sym = currency.customCurrencySymbol?.trim() || '¤'
    return {
      symbol: sym,
      unitLabel: sym,
      quotaPerDisplayUnit: quotaPerUnit / rate,
    }
  }

  // Default & USD (also used as currency input even when quotaDisplayType === 'TOKENS')
  return {
    symbol: '$',
    unitLabel: 'USD',
    quotaPerDisplayUnit: quotaPerUnit,
  }
}

export function quotaToCurrencyText(
  rawQuota: number | string | '' | null | undefined,
  quotaPerDisplayUnit: number
): string {
  if (rawQuota === '' || rawQuota === null || rawQuota === undefined) {
    return ''
  }
  const num = typeof rawQuota === 'number' ? rawQuota : Number(rawQuota)
  if (!Number.isFinite(num)) return ''
  if (num === 0) return '0'
  const amount = num / quotaPerDisplayUnit
  return Number.parseFloat(amount.toFixed(6)).toString()
}

export function currencyTextToQuota(
  text: string,
  quotaPerDisplayUnit: number
): number | '' {
  const trimmed = text.trim()
  if (trimmed === '') return ''
  const num = Number(trimmed)
  if (!Number.isFinite(num) || num < 0) return ''
  return Math.round(num * quotaPerDisplayUnit)
}

interface QuotaCurrencyInputProps {
  /** Raw integer quota stored by the backend (e.g. 500000 = $1) */
  value: number | string | '' | null | undefined
  onChange: (rawQuota: number | '') => void
  onBlur?: () => void
  name?: string
  placeholder?: string
  disabled?: boolean
  className?: string
  /** If true, keeps empty string when cleared instead of emitting 0 */
  allowEmpty?: boolean
}

/**
 * Currency-first input backed by raw backend quota units.
 * Admins enter natural currency amounts (e.g. 1, 5, 0.5) while the form
 * transparently reads and persists integer quota values via `quotaPerUnit`.
 */
export function QuotaCurrencyInput({
  value,
  onChange,
  onBlur,
  name,
  placeholder = '0',
  disabled,
  className,
  allowEmpty = false,
}: QuotaCurrencyInputProps) {
  const currency = useSystemConfigStore((s) => s.config.currency)
  const { symbol, unitLabel, quotaPerDisplayUnit } =
    getActiveCurrencyUnit(currency)

  const [draft, setDraft] = useState<string>(() =>
    quotaToCurrencyText(value, quotaPerDisplayUnit)
  )
  const [focused, setFocused] = useState(false)

  useEffect(() => {
    if (!focused) {
      setDraft(quotaToCurrencyText(value, quotaPerDisplayUnit))
    }
  }, [value, quotaPerDisplayUnit, focused])

  return (
    <InputGroup className={className}>
      <InputGroupAddon>{symbol}</InputGroupAddon>
      <InputGroupInput
        name={name}
        type='text'
        inputMode='decimal'
        placeholder={placeholder}
        disabled={disabled}
        value={draft}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false)
          if (draft.trim() === '' && !allowEmpty) {
            setDraft('0')
            onChange(0)
          } else {
            setDraft(quotaToCurrencyText(value, quotaPerDisplayUnit))
          }
          onBlur?.()
        }}
        onChange={(event) => {
          const next = event.target.value
          if (!/^(\d+(\.\d*)?|\.\d*)?$/.test(next)) return
          setDraft(next)
          if (next.trim() === '') {
            onChange(allowEmpty ? '' : 0)
            return
          }
          const raw = currencyTextToQuota(next, quotaPerDisplayUnit)
          if (raw !== '') {
            onChange(raw)
          }
        }}
      />
      <InputGroupAddon align='inline-end'>{unitLabel}</InputGroupAddon>
    </InputGroup>
  )
}
