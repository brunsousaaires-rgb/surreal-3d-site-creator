import * as T from '../vendor/three.module.min.js';
import { COMMON } from './glsl.js';

// 9. Partículas: poeira, neve e água levantadas por cada propulsor, simuladas na placa de vídeo
const OVER = { transparent: true, depthWrite: false, blending: T.CustomBlending, blendEquation: T.AddEquation, blendSrc: T.SrcAlphaFactor, blendDst: T.OneMinusSrcAlphaFactor, blendSrcAlpha: T.ZeroFactor, blendDstAlpha: T.OneFactor };
export function makeParticles(U, scene, N) {
  const g = new T.InstancedBufferGeometry(), q = new T.PlaneGeometry(2, 2); g.index = q.index; g.attributes.position = q.attributes.position; g.instanceCount = N;
  const at = n => { const a = new T.InstancedBufferAttribute(new Float32Array(N * 4), 4); a.setUsage(T.DynamicDrawUsage); g.setAttribute(n, a); return a; };
  const A = at('aP'), B = at('aV'), C = at('aC'); for (let i = 0; i < N; i++) A.array[i * 4 + 3] = -99;
  const mat = new T.ShaderMaterial({ ...OVER, uniforms: { ...U }, vertexShader: `attribute vec4 aP,aV,aC; uniform float uTime; uniform vec3 uWind; varying vec2 vQ; varying vec4 vC; varying float vK,vA; varying vec3 vP;
void main(){ float age=uTime-aP.w, life=aV.w, f=age/life; vQ=position.xy; vK=aC.w>0.?1.:0.; vC=aC; vP=vec3(0.);vA=0.;
  if(f<0.||f>1.){ gl_Position=vec4(2.,2.,2.,1.); return; }
  float k=vK>.5?1.7:.7; vec3 p=aP.xyz+aV.xyz*(1.-exp(-k*age))/k; p.y-=(vK>.5?.9:5.5)*age*age; p+=uWind*age*vK*.6;
  vP=p; vec4 mv=viewMatrix*vec4(p,1.); float sz=abs(aC.w)*(vK>.5?(.5+2.6*sqrt(f)):1.);
  float r=aP.x*37.+aP.z*11.+age*(fract(aP.z*7.)-.5)*2.; mat2 R=mat2(cos(r),-sin(r),sin(r),cos(r));
  mv.xy+=R*position.xy*sz; vA=(vK>.5?smoothstep(0.,.08,f)*pow(1.-f,1.6):1.-f*f)*smoothstep(.7,3.2,-mv.z); gl_Position=projectionMatrix*mv; }`,
    fragmentShader: COMMON + `varying vec2 vQ; varying vec4 vC; varying float vK,vA; varying vec3 vP; void main(){ float d=length(vQ); if(d>1.) discard;
  float n=texture(uNoise,vQ*.13+vP.xz*.05+vC.w).r; float a=vK>.5?smoothstep(1.,.15,d+(.5-n)*.75)*(.26+n*.5):smoothstep(1.,.5,d)*.95;
  vec3 V=normalize(cameraPosition-vP); float mu=max(dot(-V,uSunDir),0.); float sh=shadowAt(vP,vec3(0.,1.,0.));
  vec3 L=env(vec3(0.,1.,0.),6.)+uSunCol*sh*(.16+.75*pow(mu,5.)+.05*n); vec3 hp=vP-uHeadPos; float hd=length(hp); L+=vec3(1.,.93,.8)*smoothstep(.87,.985,dot(hp/hd,uHeadDir))*uHead*2./(1.+hd*hd*.003);
  vec3 gp=uGlowPos-vP; L+=uGlowCol*.6/(1.+dot(gp,gp)*2.2);
  gl_FragColor=vec4(applyFog(vC.rgb*L,vP),a*vA*uFx[8]); }` });
  const m = new T.Mesh(g, mat); m.frustumCulled = false; m.renderOrder = 5; scene.add(m);
  let h = 0, lo = N, hi = 0;
  return {
    mesh: m,
    emit(x, y, z, vx, vy, vz, life, r, gg, b, size, t) { const i = h * 4; A.array.set([x, y, z, t], i); B.array.set([vx, vy, vz, life], i); C.array.set([r, gg, b, size], i); lo = Math.min(lo, h); hi = Math.max(hi, h + 1); h = (h + 1) % N; },
    flush() { if (hi <= lo) return; for (const a of [A, B, C]) { a.clearUpdateRanges(); a.addUpdateRange(lo * 4, (hi - lo) * 4); a.needsUpdate = true; } lo = N; hi = 0; },
    clear() { for (let i = 0; i < N; i++) A.array[i * 4 + 3] = -99; lo = 0; hi = N; },
  };
}
// Neve caindo (ou poeira no ar, no trecho de terra), esticada pela velocidade
export function makeWeather(U, scene, N) {
  const g = new T.InstancedBufferGeometry(), q = new T.PlaneGeometry(2, 2); g.index = q.index; g.attributes.position = q.attributes.position; g.instanceCount = N;
  const s = new Float32Array(N * 4); for (let i = 0; i < s.length; i++) s[i] = Math.random(); g.setAttribute('aS', new T.InstancedBufferAttribute(s, 4));
  const uCamV = { value: new T.Vector3() }, uDrift = { value: new T.Vector3() };
  const mat = new T.ShaderMaterial({ ...OVER, uniforms: { ...U, uCamV, uDrift }, vertexShader: `attribute vec4 aS; uniform vec3 uCamV,uDrift; uniform float uTime,uBio; varying vec2 vQ; varying float vA; varying vec3 vP;
void main(){ vec3 B=vec3(44.,20.,52.); vec3 p=(fract(aS.xyz+uDrift/B)-.5)*B; p.xz+=vec2(sin(uTime*1.3+aS.w*40.),cos(uTime*1.1+aS.w*30.))*.35;
  float keep=mix(.22,1.,smoothstep(.15,.9,uBio)); vQ=position.xy; vA=step(aS.w,keep);
  mat3 vr=mat3(viewMatrix); vec3 a=vr*p, b=vr*(p-uCamV*.012); vec2 pa=a.xy/-a.z, pb=b.xy/-b.z; vec2 d=pa-pb; float l=length(d);
  vP=p+cameraPosition; float sz=(.012+.03*fract(aS.w*77.))*mix(.7,1.15,uBio); vec2 u=l>1e-5?d/l:vec2(1.,0.); float len=min(l*-a.z,.9);
  if(a.z>-.6||vA<.5){ gl_Position=vec4(2.,2.,2.,1.); return; }
  vA*=smoothstep(26.,12.,length(p))*smoothstep(.6,2.5,-a.z)*mix(1.,.35,sat1(len*1.3)); a.xy+=u*position.x*(sz+len*.5)+vec2(-u.y,u.x)*position.y*sz; gl_Position=projectionMatrix*vec4(a,1.); }`.replace('void main', 'float sat1(float x){return clamp(x,0.,1.);}\nvoid main'),
    fragmentShader: COMMON + `varying vec2 vQ; varying float vA; varying vec3 vP; void main(){ float a=smoothstep(1.,.2,length(vQ)); vec3 V=normalize(cameraPosition-vP); float mu=max(dot(-V,uSunDir),0.);
  vec3 L=env(vec3(0.,1.,0.),6.)*1.2+uSunCol*(.12+.8*pow(mu,4.)); vec3 hp=vP-uHeadPos; float hd=length(hp); L+=vec3(1.,.93,.8)*smoothstep(.87,.985,dot(hp/hd,uHeadDir))*uHead*3./(1.+hd*hd*.004);
  gl_FragColor=vec4(mix(vec3(.62,.38,.2),vec3(.9,.94,1.),smoothstep(.1,.5,uBio))*L,a*vA*.8*uFx[8]); }` });
  const m = new T.Mesh(g, mat); m.frustumCulled = false; m.renderOrder = 6; scene.add(m);
  return { mesh: m, uCamV, uDrift };
}
