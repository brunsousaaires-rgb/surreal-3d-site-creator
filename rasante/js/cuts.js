import * as T from '../vendor/three.module.min.js';
import { COMMON } from './glsl.js';
import { isGone } from './world.js';

// Marcas da pancada: a abertura do machado no tronco, a rachadura na pedra e o clarão curto no ponto do golpe.
// A casca deixa de ser desenhada dentro da abertura (CUTS, em props.js) e a madeira de dentro é uma malha côncava, posta no lugar.
const MAX = 10;
export const CUTS = /* glsl */`
uniform vec4 uCutA[${MAX}], uCutB[${MAX}]; uniform int uCutN; uniform vec4 uChip[4], uPop;
float ragged(float t,float s){ return 1.+.15*sin(t*3.+s)+.12*sin(t*7.+s*2.3)+.07*sin(t*13.+s*5.); }
float cutAt(vec3 P){ float e=9.; for(int i=0;i<uCutN;i++){ vec4 A=uCutA[i], B=uCutB[i]; float y=(P.y-A.y)/B.z; if(abs(y)>2.) continue; vec2 d=P.xz-A.xz; if(dot(d,d)>B.x*B.x*3.) continue; float a=atan(d.x,d.y)-A.w; a=mod(a+PI,2.*PI)-PI; float x=a*B.x/B.y; e=min(e,length(vec2(x,y))/ragged(atan(y,x),A.w*9.)); } return e; }
vec3 popped(vec3 P,vec3 a){ if(uPop.w<.01) return vec3(0.); vec3 d=P-uPop.xyz; return vec3(1.,.74,.42)*uPop.w*exp(-dot(d,d)*7.)*(.12+a); }`;
// miolo do tronco à altura y (sem escala): [y, raio, x, z]. As curvas são as de flora.js
const CORE = { tree: [[0, .285, 0, 0], [1, .225, .12, .07], [1.75, .2, .05, .15], [2.55, .175, -.15, .2]], mata: [[0, .405, 0, .03], [.9, .325, .155, .09], [1.44, .31, .15, .12], [2.33, .29, .1, .17], [3.2, .28, .07, .21]], pine: [[0, .25, 0, 0], [1.2, .2, .03, .02], [4, .145, -.02, .02]], palm: [[0, .22, 0, 0], [1.8, .165, .1, .03], [4.3, .14, .3, .06]] };
function core(o, y) { const L = CORE[o.t], h = (y - o.y) / (o.sc * o.sy); let i = 0; while (i < L.length - 2 && h > L[i + 1][0]) i++; const a = L[i], b = L[i + 1], k = Math.max(0, Math.min(1, (h - a[0]) / (b[0] - a[0]))), m = j => a[j] + (b[j] - a[j]) * k, c = Math.cos(o.r), s = Math.sin(o.r), x = m(2), z = m(3); return [o.x + (c * x + s * z) * o.sc, o.z + (c * z - s * x) * o.sc, m(1) * o.sc]; }

export function makeCuts(U, scene) {
  const uni = { uCutA: { value: Array.from({ length: MAX }, () => new T.Vector4()) }, uCutB: { value: Array.from({ length: MAX }, () => new T.Vector4()) }, uCutN: { value: 0 }, uChip: { value: Array.from({ length: 4 }, () => new T.Vector4()) }, uPop: { value: new T.Vector4() } }, cuts = [], chips = [];
  // disco em anéis: rho e ângulo; a forma final sai no vértice
  const N = 7, M = 28, g = new T.InstancedBufferGeometry(), p = [0, 0, 0], idx = []; for (let i = 1; i <= N; i++) for (let j = 0; j < M; j++) p.push(i / N, j / M * 6.28318, 0); for (let j = 0; j < M; j++) idx.push(0, 1 + (j + 1) % M, 1 + j); for (let i = 1; i < N; i++) for (let j = 0; j < M; j++) { const a = 1 + (i - 1) * M + j, b = 1 + (i - 1) * M + (j + 1) % M; idx.push(a, b, a + M, b, b + M, a + M); }
  g.setIndex(idx); g.setAttribute('position', new T.Float32BufferAttribute(p, 3)); const A = new T.InstancedBufferAttribute(new Float32Array(MAX * 4), 4), B = new T.InstancedBufferAttribute(new Float32Array(MAX * 4), 4); g.setAttribute('iA', A); g.setAttribute('iB', B); g.instanceCount = 0;
  const mesh = new T.Mesh(g, new T.ShaderMaterial({ side: T.DoubleSide, uniforms: { ...U, ...uni }, vertexShader: '#define VERT\n' + COMMON + CUTS + `attribute vec4 iA,iB; varying vec3 vP,vQ; varying vec2 vD;
void main(){ float r=position.x, t=position.y; vec2 e=vec2(cos(t),sin(t))*r; float k=mix(1.,ragged(t,iA.w*9.)*1.04,smoothstep(.55,1.,r)), x=e.x*k*iB.y, y=e.y*k*iB.z, a=iA.w+x/iB.x;
  float v=1.-abs(e.y+.12), d=iB.w*pow(max(0.,1.-r*r),.62)*(.60+.40*v)*(.92+.10*sin(e.y*11.+iA.w*5.)+.05*sin(e.x*7.+e.y*4.)); // entalhe em V, com os degraus das machadadas
  vec2 n=vec2(sin(iA.w),cos(iA.w)), s=vec2(cos(iA.w),-sin(iA.w)); float R=iB.x*1.09; vec2 q=iA.xz+(vec2(sin(a),cos(a))*R)-n*d; vP=vec3(q.x,iA.y+y,q.y); vQ=vec3(x,y,d); vD=vec2(r,d/iB.w); gl_Position=projectionMatrix*viewMatrix*vec4(vP,1.); }`,
    fragmentShader: COMMON + CUTS + `varying vec3 vP,vQ; varying vec2 vD;
void main(){ vec3 N=normalize(cross(dFdx(vP),dFdy(vP))), V=normalize(cameraPosition-vP); if(dot(N,V)<0.) N=-N; vec4 g=texture(uNoise,vec2(vQ.x*5.5+vQ.z*4.,vQ.y*.42)), h=texture(uNoise,vec2(vQ.x*17.,vQ.y*1.1+.4)); float top=abs(N.y);
  vec3 a=mix(vec3(.62,.385,.175),vec3(.86,.64,.375),smoothstep(.28,.72,g.r*.6+h.a*.4)); a*=.80+.34*h.r; // veio da madeira
  float ring=sin((vQ.z*62.+g.r*4.)); a=mix(a,mix(vec3(.60,.36,.16),vec3(.86,.65,.40),.5+.5*ring),smoothstep(.45,.9,top)*.7); // anéis onde o corte atravessa a fibra
  a=mix(a,vec3(.20,.105,.05),smoothstep(.86,.99,vD.x)*.85); a=mix(a,vec3(.42,.24,.11),smoothstep(.70,.86,vD.x)*.6);
  N=normalize(N+(vec3(h.r,g.a,h.a)-.5)*.5*uFx[1]); a=mix(vec3(.8),a,uFx[0]); float ao=mix(1.,.5,smoothstep(0.,1.,vD.y)*(.5+.5*smoothstep(.2,-.4,N.y))), sh=shadowAt(vP+V*.05,N);
  vec3 c=lit(vP,N,V,a,.72,0.,ao,sh,.25*uFx[0],a*vec3(1.1,.8,.5))+popped(vP,a); gl_FragColor=vec4(applyFog(c,vP),1.); }` })); mesh.frustumCulled = false; mesh.visible = false; mesh.renderOrder = 1; scene.add(mesh);
  function sync() { for (let i = cuts.length - 1; i >= 0; i--) if (isGone(cuts[i].o)) cuts.splice(i, 1); cuts.forEach((c, i) => { uni.uCutA.value[i].set(c.x, c.y, c.z, c.a); uni.uCutB.value[i].set(c.R, c.w, c.h, c.d); uni.uCutA.value[i].toArray(A.array, i * 4); uni.uCutB.value[i].toArray(B.array, i * 4); }); uni.uCutN.value = g.instanceCount = cuts.length; mesh.visible = cuts.length > 0; A.needsUpdate = B.needsUpdate = true; }
  return {
    uni, mesh, sync, list: cuts,
    // pow: força do golpe. No mesmo lugar o corte abre e afunda; mais ao lado nasce outro
    tree(o, x, y, z, pow) {
      if (!CORE[o.t] || o.sc < .5) return null; const [cx, cz, R] = core(o, y), a = Math.atan2(x - cx, z - cz), k = Math.min(1.6, .55 + pow * .22);
      let c = cuts.find(q => q.o === o && Math.abs(((q.a - a) % 6.2832 + 9.4248) % 6.2832 - 3.1416) * R < q.w + .09 && Math.abs(q.y - y) < q.h + .10); if (!c) { c = { o, x: cx, z: cz, y, a, R, w: .085, h: .075, d: .035 }; cuts.push(c); if (cuts.length > MAX) cuts.shift(); }
      c.w = Math.min(R * .92, c.w + .045 * k); c.h = Math.min(.36 * o.sc, c.h + .040 * k); c.d = Math.min(R * .95, c.d + .055 * k); c.y += (y - c.y) * .2; sync(); return c;
    },
    rock(o, x, y, z, pow) { let c = chips.find(q => q.o === o && Math.hypot(q.x - x, q.y - y, q.z - z) < .3); if (!c) { c = { o, x, y, z, s: .10 }; chips.push(c); if (chips.length > 4) chips.shift(); } c.s = Math.min(.5 * o.sc, c.s + .035 + pow * .012); uni.uChip.value.forEach((v, i) => { const q = chips[i]; q && !isGone(q.o) ? v.set(q.x, q.y, q.z, q.s) : v.set(0, 0, 0, 0); }); },
    pop(x, y, z, k = 1) { uni.uPop.value.set(x, y, z, 1.5 * k); },
    step(dt) { const v = uni.uPop.value; v.w = v.w > .02 ? v.w * Math.exp(-17 * dt) : 0; },
    reset() { cuts.length = chips.length = 0; for (const v of uni.uChip.value) v.set(0, 0, 0, 0); sync(); },
  };
}
