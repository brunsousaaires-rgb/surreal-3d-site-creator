// O mundo em funções puras: a mesma conta decide a malha do terreno, a física e onde nasce cada árvore.
// Tudo nasce da semente; o que o jogador muda (buracos, árvores cortadas, mudas) fica guardado à parte.
export const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const mix = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
let SEED = 1;
export const SNOW = [430, 860]; // metros da partida: começa a nevar, neve cheia
export const CELL = 32;

export function hash(x, y = 0) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(SEED, 982451653) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export function noise(x, y) {
  const i = Math.floor(x), j = Math.floor(y); let f = x - i, g = y - j;
  f = f * f * (3 - 2 * f); g = g * g * (3 - 2 * g);
  const a = hash(i, j), b = hash(i + 1, j), c = hash(i, j + 1), d = hash(i + 1, j + 1);
  return a + (b - a) * f + (c - a) * g + (a - b - c + d) * f * g;
}
// a mesma conta está em glsl.js (bioAt)
export const biome = (x, z) => smooth(SNOW[0], SNOW[1], Math.hypot(x, z) + 46 * Math.sin(x * .0061) + 46 * Math.sin(z * .0073 + 1));

const LAKE = [62, -76];
function base(x, z) {
  const d = Math.hypot(x, z);
  let h = (noise(x / 430 + 11, z / 430) * .6 + noise(x / 190, z / 190 + 5) * .28 + noise(x / 88 + 3, z / 88) * .12 - .43) * 74;
  h = h < 2 ? h : h < 16 ? 2 + (h - 2) * .38 : 7.3 + (h - 16) * .95; // várzeas largas, boas para construir
  const m = smooth(.5, .8, noise(x / 760 + 31, z / 760 + 7)) * smooth(120, 420, d);
  if (m > 0) { const r = 1 - Math.abs(noise(x / 250 + 9, z / 250) * 2 - 1), q = 1 - Math.abs(noise(x / 97, z / 97 + 4) * 2 - 1); h += m * (r * r * 70 + q * q * 16); }
  h += (noise(x / 21, z / 21) - .5) * 1.5 * smooth(.5, 4, Math.abs(h)) + (noise(x / 6.3, z / 6.3) - .5) * .34;
  if (d < 130) h = mix(3 + (noise(x / 40, z / 40) - .5) * 2.4 + (noise(x / 6.3, z / 6.3) - .5) * .3, h, smooth(45, 130, d));
  const lx = (x - LAKE[0]) / 42, lz = (z - LAKE[1]) / 34, l = lx * lx + lz * lz; if (l < 9) h -= 10.5 * Math.exp(-l * 1.15);
  return h < 0 ? Math.max(h * .55, -9) : h;
}

// buracos e aterros: uma grade de 1 m só com o que mudou
let edits = new Map();
const ek = (i, j) => (i + 32768) * 65536 + (j + 32768);
export function editAt(x, z) {
  if (!edits.size) return 0; const i = Math.floor(x), j = Math.floor(z), f = x - i, g = z - j;
  const a = edits.get(ek(i, j)) || 0, b = edits.get(ek(i + 1, j)) || 0, c = edits.get(ek(i, j + 1)) || 0, d = edits.get(ek(i + 1, j + 1)) || 0;
  return a + (b - a) * f + (c - a) * g + (a - b - c + d) * f * g;
}
export const heightAt = (x, z) => shape(x, z, base(x, z)) + editAt(x, z);

// ---------- lugares: vilas, castelos e minas. Três ficam perto da partida; os outros, espalhados numa grade larga
export const SITE = { vila: { r0: 38, r1: 68, name: 'Vila' }, castelo: { r0: 34, r1: 68, name: 'Castelo' }, mina: { r0: 46, r1: 88, name: 'Mina' } };
const GRID = 460; let start = 0, off = [], near0 = [], grid = new Map(), zones = new Map();
const site = (id, t, x, z, q) => { x = Math.round(x / 3) * 3; z = Math.round(z / 3) * 3; const b = base(x, z); return { id, t, x, z, q, a: q * Math.PI / 2, h: t === 'mina' ? clamp(b, 9.6, 60) : clamp(b, 2.8, 70), ...SITE[t] }; };
export const toLocal = (s, x, z) => { const dx = x - s.x, dz = z - s.z; return s.q === 0 ? [dx, dz] : s.q === 1 ? [-dz, dx] : s.q === 2 ? [-dx, -dz] : [dz, -dx]; };
export const toWorld = (s, x, z) => (s.q === 0 ? [s.x + x, s.z + z] : s.q === 1 ? [s.x + z, s.z - x] : s.q === 2 ? [s.x - x, s.z - z] : [s.x - z, s.z + x]);
const trio = k => { const a = hash(k, 7001) * 6.283, L = [['vila', 0, 150], ['mina', 2.2, 165], ['castelo', 4.1, 285]]; return L.map(([t, o, d], i) => site('0' + i, t, Math.cos(a + o) * d, Math.sin(a + o) * d, Math.floor(hash(k, 7010 + i) * 4))); };
function spot(i, j) {
  const k = i + ',' + j; let s = grid.get(k); if (s !== undefined) return s; const h = hash(i * 31 + 5, j * 57 + 9), t = h < .4 ? 'vila' : h < .62 ? 'castelo' : 'mina';
  s = site(k, t, (i + (hash(i, j + 900) - .5) * .4) * GRID, (j + (hash(i + 900, j) - .5) * .4) * GRID, Math.floor(hash(i + 77, j) * 4)); if (off.includes(k) || (!i && !j) || near0.some(o => Math.hypot(o.x - s.x, o.z - s.z) < 190)) s = null; grid.set(k, s); return s;
}
export function sites(x, z, r) { const L = near0.filter(s => Math.hypot(s.x - x, s.z - z) < r); for (let i = Math.floor((x - r) / GRID); i <= Math.ceil((x + r) / GRID); i++) for (let j = Math.floor((z - r) / GRID); j <= Math.ceil((z + r) / GRID); j++) { const s = spot(i, j); if (s && Math.hypot(s.x - x, s.z - z) < r) L.push(s); } return L; }
const ZN = 64, none = []; let zi = 1e9, zj = 0, zl = none;
function zone(x, z) { const i = Math.floor(x / ZN), j = Math.floor(z / ZN); if (i === zi && j === zj) return zl; const k = i * 1e5 + j; let L = zones.get(k); if (!L) { const cx = (i + .5) * ZN, cz = (j + .5) * ZN; L = sites(cx, cz, 88 + ZN * .72); zones.set(k, L.length ? L : (L = none)); } zi = i; zj = j; return (zl = L); }
// morro da mina, em coordenadas do lugar: a boca fica em z = -32 e o túnel entra para +z. A mesma conta está em glsl.js (hill)
export const hill = (x, z) => (5.2 * smooth(-32.4, -30, z) + 6 * smooth(-31, -12, z)) * smooth(46, 34, Math.abs(x)) * smooth(47, 36, z);
function shape(x, z, h) {
  for (const s of zone(x, z)) { const d = Math.hypot(x - s.x, z - s.z); if (d >= s.r1) continue; let y = s.h + (noise(x / 7, z / 7) - .5) * .16; if (s.t === 'mina') { const [a, b] = toLocal(s, x, z); const k = smooth(3.5, 11, Math.abs(a)); y += hill(a * (1 + (noise(x / 11, z / 11 + 3) - .5) * .3 * k), b + ((noise(a / 6.5 + s.x, 4) - .5) * 7 + (noise(a / 2.3, 9) - .5) * 1.8) * k) + (noise(x / 14 + 7, z / 14) - .5) * 5 * smooth(-28, -12, b) * smooth(46, 30, Math.hypot(a, b)); } h = mix(h, y, smooth(s.r1, s.r0, d)); } return h;
}
export const mineAt = (x, z) => { for (const s of zone(x, z)) if (s.t === 'mina') { const [a, b] = toLocal(s, x, z); if (Math.abs(a) < 34 && b > -34 && b < 38) return s; } return null; };
// nada nasce no meio das ruas, dos muros e na boca da mina
const clear = (x, z) => { for (const s of zone(x, z)) { const d = Math.hypot(x - s.x, z - s.z); if (s.t === 'mina') { const [a, b] = toLocal(s, x, z); if (Math.abs(a) < 7 && b > -50 && b < -26) return true; } else if (d < s.r0 - (s.t === 'vila' ? 6 : 3)) return true; } return false; };
export const paved = (x, z) => { for (const s of zone(x, z)) { const [a, b] = toLocal(s, x, z); if (s.t === 'mina' ? Math.abs(a) < 2.4 && b > -46 && b < -28 : s.t === 'castelo' && Math.max(Math.abs(a), Math.abs(b)) < 19) return true; } return false; };
export function dig(x, z, amount, R = 1.5) { // devolve quanto de fato mudou no centro
  const was = editAt(x, z);
  for (let i = Math.ceil(x - R); i <= x + R; i++) for (let j = Math.ceil(z - R); j <= z + R; j++) {
    const k = 1 - Math.hypot(i - x, j - z) / R; if (k <= 0) continue; const id = ek(i, j), v = clamp((edits.get(id) || 0) + amount * Math.min(1, k * 1.5), -7, 7);
    if (Math.abs(v) < .02) edits.delete(id); else edits.set(id, v);
  }
  for (let a = Math.floor((x - R) / CELL); a <= Math.floor((x + R) / CELL); a++) for (let b = Math.floor((z - R) / CELL); b <= Math.floor((z + R) / CELL); b++) for (const o of cell(a, b)) o.y = heightAt(o.x, o.z) - .1 * o.sc;
  return editAt(x, z) - was;
}

// o que nasce em cada quadrado de 32 m
const cells = new Map(); let gone = new Set(), plants = [];
export const TREE = { tree: 1, pine: 1 };
export function cell(cx, cz) {
  const key = cx + ',' + cz; let L = cells.get(key); if (L) return L; L = []; let q = 0;
  const R = () => hash(cx * 7919 + (q++), cz * 104729 + 13);
  const put = (t, sc, sy, ore = 0) => {
    const x = (cx + R()) * CELL, z = (cz + R()) * CELL, r = R() * 6.283, v = R(), i = q; if (Math.hypot(x, z) < 7.5) return;
    if (clear(x, z)) return; const y = heightAt(x, z); if (y < .55) return; if (Math.abs(heightAt(x + 1.5, z) - y) > 1.5 || Math.abs(heightAt(x, z + 1.5) - y) > 1.5) return;
    const gap = t === 'rock' ? 1.5 + sc : 3; for (const o of L) if (Math.hypot(o.x - x, o.z - z) < gap) return;
    L.push({ id: key + ',' + i, t, x, z, y: y - .1 * sc, sc, sy, r, v: ore ? ore + v * .9 : v * .98, ore, hit: 0 });
  };
  const mx = (cx + .5) * CELL, mz = (cz + .5) * CELL, wood = smooth(.4, .66, noise(mx / 118 + 2, mz / 118 + 9)), near = smooth(150, 40, Math.hypot(mx, mz)), b = biome(mx, mz);
  const n = Math.round(1 + 11 * Math.max(wood, near * .33) + R() * 2);
  for (let i = 0; i < n; i++) { const k = R(); if (b + (R() - .5) * .4 > .4) put('pine', .7 + R() * .7, .9 + R() * .3); else if (k < .86) put('tree', .95 + R() * .7, .95 + R() * .2); else put('cactus', .7 + R() * .5, 1); }
  const nr = 1 + Math.floor(R() * 2.6); for (let i = 0; i < nr; i++) { const big = R(), k = R(); put('rock', .42 + big * big * 1.35, .7 + R() * .5, big > .45 ? (k < .24 ? 2 : k < .42 ? 3 : 0) : 0); } // 2 = carvão, 3 = ferro
  cells.set(key, L); if (cells.size > 1400) { let k = 0; for (const c of cells.keys()) { cells.delete(c); if (++k > 300) break; } }
  return L;
}
export const isGone = o => gone.has(o.id);
export function remove(o) { if (o.born !== undefined) plants = plants.filter(p => p !== o); else gone.add(o.id); }
// mudas plantadas crescem em uns quatro minutos
export function plant(t, x, z, time) { const o = { id: 'p' + Math.round(x * 10) + ',' + Math.round(z * 10), t, x, z, y: heightAt(x, z) - .05, full: .95 + Math.random() * .4, sc: .12, sy: 1, r: Math.random() * 6.28, v: Math.random() * .98, born: time, hit: 0 }; plants.push(o); return o; }
export function grow(time) { let big = false; for (const p of plants) { const s = p.full * mix(.12, 1, smooth(0, 240, time - p.born)); if (Math.abs(s - p.sc) > .015) { p.sc = s; big = true; } } return big; }
export const planted = () => plants;
export function around(x, z, r, out = []) {
  out.length = 0; for (let a = Math.floor((x - r) / CELL); a <= Math.floor((x + r) / CELL); a++) for (let b = Math.floor((z - r) / CELL); b <= Math.floor((z + r) / CELL); b++) for (const o of cell(a, b)) if (Math.abs(o.x - x) < r && Math.abs(o.z - z) < r) out.push(o);
  for (const o of plants) if (Math.abs(o.x - x) < r && Math.abs(o.z - z) < r) out.push(o);
  const m = mineAt(x, z); if (m) for (const o of veins(m)) if (Math.abs(o.x - x) < r && Math.abs(o.z - z) < r) out.push(o); return out;
}
// o que há dentro da mina: cave.js diz onde (evita que este arquivo dependa da malha)
let digger = () => []; const lodes = new Map(); export const setVeins = f => { digger = f; };
export const veins = s => { let L = lodes.get(s.id); if (!L) lodes.set(s.id, L = digger(s, (a, b) => hash(a + Math.round(s.x) * 7, b + Math.round(s.z) * 13))); return L; };
export const radius = o => (o.t === 'rock' ? .92 * o.sc : o.t === 'cristal' ? .34 : o.t === 'cactus' ? .3 * o.sc : .3 * o.sc);
export const tall = o => (o.t === 'rock' ? 1.05 * o.sc * o.sy : o.t === 'cristal' ? .8 : o.t === 'cactus' ? 4.7 * o.sc : 5.5 * o.sc);

// pieces: o que a pessoa já construiu. Num mundo antigo, os lugares novos desviam da casa dela
export function load(w, pieces = []) {
  SEED = w.seed | 0; edits = new Map(w.edits || []); gone = new Set(w.gone || []); plants = (w.plants || []).map(p => ({ ...p, hit: 0 })); cells.clear(); grid.clear(); zones.clear(); lodes.clear(); zi = 1e9; near0 = []; off = w.off || [];
  const hits = s => pieces.some(p => Math.hypot(p.x - s.x, p.z - s.z) < s.r1 + 8);
  if (w.start === undefined) { start = 0; for (let k = 0; k < 60; k++) { start = k; if (trio(k).every(s => !hits(s) && Math.hypot(s.x - LAKE[0], s.z - LAKE[1]) > s.r1 + 40)) break; } off = []; } else start = w.start;
  near0 = trio(start); if (w.start === undefined && pieces.length) for (const p of pieces) for (const s of sites(p.x, p.z, 110)) if (s.id[0] !== '0' || s.id.includes(',')) if (hits(s) && !off.includes(s.id)) off.push(s.id); grid.clear(); zones.clear(); zi = 1e9; cells.clear();
}
export const dump = () => ({ seed: SEED, start, off, edits: [...edits].map(([k, v]) => [k, +v.toFixed(2)]), gone: [...gone], plants });
