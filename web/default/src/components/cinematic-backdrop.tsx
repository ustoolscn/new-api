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

import { useThemeCustomization } from '@/context/theme-customization-provider'
import { useTheme } from '@/context/theme-provider'
import { cn } from '@/lib/utils'

type BackdropVariant = 'public' | 'console' | 'stage'

interface Particle {
  x: number
  y: number
  r: number
  vx: number
  vy: number
  phase: number
  alpha: number
  ring: boolean
}

function createParticles(
  count: number,
  width: number,
  height: number,
  mode: 'whale-abyss' | 'bulls-ember'
): Particle[] {
  const list: Particle[] = []
  let seed = mode === 'whale-abyss' ? 1337 : 4201
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  for (let i = 0; i < count; i++) {
    const isWhale = mode === 'whale-abyss'
    list.push({
      x: rand() * width,
      y: rand() * height,
      r: isWhale ? 1.2 + rand() ** 2 * 4.4 : 0.9 + rand() ** 2 * 2.8,
      vx: isWhale ? (rand() - 0.5) * 8 : 6 + rand() * 18,
      vy: isWhale ? -(9 + rand() * 20) : -(10 + rand() * 24),
      phase: rand() * Math.PI * 2,
      alpha: 0.16 + rand() * 0.48,
      ring: isWhale && rand() > 0.42,
    })
  }
  return list
}

export function CinematicBackdrop({
  variant = 'public',
  className,
}: {
  variant?: BackdropVariant
  className?: string
}) {
  const { customization } = useThemeCustomization()
  const { resolvedTheme } = useTheme()
  const canvasRef = useRef<HTMLCanvasElement>(null)

  const mode =
    customization.preset === 'whale-abyss' ||
    customization.preset === 'bulls-ember'
      ? customization.preset
      : null

  useEffect(() => {
    if (!mode) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    const dark = resolvedTheme === 'dark'
    const activeMode = mode
    const context = ctx
    let baseCount = 20
    if (variant === 'stage') baseCount = 46
    else if (variant === 'public') baseCount = 32
    let opacityScale = 0.58
    if (variant === 'stage') opacityScale = 1
    else if (variant === 'public') opacityScale = 0.85
    let width = 1
    let height = 1
    let particles: Particle[] = []
    let raf = 0
    let lastDraw = 0
    let lastTick = 0

    function resize() {
      if (!canvas) return
      const rect = canvas.getBoundingClientRect()
      width = Math.max(1, Math.round(rect.width))
      height = Math.max(1, Math.round(rect.height))
      // One animation loop per canvas, including after ResizeObserver updates.
      cancelAnimationFrame(raf)
      const dpr = Math.min(
        window.devicePixelRatio || 1,
        1,
        Math.sqrt(1000000 / (width * height))
      )
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      context.setTransform(dpr, 0, 0, dpr, 0, 0)
      particles = createParticles(baseCount, width, height, activeMode)
      render(performance.now(), true)
    }

    function render(now: number, force = false) {
      raf = 0
      if (document.hidden) return
      // Ambient motion can run below the foreground refresh rate.
      if (!force && now - lastDraw < 48) {
        if (!reduced.matches) raf = requestAnimationFrame(render)
        return
      }
      const dt = lastTick ? Math.min(0.08, (now - lastTick) / 1000) : 0
      lastDraw = now
      lastTick = now

      context.clearRect(0, 0, width, height)
      const t = now * 0.001
      const scale = opacityScale

      for (const p of particles) {
        if (!reduced.matches && dt > 0) {
          p.x +=
            (p.vx +
              Math.sin(t * 0.9 + p.phase) * (mode === 'whale-abyss' ? 7 : 5)) *
            dt
          p.y += p.vy * dt
          if (p.y < -12) {
            p.y = height + 12
            p.x = ((p.x % width) + width) % width
          }
          if (p.x > width + 12) p.x = -12
          if (p.x < -12) p.x = width + 12
        }
        const pulse = 0.65 + 0.35 * Math.sin(t * 1.4 + p.phase)
        const a = p.alpha * pulse * scale * (dark ? 1 : 0.72)

        if (activeMode === 'whale-abyss') {
          if (p.ring) {
            context.beginPath()
            context.arc(p.x, p.y, p.r, 0, Math.PI * 2)
            context.strokeStyle = dark
              ? `rgba(125, 226, 255, ${(a * 0.85).toFixed(3)})`
              : `rgba(14, 116, 178, ${(a * 0.52).toFixed(3)})`
            context.lineWidth = 0.9
            context.stroke()
            context.beginPath()
            context.arc(
              p.x - p.r * 0.3,
              p.y - p.r * 0.3,
              Math.max(0.5, p.r * 0.25),
              0,
              Math.PI * 2
            )
            context.fillStyle = dark
              ? `rgba(220, 249, 255, ${(a * 0.95).toFixed(3)})`
              : `rgba(255, 255, 255, ${(a * 0.85).toFixed(3)})`
            context.fill()
          } else {
            context.beginPath()
            context.arc(p.x, p.y, p.r * 0.75, 0, Math.PI * 2)
            context.fillStyle = dark
              ? `rgba(110, 215, 255, ${(a * 0.7).toFixed(3)})`
              : `rgba(16, 132, 198, ${(a * 0.38).toFixed(3)})`
            context.fill()
          }
        } else {
          // Warm amber embers & gilded dust motes for Bulls Ember
          const grad = context.createRadialGradient(
            p.x,
            p.y,
            0,
            p.x,
            p.y,
            p.r * 2.2
          )
          if (dark) {
            grad.addColorStop(
              0,
              `rgba(255, 224, 146, ${(a * 1.05).toFixed(3)})`
            )
            grad.addColorStop(
              0.45,
              `rgba(235, 138, 48, ${(a * 0.65).toFixed(3)})`
            )
            grad.addColorStop(1, 'rgba(235, 138, 48, 0)')
          } else {
            grad.addColorStop(0, `rgba(202, 118, 34, ${(a * 0.78).toFixed(3)})`)
            grad.addColorStop(
              0.5,
              `rgba(224, 152, 68, ${(a * 0.36).toFixed(3)})`
            )
            grad.addColorStop(1, 'rgba(224, 152, 68, 0)')
          }
          context.beginPath()
          context.arc(p.x, p.y, p.r * 2.2, 0, Math.PI * 2)
          context.fillStyle = grad
          context.fill()
        }
      }

      if (!reduced.matches) {
        raf = requestAnimationFrame(render)
      }
    }

    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    reduced.addEventListener('change', resize)

    function onVisibility() {
      if (!document.hidden && !raf) {
        lastTick = performance.now()
        raf = requestAnimationFrame(render)
      }
    }
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      cancelAnimationFrame(raf)
      observer.disconnect()
      reduced.removeEventListener('change', resize)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [mode, resolvedTheme, variant])

  if (!mode) return null

  return (
    <div
      aria-hidden='true'
      data-cinematic-backdrop={mode}
      data-variant={variant}
      className={cn(
        'cinematic-backdrop pointer-events-none overflow-hidden select-none',
        className
      )}
    >
      <div className='cinematic-sky' />
      <div className='cinematic-rays' />
      <div className='cinematic-grid' />
      <canvas ref={canvasRef} className='cinematic-particles' />
    </div>
  )
}
