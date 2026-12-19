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
import { MessageSquare, Sparkles } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { useAuthStore } from '@/stores/auth-store'

type PlaygroundEmptyStateProps = {
  onSelectPrompt: (prompt: string) => void
  modelName?: string
}

const STARTER_PROMPTS = [
  'Explain the difference between TCP and QUIC like I am a backend engineer',
  'Write a clean TypeScript rate-limiter using token bucket algorithm with unit tests',
  'Help me polish this project announcement so it sounds clear, concise, and professional',
  'Compare caching and fallback strategies for a high-concurrency AI gateway',
] as const

export function PlaygroundEmptyState({
  onSelectPrompt,
}: PlaygroundEmptyStateProps) {
  const { t } = useTranslation()
  const user = useAuthStore((s) => s.auth.user)
  const displayName = user?.display_name || user?.username || ''

  return (
    <div className='flex min-h-[min(480px,calc(100svh-18rem))] items-center justify-center px-4 py-8 sm:px-6'>
      <div className='mx-auto w-full max-w-[700px]'>
        <div className='mb-3 flex items-center gap-2.5'>
          <span className='bg-primary/12 text-primary ring-primary/20 grid size-9 place-items-center rounded-xl ring-1'>
            <Sparkles className='size-4' aria-hidden='true' />
          </span>
          <span className='text-muted-foreground text-xs font-medium tracking-wider uppercase'>
            {t('Web Chat')}
          </span>
        </div>

        <h2 className='text-foreground text-2xl font-semibold tracking-tight text-balance sm:text-3xl'>
          {displayName
            ? t("What's on your mind, {{name}}?", { name: displayName })
            : t("What's on your mind?")}
        </h2>
        <p className='text-muted-foreground mt-2 max-w-[56ch] text-xs leading-relaxed sm:text-sm'>
          {t(
            'Ask anything, attach images, or enable Image, Video, and Web Search skills below so the chat model can call them on demand.'
          )}
        </p>

        <div className='mt-5 grid gap-2.5 sm:grid-cols-2'>
          {STARTER_PROMPTS.map((prompt) => {
            const localized = t(prompt)
            return (
              <button
                key={prompt}
                type='button'
                data-hairline-surface=''
                onClick={() => onSelectPrompt(localized)}
                className='bg-card/85 hover:border-primary/40 hover:bg-card flex cursor-pointer items-start gap-2.5 rounded-xl border px-3.5 py-3 text-left transition-all'
              >
                <MessageSquare className='text-muted-foreground mt-0.5 size-3.5 shrink-0' />
                <span className='text-foreground/90 line-clamp-2 text-xs leading-relaxed'>
                  {localized}
                </span>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
