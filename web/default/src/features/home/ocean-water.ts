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
// Shared world coordinates keep the near-plane meniscus and wave mesh in sync.
export const ocean = /* glsl */ `
uniform float t;
uniform sampler2D grain;
uniform vec3 sun;
uniform float lensDistance;
varying vec3 world;
float swell(vec2 p) {
  return .255*sin(dot(p,vec2(.21,.49))+.88*t)
       + .115*sin(dot(p,vec2(-.58,.29))+1.09*t)
       + .062*sin(dot(p,vec2(.42,1.12))+1.48*t)
       + .028*sin(dot(p,vec2(-1.55,1.94))+1.98*t)
       + .009*sin(dot(p,vec2(3.75,2.41))+2.62*t);
}
`
export const surfaceVertex = /* glsl */ `${ocean}
varying vec2 gradient;
void main(){
  world=position+vec3(cameraPosition.x,0.,cameraPosition.z);
  world.y=swell(world.xz);
  gradient=(vec2(swell(world.xz+vec2(.02,0.)),swell(world.xz+vec2(0.,.02)))-world.y)/.02;
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}`

const light = /* glsl */ `${ocean}
float noiseAt(vec2 p){return texture2D(grain,(p+.5)/256.).r;}
float fractal(vec2 p){
  return noiseAt(p)*.52+noiseAt(p*2.13)*.26+noiseAt(p*4.4)*.14+noiseAt(p*9.)*.08;
}
// Haze brightens toward the sun without clipping individual RGB channels.
vec3 horizonLight(vec3 ray){
  float glow=exp(-3.1*length(ray-sun));
  return mix(vec3(.726,.823,.893),vec3(1.,.958,.866),glow);
}
float cloudNoise(vec2 p){
  vec2 f=fract(p);
  return texture2D(grain,(floor(p)+f*f*(3.-2.*f)+.5)/256.).a;
}
float cloudDensity(vec2 p,int octaves){
  mat2 turn=mat2(1.63,1.24,-1.24,1.63);
  float cover=0.;
  float weight=.48;
  for(int i=0;i<octaves;i++){
    cover+=weight*cloudNoise(p);
    p=turn*p+vec2(2.1,7.3);
    weight*=.535;
  }
  return cover;
}
// Angular projection keeps the cloud banks low along the horizon. Both
// the direct view and the rough water reflection use this same sky.
vec3 daylight(vec3 ray,bool reflection){
  float h=max(0.,ray.y);
  float d=length(ray-sun);
  float scatter=1.-exp(-h*4.1);
  vec3 col=mix(horizonLight(ray),vec3(.052,.424,.776),scatter);
  float halo=.55*exp(-d*3.5)+.44*exp(-d*14.);
  col=mix(col,vec3(1.,.974,.89),halo);
  vec2 uv=vec2(atan(ray.x,-ray.z),asin(clamp(h,0.,1.)));
  vec2 p=uv*vec2(6.,14.)+vec2(12.6+t*.013,4.1);
  p.y+=.42*cloudNoise(p*1.3);
  float field=cloudDensity(p,reflection ? 3 : 6);
  if(reflection) field+=.065; // Mean of the unresolved high frequencies.
  float band=smoothstep(.004,.052,h)*(1.-smoothstep(.064,.211,h));
  float density=field-.728+.216*band;
  float cloud=smoothstep(-.035,.08,density)*smoothstep(.004,.06,h);
  float shade=.7;
  if(!reflection){
    float towardLight=cloudDensity(p+vec2(.075,.13),6);
    shade=clamp(.69+(field-towardLight)*2.8-.9*density,.12,1.);
    float cirrus=cloudDensity(p*vec2(.42,2.3)+vec2(.6,t*.014),6);
    col=mix(col,vec3(.89,.944,.98),.115*smoothstep(.51,.72,cirrus)*smoothstep(.11,.38,h));
  }
  vec3 litCloud=mix(vec3(.52,.647,.765),vec3(.996,.986,.967),shade);
  col=mix(col,litCloud,cloud*(reflection ? .56 : .66+.23*smoothstep(-.2,.4,ray.x)));
  return mix(col,vec3(1.,.995,.952),.62*exp(-d*25.));
}
vec3 sky(vec3 ray){
  float d=length(ray-sun);
  return mix(daylight(ray,false),vec3(1.),1.-smoothstep(.014,.021,d));
}
float contrast(vec3 ray){
  vec2 center=ray.xy-vec2(0.,.39);
  return 1.-.48*smoothstep(.35,1.6,-cameraPosition.y)*exp(-5.*dot(center,center));
}
vec3 water(vec3 ray){
  float depth=max(0.,-cameraPosition.y);
  float up=clamp(ray.y+.48,0.,1.);
  float x=(ray.x-.39)/max(.4,1.35-ray.y)+.02*cameraPosition.x;
  float rays=fractal(vec2(x*19.+t*.19, t*.26+ray.y*.6));
  float glow=exp(-2.3*length(vec2(ray.x-.39,ray.y-.66)));
  vec3 color=mix(vec3(.002,.046,.15),vec3(.0,.49,.64),up*up);
  color+=vec3(.29,.86,.96)*glow*(.72+2.6*max(0.,rays-.38));
  color+=vec3(.1,.52,.65)*up*max(0.,rays-.4);
  return color*exp(-vec3(.12,.087,.063)*depth);
}
`
export const atmosphere = /* glsl */ `${light}
void main(){
  vec3 ray=normalize(world-cameraPosition);
  float side=cameraPosition.y;
  if(abs(side)<1.4){
    vec3 lens=cameraPosition+ray*(lensDistance/(-(mat3(viewMatrix)*ray).z));
    side=lens.y-swell(lens.xz);
  }
  gl_FragColor=vec4(side>0.?sky(ray):water(ray)*contrast(ray),1.);
}`

export const surfaceFragment = /* glsl */ `${light}
uniform sampler2D ripples;
vec2 windSlope(vec2 p){
  return texture2D(ripples,p).rg-vec2(128./255.);
}
vec3 oceanSurface(vec3 ray,float dist,vec2 gradient){
  // Crosswind ripples ride the swell. Short waves travel more slowly.
  vec2 p=world.xz+.23*gradient;
  vec2 longWave=windSlope((p+vec2(.24,.75)*t)/12.);
  vec2 crossWave=windSlope((p+vec2(-.23,.48)*t)/4.1*vec2(-1.,1.));
  vec2 smallWave=windSlope((p+vec2(.13,.29)*t)/1.56);
  vec2 capillary=windSlope((p+vec2(.08,.15)*t)/.51);
  vec2 slope=gradient+.32*longWave+.21*crossWave*vec2(-1.,1.)+.16*smallWave+.095*capillary;
  vec3 n=normalize(vec3(-slope.x,1.,-slope.y));
  vec3 r=reflect(ray,n);
  float facing=clamp(-dot(n,ray),0.,1.);
  float fresnel=.0204+.9796*pow(1.-facing,5.);
  // A tilted facet can reflect another wave rather than the bright horizon.
  float skyView=smoothstep(-.09,.16,r.y);
  float crest=clamp(.36+world.y*.95-dot(n.xz,sun.xz)*.85,0.,1.);
  vec3 body=mix(vec3(.012,.072,.164),vec3(.026,.366,.516),crest);
  vec3 reflected=mix(vec3(.035,.186,.305),daylight(r,true),skyView);
  vec3 color=mix(body*body,reflected*reflected,fresnel);
  // Broaden the sun reflection only where the wind waves become subpixel.
  float spread=.024+.055*smoothstep(9.,70.,dist);
  float d=length(r-sun);
  float glitter=6.*exp(-d*d/(spread*spread))+.23*exp(-d*11.);
  color+=vec3(1.,.945,.77)*glitter*skyView;
  vec3 haze=horizonLight(ray);
  return mix(sqrt(color),haze,1.-exp(-.012*dist));
}
varying vec2 gradient;
void main(){
  vec3 ray=normalize(world-cameraPosition);
  float dist=length(world-cameraPosition);
  vec3 col;
  if(gl_FrontFacing){
    col=oceanSurface(ray,dist,gradient);
  }else{
    vec2 p=world.xz*vec2(.66,1.42);
    vec2 slopes=texture2D(grain,p*.004+vec2(.0009,.002)*t).gb-.5;
    slopes+=.52*(texture2D(grain,p*.013+vec2(-.002,.005)*t).gb-.5);
    slopes+=.26*(texture2D(grain,p*.045+vec2(.002,.011)*t).gb-.5);
    slopes+=.13*(texture2D(grain,p*.11-vec2(.007,.016)*t).gb-.5);
    vec2 slope=gradient+slopes*vec2(.125,.22);
    vec3 n=normalize(vec3(-slope.x,1.,-slope.y));
    float facing=clamp(abs(dot(n,ray)),0.,1.);
    vec3 fog=water(ray);
    float windowLight=smoothstep(.47,.82,facing);
    float beam=exp(-2.7*length(ray.xz-vec2(.36,-.61)));
    col=mix(vec3(.003,.14,.25),vec3(.32,.95,1.),windowLight);
    col+=vec3(.35,.86,.95)*beam*(.1+windowLight);
    col=mix(fog,col,exp(-dist*.115)*(.5+.5*windowLight))*contrast(ray);
  }
  float edge=1.-smoothstep(0.,.055,gl_FragCoord.z);
  gl_FragColor=vec4(mix(col,vec3(.64,.96,1.),.56*edge),1.);
}`

export const bubbleVertex = /* glsl */ `${ocean}
uniform float pixels;
attribute float radius;
varying float alpha;
varying float seed;
void main(){
  seed=position.x*12.;
  float phase=mod(abs(position.y)+t*(.21+radius*13.),14.);
  world=vec3(position.x+.095*sin(t*1.7+seed+phase*2.),(phase-14.)*(position.y<0.?.24:1.),position.z);
  vec4 eye=viewMatrix*vec4(world,1.);
  gl_Position=projectionMatrix*eye;
  gl_PointSize=clamp(radius*pixels/-eye.z,1.,90.);
  alpha=smoothstep(.5,1.,-eye.z)*smoothstep(.0,.25,14.-phase)
        *smoothstep(-.12,.45,-cameraPosition.y)*exp(.12*eye.z);
  if(radius<.005)alpha*=.5;
  if(position.y<0.){
    // Short trail of air entrained behind the waterline.
    alpha*=1.-smoothstep(1.7,3.6,-cameraPosition.y);
  }
}`
export const bubbleFragment = /* glsl */ `
varying float alpha;
varying float seed;
uniform float t;
void main(){
  vec2 p=gl_PointCoord*2.-1.;
  p.y*=1.08+.08*sin(t*4.+seed);
  float r=length(p);
  if(r>1.) discard;
  float shine=exp(-45.*dot(p-vec2(.32,-.6),p-vec2(.32,-.6)));
  float rim=smoothstep(.59,.95,r)*(.79-.39*p.y);
  float bounce=exp(-65.*abs(p.y-.65+.5*p.x*p.x));
  gl_FragColor=vec4(vec3(.66,.94,1.)+shine,alpha*(.065+rim+1.9*shine+.86*bounce));
}`
