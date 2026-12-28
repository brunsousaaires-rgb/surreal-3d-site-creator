import * as T from '../vendor/three.module.min.js';
import { COMMON } from './glsl.js';
import { CH, AHEAD, BEHIND } from './terrain.js';
import { TR, hash, heightAt, groundAt, row, rel, roadX, roadSlope, biome, lakeMask, nearestLake, noise, clamp, mix, smooth, forkAt, forkW, tunnelOf, inTunnel, gapAt, KICK, itemsIn, itemY } from './world.js';
import { ADD } from './skimodel.js';

// Vegetação, pedras, estacas, células de energia, faixas de turbo e pórticos.
class Geo {
  constructor() { this.p = []; this.n = []; this.c = []; this.u = []; this.m = []; this.i = []; }
  v(p, n, c, u, m) { this.p.push(...p); this.n.push(...n); this.c.push(...c); this.u.push(...u); this.m.push(...m); return this.p.length / 3 - 1; }
  tri(a, b, c) { this.i.push(a, b, c); }
  done() { const g = new T.BufferGeometry(); g.setIndex(this.i); for (const [k, a, n] of [['position', this.p, 3], ['normal', this.n, 3], ['color', this.c, 3], ['aUv', this.u, 2], ['aMat', this.m, 3]]) g.setAttribute(k, new T.Float32BufferAttribute(a, n)); return g; }
}
// aMat = rugosidade, oclusão própria, translucidez | aUv.x < 0 = sólido (sem recorte de folha)
const SOLID = [-1, 0];
const norm = v => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
function trunk(g, pts, col, seg = 7) {
  let prev = null;
  pts.forEach(([x, y, z, r]) => { const row = []; for (let j = 0; j <= seg; j++) { const a = j / seg * 6.283, c = Math.cos(a), s = Math.sin(a); row.push(g.v([x + c * r, y, z + s * r], [c, .1, s], col, SOLID, [.95, clamp(.45 + y * .12, 0, 1), 0])); }
    if (prev) for (let j = 0; j < seg; j++) { g.tri(prev[j], row[j], prev[j + 1]); g.tri(prev[j + 1], row[j], row[j + 1]); } prev = row; });
}
function blob(g, cx, cy, cz, rx, ry, rz, det, sd, col, mat, rough = .3) {
  const s = new T.IcosahedronGeometry(1, det), P = s.attributes.position, tmp = new T.BufferGeometry(), arr = [];
  for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i), z = P.getZ(i), d = 1 + (noise(x * 1.7 + sd, y * 1.7 + z * 2.3 + sd) - .5) * rough * 2 + (noise(x * 4 + sd, y * 4 + z * 5) - .5) * rough * .6; arr.push(x * d * rx, y * d * ry, z * d * rz); }
  tmp.setAttribute('position', new T.Float32BufferAttribute(arr, 3)); tmp.computeVertexNormals(); const N = tmp.attributes.normal;
  for (let i = 0; i < P.count; i += 3) { const k = [0, 1, 2].map(j => { const q = (i + j) * 3, y = arr[q + 1]; const sm = norm([arr[q] / rx, y / ry, arr[q + 2] / rz]); const f = [N.getX(i + j), N.getY(i + j), N.getZ(i + j)]; const n = norm([sm[0] + f[0] * .8, sm[1] + f[1] * .8, sm[2] + f[2] * .8]); return g.v([cx + arr[q], cy + y, cz + arr[q + 2]], n, col, SOLID, [mat[0], mix(.35, 1, clamp((y / ry + 1) * .7, 0, 1)), mat[2]]); }); g.tri(...k); }
}
function pineNear(T0 = 9, nb = 7, fine = true) {
  const g = new Geo(), H = 9.6; trunk(g, [[0, -.6, 0, .24], [0, 3, 0, .17], [0, H * .97, 0, .03]], [.085, .05, .035]);
  for (let t = 0; t < T0; t++) {
    const f = t / (T0 - 1), y = 1.25 + (H - 1.7) * Math.pow(f, .92), L = mix(2.75, .42, Math.pow(f, .85)), n = f > .8 ? Math.min(nb, 5) : nb;
    for (let b = 0; b < n; b++) {
      const a = (b + t * .5) / n * 6.283 + (hash(t, b) - .5) * .5, l = L * (.82 + .36 * hash(b, t + 9)), dr = mix(.42, -.15, f) + (hash(t * 3, b) - .5) * .2, w = l * (fine ? .47 : .56), c = Math.cos(a), s = Math.sin(a), px = -s, pz = c;
      const cb = [.026, .062, .036], ct = [.075, .14, .07];
      const row = (k, yy, ao) => { const r = l * k, h = y + yy, m = [.85, ao, .55], col = [0, 1, 2].map(i => mix(cb[i], ct[i], k)), nn = norm([c * .55, .85, s * .55]);
        return [g.v([c * r + px * w, h - .12 * l * k, s * r + pz * w], norm([nn[0] + px * .5, nn[1], nn[2] + pz * .5]), col, [0, k], m), g.v([c * r, h + .1 * l * k, s * r], nn, col, [1 / 6, k], m), g.v([c * r - px * w, h - .12 * l * k, s * r - pz * w], norm([nn[0] - px * .5, nn[1], nn[2] - pz * .5]), col, [1 / 3, k], m)]; };
      const A = row(0, 0, .22), B = row(.55, -dr * l * .3, .62), C = row(1, -dr * l * .95, 1);
      for (const [p, q] of fine ? [[A, B], [B, C]] : [[A, C]]) for (let i = 0; i < 2; i++) { g.tri(p[i], q[i], p[i + 1]); g.tri(p[i + 1], q[i], q[i + 1]); }
    }
  }
  return g.done();
}
function pineFar() {
  const g = new Geo(), H = 9.6; trunk(g, [[0, -.6, 0, .22], [0, 2, 0, .18]], [.085, .05, .035], 4);
  for (let t = 0; t < 5; t++) { const f = t / 4, y = 1.0 + (H - 2.6) * f, r = mix(2.5, .75, f), h = mix(2.8, 2.1, f), n = 10, top = g.v([0, y + h, 0], [0, 1, 0], [.05, .10, .055], SOLID, [.9, .7, .4]); let pr = null, f0 = null;
    for (let j = 0; j < n; j++) { const a = j / n * 6.283 + t, k = j % 2 ? .66 : 1; const q = g.v([Math.cos(a) * r * k, y + (j % 2 ? .35 : -.12), Math.sin(a) * r * k], norm([Math.cos(a), .75, Math.sin(a)]), j % 2 ? [.022, .052, .03] : [.06, .115, .06], SOLID, [.9, j % 2 ? .35 : .95, .4]); if (pr !== null) g.tri(top, q, pr); else f0 = q; pr = q; } g.tri(top, f0, pr); }
  return g.done();
}
const LEAF = [[.33, .235, .055], [.22, .20, .05]];
function treeNear(nq = 11, size = .98) { // árvore de cerrado: tronco torto, copa em guarda-chuva
  const g = new Geo(), bark = [.13, .075, .045]; trunk(g, [[0, -.6, 0, .34], [.15, 1.2, .1, .24], [-.15, 2.5, .2, .19]], bark, 8);
  const top = [-.15, 2.5, .2], puffs = [];
  for (let b = 0; b < 6; b++) { const a = b / 6 * 6.283 + hash(b, 3), r = 1.5 + hash(b, 4) * 1.5, e = [top[0] + Math.cos(a) * r, 4.2 + hash(b, 5) * 1.1, top[2] + Math.sin(a) * r]; const mid = [mix(top[0], e[0], .55), mix(top[1], e[1], .35), mix(top[2], e[2], .55)]; trunk(g, [[...top, .15], [...mid, .1], [...e, .04]], bark, 5); puffs.push(e); }
  puffs.push([-.1, 5.4, .1]);
  puffs.forEach((e, k) => { for (let i = 0; i < nq; i++) { const u = hash(i, k * 7) * 2 - 1, a = hash(i, k * 7 + 1) * 6.283, q = Math.sqrt(1 - u * u), d = [q * Math.cos(a), u * .55, q * Math.sin(a)], c = [e[0] + d[0] * 1.05, e[1] + d[1] * .95, e[2] + d[2] * 1.05];
    const ax = hash(i, k * 7 + 2) * 6.283, ti = (hash(i, k * 7 + 3) - .5) * 1.2, R = [Math.cos(ax), 0, Math.sin(ax)], U2 = [-Math.sin(ax) * Math.sin(ti), Math.cos(ti), Math.cos(ax) * Math.sin(ti)], w = size; const n = norm([d[0], d[1] + .45, d[2]]), col = LEAF[0].map((x, j) => mix(LEAF[1][j], x, hash(i, k))), m = [.8, clamp(.55 + d[1] * .9, .25, 1), .9];
    const v = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => g.v([0, 1, 2].map(j => c[j] + R[j] * x * w + U2[j] * y * w), n, col, [(x < 0 ? .335 : .665), y < 0 ? 0 : 1], m)); g.tri(v[0], v[1], v[2]); g.tri(v[0], v[2], v[3]); } });
  return g.done();
}
function treeFar() { const g = new Geo(); trunk(g, [[0, -.6, 0, .32], [-.1, 3.6, .1, .15]], [.13, .075, .045], 5); for (const [x, y, z, r] of [[0, 4.9, 0, 2.5]]) blob(g, x, y, z, r, r * .46, r, 1, x + 3, [.26, .205, .05], [.85, 1, .5], .35); return g.done(); }
function cactus(seg = 14) { const g = new Geo();
  const arm = (pts, r) => { let prev = null; const n = pts.length; pts.forEach((p, i) => { const e = i === 0 ? 1 : i === n - 1 ? .25 : i === n - 2 ? .8 : 1; const row = []; for (let j = 0; j <= seg; j++) { const a = j / seg * 6.283, rr = r * e * (j % 2 ? .78 : 1.06), c = Math.cos(a), s = Math.sin(a); row.push(g.v([p[0] + c * rr, p[1], p[2] + s * rr], [c, i === n - 1 ? .8 : .1, s], j % 2 ? [.045, .085, .04] : [.12, .18, .075], SOLID, [.7, j % 2 ? .5 : 1, .25])); } if (prev) for (let j = 0; j < seg; j++) { g.tri(prev[j], row[j], prev[j + 1]); g.tri(prev[j + 1], row[j], row[j + 1]); } prev = row; }); };
  arm([[0, -.5, 0], [0, 1.5, 0], [.03, 3.4, 0], [.04, 4.5, 0], [.04, 4.75, 0]], .27);
  for (const [a, y, h] of [[.4, 1.5, 1.9], [2.6, 2.1, 1.7], [4.3, 1.2, 1.5]]) { const c = Math.cos(a), s = Math.sin(a); arm([[c * .1, y, s * .1], [c * .5, y + .12, s * .5], [c * .72, y + .5, s * .72], [c * .74, y + h, s * .74], [c * .74, y + h + .2, s * .74]], .17); }
  return g.done(); }
function rock(det) { const g = new Geo(); blob(g, 0, .28, 0, 1, .82, .9, det, 5.3, [1, 1, 1], [.88, 1, 0], .42); return g.done(); }
function grass() { const g = new Geo(); for (let i = 0; i < 3; i++) { const a = i * 1.047, c = Math.cos(a) * .75, s = Math.sin(a) * .75, m0 = [.9, .3, .7], m1 = [.9, 1, .7]; const v = [[-1, 0], [1, 0], [1, 1], [-1, 1]].map(([x, y]) => g.v([c * x, y * 1.05 - .08, s * x], norm([s * .3, 1, -c * .3]), y ? [.52, .37, .14] : [.2, .12, .045], [x < 0 ? .67 : 1, y], y ? m1 : m0)); g.tri(v[0], v[1], v[2]); g.tri(v[0], v[2], v[3]); } return g.done(); }
function pole() { const g = new Geo(); trunk(g, [[0, -.5, 0, .045], [0, 1.25, 0, .04]], [.75, .74, .72], 6); trunk(g, [[0, 1.25, 0, .046], [0, 1.7, 0, .045]], [.9, .16, .015], 6); trunk(g, [[0, 1.7, 0, .046], [0, 1.9, 0, .04], [0, 1.92, 0, .001]], [.75, .74, .72], 6); return g.done(); }

const INST = `attribute float aVar; attribute vec3 color; attribute vec2 aUv; attribute vec3 aMat; uniform float uTime;
vec3 sway(vec3 p,mat4 im,float v){ float k=aMat.z*p.y*p.y*.0016; p.x+=sin(uTime*1.7+im[3].x+p.y*.4+v*6.)*k; p.z+=cos(uTime*1.3+im[3].z+v*3.)*k*.8; return p; }`;

export function makeProps(U, scene, shadowScene, atlas) {
  const mat = new T.ShaderMaterial({
    side: T.DoubleSide, uniforms: { ...U, uAtlas: { value: atlas } },
    vertexShader: INST + `varying vec3 vP,vN,vC,vM; varying vec2 vT; varying float vVar;
void main(){ vec3 p=sway(position,instanceMatrix,aVar); vC=color; vM=aMat; vT=aUv; vVar=aVar; vec4 l=instanceMatrix*vec4(p,1.); vP=(modelMatrix*l).xyz; vN=mat3(instanceMatrix)*normal; gl_Position=projectionMatrix*modelViewMatrix*l; }`,
    fragmentShader: COMMON + /* glsl */`uniform sampler2D uAtlas; uniform float uKind; varying vec3 vP,vN,vC,vM; varying vec2 vT; varying float vVar;
void main(){
  bool card=vT.x>-.5; if(card&&texture(uAtlas,vT).a<.36) discard;
  vec3 N=normalize(vN), V=normalize(cameraPosition-vP); if(!card&&dot(N,V)<0.) N=-N;
  float bio=bioAt(-vP.z); vec3 a=vC; float ro=vM.x, tr=vM.z;
  vec4 n=texture(uNoise,vec2(vP.x+vP.y*.6,vP.z-vP.y*.7)*.23+vVar), n2=texture(uNoise,vec2(vP.x-vP.z,vP.y)*.7);
  if(vC.r>.99){ // pedra
    float str=texture(uNoise,vec2(vVar,vP.y*.22+n.r*.1)).r;
    a=mix(mix(vec3(.26,.10,.055),vec3(.52,.27,.15),str),mix(vec3(.10,.11,.13),vec3(.27,.28,.30),str),bio)*(.55+.8*n2.a)*(.5+.5*n.b);
    N=normalize(N+vec3(n.r-.5,n2.r-.5,n.a-.5)*1.1*uFx[1]);
  } else if(tr>.5){ a*=.65+.75*vVar; a=mix(a,a*vec3(1.5,1.05,.5),(1.-bio)*step(.6,vVar)*.6); a*=.7+.6*n2.r; }
  else a*=.75+.5*n2.a;
  float sn=smoothstep(.0,.35,bio*1.7-.35+(n.r-.5)*.6)*smoothstep(card?.35:.28,card?.75:.72,N.y+(n2.r-.5)*(card?.9:.5)+(vVar-.5)*.2);
  if(card&&vT.x<.34) sn*=smoothstep(.1,.5,vT.y+.12);
  a=mix(a,vec3(.84,.88,.95),sn*.92); ro=mix(ro,.75,sn);
  a=mix(vec3(.80,.80,.79),a,uFx[0]);
  float sh=shadowAt(vP,N);
  vec3 c=lit(vP,N,V,a,ro,0.,vM.y,sh,max(tr,sn*.8)*uFx[0],mix(mix(a,vec3(.5,.3,.05),.35),vec3(.62,.8,1.)*a,sn));
  gl_FragColor=vec4(applyFog(c,vP),1.);
}` });
  const dep = new T.ShaderMaterial({ side: T.DoubleSide, colorWrite: false, uniforms: { uTime: U.uTime, uAtlas: { value: atlas } }, vertexShader: INST + 'varying vec2 vT; void main(){ vT=aUv; gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(sway(position,instanceMatrix,aVar),1.); }', fragmentShader: 'uniform sampler2D uAtlas; varying vec2 vT; void main(){ if(vT.x>-.5&&texture2D(uAtlas,vT).a<.36) discard; gl_FragColor=vec4(1.); }' });
  const kinds = {};
  const def = (k, geo, cap, cast = null) => {
    const m = new T.InstancedMesh(geo, mat, cap); m.frustumCulled = false; m.count = 0; const v = new T.InstancedBufferAttribute(new Float32Array(cap), 1); geo.setAttribute('aVar', v); scene.add(m);
    let d = null; if (cast) { const cg = cast === geo ? geo : cast.clone(); cg.setAttribute('aVar', v); d = new T.InstancedMesh(cg, dep, cap); d.instanceMatrix = m.instanceMatrix; d.frustumCulled = false; d.count = 0; shadowScene.add(d); }
    kinds[k] = { m, d, v, cap, n: 0 };
  };
  const pf = pineFar(), tf = treeFar(), cf = cactus(6), r1 = rock(1); // a sombra usa sempre a versão leve
  def('pine', pineNear(), 170, pf); def('pineM', pineNear(8, 6, false), 260, pf); def('pineF', pf, 760); def('tree', treeNear(), 120, tf); def('treeM', treeNear(5, 1.35), 160, tf); def('treeF', tf, 420); def('cactus', cactus(), 60, cf); def('cactusF', cf, 160); def('rock', rock(2), 90, r1); def('rockF', r1, 420); def('grass', grass(), 620); def('pole', pole(), 120);

  const cache = new Map(); let density = 1;
  function chunk(c) {
    if (cache.has(c)) return cache.get(c);
    const L = [], s0 = c * CH; let q = 0; const R = () => hash(c * 131 + (q++), 91);
    const put = (t, s, u, sc, ao, sy = 1) => {
      const r = row(s); if (r.gd >= -1 && r.gd !== -1) return; if (r.w && Math.abs(rel(s, u)) < (t === 'pole' ? 10 : t === 'grass' ? 9 : 14.5)) return;
      const y = heightAt(s, u); if (r.m > .05 && t !== 'pole' && Math.abs(heightAt(s, u + 2) - y) > 2.2) return; if (lakeMask(s, u) > .25) return; L.push({ t, x: roadX(s) + u, y: y - .12 * sc, s, sc, sy, r: R() * 6.283, v: R(), ao, u }); };
    const cl = smooth(.36, .62, noise(c * .43, 3.7)); // bosques e clareiras
    const nT = Math.round((10 + 46 * cl) * density);
    for (let i = 0; i < nT; i++) {
      const s = s0 + R() * CH, sd = R() < .5 ? -1 : 1, u = sd * (13.5 + Math.pow(R(), 1.7) * 135), b = biome(s) + (R() - .5) * .5, k = R();
      if (b > .3) put('pine', s, u, .75 + R() * .75, 2.7, .9 + R() * .3);
      else if (k < .62) put('tree', s, u, .8 + R() * .65, 3.1);
      else if (k < .8) put('cactus', s, u, .75 + R() * .6, .9);
      else put('rock', s, u, .5 + R() * 1.1, 1.2, 2.1 + R()); // cupinzeiro
    }
    for (let i = 0; i < 9; i++) { const s = s0 + R() * CH, sd = R() < .5 ? -1 : 1, big = R(); put('rock', s, sd * (11.5 + R() * R() * 60), .25 + big * big * 1.9, .9, .6 + R() * .5); }
    const nG = Math.round((c < 0 ? 0 : 95) * density);
    for (let i = 0; i < nG; i++) { const s = s0 + R() * CH, sd = R() < .5 ? -1 : 1; if (R() < biome(s) * .75) continue; put('grass', s, sd * (8.6 + R() * R() * 26), .5 + R() * .75, 0); }
    for (let i = 0; i < 2; i++) { const s = s0 + i * CH / 2 + 3, w = forkW(s); for (const c of w > 12 ? [-w, w] : [0]) for (const sd of [-1, 1]) if ((!w || w > 12 || sd) && !inTunnel(s, c || 1)) put('pole', s, c + sd * (10.4 + (w && w <= 12 ? w : 0)), 1, 0); }
    cache.set(c, L); if (cache.size > 40) for (const k of cache.keys()) if (Math.abs(k - c) > 18) cache.delete(k);
    return L;
  }
  // mapa de oclusão visto de cima
  const aoCap = 700, aoG = new T.InstancedBufferGeometry(); { const p = new T.PlaneGeometry(2, 2); aoG.index = p.index; aoG.attributes.position = p.attributes.position; }
  const aoA = new T.InstancedBufferAttribute(new Float32Array(aoCap * 4), 4); aoG.setAttribute('aI', aoA);
  const aoMat = new T.ShaderMaterial({ depthTest: false, depthWrite: false, transparent: true, blending: T.CustomBlending, blendEquation: T.AddEquation, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcColorFactor, uniforms: { uAoWin: U.uAoWin, uRel: { value: new T.Vector2() } }, vertexShader: 'attribute vec4 aI; uniform vec4 uAoWin; varying vec2 q; varying float a; void main(){ q=position.xy; a=aI.w; gl_Position=vec4((aI.xy+position.xy*aI.z)/uAoWin.zw*2.,0.,1.); }', fragmentShader: 'varying vec2 q; varying float a; void main(){ float d=1.-min(1.,length(q)); gl_FragColor=vec4(vec3(a*d*d*(3.-2.*d)),1.); }' });
  const aoMesh = new T.Mesh(aoG, aoMat); aoMesh.frustumCulled = false;
  const aoRT = new T.WebGLRenderTarget(512, 512, { depthBuffer: false }); U.uAoMap.value = aoRT.texture;

  const e = new Float32Array(16); e[15] = 1;
  let rocks = [];
  function push(k, o, base, y = o.y) {
    const K = kinds[k]; if (K.n >= K.cap) return;
    const c = Math.cos(o.r) * o.sc, s = Math.sin(o.r) * o.sc; e[0] = c; e[2] = -s; e[5] = o.sc * o.sy; e[8] = s; e[10] = c; e[12] = o.x; e[13] = y; e[14] = base - o.s;
    K.m.instanceMatrix.array.set(e, K.n * 16); K.v.array[K.n] = o.v; K.n++;
  }
  let near = 1;
  function fill(s, renderer) {
    const c0 = Math.floor(s / CH), base = c0 * CH; for (const k in kinds) kinds[k].n = 0; let na = 0; rocks = [];
    const cx = roadX(s + 70); U.uAoWin.value.set(cx, -(base + 84), 208, 208);
    for (let c = c0 - BEHIND; c <= c0 + AHEAD; c++) for (const o of chunk(c)) {
      const d = c - c0;
      if (o.t === 'grass') { if (d < 4) push('grass', o, base); continue; }
      if (o.t === 'pole') { if (d < 9) push('pole', o, base); continue; }
      const au = Math.abs(o.u); if (d < 0 && au > 60) continue;
      if (o.t === 'pine' || o.t === 'tree') push(d <= near && au < 62 ? o.t : d < 4 + near && au < 120 ? o.t + 'M' : o.t + 'F', o, base);
      else if (o.t === 'rock') push(d < 2 && au < 40 && o.sc > .55 ? 'rock' : 'rockF', o, base); else push(d < 2 ? o.t : o.t + 'F', o, base);
      if (o.ao && d < 4 && na < aoCap) aoA.array.set([o.x - cx, (base + 84) - o.s, o.ao * o.sc * 1.25, .85], na++ * 4);
    }
    for (const it of itemsIn(s - 50, s + 620)) if (it.t === 'rock' && lakeMask(it.s, it.u) < .2) {
      const o = { x: roadX(it.s) + it.u, y: heightAt(it.s, it.u) - .15, s: it.s, sc: it.r, sy: .95, r: it.id, v: hash(it.id, 2) }; push(it.s - s < 160 ? 'rock' : 'rockF', o, base); rocks.push(it);
      if (it.s - base < 180 && na < aoCap) aoA.array.set([o.x - cx, (base + 84) - o.s, it.r * 2, .9], na++ * 4);
    }
    for (const k in kinds) { const K = kinds[k]; K.m.count = K.n; K.m.position.z = -base; for (const [a, z] of [[K.m.instanceMatrix, 16], [K.v, 1]]) { a.clearUpdateRanges(); if (K.n) { a.addUpdateRange(0, K.n * z); a.needsUpdate = true; } } K.m.visible = K.n > 0; if (K.d) K.d.visible = K.n > 0; if (K.d) { K.d.count = K.n; K.d.position.z = -base; } }
    aoG.instanceCount = na; aoA.needsUpdate = true;
    const cc = new T.Color(); renderer.getClearColor(cc); const ca = renderer.getClearAlpha(); renderer.setClearColor(0, 1); renderer.setRenderTarget(aoRT); renderer.clear(); renderer.render(aoMesh, cam0); renderer.setRenderTarget(null); renderer.setClearColor(cc, ca);
  }
  const cam0 = new T.Camera();

  // células, faixas de turbo e pórticos
  const orbMat = new T.ShaderMaterial({ uniforms: { ...U }, vertexShader: 'varying vec3 vN,vV; void main(){ vec4 mv=modelViewMatrix*instanceMatrix*vec4(position,1.); vN=normalize(mat3(modelViewMatrix)*mat3(instanceMatrix)*normal); vV=normalize(-mv.xyz); gl_Position=projectionMatrix*mv; }', fragmentShader: 'uniform float uTime; varying vec3 vN,vV; void main(){ float f=dot(normalize(vN),normalize(vV)); vec3 c=mix(vec3(2.6,.62,.05),vec3(3.4,1.9,.7),smoothstep(.45,.95,f)); gl_FragColor=vec4(c,1.); }' });
  const orbs = new T.InstancedMesh(new T.OctahedronGeometry(.36, 0), orbMat, 90); orbs.frustumCulled = false; scene.add(orbs);
  const padG = new T.PlaneGeometry(4.4, 9, 6, 12).rotateX(-Math.PI / 2);
  const padMat = new T.ShaderMaterial({ ...ADD, uniforms: { ...U }, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8, vertexShader: 'varying vec2 vU; void main(){ vU=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: 'uniform float uTime; varying vec2 vU; void main(){ vec2 p=vU*2.-1.; float q=fract(p.y*1.9-abs(p.x)*.75-uTime*1.8); float a=smoothstep(.42,.5,q)*smoothstep(1.,.9,q)*smoothstep(1.,.86,abs(p.x))*smoothstep(1.,.7,abs(p.y)); float e=smoothstep(.93,.97,abs(p.x))*smoothstep(1.,.9,abs(p.y)); gl_FragColor=vec4(vec3(3.6,1.15,.16)*(a+e*.8+.05),0.); }' });
  const pads = [...Array(9)].map(() => { const m = new T.Mesh(padG.clone(), padMat); m.visible = false; m.frustumCulled = false; scene.add(m); return m; });
  const gates = [0, 1].map(() => makeGate(U, scene, shadowScene)), built = makeBuilt(U, scene, shadowScene);
  const M = new T.Matrix4(), Q = new T.Quaternion(), E = new T.Euler(), P = new T.Vector3(), Sc = new T.Vector3(1, 1.35, 1); let padKey = '', gateKey = '';
  const taken = new Set();
  return {
    rocksNear: () => rocks, taken, setDensity(d, n = 1) { density = d; near = n; cache.clear(); }, fill, warm(s) { chunk(Math.floor(s / CH) + AHEAD + 1); }, reset() { cache.clear(); padKey = gateKey = ''; built.reset(); },
    simple: [kinds.grass.m, kinds.pole.m, orbs, ...pads],
    frame(s, t, race, free) {
      let n = 0; const pd = []; orbs.position.z = -s;
      for (const it of itemsIn(s - 30, s + 330)) {
        if (it.t === 'cell' && !taken.has(it.id) && n < 90) { E.set(0, t * 2 + it.id, 0); M.compose(P.set(roadX(it.s) + it.u, itemY(it) + Math.sin(t * 3 + it.id) * .12, s - it.s), Q.setFromEuler(E), Sc); orbs.setMatrixAt(n++, M); }
        if (it.t === 'pad' && lakeMask(it.s, it.u) < .05) pd.push(it);
      }
      orbs.count = n; orbs.instanceMatrix.needsUpdate = true;
      const key = pd.map(p => p.id).join(); if (key !== padKey) { padKey = key; pads.forEach((m, i) => { const it = pd[i]; m.visible = !!it; if (!it) return; const A = m.geometry.attributes.position, B = padG.attributes.position; for (let v = 0; v < A.count; v++) { const ds = -B.getZ(v), u = it.u + B.getX(v); A.setXYZ(v, roadX(it.s + ds) + u, heightAt(it.s + ds, u) + .07, -ds); } A.needsUpdate = true; m.position.z = -it.s; }); }
      built.frame(s);
      const g = [], step = 1000, end = TR.len, busy = d => forkAt(d, 30) || gapAt(d, 260, 60) || Math.abs(d - nearestLake(d)[0]) < nearestLake(d)[1] + 30;
      for (let d = Math.max(0, Math.floor((s - 60) / step) * step); d <= s + 640; d += step) if (d >= s - 60 && (!d || !busy(d)) && Math.abs(d - end) > 300) g.push(d);
      if (!free && end > s - 60 && end < s + 640) g.push(end);
      const gk = g.join() + free; if (gk !== gateKey) { gateKey = gk; gates.forEach((G, i) => G.place(g[i], free)); }
    },
  };
}

// Material das construções. aB: 0 metal, 1 painel com textura, 2 luz laranja, 3 luz branca, 4 piso da rampa, 5 casca do túnel
const builtMat = (U, tex) => new T.ShaderMaterial({ uniforms: { ...U, uT: { value: tex } }, side: T.DoubleSide,
  vertexShader: 'attribute float aB; varying vec3 vP,vN; varying vec2 vU; varying float vB; void main(){ vec4 w=modelMatrix*vec4(position,1.); vP=w.xyz; vN=mat3(modelMatrix)*normal; vU=uv; vB=aB; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: COMMON + /* glsl */`uniform sampler2D uT; varying vec3 vP,vN; varying vec2 vU; varying float vB;
void main(){
  vec3 V=normalize(cameraPosition-vP),N=normalize(vN); if(dot(N,V)<0.)N=-N; float k=floor(vB+.5);
  vec3 a=vec3(.04,.042,.05), em=vec3(0.); float me=.6,ro=.35,ao=1.;
  if(k==1.){ vec4 t=texture(uT,vU); a=t.rgb*t.rgb; me=0.; ro=.5; em=a*.55; }
  else if(k==2.) em=vec3(5.,1.7,.3);
  else if(k==3.) em=vec3(5.,4.1,2.9);
  else if(k==4.){ // piso de aço com setas que correm para a borda
    vec4 n=texture(uNoise,vP.xz*.35); float pl=smoothstep(.0,.03,abs(fract(vU.y/6.)-.5)-.47)+smoothstep(.0,.02,abs(fract(vU.x*.25)-.5)-.48);
    a=mix(vec3(.13,.135,.15),vec3(.045),sat(pl))*(.65+.7*n.a); ro=.32+.4*n.r; me=.7;
    float q=fract(vU.y/8.-abs(vU.x)*.11-uTime*1.4); float ch=smoothstep(.0,.05,q)*smoothstep(.34,.28,q)*smoothstep(5.4,5.2,abs(vU.x)); a=mix(a,vec3(.9,.25,.03),ch*.8); em=vec3(3.4,1.,.14)*ch*.6;
    float ed=step(6.6,abs(vU.x)); float z=step(.5,fract((vU.y+vU.x)*.5)); a=mix(a,mix(vec3(.02),vec3(.85,.55,.03),z),ed); me*=1.-ed;
  } else if(k==5.){
    vec4 n=texture(uNoise,vec2(vU.x*1.4,vU.y*.06)), n2=texture(uNoise,vP.zy*.3); a=mix(vec3(.30,.15,.09),vec3(.20,.22,.26),uBio)*(.5+.6*n.r+.4*n2.a); ro=.8; me=0.;
    float rib=abs(fract(vU.y/14.)-.5)*14.; a=mix(a,vec3(.05),smoothstep(.55,.45,rib)*.0+smoothstep(1.1,1.,7.-rib)); ao=.34;
    float st=abs(abs(vU.x-.5)-.24), dash=smoothstep(4.6,4.4,abs(fract(vU.y/14.+.5)-.5)*14.); em=vec3(5.,2.7,1.1)*smoothstep(.011,.008,st)*dash; em+=a*vec3(1.,.62,.32)*exp(-st*st*160.)*(.35+1.1*pow(rib/7.,2.));
    if(gl_FrontFacing){ em=vec3(0.); ao=1.; a=mix(vec3(.36,.15,.075),vec3(.16,.17,.2),uBio)*(.5+.8*n.r); }
  }
  float sn=uBio*smoothstep(.6,.9,N.y)*(k==4.?.35:k==5.&&!gl_FrontFacing?0.:1.); a=mix(a,vec3(.85,.9,.96),sn); a=mix(vec3(.8),a,uFx[0]);
  vec3 c=lit(vP,N,V,a,ro,me*(1.-sn),ao,shadowAt(vP,N),0.,vec3(0.))+em;
  if(k==2.||k==3.) c=em;
  gl_FragColor=vec4(applyFog(c,vP),1.);
}` });

// Malha montada peça por peça, refeita quando a próxima rampa, túnel ou placa se aproxima
class Parts {
  constructor() { this.p = []; this.u = []; this.b = []; this.i = []; }
  quadGrid(n, m, kind, f) { const o = this.p.length / 3; for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) { const [x, y, z, a, b] = f(i / n, j / m); this.p.push(x, y, z); this.u.push(a, b); this.b.push(kind); } for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) { const a = o + i * (m + 1) + j, b = a + m + 1; this.i.push(a, a + 1, b, b, a + 1, b + 1); } }
  box(cx, cy, cz, sx, sy, sz, kind, ry = 0, rx = 0) { const g = new T.BoxGeometry(sx, sy, sz).toNonIndexed(), e = new T.Matrix4().makeRotationFromEuler(new T.Euler(rx, ry, 0, 'YXZ')).setPosition(cx, cy, cz); g.applyMatrix4(e); const o = this.p.length / 3; this.p.push(...g.attributes.position.array); this.u.push(...g.attributes.uv.array); for (let i = 0; i < g.attributes.position.count; i++) { this.b.push(kind); this.i.push(o + i); } }
  into(g) { g.setIndex(this.i); g.setAttribute('position', new T.Float32BufferAttribute(this.p, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(this.u, 2)); g.setAttribute('aB', new T.Float32BufferAttribute(this.b, 1)); g.computeVertexNormals(); }
}
function makeBuilt(U, scene, shadowScene) {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 160; const x = c.getContext('2d'), tex = new T.CanvasTexture(c); tex.anisotropy = 4;
  const mat = builtMat(U, tex), dep = new T.ShaderMaterial({ side: T.DoubleSide, colorWrite: false, vertexShader: 'void main(){ gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: 'void main(){ gl_FragColor=vec4(1.); }' });
  const mk = () => { const g = new T.BufferGeometry(), m = new T.Mesh(g, mat), d = new T.Mesh(g, dep); for (const o of [m, d]) { o.visible = false; o.frustumCulled = false; } scene.add(m); shadowScene.add(d); return { m, d, g, key: null }; };
  const ramp = mk(), tun = mk(), sign = mk();
  const set = (o, s0, S) => { o.g.dispose(); const g = new T.BufferGeometry(); S.into(g); o.g = o.m.geometry = o.d.geometry = g; o.m.position.z = o.d.position.z = -s0; };
  function buildRamp(g) {
    const S = new Parts(), e = g[0], at = (d, u, h) => [roadX(e + d) + u, heightAt(Math.min(e + d, e - .05), clamp(u, -7.9, 7.9)) + h, -d], ext = 1.6;
    S.quadGrid(24, 4, 4, (a, b) => { const d = -KICK + (KICK + ext) * a, u = (b - .5) * 15.4; const p = at(d, u, .1 + Math.max(0, d) * .33); return [...p, u, d]; });
    for (const k of [-1, 1]) {
      S.quadGrid(24, 1, 0, (a, b) => { const d = -KICK + (KICK + ext) * a; return [...at(d, k * 7.8, -.6 + b * 1.25), 0, 0]; }); S.quadGrid(24, 1, 2, (a, b) => { const d = -KICK + (KICK + ext) * a; return [...at(d, k * (7.74), .42 + b * .13), 0, 0]; });
      for (let i = 0; i < 4; i++) { const p = at(-i * 14 - 2, k * 8.3, 0); S.box(p[0], p[1] + 1.4, p[2], .28, 5.4, .28, 0); S.box(p[0], p[1] + 4.2, p[2], .42, .5, .42, i % 2 ? 2 : 3); }
      const l = at(0, k * 8.6, 0); S.box(l[0], l[1] + 1.5, l[2], .7, 9, .7, 0); S.box(l[0] - k * .38, l[1] + 2.6, l[2], .06, 6, .3, 2);
    }
    const f = at(0, 0, 0); S.box(f[0], f[1] - 1.2, f[2] - ext, 15.6, 2.4, .3, 0); S.box(f[0], f[1] + .2, f[2] - ext - .18, 15.6, .16, .1, 2);
    const G = e + g[1]; for (const k of [-1, 1]) for (let i = 0; i < 4; i++) { const s = G + 12 + i * 22, y = groundAt(s, k * 9.6); S.box(roadX(s) + k * 9.6, y + 1.5, -(s - e), .16, 3.2, .16, 0); S.box(roadX(s) + k * 9.6, y + 3.2, -(s - e), .3, .5, .3, 2); }
    set(ramp, e, S);
  }
  function buildTunnel(f) {
    const S = new Parts(), { a, b, side } = tunnelOf(f), n = Math.round((b - a) / 7), W = 12.4, H = 8.6, mid = s => [roadX(s) + side * forkW(s), Math.max(groundAt(s, side * forkW(s)), 0)];
    const arc = (s, t, k) => { const A = Math.PI * (1 - t), [cx, y] = mid(s), q = Math.sin(A); return [cx + Math.cos(A) * W * k, y - 1 + q * H * k * (1.12 - .12 * q), -(s - a)]; };
    S.quadGrid(n, 14, 5, (i, j) => [...arc(a + (b - a) * i, j, 1), j, (b - a) * i]);
    for (const s of [a, b]) { S.quadGrid(1, 14, 0, (i, j) => { const p = arc(s, j, 1 + i * .13); return [...p, j, 0]; }); }
    set(tun, a, S);
  }
  function buildSign(f) {
    const s = f[0] + 168, S = new Parts(), y = heightAt(s, 0), X = roadX(s), left = f[2] < 0 ? 'Serra' : 'Túnel', right = f[2] < 0 ? 'Túnel' : 'Serra';
    x.fillStyle = '#e8560c'; x.fillRect(0, 0, 1024, 160); x.fillStyle = '#1a0a04'; x.fillRect(506, 0, 12, 160); x.fillStyle = '#fff'; x.font = "700 italic 104px 'Barlow Condensed', 'Arial Narrow', sans-serif"; x.textBaseline = 'middle'; x.textAlign = 'center'; x.fillText(left, 290, 86); x.fillText(right, 734, 86);
    for (const k of [-1, 1]) for (let i = 0; i < 2; i++) { const cx = 512 + k * (424 + i * 40); x.beginPath(); x.moveTo(cx - k * 16, 34); x.lineTo(cx + k * 20, 80); x.lineTo(cx - k * 16, 126); x.lineWidth = 18; x.strokeStyle = '#fff'; x.stroke(); } tex.needsUpdate = true;
    S.quadGrid(1, 1, 1, (i, j) => [X + (j - .5) * 15, y + 1.7 + i * 2.35, .2, j, i]); S.box(X, y + 2.87, -.05, 15.4, 2.7, .3, 0); for (const k of [-1, 1]) S.box(X + k * 5, y + .6, 0, .4, 5, .4, 0); S.box(X, y + 4.32, .1, 15.4, .12, .2, 2);
    set(sign, s, S);
  }
  const upd = (o, k, near, build) => { if (o.key !== k && near) { o.key = k; build(); } const v = near && o.key === k; if (v !== o.m.visible) o.m.visible = o.d.visible = v; };
  return {
    reset() { for (const o of [ramp, tun, sign]) { o.key = null; o.m.visible = o.d.visible = false; } },
    frame(s) {
      const g = gapAt(s, 640, 30) || gapAt(s + 200, 420, 0), f = forkAt(s) || forkAt(s + 180, 160) || forkAt(s + 400, 60);
      upd(ramp, g && g[0], !!g, () => buildRamp(g)); upd(tun, f && f[0], !!f && s < tunnelOf(f).b + 40, () => buildTunnel(f)); upd(sign, f && f[0], !!f && s < f[0] + 190, () => buildSign(f));
    },
  };
}

function makeGate(U, scene, shadowScene) {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 128; const x = c.getContext('2d'), tex = new T.CanvasTexture(c); tex.anisotropy = 4;
  const mat = builtMat(U, tex);
  const pos = [], nor = [], uv = [], b = [], idx = [];
  const add = (g, k, m) => { g.applyMatrix4(m); const o = pos.length / 3; pos.push(...g.attributes.position.array); nor.push(...g.attributes.normal.array); uv.push(...g.attributes.uv.array); for (let i = 0; i < g.attributes.position.count; i++) b.push(k); for (const i of g.index.array) idx.push(o + i); };
  const t = (px, py, pz, rz = 0, ry = 0) => new T.Matrix4().makeRotationFromEuler(new T.Euler(0, ry, rz)).setPosition(px, py, pz);
  for (const k of [-1, 1]) { add(new T.BoxGeometry(.55, 9, .8), 0, t(k * 12.4, 3, 0, k * .1)); add(new T.BoxGeometry(.08, 6.6, .1), 2, t(k * 12.05, 3.6, .42, k * .1)); add(new T.BoxGeometry(1.4, 1, 1.7), 0, t(k * 12.8, -.6, 0)); }
  add(new T.BoxGeometry(24.6, 1.9, .5), 0, t(0, 7.6, 0)); add(new T.PlaneGeometry(22.6, 1.65), 1, t(0, 7.6, .27)); add(new T.PlaneGeometry(22.6, 1.65), 1, t(0, 7.6, -.27, 0, Math.PI)); add(new T.BoxGeometry(24.2, .07, .1), 2, t(0, 6.58, .22));
  const g = new T.BufferGeometry(); g.setIndex(idx); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); g.setAttribute('aB', new T.Float32BufferAttribute(b, 1));
  const m = new T.Mesh(g, mat); m.frustumCulled = false; m.visible = false; scene.add(m);
  const dm = new T.Mesh(g, new T.ShaderMaterial({ side: T.DoubleSide, colorWrite: false, vertexShader: 'void main(){ gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: 'void main(){ gl_FragColor=vec4(1.); }' })); dm.frustumCulled = false; dm.visible = false; shadowScene.add(dm);
  return { place(s, free) {
    m.visible = dm.visible = s !== undefined; if (s === undefined) return;
    const txt = s === 0 ? 'Largada' : s === TR.len && !free ? 'Chegada' : `${s / 1000} km`;
    x.fillStyle = s === TR.len && !free ? '#f2efe9' : '#e8560c'; x.fillRect(0, 0, 1024, 128); x.fillStyle = s === TR.len && !free ? '#111' : '#fff';
    if (s === TR.len && !free) for (let i = 0; i < 32; i++) for (let j = 0; j < 4; j++) if ((i + j) % 2 && (i < 8 || i > 23)) x.fillRect(i * 32, j * 32, 32, 32);
    x.font = "700 italic 100px 'Barlow Condensed', 'Arial Narrow', sans-serif"; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(txt, 512, 70); tex.needsUpdate = true;
    for (const q of [m, dm]) { q.position.set(roadX(s), Math.max(heightAt(s, 0), 0), -s); q.rotation.y = -Math.atan(roadSlope(s)); }
  } };
}
