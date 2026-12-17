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

export function OceanScene() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const home = canvas?.parentElement?.parentElement
    if (!canvas || !home) return
    let cancelled = false
    let dispose: (() => void) | undefined
    const context = canvas.getContext('webgl2', {
      alpha: false,
      antialias: true,
    })
    if (!context) {
      canvas.hidden = true
      return
    }
    void import('./ocean-renderer')
      .then(({ mountOcean }) => {
        if (!cancelled) {
          canvas.hidden = false
          dispose = mountOcean(canvas, home, context)
        }
      })
      .catch(() => {
        if (!cancelled) canvas.hidden = true
      })
    return () => {
      cancelled = true
      dispose?.()
    }
  }, [])
  return (
    <div aria-hidden='true' className='ocean-scene'>
      <canvas hidden ref={ref} />
    </div>
  )
}
