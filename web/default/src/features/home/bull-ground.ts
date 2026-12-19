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
  LinearFilter,
  MirroredRepeatWrapping,
  PlaneGeometry,
  RedFormat,
  RGFormat,
  RepeatWrapping,
  UnsignedByteType,
} from 'three'

// All distances in metres. The repeat is shared by the height map, grasses
// and loose stones. The denser rolling strip contains actual hoof depressions.
export const TILE = 48
const WIDTH = 16
const RES = 20
const PRINT_WIDTH = 4.8
const PRINT_LENGTH = 16
const PRINT_RES = 50

export const groundShader = `
uniform sampler2D terrain, imprints;
uniform float run;
float groundY(vec2 q){
  float distant=smoothstep(8.,23.,q.x);
  float ridge=.64*sin(.23*(q.y+run))+.21*cos(.59*(q.y+run)+q.x);
  return texture2D(terrain,vec2(q.x/${WIDTH.toFixed(1)}+.5,(q.y+run)/${TILE.toFixed(1)})).r-.25
   +.077*max(0.,q.x-8.)+distant*ridge-.134*max(0.,q.x-17.)+.02*max(0.,-q.x-8.);
}
// Red carries signed relief, green the wider swath of crushed grass.
vec2 hoofprint(vec2 q){
  float strength=smoothstep(-15.,-12.,q.y)*(1.-smoothstep(1.,1.7,q.y));
  vec2 uv=vec2(q.x/${PRINT_WIDTH.toFixed(1)}+.5,(q.y+run)/${PRINT_LENGTH.toFixed(1)});
  return (texture2D(imprints,uv).rg*255.-128.)*vec2(.01,1./127.)*strength;
}
`

function texture(data: Uint8Array, width: number, channels = 1) {
  const tex = new DataTexture(
    data,
    width,
    data.length / width / channels,
    channels === 1 ? RedFormat : RGFormat,
    UnsignedByteType
  )
  tex.minFilter = tex.magFilter = LinearFilter
  tex.wrapT = RepeatWrapping
  tex.needsUpdate = true
  return tex
}

function smooth(x: number) {
  return x * x * (3 - 2 * x)
}

// Tileable value noise. Bake once instead of evaluating five octaves for
// every grass blade and every displaced vertex on every frame.
function octave(cells: number) {
  let seed = cells * 13 + 420
  const grid = Float32Array.from({ length: cells * cells * 3 }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 2147483648 - 1
  })
  return (x: number, z: number) => {
    const u = x * cells,
      v = z * cells
    const i = Math.floor(u),
      j = Math.floor(v)
    const fx = smooth(u - i),
      fz = smooth(v - j)
    const a = j * cells,
      b = (a + cells) % grid.length,
      k = (i + 1) % cells
    return (
      (grid[a + i] * (1 - fx) + grid[a + k] * fx) * (1 - fz) +
      (grid[b + i] * (1 - fx) + grid[b + k] * fx) * fz
    )
  }
}

export function createTrack() {
  const w = WIDTH * RES,
    h = TILE * RES
  const field = new Uint8Array(w * h)
  const hills = octave(4),
    crest = octave(11),
    rocks = octave(28),
    gravel = octave(81),
    grain = octave(164)
  for (let i = 0; i < w; i++) {
    const x = (i + 0.5) / w,
      lateral = Math.abs(x - 0.5) * WIDTH
    const shoulder = smooth(Math.max(0, Math.min(1, (lateral - 1.48) / 2.4)))
    const edge = shoulder * (x < 0.5 ? 0.185 : 0.314)
    for (let j = 0; j < h; j++) {
      const z = (j + 0.5) / w
      const hill = hills(x, z),
        ridge = crest(x, z),
        stones = rocks(x, z)
      const ground =
        0.083 * hill +
        0.056 * ridge +
        0.027 * stones +
        0.013 * gravel(x, z) +
        0.007 * grain(x, z)
      // Raised verges and eroded channels along the three running lines.
      const channel =
        Math.abs(lateral - 1.36 * Math.round(lateral / 1.36)) + 0.045 * ridge
      const level =
        ground +
        0.038 * Math.min(1, channel * 1.85) +
        edge * (0.96 + 0.49 * hill + 0.32 * ridge + 0.11 * stones)
      field[j * w + i] = Math.round(255 * Math.min(1, level + 0.25))
    }
  }
  const terrain = texture(field, w)
  terrain.wrapS = MirroredRepeatWrapping
  const pw = PRINT_WIDTH * PRINT_RES,
    ph = PRINT_LENGTH * PRINT_RES
  const marks = new Uint8Array(pw * ph * 2).fill(128)
  const imprints = texture(marks, pw, 2)
  let cleared = 0

  function height(x: number, z: number) {
    // Match WebGL's linear filtering at texel centres, including negative z.
    const u = Math.min(w - 1.001, Math.max(0, x * RES + w / 2 - 0.5))
    const v = (((z * RES - 0.5) % h) + h) % h
    const i = Math.floor(u),
      j = Math.floor(v)
    const a = j * w + i,
      b = (a + w) % field.length
    const fx = u - i,
      fz = v - j
    return (
      ((field[a] * (1 - fx) + field[a + 1] * fx) * (1 - fz) +
        (field[b] * (1 - fx) + field[b + 1] * fx) * fz) /
        255 -
      0.25
    )
  }

  function clearAhead(distance: number) {
    const end = Math.ceil((distance + 2) * PRINT_RES)
    if (end === cleared) return
    if (end < cleared || end - cleared >= ph) marks.fill(128)
    else {
      for (let j = cleared; j < end; j++) {
        const begin = (j % ph) * pw * 2
        marks.fill(128, begin, begin + pw * 2)
      }
    }
    cleared = end
  }

  // Two tapered toes depress the earth. A raised lip of displaced soil is
  // highest at the trailing edge. The grass beyond the rim is brushed flat
  // along the push-off. Upload both fields in a single RG8 map on landing.
  function stamp(x: number, z: number, yaw: number, scale: number) {
    const u = (x + PRINT_WIDTH / 2) * PRINT_RES - 0.5,
      v = z * PRINT_RES - 0.5
    const ca = Math.cos(yaw) / scale / PRINT_RES,
      sa = Math.sin(yaw) / scale / PRINT_RES
    for (let j = Math.floor(v) - 23; j <= v + 17; j++) {
      const row = (((j % ph) + ph) % ph) * pw
      for (
        let i = Math.max(1, Math.floor(u) - 16);
        i <= Math.min(pw - 2, u + 16);
        i++
      ) {
        const a = Math.abs((i - u) * ca - (j - v) * sa),
          b = (i - u) * sa + (j - v) * ca
        const offset = 2 * (row + i)
        const brush = Math.max(0, 1 - 14 * a * a - 8 * (b + 0.075) ** 2)
        if (brush <= 0) continue
        marks[offset + 1] = Math.max(
          marks[offset + 1],
          128 + Math.round(127 * smooth(brush))
        )
        if (a > 0.16 || Math.abs(b) > 0.19) continue
        const r = Math.hypot((a - 0.042 + 0.088 * b) / 0.038, b / 0.091)
        const pit = smooth(Math.min(1, Math.max(0, (1.22 - r) * 2.35)))
        const rim =
          Math.max(0, 1 - Math.abs(r - 1.37) * 2.1) * Math.min(1, a * 27)
        const debris = ((i * 47 + j * 19 + ((i * j) % 41)) & 31) / 31
        const depth = Math.round(
          -102 * pit + rim * (31 + 30 * debris - 121 * b)
        )
        marks[offset] = Math.max(12, Math.min(201, marks[offset] + depth))
      }
    }
    imprints.needsUpdate = true
  }
  return {
    terrain,
    imprints,
    height,
    stamp,
    clearAhead,
    dispose() {
      terrain.dispose()
      imprints.dispose()
    },
  }
}

export type Track = ReturnType<typeof createTrack>

// Centimetre-scale triangles along the hoof paths. Spacing grows toward the
// horizon so the fill cost is concentrated under the herd.
export function trackMesh() {
  const nx = 252,
    nz = 468
  const mesh = new PlaneGeometry(1, 1, nx, nz)
  const attr = mesh.getAttribute('position')
  function coordinate(
    i: number,
    inside: number,
    outside: number,
    edge: number,
    limit: number
  ) {
    return i <= inside
      ? (edge * i) / inside
      : edge + (limit - edge) * ((i - inside) / outside) ** 2
  }
  for (let j = 0; j <= nz; j++) {
    const z =
      j < 345
        ? -coordinate(345 - j, 285, 60, 10.5, 66)
        : coordinate(j - 345, 63, 60, 2.5, 45)
    for (let i = 0; i <= nx; i++) {
      const s = i - nx / 2
      const x = Math.sign(s) * coordinate(Math.abs(s), 78, 48, 2.4, 40)
      attr.setXYZ(j * (nx + 1) + i, x, -z, 0)
    }
  }
  return mesh
}
