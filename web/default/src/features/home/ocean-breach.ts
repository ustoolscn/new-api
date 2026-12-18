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
import portraitClip from './assets/breach-tall.mp4'
import landscapeClip from './assets/breach-wide.mp4'

type BreachFrame = {
  video: HTMLVideoElement
  aspect: number
  waterline: number
  span: number
  distance: number
  opacity: number
  phase: number
  feather: number
}

type Breach = {
  update(
    now: number,
    aspect: number,
    height: number,
    progress: number,
    still: boolean
  ): BreachFrame | undefined
  readonly finished: boolean
  dispose(): void
}

type DirectPlayback = {
  element: HTMLVideoElement
  portrait: string
  landscape: string
}

export function savingData(doc: Document): boolean {
  const nav = doc.defaultView?.navigator as Navigator & {
    connection?: { saveData?: boolean }
  }
  return !!nav?.connection?.saveData
}

function fit(frame: BreachFrame, aspect: number, height: number): void {
  // Measure the shot in viewport heights. Leave space for the header when
  // the upper pectoral fin is vertical at the top of the roll.
  const maxHeight = frame.aspect === 1 ? 0.98 : 1.045
  const maxSpan = frame.aspect * (height < 500 ? 0.91 : maxHeight)
  // Overscan hides the frame edge as the camera pitches on the waves.
  frame.span = Math.min(aspect * 1.033, maxSpan)
  frame.distance = 1.48 / (0.242 * Math.min(1, Math.max(0.42, aspect / 1.53)))
  // Feather the side spray where the simulated patch ends inside the view.
  frame.feather = Math.min(1, Math.max(0, (aspect / maxSpan - 0.953) * 15))
}

// Each aspect has its own flight path and water simulation. Choose once per
// visit so rotating a phone doesn't fetch a second clip or restart the leap.
export function createBreach(
  home: HTMLElement,
  direct?: DirectPlayback
): Breach {
  const doc = home.ownerDocument
  const video = direct?.element ?? doc.createElement('video')
  const frame: BreachFrame = {
    video,
    aspect: 0,
    waterline: 0,
    span: 0,
    distance: 0,
    opacity: 0,
    phase: 0,
    feather: 0,
  }
  let buffering = false
  let bufferStart = 0
  let started = false
  let finished = false
  let playback = 0
  let lastTime = 0
  let lastAdvance = 0

  function reveal(): void {
    if (home.dataset.diveReady === undefined) home.dataset.diveReady = ''
  }

  function unload(): void {
    video.pause()
    video.removeAttribute('src')
    video.load()
  }

  function finish(): void {
    if (finished) return
    finished = true
    reveal()
    playback++
    video.removeEventListener('ended', finish)
    video.removeEventListener('error', finish)
    doc.removeEventListener('visibilitychange', visibility)
    // A directly displayed shot can hold its last, calm frame. The WebGL
    // path has its own live sea and can release the texture immediately.
    if (started && !(direct && video.ended)) unload()
  }

  function play(): void {
    const attempt = ++playback
    void video.play().catch(() => {
      // An interrupted play() can reject after this tab has already resumed.
      if (attempt === playback) finish()
    })
  }

  function visibility(): void {
    if (doc.hidden) {
      playback++
      video.pause()
    } else {
      lastAdvance = performance.now()
      play()
    }
  }

  function start(aspect: number, now: number): void {
    if (savingData(doc) || !video.canPlayType('video/mp4')) {
      finish()
      return
    }
    started = true
    lastAdvance = now
    const portrait = aspect < 1.2
    frame.aspect = portrait ? 1 : 16 / 9
    frame.waterline = portrait ? 0.775 : 0.78
    video.muted = true
    video.playsInline = true
    video.disableRemotePlayback = true
    video.addEventListener('ended', finish)
    video.addEventListener('error', finish)
    // A paused preload can stop after just the first few hundred KB. Keep
    // the decoder active at frame zero while building a lead for the spray.
    video.preload = 'auto'
    video.src = portrait
      ? (direct?.portrait ?? portraitClip)
      : (direct?.landscape ?? landscapeClip)
    try {
      video.playbackRate = 0
      buffering = video.playbackRate === 0
      bufferStart = now
    } catch {
      // Some engines only accept positive playback rates.
    }
    doc.addEventListener('visibilitychange', visibility)
    play()
  }

  function update(
    now: number,
    aspect: number,
    height: number,
    progress: number,
    still: boolean
  ): BreachFrame | undefined {
    if (finished) return
    if (still || progress >= 0.16 || (!started && progress > 0.035)) {
      finish()
      return
    }
    if (doc.hidden) return
    if (!started) start(aspect, now)
    if (finished) return

    if (progress > 0.035) reveal()
    if (buffering) {
      const ranges = video.buffered
      const seconds = (now - bufferStart) / 1000
      const fraction =
        ranges.length && video.duration > 0 ? ranges.end(0) / video.duration : 0
      // The wide shot spends nearly half its bytes in seconds 5–8.
      // Reserve more on slow links, but bound the wait for capped buffers.
      if (!fraction && !video.currentTime && seconds >= 3) {
        finish()
        return
      }
      // Fast connections can start before a browser caps its idle preload.
      const fast = seconds <= 0.7 && fraction >= 0.26
      const target = Math.max(0.43, seconds / (seconds + 6.5))
      if (!video.currentTime && seconds < 8 && !fast && fraction < target) {
        return
      }
      buffering = false
      video.playbackRate = 1
      lastAdvance = now
    }
    const elapsed = video.currentTime
    if (elapsed !== lastTime) lastAdvance = now
    lastTime = elapsed
    // A blocked or stalled decorative clip must never hold up navigation.
    if (now - lastAdvance > (elapsed ? 1250 : 3000)) {
      finish()
      return
    }
    if (video.readyState < video.HAVE_CURRENT_DATA || !elapsed) return
    frame.phase =
      Number.isFinite(video.duration) && video.duration > 0
        ? elapsed / video.duration
        : 0
    // Tail submerges at 71% of the clip. Let the cue float over the wake.
    if (frame.phase >= 0.71) reveal()
    fit(frame, aspect, height)
    const fade = Math.min(1, Math.max(0, (progress - 0.012) / 0.148))
    frame.opacity =
      (1 - fade * fade * (3 - 2 * fade)) * Math.min(1, elapsed * 5)
    return frame
  }

  return {
    update,
    get finished() {
      return finished
    },
    dispose() {
      finish()
      if (direct && video.hasAttribute('src')) unload()
      delete home.dataset.diveReady
    },
  }
}
