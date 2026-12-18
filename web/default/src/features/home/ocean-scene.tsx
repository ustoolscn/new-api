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

function hardwareContext(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: true,
    failIfMajorPerformanceCaveat: true,
  })
  if (!gl) return null
  // A remote desktop can explicitly enable a software adapter, overriding
  // failIfMajorPerformanceCaveat. Avoid running the full sea shaders on CPU.
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  if (info) {
    const renderer = String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))
    if (
      /swiftshader|llvmpipe|softpipe|microsoft basic render/i.test(renderer)
    ) {
      return null
    }
  }
  return gl
}

export function OceanScene() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const stage = canvas?.parentElement
    const home = stage?.parentElement
    if (!canvas || !stage || !home) return
    const controller = new AbortController()
    const { signal } = controller
    let dispose: (() => void) | undefined

    const mount = async (): Promise<void> => {
      try {
        const context = hardwareContext(canvas)
        if (context) {
          const { mountOcean } = await import('./ocean-renderer')
          if (signal.aborted) return
          dispose = await mountOcean(canvas, home, context, signal)
          return
        }
      } catch {
        // Some browser policies reject context creation instead of returning null.
        if (signal.aborted) return
        canvas.hidden = true
      }
      const { mountFallback } = await import('./ocean-fallback')
      if (!signal.aborted) dispose = mountFallback(stage, home)
    }

    void mount().catch(() => {
      if (signal.aborted) return
      canvas.hidden = true
      home.dataset.diveReady = ''
    })
    return () => {
      controller.abort()
      dispose?.()
    }
  }, [])
  return (
    <div aria-hidden='true' className='ocean-scene'>
      <canvas hidden ref={ref} />
    </div>
  )
}
