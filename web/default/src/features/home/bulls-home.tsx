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
import { useEffect, useRef } from 'react'

import { OceanHome } from './ocean-home'

import './bulls.css'

function MountainScene() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const home = canvas?.parentElement?.parentElement
    if (!canvas || !home) return
    const initialY = window.scrollY
    const controller = new AbortController()
    const { signal } = controller
    home.dataset.diveReady = ''
    function fallback() {
      if (!home || signal.aborted) return
      const [first, second, third] = home.querySelectorAll('section')
      function scroll() {
        const y = innerHeight / 2
        if (!home) return
        if (third.getBoundingClientRect().top < y) home.dataset.valley = 'cave'
        else if (second.getBoundingClientRect().top < y) {
          home.dataset.valley = 'field'
        } else home.dataset.valley = 'summit'
      }
      if (first && second && third) {
        scroll()
        window.addEventListener('scroll', scroll, { passive: true, signal })
      }
    }
    if (
      (navigator as Navigator & { connection?: { saveData?: boolean } })
        .connection?.saveData
    ) {
      fallback()
      return () => controller.abort()
    }
    void import('./bull-renderer')
      .then(async ({ mountHerd }) => {
        if (signal.aborted) return
        const mounted = await mountHerd(canvas, home, signal, initialY)
        if (!mounted) fallback()
      })
      .catch(fallback)
    return () => controller.abort()
  }, [])
  return (
    <div className='ocean-scene mountain-scene' aria-hidden='true'>
      <canvas ref={ref} />
    </div>
  )
}

export default function BullsHome({
  isAuthenticated,
}: {
  isAuthenticated: boolean
}) {
  return (
    <OceanHome isAuthenticated={isAuthenticated} terrain={<MountainScene />} />
  )
}
