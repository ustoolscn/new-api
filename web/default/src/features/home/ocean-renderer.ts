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
import {
  DataTexture,
  DoubleSide,
  BackSide,
  Mesh,
  PlaneGeometry,
  PerspectiveCamera,
  RepeatWrapping,
  LinearMipmapLinearFilter,
  LinearFilter,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  WebGLRenderer,
  Points,
  BufferGeometry,
  Float32BufferAttribute,
} from 'three'

import {
  atmosphere,
  bubbleFragment,
  bubbleVertex,
  surfaceFragment,
  surfaceVertex,
} from './ocean-water'
import { createWhale } from './ocean-whale'

function createNoise() {
  const bytes = new Uint8Array(256 * 256 * 4)
  for (let i = 0; i < bytes.length; i++) bytes[i] = Math.random() * 256
  // Stable cloud placement across devices, independent of the water noise.
  let seed = 317
  for (let i = 3; i < bytes.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    bytes[i] = seed >>> 24
  }
  return repeatingTexture(bytes)
}

function repeatingTexture(bytes: Uint8Array) {
  const noise = new DataTexture(bytes, 256, 256)
  noise.wrapS = noise.wrapT = RepeatWrapping
  noise.magFilter = LinearFilter
  noise.minFilter = LinearMipmapLinearFilter
  noise.generateMipmaps = true
  noise.needsUpdate = true
  return noise
}

// Pack the x/z derivatives of one periodic height field into RG. Integer
// wave vectors keep both the slope and height continuous at tile boundaries.
let ripplePixels: Uint8Array | undefined
function windRipples() {
  if (ripplePixels) return repeatingTexture(ripplePixels)
  const size = 256
  const field = new Float32Array(size * size * 2)
  const cos = Float32Array.from({ length: size }, (_, i) =>
    Math.cos((2 * Math.PI * i) / size)
  )
  const dx = new Float64Array(size)
  const dz = new Float64Array(size)
  for (let i = 0; i < 56; i++) {
    const angle = 1.12 + 1.04 * Math.sin(i * 2.39996)
    const frequency = 5 * Math.pow(7, i / 56)
    const x = Math.round(Math.cos(angle) * frequency)
    const z = Math.round(Math.sin(angle) * frequency)
    const phase = (i * i * 73 + 17 * i) & 255
    const amplitude = 1 / Math.hypot(x, z)
    // Each wave has only 256 distinct phases across the entire tile.
    for (let k = 0; k < size; k++) {
      const h = cos[k] * amplitude
      dx[k] = x * h
      dz[k] = z * h
    }
    for (let j = 0; j < size; j++) {
      for (let k = 0; k < size; k++) {
        const index = (k * x + j * z + phase) & 255
        const offset = (j * size + k) * 2
        field[offset] += dx[index]
        field[offset + 1] += dz[index]
      }
    }
  }
  const pixels = new Uint8ClampedArray(size * size * 4)
  for (let i = 0; i < field.length; i += 2) {
    pixels[i * 2] = 128 + field[i] * 11
    pixels[i * 2 + 1] = 128 + field[i + 1] * 11
    pixels[i * 2 + 3] = 255
  }
  ripplePixels = new Uint8Array(pixels.buffer)
  return repeatingTexture(ripplePixels)
}

// Concentrate vertices near the lens, extending the same mesh to the horizon.
function createSea() {
  const grid = new PlaneGeometry(2, 1, 320, 230)
  const v = grid.attributes.position
  for (let i = 0; i < v.count; i++) {
    const d = 0.5 - v.getY(i)
    const z = 14 * d + 205 * d ** 5
    v.setXYZ(i, -v.getX(i) * (3 + z * 2.5), 0, -z)
  }
  return grid
}

function createBubbles() {
  const geometry = new BufferGeometry()
  const points = [],
    sizes = []
  for (let i = 0; i < 1600; i++) {
    const small = i < 1100
    const side = i % 2 ? 1 : -1
    const x = small
      ? (Math.random() - 0.5) * 15
      : side * (0.52 + Math.random() ** 2 * 3)
    points.push(x, Math.random() * 14, -1 - Math.random() * 11)
    sizes.push(small ? 0.003 : 0.006 + 0.044 * Math.random() ** 3)
  }
  for (let i = 0; i < 130; i++) {
    const side = i % 2 ? 1 : -1
    points.push(
      side * (0.25 + Math.random() * 0.88),
      -Math.random() * 14,
      -2.05 - Math.random() * 1.24
    )
    sizes.push(0.008 + 0.036 * Math.random() ** 3)
  }
  geometry.setAttribute('position', new Float32BufferAttribute(points, 3))
  geometry.setAttribute('radius', new Float32BufferAttribute(sizes, 1))
  return geometry
}

export async function mountOcean(
  canvas: HTMLCanvasElement,
  home: HTMLElement,
  context: WebGL2RenderingContext,
  signal?: AbortSignal
) {
  const renderer = new WebGLRenderer({ canvas, context })
  const scene = new Scene()
  const camera = new PerspectiveCamera(63, 1, 0.48, 400)
  const noise = createNoise()
  const whale = createWhale(camera, home, noise)
  scene.add(whale.mesh)
  const uniforms = {
    ...whale.uniforms,
    ripples: { value: null as DataTexture | null },
    lensDistance: { value: camera.near },
    grain: { value: noise },
    sun: { value: new Vector3() },
    pixels: { value: 1 },
    t: { value: 0 },
  }
  const sky = new Mesh(
    new SphereGeometry(300, 32, 16),
    new ShaderMaterial({
      uniforms,
      side: BackSide,
      depthWrite: false,
      vertexShader: `varying vec3 world;
  void main(){world=position+cameraPosition;gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);}`,
      fragmentShader: atmosphere,
    })
  )
  sky.renderOrder = 1
  const sea = new Mesh(
    createSea(),
    new ShaderMaterial({
      uniforms,
      side: DoubleSide,
      vertexShader: surfaceVertex,
      fragmentShader: surfaceFragment,
    })
  )
  const bubbles = new Points(
    createBubbles(),
    new ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: bubbleVertex,
      fragmentShader: bubbleFragment,
    })
  )
  scene.add(sky, sea, bubbles)
  // Queue all shaders (including the hidden whale) before generating the
  // ripple tile. Start preloading the breach clip in parallel with GPU compile
  // so playback begins promptly once the sea is on screen.
  const ready = renderer.compileAsync(scene, camera)
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const initialHeight =
    canvas.parentElement?.clientHeight || window.innerHeight || 1
  const initialWidth =
    canvas.parentElement?.clientWidth || window.innerWidth || 1
  const initialProgress = Math.max(
    0,
    Math.min(2, -home.getBoundingClientRect().top / initialHeight)
  )
  whale.preload(
    initialWidth / initialHeight,
    performance.now(),
    reduced.matches,
    initialProgress
  )
  const ripples = windRipples()
  uniforms.ripples.value = ripples
  let frame = 0,
    last = 0,
    progress = 0,
    target = 0,
    height = 1
  function draw(now: number) {
    frame = 0
    if (document.hidden) return
    // Keep scroll and breach motion responsive. The settled sea only needs 30 fps.
    const idle = whale.finished && Math.abs(target - progress) < 0.001
    if (!reduced.matches && last && now - last < (idle ? 32 : 15)) {
      frame = requestAnimationFrame(draw)
      return
    }
    const dt = last ? Math.min(0.08, Math.max(0, (now - last) / 1000)) : 0
    last = now
    const still = reduced.matches
    progress = still
      ? target
      : progress + (target - progress) * (1 - Math.exp(-dt * 10))
    const t = (uniforms.t.value += still ? 0 : dt)
    const dive = Math.min(1, progress)
    const ease = dive * dive * (3 - 2 * dive)
    const depth = 1.48 - 3.22 * progress - 3 * Math.max(0, progress - 1)
    camera.position.set(
      0.065 * Math.sin(t * 0.54),
      depth + 0.058 * Math.sin(t * 1.07),
      -progress * 2.2
    )
    camera.rotation.set(
      0.074 + 0.28 * ease + 0.009 * Math.sin(t * 0.81),
      0,
      0.008 * Math.sin(0.63 * t)
    )
    bubbles.visible = depth < 0.24
    // Let the first visible sea frame paint, then start advancing the breach.
    if (t >= 0.05 || still || progress > 0.035) {
      whale.update(now, t, height, progress, still)
    }
    renderer.render(scene, camera)
    if (!still) frame = requestAnimationFrame(draw)
  }
  function scroll() {
    target = Math.max(
      0,
      Math.min(2, -home.getBoundingClientRect().top / height)
    )
    if (!frame && !document.hidden) frame = requestAnimationFrame(draw)
  }
  function resize() {
    const width = canvas.clientWidth || 1
    height = canvas.clientHeight || 1
    const scale = Math.min(
      devicePixelRatio,
      1.25,
      Math.sqrt(1280000 / (width * height))
    )
    renderer.setSize(
      Math.round(width * scale),
      Math.round(height * scale),
      false
    )
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    uniforms.sun.value
      .set(Math.min(0.66, 0.43 * camera.aspect), 0.244, -1)
      .normalize()
    uniforms.pixels.value = height * scale * 1.65
    scroll()
  }
  try {
    await ready
    if (signal?.aborted) {
      dispose()
      return
    }
    // Warm up geometry uploads and underwater bubble pipelines on a 2×2
    // hidden frame so crossing the waterline never stalls on first scroll.
    renderer.setSize(2, 2, false)
    bubbles.visible = true
    renderer.render(scene, camera)
    bubbles.visible = false
    canvas.hidden = false
    resize()
    progress = target
    cancelAnimationFrame(frame)
    draw(performance.now())
  } catch (error) {
    dispose()
    throw error
  }
  window.addEventListener('resize', resize)
  window.addEventListener('scroll', scroll, { passive: true })
  document.addEventListener('visibilitychange', scroll)
  reduced.addEventListener('change', scroll)
  canvas.addEventListener('webglcontextrestored', resize)
  return dispose

  function dispose() {
    cancelAnimationFrame(frame)
    window.removeEventListener('resize', resize)
    window.removeEventListener('scroll', scroll)
    document.removeEventListener('visibilitychange', scroll)
    reduced.removeEventListener('change', scroll)
    canvas.removeEventListener('webglcontextrestored', resize)
    for (const object of [sea, bubbles, sky]) {
      object.geometry.dispose()
      object.material.dispose()
    }
    whale.dispose()
    ripples.dispose()
    noise.dispose()
    renderer.dispose()
  }
}
