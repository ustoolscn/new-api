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
import { ArrowDown } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { toIntlLocale } from '@/i18n/languages'

const chapters = ['ocean-surface', 'ocean-models', 'hi-ai'] as const

export function OceanGuide({ overland = false }) {
  const { t, i18n } = useTranslation()
  const [chapter, setChapter] = useState(0)

  useEffect(() => {
    const sections = chapters.map((id) => document.querySelector(`#${id}`))
    // The catalog can grow past one screen on phones or when more vendors load.
    // Follow the actual chapter boundaries, including manual scrolling back up.
    function sync() {
      if (overland && sections[0]?.hasAttribute('data-cue')) {
        const active = sections.findIndex(
          (section) => section?.getAttribute('data-cue') === 'active'
        )
        if (active >= 0) setChapter(active)
        return
      }
      const middle = window.innerHeight / 2
      const current = sections.findIndex(
        (section) => section && section.getBoundingClientRect().bottom > middle
      )
      setChapter(current < 0 ? chapters.length - 1 : current)
    }
    const observer = new ResizeObserver(sync)
    const cue = overland ? new MutationObserver(sync) : null
    for (const section of sections) {
      if (!section) continue
      observer.observe(section)
      cue?.observe(section, { attributeFilter: ['data-cue'] })
    }
    sync()
    window.addEventListener('scroll', sync, { passive: true })
    window.addEventListener('resize', sync)
    return () => {
      observer.disconnect()
      cue?.disconnect()
      window.removeEventListener('scroll', sync)
      window.removeEventListener('resize', sync)
    }
  }, [overland])

  const next = chapters[(chapter + 1) % chapters.length]
  const up = next === 'ocean-surface'
  const [label, destination] = {
    'ocean-surface': [overland ? t('Back to top') : t('Resurface'), t('Home')],
    'ocean-models': [
      t('Scroll down'),
      overland ? t('Models') : t('Dive into the models'),
    ],
    'hi-ai': [
      overland ? t('Scroll down') : t('Dive deeper'),
      t('Hi AI, one-click setup'),
    ],
  }[next]

  return (
    <button
      type='button'
      className='ocean-guide'
      lang={toIntlLocale(i18n.resolvedLanguage ?? i18n.language)}
      data-up={up}
      aria-label={`${label} · ${destination}`}
      aria-controls={next}
      onClick={(event) => {
        const section = document.querySelector<HTMLElement>(`#${next}`)
        if (!section) return
        if (event.detail === 0) section.focus({ preventScroll: true })
        section.scrollIntoView({
          block: 'start',
          behavior: matchMedia('(prefers-reduced-motion: reduce)').matches
            ? 'instant'
            : 'smooth',
        })
      }}
    >
      <span className='ocean-gesture' aria-hidden='true' />
      <span className='ocean-guide-label' key={chapter}>
        {label}
      </span>
      <span className='ocean-guide-arrow' aria-hidden='true'>
        <ArrowDown size={24} strokeWidth={2.1} />
      </span>
    </button>
  )
}
