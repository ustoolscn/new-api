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
import type { TFunction } from 'i18next'
import { z } from 'zod'

import { getCurrencyDisplay } from '@/lib/currency'
import {
  formatRedemptionQuota,
  parseQuotaFromDollars,
  quotaUnitsToDollars,
} from '@/lib/format'

import {
  REDEMPTION_VALIDATION,
  getRedemptionFormErrorMessages,
} from '../constants'
import type { RedemptionFormData, Redemption } from '../types'

// ============================================================================
// Form Schema (use getRedemptionFormSchema(t) in components for i18n messages)
// ============================================================================

export const CUSTOM_REDEMPTION_KEY = /^[\p{L}\p{N}_-]{1,32}$/u

export function getClaimCountSchema(t: TFunction, currentLimit = 0) {
  const max = REDEMPTION_VALIDATION.CLAIM_LIMIT_MAX - currentLimit
  const message = t('Enter a whole number from 1 to {{max}}', { max })
  return z.number().int(message).min(1, message).max(max, message)
}

export function getRedemptionFormSchema(t: TFunction) {
  const msg = getRedemptionFormErrorMessages(t)
  const tokensOnly = getCurrencyDisplay().meta.kind === 'tokens'
  const claimCount = getClaimCountSchema(t)
  return z
    .object({
      key: z
        .string()
        .trim()
        .refine(
          (value) => !value || CUSTOM_REDEMPTION_KEY.test(value),
          t('Use 1–32 letters, numbers, hyphens or underscores.')
        ),
      name: z
        .string()
        .trim()
        .min(REDEMPTION_VALIDATION.NAME_MIN_LENGTH, msg.NAME_LENGTH_INVALID)
        .max(REDEMPTION_VALIDATION.NAME_MAX_LENGTH, msg.NAME_LENGTH_INVALID),
      shared: z.boolean(),
      claim_limit: z.number(),
      random: z.boolean(),
      quota_dollars: z.number(),
      min_quota_dollars: z.number(),
      max_quota_dollars: z.number(),
      expired_time: z.date().optional(),
      count: z.number(),
    })
    .superRefine((data, ctx) => {
      if (data.shared) {
        const limit = claimCount.safeParse(data.claim_limit)
        if (!limit.success) {
          ctx.addIssue({
            code: 'custom',
            path: ['claim_limit'],
            message: limit.error.issues[0].message,
          })
        }
      }
      if (
        !data.shared &&
        !data.key &&
        (!Number.isInteger(data.count) ||
          data.count < REDEMPTION_VALIDATION.COUNT_MIN ||
          data.count > REDEMPTION_VALIDATION.COUNT_MAX)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['count'],
          message: msg.COUNT_INVALID,
        })
      }
      if (data.expired_time && data.expired_time.getTime() < Date.now()) {
        ctx.addIssue({
          code: 'custom',
          path: ['expired_time'],
          message: msg.EXPIRED_TIME_INVALID,
        })
      }

      // Validate only active fields, after the same conversion used for submission.
      const random = data.shared && data.random
      const fields = random
        ? (['min_quota_dollars', 'max_quota_dollars'] as const)
        : (['quota_dollars'] as const)
      for (const field of fields) {
        const quota = parseQuotaFromDollars(data[field])
        if (quota <= 0 || (tokensOnly && !Number.isInteger(data[field]))) {
          ctx.addIssue({
            code: 'custom',
            path: [field],
            message: t('Quota must be a positive number'),
          })
        } else if (quota > REDEMPTION_VALIDATION.QUOTA_MAX) {
          ctx.addIssue({
            code: 'custom',
            path: [field],
            message: t('Amount cannot exceed {{maximum}}', {
              maximum: formatRedemptionQuota(REDEMPTION_VALIDATION.QUOTA_MAX),
            }),
          })
        }
      }
      if (
        random &&
        parseQuotaFromDollars(data.max_quota_dollars) <=
          parseQuotaFromDollars(data.min_quota_dollars)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['max_quota_dollars'],
          message: t('Maximum must be greater than minimum'),
        })
      }
    })
}

export type RedemptionFormValues = z.infer<
  ReturnType<typeof getRedemptionFormSchema>
>

// ============================================================================
// Form Defaults
// ============================================================================

export const REDEMPTION_FORM_DEFAULT_VALUES: RedemptionFormValues = {
  key: '',
  name: '',
  shared: false,
  claim_limit: 0,
  random: false,
  quota_dollars: 10,
  min_quota_dollars: 1,
  max_quota_dollars: 10,
  expired_time: undefined,
  count: 1,
}

// ============================================================================
// Form Data Transformation
// ============================================================================

/**
 * Transform form data to API payload
 */
export function transformFormDataToPayload(
  data: RedemptionFormValues
): RedemptionFormData {
  const random = data.shared && data.random
  const key = data.key.trim()
  return {
    ...(key && { key }),
    name: data.name,
    shared: data.shared,
    claim_limit: data.shared ? data.claim_limit : 0,
    quota: parseQuotaFromDollars(
      random ? data.min_quota_dollars : data.quota_dollars
    ),
    max_quota: random ? parseQuotaFromDollars(data.max_quota_dollars) : 0,
    expired_time: data.expired_time
      ? Math.floor(data.expired_time.getTime() / 1000)
      : 0,
    count: data.shared || key ? 1 : data.count,
  }
}

/**
 * Transform redemption data to form defaults
 */
export function transformRedemptionToFormDefaults(
  redemption: Redemption
): RedemptionFormValues {
  const random = redemption.shared && redemption.max_quota > 0
  return {
    ...REDEMPTION_FORM_DEFAULT_VALUES,
    name: redemption.name,
    shared: redemption.shared,
    claim_limit: redemption.claim_limit,
    random,
    quota_dollars: quotaUnitsToDollars(redemption.quota),
    min_quota_dollars: random
      ? quotaUnitsToDollars(redemption.quota)
      : REDEMPTION_FORM_DEFAULT_VALUES.min_quota_dollars,
    max_quota_dollars: random
      ? quotaUnitsToDollars(redemption.max_quota)
      : REDEMPTION_FORM_DEFAULT_VALUES.max_quota_dollars,
    expired_time:
      redemption.expired_time > 0
        ? new Date(redemption.expired_time * 1000)
        : undefined,
  }
}
