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
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  Vector4,
  VideoTexture,
  type DataTexture,
  type PerspectiveCamera,
} from 'three'

import { createBreach } from './ocean-breach'
import { breachSampling, ocean } from './ocean-water'

// Position the simulated waterline in the live scene, leaving the HTML in
// front of the entire shot. Only the contact patch follows the local swell.
const vertexShader = /* glsl */ `
  uniform vec4 breachPlane;
  uniform vec4 breach;
  varying vec2 film;
  varying vec3 world;
  void main() {
    film = vec2(uv.x, 1. - uv.y);
    world = vec3(breachPlane.x + (film.x - .5) * breachPlane.z,
                 (breach.x - film.y) * breachPlane.w, breachPlane.y);
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
  }
`

const fragmentShader = /* glsl */ `${ocean}
  ${breachSampling}
  varying vec2 film;
  void main() {
    vec2 uv = film;
    float depth = film.y - breach.x;
    float visible = 1.;
    if (depth > -.078) {
      // Follow the waterline only at contact. Let the approaching swell
      // and the simulated crest hide the lower edge of the white water.
      float front = max(0., depth) * breachPlane.w * 3.8;
      vec2 p = world.xz + vec2(0., front);
      float lift = surfaceHeight(p);
      vec2 eddy = texture2D(grain, (p + t * vec2(.04,.07)) * .048).gb - .5;
      float turbulence = texture2D(grain, p * .171 + .014 * eddy).r - .5;
      float edge = (lift * .54 + eddy.x * .081 + turbulence * .055) / breachPlane.w;
      uv.y += smoothstep(-.078,.035,depth) * .63 * edge;
      visible -= .89 * smoothstep(.023,.113,depth + edge + .016 * eddy.y);
    }
    gl_FragColor = readBreach(uv) * visible;
  }
`

export function createWhale(
  camera: PerspectiveCamera,
  home: HTMLElement,
  grain: DataTexture
) {
  const player = createBreach(home)
  const plane = new Vector4()
  const state = new Vector4()
  const map = { value: null as VideoTexture | null }
  const uniforms = {
    breachMap: map,
    breachPlane: { value: plane },
    breach: { value: state },
  }
  const clock = { value: 0 }
  const mesh = new Mesh(
    new PlaneGeometry(1, 1),
    new ShaderMaterial({
      uniforms: { ...uniforms, t: clock, grain: { value: grain } },
      vertexShader,
      fragmentShader,
      transparent: true,
      premultipliedAlpha: true,
      depthTest: false,
      depthWrite: false,
    })
  )
  mesh.frustumCulled = false
  mesh.visible = false
  mesh.renderOrder = 2

  function release() {
    mesh.visible = false
    state.y = 0
    map.value?.dispose()
    map.value = null
  }

  function update(
    now: number,
    t: number,
    height: number,
    progress: number,
    still: boolean
  ) {
    const frame = player.update(now, camera.aspect, height, progress, still)
    if (!frame) {
      if (mesh.visible && player.finished) release()
      return
    }
    if (!map.value) {
      map.value = new VideoTexture(frame.video)
      map.value.flipY = false
      mesh.visible = true
    }
    clock.value = t
    const halfFov = Math.tan((camera.fov * Math.PI) / 360)
    const width = 2 * halfFov * frame.distance * frame.span
    plane.set(0, -frame.distance, width, width / frame.aspect)
    state.set(frame.waterline, frame.opacity, frame.phase, frame.feather)
  }

  function preload(
    aspect: number,
    now: number,
    still: boolean,
    progress: number
  ) {
    player.preload(aspect, now, still, progress)
  }

  return {
    get finished() {
      return player.finished
    },
    mesh,
    uniforms,
    preload,
    update,
    dispose() {
      release()
      player.dispose()
      mesh.material.dispose()
      mesh.geometry.dispose()
    },
  }
}
