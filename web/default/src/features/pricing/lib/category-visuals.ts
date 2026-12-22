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
import {
  ArrowUpDown,
  AudioLines,
  Binary,
  Film,
  Image,
  MessageSquareText,
  type LucideIcon,
} from 'lucide-react'

import type { IconBadgeTone } from '@/components/ui/icon-badge'

import type { ModelType } from '../types'

export interface ModelCategoryVisual {
  icon: LucideIcon
  tone: IconBadgeTone
  badgeClass: string
}

export const MODEL_CATEGORY_VISUALS: Record<ModelType, ModelCategoryVisual> = {
  llm: {
    icon: MessageSquareText,
    tone: 'chart-1',
    badgeClass:
      'border-blue-500/20 bg-blue-500/10 text-blue-700 dark:border-blue-400/25 dark:bg-blue-400/12 dark:text-blue-300',
  },
  image: {
    icon: Image,
    tone: 'chart-4',
    badgeClass:
      'border-fuchsia-500/20 bg-fuchsia-500/10 text-fuchsia-700 dark:border-fuchsia-400/25 dark:bg-fuchsia-400/12 dark:text-fuchsia-300',
  },
  video: {
    icon: Film,
    tone: 'warning',
    badgeClass:
      'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:border-amber-400/25 dark:bg-amber-400/12 dark:text-amber-300',
  },
  audio: {
    icon: AudioLines,
    tone: 'chart-2',
    badgeClass:
      'border-cyan-500/25 bg-cyan-500/10 text-cyan-700 dark:border-cyan-400/25 dark:bg-cyan-400/12 dark:text-cyan-300',
  },
  embedding: {
    icon: Binary,
    tone: 'success',
    badgeClass:
      'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-400/12 dark:text-emerald-300',
  },
  rerank: {
    icon: ArrowUpDown,
    tone: 'chart-3',
    badgeClass:
      'border-indigo-500/25 bg-indigo-500/10 text-indigo-700 dark:border-indigo-400/25 dark:bg-indigo-400/12 dark:text-indigo-300',
  },
}
