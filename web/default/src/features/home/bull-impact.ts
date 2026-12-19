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
  AnimationMixer,
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  IcosahedronGeometry,
  InstancedMesh,
  LoopOnce,
  Points,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
  type Scene,
  type Texture,
  type SkinnedMesh,
  type Vector4,
} from 'three'
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'

import { groundShader, type Track } from './bull-ground'
import { SPEED, WALL_Z } from './bull-motion'

const wallVertex = `
#include <common>
#include <skinning_pars_vertex>
#include <shadowmap_pars_vertex>
${groundShader}
varying vec3 rest,face,n,world;
varying vec2 cell;
void main(){
  rest=position;face=normal;cell=uv;
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  world=(modelMatrix*vec4(transformed,1.)).xyz;
  world.y+=groundY(world.xz)*(1.-smoothstep(.045,.38,world.y));
  n=normalize(mat3(modelMatrix)*objectNormal);
  vec4 worldPosition=vec4(world,1.);
  vec3 transformedNormal=normalMatrix*objectNormal;
  #include <shadowmap_vertex>
  gl_Position=projectionMatrix*viewMatrix*worldPosition;
}`
const wallFragment = `
#include <common>
#include <packing>
#include <shadowmap_pars_fragment>
uniform bool receiveShadow;
#include <shadowmask_pars_fragment>
uniform float elapsed;
uniform sampler2D basalt,soil;
varying vec3 rest,face,n,world;
varying vec2 cell;
void main(){
  vec3 N=normalize(n)*(gl_FrontFacing?1.:-1.);
  vec3 V=normalize(cameraPosition-world);
  vec3 L=normalize(vec3(.56,.78,-.61));
  // Fixed to the original face so the stone grain rotates with each rock.
  vec3 weight=pow(abs(face),vec3(5.));
  weight/=max(.001,dot(weight,vec3(1.)));
  vec3 s=rest*vec3(.37,.68,.57);
  vec3 stone=texture2D(basalt,s.xy).rgb*weight.z+
             texture2D(basalt,s.zy).rgb*weight.x+
             texture2D(basalt,s.xz).rgb*weight.y;
  vec3 grain=texture2D(soil,(s.xy+s.zy*.53)*3.46).rgb;
  // Screen-space derivatives of the object-space stone texture give the
  // rotating fragments a rough mineral surface with no extra texture fetches.
  float relief=.0065*stone.g+.0025*grain.r;
  vec3 dx=dFdx(world),dy=dFdy(world);
  vec3 a=cross(dy,N),b=cross(N,dx);
  float det=dot(dx,a);
  vec3 bump=sign(det)*(dFdx(relief)*a+dFdy(relief)*b);
  N=normalize(N-bump/max(.000001,abs(det)));
  float shadow=.42+.58*getShadowMask();
  float front=dot(N,L);
  float warm=clamp(.28+.72*front,0.,1.);
  float exposed=1.-smoothstep(.74,.96,abs(face.z));
  float rim=pow(max(0.,1.-abs(dot(N,V))),3.);
  float age=elapsed-.041*cell.y;
  float glow=smoothstep(-.04,.03,age)*exp(-max(0.,age)*5.8);
  vec3 color=(stone*.83+grain*(.21+.28*exposed))*mix(vec3(.43,.376,.34),vec3(1.39,1.,.61),warm);
  color*=.8+.31*cell.x;
  color+=vec3(.87,.61,.26)*pow(max(0.,dot(N,normalize(V+L))),24.)*.15;
  color*=shadow;
  color+=vec3(1.,.56,.19)*(rim*(.035+.28*warm)+glow*(.18*exposed+1.72*smoothstep(.36,.82,stone.r)));
  color*=.4+.6*smoothstep(.012,.26,world.y);
  gl_FragColor=vec4(color,1.);
}`

const contact = `
${groundShader}
uniform vec4 strike[24];
uniform float t,elapsed,pixels,p;
float hash(float x){return fract(52.982*fract(x*.06711056));}
`
// Larger clods of soil are solid and depth-tested, with a short second bounce.
const clodVertex = `${contact}
varying vec3 N;
varying float light,straw;
varying vec2 vGrain;
varying vec3 shard;
void main(){
  vec4 foot=strike[gl_InstanceID%24];
  // The prior stride has its own 12 slots. Seed by contact to keep the
  // same clod moving when a new landing moves it into the older bank.
  float id=float(gl_InstanceID/24*12+gl_InstanceID%12)+125.*fract(foot.z*.613+foot.x*.457);
  vGrain=(position.xy+position.zy*.7)*.062+fract(id*.46);
  float a=hash(id+2.63),b=hash(id*3.985+4.),c=hash(id*.796+7.);
  // Soil peels out at the sides on loading. On push-off a second fan
  // carries turf and a few torn blades behind the foot.
  float lift=step(.48,a);
  float meadow=smoothstep(.32,.81,p)*(1.-smoothstep(1.32,1.8,p));
  straw=step(.69,hash(id*1.842))*lift*meadow;
  float age=t-foot.w-(lift*.075+.001)-.019*c;
  float v=.82+1.65*b+.63*lift+.18*(c-.5);
  float flight=v/4.905;
  if(age<0.||age>1.4*flight){gl_Position=vec4(2.,2.,2.,1.);return;}
  vec3 q=vec3(foot.x,foot.y,foot.z-run);
  float side=2.*step(.5,hash(id*2.37+4.54))-1.;
  q.x+=side*(.054+age*(.46+2.07*abs(c-.5)));
  q.z+=.017-age*(-.34+3.48*a);
  float f=max(0.,age-flight);
  float y=max(age*(v-4.905*age),f*(.34*v-4.905*f));
  float floorY=groundY(q.xz)+.051*hoofprint(q.xz).x;
  q.y=max(mix(foot.y,floorY,smoothstep(0.,flight,age))+y,floorY+.009);
  float angle=age*(9.+39.*a);
  mat2 spin=mat2(cos(angle),sin(angle),-sin(angle),cos(angle));
  vec3 r=position*vec3(1.,.51+.7*a,.77+.52*b);
  r*=.58+.54*hash(dot(position,vec3(10.3,3.28,7.39))+id*.87);
  r*=mix(vec3(1.,.48+.28*c,1.15),vec3(.112,.08,2.66),straw);
  r.xz=spin*r.xz;r.yz=spin*r.yz;
  N=normal;N.xz=spin*N.xz;N.yz=spin*N.yz;
  shard=r;
  q+=r*(.01+.036*c*c*c+.004*lift+.013*straw)*(1.-smoothstep(.2,.4,f/flight));
  light=.71+.56*b;
  gl_Position=projectionMatrix*viewMatrix*vec4(q,1.);
}`

const sprayVertex = `${contact}
attribute vec4 event;
varying float fade,kind;
void main(){
 float a=position.x,b=position.y,c=position.z;
 vec3 q;
 float age,size;
 kind=step(.18,a);
 #ifdef IMPACT
   // Events are either the fracture front or a baked rock landing.
   q=event.xyz+vec3(0.,0.,${WALL_Z}-${SPEED}*elapsed);
   age=elapsed-event.w-.066*c;
   if(age<0.||age>.84){gl_Position=vec4(2.,2.,2.,1.);return;}
   float power=event.w<.16?1.:.38;
   q.x+=(b-.5)*age*10.*power;
   q.y+=age*((1.2+4.7*c)*power-4.905*age);
   q.z+=age*(-1.1+7.8*a)*power;
   size=kind>.5?.005+.018*b:.21+age*2.7;
   fade=(1.-smoothstep(.16,.71,age))*(kind>.5?1.:.23);
   if(kind>.5&&c>.82)kind=2.;
 #else
   vec4 foot=strike[gl_VertexID%24];
   age=t-foot.w-.073*c;
   if(age<0.||age>.63){gl_Position=vec4(2.,2.,2.,1.);return;}
   q=vec3(foot.x,foot.y+.02,foot.z-run);
   q.x+=(b-.5)*age*3.3;
   q.y+=age*(.66+c*1.86-4.905*age);
   q.z-=age*(a*2.79+.23);
   size=kind>.5?.003+.015*c:.13+age*(.95+c);
   fade=(1.-smoothstep(.1,.57,age))*(kind>.5?.96:.157);
   if(kind<.5) q.y=foot.y+.018+age*(.23+c*.58);
 #endif
 float floorY=groundY(q.xz);
 if(kind<.5)q.y=max(q.y,floorY+.05);
 else fade*=smoothstep(-.005,.03,q.y-floorY);
 vec4 eye=viewMatrix*vec4(q,1.);
 gl_Position=projectionMatrix*eye;
 gl_PointSize=clamp(pixels*size/max(.1,-eye.z),1.,390.);
}`
const sprayFragment = `
uniform sampler2D cloud;
varying float fade,kind;
void main(){
 float r=length(gl_PointCoord-.5);
 if(r>.5)discard;
 if(kind>1.5){
  gl_FragColor=vec4(1.,.72,.25,fade);
 }else if(kind>.5){
  gl_FragColor=vec4(mix(vec3(.19,.097,.046),vec3(.93,.61,.24),smoothstep(.25,.5,r)),fade);
 }else{
  vec3 gas=texture2D(cloud,gl_PointCoord).rgb;
  gl_FragColor=vec4(gas*vec3(.99,.84,.78),fade*(1.-smoothstep(.08,.5,r)));
 }
}`

export function createImpact(
  scene: Scene,
  model: GLTF,
  track: Track,
  marks: Vector4[],
  basalt: Texture,
  soil: Texture,
  cloud: Texture
) {
  const uniforms = {
    terrain: { value: track.terrain },
    imprints: { value: track.imprints },
    run: { value: 0 },
    t: { value: 0 },
    elapsed: { value: 10 },
    p: { value: 0 },
    pixels: { value: 1 },
    strike: { value: marks },
    cloud: { value: cloud },
    basalt: { value: basalt },
    soil: { value: soil },
  }
  // The convex bodies share one mesh and the same skeletal shadow pass.
  // Blender baked the collision against the lane and three charging bodies.
  const wallMaterial = new ShaderMaterial({
    lights: true,
    uniforms: { ...uniforms, ...UniformsUtils.clone(UniformsLib.lights) },
    side: DoubleSide,
    vertexShader: wallVertex,
    fragmentShader: wallFragment,
  })
  const earth = new InstancedMesh(
    new IcosahedronGeometry(1, 1),
    new ShaderMaterial({
      uniforms,
      vertexShader: clodVertex,
      fragmentShader: `varying vec3 N;varying float light,straw;
      varying vec2 vGrain;
      varying vec3 shard;
      uniform sampler2D soil;
      void main(){
        vec3 facet=normalize(cross(dFdx(shard),dFdy(shard)));
        float sun=max(0.,dot(normalize(.39*N+.61*facet),vec3(.56,.81,.21)));
        vec3 clod=mix(vec3(.157,.073,.036),vec3(.79,.447,.171),sun);
        clod*=.29+1.16*texture2D(soil,vGrain).r;
        vec3 blade=mix(vec3(.24,.26,.065),vec3(.82,.78,.15),sun);
        gl_FragColor=vec4(light*mix(clod,blade,straw),1.);
      }`,
    }),
    24 * 23
  )
  earth.frustumCulled = false
  let seed = 784
  const rand = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  function particles(count: number, events?: number[]) {
    const geometry = new BufferGeometry()
    const seeds = Float32Array.from({ length: count * 3 }, rand)
    if (!events) {
      // Keep each fading spray continuous across the same bank swap.
      const bank = 12 * 3
      for (let i = 0; i < seeds.length; i += bank * 2) {
        seeds.copyWithin(i + bank, i, i + bank)
      }
    }
    geometry.setAttribute('position', new Float32BufferAttribute(seeds, 3))
    if (events) {
      geometry.setAttribute('event', new Float32BufferAttribute(events, 4))
    }
    const material = new ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      defines: events ? { IMPACT: 1 } : {},
      vertexShader: sprayVertex,
      fragmentShader: sprayFragment,
    })
    const mesh = new Points(geometry, material)
    mesh.frustumCulled = false
    return mesh
  }
  const dust = particles(24 * 56)
  scene.add(earth, dust)
  const wall = model.scene
  const escarpment = wall.getObjectByName('Escarpment') as SkinnedMesh
  if (!Array.isArray(escarpment.material)) escarpment.material.dispose()
  escarpment.material = wallMaterial
  escarpment.frustumCulled = false
  escarpment.castShadow = escarpment.receiveShadow = true
  const mixer = new AnimationMixer(wall)
  const clip = model.animations[0]
  const action = mixer.clipAction(clip).setLoop(LoopOnce, 1)
  action.clampWhenFinished = true
  action.play()
  const events: number[] = []
  for (let i = 0; i < 950; i++) {
    const x = (rand() - 0.5) * 4.2,
      y = rand() * 2.47
    events.push(x, y, rand() - 0.66, Math.hypot(x, y - 0.95) * 0.041)
  }
  // Detect the first local minimum of each falling cell, once at load time.
  // The dust pulse then stays at the point of contact in track coordinates.
  for (const path of clip.tracks) {
    if (!path.name.endsWith('.position')) continue
    const { times, values } = path
    for (let i = 2; i < times.length - 1; i++) {
      const j = i * 3
      if (
        values[j + 1] > 0.49 ||
        values[j - 2] - values[j + 1] < 0.012 ||
        values[j + 4] < values[j + 1]
      ) {
        continue
      }
      for (let k = 0; k < 5; k++) {
        events.push(values[j], 0.035, values[j + 2], times[i])
      }
      break
    }
  }
  const burst = particles(events.length / 4, events)
  scene.add(wall, burst)
  return {
    update(t: number, elapsed: number, pixels: number, p: number) {
      uniforms.run.value = t * SPEED
      uniforms.t.value = t
      uniforms.elapsed.value = elapsed
      uniforms.pixels.value = pixels
      uniforms.p.value = p
      wall.visible = elapsed < 2.42
      burst.visible = wall.visible && elapsed >= 0
      if (!wall.visible) return
      wall.position.z = WALL_Z - SPEED * elapsed
      if (action.paused && elapsed < clip.duration) action.reset().play()
      mixer.setTime(Math.max(0, Math.min(clip.duration, elapsed)))
    },
    dispose() {
      mixer.stopAllAction()
      mixer.uncacheRoot(wall)
      escarpment.skeleton.dispose()
      escarpment.geometry.dispose()
      wallMaterial.dispose()
      for (const m of [earth, dust, burst]) {
        m.geometry.dispose()
        m.material.dispose()
      }
      earth.dispose()
    },
  }
}
