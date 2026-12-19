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
  UniformsLib,
  UniformsUtils,
  BufferGeometry,
  Float32BufferAttribute,
  DynamicDrawUsage,
  Frustum,
  Matrix4,
  Sphere,
  type PerspectiveCamera,
  DoubleSide,
  InstancedMesh,
  Mesh,
  Object3D,
  PlaneGeometry,
  ShaderMaterial,
  type Scene,
  type Texture,
  type Vector3,
} from 'three'
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'

import { groundShader, trackMesh, TILE, type Track } from './bull-ground'
import { SPEED, WALL_Z } from './bull-motion'

// Fine blades fill the gaps between the larger scanned tufts. A root attribute
// is shared by the five vertices of each blade. It samples the terrain once
// at the base while the tip moves separately.
function grassPatch(rand: () => number) {
  const positions: number[] = [],
    uv: number[] = [],
    origin: number[] = [],
    indices: number[] = []
  for (let i = 0; i < 62; i++) {
    const angle = rand() * Math.PI * 2,
      radius = 0.326 * Math.sqrt(rand())
    const x = Math.sin(angle) * radius,
      z = Math.cos(angle) * radius
    const lean = rand() * Math.PI * 2
    const h = 0.068 + rand() ** 1.6 * 0.175
    const dx = Math.cos(lean) * h * 0.56,
      dz = Math.sin(lean) * h * 0.56
    const w = 0.0025 + rand() * 0.0039
    const wx = -Math.sin(lean) * w,
      wz = Math.cos(lean) * w
    const tint = rand(),
      k = positions.length / 3
    for (const [u, side] of [
      [0, -1],
      [0, 1],
      [0.55, -0.68],
      [0.55, 0.68],
      [1, 0],
    ]) {
      positions.push(
        x + u * u * dx + wx * side,
        h * u,
        z + u * u * dz + wz * side
      )
      origin.push(x, z)
      uv.push(u, tint)
    }
    indices.push(k, k + 1, k + 2, k + 2, k + 1, k + 3, k + 2, k + 3, k + 4)
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(positions, 3))
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  g.setAttribute('origin', new Float32BufferAttribute(origin, 2))
  g.setIndex(indices)
  g.computeVertexNormals()
  return g
}
const common = `
${groundShader}
uniform float t,p,elapsed;
uniform vec3 herd[3];
varying vec3 world,n;
varying vec2 tex;
varying float crown,crushed;
vec3 atmosphere(vec3 c){
 float d=length(cameraPosition-world);
 float meadow=smoothstep(.31,.87,p)*(1.-smoothstep(1.29,1.79,p));
 vec3 air=mix(vec3(.56,.243,.103),vec3(.28,.335,.362),meadow);
 air=mix(air,vec3(.287,.138,.048),smoothstep(1.3,1.8,p));
 return mix(c,air,1.-exp(-max(0.,d-4.)*.018-.43*meadow*smoothstep(4.,20.,world.x)));
}
`
const vertexShader = `${common}
#include <common>
#ifdef SWARD
attribute vec2 origin;
#endif
#ifdef LAND
#include <shadowmap_pars_vertex>
#endif
void main(){
 vec4 pos=vec4(position,1.);
 vec3 norm=normal;
 tex=uv;
 crown=0.;crushed=0.;
 #ifdef USE_INSTANCING
   pos=instanceMatrix*pos;norm=mat3(instanceMatrix)*norm;
 #endif
 #ifdef COAST
   pos.y-=11.*smoothstep(12.,20.,abs(position.x));
 #endif
 #ifdef LEFT_BANK
   pos.y-=8.7*smoothstep(-8.4,-1.5,instanceMatrix[3].z+modelMatrix[3].z);
 #endif
 #ifdef LAND
   vec2 q=vec2(pos.x,-pos.y);
   pos.z=groundY(q)+.051*hoofprint(q).x;
 #endif
 #ifdef GRASS
   // Use one root for every vertex of a tuft. The root rides with its soil,
   // while the tips bend away from the runners and spring back in the wake.
   vec3 anchor=instanceMatrix[3].xyz;
   #ifdef SWARD
     anchor=(instanceMatrix*vec4(origin.x,0.,origin.y,1.)).xyz;
   #endif
   vec3 root=anchor+modelMatrix[3].xyz;
   float h=max(0.,pos.y-instanceMatrix[3].y);
   crown=clamp(position.y*7.1,0.,1.);
   #ifdef SWARD
     crown=uv.x;
     root.y=groundY(root.xz)-.009;
   #endif
   float wind=sin(anchor.x*3.+anchor.z*1.7+t*2.8)+.32*sin(anchor.z*6.5+anchor.x*2.7-t*3.5);
   float bend=0.,press=0.;
   for(int i=0;i<3;i++){
     vec2 d=root.xz-herd[i].xz;
     float pass=smoothstep(-4.3,-.9,d.y)*(1.-smoothstep(.21,1.28,d.y));
     float push=pass*(1.-smoothstep(.21,1.22,abs(d.x)));
     bend+=push*sign(d.x);
     press=max(press,push);
   }
   float shock=1.-smoothstep(0.,1.4,abs(length(root.xz-vec2(0.,${WALL_Z}-${SPEED}*elapsed))-elapsed*9.));
   vec2 print=hoofprint(root.xz);
   float trail=max(0.,-print.x);
   // The wind recovers behind the flank but crushed blades remain swept
   // back along the individual hoof tracks, including in the runners' wake.
   crushed=print.y;
   press=max(press,crushed);
   bend+=crushed*.31*sign(sin(anchor.x*53.+anchor.z*11.));
   wind*=1.-crushed;
   float meadow=smoothstep(.35,.85,p)*(1.-smoothstep(1.28,1.73,p));
   float size=(1.-smoothstep(15.,22.,abs(root.z)))*(.47+.53*meadow);
   size*=smoothstep(.45,2.28,length(cameraPosition-root));
   #ifdef MEADOW
     size*=smoothstep(.27,.55,p)*(1.-smoothstep(1.53,1.81,p));
   #endif
   pos.y=root.y+h*size*(1.-min(.95,.54*press+.41*crushed+trail*.52+.29*shock));
   pos.x+=size*h*crown*(.19*wind+.11+.93*bend+.48*shock*sign(root.x));
   pos.z+=size*h*crown*(-.63*press-.43*crushed+.17*wind-.1);
   pos.y+=.051*print.x;
   norm.y+=.6*press;
 #endif
 #ifdef GRAVEL
   vec3 root=instanceMatrix[3].xyz+modelMatrix[3].xyz;
   // Small loose stones next to a hoof break free, skip once and settle.
   for(int i=0;i<3;i++){
     vec2 d=root.xz-herd[i].xz;
     float u=clamp(-d.y/${SPEED},0.,.54);
     float kick=1.-smoothstep(.065,.18,abs(abs(d.x)-.24));
     float v=max(0.,u-.33);
     vec2 pushed=vec2(sign(d.x)*u*.97,-u*1.39)*kick*(1.-u*.77);
     pos.xz+=pushed;
     pos.y+=kick*max(u*(1.62-4.91*u),v*(.75-4.91*v));
     if(kick*u>.0)pos.y+=groundY(root.xz+pushed)-groundY(root.xz);
   }
 #endif
 world=(modelMatrix*pos).xyz;
 n=normalize(mat3(modelMatrix)*norm);
 #ifdef LAND
   vec4 worldPosition=vec4(world,1.);
   vec3 transformedNormal=normalMatrix*normal;
   #include <shadowmap_vertex>
 #endif
 gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}`
const fragmentShader = `${common}
uniform sampler2D atlas,gravel,grass,dirtN,grassN;
#ifdef LAND
#include <common>
#include <packing>
#include <shadowmap_pars_fragment>
uniform bool receiveShadow;
#include <shadowmask_pars_fragment>
#endif

void main(){
 vec3 N=normalize(n);
 if(!gl_FrontFacing)N=-N;
 vec3 v=normalize(cameraPosition-world);
 vec3 L=normalize(vec3(.54,.41,-.75));
 float sun=max(0.,dot(N,L));
 float meadow=smoothstep(.35,.85,p)*(1.-smoothstep(1.28,1.73,p));
 vec4 tile=texture2D(atlas,tex);
 vec3 col=pow(tile.rgb,vec3(1.55))*mix(vec3(.58,.55,.57),vec3(1.22,.87,.59),sun);
 col*=.62+.38*smoothstep(-.12,.32,world.y);
 col+=vec3(.88,.43,.09)*pow(1.-abs(dot(v,N)),4.)*sun*.32;
 #ifdef COAST
   col*=.65+.59*smoothstep(0.,4.,world.y);
 #endif
 #ifdef LAND
   vec2 uv=vec2(world.x,world.z+run);
   vec2 print=hoofprint(world.xz);
   float mark=print.x;
   vec3 ground=texture2D(gravel,uv*.35).rgb;
   vec3 grassColor=texture2D(grass,uv*.25).rgb;
   float edge=abs(world.x)+ground.r*.65+.19*sin(uv.y*1.34+world.x);
   float path=smoothstep(1.37,2.54,edge);
   float cover=meadow*(.09+.91*path);
   vec3 bump=normalize(mix(texture2D(dirtN,uv*.35).rgb,texture2D(grassN,uv*.25).rgb,cover)*2.-1.);
   vec3 slope=normalize(cross(dFdx(world),dFdy(world)));
   vec3 soilN=normalize(slope+vec3(bump.x,0.,-bump.y)*.87);
   float relief=max(0.,dot(soilN,normalize(vec3(.54,.47,-.75))));
   vec3 clay=pow(ground,vec3(1.96))*vec3(.74,.52,.4)+vec3(.051,.032,.024);
   float shadow=.57+.43*getShadowMask();
   for(int i=0;i<3;i++){
     vec2 d=world.xz-herd[i].xz;
     d.x+=d.y*.22;
     shadow*=1.-.33*exp(-dot(d*d,vec2(3.5,.36)));
   }
   col=mix(clay,grassColor*vec3(.68,.93,.49),cover)*shadow;
   col*=.36+1.32*relief;
   col*=.83+.26*sin(.72*uv.y+.86*world.x)*smoothstep(1.8,4.,abs(world.x));
   col+=vec3(.32,.16,.049)*pow(max(0.,dot(soilN,normalize(v+L))),24.)*shadow;
   // Freshly overturned soil catches the backlight on the raised rim.
   col*=1.+.74*min(0.,mark)+1.27*max(0.,mark);
   col+=vec3(.34,.151,.045)*max(0.,mark)*(.48+.91*relief);
   col+=vec3(.083,.036,.009)*print.y*ground.r;
 #endif
 #ifdef GRASS
   #ifdef SWARD
     float tint=tex.y;
     vec3 tip=mix(vec3(.63,.34,.104),mix(vec3(.31,.4,.072),vec3(.7,.71,.258),tint),meadow);
     col=mix(vec3(.14,.128,.037),tip,pow(crown,1.18))*(.52+.34*tint+.39*sun);
     col+=vec3(.21,.135,.017)*pow(crown,4.)*tint;
   #else
   tile=texture2D(atlas,tex,-.72);
   if(tile.a<.22)discard;
   col=tile.rgb*mix(vec3(1.2,.69,.27),vec3(1.19,1.29,.69),meadow)*(.37+1.21*crown)*(.83+.25*sin((world.z+run)*2.+world.x));
   col+=vec3(.41,.26,.046)*crown*crown*(.19+sun*.32);
   #endif
   col*=1.-.43*crushed;
 #endif
 #ifdef GRAVEL
   col*=.74+.26*sun;
 #endif
 gl_FragColor=vec4(atmosphere(col),1.);
}`

const skyVertex = `
varying vec2 v;
void main(){v=uv;gl_Position=vec4(position.xy,1.,1.);}`
const skyFragment = `
varying vec2 v;
uniform sampler2D sky,field,crystal;
uniform float p,t,aspect;
void main(){
 float width=min(1.,aspect*.63);
 vec2 uv=vec2(v.x*width+.66*(1.-width),v.y);
 uv.x+=.006*sin(t*.12);
 vec3 dusk=texture2D(sky,vec2(uv.x,.12+v.y*.87)).rgb;
 vec3 dawn=texture2D(field,vec2(uv.x,.19+v.y*.81)).rgb;
 vec3 cave=texture2D(crystal,uv).rgb;
 vec3 col=mix(dusk,dawn,smoothstep(.38,.73,p));
 gl_FragColor=vec4(mix(col,cave,smoothstep(1.32,1.7,p)),1.);
}`
export function createValley(
  scene: Scene,
  land: GLTF,
  maps: Texture[],
  centers: Vector3[],
  track: Track
) {
  const [
    stone,
    skyMap,
    field,
    ,
    ,
    ,
    ridge,
    face,
    rockMap,
    grassMap,
    gravel,
    grass,
    crystal,
    coast,
    blade,
    dirtN,
    grassN,
  ] = maps
  const uniforms = {
    dirtN: { value: dirtN },
    grassN: { value: grassN },
    sky: { value: skyMap },
    field: { value: field },
    crystal: { value: crystal },
    terrain: { value: track.terrain },
    imprints: { value: track.imprints },
    gravel: { value: gravel },
    grass: { value: grass },
    herd: { value: centers },

    t: { value: 0 },
    p: { value: 0 },
    elapsed: { value: 10 },
    run: { value: 0 },
    pixels: { value: 1 },
    aspect: { value: 1 },
  }
  const meshes: Mesh[] = []
  const materials: ShaderMaterial[] = []
  function shader(atlas: Texture, flag = '') {
    const m = new ShaderMaterial({
      uniforms: {
        ...uniforms,
        atlas: { value: atlas },
      },
      side: DoubleSide,
      defines: flag ? { [flag]: 1 } : {},
      vertexShader,
      fragmentShader,
    })
    materials.push(m)
    return m
  }
  function add<T extends Mesh>(mesh: T) {
    meshes.push(mesh)
    scene.add(mesh)
    return mesh
  }
  const sky = new ShaderMaterial({
    uniforms,
    vertexShader: skyVertex,
    fragmentShader: skyFragment,
    depthWrite: false,
    depthTest: false,
  })
  materials.push(sky)
  const backdrop = add(new Mesh(new PlaneGeometry(2, 2), sky))
  backdrop.frustumCulled = false
  backdrop.renderOrder = -2
  const geo = (name: string) =>
    (land.scene.getObjectByName(name) as Mesh).geometry
  const floor = shader(stone, 'LAND')

  floor.lights = true
  Object.assign(floor.uniforms, UniformsUtils.clone(UniformsLib.lights))
  const lane = add(new Mesh(trackMesh(), floor))
  lane.rotation.x = -Math.PI / 2
  lane.receiveShadow = true
  const strips: { batch: InstancedMesh; center: number; period: number }[] = []
  // A strip can span both sides of the track. During the low shot much of
  // its grass is behind the lens. Pack just the visible plants into the
  // existing buffer, reusing the same matrices until membership changes.
  const frustum = new Frustum()
  const view = new Matrix4()
  const testSphere = new Sphere()
  const grassCullers: Array<() => void> = []
  function cullGrass(batch: InstancedMesh, originals: Matrix4[]) {
    const base = batch.geometry.boundingSphere
    if (!base) return
    const bounds = originals.map((matrix) => {
      const sphere = base.clone().applyMatrix4(matrix)
      // Allow the crown to bend and the blade roots to follow local relief.
      sphere.radius = 1.9 * sphere.radius + 0.13
      return sphere
    })
    const visible = new Int32Array(bounds.length).fill(-1)
    batch.instanceMatrix.setUsage(DynamicDrawUsage)
    grassCullers.push(() => {
      if (!batch.visible) return
      let count = 0,
        changed = false
      for (let i = 0; i < bounds.length; i++) {
        testSphere.copy(bounds[i])
        testSphere.center.z += batch.position.z
        if (
          Math.abs(testSphere.center.z) > 22 + testSphere.radius ||
          !frustum.intersectsSphere(testSphere)
        ) {
          continue
        }
        if (visible[count] !== i) {
          visible[count] = i
          batch.setMatrixAt(count, originals[i])
          changed = true
        }
        count++
      }
      batch.count = count
      if (changed) batch.instanceMatrix.needsUpdate = true
    })
  }
  let seed = 5961
  const rand = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  const o = new Object3D()
  function scatter(
    g: BufferGeometry,
    m: ShaderMaterial,
    count: number,
    place: (i: number, side: number) => void,
    period = TILE
  ) {
    // Keep distant instances out of the vertex and shadow passes.
    const groups = new Map<number, (typeof o.matrix)[]>()
    for (let i = 0; i < count; i++) {
      place(i, i % 2 ? 1 : -1)
      if (period === TILE) {
        o.position.y += track.height(o.position.x, o.position.z)
      }
      o.updateMatrix()
      const id = Math.floor(o.position.z / 6)
      const group = groups.get(id) ?? []
      group.push(o.matrix.clone())
      groups.set(id, group)
    }
    return [...groups].map(([id, group]) => {
      const batch = add(new InstancedMesh(g, m, group.length))
      batch.castShadow = m === ledges || m === cliffs
      group.forEach((matrix, i) => batch.setMatrixAt(i, matrix))
      batch.computeBoundingSphere()
      if (m.defines.GRASS) cullGrass(batch, group)
      if (batch.boundingSphere) batch.boundingSphere.radius += 1.5
      strips.push({ batch, center: id * 6 + 3, period })
      return batch
    })
  }
  const cliffs = shader(ridge)
  const ledges = shader(face)
  const rocks = shader(rockMap, 'GRAVEL')
  const far = TILE * 2
  const coastLine = scatter(
    geo('Coast0'),
    shader(coast, 'COAST'),
    3,
    (i) => {
      o.position.set(12 + i * 1.3, -1.28, -35 + i * 32)
      o.scale.set(1.1, i === 1 ? 0.32 : 0.77, 0.96)
      o.rotation.set(0.035, -1.59 + 0.16 * Math.sin(i * 4), 0.07)
    },
    far
  )
  const ridges = scatter(
    geo('Ridge0'),
    cliffs,
    8,
    (i) => {
      o.position.set(17 + rand() * 4, -0.63, -48 + i * 12)
      o.rotation.set(0, -1.57 + rand() * 0.63, 0.04)
      o.scale.set(1.1 + rand(), 0.39 + rand() * 0.63, 1.14)
    },
    far
  )
  const left = scatter(
    geo('Face0'),
    shader(face, 'LEFT_BANK'),
    38,
    (i) => {
      o.position.set(-6.3 - rand() * 1.6, -0.95, -48 + i * 2.52)
      o.rotation.set(0.02, 1.55 + rand() * 0.48, 0.015)
      o.scale.setScalar(1.09 + rand() * 1.04)
    },
    far
  )
  const neighbors = scatter(
    geo('Face0'),
    ledges,
    26,
    (i) => {
      o.position.set(5.25 + rand() * 2.5, -0.63, -48 + i * 3.7)
      o.rotation.set(0.02, -1.55 + rand() * 0.8, 0.045)
      o.scale.setScalar(0.48 + rand() * 0.65)
    },
    far
  )
  for (let k = 0; k < 3; k++) {
    scatter(geo(`Pebble${k}`), rocks, 101, (_, side) => {
      const s = 0.085 + rand() ** 2 * 0.52
      o.position.set(side * rand() * 4.1, -0.009, rand() * TILE)
      o.scale.setScalar(s)
      o.rotation.set(0, rand() * 6, 0)
    })
    scatter(geo(`Scree${k}`), shader(rockMap), 46, (_, side) => {
      const x = side > 0 ? 2.65 + rand() * 4.3 : -2.87 - rand() * 0.66
      o.position.set(x, -0.051, rand() * TILE)
      o.scale.setScalar(0.49 + rand() ** 2 * (side > 0 ? 5 : 1.14))
      o.rotation.set(0, rand() * 6, 0)
    })
  }
  scatter(geo('Blade0'), shader(blade, 'GRASS'), 1360, (i, side) => {
    const z = rand() * TILE
    const close = i % 5 === 0
    const x = close
      ? rand() * 1.69
      : 1.62 + rand() ** 2 * 2.5 + 0.23 * Math.sin(z * 1.7)
    o.position.set(side * x, -0.009, z)
    o.scale.setScalar((1.1 + rand() * 1.29) * (close ? 0.51 : 1))
    o.rotation.set(0.06, rand() * 6, 0)
  })
  const blades = shader(blade, 'GRASS')
  blades.defines.SWARD = 1
  const patch = grassPatch(rand)
  scatter(patch, blades, 1240, (i, side) => {
    const z = rand() * TILE
    const verge =
      1.67 + 0.21 * Math.sin(z * 1.43) + 0.16 * Math.sin(z * 0.54 + side)
    const x =
      i % 8 === 0
        ? rand() * 1.55
        : verge + rand() ** 1.6 * (side > 0 ? 3.1 : 3.89)
    o.position.set(side * x, 0, z)
    o.rotation.set(0, rand() * 6, 0)
    const a = rand() * 0.89 + 0.64
    o.scale.set(
      a,
      (x < 1.53 ? 0.36 : 1) * a * (0.84 + 0.32 * Math.sin(z * 2.14)),
      a
    )
  })
  const foreground = scatter(patch, blades, 850, () => {
    o.position.set(-5.6 - rand() * 14.4, 0, rand() * TILE)
    o.rotation.set(0, rand() * 6, 0)
    o.scale.setScalar(0.9 + rand() * 1.12)
  })
  // Interrupted strips of low growth between the three compacted lanes
  // make the leading edge and the freshly flattened wake visible in profile.
  scatter(patch, blades, 308, (i, side) => {
    const z = rand() * TILE
    const line = i % 3 === 0 ? 0.28 : 1.09
    o.position.set(
      side * (line + Math.sin(z * 1.39) * 0.17 + rand() * 0.22),
      0,
      z
    )
    o.rotation.set(0, rand() * Math.PI * 2, 0)
    const width = 0.46 + rand() * 0.68
    o.scale.set(
      width,
      (0.42 + rand() * 0.48) * (0.86 + 0.34 * Math.sin(z * 2.56)),
      width
    )
  })
  const tallGrass = shader(grassMap, 'GRASS')
  tallGrass.defines.MEADOW = 1
  const meadow = [0, 1].flatMap((k) =>
    scatter(geo(`Tuft${k}`), tallGrass, k ? 52 : 670, (_, side) => {
      const z = rand() * TILE,
        x =
          1.61 +
          rand() ** 1.5 * (side > 0 ? 3.64 : 2.26) +
          0.21 * Math.sin(z * 1.38)
      o.position.set(side * x, -0.014, z)
      o.scale.setScalar(0.89 + rand() * 1.83)
      o.rotation.set(0, rand() * 6, 0)
    })
  )
  return {
    uniforms,
    update(p: number, t: number, elapsed: number, camera: PerspectiveCamera) {
      uniforms.p.value = p
      uniforms.t.value = t
      uniforms.elapsed.value = elapsed
      const run = (uniforms.run.value = t * SPEED)
      // Move by whole strips. Bounding spheres follow each batch, so the
      // GPU never has to deform blades in far-away or off-camera strips.
      for (const { batch, center, period } of strips) {
        batch.position.z = Math.round((run - center) / period) * period - run
      }
      const valley = Math.max(0, 1 - Math.abs(p - 1))
      for (const strip of coastLine) strip.position.y = -valley * 3.65
      for (const strip of ridges) strip.position.y = -valley * 2.87
      for (const strip of neighbors) strip.position.y = -valley * 1.27
      for (const strip of foreground) {
        strip.visible = uniforms.aspect.value < 0.98
      }
      for (const patch of meadow) patch.visible = p > 0.27 && p < 1.81
      for (const rock of left) rock.visible = p < 0.31
      camera.updateMatrixWorld()
      frustum.setFromProjectionMatrix(
        view.multiplyMatrices(
          camera.projectionMatrix,
          camera.matrixWorldInverse
        )
      )
      for (const cull of grassCullers) cull()
    },
    dispose() {
      for (const m of materials) m.dispose()
      for (const obj of meshes) {
        if (obj instanceof InstancedMesh) obj.dispose()
        obj.geometry.dispose()
      }
    },
  }
}
