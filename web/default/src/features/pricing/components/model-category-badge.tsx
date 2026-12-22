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

import { cn } from '@/lib/utils'

import { getModelTypeLabels } from '../constants'
import { MODEL_CATEGORY_VISUALS } from '../lib/category-visuals'
import type { ModelType } from '../types'

export function ModelCategoryBadge({
  category,
  className,
}: {
  category: ModelType
  className?: string
}) {
  const { t } = useTranslation()
  const labels = getModelTypeLabels(t)
  const visual = MODEL_CATEGORY_VISUALS[category]
  const Icon = visual.icon

  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] leading-tight font-medium whitespace-nowrap',
        visual.badgeClass,
        className
      )}
    >
      <Icon className='size-3 shrink-0' aria-hidden />
      <span>{labels[category]}</span>
    </span>
  )
}
