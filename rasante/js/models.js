import * as T from '../vendor/three.module.min.js';
import { COMMON } from './glsl.js';

import { M, make, sweep, spline, limb, boulder, rings, rbox, noise3, clamp01, mix } from './sculpt.js';
import { buildTools, buildHand, buildPig } from './hero.js';
import { buildExtras, EXTRA } from './extras.js';

// Peças da casa e itens do chão. Tudo sai de sculpt.js: tábuas de canto gasto, toras com casca, pedras de quebra natural.
export { buildHand, buildPig };
let sd = 5; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
const box = rbox;
const cyl = (r0, r1, h, seg = 9) => new T.CylinderGeometry(r1, r0, h, seg);
const ball = (r, w = 14, h = 10) => new T.SphereGeometry(r, w, h);
const lump = (rx, ry, rz, rough = .12, det = 4, s0 = 1) => boulder(rx * 1.12, ry * 1.12, rz * 1.12, det, (s0 % 97) + 1, rough);
const BARK = { color: 0x5a3f2b, ro: .95, kind: 2 }, PLANK = 0xa8763f, STONE = { color: 0x7d7b78, ro: .9, kind: 4 };
const plank = (S, x, y, z, w, h, d, kind, o = {}) => S.add(box(w, h, d, Math.min(w, h, d) * .24), { color: PLANK, ro: .8, kind, tint: .72 + rnd() * .42, ...o, m: M(x, y, z, o.rx || 0, o.ry || 0, o.rz || 0) });
// tora: casca em placas, topo com anéis de crescimento. m leva do eixo y para o lugar
function log(S, L, r, m, { seg = 18, kind = 2, seed = 1, n = 9, ends = true, color = 0x5e4430 } = {}) {
  const ridge = (y, a) => { const q = Math.cos(a) * 3.1 + seed * 5, w = Math.sin(a) * 3.1; return Math.abs(noise3(q, y * 7 / Math.max(.5, r * 9), w) - .5) * 2 * .55 + noise3(q * 2.3, y * 24, w * 2.3) * .45; };
  const R = (y, a) => r * (.94 + .15 * ridge(y, a) + .03 * Math.sin(a * 2 + seed));
  S.add(sweep(t => [0, (t - .5) * L, 0], (t, a) => R((t - .5) * L, a), Math.min(14, Math.max(2, Math.round(L / r * 1.5))), seg), { ...BARK, color, kind, m, paint: (x, y, z) => ({ tint: .55 + .75 * (Math.hypot(x, z) / r - .86) / .2 * .6 + .15, ao: clamp01((Math.hypot(x, z) / r - .84) / .2 * .7 + .4) }) });
  if (ends) for (const k of [-1, 1]) { const e = rings(r * .97, seg, n, seed + k + 3, a => R(k * L / 2, k > 0 ? a : -a) / r); S.add(e.g, { ro: .78, kind: 0, m: m.clone().multiply(M(0, k * L / 2, 0, k > 0 ? 0 : Math.PI)), paint: (x, y, z, a, b, c, i) => ({ color: new T.Color().setRGB(...e.col[i]) }) }); }
}
const post = (S, x, z, y0, y1, r = .09) => log(S, y1 - y0, r, M(x, (y0 + y1) / 2, z), { seg: 10, n: 4, seed: 1 + Math.round(x * 3 + z * 7) & 7, color: 0x6f4e34 });

// peças de construção: módulos de 3 m; a base fica em y = 0 e a frente olha para -z
const boards = (S, x0, x1, y0, y1, z = 0, w = .3) => { const n = Math.max(1, Math.round((x1 - x0) / w)), s = (x1 - x0) / n; for (let i = 0; i < n; i++) plank(S, x0 + (i + .5) * s, (y0 + y1) / 2, z + (rnd() - .5) * .014, s - .012, y1 - y0 - rnd() * .015, .07, 2); };
const frame = S => { for (const x of [-1.5, 1.5]) post(S, x, 0, -.12, 2.7); for (const y of [.06, 2.62]) S.add(box(3, .12, .15), { color: 0x7d5531, ro: .85, kind: 1, m: M(0, y, 0) }); };
function roof(S, right, left, back, bare) { // água do telhado, lados e fundo separados: só aparecem onde não há telhado vizinho
  const a = Math.atan2(1.5, 3), L = Math.hypot(1.5, 3) + .3;
  if (!bare) { for (let i = 0; i < 8; i++) { const d = -L / 2 + (i + .5) / 8 * L; for (let j = 0; j < 7; j++) S.add(box(3 / 7 - .006, .045, L / 8 + .1, .01, 1), { color: 0x7a4a2a, ro: .9, kind: 3, tint: .6 + rnd() * .55, m: M(-1.5 + (j + .5) * 3 / 7, .8 - d * Math.sin(a) + .02, d * Math.cos(a) + .08, a + .07) }); } S.add(box(3, .03, L - .06), { color: 0x5d3d26, ro: .9, kind: 3, m: M(0, .765, .03, a) }); for (const x of [-1.2, 0, 1.2]) S.add(box(.1, .13, L - .2), { color: 0x6b4a30, kind: 3, m: M(x, .7, .03, a) }); }
  for (const x of [...(right ? [1.46] : []), ...(left ? [-1.46] : [])]) for (let i = 0; i < 9; i++) { const z = -1.333 + i * .3333, h = 1.5 * (1.5 - z) / 3; plank(S, x, h / 2, z, .05, Math.max(.05, h), .33, 2); }
  if (back) for (let i = 0; i < 10; i++) plank(S, -1.35 + i * .3, .74, -1.46, .29, 1.48, .05, 2);
}
const PIECES = {
  piso: () => make(S => { for (let i = 0; i < 10; i++) plank(S, 0, -.035, -1.35 + i * .3, 2.99, .07, .286, 1); for (const x of [-1.2, 0, 1.2]) S.add(box(.12, .12, 2.96), { color: 0x6b4a30, ro: .9, kind: 3, m: M(x, -.13, 0) }); for (const x of [-1.38, 1.38]) for (const z of [-1.38, 1.38]) post(S, x, z, -2.2, -.07, .1); }),
  parede: () => make(S => { frame(S); boards(S, -1.44, 1.44, .1, 2.6); }),
  janela: () => make(S => { frame(S); boards(S, -1.44, -.6, .1, 2.6); boards(S, .6, 1.44, .1, 2.6); boards(S, -.6, .6, .1, .95); boards(S, -.6, .6, 2.05, 2.6); for (const y of [.95, 2.05]) S.add(box(1.3, .07, .17), { color: 0x7d5531, kind: 1, m: M(0, y, 0) }); for (const x of [-.6, .6]) S.add(box(.07, 1.1, .17), { color: 0x7d5531, kind: 2, m: M(x, 1.5, 0) }); S.add(box(.04, 1.1, .04), { color: 0x7d5531, kind: 2, m: M(0, 1.5, 0) }); S.add(box(1.2, .04, .04), { color: 0x7d5531, kind: 1, m: M(0, 1.5, 0) }); }),
  porta: () => make(S => { frame(S); boards(S, -1.44, -.62, .1, 2.6); boards(S, .62, 1.44, .1, 2.6); boards(S, -.62, .62, 2.16, 2.6); for (const x of [-.62, .62]) S.add(box(.09, 2.14, .17), { color: 0x7d5531, kind: 2, m: M(x, 1.1, 0) }); S.add(box(1.32, .09, .17), { color: 0x7d5531, kind: 1, m: M(0, 2.15, 0) }); }),
  folha: () => make(S => { for (let i = 0; i < 4; i++) plank(S, .145 + i * .285, 1.1, 0, .275, 1.98, .05, 2, { color: 0x8f5f33 }); for (const y of [.4, 1.75]) S.add(box(1.1, .11, .03), { color: 0x6b4a30, kind: 1, m: M(.57, y, -.036) }); S.add(box(1.4, .1, .03), { color: 0x6b4a30, kind: 1, m: M(.57, 1.08, -.036, 0, 0, .88) }); for (const z of [-.06, .06]) S.add(limb([1.02, 1.02, z], [1.02, 1.16, z], .014, .014, 6), { color: 0x2a2c30, ro: .4, me: .8 }); }), // dobradiça em x = 0
  telhado: () => make(S => { roof(S, 1, 1, 1); }), aba: () => make(S => { roof(S); }), oitao: () => make(S => { roof(S, 1, 0, 0, 1); }), fundo: () => make(S => { roof(S, 0, 0, 1, 1); }), // alto em -z, beiral em +z
  cerca: () => make(S => { for (const x of [-1.5, 0, 1.5]) post(S, x, 0, -.7, 1.25, .07); for (const y of [.35, .72, 1.08]) S.add(limb([-1.5, y + .03, .07], [1.5, y - .02, .07], .045, .04, 7), { ...BARK, color: 0x7a5636, kind: 1 }); }),
  bancada: () => make(S => { for (let i = 0; i < 4; i++) plank(S, 0, .84, -.3 + i * .2, 1.5, .08, .19, 1); for (const x of [-.64, .64]) for (const z of [-.3, .3]) S.add(box(.11, .82, .11), { color: 0x7d5531, kind: 2, m: M(x, .41, z) }); S.add(box(1.24, .06, .5), { color: 0x8f6338, kind: 1, m: M(0, .25, 0) }); S.add(box(1.26, .1, .05), { color: 0x7d5531, kind: 1, m: M(0, .74, -.3) });
    S.add(box(.52, .012, .13), { color: 0xb6bcc4, ro: .35, me: .9, m: M(-.3, .892, .05, 0, .5) }); S.add(box(.13, .035, .1), { color: 0x6b4a30, m: M(-.55, .9, .19, 0, .5) }); S.add(cyl(.016, .016, .3, 7), { color: 0x7a5432, kind: 1, m: M(.38, .9, .05, 0, .4, Math.PI / 2) }); S.add(box(.06, .06, .13), { color: 0x55585e, ro: .4, me: .8, m: M(.52, .915, -.01, 0, .4) }); }),
  forno: () => make(S => { sd = 77; for (let y = 0; y < 4; y++) for (let k = 0; k < 9; k++) { const a = k / 9 * 6.283 + y * .35, r = .5 - y * .035; if (y < 2 && Math.abs(((a + Math.PI / 2 + 9.42) % 6.283) - Math.PI) < .62) continue; S.add(lump(.21, .16, .18, .16, 1, k + y * 11), { ...STONE, tint: .7 + rnd() * .45, m: M(Math.cos(a) * r, .14 + y * .26, Math.sin(a) * r, 0, -a) }); } S.add(cyl(.45, .34, 1.0, 10), { color: 0x2a2320, ro: 1, m: M(0, .5, .06) }); S.add(lump(.46, .16, .46, .12, 1, 3), { ...STONE, m: M(0, 1.1, 0) }); S.add(cyl(.17, .13, .5, 9), { ...STONE, color: 0x5d5a57, m: M(0, 1.3, .08) }); S.add(box(.4, .04, .12), { color: 0xff7a1a, em: 2.2, m: M(0, .13, -.42) }); S.add(box(.46, .36, .04), { color: 0x120a07, ro: 1, m: M(0, .28, -.385) }); }),
  fogueira: () => make(S => { sd = 31; for (let k = 0; k < 10; k++) { const a = k / 10 * 6.283; S.add(lump(.12, .1, .1, .2, 1, k), { ...STONE, tint: .6 + rnd() * .4, m: M(Math.cos(a) * .48, .05, Math.sin(a) * .48, 0, -a) }); } for (let k = 0; k < 5; k++) { const a = k / 5 * 6.283 + .3; S.add(limb([Math.cos(a) * .36, .05, Math.sin(a) * .36], [Math.cos(a) * -.03, .34, Math.sin(a) * -.03], .055, .045, 7), { ...BARK, color: 0x3a261a }); } S.add(cyl(.33, .24, .07, 10), { color: 0xff5a10, em: 1.1, m: M(0, .03, 0) }); }),
  tocha: () => make(S => { S.add(sweep(spline([[0, -.02, 0], [.006, .2, -.004], [-.004, .42, .003], [0, .64, 0]]), t => mix(.022, .030, t), 18, 10, { round: true }), { color: 0x7a5432, kind: 10, ro: .75 }); // pano enrolado, encharcado de resina, com brasa por cima
    S.add(sweep(t => [0, .54 + t * .2, 0], (t, a) => mix(.036, .058, Math.sin(Math.min(1, t * 1.15) * 1.9)) * (1 + .07 * Math.sin(a * 3 + t * 34)), 16, 14, { round: true }), { color: 0x2b1a10, ro: 1, kind: 6 }); for (let i = 0; i < 4; i++) S.add(new T.TorusGeometry(.049 + i * .003, .0085, 5, 16), { color: i & 1 ? 0x4a3220 : 0x37241a, ro: 1, kind: 6, m: M(0, .565 + i * .038, 0, Math.PI / 2 + (i % 2 - .5) * .34, .1 * i) });
    S.add(new T.TorusGeometry(.04, .006, 5, 16), { color: 0x4a4744, kind: 8, me: .8, ro: .4, m: M(0, .53, 0, Math.PI / 2) }); for (let i = 0; i < 9; i++) { const a = i * 2.4, r = i ? .032 : 0; S.add(lump(.021, .017, .02, .3, 0, i + 2), { color: i % 3 ? 0xff5a12 : 0xffa23a, em: i % 3 ? 1.5 : 2.6, ro: 1, m: M(Math.cos(a) * r, .738 + (i ? 0 : .008), Math.sin(a) * r) }); } }),
  cama: () => make(S => { for (const x of [-.52, .52]) S.add(box(.09, .2, 2.05), { color: 0x7d5531, kind: 3, m: M(x, .26, 0) }); for (const z of [-1, 1]) { S.add(box(1.12, z < 0 ? .8 : .45, .08), { color: 0x8f6338, kind: 1, m: M(0, z < 0 ? .4 : .24, z) }); } const soft = (w, h, d, r) => { const g = new T.BoxGeometry(w, h, d, 8, 3, 10), P = g.attributes.position; for (let i = 0; i < P.count; i++) { const x = P.getX(i) / (w / 2), z = P.getZ(i) / (d / 2), k = 1 - r * (Math.pow(Math.abs(x), 6) + Math.pow(Math.abs(z), 6)); if (P.getY(i) > 0) P.setY(i, P.getY(i) * k + Math.sin(x * 5 + z * 7) * .008); } g.computeVertexNormals(); return g; }; S.add(soft(1, .2, 1.94, .3), { color: 0xcdb98c, ro: .95, kind: 6, m: M(0, .38, 0) }); S.add(soft(1.06, .24, 1.28, .3), { color: 0xc4431a, ro: .95, kind: 6, m: M(0, .4, .33) }); S.add(soft(.66, .16, .38, .5), { color: 0xeee6d6, ro: .95, kind: 6, m: M(0, .52, -.7, .1) }); }),
};
const small = {
  madeira: () => make(S => log(S, .46, .1, M(0, .1, 0, 0, 0, Math.PI / 2), { seg: 26, kind: 1, n: 11, seed: 2 })),
  tabua: () => make(S => { plank(S, 0, .025, -.03, .56, .045, .15, 1); plank(S, .02, .072, .04, .54, .045, .15, 1, { ry: .16 }); }),
  graveto: () => make(S => { const st = (pts, r, seed) => S.add(sweep(spline(pts), (t, a) => r * mix(1, .6, t) * (1 + .3 * Math.exp(-Math.pow((t - .45) / .04, 2)) + (noise3(t * 14 + seed, Math.cos(a) * 1.5, Math.sin(a) * 1.5) - .5) * .28), 20, 9, { round: true, flip: [0, 1, 0] }), { ...BARK, color: 0x75543a, kind: 1 }); st([[-.24, .025, .03], [-.1, .034, .008], [.06, .026, .012], [.24, .04, -.045]], .0185, 1); st([[.0, .03, .01], [.07, .06, .035], [.16, .1, .06]], .0105, 5); }),
  pedra: () => make(S => S.add(lump(.14, .1, .12, .2, 1, 4), { ...STONE, m: M(0, .09, 0) })),
  carvao: () => make(S => { S.add(lump(.12, .09, .1, .25, 1, 8), { color: 0x16161a, ro: .35, m: M(-.02, .08, 0) }); S.add(lump(.06, .05, .06, .25, 1, 2), { color: 0x101013, ro: .3, m: M(.12, .05, .06) }); }),
  ferro: () => make(S => { S.add(lump(.14, .1, .12, .2, 1, 6), { ...STONE, color: 0x6f665e, m: M(0, .09, 0) }); for (const [x, y, z] of [[.07, .14, -.07], [-.08, .12, -.06], [0, .18, .02], [.1, .1, .05], [-.05, .08, -.11]]) S.add(lump(.042, .036, .042, .2, 0, x * 99), { color: 0xc9783f, ro: .4, me: .5, m: M(x, y, z) }); }),
  lingote: () => make(S => { const g = box(.3, .08, .13, .02), P = g.attributes.position; for (let i = 0; i < P.count; i++) if (P.getY(i) > 0) { P.setX(i, P.getX(i) * .86); P.setZ(i, P.getZ(i) * .7); } g.computeVertexNormals(); S.add(g, { color: 0xc3c8cf, ro: .3, me: .9, m: M(0, .04, 0) }); }),
  fibra: () => make(S => { sd = 9; for (let i = 0; i < 15; i++) { const a = rnd() * 6.28, r = rnd() * .03; S.add(limb([Math.cos(a) * r - .2 + rnd() * .03, .05 + Math.sin(a) * r, 0], [.2, .05 + Math.sin(a) * r * 2.2, Math.cos(a) * r * 3], .008, .004, 5), { color: 0xc9a85a, ro: .95, kind: 6, tint: .7 + rnd() * .5 }); } S.add(cyl(.045, .045, .05, 8), { color: 0x7a5432, kind: 6, m: M(-.04, .05, 0, 0, 0, Math.PI / 2) }); }),
  muda: () => make(S => { S.add(lump(.07, .06, .07, .15, 1, 3), { color: 0x4a2a1a, ro: 1, m: M(0, .05, 0) }); S.add(limb([0, .08, 0], [.01, .3, .01], .009, .006, 5), { ...BARK }); for (let i = 0; i < 7; i++) { const a = i * 2.4, y = .17 + i * .026; S.add(ball(.05, 7, 5), { color: 0x6f9a34, ro: .7, kind: 6, tint: .8 + rnd() * .5, m: M(Math.cos(a) * .055, y, Math.sin(a) * .055, .3, a, .5, 1.1, .22, .6) }); } }),
  pequi: () => make(S => { S.add(ball(.075, 14, 10), { color: 0xb6b23a, ro: .5, kind: 5, m: M(0, .075, 0, 0, 0, 0, 1, .95, 1) }); S.add(ball(.05, 12, 8), { color: 0xf0b41e, ro: .45, m: M(.1, .05, .04) }); S.add(cyl(.007, .005, .05, 5), { ...BARK, m: M(0, .165, 0, 0, 0, .2) }); }),
  carne: () => make(S => meat(S, 0xd8655c, 0xf3c9b8, .4)), assado: () => make(S => meat(S, 0x7a3a18, 0xc07a3a, .32)),
  terra: () => make(S => { S.add(lump(.16, .09, .15, .16, 1, 5), { color: 0x7c3b20, ro: 1, kind: 4, m: M(0, .07, 0) }); S.add(lump(.06, .05, .05, .2, 0, 2), { color: 0x6a311a, ro: 1, kind: 4, m: M(.14, .04, .07) }); }),
};
function meat(S, a, b, ro) { S.add(sweep(t => [0, .1, mix(-.1, .12, t)], (t, q) => { const r = mix(.096, .04, t * t) * (1 + (noise3(Math.cos(q) * 1.6, t * 4, Math.sin(q) * 1.6) - .5) * .22); return [r, r * .88]; }, 16, 20, { round: true, flip: [1, 0, 0] }), { color: a, ro, kind: 5 }); S.add(new T.TorusGeometry(.075, .02, 7, 16), { color: b, ro, kind: 5, m: M(0, .1, -.085) }); S.add(limb([0, .1, .1], [0, .1, .23], .02, .018, 7), { color: 0xeee2cc, ro: .5 }); for (const x of [-.016, .016]) S.add(ball(.024, 8, 6), { color: 0xeee2cc, ro: .5, m: M(x, .1, .245) }); }

export function buildModels() {
  const g = {}; for (const k in PIECES) { sd = 5; g[k] = PIECES[k](); } for (const k in small) { sd = 5; g[k] = small[k](); }
  for (const k of EXTRA) g[k] = buildExtras(k); return Object.assign(g, buildTools());
}

const VS = /* glsl */`attribute vec3 color; attribute vec4 aMat,aI; attribute vec2 aBone;
mat2 r2(float a){ float c=cos(a),s=sin(a); return mat2(c,s,-s,c); }
uniform vec4 uRig,uRig2,uRig3; attribute vec3 aJ; // aJ: braço direito, braço esquerdo e pernas dobradas (2: abertas, a cavalo); só gente usa
void pose(inout vec3 p,inout vec3 n){ // aI = fase do passo, força do passo, cabeça. A parte quebrada do osso é o peso
  int b=int(aBone.x); if(b==0) return; float w=min(1.,fract(aBone.x)*1.03); vec3 p0=p,n0=n; bool two=uRig2.w==1.||uRig2.w==4., wing=uRig2.w==2.;
  if(b>7){ float s=p.x<0.?-1.:1., f=aJ.z, ow=b>8?w:0.; vec3 sh=vec3(.17,1.36,-.30), el=vec3(1.02,1.40,-.12), q=p, m=n; q.x*=s; m.x*=s; // asa: a dobra e depois o ombro; f fecha a asa contra o corpo
    vec3 e=q-el, g=m; e.z*=mix(1.,.42,f); mat2 r=r2(-1.05*f); e.yz=r*e.yz; g.yz=r*g.yz; r=r2(1.32*f); e.xz=r*e.xz; g.xz=r*g.xz; r=r2(mix(aJ.y,-1.25,f)); e.xy=r*e.xy; g.xy=r*g.xy; q=mix(q,e+el,ow); m=mix(m,g,ow);
    e=q-sh; g=m; e.z*=mix(1.,.6,f*(1.-ow)); r=r2(.75*f); e.xz=r*e.xz; g.xz=r*g.xz; r=r2(mix(aJ.x,.92,f)); e.xy=r*e.xy; g.xy=r*g.xy; q=mix(q,e+sh,b>8?1.:w); m=mix(m,g,b>8?1.:w); q.x*=s; m.x*=s; p=q; n=normalize(m); return; }
  if(b<5){ bool fr=b<3; vec2 o=fr?uRig.xy:uRig.zw; float ph=aI.x+(b==1||b==4?0.:3.1416), a=sin(ph)*aI.y, up=max(0.,cos(ph))*aI.y, kn=uRig2.z;
    if(two&&!fr) a=a*.8+(b==4?aJ.x:aJ.y); float bz=min(aJ.z,1.);
    if(kn>.01&&(fr||!two)){ float q=-(up*1.3+(two?bz*1.15:0.))*smoothstep(kn+.07,kn-.07,p0.y); p.yz=r2(q)*(p.yz-vec2(kn,o.y))+vec2(kn,o.y); n.yz=r2(q)*n.yz; if(two) a+=bz; }
    if(fr&&uRig2.w==4.){ mat2 r=r2(up*1.05*smoothstep(uRig3.z+.05,uRig3.z-.05,p0.y)); p.yz=r*(p.yz-uRig3.zw)+uRig3.zw; n.yz=r*n.yz; r=r2(-up*1.0*smoothstep(uRig3.x+.09,uRig3.x-.09,p0.y)); p.yz=r*(p.yz-uRig3.xy)+uRig3.xy; n.yz=r*n.yz; } // caçador de duas patas: joelho e tornozelo dobram ao erguer o pé
    if(wing) a+=(1.-aJ.z)*(fr?-.95:-1.15);
    p.yz=r2(a)*(p.yz-o)+o; n.yz=r2(a)*n.yz; if(two&&fr&&aJ.z>1.5){ mat2 sp=r2(b==1?-.62:.62); vec2 e=vec2(b==1?-.07:.07,o.x); p.xy=sp*(p.xy-e)+e; n.xy=sp*n.xy; } if(kn<.01) p.y+=up*.09*smoothstep(.4,.1,p0.y); }
  else if(b<7){ vec2 o=uRig2.xy; float a=-aI.z+(two?0.:sin(aI.x*2.)*aI.y*.12); p.yz=r2(a)*(p.yz-o)+o; n.yz=r2(a)*n.yz; if(b==6) p.y+=sin(aI.x*2.+1.)*aI.y*.02; }
  else p.x+=sin(uTime*(uRig2.w>1.5?1.5:3.+uRig.x*3.)+aI.x*.5-(uRig2.w>1.5?p.z*1.3:0.))*.16*max(0.,p.z-uRig.w-.08);
  p=mix(p0,p,w); n=normalize(mix(n0,n,w)); }
`;
// aI.w: 0 normal, 1 peça (junta neve), 2 na mão, 3 e 4 projeção válida e inválida, 5+ clarão de pancada
export function objMaterials(U) {
  const PIG = { uRig: { value: new T.Vector4(.47, -.3, .47, .4) }, uRig2: { value: new T.Vector4(.6, -.38, 0, 0) }, uRig3: { value: new T.Vector4() } }, P1 = { side: T.DoubleSide, uniforms: { ...U, ...PIG },
    vertexShader: 'uniform float uTime;\n' + VS + `varying vec3 vP,vN,vC,vO,vON; varying vec4 vM; varying vec3 vW;
void main(){ vec3 p=position,n=normal; pose(p,n); vO=position; vON=normal; vC=color; vM=aMat; vW=vec3(aI.w,aBone.y,fract(length(instanceMatrix[0].xyz)*43.7)); vec4 w=modelMatrix*instanceMatrix*vec4(p,1.); vP=w.xyz; vN=mat3(modelMatrix)*mat3(instanceMatrix)*n; gl_Position=projectionMatrix*viewMatrix*w; if(vW.x>1.5&&vW.x<2.5) gl_Position.z=gl_Position.z*.08-.92*gl_Position.w; }`,
    fragmentShader: COMMON + /* glsl */`varying vec3 vP,vN,vC,vO,vON; varying vec4 vM; varying vec3 vW;
// relevo a partir de uma altura em escala de objeto, projetada pelos três lados
vec4 tri(vec3 p,vec3 w){ return texture(uNoise,p.yz)*w.x+texture(uNoise,p.zx+.37)*w.y+texture(uNoise,p.xy+.71)*w.z; }
void main(){
  vec3 N=normalize(vN), V=normalize(cameraPosition-vP); if(dot(N,V)<0.) N=-N; vec3 a=vC; float ro=vM.x, me=vM.y, em=vM.z, ao=vW.y; int k=int(vM.w+.5); float bu=uFx[1]; if(k>12&&k<16){ me=0.; em=0.; }
  bool ghost=vW.x>2.5&&vW.x<4.5; if(ghost&&mod(floor(gl_FragCoord.x)+floor(gl_FragCoord.y),2.)<.5) discard;
  vec3 bw=abs(vON); bw=bw*bw*bw; bw/=bw.x+bw.y+bw.z+1e-4;
  if(k>=1&&k<=3){ // tábua e tora: veio ao longo do eixo, com poro e risco
    vec3 o=vO; vec2 g=k==1?vec2(o.x,o.y+o.z*1.3):k==2?vec2(o.y,o.x+o.z*1.3):vec2(o.z,o.x+o.y*1.3); float h=dot(vC,vec3(37.,71.,13.));
    float n=texture(uNoise,vec2(g.x*.11+h,g.y*1.7)).r, f=texture(uNoise,vec2(g.x*.35+h,g.y*7.)).a, c=texture(uNoise,vec2(g.x*.5+h,g.y*4.)).b; a*=(.5+.72*n+.3*f)*mix(.62,1.,c); ao*=mix(.75,1.,c); ro=min(1.,ro+.2*(f-.5)); N=normalize(N+(k==2?vec3(1.,0.,1.):vec3(0.,1.,.3))*(f-.5+(n-.5)*.6)*.45*bu);
  } else if(k==10){ // cabo torneado: veio fino, nós escuros e brilho de tanto uso
    float h=dot(vC,vec3(3.,7.,1.)), an=atan(vO.z,vO.x)*.159; vec4 q=texture(uNoise,vec2(vO.y*.55+h,an*2.+vO.y*.12)), f=texture(uNoise,vec2(vO.y*1.6+h,an*9.)); float w=sin((q.r*5.+an*3.)*18.)*.5+.5; float kn=smoothstep(.72,.98,texture(uNoise,vec2(vO.y*2.1+.2,an+.4)).r+.12*(f.a-.5));
    a*=.62+.42*w*f.a+.35*q.a; a=mix(a,a*vec3(.38,.30,.26),kn); ro+=.18*(f.a-.5)+.1*kn; N=normalize(N+vec3(.8,.12,.8)*(f.a-.5+(w-.5)*.22)*.42*bu);
  } else if(k==4||k==9){ // pedra: grão, mancha e rachadura; 9 é a lasca das ferramentas, vista de perto
float s=k==9?5.5:1.3; vec4 n=tri(vO*s+vC.r*3.,bw), m=tri(vO*s*3.1,bw), g=tri(vO*s*.32+.6,bw); float cr=smoothstep(.0,.4,tri(vO*s*.45+.3,bw).b); a*=(k==9?.72+.28*m.a+.22*n.r:.5+.5*m.a+.5*n.r)*(.8+.4*g.r)*mix(.62,1.,cr); a*=mix(vec3(1.),mix(vec3(1.10,.98,.86),vec3(.90,.98,1.08),g.a),.7); ao*=mix(.8,1.,cr); ro=clamp(ro+.45*(m.a-.5),.2,1.); N=normalize(N+(vec3(n.r,m.r,n.a)-.5)*(k==9?.55:.8)*bu);
    if(k==9){ float fl=step(.80,m.r)*step(.55,n.a); ro=mix(ro,.16,fl); a+=fl*.09; } // cristal que brilha
  } else if(k==8){ // metal forjado: marca de martelo, risco de afiar e mancha de ferrugem
    vec4 n=tri(vO*4.,bw), m=tri(vO*vec3(9.,9.,2.),bw); float ru=smoothstep(.55,1.05,n.r*.7+m.r*.45)*smoothstep(.25,.45,ro)*.8; a*=.75+.5*n.a; a=mix(a,vec3(.20,.085,.035),ru*.7); me*=1.-ru*.8; ro=clamp(ro+.22*(m.a-.5)+ru*.4,.12,1.); N=normalize(N+(vec3(n.r,m.r,n.a)-.5)*.22*bu);
  } else if(k==5){ vec4 n=tri(vO*4.,bw), f=tri(vO*13.,bw); a*=.78+.26*n.r+.2*f.a; a=mix(a,a*vec3(1.15,.80,.74),smoothstep(.5,.8,n.a)*.4); ro+=.16*(f.a-.5); N=normalize(N+(vec3(f.r,f.a,n.a)-.5)*.34*bu); }
  else if(k==7||k==11){ // couro: cada porco tem um tom; uns são malhados. Pelo curto e deitado, lama nas patas
    float v=vW.z; vec4 n=tri(vO*.85+v*7.,bw), f=texture(uNoise,vec2(vO.z*2.6+vO.y*.5,(vO.y*.8+abs(vO.x))*15.)), sk=tri(vO*6.,bw); vec3 ton=v<.45?vec3(1.):v<.75?vec3(.66,.58,.52):vec3(1.04,1.,.95);
    a*=ton*(.72+.34*n.a+.24*sk.a); float sp=smoothstep(.50,.63,n.r+.20*(f.a-.5))*step(.38,v); a=mix(a,vec3(.075,.05,.042)*(.7+.6*f.a),sp*.88); a*=.84+.32*f.a; a=mix(a,a*vec3(.62,.50,.42),smoothstep(.34,.12,vO.y+(sk.r-.5)*.16)*.7); ro+=.2*(f.a-.5); N=normalize(N+(vec3((f.a-.5)*.5,f.a-.5,(sk.r-.5)*.8))*.55*bu);
    a+=pow(1.-max(dot(N,V),0.),3.)*f.a*.10*(1.-sp*.6); // pelo contra a luz
  } else if(k==6){ // pano e couro cru: trama cruzada
    vec3 q=vO*vec3(1.,1.,.55)*430.; float w=(sin(q.x+q.y)*sin(q.z-q.y)); float nr=smoothstep(3.,.8,length(cameraPosition-vP)); vec4 n=tri(vO*3.,bw), f=tri(vO*11.,bw); a*=(.72+.36*n.r+.22*f.a)*(1.+.13*w*nr); ro=min(1.,ro+.1); N=normalize(N+((vec3(f.r,n.a,f.a)-.5)*.5+vec3(w,-w,w)*.10*nr)*bu); }
  else if(k==17){ float v=vW.z; vec4 n=tri(vO*4.,bw); vec2 q=vec2(vO.x+vO.z,vO.y)*24.; float w=step(.72,fract(q.x))*.5+step(.72,fract(q.y))*.5; vec3 t=v<.25?vec3(1.):v<.5?vec3(.30,1.6,5.2):v<.75?vec3(.42,2.6,1.4):vec3(1.25,3.4,1.3); a*=t*(.75+.4*n.r)*(1.-.5*w); } // camisa xadrez: cada pessoa tem uma cor
  else if(k==18){ float f=pow(1.-max(dot(N,V),0.),2.); vec4 n=tri(vO*6.,bw); a*=.5+.6*n.a; em*=.35+.5*f+.35*n.r+.12*sin(uTime*1.3+vP.x); ro=.08+.12*n.a; }
  else if(k==19){ // onça: rosetas
    vec2 g=(bw.x>.45?vO.zy:bw.y>.45?vO.zx:vO.xy)*vec2(12.,14.), i=floor(g); float r=1.; for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 c=i+vec2(x,y); float h=fract(sin(dot(c,vec2(127.1,311.7)))*43758.5); vec2 d=c+.5+(vec2(h,fract(h*57.))-.5)*.5-g; float l=length(d)+(texture(uNoise,g*.11).a-.5)*.3; r=min(r,min(abs(l-.31)+step(.86,h)*.0,l+.1)); }
    vec4 f=texture(uNoise,vec2(vO.z*2.6,(vO.y+abs(vO.x))*15.)); a=mix(a*(.8+.4*f.a),vec3(.03,.02,.014),smoothstep(.17,.09,r)*.95); N=normalize(N+(vec3(f.a,f.a,f.r)-.5)*.3*bu); }
  else if(k==20){ // escama: placas em fiadas desencontradas, maiores no dorso, com brilho na crista de cada uma
    vec2 q=(bw.x>.45?vO.zy:bw.y>.45?vO.zx:vec2(vO.x,vO.y))*vec2(31.,36.); float R=floor(q.y); q.x+=mod(R,2.)*.5; vec2 u=vec2(fract(q.x)-.5,fract(q.y)); float h=fract(sin(dot(vec2(floor(q.x),R),vec2(127.1,311.7)))*43758.5), e=length(vec2(u.x*1.05,(u.y-.62)*.8)), near=smoothstep(26.,5.,length(cameraPosition-vP)); vec4 n=tri(vO*1.7,bw), f=tri(vO*9.,bw);
    float c=smoothstep(.56,.34,e); a*=(.62+.5*n.r+.22*f.a)*mix(1.,mix(.58,1.,c)*(.86+.28*h),near); ao*=mix(1.,mix(.6,1.,c),near); ro=clamp(ro+.2*(f.a-.5)-.10*c*near,.2,1.); N=normalize(N+(bw.x>.45?vec3(0.,u.y-.5,u.x):bw.y>.45?vec3(u.y-.5,0.,u.x):vec3(u.x,u.y-.5,0.))*c*.75*near*bu+(vec3(n.r,f.r,n.a)-.5)*.3*bu); }
  else if(k==21){ // couro de dinossauro: escama miúda e irregular, dobras largas na pele e placas maiores salpicadas
    vec2 q=(bw.x>.45?vO.zy:bw.y>.45?vO.zx:vec2(vO.x,vO.y)); float ds=length(cameraPosition-vP), fw=length(fwidth(vO)), near=smoothstep(22.,4.,ds)*smoothstep(.013,.004,fw); vec4 w=tri(vO*vec3(1.1,1.1,2.6),bw), n=tri(vO*4.3,bw), f=tri(vO*15.,bw); q+=(w.ra-.5)*.10; q*=vec2(58.,66.); float R=floor(q.y); q.x+=mod(R,2.)*.5; vec2 u=vec2(fract(q.x),fract(q.y))-.5; float h=fract(sin(dot(vec2(floor(q.x),R),vec2(127.1,311.7)))*43758.5), c=smoothstep(.52,.26,length(u)+(h-.5)*.12);
    float fold=smoothstep(.40,.16,abs(w.r-.5)*2.+n.b*.25)*.8; float fa=mix(.55,f.a,near); a*=(.86+.18*n.r+.10*fa)*(1.-.26*fold)*mix(1.,mix(.76,1.06,c)*(.92+.16*h),near); a=mix(a,a*vec3(1.12,.95,.78),smoothstep(.5,.8,w.a)*.5); ao*=(1.-.25*fold)*mix(1.,mix(.78,1.,c),near); ro=clamp(ro+.22*(f.a-.5)-.07*c*near,.25,1.);
    N=normalize(N+(bw.x>.45?vec3(0.,u.y,u.x):bw.y>.45?vec3(u.y,0.,u.x):vec3(u.x,u.y,0.))*c*.55*near*bu+(vec3(n.r,f.r,n.a)-.5)*mix(.03,.14,near)*bu+(vec3(w.a,w.r,w.b)-.5)*.30*bu); }
  else if(k>=12&&k<=15){
    float ds=length(cameraPosition-vP), h=0.; vec2 q=vec2(vM.z,vM.y); vec4 n,m; if(k==12){ n=tri(vO*.31,bw); m=tri(vO*.95,bw); } else { n=texture(uNoise,q*1.1+.2); m=texture(uNoise,q*3.7); } // na parede, a posição nela basta e custa um terço
    if(k==12){ // rocha da caverna: camadas, fissuras, piso de terra batida e manchas úmidas
      vec4 g=tri(vO*2.7,bw); float st=texture(uNoise,vec2(.31,vO.y*.11+n.r*.12)).r, fl=smoothstep(.55,.85,vON.y), cr=smoothstep(0.,.45,m.b); a=mix(vec3(.205,.150,.118),vec3(.36,.285,.225),st)*(.45+.6*g.a+.35*m.r)*mix(.5,1.,cr); a=mix(a,vec3(.30,.185,.115)*(.45+.75*g.a),fl*.85);
      float wt=smoothstep(.58,.78,n.a*.6+m.r*.45); a*=1.-.45*wt; ro=mix(mix(.92,.8,g.r),.24,wt); ao*=mix(.6,1.,cr); h=(m.r*.09+g.a*.035)*(1.-fl*.6)+cr*.03;
    } else if(k==13){ // alvenaria: blocos desencontrados, junta funda, musgo e escorrido
      float R=floor(q.y/.40); vec2 c=vec2(.72,.40), p=vec2(q.x+mod(R,2.)*.36+fract(sin(R*12.9)*43.7)*.25,q.y), id=floor(p/c), u=p-id*c, e=min(u,c-u); float rn=fract(sin(dot(id,vec2(127.1,311.7)))*43758.5), j=smoothstep(.006,.05,min(e.x,e.y)+(m.a-.5)*.04);
      a*=mix(.58+.5*rn,.80,smoothstep(20.,140.,ds)*.6)*(.45+.55*m.a+.45*n.r)*mix(vec3(1.06,.99,.90),vec3(.94,1.,1.06),fract(rn*7.)); a*=mix(mix(.40,.80,smoothstep(12.,90.,ds)),1.,j); a*=1.-.35*smoothstep(.55,.8,texture(uNoise,vec2(q.x*.21,q.y*.022)).r); ao*=mix(.55,1.,j); h=j*.045+m.a*.02+rn*.012;
      float mo=smoothstep(.52,.74,n.r*.55+m.r*.3+smoothstep(2.4,0.,q.y)*.22*(1.-abs(vON.y))+max(vON.y,0.)*.10)*(1.-bioAt(vP.xz)); a=mix(a,vec3(.075,.105,.030)*(.5+m.a),mo*.62*step(.89,vM.x)); // ro abaixo de .89: lado de dentro, onde o musgo não pega
    } else if(k==14){ // reboco caiado que descasca e mostra o tijolo de adobe
      vec4 big=texture(uNoise,q*vec2(.113,.171)+vP.xz*.0031), md=texture(uNoise,q*vec2(.37,.43)+.4); float br=smoothstep(.0,.035,big.r*.55+big.a*.35+md.r*.28+(m.a-.5)*.10+smoothstep(1.,0.,q.y)*.16-.745), R=floor(q.y/.13); vec2 c=vec2(.36,.13), p=vec2(q.x+mod(R,2.)*.18,q.y), id=floor(p/c), u=p-id*c, e=min(u,c-u); float rn=fract(sin(dot(id,vec2(127.1,311.7)))*43758.5), j=smoothstep(.003,.022,min(e.x,e.y)+(m.a-.5)*.012); vec3 ad=vec3(.33,.155,.085)*(.6+.55*rn)*(.6+.5*m.a)*mix(.45,1.,j);
      a*=(.78+.22*n.a+.14*m.r)*(1.-.30*smoothstep(.5,.8,texture(uNoise,vec2(q.x*.3,q.y*.03)).r)); a=mix(a,vec3(.36,.185,.105),smoothstep(1.3,.0,q.y+(md.r-.5)*1.4)*.6); a=mix(a,ad,br); ro=.93; h=(1.-br)*.028+br*j*.012+m.a*.006; ao*=1.-.3*br*(1.-j);
    } else { // telha de barro: canais alternados, cada fiada cobre a de baixo
      float R=floor(q.y/.34), C2=floor(q.x/.21), rn=fract(sin(dot(vec2(C2,R),vec2(127.1,311.7)))*43758.5), u=fract(q.x/.21), v=fract(q.y/.34), w=sin(u*PI); h=w*.05+v*.018; a*=(.55+.65*rn)*(.6+.5*m.a)*mix(.32,1.,smoothstep(.1,.55,w))*mix(.55,1.,smoothstep(0.,.12,v)); a=mix(a,vec3(.16,.155,.10)*(.6+m.a),smoothstep(.52,.72,n.r*.6+m.r*.45)*.6); ao*=mix(.55,1.,w); }
    float fd=smoothstep(k==12?60.:46.,8.,ds)*bu; if(fd>.01){ vec3 dx=dFdx(vP), dy=dFdy(vP), r1=cross(dy,N), r2=cross(N,dx); float det=dot(dx,r1); N=normalize(abs(det)*N-sign(det)*(dFdx(h)*r1+dFdy(h)*r2)*fd*1.4); }
  }
  float sn=vW.x>.5&&vW.x<1.5?bioAt(vP.xz)*(1.-cavern(vP))*smoothstep(.62,.85,N.y+(texture(uNoise,vP.xz*.5).r-.5)*.4)*step(0.,vN.y):0.; a=mix(a,vec3(.84,.88,.95),sn*.93); ro=mix(ro,.72,sn);
  a=mix(vec3(.8),a,uFx[0]); if(ghost) a=vW.x<3.5?vec3(.25,.75,.3):vec3(.85,.12,.06);
  float sh=shadowAt(vP,N); if(vW.x>.5&&vW.x<1.5) ao*=mix(.6,1.,smoothstep(-.02,.4,vO.y));
  sh*=mix(1.,smoothstep(.12,.62,ao),uFx[3]*.65); // sombra de contato: a dobra também perde o sol
  vec3 c=lit(vP,N,V,a,ro,me,ao,sh,k==11?.42:k==7?.10:k==5?.22:k==6?.12:0.,k==11?vec3(.78,.27,.17):k==5||k==7?vec3(.75,.2,.11):a)+vC*em*(.8+.2*sin(uTime*9.+vP.x*7.));
  if(vW.x>=5.) c=mix(c,vec3(2.6,.35,.2),(vW.x-5.)*.6); if(ghost) c=a*1.5;
  if(vW.x>1.5&&vW.x<2.5) c+=a*(1.-me*.5)*env(normalize(N+V),6.)*ao*.55; // o corpo e o chão devolvem luz para a mão
  gl_FragColor=vec4(applyFog(c,vP),vW.x>1.5&&vW.x<2.5?0.:1.);
}` };
  const P2 = { side: T.DoubleSide, colorWrite: false, uniforms: { uTime: U.uTime, ...PIG }, vertexShader: 'uniform float uTime;\n' + VS + 'void main(){ vec3 p=position,n=normal; pose(p,n); gl_Position=projectionMatrix*viewMatrix*modelMatrix*instanceMatrix*vec4(p,1.)+vec4(0.,0.,0.,0.*(color.x+aMat.x+aBone.y)); }', fragmentShader: 'void main(){ gl_FragColor=vec4(1.); }' };
  const mk = R => ({ mat: new T.ShaderMaterial({ ...P1, uniforms: { ...U, ...R } }), dep: new T.ShaderMaterial({ ...P2, uniforms: { uTime: U.uTime, ...R } }) });
  // cada bicho tem suas juntas: mesmo programa, só mudam dois valores
  return { ...mk(PIG), rig: g => mk({ uRig: { value: new T.Vector4(...g.rig) }, uRig2: { value: new T.Vector4(...g.rig2) }, uRig3: { value: new T.Vector4(...(g.rig3 || [0, 0, 0, 0])) } }) };
}
const share = g => { const o = new T.BufferGeometry(); o.index = g.index; for (const k in g.attributes) o.attributes[k] = g.attributes[k]; return o; };
export { share };
// Um lote desenha muitas cópias da mesma peça de uma vez
export class Batch {
  constructor(geo, mats, cap, scene, shadowScene) {
    this.cap = cap; this.geo = share(geo); this.ai = new T.InstancedBufferAttribute(new Float32Array(cap * 4), 4); this.geo.setAttribute('aI', this.ai); if (geo.rig2?.[3] === 1 || geo.wing) { this.aj = new T.InstancedBufferAttribute(new Float32Array(cap * 3), 3); this.geo.setAttribute('aJ', this.aj); }
    const mk = (mat, sc) => { const m = new T.InstancedMesh(this.geo, mat, cap); m.frustumCulled = false; m.count = 0; m.visible = false; sc.add(m); return m; };
    this.m = mk(mats.mat, scene); this.d = shadowScene ? mk(mats.dep, shadowScene) : null; if (this.d) this.d.instanceMatrix = this.m.instanceMatrix; this.n = 0;
  }
  begin() { this.n = 0; }
  put(mx, a = 0, b = 0, c = 0, w = 0, j) { if (this.n >= this.cap) return; if (this.aj) this.aj.array.set(j || [0, 0, 0], this.n * 3); mx.toArray(this.m.instanceMatrix.array, this.n * 16); this.ai.array.set([a, b, c, w], this.n * 4); this.n++; }
  end() { const n = this.n; this.m.count = n; this.m.visible = n > 0; if (this.d) { this.d.count = n; this.d.visible = n > 0; } if (!n) return; for (const [a, k] of [[this.m.instanceMatrix, 16], [this.ai, 4], ...(this.aj ? [[this.aj, 3]] : [])]) { a.clearUpdateRanges(); a.addUpdateRange(0, n * k); a.needsUpdate = true; } }
}

// Fogo: cada chama são dois cartões virados para a câmera, um halo macio e a labareda. A labareda soma cinco línguas que sobem, afinam e se soltam
export function makeFire(U, scene) {
  const cap = 48, g = new T.InstancedBufferGeometry(), q = new T.BufferGeometry(); q.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1, -1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]); g.attributes.position = q.attributes.position; const A = new T.InstancedBufferAttribute(new Float32Array(cap * 4), 4); g.setAttribute('aF', A);
  const m = new T.Mesh(g, new T.ShaderMaterial({ transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.CustomBlending, blendEquation: T.AddEquation, blendSrc: T.OneFactor, blendDst: T.SrcAlphaFactor, blendSrcAlpha: T.ZeroFactor, blendDstAlpha: T.OneFactor, uniforms: { uTime: U.uTime, uNoise: U.uNoise }, // o miolo cobre um pouco o que está atrás: assim o fogo aparece também de dia

    vertexShader: `attribute vec4 aF; varying vec3 q; varying float s; void main(){ q=position; s=fract(aF.x*.37+aF.z*.73)*7.; vec3 r=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]), u=vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1]), p=aF.xyz;
  if(q.z>.5) p+=(r*q.x+u*q.y)*aF.w*2.6+vec3(0.,aF.w*.55,0.); else p+=r*q.x*aF.w*.78+normalize(vec3(0.,1.,0.)+u*.35)*(q.y*2.05-.16)*aF.w; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`,
    fragmentShader: `uniform sampler2D uNoise; uniform float uTime; varying vec3 q; varying float s;
void main(){ float t=uTime+s*3., fl=.86+.14*sin(t*13.)*sin(t*7.3);
  if(q.z>.5){ float d=max(0.,1.-length(q.xy)); vec3 g=vec3(1.,.36,.07)*d*d*d*.42*fl; for(int i=0;i<4;i++){ float k=float(i), a=fract(t*(.21+.05*k)+k*.37); vec2 e=vec2(sin(k*2.4+a*5.+s)*(.10+.22*a),-.34+a*1.15); g+=vec3(3.4,1.25,.22)*smoothstep(.022,.0,length((q.xy-e)*vec2(1.,.62)))*(1.-a)*smoothstep(0.,.1,a); } gl_FragColor=vec4(g,1.); return; } // e as fagulhas que sobem // halo no ar em volta
  float y=q.y, up=y*y; // o ar quente puxa a chama para cima e a dobra
  float sw=(texture2D(uNoise,vec2(s*.31+.13,y*.10-t*.13)).r-.5)*1.5+(texture2D(uNoise,vec2(s*.57,y*.27-t*.33)).a-.5)*.55;
  float x=q.x*1.15+sw*smoothstep(.05,1.,y)*.75, f=0.;
  for(int i=0;i<5;i++){ float k=float(i), a=t*(1.05+.17*k)+k*1.7+s, c=(k-2.)*.17+.07*sin(a*2.1), h=(i==2?.98:.66-.10*abs(k-2.))*(.82+.18*sin(a*3.7+k)), v=y/h, w=mix(.30,.02,smoothstep(.0,1.,v))*(.55+1.6*v*exp(-v*2.2))*1.35; f=max(f,(1.-smoothstep(.25,1.,abs(x-c*(1.-v*.75))/w))*smoothstep(1.03,.62,v)); }
  float n=texture2D(uNoise,vec2(x*.34+s,y*.36-t*.62)).a, n2=texture2D(uNoise,vec2(x*.75-s,y*.8-t*1.05)).r; f*=smoothstep(.02,.30,f*1.35-up*.55*(n*1.1)-y*.28*n2); f*=smoothstep(0.,.07,y);
  float core=f*(1.-y*.72)*(1.-.35*abs(x));
  vec3 c=mix(vec3(.95,.10,.012),vec3(2.7,.72,.07),smoothstep(.05,.38,core)); c=mix(c,vec3(4.4,2.35,.62),smoothstep(.34,.66,core)); c=mix(c,vec3(5.2,4.3,2.4),smoothstep(.66,.98,core)*.8);
  c=mix(c,vec3(.25,.45,1.9),smoothstep(.16,.0,y)*smoothstep(.15,.5,f)*(1.-smoothstep(.5,.9,core))*.65); // pé azulado
  gl_FragColor=vec4(c*f*fl,1.-f*.55); }` }));
  m.frustumCulled = false; m.renderOrder = 7; m.visible = false; scene.add(m);
  return { set(list) { const n = Math.min(cap, list.length); for (let i = 0; i < n; i++) A.array.set(list[i], i * 4); A.needsUpdate = true; g.instanceCount = n; m.visible = n > 0; }, mesh: m };
}

// Ícones: cada item é fotografado uma vez numa folha única, usada pela mochila e pela barra
export const ICN = 9;
export function makeIcons(renderer, models, noise, list) {
  const S = 112, N = ICN, rt = new T.WebGLRenderTarget(S * N, S * N, { depthBuffer: true, samples: 4 }), sc = new T.Scene(), cam = new T.OrthographicCamera(-1, 1, 1, -1, .1, 20); cam.position.set(2.4, 2.1, 3.4); cam.lookAt(0, 0, 0);
  const mat = new T.ShaderMaterial({ side: T.DoubleSide, uniforms: { uNoise: { value: noise } }, vertexShader: 'attribute vec3 color; attribute vec4 aMat; attribute vec2 aBone; varying vec3 n,c,o; varying vec4 m; varying float ao; void main(){ ao=aBone.y; n=normalize(mat3(modelMatrix)*normal); c=color; m=aMat; o=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: 'uniform sampler2D uNoise; varying vec3 n,c,o; varying vec4 m; varying float ao; void main(){ vec3 N=normalize(n), V=normalize(vec3(2.4,2.1,3.4)); if(dot(N,V)<0.) N=-N; float k=m.w>9.5?0.:m.w; vec2 g=k<1.5?vec2(o.x,o.y+o.z*1.3):k<2.5?vec2(o.y,o.x+o.z*1.3):vec2(o.z,o.x+o.y); float t=k>.5&&k<3.5?.55+.9*texture2D(uNoise,vec2(g.x*.11+c.r*9.,g.y*1.7)).r:k>3.5?.7+.6*texture2D(uNoise,(o.xz+o.y)*1.3).a:1.; vec3 a=c*t*(.35+.65*ao); float l=max(dot(N,normalize(vec3(.5,.9,.45))),0.), r=max(dot(N,normalize(vec3(-.8,.2,.3))),0.); float s=pow(max(dot(N,normalize(normalize(vec3(.5,.9,.45))+V)),0.),mix(8.,60.,1.-m.x)); vec3 f=a*(.34+vec3(1.45,1.32,1.12)*l+vec3(.3,.4,.6)*r)+s*mix(.06,.9,m.y)*mix(vec3(1.),c,m.y)+c*m.z; f=f/(1.+f*.35); gl_FragColor=vec4(pow(f,vec3(1./2.2)),1.); }' });
  const mesh = new T.Mesh(undefined, mat); sc.add(mesh); const q = new T.Matrix4(); renderer.setRenderTarget(rt); renderer.setClearColor(0, 0); renderer.clear(); renderer.autoClear = false; const at = {};
  list.forEach(([id, model, rot], i) => {
    const g = models[model]; mesh.geometry = g; mesh.rotation.set(...rot); mesh.scale.setScalar(1); mesh.position.set(0, 0, 0); mesh.updateMatrixWorld(); cam.updateMatrixWorld(); q.multiplyMatrices(cam.matrixWorldInverse, mesh.matrixWorld);
    const b = new T.Box3(), v = new T.Vector3(), P = g.attributes.position; for (let k = 0; k < P.count; k++) if (!(model === 'piso' && P.getY(k) < -.3)) b.expandByPoint(v.fromBufferAttribute(P, k).applyMatrix4(q));
    const s = 1.8 / Math.max(b.max.x - b.min.x, b.max.y - b.min.y), c = b.getCenter(v); cam.left = c.x - 1 / s; cam.right = c.x + 1 / s; cam.bottom = c.y - 1 / s; cam.top = c.y + 1 / s; cam.near = -b.max.z - 1; cam.far = -b.min.z + 1; cam.updateProjectionMatrix();
    const x = i % N, y = i / N | 0; rt.viewport.set(x * S, y * S, S, S); rt.scissor.set(x * S, y * S, S, S); rt.scissorTest = true; renderer.setRenderTarget(rt); renderer.render(sc, cam); at[id] = [x, y];
  });
  rt.scissorTest = false; rt.viewport.set(0, 0, S * N, S * N); renderer.setRenderTarget(rt); const px = new Uint8Array(S * S * N * N * 4); renderer.readRenderTargetPixels(rt, 0, 0, S * N, S * N, px); renderer.setRenderTarget(null); renderer.autoClear = true;
  const c = document.createElement('canvas'); c.width = c.height = S * N; const x2 = c.getContext('2d'), im = x2.createImageData(S * N, S * N); for (let y = 0; y < N; y++) for (let r = 0; r < S; r++) { const a = (y * S + r) * S * N * 4; im.data.set(px.subarray(a, a + S * N * 4), (y * S + S - 1 - r) * S * N * 4); } x2.putImageData(im, 0, 0); rt.dispose(); mat.dispose();
  return { url: c.toDataURL(), pos: id => { const [x, y] = at[id]; return `${x / (N - 1) * 100}% ${y / (N - 1) * 100}%`; } };
}

// Sopro de dragão: um jato contínuo da boca até o alvo, sempre de frente para a câmera, com turbulência correndo por dentro
export function makeBreath(U, scene) {
  const cap = 5, g = new T.InstancedBufferGeometry(), N = 12, p = [], ix = []; for (let i = 0; i <= N; i++) p.push(-1, i / N, 0, 1, i / N, 0); for (let i = 0; i < N; i++) { const a = i * 2; ix.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } g.setIndex(ix); g.setAttribute('position', new T.Float32BufferAttribute(p, 3));
  const A = new T.InstancedBufferAttribute(new Float32Array(cap * 4), 4), B = new T.InstancedBufferAttribute(new Float32Array(cap * 4), 4); g.setAttribute('aA', A); g.setAttribute('aB', B); g.instanceCount = 0;
  const m = new T.Mesh(g, new T.ShaderMaterial({ transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.CustomBlending, blendEquation: T.AddEquation, blendSrc: T.OneFactor, blendDst: T.SrcAlphaFactor, blendSrcAlpha: T.ZeroFactor, blendDstAlpha: T.OneFactor, uniforms: { uTime: U.uTime, uNoise: U.uNoise },
    vertexShader: `uniform float uTime; attribute vec4 aA,aB; varying vec3 q; varying vec2 k; // aA: boca e quanto já saiu; aB: alvo e largura na ponta
void main(){ float y=position.y*aA.w, L=length(aB.xyz-aA.xyz); vec3 d=(aB.xyz-aA.xyz)/L, p=mix(aA.xyz,aB.xyz,y); p.y-=sin(y*3.14)*L*.035; vec3 s=normalize(cross(d,cameraPosition-p)); float w=aB.w*mix(.10,1.,pow(y,.75)); p+=s*position.x*w; q=vec3(position.x,position.y,y); k=vec2(L,w); gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`,
    fragmentShader: `uniform sampler2D uNoise; uniform float uTime; varying vec3 q; varying vec2 k;
void main(){ float t=uTime, al=q.z*k.x/k.y; vec4 n=texture(uNoise,vec2(q.x*.30,al*.13-t*1.05)), m=texture(uNoise,vec2(q.x*.75+.3,al*.31-t*1.9+n.r*.12));
  float r=abs(q.x+(n.r-.5)*.5*q.z), b=n.r*.6+m.a*.4, d=1.-r*1.25+(b-.56)*2.6*mix(.35,1.,q.z)-smoothstep(.72,1.,q.y)*(.5+.6*m.r); d=clamp(d*1.25,0.,1.); float hot=smoothstep(.55,1.,d)*mix(1.,.45,q.z);
  vec3 c=mix(vec3(.85,.10,.01),vec3(2.1,.62,.07),smoothstep(.15,.75,d)); c=mix(c,vec3(3.0,1.9,.62),hot*hot); c*=.45+1.0*m.a; c=mix(c,vec3(.16,.08,.05),smoothstep(.55,.9,q.z)*smoothstep(.5,.15,d)*.7);
  float a=smoothstep(.0,.35,d); gl_FragColor=vec4(c*a,1.-a*.85); }` })); m.frustumCulled = false; m.renderOrder = 9; m.visible = false; scene.add(m);
  return { set(list) { const n = Math.min(cap, list.length); for (let i = 0; i < n; i++) { A.array.set(list[i].slice(0, 4), i * 4); B.array.set(list[i].slice(4), i * 4); } A.needsUpdate = B.needsUpdate = true; g.instanceCount = n; m.visible = n > 0; } };
}
