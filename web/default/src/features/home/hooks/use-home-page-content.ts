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
import { useQuery } from '@tanstack/react-query'
import i18next from 'i18next'
import { useEffect } from 'react'
import { toast } from 'sonner'

import { isHttpUrl } from '@/lib/content-format'

import { getHomePageContent } from '../api'
import type { HomePageContentResult } from '../types'

const STORAGE_KEY = 'home_page_content'

/**
 * Hook to load and manage custom home page content
 * Supports both Markdown/HTML content and iframe URLs
 */
export function useHomePageContent(): HomePageContentResult {
  // Keep the last successful response (including an empty built-in home)
  // available during return navigation. Always revalidate on mount.
  const { data, isPending, isError } = useQuery({
    queryKey: ['home-page-content'],
    staleTime: 0,
    retry: false,
    queryFn: async () => {
      const { success, data } = await getHomePageContent()
      const content = success && data ? data : ''
      try {
        if (content) localStorage.setItem(STORAGE_KEY, content)
        else localStorage.removeItem(STORAGE_KEY)
      } catch {
        /* Storage is optional. */
      }
      return content
    },
  })

  useEffect(() => {
    if (isError) toast.error(i18next.t('Failed to load home page content'))
  }, [isError])

  let content = data ?? ''
  if (isError && data === undefined) {
    try {
      content = localStorage.getItem(STORAGE_KEY) ?? ''
    } catch {
      /* Storage is optional. */
    }
  }
  return { content, isLoaded: !isPending, isUrl: isHttpUrl(content) }
}
