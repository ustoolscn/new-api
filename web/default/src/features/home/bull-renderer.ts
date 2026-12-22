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
  DirectionalLight,
  PCFShadowMap,
  Mesh,
  PerspectiveCamera,
  Scene,
  TextureLoader,
  WebGLRenderer,
  RepeatWrapping,
  MathUtils,
  ShaderMaterial,
  PlaneGeometry,
} from 'three'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

import stone from './assets/basalt.webp'
import fracture from './assets/breakthrough.glb?url'
import caldera from './assets/caldera.webp'
import charge from './assets/charge.glb?url'
import portrait from './assets/charge.webp'
import coast from './assets/coastal_cliff_02_diff.webp'
import dry from './assets/dry_ground_rocks.webp'
import terrainNormal from './assets/dry_ground_rocks_nor_gl.webp'
import blade from './assets/grass_bermuda_01_diff.webp'
import grass from './assets/grass_ground.webp'
import pastureNormal from './assets/grass_ground_nor_gl.webp'
import tuft from './assets/grass_medium_01.webp'
import ridge from './assets/namaqualand_cliff_02.webp'
import rock from './assets/namaqualand_rocks_01.webp'
import pasture from './assets/pasture.webp'
import valley from './assets/quarry.glb?url'
import crystal from './assets/quartz.webp'
import face from './assets/rock_face_01.webp'
import profile from './assets/taurus.webp'
import vapor from './assets/vapor.webp'
import { createTrack } from './bull-ground'
import { createHerd } from './bull-herd'
import { createImpact } from './bull-impact'
import { createValley } from './bull-landscape'
import { ChargeClock } from './bull-motion'

const smooth = MathUtils.smoothstep
export async function mountHerd(
  canvas: HTMLCanvasElement,
  home: HTMLElement,
  signal: AbortSignal,
  initialY = window.scrollY
): Promise<boolean> {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: true,
    failIfMajorPerformanceCaveat: true,
  })
  if (!gl) return false
  const debug = gl.getExtension('WEBGL_debug_renderer_info')
  if (
    debug &&
    /swiftshader|llvmpipe|microsoft basic render/i.test(
      gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)
    )
  ) {
    return false
  }
  const loader = new TextureLoader(),
    gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  const [animal, land, cliff, ...maps] = await Promise.all([
    gltf.loadAsync(charge),
    gltf.loadAsync(valley),
    gltf.loadAsync(fracture),
    ...[
      stone,
      caldera,
      pasture,
      vapor,
      portrait,
      profile,
      ridge,
      face,
      rock,
      tuft,
      dry,
      grass,
      crystal,
      coast,
      blade,
      terrainNormal,
      pastureNormal,
    ].map((url) => loader.loadAsync(url)),
  ])
  if (signal.aborted) return false
  for (const i of [0, 10, 11, 15, 16]) {
    maps[i].wrapS = maps[i].wrapT = RepeatWrapping
  }
  // These maps use glTF UVs, including the herd's fitted coat.
  for (const i of [5, 6, 7, 8, 9, 13, 14]) maps[i].flipY = false
  const renderer = new WebGLRenderer({ canvas, context: gl })
  for (const i of [10, 11, 15, 16]) maps[i].anisotropy = 4
  const scene = new Scene()
  const camera = new PerspectiveCamera(46, 1, 0.055, 156)
  const track = createTrack()
  const clock = new ChargeClock()
  const herd = createHerd(animal, maps[4], maps[5], track, maps[10])
  const impact = createImpact(
    scene,
    cliff,
    track,
    herd.marks,
    maps[0],
    maps[10],
    maps[3]
  )
  scene.add(herd.root)
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = PCFShadowMap
  const sun = new DirectionalLight(0xffd9a2, 2)
  sun.castShadow = true
  sun.shadow.mapSize.set(1024, 1024)
  sun.shadow.normalBias = 0.009
  sun.shadow.bias = -0.0004
  Object.assign(sun.shadow.camera, {
    left: -6,
    right: 6,
    top: 6,
    bottom: -6,
    near: 0.5,
    far: 25,
  })
  sun.shadow.camera.updateProjectionMatrix()
  sun.position.set(5, 7, -6)
  scene.add(sun, sun.target)
  const valleyScene = createValley(scene, land, maps, herd.centers, track)
  const { uniforms } = valleyScene
  const mist = new ShaderMaterial({
    uniforms: { cloud: { value: maps[3] }, t: uniforms.t, burst: { value: 0 } },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    vertexShader: `varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,1.,1.);}`,
    fragmentShader: `varying vec2 v;uniform sampler2D cloud;uniform float t,burst;
 void main(){
   vec2 q=(v-.5)*vec2(.74,.64)+.5;
   vec3 gas=texture2D(cloud,q+vec2(.113*sin(.47*t),-.126*cos(t*.33))).rgb;
   float d=length((v-vec2(.65,.46))*vec2(1.6,1.));
   gl_FragColor=vec4(gas,burst*(.11+.52*smoothstep(.37,.92,d))*gas.r);
 }`,
  })
  const veil = new Mesh(new PlaneGeometry(2, 2), mist)
  veil.frustumCulled = false
  veil.renderOrder = 3
  scene.add(veil)
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let frame = 0,
    previous = 0,
    target = 0
  const sections = [...home.querySelectorAll<HTMLElement>(':scope > section')]
  const viewTimeline = CSS.supports('animation-timeline: view()')
  let anchors = [0, 1, 2]
  let viewport = 1
  let lateral = false
  function measure() {
    const w = canvas.clientWidth || 1,
      h = canvas.clientHeight || 1
    const ratio = Math.min(devicePixelRatio, 1.25, Math.sqrt(1440000 / (w * h)))
    if (
      canvas.width !== Math.round(w * ratio) ||
      canvas.height !== Math.round(h * ratio)
    ) {
      renderer.setSize(Math.round(w * ratio), Math.round(h * ratio), false)
    }
    camera.aspect = w / h
    uniforms.aspect.value = camera.aspect
    uniforms.pixels.value = h * ratio
    viewport = h
    lateral =
      viewTimeline && sections.every((section) => section.clientHeight <= h + 2)
    anchors = sections.map(
      (section) => section.getBoundingClientRect().top + window.scrollY
    )
    sync()
  }
  function sync() {
    const y = window.scrollY,
      i = y < anchors[1] ? 0 : 1
    // Finish reading a long vendor list before entering the next pass.
    const extent = Math.min(viewport, anchors[i + 1] - anchors[i])
    target =
      i + MathUtils.clamp(1 - (anchors[i + 1] - y) / Math.max(1, extent), 0, 1)
    if (!frame && !document.hidden) frame = requestAnimationFrame(draw)
  }
  function draw(now: number) {
    frame = 0
    if (signal.aborted || document.hidden) return
    if (!reduced.matches && previous && now - previous < 15) {
      frame = requestAnimationFrame(draw)
      return
    }
    const firstFrame = previous === 0
    const dt = firstFrame ? 0 : (now - previous) / 1000
    previous = now
    const still = reduced.matches
    if (still) clock.seek(target)
    else clock.advance(target, dt)
    const { time: t, progress, wallTime } = clock
    const narrow = camera.aspect < 1.08
    const p = smooth(progress, 0.36, 0.9) + smooth(progress, 1, 2)
    const turn = smooth(progress, 0, 0.325)
    const formation = smooth(progress, 0, 0.41)
    const hero = 1 - smooth(progress, 0.0, 0.32)
    const approach = Math.max(0, 3.42 - t)
    const shock = still ? 0 : Math.exp(-(((t - 3.42) / 0.19) ** 2)) * hero
    const hit = wallTime >= 0 ? Math.exp(-wallTime * 11) : 0
    const chase = smooth(t, 3.43, 4.81)
    // Allow for the forward sweep of the horns as the head comes up.
    // Narrower screens need room for the two following faces as well.
    const closest = narrow
      ? Math.max(3.74, 2.22 / camera.aspect)
      : 3.15 + Math.max(0, 6.85 / camera.aspect - 3.87)
    const dist =
      closest +
      5.86 * (Math.hypot(0.145, approach) - 0.145) +
      chase * (narrow ? 1.05 : 0.79)
    const moving = 1 - smooth(progress, 0, 0.29)
    const profile = turn * (1.54 - 0.019 * Math.cos(progress * 2 * Math.PI))
    // Push in and look along the horns before impact. Widen again while the
    // stones bounce and the two followers overtake the rubble.
    const close =
      smooth(progress, 0.176, 0.453) * (1 - smooth(progress, 0.534, 0.879))
    const sideRadius = narrow
      ? Math.min(29, 9.4 / camera.aspect)
      : Math.max(7.56, 13.35 / camera.aspect)
    // Ease straight out of the hoof close-up to reveal the entire herd.
    const hoof = smooth(progress, 1, 1.18) * (1 - smooth(progress, 1.236, 1.68))
    const mix = MathUtils.lerp
    const radius = mix(
      dist * moving +
        (1 - moving) * sideRadius * (1 - (narrow ? 0.59 : 0.27) * close),
      narrow ? 4.34 : 3.18,
      hoof
    )
    const angle = mix(profile + 0.113 * close, 1.365, hoof)
    const shake = still ? 0 : 0.017 * shock + 0.031 * hit
    const height =
      mix(
        mix(
          narrow ? 0.89 : 0.87 + smooth(t, 2.8, 3.45) * (0.27 - 0.116 * chase),
          narrow ? 2.71 : 1.336,
          turn
        ) -
          close * (narrow ? 1.26 : 0.36),
        narrow ? 0.89 : 1.05,
        hoof
      ) +
      0.006 * Math.sin(t * 12.6)
    camera.position.set(
      -Math.sin(angle) * radius,
      height + shake * Math.cos(t * 136),
      Math.cos(angle) * radius + shake * Math.sin(t * 115)
    )
    camera.rotation.order = 'YXZ'
    camera.rotation.set(
      -0.018 * turn - 0.026 * close - (narrow ? 0.087 : 0.219) * hoof,
      -angle,
      Math.sin(t * 144) * shake - 0.031 * Math.sin(progress * 2 * Math.PI)
    )
    camera.fov = mix(
      (narrow ? 57 : 46) + shock * 4 + hit * 4 + turn * 3 - 4 * close,
      narrow ? 47 : 28,
      hoof
    )
    camera.updateProjectionMatrix()
    camera.projectionMatrix.elements[8] = mix(
      narrow
        ? -0.44 * turn + 0.57 * close
        : -0.31 * hero - 0.563 * turn + 0.723 * close,
      -0.19,
      hoof
    )
    camera.projectionMatrix.elements[9] = mix(
      // Leave the taller withers and horn tips below the chapter links.
      narrow
        ? 0.29 - 0.148 * close
        : 0.04 +
            0.18 * turn -
            0.115 * close +
            0.14 * smooth(progress, 0.61, 0.95),
      0.035,
      hoof
    )
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
    herd.update(
      t,
      dist * moving + radius * (1 - moving),
      camera.aspect,
      formation,
      wallTime
    )
    valleyScene.update(p, t, wallTime, camera)
    impact.update(t, wallTime, uniforms.pixels.value, p)
    veil.visible = shock > 0.001
    mist.uniforms.burst.value = shock
    for (let i = 0; i < sections.length; i++) {
      const section = sections[i]
      const cue = lateral && !still ? clock.panel(i) : undefined
      if (cue !== section.dataset.cue) {
        if (cue) section.dataset.cue = cue
        else delete section.dataset.cue
      }
      const waiting = !still && target > i - 0.62 && progress < i - 0.222
      if (waiting !== section.hasAttribute('data-arriving')) {
        section.toggleAttribute('data-arriving', waiting)
      }
    }
    renderer.render(scene, camera)
    // Never expose the 2x2 warm-up render or the empty resized buffer.
    if (firstFrame) canvas.style.opacity = '1'
    if (!still) frame = requestAnimationFrame(draw)
  }
  const observer = new ResizeObserver(measure)
  function dispose() {
    cancelAnimationFrame(frame)
    observer.disconnect()
    sun.shadow.dispose()
    for (const section of sections) {
      section.removeAttribute('data-arriving')
      delete section.dataset.cue
    }
    impact.dispose()
    track.dispose()
    herd.dispose()
    valleyScene.dispose()
    mist.dispose()
    veil.geometry.dispose()
    for (const file of [animal, land]) {
      file.scene.traverse((obj) => {
        if (obj instanceof Mesh) {
          obj.geometry.dispose()
          obj.material.dispose()
          if ('skeleton' in obj) {
            ;(obj as import('three').SkinnedMesh).skeleton.dispose()
          }
        }
      })
    }
    for (const texture of maps) texture.dispose()
    renderer.dispose()
  }
  try {
    await renderer.compileAsync(scene, camera)
    if (signal.aborted) {
      dispose()
      return false
    }
    for (const map of maps) renderer.initTexture(map)
    // A material compile doesn't upload the skinned geometry, its bone
    // texture or the shadow variant. Warm those on a tiny hidden canvas
    // before starting the clock rather than on first contact.
    renderer.setSize(2, 2, false)
    camera.position.set(-6, 1, 0)
    camera.lookAt(0, 1, 0)
    camera.aspect = 2
    camera.updateProjectionMatrix()
    impact.update(0, 0, 2, 0)
    renderer.render(scene, camera)
    measure()
    if (initialY > 1 && target > 0) clock.seek(target)
    observer.observe(canvas)
    for (const section of sections) observer.observe(section)
    window.addEventListener('scroll', sync, { passive: true, signal })
    document.addEventListener('visibilitychange', sync, { signal })
    reduced.addEventListener('change', sync, { signal })
    canvas.addEventListener('webglcontextrestored', measure, { signal })
    signal.addEventListener('abort', dispose, { once: true })
    return true
  } catch (e) {
    dispose()
    throw e
  }
}
