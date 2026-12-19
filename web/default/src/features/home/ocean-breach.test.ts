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
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { createBreach } from './ocean-breach'

function setup(saveData = false, direct = false) {
  const video = Object.assign(new EventTarget(), {
    currentTime: 0,
    duration: 9.43,
    playbackRate: 1,
    buffered: { length: 1, end: (): number => 9.43 },
    readyState: 4,
    HAVE_CURRENT_DATA: 2,
    plays: 0,
    pauses: 0,
    loads: 0,
    src: '',
    muted: false,
    playsInline: false,
    ended: false,
    canPlayType: () => 'probably',
    play() {
      this.plays++
      return Promise.resolve()
    },
    pause() {
      this.pauses++
    },
    hasAttribute(name: string) {
      return name === 'src' && !!this.src
    },
    removeAttribute(name: string) {
      if (name === 'src') this.src = ''
    },
    load() {
      this.loads++
    },
  })
  const doc = Object.assign(new EventTarget(), {
    defaultView: { navigator: { connection: { saveData } } },
    hidden: false,
    createElement: () => video,
  })
  const home = { dataset: {} as DOMStringMap, ownerDocument: doc }
  const player = createBreach(
    home as unknown as HTMLElement,
    direct
      ? {
          element: video as unknown as HTMLVideoElement,
          portrait: 'sea-tall.mp4',
          landscape: 'sea-wide.mp4',
        }
      : undefined
  )
  return { doc, home, video, player }
}

describe('Homepage breach', () => {
  test('selects a single muted clip even when the viewport rotates', () => {
    for (const [aspect, name] of [
      [1.78, 'wide'],
      [0.46, 'tall'],
    ] as const) {
      const { player, video, home } = setup()
      player.update(0, aspect, 800, 0, false)
      assert.ok(video.src.includes(`breach-${name}`))
      const initial = video.src
      assert.equal(video.muted && video.playsInline, true)
      video.currentTime = 3
      assert.equal(player.update(3000, 1 / aspect, 800, 0, false)?.opacity, 1)
      assert.equal(video.src, initial)
      assert.equal(video.plays, 1)
      assert.equal(home.dataset.diveReady, undefined)
      video.currentTime = 6.8
      player.update(6800, aspect, 800, 0, false)
      assert.equal(home.dataset.diveReady, '')
      player.dispose()
      assert.equal(home.dataset.diveReady, undefined)
      assert.equal(video.src, '')
    }
  })

  test('skips media for reduced motion, data saver and deep links', () => {
    for (const [saver, still, progress] of [
      [true, false, 0],
      [false, true, 0],
      [false, false, 0.08],
      [false, false, 1],
    ] as const) {
      const { player, video, home } = setup(saver)
      player.update(10, 1.6, 768, progress, still)
      assert.equal(video.plays, 0)
      assert.equal(video.src, '')
      assert.equal(home.dataset.diveReady, '')
    }
  })

  test('diving interrupts the leap without reloading on scroll back', () => {
    const { player, video, home } = setup()
    player.update(0, 1.6, 768, 0, false)
    video.currentTime = 1
    const opacity = player.update(1000, 1.6, 768, 0.09, false)?.opacity
    assert.ok(opacity && opacity < 1)
    assert.equal(home.dataset.diveReady, '')
    assert.equal(player.update(1100, 1.6, 768, 0.16, false), undefined)
    assert.equal(player.update(1300, 1.6, 768, 0, false), undefined)
    assert.equal(video.plays, 1)
    player.dispose()
    assert.equal(video.loads, 1)
  })

  test('direct playback holds the last frame until unmount only after a natural end', () => {
    for (const natural of [true, false]) {
      const { player, video, home } = setup(false, true)
      player.update(0, 0.48, 800, 0, false)
      assert.equal(video.src, 'sea-tall.mp4')
      video.ended = natural
      video.dispatchEvent(new Event(natural ? 'ended' : 'error'))
      assert.equal(player.finished, true)
      assert.equal(home.dataset.diveReady, '')
      assert.equal(video.src, natural ? 'sea-tall.mp4' : '')
      player.dispose()
      assert.equal(video.src, '')
      assert.equal(video.loads, 1)
    }
  })

  test('buffers the splash on a slow connection and plays once at normal speed', () => {
    const { video, player, home } = setup()
    video.buffered.end = () => 1.5
    player.update(0, 1.6, 768, 0, false)
    player.update(1200, 1.6, 768, 0, false)
    assert.equal(video.playbackRate, 0)
    assert.equal(home.dataset.diveReady, undefined)
    video.buffered.end = () => 3.5
    player.update(1800, 1.6, 768, 0, false)
    assert.equal(video.playbackRate, 1)
    video.currentTime = 0.3
    assert.equal(player.update(2100, 1.6, 768, 0, false)?.opacity, 1)
    assert.equal(video.plays, 1)
    player.dispose()
  })

  test('a capped preload cannot hold the animation indefinitely', () => {
    const { video, player } = setup()
    video.buffered.end = () => 1
    player.update(0, 1.6, 768, 0, false)
    player.update(2500, 1.6, 768, 0, false)
    assert.equal(video.playbackRate, 1)
    player.dispose()
  })

  test('preload starts buffering early and resumes playback if paused when released', () => {
    const { video, player } = setup()
    Object.assign(video, { paused: true })
    video.buffered.end = () => 1
    player.preload(1.6, 0, false, 0)
    assert.equal(video.plays, 1)
    assert.equal(video.playbackRate, 0)
    video.buffered.end = () => 4
    player.update(500, 1.6, 768, 0, false)
    assert.equal(video.playbackRate, 1)
    assert.equal(video.plays, 2)
    player.dispose()
  })

  test('a stalled download releases the dive cue', () => {
    const { player, video, home } = setup()
    video.buffered.length = 0
    player.update(0, 1.6, 768, 0, false)
    player.update(3001, 1.6, 768, 0, false)
    assert.equal(player.finished, true)
    assert.equal(video.src, '')
    assert.equal(home.dataset.diveReady, '')
  })

  test('an early scroll reveals navigation even before decoding a frame', () => {
    const { player, video, home } = setup()
    video.readyState = 0
    player.update(0, 1.6, 768, 0, false)
    assert.equal(home.dataset.diveReady, undefined)
    assert.equal(player.update(80, 1.6, 768, 0.06, false), undefined)
    assert.equal(home.dataset.diveReady, '')
    player.update(120, 1.6, 768, 0.25, false)
    assert.equal(video.src, '')
    player.dispose()
  })

  test('ending or failing mid-play releases the media and never restarts it', () => {
    for (const event of ['error', 'ended']) {
      const { player, video, home } = setup()
      player.update(0, 1.5, 768, 0, false)
      video.dispatchEvent(new Event(event))
      assert.equal(home.dataset.diveReady, '')
      assert.equal(video.src, '')
      assert.equal(player.update(2000, 1.5, 768, 0, false), undefined)
      assert.equal(video.plays, 1)
      player.dispose()
      video.dispatchEvent(new Event('error'))
      assert.equal(video.loads, 1)
      assert.equal(home.dataset.diveReady, undefined)
    }
  })

  test('pauses a hidden tab and ignores a stale play rejection after resuming', async () => {
    const { player, doc, video } = setup()
    const play = video.play.bind(video)
    video.play = () => Promise.reject(new Error('Interrupted'))
    player.update(0, 1.6, 768, 0, false)
    doc.hidden = true
    doc.dispatchEvent(new Event('visibilitychange'))
    assert.equal(video.pauses, 1)
    video.play = play
    doc.hidden = false
    doc.dispatchEvent(new Event('visibilitychange'))
    await Promise.resolve()
    assert.equal(player.finished, false)
    assert.equal(video.plays, 1)
    player.dispose()
    doc.dispatchEvent(new Event('visibilitychange'))
    assert.equal(video.plays, 1)
  })
})
