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
import { readFile } from 'node:fs/promises'
import { describe, test } from 'node:test'

import {
  AnimationMixer,
  Line3,
  MathUtils,
  SkinnedMesh,
  Texture,
  Vector3,
} from 'three'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

import { createTrack, TILE } from './bull-ground'
import { createHerd } from './bull-herd'
import { ChargeClock, SPEED } from './bull-motion'

async function load(name: string) {
  const bytes = await readFile(new URL(`./assets/${name}.glb`, import.meta.url))
  return new GLTFLoader()
    .setMeshoptDecoder(MeshoptDecoder)
    .parseAsync(Uint8Array.from(bytes).buffer, '')
}

describe('Three Bulls scroll timing', () => {
  for (const fps of [30, 60, 120]) {
    test(`a single flick across both chapters plays just the first impact at ${fps} Hz`, () => {
      const clock = new ChargeClock()
      const contacts: number[] = [],
        landings: number[] = []
      for (let i = 0; i < 10 * fps; i++) {
        const prev = clock.wallTime,
          run = clock.time
        clock.advance(2, 1 / fps)
        assert.ok(clock.time > run)
        if (prev < 0 && clock.wallTime >= 0) {
          assert.ok(clock.progress < 1)
          assert.equal(clock.panel(0), 'past')
          assert.equal(clock.panel(1), 'next')
          contacts.push(i / fps)
        }
        if (prev < 1 && clock.wallTime >= 1) landings.push(i / fps)
        if (prev < 1.2 && clock.wallTime >= prev) {
          assert.ok(Math.abs(clock.time - run - (clock.wallTime - prev)) < 1e-6)
        }
      }
      assert.equal(clock.progress, 2)
      assert.equal(contacts.length, 1)
      assert.equal(landings.length, 1)
      assert.ok(contacts[0] > 1.65)
      assert.ok(landings[0] - contacts[0] > 1.38)
    })
  }
  test('repeated meadow-to-cave passes have no strike, recoil or impact slow motion', () => {
    const clock = new ChargeClock()
    clock.seek(1)
    for (const target of [2, 1, 2]) {
      for (let frame = 0; frame < 300; frame++) {
        const previous = clock.time
        clock.advance(target, 1 / 60)
        assert.ok(clock.wallTime > 2.42)
        if (clock.progress >= 1.23) {
          assert.ok(Math.abs(clock.time - previous - 1 / 60) < 1e-6)
        }
      }
      assert.equal(clock.progress, target)
      assert.equal(clock.panel(target), 'active')
    }
  })

  test('stopping on the wall completes the fall, returning and scrolling down replays it', () => {
    const clock = new ChargeClock()
    for (let i = 0; i < 300; i++) clock.advance(0.49, 1 / 60)
    assert.equal(clock.progress, 1)
    assert.ok(clock.wallTime > 2)
    for (let i = 0; i < 120; i++) clock.advance(0, 1 / 60)
    assert.equal(clock.progress, 0)
    for (let i = 0; i < 80; i++) clock.advance(1, 1 / 60)
    assert.ok(clock.wallTime < 0)
    clock.seek(2)
    assert.equal(clock.progress, 2)
    assert.ok(clock.wallTime > 2)
  })
  test('a half scroll leaves the destination panel readable after the rocks fall', () => {
    const clock = new ChargeClock()
    for (let i = 0; i < 360; i++) clock.advance(0.49, 1 / 60)
    assert.equal(clock.panel(0), 'past')
    assert.equal(clock.panel(1), 'active')
    for (let i = 0; i < 120; i++) clock.advance(1.37, 1 / 60)
    assert.ok(clock.progress < 1.1)
    assert.equal(clock.panel(1), 'active')
    for (let i = 0; i < 360; i++) clock.advance(1.49, 1 / 60)
    assert.equal(clock.panel(1), 'past')
    assert.equal(clock.panel(2), 'active')
  })
  test('changing direction just as the wall enters the frame can still restart contact', () => {
    const clock = new ChargeClock()
    for (let i = 0; i < 58; i++) clock.advance(1, 1 / 60)
    assert.ok(clock.wallTime < 0)
    clock.advance(0, 1 / 60)
    assert.ok(clock.wallTime > 2)
    clock.advance(1, 1 / 60)
    assert.ok(clock.wallTime < 0)
  })
  test('minor scroll jitter and a suspended tab cannot skip or duplicate a hit', () => {
    const clock = new ChargeClock()
    clock.advance(1, 20)
    assert.ok(clock.progress < 0.02)
    let hits = 0
    for (let i = 0; i < 420; i++) {
      const before = clock.wallTime
      clock.advance(i % 2 ? 0.4 : 0.36, 1 / 60)
      if (before < 0 && clock.wallTime >= 0) hits++
    }
    assert.equal(hits, 1)
  })
})

test('the skinned coat stays inside the hide on the spine, belly and legs', async () => {
  const rig = await load('charge')
  const body = rig.scene.getObjectByName('Thorax')
  assert.ok(body instanceof SkinnedMesh)
  const { position, uv } = body.geometry.attributes
  assert.equal(uv?.count, position.count)
  // taurus.webp uses a top-left origin in glTF. At the shins the two
  // strips of hair are separated by a large transparent gap.
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i)
    const z = position.getZ(i)
    const u = uv.getX(i)
    const v = uv.getY(i)
    if (y < 0.28) {
      if (z < -0.6) assert.ok(u > 0.075 && u < 0.14)
      else assert.ok(u > 0.575 && u < 0.635)
      assert.ok(v > 0.7 && v < 0.91)
    } else if (z > -0.82 && z < -0.34) {
      if (y > 1.02) assert.ok(v > 0.215 && v < 0.37)
      if (y < 0.55) assert.ok(v > 0.42 && v < 0.58)
    }
  }
})

test('the back flexes between the loaded shoulders and driving haunches', async () => {
  const { scene, animations } = await load('charge')
  const body = scene.getObjectByName('Thorax')
  assert.ok(body instanceof SkinnedMesh)
  const { position } = body.geometry.attributes
  // Locate the withers, mid-back and rump on the skin. Animating bones
  // without transferring the weights to the coat must fail this check.
  const landmarks = [0.03, -0.56, -1.13].map((z) => {
    let nearest = -1
    for (let i = 0; i < position.count; i++) {
      if (
        Math.abs(position.getX(i)) > 0.04 ||
        Math.abs(position.getZ(i) - z) > 0.025
      ) {
        continue
      }
      if (nearest < 0 || position.getY(i) > position.getY(nearest)) nearest = i
    }
    assert.ok(nearest >= 0)
    return nearest
  })
  const mixer = new AnimationMixer(scene)
  const [clip] = animations
  mixer.clipAction(clip).play()
  const start = clip.tracks[0].times[0]
  const frames = Array.from({ length: 48 }, (_, i) => {
    mixer.setTime(start + ((clip.duration - start) * i) / 48)
    scene.updateMatrixWorld()
    const [shoulder, mid, hip] = landmarks.map((index) =>
      body.getVertexPosition(index, new Vector3())
    )
    // Distance to the line between the two ends excludes rigid pitching.
    const bend = new Line3(shoulder, hip)
      .closestPointToPoint(mid, true, new Vector3())
      .distanceTo(mid)
    return { shoulder: shoulder.y, hip: hip.y, bend }
  })
  const flex = frames.map((frame) => frame.bend)
  assert.ok(Math.max(...flex) - Math.min(...flex) > 0.055)
  // The load shifts from forefeet at ~18% to hind feet at ~73%.
  assert.ok(frames[35].shoulder - frames[9].shoulder > 0.15)
  assert.ok(frames[9].hip - frames[35].hip > 0.115)
})

test('the baked gallop keeps limb lengths consistent through the loop', async () => {
  const { scene, animations } = await load('charge')
  const [clip] = animations
  const mixer = new AnimationMixer(scene)
  mixer.clipAction(clip).play()
  const start = clip.tracks[0].times[0]
  for (const limb of ['FL', 'FR', 'RL', 'RR']) {
    const joints = ['Upper', 'A', 'B', 'C'].map((suffix) => {
      const joint = scene.getObjectByName(limb + suffix)
      assert.ok(joint)
      return joint
    })
    const frames = Array.from({ length: 48 }, (_, i) => {
      mixer.setTime(start + ((clip.duration - start) * i) / 48)
      return joints
        .slice(1)
        .map((joint, j) => joint.position.clone().sub(joints[j].position))
    })
    for (let j = 0; j < 3; j++) {
      const lengths = frames.map((frame) => frame[j].length())
      assert.ok(Math.max(...lengths) - Math.min(...lengths) < 0.018)
      for (const [i, frame] of frames.entries()) {
        assert.ok(frame[j].angleTo(frames[(i + 1) % frames.length][j]) < 0.2)
      }
    }
  }
})

test('spreading the formation cannot stall a trailing runner during a quick turn', async () => {
  const rig = await load('charge')
  const track = createTrack()
  const herd = createHerd(
    rig,
    new Texture(),
    new Texture(),
    track,
    new Texture()
  )
  const clock = new ChargeClock()
  clock.seek(0)
  const positions = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < 170; i++) {
    const t = clock.time
    clock.advance(i < 128 ? 1 : 0, 1 / 30)
    const formation = MathUtils.smoothstep(clock.progress, 0, 0.41)
    herd.update(clock.time, 6, 1.78, formation, clock.wallTime)
    for (const [j, center] of herd.centers.entries()) {
      const z = clock.time * SPEED + center.z
      const travel = SPEED * (clock.time - t)
      assert.ok(z - positions[j] > travel * 0.6)
      if (i > 0) assert.ok(z - positions[j] < travel * 1.35)
      positions[j] = z
    }
  }
  herd.dispose()
  track.dispose()
})

describe('Three Bulls ground contact', () => {
  test('the rolling surface has relief, repeats without a seam and clears old prints', () => {
    const track = createTrack()
    const samples = Array.from({ length: 70 }, (_, i) =>
      track.height(0.4, i * 0.27 - 5)
    )
    assert.ok(Math.max(...samples) - Math.min(...samples) > 0.06)
    assert.ok(
      Math.abs(track.height(1.3, -0.007) - track.height(1.3, TILE - 0.007)) <
        1e-7
    )
    track.clearAhead(0)
    track.stamp(0.114, -0.4, 0.12, 1)
    const soil = track.imprints.image.data as Uint8Array
    assert.ok(soil.some((v, i) => i % 2 === 0 && v < 60))
    assert.ok(soil.some((v, i) => i % 2 === 0 && v > 142))
    // A wider swath of grass folds beyond the cloven imprint.
    assert.ok(
      soil.some((v, i) => i % 2 === 1 && v > 185 && soil[i - 1] === 128)
    )
    track.clearAhead(TILE)
    assert.ok(soil.every((v) => v === 128))
    track.dispose()
  })
  test('all twelve cloven hooves follow their own ankles and keep a planted mark in track coordinates', async () => {
    const rig = await load('charge')
    const track = createTrack()
    const herd = createHerd(
      rig,
      new Texture(),
      new Texture(),
      track,
      new Texture()
    )
    const toe = new Vector3(),
      ankle = new Vector3()
    let contacts = 0
    for (let frame = 0; frame < 72; frame++) {
      const t = 7 + frame / 60
      const z = herd.marks[8].z,
        stamp = herd.marks[8].w
      herd.update(t, 6, 1.78, 1, 10)
      herd.root.updateMatrixWorld()
      if (herd.marks[8].w === stamp) assert.equal(herd.marks[8].z, z)
      else contacts++
      for (const [i, animal] of herd.root.children.entries()) {
        for (const [j, key] of ['FL', 'FR', 'RL', 'RR'].entries()) {
          const mesh = animal.getObjectByName(`${key}_toes`)
          const joint = animal.getObjectByName(`${key}C`)
          assert.ok(mesh instanceof SkinnedMesh && joint)
          joint.getWorldPosition(ankle)
          mesh.localToWorld(mesh.getVertexPosition(0, toe))
          assert.ok(ankle.distanceTo(toe) < 0.275)
          const hit = herd.marks[i * 4 + j]
          if (t - hit.w < 0.08) {
            assert.ok(Math.abs(ankle.z + t * SPEED - hit.z) < 0.11)
            assert.ok(Math.abs(ankle.x - hit.x) < 0.035)
            assert.ok(Math.abs(toe.y - hit.y) < 0.06)
          }
        }
      }
    }
    assert.ok(contacts >= 2)
    herd.dispose()
    track.dispose()
  })
  test('the basalt cliff is one skinned mesh with falling and rebounding pieces', async () => {
    const wall = await load('breakthrough')
    const mesh = wall.scene.getObjectByName('Escarpment')
    assert.ok(mesh instanceof SkinnedMesh)
    assert.ok(mesh.skeleton.bones.length >= 150)
    const clip = wall.animations[0]
    assert.ok(clip.duration >= 2)
    let rebounds = 0
    for (const path of clip.tracks) {
      if (!path.name.endsWith('.position')) continue
      const v = path.values
      for (let j = 4; j < v.length - 3; j += 3) {
        if (v[j] < 0.52 && v[j - 3] - v[j] > 0.02 && v[j + 3] > v[j] + 0.005) {
          rebounds++
          break
        }
      }
    }
    assert.ok(rebounds > 30)
  })
})
