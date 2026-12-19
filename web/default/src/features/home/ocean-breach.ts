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
  preload(aspect: number, now: number, still: boolean, progress: number): void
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
  let attached = false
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
    if (attached) {
      video.remove?.()
      attached = false
    }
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
    // Keep detached video elements in the DOM tree so browsers do not throttle
    // decoding or requestVideoFrameCallback in power-saving modes.
    if (
      !direct &&
      !video.isConnected &&
      typeof home.appendChild === 'function'
    ) {
      video.setAttribute?.('aria-hidden', 'true')
      video.tabIndex = -1
      if (video.style) {
        video.style.cssText =
          'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0.001;pointer-events:none;z-index:-2'
      }
      home.appendChild(video)
      attached = true
    }
    video.addEventListener('ended', finish)
    video.addEventListener('error', finish)
    // A paused preload can stop after just the first few hundred KB. Keep
    // the decoder active at frame zero while building a brief lead.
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

  function preload(
    aspect: number,
    now: number,
    still: boolean,
    progress: number
  ): void {
    if (finished || started || doc.hidden || still || progress > 0.035) return
    start(aspect, now)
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
      const seconds = Math.max(0, (now - bufferStart) / 1000)
      const fraction =
        ranges.length && video.duration > 0 ? ranges.end(0) / video.duration : 0
      // Give up promptly if the network delivers no bytes at all.
      if (!fraction && !video.currentTime && seconds >= 3) {
        finish()
        return
      }
      // Start quickly once enough lead is buffered, and never hold an empty
      // ocean for more than 2.5s if the browser caps playbackRate=0 prefetch.
      const fast = seconds <= 0.6 && fraction >= 0.18
      const enough = fraction >= 0.35
      const timedOut =
        seconds >= 2.5 &&
        (fraction > 0 || video.readyState >= video.HAVE_CURRENT_DATA)
      if (!video.currentTime && !fast && !enough && !timedOut) {
        return
      }
      buffering = false
      video.playbackRate = 1
      lastAdvance = now
      if (video.paused) play()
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
    preload,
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
