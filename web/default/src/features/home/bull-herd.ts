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
  MathUtils,
  Quaternion,
  Vector4,
  type Bone,
  Group,
  SkinnedMesh,
  Sphere,
  ShaderMaterial,
  Vector3,
  type Texture,
} from 'three'
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js'

import type { Track } from './bull-ground'
import { SPEED, STRIDE } from './bull-motion'

// The Hide UVs stay attached to the skinned surface. A narrow crop of the
// foreleg supplies the front detail without projecting the face onto the body.
const vertexShader = `
#include <common>
#include <skinning_pars_vertex>
uniform float part;
varying vec3 rest,normalV,toEye;
varying vec2 hideUV;
varying vec3 detail;
void main(){
 rest=position;
 hideUV=uv;
 float side=abs(rest.x);
 // Portrait coordinates and blend weight, fixed in the Blender bind pose.
 detail=vec3(.5+rest.x/1.254,rest.y/1.254,normal.z);
 if(part==0.){
   float shoulder=smoothstep(.24,.72,rest.y);
   detail.xy=vec2(.705+.017*shoulder+(side-.254)*mix(.29,.44,shoulder),.064+rest.y*.56);
   detail.z=smoothstep(.1,.78,normal.z)*smoothstep(.08,.2,side)
           *smoothstep(-.31,-.04,rest.z)*(1.-smoothstep(.21,.44,rest.z))
           *(1.-smoothstep(.74,.967,rest.y));
 }else if(part==1.){
   // Align the painted lids to the modeled eyes. Sample the inside of each
   // ear so the original backlight does not leave a second edge.
   float brow=smoothstep(.71,.804,rest.y)*(1.-smoothstep(.86,.956,rest.y));
   detail.xy+=brow*vec2(.007-.098*rest.x,-.017);
   float eye=brow*smoothstep(.747,.826,rest.z)*(1.-smoothstep(.16,.198,side));
   float ear=smoothstep(.188,.218,side);
   vec2 pinna=vec2(.5+sign(rest.x)*(.08+.47*side),.69+.42*(rest.y-.866));
   detail.xy=mix(detail.xy,pinna,ear);
   detail.z=max(eye,max(ear,smoothstep(.57,.765,rest.z))*smoothstep(-.08,.43,normal.z));
 }else if(part==3.){
   detail.xy+=vec2(.007,-.002);
 }else if(part==4.) detail.z=normal.y;
 #include <beginnormal_vertex>
 #include <skinbase_vertex>
 #include <skinnormal_vertex>
 #include <begin_vertex>
 #include <skinning_vertex>
 normalV=normalize(mat3(modelMatrix)*objectNormal);
 vec4 world=modelMatrix*vec4(transformed,1.);
 toEye=cameraPosition-world.xyz;
 gl_Position=projectionMatrix*viewMatrix*world;
}`
const fragmentShader = `
varying vec3 rest,normalV,toEye;
varying vec2 hideUV;
varying vec3 detail;
uniform sampler2D portrait,profile,soil;
uniform float part,tone,haze;
void main(){
 vec3 n=normalize(normalV);
 vec3 c;
 if(part<=1.){
   vec4 features=texture2D(portrait,detail.xy);
   c=mix(texture2D(profile,hideUV).rgb,features.rgb,features.a*detail.z);
   if(tone<0.) c=mix(c,vec3(1.,.9,.76)*pow(max(.001,dot(c,vec3(.28,.63,.09))),.64),.79);
   if(tone>0.) c*=vec3(1.85,1.12,.81);
 }else if(part==2.){
   // The horns curl out, forward and up. Follow that arc to the dark tip
   // without baking a second set of horns into the coat.
   float arc=.77*min(.362,abs(rest.x)-.136)+1.17*max(0.,rest.z-.71);
   float grain=texture2D(soil,vec2(arc*1.4,rest.y*.41)).r;
   float rings=sin(172.*arc+grain*6.);
   c=mix(vec3(.36,.22,.13),vec3(.768,.585,.414),smoothstep(.01,.32,arc));
   c=mix(c,vec3(.092,.059,.041),smoothstep(.42,.846,arc+.063*grain));
   c*=.68+.61*grain+.034*rings;
 }else if(part==3.) c=mix(vec3(.108,.077,.068),texture2D(portrait,detail.xy).rgb,smoothstep(-.12,.39,detail.z));
 else {
   // Fine horn striations run down the hoof. Caked dirt accumulates on
   // the lower edge and catches the light on the instep during push-off.
   vec2 q=vec2(rest.x+rest.z*.89,rest.y);
   float grain=texture2D(soil,q*vec2(5.6,.51)).r;
   vec3 mud=texture2D(soil,q*2.92).rgb;
   float streak=sin(931.*q.x+rest.y*73.+grain*6.);
   float wear=1.-smoothstep(.003,.065,rest.y+mud.r*.096-.045);
   c=mix(vec3(.083,.066,.05),vec3(.279,.251,.221),grain);
   c*=.97+.047*streak+.072*sin(325.*q.y+27.*q.x+grain*3.);
   c=mix(c,mud*vec3(.78,.49,.33)+vec3(.062,.027,.012),wear);
   c*=.62+.38*smoothstep(-1.,-.27,detail.z);
   c+=vec3(.115,.087,.056)*smoothstep(.01,.04,q.y)*(1.-smoothstep(.04,.075,q.y))*grain;
 }
 vec3 light=normalize(vec3(.57,.79,-.68));
 // Only the sun-facing hairs catch grazing light. The view vector changes
 // across the length of the animal, especially during the low tracking shot.
 vec3 eye=normalize(toEye);
 float edge=1.-min(1.,abs(dot(n,eye)));
 float sky=max(0.,n.y);
 float sun=max(0.,dot(n,light));
 float glint=edge*edge*sun*sky;
 float gloss=pow(max(0.,dot(n,normalize(eye+vec3(-.35,.7,.6)))),16.);
 float crest=pow(max(0.,dot(n,normalize(eye+light))),9.);
 c*=.72+.52*sky+.19*n.z;
 c+=vec3(1.,.44,.12)*(sun*(.116+.73*c.r)+.87*glint+.31*crest)*(part==2.?.52:1.);
 c+=vec3(.63,.73,.86)*gloss*(part==3.?.23:.097);
 c*=.78+.22*smoothstep(.0,.43,rest.y);
 gl_FragColor=vec4(mix(c,vec3(.9,.45,.18),haze),1.);
}`

// Phase zero is the first planted frame of the left forefoot. The Blender
// action starts on frame one, not at t=0 in the exported clip.
const offsets = [0, 0.135, 0.56, 0.695]
const scales = [0.96, 1.025, 1.09]
const phases = [0.21, 0.67, 0]
const names = ['FL', 'FR', 'RL', 'RR']
const axis = new Vector3(1, 0, 0)
const up = new Vector3(0, 1, 0)
const smooth = MathUtils.smoothstep

export function createHerd(
  model: GLTF,
  portrait: Texture,
  profile: Texture,
  track: Track,
  soil: Texture
) {
  const root = new Group()
  const materials: ShaderMaterial[] = []
  const clip = model.animations[0]
  const start = clip.tracks[0].times[0]
  const marks = Array.from({ length: 24 }, () => new Vector4(0, 0, 0, -2))
  const animals = [-1, 1, 0].map((tone, i) => {
    const bull = clone(model.scene)
    const mixer = new AnimationMixer(bull)
    mixer.clipAction(clip).play()
    const haze = { value: 0 }
    // All nine meshes in charge.glb use one skin. SkeletonUtils clones
    // each mesh's skeleton separately. Share one bone texture per animal.
    const { skeleton } = bull.getObjectByName('Thorax') as SkinnedMesh
    const parts = new Map<number, ShaderMaterial>()
    // Enclose the entire stride, including the extended tail and head dip.
    const bounds = new Sphere(new Vector3(0, 0.84, -0.39), 2.35)
    bull.traverse((o) => {
      if (!(o instanceof SkinnedMesh)) return
      o.skeleton = skeleton
      o.boundingSphere = bounds
      o.castShadow = true
      const part =
        { Ivory: 2, Muzzle: 3, Hooves: 4 }[o.material.name as string] ??
        (o.name.startsWith('Skull') || o.parent?.name === 'Skull' ? 1 : 0)
      const existing = parts.get(part)
      if (existing) {
        o.material = existing
        return
      }
      const material = new ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms: {
          part: { value: part },
          tone: { value: tone },
          haze,
          portrait: { value: portrait },
          profile: { value: profile },
          soil: { value: soil },
        },
      })
      parts.set(part, material)
      materials.push(material)
      o.material = material
    })
    root.add(bull)
    const poll = bull.getObjectByName('Poll') as Bone
    const feet = names.map((name, k) => ({
      knee: bull.getObjectByName(`${name}B`) as Bone,
      ankle: bull.getObjectByName(`${name}C`) as Bone,
      mark: marks[i * 4 + k],
      previous: marks[i * 4 + k + 12],
      last: -Infinity,
    }))
    // Three skips writing unchanged animated values. Restore the sampled
    // pose before each evaluation so IK cannot accumulate on a held key.
    const pose = [
      poll,
      ...feet.flatMap(({ knee, ankle }) => [knee, ankle]),
    ].map((bone) => ({
      bone,
      position: bone.position.clone(),
      rotation: bone.quaternion.clone(),
      scale: bone.scale.clone(),
    }))
    return {
      bull,
      skeleton,
      mixer,
      haze,
      i,
      side: tone,
      poll,
      feet,
      pose,
      gap: 0,
    }
  })
  const centers = animals.map(() => new Vector3())
  const from = new Vector3(),
    to = new Vector3(),
    direction = new Quaternion()
  let previousRun = -Infinity
  // The Blender rig has independent, pre-solved segments. Rotate and stretch
  // the lower bone to the corrected ankle rather than detaching the hoof.
  function align(knee: Bone, ankle: Bone) {
    to.subVectors(ankle.position, knee.position)
    knee.scale.y *= to.length() / from.length()
    direction.setFromUnitVectors(from.normalize(), to.normalize())
    knee.quaternion.premultiply(direction)
  }
  return {
    root,
    centers,
    marks,
    update(
      time: number,
      distance: number,
      aspect: number,
      formation: number,
      wallTime: number
    ) {
      const narrow = aspect < 1.08
      const run = time * SPEED
      const travel = run - previousRun
      previousRun = run
      track.clearAhead(run)
      for (const animal of animals) {
        const { bull, mixer, i, side, haze, poll, feet, pose } = animal
        const scale = scales[i],
          stride = scale * STRIDE
        let target = 0
        if (i === 0) {
          target = narrow ? 1.58 + 0.7 * formation : 1.18 + 2.39 * formation
        }
        if (i === 1) target = 2.38 + formation * (narrow ? 3.4 : 7.16)
        // Spread out in metres travelled, including through impact slow
        // motion. A fast turn must never run a follower's gait backwards.
        const gap =
          travel > 0
            ? MathUtils.clamp(
                target,
                animal.gap - travel * 0.32,
                animal.gap + travel * 0.37
              )
            : target
        animal.gap = gap
        const x =
          side * (narrow ? 1.06 + 0.08 * formation : 1.36 - 0.2 * formation) +
          0.046 * Math.sin(time * 3.2 + i)
        const yaw =
          -side * 0.097 - formation * 0.039 + 0.032 * Math.sin(time * 1.6)
        const ca = Math.cos(yaw),
          sa = Math.sin(yaw)
        const z = run - gap
        const height =
          (track.height(x, z) +
            track.height(x - sa * 1.13 * scale, z - 1.13 * scale)) *
          0.5
        const cycle = z / stride + phases[i]
        const phase = cycle - Math.floor(cycle)
        for (const key of pose) {
          key.bone.position.copy(key.position)
          key.bone.quaternion.copy(key.rotation)
          key.bone.scale.copy(key.scale)
        }
        mixer.setTime(start + phase * (clip.duration - start))
        for (const key of pose) {
          key.position.copy(key.bone.position)
          key.rotation.copy(key.bone.quaternion)
          key.scale.copy(key.bone.scale)
        }
        bull.position.set(x, height, -gap)
        bull.rotation.y = yaw
        bull.scale.setScalar(scale)
        haze.value =
          Math.min(0.67, 0.011 * distance + 0.018 * gap) * (1 - 0.6 * formation)
        centers[i].set(x, height, -gap)
        // Brace at the neck before the horns touch. Recoil is staggered for
        // the two followers moving through the opening.
        const hit = wallTime - gap / SPEED
        const dip = smooth(hit, -0.44, -0.075) * (1 - smooth(hit, 0.016, 0.185))
        const recoil =
          smooth(hit, 0.012, 0.095) * (1 - smooth(hit, 0.095, 0.29))
        const focus = -0.246 * formation + 0.049 * Math.sin(time * 3.4 + 2 * i)
        poll.rotateOnWorldAxis(up, focus * (1 - dip))
        poll.rotateOnWorldAxis(axis, 0.395 * dip - 0.17 * recoil)
        poll.position.y -= 0.052 * dip
        poll.position.z -= 0.053 * recoil

        for (let k = 0; k < 4; k++) {
          const foot = feet[k]
          const { knee, ankle, mark, previous } = foot
          const step = cycle - offsets[k],
            index = Math.floor(step),
            u = step - index
          // The contact centre is between the two claws, 8 cm ahead of the
          // fetlock. Keep it in track space for the entire stance and trail.
          const lateral = ankle.position.x * scale
          if (index !== foot.last) {
            const reach = (k < 2 ? 0.4 : -0.73) * scale
            const px = x + ca * lateral + sa * reach,
              pz = z + ca * reach - sa * lateral - u * stride
            previous.copy(mark)
            mark.set(px, track.height(px, pz), pz, time - (u * stride) / SPEED)
            foot.last = index
            track.stamp(px, pz, yaw, scale)
          }
          const weight = 1 - smooth(u, 0.19, 0.303)
          const load = smooth(u, 0, 0.035) * (1 - smooth(u, 0.14, 0.23))
          from.subVectors(ankle.position, knee.position)
          const dx = mark.x - x,
            dz = mark.z - z
          // Prevent lateral skating during turns. Ignore stale locks after
          // orientation changes or a seek spanning multiple hoof cycles.
          const sx = (ca * dx - sa * dz) / scale - ankle.position.x
          const sz = (sa * dx + ca * dz) / scale - 0.08 - ankle.position.z
          if (Math.abs(sx) + Math.abs(sz) < 0.23) {
            ankle.position.x += sx * weight
            ankle.position.z += sz * weight
          }
          ankle.position.y +=
            weight * ((mark.y - height - 0.039 * load) / scale - 0.001)
          align(knee, ankle)
        }
      }
    },
    dispose() {
      for (const { mixer, bull, skeleton } of animals) {
        mixer.stopAllAction()
        mixer.uncacheRoot(bull)
        skeleton.dispose()
      }
      for (const m of materials) m.dispose()
    },
  }
}
