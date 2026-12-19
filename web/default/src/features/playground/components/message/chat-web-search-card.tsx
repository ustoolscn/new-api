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
import { ChevronDown, ExternalLink, Globe, Loader2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { cn } from '@/lib/utils'

import type { ChatWebSearchTrace } from '../../types'

interface ChatWebSearchCardProps {
  trace: ChatWebSearchTrace
  defaultExpanded?: boolean
}

function safeHostname(rawUrl: string, fallback?: string): string {
  if (fallback) return fallback
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '')
  } catch {
    return rawUrl
  }
}

/**
 * Z-API inspired collapsible Web Search provenance card showing live searching
 * state, queries executed, domain pills, and clickable numbered source links.
 */
export function ChatWebSearchCard({
  trace,
  defaultExpanded = false,
}: ChatWebSearchCardProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(defaultExpanded)

  if (!trace.calls.length && !trace.citations.length) {
    return null
  }

  const searching = trace.calls.some((c) => c.status === 'searching')
  const failed = !searching && trace.calls.some((c) => c.status === 'failed')
  const sources = trace.citations
  const uniqueDomains = Array.from(
    new Set(sources.map((s) => safeHostname(s.url, s.domain)))
  ).slice(0, 3)

  return (
    <div className='border-border/70 bg-muted/25 mb-3 overflow-hidden rounded-xl border text-xs'>
      <button
        type='button'
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className='hover:bg-muted/40 flex h-9 w-full cursor-pointer items-center gap-2 px-3 text-left transition-colors'
      >
        {searching ? (
          <Loader2 className='text-primary size-3.5 shrink-0 animate-spin' />
        ) : (
          <Globe
            className={cn(
              'size-3.5 shrink-0',
              failed ? 'text-destructive' : 'text-primary'
            )}
          />
        )}
        <span
          className={cn(
            'font-medium',
            failed ? 'text-destructive' : 'text-foreground/90'
          )}
        >
          {searching
            ? t('Searching the web...')
            : failed
              ? t('Web search encountered an error')
              : t('Web search completed')}
        </span>

        {sources.length > 0 && (
          <span className='bg-muted text-muted-foreground rounded-full px-1.5 py-0.5 text-[10.5px] font-medium tabular-nums'>
            {t('{{count}} sources', { count: sources.length })}
          </span>
        )}

        <div className='ms-auto flex items-center gap-1.5'>
          {uniqueDomains.map((domain) => (
            <span
              key={domain}
              className='border-border/70 bg-background/80 text-muted-foreground hidden rounded border px-1.5 py-0.5 text-[10px] sm:inline'
            >
              {domain}
            </span>
          ))}
          <ChevronDown
            className={cn(
              'text-muted-foreground size-3.5 transition-transform',
              open && 'rotate-180'
            )}
          />
        </div>
      </button>

      {open && (
        <div className='border-border/60 space-y-2 border-t p-3'>
          {trace.calls.length > 0 && (
            <p className='text-muted-foreground text-[11px]'>
              {trace.calls
                .map((c) => c.query)
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}

          {trace.calls
            .filter((c) => c.error)
            .map((c) => (
              <p key={c.id} className='text-destructive text-[11px] break-words'>
                {c.error}
              </p>
            ))}

          {sources.length > 0 ? (
            <div className='space-y-1.5'>
              {sources.map((src, idx) => (
                <a
                  key={src.url}
                  href={src.url}
                  target='_blank'
                  rel='noopener noreferrer'
                  className='border-border/60 bg-background/70 hover:bg-muted/50 flex items-center gap-2.5 rounded-lg border px-2.5 py-2 transition-colors'
                >
                  <span className='bg-primary/10 text-primary flex size-5 shrink-0 items-center justify-center rounded font-mono text-[10.5px] font-semibold'>
                    {idx + 1}
                  </span>
                  <span className='min-w-0 flex-1'>
                    <span className='text-foreground block truncate text-xs font-medium'>
                      {src.title}
                    </span>
                    <span className='text-muted-foreground block truncate text-[10.5px]'>
                      {safeHostname(src.url, src.domain)}
                    </span>
                  </span>
                  <ExternalLink className='text-muted-foreground size-3 shrink-0' />
                </a>
              ))}
            </div>
          ) : (
            <p className='text-muted-foreground text-[11px]'>
              {searching
                ? t('Waiting for search sources...')
                : t('No search sources were returned.')}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
