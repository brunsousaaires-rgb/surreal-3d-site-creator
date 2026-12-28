import * as T from '../vendor/three.module.min.js';
import { COMMON } from './glsl.js';

// O jet-ski e o piloto, esculpidos em código. Frente = -z. Cada vértice leva cor e material
// (rugosidade, metal, brilho próprio, tipo de pintura) para tudo caber em uma malha só.
class Sculpt {
  constructor() { this.p = []; this.n = []; this.c = []; this.m = []; this.l = []; this.i = []; }
  add(g, { color = 0x111111, ro = .5, me = 0, em = 0, paint = 0, rider = 0, m } = {}) {
    if (m) g.applyMatrix4(m);
    if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]);
    const b = this.p.length / 3, P = g.attributes.position, N = g.attributes.normal, c = new T.Color(color);
    for (let i = 0; i < P.count; i++) {
      const y = P.getY(i);
      this.p.push(P.getX(i), y, P.getZ(i)); this.n.push(N.getX(i), N.getY(i), N.getZ(i));
      this.c.push(c.r, c.g, c.b); this.m.push(ro, me, em, paint); this.l.push(rider ? Math.max(0, y - 1.02) : 0);
    }
    for (const k of g.index.array) this.i.push(b + k);
    return this;
  }
  done() {
    const g = new T.BufferGeometry(); g.setIndex(this.i);
    for (const [k, a, n] of [['position', this.p, 3], ['normal', this.n, 3], ['color', this.c, 3], ['aMat', this.m, 4], ['aLean', this.l, 1]]) g.setAttribute(k, new T.Float32BufferAttribute(a, n));
    return g;
  }
}
const M = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) => new T.Matrix4().compose(new T.Vector3(x, y, z), new T.Quaternion().setFromEuler(new T.Euler(rx, ry, rz)), new T.Vector3(sx, sy, sz));
const curve = keys => t => { // interpolação monótona suave entre [t, valor]
  let k = 0; while (k < keys.length - 2 && t > keys[k + 1][0]) k++;
  const p = i => keys[Math.max(0, Math.min(keys.length - 1, i))]; const a = p(k), b = p(k + 1), h = b[0] - a[0], x = Math.min(1, Math.max(0, (t - a[0]) / h));
  const ta = k ? (b[1] - p(k - 1)[1]) / (b[0] - p(k - 1)[0]) : (b[1] - a[1]) / h, tb = k < keys.length - 2 ? (p(k + 2)[1] - a[1]) / (p(k + 2)[0] - a[0]) : (b[1] - a[1]) / h;
  const x2 = x * x, x3 = x2 * x; return (2 * x3 - 3 * x2 + 1) * a[1] + (x3 - 2 * x2 + x) * h * ta + (-2 * x3 + 3 * x2) * b[1] + (x3 - x2) * h * tb;
};
function loft(n, prof, zf) {
  const pos = [], idx = []; let w = 0;
  for (let i = 0; i <= n; i++) { const t = i / n, r = prof(t), z = zf(t); w = r.length; for (const [x, y, dz = 0] of r) pos.push(x, y, z + dz); }
  for (let i = 0; i < n; i++) for (let j = 0; j < w - 1; j++) { const a = i * w + j, b = a + w; idx.push(a, a + 1, b, b, a + 1, b + 1); }
  const g = new T.BufferGeometry(); g.setIndex(idx); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); return g;
}
const mirror = half => [...half.map(([x, y, z = 0]) => [-x, y, z]).reverse(), ...half.filter(p => p[0] > 1e-5)];
function limb(a, b, ra, rb) {
  const A = new T.Vector3(...a), B = new T.Vector3(...b), d = B.clone().sub(A), L = d.length(), pts = [];
  for (let i = 0; i <= 5; i++) { const t = i / 5 * Math.PI / 2; pts.push(new T.Vector2(ra * Math.sin(t), -ra * Math.cos(t))); }
  pts.push(new T.Vector2((ra + rb) / 2 * 1.06, L * .45));
  for (let i = 0; i <= 5; i++) { const t = i / 5 * Math.PI / 2; pts.push(new T.Vector2(rb * Math.cos(t), L + rb * Math.sin(t))); }
  const g = new T.LatheGeometry(pts, 12);
  g.applyMatrix4(new T.Matrix4().compose(A, new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), d.normalize()), new T.Vector3(1, 1, 1))); return g;
}
const lathe = (pts, seg = 24) => new T.LatheGeometry(pts.map(p => new T.Vector2(...p)), seg);
const tube = (pts, r, seg = 20) => new T.TubeGeometry(new T.CatmullRomCurve3(pts.map(p => new T.Vector3(...p))), seg, r, 8);
const box = (x, y, z) => new T.BoxGeometry(x, y, z);

export const THRUST = [[-.8, .6, 1.42], [.8, .6, 1.42], [0, .4, 1.62]];

export function buildSki() {
  const S = new Sculpt(), z = t => -1.78 + 3.2 * t;
  const W = curve([[0, .05], [.06, .2], [.2, .4], [.45, .55], [.75, .56], [1, .46]]);
  const K = curve([[0, .5], [.12, .3], [.3, .16], [.6, .12], [1, .16]]);
  const C = curve([[0, .56], [.2, .42], [.5, .34], [1, .36]]);
  const G = curve([[0, .62], [.2, .66], [.5, .63], [1, .57]]);
  const D = curve([[0, .65], [.1, .76], [.26, .93], [.37, 1.02], [.44, .98], [.53, .8], [.75, .75], [1, .68]]);
  const carbon = { color: 0x0b0c0e, ro: .42, me: .25 }, rubber = { color: 0x0a0a0a, ro: .97 }, chrome = { color: 0xb9bec6, ro: .16, me: 1 }, dark = { color: 0x16181c, ro: .34, me: .7 };
  // casco: fundo em V, costado e convés
  S.add(loft(30, t => mirror([[0, K(t)], [W(t) * .5, K(t) + .05], [W(t) * .72, K(t) * .55 + C(t) * .45], [W(t) * .94, C(t)]]), z), carbon);
  S.add(loft(30, t => [[W(t) * .94, C(t)], [W(t) * 1.07, C(t) * .6 + G(t) * .4], [W(t) * 1.06, C(t) * .25 + G(t) * .75], [W(t) * .99, G(t)]], z), { color: 0xffffff, ro: .24, paint: 1 });
  S.add(loft(30, t => [[-W(t) * .94, C(t)], [-W(t) * 1.07, C(t) * .6 + G(t) * .4], [-W(t) * 1.06, C(t) * .25 + G(t) * .75], [-W(t) * .99, G(t)]], z), { color: 0xffffff, ro: .24, paint: 1 });
  S.add(loft(44, t => { const h = []; for (let i = 0; i <= 9; i++) { const a = (1 - i / 9) * Math.PI / 2; h.push([W(t) * .99 * Math.pow(Math.cos(a), .75), G(t) + (D(t) - G(t)) * Math.pow(Math.sin(a), 1.25)]); } return mirror(h); }, z), { color: 0xffffff, ro: .2, paint: 1 });
  S.add(loft(1, t => mirror([[0, K(1)], [W(1) * .5, K(1) + .05], [W(1) * .94, C(1)], [W(1) * .99, G(1)]].map(([x, y]) => t ? [x * .98, y] : [0, .42])), () => 1.42), carbon);
  // friso de borracha em volta
  for (const k of [-1, 1]) S.add(tube([...Array(9).keys()].map(i => { const t = .03 + i / 8 * .96; return [k * W(t) * 1.03, G(t) + .005, z(t)]; }), .022, 30), rubber);
  // assento em dois níveis
  const sw = curve([[0, .1], [.15, .17], [.6, .2], [1, .19]]), sy = curve([[0, .98], [.14, 1.0], [.4, .97], [.62, 1.0], [.72, 1.1], [.95, 1.12], [1, 1.06]]);
  S.add(loft(26, t => { const h = []; for (let i = 0; i <= 7; i++) { const a = (1 - i / 7) * Math.PI / 2; h.push([sw(t) * 1.1 * Math.pow(Math.cos(a), .55), .68 + (sy(t) - .68) * Math.pow(Math.sin(a), .5)]); } return mirror(h); }, t => -.32 + 1.5 * t), rubber);
  S.add(loft(8, t => { const h = []; for (let i = 0; i <= 5; i++) { const a = (1 - i / 5) * Math.PI / 2; h.push([.2 * Math.cos(a), .7 + .36 * Math.sin(a) * (1 - t * .8)]); } return mirror(h); }, t => 1.16 + .16 * t), { color: 0xffffff, ro: .25, paint: 1 });
  // para-brisa, painel e guidão
  S.add(loft(8, t => { const h = []; for (let i = 0; i <= 6; i++) { const a = (1 - i / 6) * 1.35; h.push([.25 * Math.cos(a) * (.7 + .3 * t), .93 + .36 * t + .03 * Math.sin(a), -.16 * Math.sin(a) * (1 - t * .15)]); } h[0][0] = 0; return mirror(h); }, t => -.52 + .2 * t), { color: 0x0a0f14, ro: .05, me: .35 });
  S.add(box(.2, .012, .13), { color: 0x9fe0ff, em: 1.6, m: M(0, 1.105, -.42, .75) });
  S.add(limb([0, .96, -.36], [0, 1.18, -.2], .055, .045), dark);
  S.add(tube([[-.44, 1.2, -.08], [-.26, 1.24, -.18], [0, 1.21, -.21], [.26, 1.24, -.18], [.44, 1.2, -.08]], .018, 24), dark);
  for (const k of [-1, 1]) S.add(limb([k * .3, 1.235, -.165], [k * .45, 1.198, -.075], .028, .028), rubber);
  // propulsores traseiros
  for (const k of [-1, 1]) {
    const at = (rx = Math.PI / 2) => M(k * .8, .6, .8, rx);
    S.add(lathe([[.205, -.62], [.232, -.6], [.25, -.5], [.262, -.2], [.25, .2], [.205, .5], [.185, .56]]), { color: 0xffffff, ro: .2, paint: 2, m: at() });
    S.add(lathe([[.185, .56], [.17, .565], [.165, .5], [.12, .3]]), { ...dark, m: at() });
    S.add(lathe([[.0, .33], [.13, .32], [.162, .47]]), { color: 0xffb070, em: 5, paint: 9, m: at() });
    S.add(new T.TorusGeometry(.216, .026, 10, 28), { ...chrome, m: M(k * .8, .6, .19) });
    S.add(new T.TorusGeometry(.196, .012, 8, 28), { ...chrome, m: M(k * .8, .6, 1.35) });
    S.add(lathe([[.205, -.61], [.19, -.5], [.15, -.36], [0, -.34]]), { color: 0x050506, ro: .6, m: at() });
    S.add(lathe([[0, -.62], [.03, -.6], [.055, -.5], [.06, -.36]], 14), { ...chrome, m: at() });
    for (let i = 0; i < 11; i++) S.add(box(.012, .17, .05), { ...dark, m: new T.Matrix4().multiplyMatrices(M(k * .8, .6, .32), new T.Matrix4().multiplyMatrices(new T.Matrix4().makeRotationZ(i / 11 * 6.283), M(0, .11, 0, 0, .6))) });
    // asa que prende o propulsor
    S.add(loft(8, t => { const o = []; for (let i = 0; i <= 12; i++) { const a = i / 12 * 6.283; o.push([k * (.44 + .2 * t), .6 + .035 * Math.sin(a) + .02 * t, .27 * Math.cos(a) * (1 - .25 * t)]); } return o; }, t => .72 + .06 * t), { color: 0xffffff, ro: .24, paint: 1 });
    // almofadas dianteiras de flutuação
    S.add(lathe([[.03, .13], [.12, .115], [.165, .04], [.17, -.04], [.14, -.075]]), { color: 0xffffff, ro: .22, paint: 2, m: M(k * .6, .42, -.78, .18, 0, k * .16, 1, 1, 1.45) });
    S.add(lathe([[0, -.05], [.1, -.055], [.135, -.075]]), { color: 0xffb070, em: 3.2, paint: 9, m: M(k * .6, .42, -.78, .18, 0, k * .16, 1, 1, 1.45) });
    S.add(limb([k * .34, .5, -.72], [k * .54, .46, -.78], .05, .04), dark);
    // estribo, farol, lanterna, aleta
    S.add(box(.15, .035, 1.0), { ...rubber, m: M(k * .5, .6, .16, 0, 0, k * -.08) });
    S.add(new T.SphereGeometry(1, 14, 10), { color: 0xfff1d8, em: 7, m: M(k * .17, .672, -1.44, .2, k * -.5, k * .22, .115, .024, .075) });
    S.add(box(.2, .02, .015), { color: 0xff2412, em: 5, m: M(k * .2, .6, 1.435, 0, 0, k * .12) });
    const f = new T.Shape(); f.moveTo(0, 0); f.lineTo(.46, 0); f.lineTo(.6, .3); f.lineTo(.36, .28); f.closePath();
    S.add(new T.ExtrudeGeometry(f, { depth: .016, bevelEnabled: true, bevelSize: .012, bevelThickness: .008, bevelSegments: 2 }), { color: 0xffffff, ro: .24, paint: 2, m: M(k * .8, .84, .78, 0, -Math.PI / 2, 0) });
  }
  // jato central
  S.add(lathe([[.17, -.3], [.19, 0], [.15, .22], [.135, .23], [.13, .1]]), { ...dark, m: M(0, .4, 1.4, Math.PI / 2) });
  S.add(lathe([[0, .0], [.13, .12]]), { color: 0xffb070, em: 5, paint: 9, m: M(0, .4, 1.4, Math.PI / 2) });
  S.add(new T.TorusGeometry(.145, .014, 8, 24), { ...chrome, m: M(0, .4, 1.62) });

  // piloto
  const R = { rider: 1 }, suit = { color: 0xffffff, ro: .62, paint: 3, ...R }, blk = { color: 0x0d0e11, ro: .72, ...R };
  const tw = curve([[0, .17], [.25, .185], [.7, .225], [.92, .19], [1, .09]]), td = curve([[0, .13], [.4, .125], [.75, .14], [1, .07]]);
  { const P = [], I = [], n = 16, r = 18; // tronco inclinado para a frente
    for (let i = 0; i <= n; i++) { const t = i / n, cy = 1.1 + .5 * t - .05 * t * t, cz = .5 - .5 * t + .06 * Math.sin(t * 3.14); for (let j = 0; j <= r; j++) { const a = j / r * 6.283, sx = Math.sign(Math.cos(a)) * Math.pow(Math.abs(Math.cos(a)), .8), d = Math.sin(a) * td(t); P.push(sx * tw(t), cy + d * .7, cz + d * .72); } }
    for (let i = 0; i < n; i++) for (let j = 0; j < r; j++) { const a = i * (r + 1) + j, b = a + r + 1; I.push(a, a + 1, b, b, a + 1, b + 1); }
    const g = new T.BufferGeometry(); g.setIndex(I); g.setAttribute('position', new T.Float32BufferAttribute(P, 3)); g.computeVertexNormals(); S.add(g, suit); }
  S.add(new T.SphereGeometry(1, 16, 12), { color: 0xffffff, ro: .3, paint: 2, ...R, m: M(0, 1.53, .24, .75, 0, 0, .115, .23, .085) });
  for (const k of [-1, 1]) {
    S.add(limb([k * .2, 1.5, .03], [k * .43, 1.31, -.02], .078, .056), suit);
    S.add(limb([k * .43, 1.31, -.02], [k * .4, 1.235, -.13], .056, .045), blk);
    S.add(new T.SphereGeometry(.058, 10, 8), { ...blk, m: M(k * .385, 1.225, -.135) });
    S.add(limb([k * .11, 1.13, .46], [k * .33, 1.03, .0], .115, .084), suit);
    S.add(limb([k * .33, 1.03, .0], [k * .44, .74, .28], .08, .056), blk);
    S.add(new T.SphereGeometry(.075, 12, 8), { ...dark, ...R, m: M(k * .345, 1.04, -.035) });
    S.add(limb([k * .47, .665, .36], [k * .48, .66, .1], .055, .05), blk);
  }
  S.add(new T.SphereGeometry(1, 26, 18), { color: 0xffffff, ro: .16, paint: 4, ...R, m: M(0, 1.72, -.1, -.1, 0, 0, .138, .152, .172) });
  S.add(new T.SphereGeometry(1, 22, 10, Math.PI * 1.1, Math.PI * .8, 1.05, .75), { color: 0x05070a, ro: .04, me: .5, ...R, m: M(0, 1.718, -.106, -.1, 0, 0, .143, .155, .178) });
  S.add(limb([0, 1.62, -.21], [0, 1.6, -.25], .075, .05), blk);
  S.add(limb([0, 1.55, .0], [0, 1.63, -.06], .07, .07), blk);
  return S.done();
}

const LEAN = 'float l=aLean*uLean; vec3 p=position; p.x+=l*.55; p.y-=abs(l)*.12;';
export function skiMaterial(U, colors) {
  return new T.ShaderMaterial({
    side: T.DoubleSide,
    uniforms: { ...U, uLean: { value: 0 }, uThrust: { value: .5 }, uC1: { value: new T.Color(colors[0]) }, uC2: { value: new T.Color(colors[1]) }, uFlame: { value: new T.Color(colors[2]) }, uFrost: { value: 0 } },
    vertexShader: `attribute vec3 color; attribute vec4 aMat; attribute float aLean; uniform float uLean; varying vec3 vP,vN,vC,vO; varying vec4 vM;
void main(){ ${LEAN} vO=position; vC=color; vM=aMat; vN=mat3(modelMatrix)*normal; vec4 w=modelMatrix*vec4(p,1.); vP=w.xyz; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.); }`,
    fragmentShader: COMMON + /* glsl */`uniform vec3 uC1,uC2,uFlame; uniform float uThrust,uFrost; varying vec3 vP,vN,vC,vO; varying vec4 vM;
void main(){
  vec3 V=normalize(cameraPosition-vP), N=normalize(vN); if(dot(N,V)<0.) N=-N;
  vec3 a=vC; float ro=vM.x, me=vM.y, em=vM.z, id=floor(vM.w+.5); vec3 o=vO; float ax=abs(o.x);
  if(id>.5&&id<8.5){
    vec3 wh=vec3(.86), bk=vec3(.018);
    if(id<1.5){ // casco: duas cores, faixa diagonal e filete
      a=uC1; float q=o.z*.62+ax*.9+(o.y-.6)*1.5;
      a=mix(a,uC2,smoothstep(.0,.006,q-.42)); a=mix(a,bk,smoothstep(.0,.006,.05-abs(q-.36)));
      a=mix(a,uC2,smoothstep(.0,.004,.016-abs(ax-.10))*step(o.z,-.45)*step(.7,o.y));
      a=mix(a,bk,smoothstep(.0,.005,.47-o.y)*step(.2,ax));
      a=mix(a,uC1,smoothstep(.0,.004,.055-abs(ax-.0))*step(.72,o.z)); a=mix(a,bk,smoothstep(.0,.004,.012-abs(ax-.085))*step(.72,o.z)); a=mix(a,bk,smoothstep(.0,.004,.02-abs(fract(o.z*9.)-.5)*.11)*step(.3,ax)*step(ax,.42)*step(.95,o.z)*step(o.z,1.28)*step(.6,o.y));
    } else if(id<2.5){ a=mix(uC2,uC1,smoothstep(.0,.005,o.z-.62)); a=mix(a,bk,smoothstep(.0,.005,.03-abs(o.z-.6))); }
    else if(id<3.5){ a=mix(bk*1.4,uC1,smoothstep(.0,.006,o.y-1.33-ax*.25)); a=mix(a,uC2,smoothstep(.0,.005,.018-abs(o.y-1.31-ax*.25))); }
    else { a=uC1; a=mix(a,uC2,smoothstep(.0,.004,.028-abs(o.x))); a=mix(a,bk,smoothstep(.0,.004,1.66-o.y)); }
    // verniz com leve partícula metálica
    me=.12; 
  }
  float dirt=texture(uNoise,o.zy*.9+o.x).r; float low=smoothstep(.75,.2,o.y);
  vec3 mud=mix(vec3(.36,.15,.07),vec3(.8,.86,.93),uFrost);
  float dm=smoothstep(.45,.75,dirt+low*.35-.12)*(.25+.6*low)*uFx[0]*(1.-step(.01,em)); a=mix(a,mud,dm*.75); ro=mix(ro,.9,dm);
  float cap=smoothstep(.55,.95,N.y+(dirt-.5)*.7)*uFrost*.55*step(1.2,vM.w)*(1.-step(8.5,vM.w)); a=mix(a,vec3(.85,.9,.96),cap); ro=mix(ro,.8,cap);
  float ao=mix(.42,1.,smoothstep(.15,.75,o.y)); ao*=mix(.62,1.,smoothstep(.0,.3,abs(ax-.6)+step(.75,o.y)));
  float sh=shadowAt(vP,N);
  vec3 c=lit(vP,N,V,a,ro,me,ao,sh,0.,vec3(0.));
  if(em>0.){ if(id>8.5) { float rr=ax>.7?length(vec2(ax-.8,o.y-.6)):ax>.3?.12:length(vec2(ax,o.y-.4)); c=mix(uFlame*uFlame*vec3(1.,.8,.7),mix(uFlame,vec3(1.,.92,.8),.6),exp(-rr*rr*230.)*(.3+.7*uThrust))*em*(.1+uThrust*.95)*(1.-smoothstep(.05,.17,rr)*.75); } else c=vC*em; }
  gl_FragColor=vec4(applyFog(c,vP),0.); // alfa 0 = "não borrar" no desfoque de movimento
}` });
}
export const skiDepthMaterial = () => new T.ShaderMaterial({
  side: T.DoubleSide, uniforms: { uLean: { value: 0 } }, vertexShader: `attribute float aLean; uniform float uLean; void main(){ ${LEAN} gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.); }`,
  fragmentShader: 'void main(){ gl_FragColor=vec4(1.); }', colorWrite: false,
});

// Chamas dos propulsores: luz somada, sem escrever no alfa
export const ADD = { transparent: true, depthWrite: false, blending: T.CustomBlending, blendEquation: T.AddEquation, blendSrc: T.OneFactor, blendDst: T.OneFactor, blendSrcAlpha: T.ZeroFactor, blendDstAlpha: T.OneFactor };
export function flameGeometry() {
  const S = new Sculpt();
  for (const [x, y, zz] of THRUST) { const big = x ? 1 : .8; const g = lathe([[.15, 0], [.175, .06], [.15, .3], [.09, .65], [.02, 1]], 16); S.add(g, { m: M(x, y, zz - .08, Math.PI / 2, 0, 0, big) }); }
  return S.done();
}
export function flameMaterial(U, color) {
  return new T.ShaderMaterial({
    ...ADD, side: T.DoubleSide, uniforms: { ...U, uThrust: { value: 0 }, uFlame: { value: new T.Color(color) } },
    vertexShader: `uniform float uThrust,uTime; varying float vT; varying vec3 vN,vV; varying vec3 vP; void main(){ vec3 p=position; float z0=abs(p.x)>.4?1.34:1.54; float t=max(0.,p.z-z0); vT=t; p.z=z0+t*(.35+uThrust*1.9)*(1.+.12*sin(uTime*61.+p.x*9.)); vec4 mv=modelViewMatrix*vec4(p,1.); vN=normalize(normalMatrix*normal); vV=normalize(-mv.xyz); vP=p; gl_Position=projectionMatrix*mv; }`,
    fragmentShader: `uniform sampler2D uNoise; uniform float uTime,uThrust; uniform vec3 uFlame; varying float vT; varying vec3 vN,vV,vP;
void main(){ float f=.34+.66*pow(clamp(abs(dot(normalize(vN),normalize(vV))),0.,1.),1.6); float n=texture2D(uNoise,vec2(vP.x*.7+vP.y,vT*.5-uTime*3.1)).r;
  float dia=.72+.5*pow(.5+.5*cos(vT*26.),3.)*uThrust; float a=f*exp(-vT*3.4)*(.45+n*.9)*dia;
  vec3 c=mix(uFlame,vec3(1.,.95,.9),exp(-vT*7.)*f); gl_FragColor=vec4(c*a*(1.4+uThrust*5.),0.); }` });
}

// Versão com menos triângulos: junta os vértices que caem na mesma célula. Serve para rivais ao longe e para a sombra.
export function simplify(g, cell) {
  const P = g.attributes.position, N = g.attributes.normal, M4 = g.attributes.aMat, map = new Map(), to = [], keep = [];
  for (let i = 0; i < P.count; i++) { const q = v => Math.round(v / cell), k = [q(P.getX(i)), q(P.getY(i)), q(P.getZ(i)), M4.getW(i), Math.round(N.getX(i)), Math.round(N.getY(i)), Math.round(N.getZ(i))].join(); if (!map.has(k)) { map.set(k, keep.length); keep.push(i); } to.push(map.get(k)); }
  const cellOf = i => [P.getX(i), P.getY(i), P.getZ(i)].map(v => Math.round(v / cell)).join(), cs = keep.map(cellOf), idx = [], I = g.index.array, seen = new Set();
  for (let i = 0; i < I.length; i += 3) { const a = to[I[i]], b = to[I[i + 1]], c = to[I[i + 2]]; if (cs[a] === cs[b] || cs[b] === cs[c] || cs[a] === cs[c]) continue; const k = [a, b, c].sort().join(); if (seen.has(k)) continue; seen.add(k); idx.push(a, b, c); }
  const o = new T.BufferGeometry(); o.setIndex(idx); for (const n in g.attributes) { const A = g.attributes[n], z = A.itemSize, v = new Float32Array(keep.length * z); keep.forEach((s, d) => { for (let j = 0; j < z; j++) v[d * z + j] = A.array[s * z + j]; }); o.setAttribute(n, new T.BufferAttribute(v, z)); }
  return o;
}
