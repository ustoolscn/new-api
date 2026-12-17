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
import horizon from './assets/ocean-horizon.webp'
import descent from './assets/sea-descent.webp'
import portrait from './assets/sea-tall.mp4'
import landscape from './assets/sea-wide.mp4'
import { createBreach, savingData } from './ocean-breach'

// Software renderers are too slow for both the wave shaders and CPU alpha
// compositing. Give the decoder one complete shot of the same camera instead.
export function mountFallback(stage: HTMLElement, home: HTMLElement) {
  const video = document.createElement('video')
  video.disablePictureInPicture = true
  video.className = 'ocean-fallback'
  video.style.opacity = '0'
  const player = createBreach(home, { element: video, portrait, landscape })
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const dive = document.createElement('canvas')
  const ctx = dive.getContext('2d')
  const frames = new Image()
  let frame = 0
  let index = -1
  let height = 1
  let aspect = 1
  let last = 0
  let progress = 0
  let target = 0
  let warmup = 8
  stage.style.background = `url("${horizon}") 82% 56% / cover`
  dive.className = 'ocean-fallback'
  dive.style.opacity = '0'
  stage.append(video, dive)

  // The 8 × 8 sheet samples the WebGL camera at 60 steps per viewport.
  // Only fetch it when scrolling, and only paint when the sample changes.
  function submerge(still: boolean): void {
    if (ctx && !still && progress > 0.01 && !frames.src) {
      frames.src = descent
    }
    const ready = !still && !!frames.naturalWidth && !!ctx
    if (ready && progress > 0.04) {
      const next = Math.min(63, Math.round(progress * 60))
      if (next !== index) {
        index = next
        const { width, height } = dive
        ctx.drawImage(
          frames,
          (index % 8) * width,
          Math.floor(index / 8) * height,
          width,
          height,
          0,
          0,
          width,
          height
        )
      }
    }
    const blend = ready ? Math.max(0, Math.min(1, (progress - 0.04) / 0.18)) : 0
    dive.style.opacity = String(blend * blend * (3 - 2 * blend))
    const depth = ready ? progress - 1 : progress * 1.2
    stage.style.opacity = String(Math.max(0, Math.min(1, 1 - depth)))
  }

  function draw(now: number): void {
    frame = 0
    if (document.hidden) return
    const still = reduced.matches || savingData(document)
    const dt = Math.min(80, now - last)
    last = now
    progress =
      still || Math.abs(target - progress) < 0.001
        ? target
        : target + (progress - target) * Math.exp(-dt * 0.01)
    // Software compositors can spend several hundred milliseconds painting
    // the first view. Start the media clock after those frames, unless the
    // visitor has already scrolled or asked to skip motion.
    if (warmup > 0 && !still && !target) {
      warmup--
    } else {
      warmup = 0
      const shot = player.update(now, aspect, height, progress, still)
      if (shot) video.style.opacity = String(shot.opacity)
    }
    if (player.finished && !video.ended) video.style.opacity = '0'
    submerge(still)
    if (!player.finished || target !== progress) {
      frame = requestAnimationFrame(draw)
    }
  }

  function sync(): void {
    height = stage.clientHeight || 1
    aspect = stage.clientWidth / height
    target = Math.min(
      2,
      Math.max(0, -home.getBoundingClientRect().top / height)
    )
    if (!last) progress = target
    if (!document.hidden && !frame) frame = requestAnimationFrame(draw)
  }

  function loaded(): void {
    dive.width = frames.naturalWidth / 8
    dive.height = frames.naturalHeight / 8
    index = -1
    sync()
  }
  frames.addEventListener('load', loaded)
  sync()
  window.addEventListener('scroll', sync, { passive: true })
  window.addEventListener('resize', sync)
  reduced.addEventListener('change', sync)
  document.addEventListener('visibilitychange', sync)
  return () => {
    cancelAnimationFrame(frame)
    frames.removeEventListener('load', loaded)
    window.removeEventListener('scroll', sync)
    window.removeEventListener('resize', sync)
    reduced.removeEventListener('change', sync)
    document.removeEventListener('visibilitychange', sync)
    stage.style.removeProperty('background')
    stage.style.removeProperty('opacity')
    player.dispose()
    video.remove()
    dive.remove()
  }
}
