import * as T from '../vendor/three.module.min.js';
import { sites, reach, toWorld, toLocal, mineAt, heightAt, veins, isGone, hash } from './world.js';
import { Batch } from './models.js';
import { make } from './sculpt.js';
import { buildVillage, buildMine } from './ruins.js';
import { buildCastle, SIZE } from './castle.js';
import { buildCave, caveFloor, caveWall, caveRoof, hollow } from './cave.js';

// Vilas, castelos e minas no mundo: o que é sólido, o que há nos baús e o que precisa ser desenhado.
const KIT = {}, NONE = [];
export const STAGES = [['vila', () => { KIT.vila = buildVillage(); }], ['castelo', () => { KIT.castelo = buildCastle(); }], ['mina', () => { KIT.mina = buildMine(); }], ['caverna', () => { KIT.cave = make(S => S.add(buildCave(), { color: 0xffffff, kind: 12, ro: .9 })); }]];

// volumes sólidos já girados e no lugar certo do mundo
// repartidos em quadrados de 16 m: o castelo tem perto de mil, e só interessam os que estão ao alcance
const CS = 16, EMPTY = { box: NONE, ring: NONE, roof: NONE }; function solid(s, x, z) { return (s.sol || build(s)).get(Math.floor(x / CS) * 1e5 + Math.floor(z / CS)) || EMPTY; }
function build(s) {
  const K = KIT[s.t]; if (!K) return new Map();
  const turn = (x0, z0, x1, z1) => { const [a, b] = toWorld(s, x0, z0), [c, d] = toWorld(s, x1, z1); return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)]; };
  const A = {
    box: K.box.map(([x0, y0, z0, x1, y1, z1]) => { const [a, b, c, d] = turn(x0, z0, x1, z1); return [a, y0 + s.h, b, c, y1 + s.h, d]; }),
    ring: K.ring.map(([x, z, r, y0, y1]) => { const [a, b] = toWorld(s, x, z); return [a, b, r, y0 + s.h, y1 + s.h]; }),
    roof: K.roof.map(([x0, z0, x1, z1, h, broken]) => [...turn(Math.min(x0, x1), Math.min(z0, z1), Math.max(x0, x1), Math.max(z0, z1)), h + s.h, broken]),
  }, C = new Map(), put = (k, q, x0, z0, x1, z1) => { for (let i = Math.floor((x0 - 6) / CS); i <= Math.floor((x1 + 6) / CS); i++) for (let j = Math.floor((z0 - 6) / CS); j <= Math.floor((z1 + 6) / CS); j++) { const id = i * 1e5 + j; let c = C.get(id); if (!c) C.set(id, c = { box: [], ring: [], roof: [] }); c[k].push(q); } };
  for (const b of A.box) put('box', b, b[0], b[2], b[3], b[5]); for (const r of A.ring) put('ring', r, r[0] - r[2], r[1] - r[2], r[0] + r[2], r[1] + r[2]); for (const r of A.roof) put('roof', r, r[0], r[1], r[2], r[3]); return (s.sol = C);
}
let lx = 1e9, lz = 1e9, list = [];
export function sitesNear(x, z) { if (Math.hypot(x - lx, z - lz) > 12) { lx = x; lz = z; list = sites(x, z, 110); } return list; }
export const forget = () => { lx = 1e9; };
const close = (x, z) => { let any = null; for (const s of sitesNear(x, z)) if (reach(s, x, z) < s.r0 + 6) any = s; return any; };
// altura do apoio de alvenaria debaixo de um ponto
export function stand(x, z, y, h) { const s = close(x, z); if (!s) return h; const K = solid(s, x, z); for (const b of K.box) if (b[4] > h && b[4] <= y + .56 && x > b[0] - .1 && x < b[3] + .1 && z > b[2] - .1 && z < b[5] + .1) h = b[4]; for (const r of K.ring) if (r[4] > h && r[4] <= y + .56 && Math.hypot(x - r[0], z - r[1]) < r[2]) h = r[4]; return h; }
export function ceiling(x, z, y) { const s = close(x, z); let top = 1e9; if (s) for (const b of solid(s, x, z).box) if (b[1] > y + 1 && b[1] < top && x > b[0] - .15 && x < b[3] + .15 && z > b[2] - .15 && z < b[5] + .15) top = b[1]; return top; }
export function shove(b, rad, high) {
  const s = close(b.x, b.z); if (!s) return; const K = solid(s, b.x, b.z);
  for (const r of K.ring) { if (b.y >= r[4] - .3 || b.y + high < r[3]) continue; const dx = b.x - r[0], dz = b.z - r[1], d = Math.hypot(dx, dz), q = r[2] + rad; if (d < q && d > 1e-5) { b.x += dx / d * (q - d); b.z += dz / d * (q - d); b.bump = 1; } }
  for (const q of K.box) {
    if (b.x < q[0] - rad || b.x > q[3] + rad || b.z < q[2] - rad || b.z > q[5] + rad || b.y >= q[4] - .56 || b.y + high <= q[1]) continue; const cx = Math.max(q[0], Math.min(q[3], b.x)), cz = Math.max(q[2], Math.min(q[5], b.z)), dx = b.x - cx, dz = b.z - cz, d = Math.hypot(dx, dz); if (d >= rad) continue; b.bump = 1;
    if (d > 1e-5) { b.x += dx / d * (rad - d); b.z += dz / d * (rad - d); } else { const e = [b.x - q[0], q[3] - b.x, b.z - q[2], q[5] - b.z], i = e.indexOf(Math.min(...e)); if (i === 0) b.x = q[0] - rad; else if (i === 1) b.x = q[3] + rad; else if (i === 2) b.z = q[2] - rad; else b.z = q[5] + rad; }
  }
}
// distância até a primeira parede na direção da mira
export function wallHit(o, d, reach, slab) { const s = close(o[0], o[2]); if (!s) return 1e9; let q = 1e9; const K = solid(s, o[0], o[2]); for (const b of K.box) if (b[0] < o[0] + reach && b[3] > o[0] - reach && b[2] < o[2] + reach && b[5] > o[2] - reach) q = Math.min(q, slab(b, o, d, 0)); for (const r of K.ring) if (Math.hypot(r[0] - o[0], r[1] - o[2]) < r[2] + reach) q = Math.min(q, slab([r[0] - r[2] * .8, r[3], r[1] - r[2] * .8, r[0] + r[2] * .8, r[4], r[1] + r[2] * .8], o, d, 0)); return q; }
export function roofed(x, y, z) { const s = close(x, z); if (s) for (const r of solid(s, x, z).roof) if (r[5] < .6 && x > r[0] && x < r[2] && z > r[1] && z < r[3] && y < r[4]) return r; return null; }
// chão da mina debaixo do ponto (ou null, quando ele está do lado de fora)
export const cave = { floor(x, y, z) { const m = mineAt(x, z); return m ? caveFloor(m, x, y, z) : null; }, wall(b, rad) { const m = mineAt(b.x, b.z); if (m) caveWall(m, b, rad); }, roof(x, y, z) { const m = mineAt(x, z); return m && hollow(m, x, y + .9, z) ? caveRoof(m, x, y + .9, z) : 1e9; }, open(x, y, z) { const m = mineAt(x, z); return !!m && hollow(m, x, y, z); }, over: (x, z) => !!mineAt(x, z) };

// o que se acha nos baús: [item, mínimo, máximo, chance]
const LOOT = [
  [['fibra', 2, 6, .8], ['graveto', 2, 6, .7], ['sem_milho', 2, 4, .6], ['sem_abobora', 1, 3, .45], ['milho', 1, 3, .5], ['carvao', 1, 4, .5], ['tocha', 1, 3, .5], ['osso', 1, 3, .4]],
  [['couro', 1, 4, .75], ['tocha', 2, 5, .7], ['lingote', 1, 3, .7], ['ferro', 1, 4, .5], ['sem_abobora', 2, 4, .6], ['assado', 1, 3, .5], ['carvao', 3, 7, .6], ['vara', 1, 1, .3], ['cristal', 1, 1, .3]],
  [['lingote', 3, 6, 1], ['cristal', 1, 3, .9], ['casaco', 1, 1, .55], ['picareta3', 1, 1, .4], ['espada3', 1, 1, .4], ['couro', 2, 5, .6], ['assado', 2, 4, .7], ['tocha', 3, 8, .7]],
];
export function furnish(s, ITEMS) { // peças do lugar, criadas na primeira vez que alguém chega perto
  const K = KIT[s.t]; let n = 0; const R = () => hash(Math.round(s.x) * 13 + n++, Math.round(s.z) * 7 + 5), out = [], add = ({ k, x, y, z, a, w, rich, crop }) => {
    const [X, Z] = toWorld(s, x, z), p = { k, x: X, y: y + s.h, z: Z, a: a + s.a }; if (w) p.w = 1; if (crop) { p.crop = crop; p.g = 1; }
    if (k === 'bau') { p.inv = new Array(24).fill(null); for (const [id, lo, hi, c] of LOOT[rich]) if (R() < c) { let at = Math.floor(R() * 24); while (p.inv[at]) at = (at + 1) % 24; p.inv[at] = { id, n: lo + Math.floor(R() * (hi - lo + 1)), ...(ITEMS[id].dur ? { d: ITEMS[id].dur } : {}) }; } } out.push(p);
  };
  K.put.forEach(add); if (s.t === 'vila') for (let i = 0; i < 4; i++) add({ k: 'canteiro', x: 13.5 + (i % 2) * 1.5, y: 0, z: 10.5 + (i >> 1) * 1.5, a: 0, crop: i % 2 ? 'abobora' : 'milho' });
  for (const p of out) if (p.k !== 'tocha' && s.t !== 'mina' && Math.abs(p.y - s.h) < .05) p.y = heightAt(p.x, p.z); return out;
}
export const perch = s => { const [x, y, z] = KIT.castelo.perch, [a, b] = toWorld(s, x, z); return [a, y + s.h, b]; };
export const mobSpots = s => KIT[s.t].mobs.map(([x, z, y = 0]) => { const [X, Z] = toWorld(s, x, z); return [X, y + s.h, Z]; });

export function makePlaces(U, scene, shadowScene, mats) {
  const B = {}, D = {}; for (const t of ['vila', 'mina']) { B[t] = new Batch(KIT[t].geo, mats, 4, scene); D[t] = new Batch(KIT[t].geo, { mat: mats.dep }, 2, shadowScene); }
  B.cave = new Batch(KIT.cave, mats, 1, scene); for (const k in B) B[k].m.renderOrder = 2;
  const C = KIT.castelo, N = {}, L = {}, S = {}, CAP = { muro: [44, 190], laje: [30, 60], casa: [22, 50], casona: [30, 70], torre: [12, 30], torreA: [10, 20], escada: [10, 16] };
  for (const k in C.near) { const [a, b] = CAP[k] || [3, 6]; B['n' + k] = N[k] = new Batch(C.near[k], mats, a, scene); B['f' + k] = L[k] = new Batch(C.far[k], mats, b, scene); N[k].m.renderOrder = L[k].m.renderOrder = 2; if (k !== 'laje') D['c' + k] = S[k] = new Batch(k === 'torreao' || k === 'portao' ? C.near[k] : C.far[k], { mat: mats.dep }, a, shadowScene); }
  const fr = new T.Frustum(), pm = new T.Matrix4(), sp = new T.Sphere(), m = new T.Matrix4(), m0 = new T.Matrix4(), v = new T.Vector3(); let far = [], fx = 1e9, fz = 0;
  function castle(s, C) { // cada peça por si: fora da tela não entra, longe entra na versão leve
    m0.makeRotationY(s.a).setPosition(s.x, s.h, s.z); for (const p of KIT.castelo.parts) {
      const [r, cy] = SIZE[p.k], [x, z] = toWorld(s, p.x, p.z), d = Math.hypot(x - C.x, z - C.z) - r; if (d > (p.k === 'laje' ? 160 : 720)) continue; const sh = d < 72; sp.center.set(x, s.h + cy * p.sy, z); sp.radius = r * p.sy; const see = fr.intersectsSphere(sp); if (!see && !sh) continue;
      m.makeRotationY(p.q * Math.PI / 2).scale(v.set(1, p.sy, 1)).setPosition(p.x, 0, p.z).premultiply(m0); if (see) (d < 58 ? N : L)[p.k].put(m, 0, 0, 0, 1); if (sh) S[p.k]?.put(m, 0, 0, 0, 1); }
  }
  return {
    under: 0, mine: null, veins: NONE, reset() { fx = 1e9; far = []; forget(); },
    draw(cam) {
      const C = cam.position; if (Math.hypot(C.x - fx, C.z - fz) > 30) { fx = C.x; fz = C.z; far = sites(C.x, C.z, 520); } fr.setFromProjectionMatrix(pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
      for (const k in B) B[k].begin(); for (const k in D) D[k].begin(); let mine = null, md = 150;
      for (const s of far) {
        const d = Math.hypot(s.x - C.x, s.z - C.z), lim = s.t === 'vila' ? 330 : 190; if (s.big) { castle(s, C); continue; } if (s.t === 'mina' && d < md) { md = d; mine = s; } if (d > lim) continue; m.makeRotationY(s.a).setPosition(s.x, s.h, s.z);
        sp.center.set(s.x, s.h + 3, s.z); sp.radius = s.t === 'mina' ? 46 : 34; if (fr.intersectsSphere(sp)) B[s.t].put(m, 0, 0, 0, 1); if (d < 95) D[s.t].put(m, 0, 0, 0, 1);
      }
      let u = 0; this.mine = mine; this.veins = NONE; U.uMine.value.w = mine ? 1 : 0;
      if (mine) { U.uMine.value.set(mine.x, mine.z, mine.h, 1); // 2: a caverna está desenhada, então o terreno pode abrir a boca
         U.uMineR.value.set(Math.cos(mine.a), Math.sin(mine.a)); const [a, b] = toLocal(mine, C.x, C.z); if (hollow(mine, C.x, C.y, C.z)) { const t = Math.min(1, Math.max(0, (b + 32) / 11)); u = t * t * (3 - 2 * t); } if (Math.hypot(a, b + 32) < 80 || u > 0) { U.uMine.value.w = 2; m.makeRotationY(mine.a).setPosition(mine.x, mine.h, mine.z); B.cave.put(m); this.veins = veins(mine).filter(o => !isGone(o)); } this.lz = b; }
      this.under = u; U.uUnder.value = u; for (const k in B) B[k].end(); for (const k in D) D[k].end();
    },
  };
}
