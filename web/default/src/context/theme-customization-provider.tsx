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
import { createContext, useContext, useEffect, useMemo } from 'react'

import { useStatus } from '@/hooks/use-status'
import { removeCookie } from '@/lib/cookies'
import {
  DEFAULT_THEME_CUSTOMIZATION,
  siteDefaultPresetForHomeStyle,
  type ThemeCustomization,
} from '@/lib/theme-customization'

const LEGACY_THEME_COOKIES = [
  'theme_preset',
  'theme_font',
  'theme_radius',
  'theme_scale',
  'theme_content_layout',
] as const

function applyAttribute(name: string, value: string | null) {
  if (typeof document === 'undefined') return
  const body = document.body
  if (!body) return
  if (value === null) {
    body.removeAttribute(name)
  } else {
    body.setAttribute(name, value)
  }
}

type ThemeCustomizationContextType = {
  customization: ThemeCustomization
}

const FALLBACK_CONTEXT: ThemeCustomizationContextType = {
  customization: DEFAULT_THEME_CUSTOMIZATION,
}

const ThemeCustomizationContext =
  createContext<ThemeCustomizationContextType>(FALLBACK_CONTEXT)

export function ThemeCustomizationProvider(props: {
  children: React.ReactNode
}) {
  const { status } = useStatus()
  const preset = siteDefaultPresetForHomeStyle(status?.home_page_style)

  useEffect(() => {
    for (const key of LEGACY_THEME_COOKIES) {
      removeCookie(key)
    }
    applyAttribute('data-theme-font', 'sans')
    applyAttribute('data-theme-radius', null)
    applyAttribute('data-theme-scale', null)
    applyAttribute('data-theme-content-layout', 'full')
  }, [])

  useEffect(() => {
    applyAttribute(
      'data-theme-preset',
      preset === DEFAULT_THEME_CUSTOMIZATION.preset ? null : preset
    )
  }, [preset])

  const value = useMemo<ThemeCustomizationContextType>(
    () => ({
      customization: { preset },
    }),
    [preset]
  )

  return (
    <ThemeCustomizationContext.Provider value={value}>
      {props.children}
    </ThemeCustomizationContext.Provider>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export function useThemeCustomization() {
  return useContext(ThemeCustomizationContext)
}
