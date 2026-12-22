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
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { formatRedemptionQuota } from '@/lib/format'

import type { Redemption } from '../types'

export function RedemptionQuota(props: { code: Redemption }) {
  const { t } = useTranslation()
  const minimum = formatRedemptionQuota(props.code.quota)
  if (!props.code.shared || !props.code.max_quota) {
    return <span className='font-medium tabular-nums'>{minimum}</span>
  }
  return (
    <span className='inline-flex flex-wrap items-center justify-end gap-1.5 sm:justify-start'>
      <Badge variant='secondary'>{t('Random amount')}</Badge>
      <span className='font-medium tabular-nums'>
        {minimum} – {formatRedemptionQuota(props.code.max_quota)}
      </span>
    </span>
  )
}
