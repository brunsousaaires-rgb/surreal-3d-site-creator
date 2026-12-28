import { brasilia, greet, weather } from './clock.js';
import * as T from '../vendor/three.module.min.js';
import { clamp, smooth, heightAt, biome, dig, around, radius, tall, isGone, remove, plant, grow } from './world.js';
import * as W from './world.js';
import { ITEMS, HAND, MAX, STEPS } from './items.js';
import { stand, shove, wallHit, ceiling, cave, sitesNear, furnish, forget, roofed } from './places.js';
import { makeCreatures, KINDS } from './creatures.js';
import { makeSkills } from './skills.js';
import { makeRide } from './ride.js';
import { flagsOf } from './map.js';

// Regras do mundo: andar, bater, derrubar, juntar, fazer, construir, comer e dormir. Bichos em creatures.js; frio, pesca e horta em skills.js; cavalo e carroça em ride.js. Nada aqui desenha.
export const SLOTS = 24, BAR = 5, EYE = 1.62, MOD = 3, WALL = 2.7, SLAB = 2.85;
const R = Math.random, HALF = Math.PI / 2;
const FREE = { bancada: [.66, .88], forno: [.55, 1.25], cama: [.72, .5], fogueira: [0, .3], tocha: [0, .7], bau: [.46, .62], canteiro: [0, .3], carroca: [.95, 1.05] }, BOX = { bau: 1, carroca: 1 }; // raio e altura de quem ocupa lugar
const fresh = seed => ({ v: 1, x: 0, z: 0, y: heightAt(0, 0), yaw: -.62, pitch: -.03, hp: 100, food: 82, time: 0, inv: new Array(SLOTS).fill(null), sel: 0, got: {}, made: {}, put: {}, step: 0, slept: 0, snow: 0, home: null, pieces: [], pigs: [], seed, temp: 0, wear: 'normal', seen: {}, flags: [] });
export const pid = () => Math.random().toString(36).slice(2, 8);

export function makeGame({ audio, parts, terrain, props, ui }) {
  let S = null, t = 0; const near = [], fell = [], drops = [], pigs = [], ray = { k: null }; let floors = new Set();
  const me = { vx: 0, vy: 0, vz: 0, ground: true, swim: false, bob: 0, run: 0, swing: 0, hitAt: 0, cool: 0, shake: 0, hurt: 0, stepK: 0, landY: 0, sleep: 0, dead: 0, speed: 0, crouch: false, low: 0 }; // low: quanto já agachou, de 0 a 1
  const inp = { mx: 0, mz: 0, hit: false, jump: false };
  const G = { me, inp, pigs, drops, fell, ray, ghost: null, dirty: true, sky: { cloud: 0, rain: 0, wet: 0 }, night: 0, noon: 0, dry: null, told: {}, get S() { return S; }, get t() { return t; }, friends: () => [], owner: () => true, send() {} }; let mobs, sk, rd;

  // ---------- mochila
  const held = () => S.inv[S.sel], count = id => S.inv.reduce((n, s) => n + (s && s.id === id ? s.n : 0), 0);
  function give(id, n, d) { // devolve o que não coube
    const max = MAX(id); if (max > 1) for (const s of S.inv) if (s && s.id === id && s.n < max && n > 0) { const k = Math.min(n, max - s.n); s.n += k; n -= k; }
    for (let i = 0; i < SLOTS && n > 0; i++) if (!S.inv[i]) { const k = Math.min(n, max); S.inv[i] = { id, n: k, ...(ITEMS[id].dur ? { d: d ?? ITEMS[id].dur } : {}) }; n -= k; } return n;
  }
  function take(id, n) { for (let i = SLOTS - 1; i >= 0 && n > 0; i--) { const s = S.inv[i]; if (s && s.id === id) { const k = Math.min(n, s.n); s.n -= k; n -= k; if (!s.n) S.inv[i] = null; } } }
  function spend() { const s = held(); if (--s.n <= 0) S.inv[S.sel] = null; }
  const stations = () => { const o = new Set(['']); for (const p of S.pieces) if (Math.hypot(p.x - S.x, p.z - S.z) < 3.8 && Math.abs(p.y - S.y) < 3) { if (p.k === 'bancada' || p.k === 'fogueira' || p.k === 'forno') o.add(p.k); if (p.k === 'forno') o.add('fogueira'); } return o; };
  const can = (r, st = stations()) => st.has(r[3]) && Object.entries(r[2]).every(([k, n]) => count(k) >= n);
  function make(r) {
    if (!can(r)) { audio.no(); return false; } const bak = S.inv.map(s => s && { ...s }); for (const k in r[2]) take(k, r[2][k]);
    if (give(r[0], r[1]) > 0) { S.inv = bak; ui.say('A mochila está cheia'); audio.no(); return false; }
    S.made[r[0]] = (S.made[r[0]] || 0) + r[1]; r[3] === 'fogueira' ? audio.hit(3000, 1500, .5, .15, 1) : audio.make(); G.inv = 1; return true;
  }
  G.give = give; G.take = take; G.count = count; G.held = held; G.can = can; G.make = make; G.stations = stations; G.spend = spend;
  function drop(id, n, x, y, z, k = 1) { drops.push({ id, n, x, y, z, vx: (R() - .5) * 2 * k, vy: 1.6 + R() * 1.6, vz: (R() - .5) * 2 * k, a: R() * 6.28, t: 0 }); if (drops.length > 140) drops.shift(); }
  G.toss = () => { const s = held(); if (!s) return; const f = [-Math.sin(S.yaw), -Math.cos(S.yaw)]; drops.push({ id: s.id, n: s.n, d: s.d, x: S.x + f[0] * .6, y: S.y + 1.2, z: S.z + f[1] * .6, vx: f[0] * 4, vy: 1.8, vz: f[1] * 4, a: R() * 6, t: -1 }); S.inv[S.sel] = null; G.inv = 1; const q = drops.at(-1); q.net = pid(); G.send('ds', q.net, q.id, q.n, q.d ?? -1, +q.x.toFixed(1), +q.y.toFixed(1), +q.z.toFixed(1), +q.vx.toFixed(1), +q.vz.toFixed(1)); };
  // toda mudança em peça passa por aqui, para os amigos receberem também
  G.addPiece = (p, quiet) => { p.i ||= pid(); S.pieces.push(p); if (!quiet) G.send('pp', pack(p)); reindex(); return p; };
  G.setPiece = (p, o, quiet) => { Object.assign(p, o); p.bx = null; G.built = true; if (!quiet) G.send('pu', p.i, o); };
  G.delPiece = (p, quiet) => { const i = S.pieces.indexOf(p); if (i < 0) return; S.pieces.splice(i, 1); if (!quiet) G.send('pr', p.i); if (me.ride?.cart === p) me.ride.cart = null; if (G.box === p) ui.bag(false); reindex(); };

  // ---------- chão, paredes e obstáculos
  const local = (p, x, z) => { const c = Math.cos(p.a), s = Math.sin(p.a), dx = x - p.x, dz = z - p.z; return [dx * c - dz * s, dx * s + dz * c]; };
  function boxes(p) { // caixas de colisão no eixo do mundo
    if (p.bx) return p.bx; const L = p.k === 'piso' ? [[-1.5, -.16, -1.5, 1.5, 0, 1.5]] : p.k === 'cerca' ? [[-1.55, -.4, -.08, 1.55, 1.5, .08]] : p.k === 'porta' ? [[-1.58, 0, -.1, -.6, WALL, .1], [.6, 0, -.1, 1.58, WALL, .1], [-.6, 2.15, -.1, .6, WALL, .1], ...(p.open ? [] : [[-.6, 0, -.06, .6, 2.15, .06]])] : ITEMS[p.k].put === 'muro' ? [[-1.58, 0, -.1, 1.58, WALL, .1]] : p.k === 'telhado' ? [[-1.5, 0, -1.5, 1.5, .5, 1.5], [-1.5, .5, -1.5, 1.5, 1.4, 0]] : [];
    const q = Math.round(p.a / HALF) & 3, rot = (x, z) => (q === 0 ? [x, z] : q === 1 ? [z, -x] : q === 2 ? [-x, -z] : [-z, x]);
    return (p.bx = L.map(([a, b, c, d, e, f]) => { const [x0, z0] = rot(a, c), [x1, z1] = rot(d, f); return [p.x + Math.min(x0, x1), p.y + b, p.z + Math.min(z0, z1), p.x + Math.max(x0, x1), p.y + e, p.z + Math.max(z0, z1)]; }));
  }
  const terra = (x, z) => { const h = heightAt(x, z); return h < 0 && biome(x, z) > .42 ? 0 : h; }; // lago gelado segura o peso
  function support(x, z, y, objs) {
    const cf = cave.floor(x, y, z); let h = cf ?? terra(x, z), m = cf !== null ? 'pedra' : h < -.05 ? 'água' : biome(x, z) > .5 ? 'neve' : 'terra';
    if (cf === null) { const q = stand(x, z, y, h); if (q > h) { h = q; m = 'pedra'; } }
    for (const p of S.pieces) { if (p === me.ride?.cart) continue; const dx = Math.abs(p.x - x), dz = Math.abs(p.z - z); if (dx > 1.7 || dz > 1.7) continue; let q = -1e9; if (p.k === 'piso') { if (dx < 1.55 && dz < 1.55) q = p.y; } else if (p.k === 'telhado') { const [, lz] = local(p, x, z); if (dx < 1.55 && dz < 1.55) q = p.y + 1.55 * (1.5 - lz) / 3 + .1; } else if (FREE[p.k]?.[0] && Math.hypot(dx, dz) < FREE[p.k][0] * .95) q = p.y + FREE[p.k][1]; if (q > h && q <= y + .56) { h = q; m = 'madeira'; } }
    if (objs) for (const o of objs) if (o.t === 'rock' && !isGone(o)) { const r = radius(o), d = Math.hypot(o.x - x, o.z - z); if (d < r) { const q = o.y + tall(o) * Math.sqrt(1 - d * d / r / r * .9); if (q > h && q <= y + .56) { h = q; m = 'pedra'; } } }
    return [h, m];
  }
  function push(b, rad, high, objs) { // empurra um corpo para fora de troncos, pedras e paredes
    shove(b, rad, high); for (const o of objs) { if (isGone(o) || o.sc < .3 || o.t === 'moita' || (o.cave && Math.abs(o.y - b.y) > 2.5) || (!o.cave && b.y < o.y - 4)) continue; const r = radius(o) + rad, dx = b.x - o.x, dz = b.z - o.z, d = Math.hypot(dx, dz); if (d >= r || d < 1e-5) continue; if (o.t === 'rock') { const rr = radius(o); if (b.y >= o.y + tall(o) * Math.sqrt(Math.max(0, 1 - d * d / rr / rr * .9)) - .56) continue; } b.x += dx / d * (r - d); b.z += dz / d * (r - d); b.bump = 1; }
    for (const p of S.pieces) {
      if (Math.abs(p.x - b.x) > 2.6 || Math.abs(p.z - b.z) > 2.6 || p === me.ride?.cart) continue; const f = FREE[p.k];
      if (f) { if (!f[0] || b.y >= p.y + f[1] - .3 || b.y + high < p.y) continue; const dx = b.x - p.x, dz = b.z - p.z, d = Math.hypot(dx, dz), r = f[0] + rad; if (d < r && d > 1e-5) { b.x += dx / d * (r - d); b.z += dz / d * (r - d); b.bump = 1; } continue; }
      if (p.k === 'telhado') continue; for (const q of boxes(p)) { if (b.y >= q[4] - .12 || b.y + high <= q[1] || (p.k === 'piso' && b.y >= q[4] - .56)) continue; const cx = clamp(b.x, q[0], q[3]), cz = clamp(b.z, q[2], q[5]), dx = b.x - cx, dz = b.z - cz, d = Math.hypot(dx, dz); if (d >= rad) continue; b.bump = 1; if (d > 1e-5) { b.x += dx / d * (rad - d); b.z += dz / d * (rad - d); } else { const e = [b.x - q[0], q[3] - b.x, b.z - q[2], q[5] - b.z], i = e.indexOf(Math.min(...e)); if (i === 0) b.x = q[0] - rad; else if (i === 1) b.x = q[3] + rad; else if (i === 2) b.z = q[2] - rad; else b.z = q[5] + rad; } }
    }
    cave.wall(b, rad);
  }
  const reindex = () => { floors = new Set(); for (const p of S.pieces) if (p.k === 'piso') floors.add(Math.round(p.x / MOD) + ',' + Math.round(p.z / MOD)); props.clearGrass(); G.dirty = G.built = true; };
  G.blocked = (x, z) => (floors.size > 0 && floors.has(Math.round(x / MOD) + ',' + Math.round(z / MOD))) || W.paved(x, z) || !!roofed(x, heightAt(x, z), z);

  // ---------- mira
  const dirv = () => { const c = Math.cos(S.pitch); return [-Math.sin(S.yaw) * c, Math.sin(S.pitch), -Math.cos(S.yaw) * c]; };
  function slab(q, o, d, pad) { let a = 0, b = 1e9; for (let i = 0; i < 3; i++) { const lo = q[i] - pad, hi = q[i + 3] + pad; if (Math.abs(d[i]) < 1e-6) { if (o[i] < lo || o[i] > hi) return 1e9; continue; } let u = (lo - o[i]) / d[i], v = (hi - o[i]) / d[i]; if (u > v) [u, v] = [v, u]; a = Math.max(a, u); b = Math.min(b, v); } return a <= b ? a : 1e9; }
  function ball(cx, cy, cz, rx, ry, o, d) { const p = [(o[0] - cx) / rx, (o[1] - cy) / ry, (o[2] - cz) / rx], q = [d[0] / rx, d[1] / ry, d[2] / rx], a = q[0] * q[0] + q[1] * q[1] + q[2] * q[2], b = p[0] * q[0] + p[1] * q[1] + p[2] * q[2], c = p[0] * p[0] + p[1] * p[1] + p[2] * p[2] - 1; if (c < 0) return 0; const e = b * b - a * c; if (e < 0) return 1e9; const r = (-b - Math.sqrt(e)) / a; return r >= 0 ? r : 1e9; }
  function look(reach) {
    const o = [S.x, S.y + EYE - me.low * .62, S.z], d = dirv(); let best = reach, k = null, ref = null;
    for (const g of around(S.x, S.z, reach + 2, near)) {
      if (isGone(g) || g.sc < .2) continue; let q = 1e9; if (g.t === 'cristal') q = ball(g.x, g.y + .35, g.z, .34, .5, o, d); else
      if (g.t === 'rock') q = ball(g.x, g.y + .3 * g.sc * g.sy, g.z, g.sc, .85 * g.sc * g.sy, o, d);
      else { const r = Math.max(.34, radius(g) + .1), a = d[0] * d[0] + d[2] * d[2], px = o[0] - g.x, pz = o[2] - g.z, b = px * d[0] + pz * d[2], c = px * px + pz * pz - r * r, e = b * b - a * c; if (e > 0 && a > 1e-6) { q = Math.max(0, (-b - Math.sqrt(e)) / a); const y = o[1] + d[1] * q; if (y < g.y - .2 || y > g.y + tall(g) * .95 || b > 0) q = 1e9; } }
      if (q < best) { best = q; k = 'obj'; ref = g; }
    }
    for (const p of pigs) if (!p.dead) { const K = KINDS[p.k]; let q = ball(p.x, p.y + K.c * p.sc, p.z, (K.r + .2) * p.sc, (K.k ?? Math.max(.3, K.h * .55)) * p.sc, o, d); if (K.big > 1.5) { const [r, ...e] = K.b[0]; for (const l of e) q = Math.min(q, ball(p.x + Math.sin(p.yaw) * l * p.sc, p.y + K.c * .55 * p.sc, p.z + Math.cos(p.yaw) * l * p.sc, r * p.sc, r * 1.25 * p.sc, o, d)); } if (q < best) { best = q; k = 'pig'; ref = p; } }
    for (const p of S.pieces) { if (Math.abs(p.x - S.x) > reach + 2 || Math.abs(p.z - S.z) > reach + 2) continue; const f = FREE[p.k]; let q = 1e9; if (f) { const r = Math.max(f[0] * .85, p.k === 'fogueira' ? .5 : p.k === 'canteiro' ? .7 : .13); q = slab([p.x - r, p.y, p.z - r, p.x + r, p.y + f[1] + (p.crop ? p.g * .7 : 0), p.z + r], o, d, .03); } else for (const b of boxes(p)) q = Math.min(q, slab(p.k === 'cerca' ? [b[0], b[1], b[2], b[3], b[4] - .3, b[5]] : b, o, d, .02)); if (p.k === 'porta' && p.open) q = Math.min(q, slab([p.x - 1, p.y, p.z - 1, p.x + 1, p.y + 2.1, p.z + 1], o, d, -.15) + .5); if (q < best) { best = q; k = 'piece'; ref = p; } }
    { const q = wallHit(o, d, reach, slab); if (q < best) { best = q; k = 'wall'; ref = null; } }
    for (let q = .2; q < best; q += .12) { const X = o[0] + d[0] * q, Y = o[1] + d[1] * q, Z = o[2] + d[2] * q; if (Y < terra(X, Z) && !(cave.over(X, Z) && cave.open(X, Y, Z))) { best = q; k = 'ground'; ref = null; break; } }
    // no celular a mira perdoa: sem nada na cruz, vale a pedra ou o porco logo à frente
    const h = held(), it = h && ITEMS[h.id]; if ((!k || k === 'ground') && reach < 4 && !it?.put && it?.tool !== 'pa') {
      let bs = 1, to = null; const hd = Math.hypot(d[0], d[2]) || 1, ease = (x, y, z, r, kk, g) => {
        const dx = x - o[0], dy = y - o[1], dz = z - o[2], q = Math.hypot(dx, dz), l = Math.hypot(q, dy); if (q - r > 2.6 || q < .05 || dx * d[0] + dz * d[2] < 0) return;
        const c = Math.max(0, Math.abs(dx * d[2] - dz * d[0]) / hd - r * .8) / .45 + Math.abs(Math.atan2(dy, q) - S.pitch) * .9; if (c < bs) { bs = c; k = kk; ref = g; best = Math.max(.3, l - r * .8); to = [dx / l, dy / l, dz / l]; }
      };
      for (const g of near) if ((g.t === 'rock' || g.t === 'cristal') && g.sc >= .2 && !isGone(g)) ease(g.x, g.y + .3 * g.sc * g.sy, g.z, radius(g), 'obj', g); for (const p of pigs) if (!p.dead) ease(p.x, p.y + KINDS[p.k].c * p.sc, p.z, KINDS[p.k].r + .1, 'pig', p);
      if (to) d.splice(0, 3, ...to);
    }
    ray.k = k; ray.ref = ref; ray.t = best; ray.x = o[0] + d[0] * best; ray.y = o[1] + d[1] * best; ray.z = o[2] + d[2] * best; return ray;
  }
  const HP = { tree: o => 10 * o.sc, pine: o => 10 * o.sc, mata: o => 12 * o.sc, palm: o => 9 * o.sc, moita: () => 2, cactus: o => 5 * o.sc, rock: o => 4 + 7 * o.sc, cristal: () => 9 };
  const NAME = { tree: 'Árvore (madeira)', mata: 'Árvore (madeira)', palm: 'Buriti (madeira)', pine: 'Pinheiro (madeira)', cactus: 'Cacto (fibra)', moita: 'Moita (fibra)', rock: 'Pedra', cristal: 'Cristal' };
  G.label = () => { // nome e quanto falta para quebrar
    const o = ray.ref; if (ray.k === 'obj') { if (o.born !== undefined && o.sc < .5) return ['Muda crescendo', null]; const m = HP[o.t](o); return [o.ore === 2 ? 'Pedra com carvão' : o.ore === 3 ? 'Pedra com ferro' : NAME[o.t], o.hit ? 1 - o.hit / m : null]; }
    if (ray.k === 'pig') return [o.k === 'cavalo' ? (o.tame ? 'Seu cavalo' : 'Cavalo selvagem') : KINDS[o.k].name, o.hp < KINDS[o.k].hp ? Math.max(0, o.hp / KINDS[o.k].hp) : null]; if (ray.k === 'piece') return [o.crop ? `${ITEMS[o.crop].name}${o.g < 1 ? ', ' + Math.floor(o.g * 100) + '%' : ''}` :ITEMS[o.k].name, o.hit ? 1 - o.hit / 6 : null]; return null;
  };

  // ---------- pancada
  const puff = (n, x, y, z, c, sp = 1, sz = .035, life = .7) => { for (let i = 0; i < n; i++) { const v = .7 + R() * .6; parts.emit(x, y, z, (R() - .5) * 4 * sp, (R() * 2.6 + .4) * sp, (R() - .5) * 4 * sp, life * (.6 + R() * .7), c[0] * v, c[1] * v, c[2] * v, -sz * (.5 + R()), t); } };
  const dust = (n, x, y, z, c, sz = .35, sp = 1) => { for (let i = 0; i < n; i++) parts.emit(x + (R() - .5) * .5, y + R() * .2, z + (R() - .5) * .5, (R() - .5) * 2.4 * sp, R() * 1.1 * sp, (R() - .5) * 2.4 * sp, .8 + R() * .9, c[0], c[1], c[2], sz * (.6 + R() * .7), t); };
  const EARTH = [.42, .2, .1], WHITE = [.8, .85, .95], WOODC = [.55, .34, .16], LEAFC = [.3, .24, .06], PINEC = [.07, .13, .07], ROCKC = [.35, .32, .29]; G.dust = dust; G.puff = puff;
  const ground = (x, z) => (biome(x, z) > .5 ? WHITE : EARTH);
  // lascas de madeira e cacos de pedra: peças de verdade, que quicam, param no chão e somem depois de um tempo
  const bits = []; G.bits = bits; const CHIPS = ['tree', 'mata', 'pine', 'palm'];
  const fling = (k, n, x, y, z, sz = 1) => { const a = Math.atan2(S.x - x, S.z - z); for (let i = 0; i < n; i++) { const q = a + (R() - .5) * 2.6, v = 1.4 + R() * 2.4; bits.push({ k, x, y, z, vx: Math.sin(q) * v, vy: 1.2 + R() * 2.6, vz: Math.cos(q) * v, rx: R() * 6, ry: R() * 6, rz: R() * 6, w: (R() - .5) * 22, u: (R() - .5) * 18, s: sz * (.55 + R() * .8), t: 0 }); } if (bits.length > 60) bits.splice(0, bits.length - 60); };
  function flying(dt) { for (let i = bits.length - 1; i >= 0; i--) { const b = bits[i]; if ((b.t += dt) > 14) { bits.splice(i, 1); continue; } if (b.rest) continue; b.vy -= 12 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt; b.rx += b.w * dt; b.ry += b.u * dt; const h = Math.max(support(b.x, b.z, b.y + .1)[0], -.02) + .012; if (b.y < h) { b.y = h; if (b.vy < -1.4) { b.vy *= -.34; b.vx *= .6; b.vz *= .6; b.w *= .5; b.u *= .5; } else { b.vy = 0; b.vx *= Math.exp(-10 * dt); b.vz *= Math.exp(-10 * dt); b.w = b.u = 0; b.rx += (Math.round(b.rx / Math.PI) * Math.PI - b.rx) * Math.min(1, dt * 14); if (Math.hypot(b.vx, b.vz) < .05) b.rest = 1; } } } }
  const struck = (o, x, y, z, pow) => { props.cuts.pop(x, y, z); if (CHIPS.includes(o.t)) { props.cuts.tree(o, x, y, z, pow[0]); fling('lasca', 2 + Math.round(pow[0]), x, y, z, .75 + pow[0] * .09); } else if (o.t === 'rock') { props.cuts.rock(o, x, y, z, pow[1]); fling('caco', 3, x, y, z); } };
  function wear() { const s = held(); if (s && s.d !== undefined) { if (--s.d <= 0) { S.inv[S.sel] = null; ui.say(`${ITEMS[s.id].name} quebrou`); audio.crack(); } G.inv = 1; } }
  function strike() {
    look(3.5); const s = held(), it = s && ITEMS[s.id], pow = it?.hit || HAND, o = ray.ref, { x, y, z } = ray; if (!ray.k) return;
    if (ray.k === 'obj') {
      const hard = o.t === 'rock' || o.t === 'cristal'; if (hard) { const tier = it?.tool === 'picareta' ? it.tier : 0; if (!tier || ((o.ore === 3 || o.t === 'cristal') && tier < 2)) { audio.stone(); puff(3, x, y, z, ROCKC, .7); me.shake = .12; ui.say(o.t === 'cristal' ? 'Cristal pede uma picareta de pedra' : o.ore === 3 ? 'Ferro pede uma picareta de pedra' : 'Pedra só quebra com picareta'); return; } }
      o.hit += pow[hard ? 1 : 0]; const c = o.t === 'cristal' ? [.35, .8, .95] : o.t === 'rock' ? (o.ore === 2 ? [.06, .06, .07] : ROCKC) : o.t === 'cactus' ? [.12, .2, .07] : WOODC; puff(7, x, y, z, c, 1, .024); dust(hard ? 4 : 2, x, y, z, hard ? [.5, .47, .43] : [.62, .47, .30], hard ? .2 : .13, .5); struck(o, x, y, z, pow); hard ? audio.stone() : audio.chop(); if (o.t === 'cristal') audio.tone(1900, 1700, .4, .08, 'sine'); me.shake = hard ? .3 : .26; me.stop = .05; navigator.vibrate?.(12); wear();
      if (!hard && o.t !== 'cactus' && o.t !== 'moita') { props.uHit.value.set(o.x, o.z, 1, 0); for (let i = 0; i < 5; i++) { const a = R() * 6.28, r = R() * 1.8, l = o.t === 'pine' ? (biome(o.x, o.z) > .5 ? WHITE : PINEC) : LEAFC; parts.emit(o.x + Math.cos(a) * r, o.y + tall(o) * (.5 + R() * .3), o.z + Math.sin(a) * r, 0, -.2, 0, 1.6, ...l, -.05, t); } }
      if (o.hit >= HP[o.t](o)) broke(o); return;
    }
    if (ray.k === 'pig') { hitPig(o, pow[2]); wear(); me.shake = .12; return; } if (ray.k === 'wall') { audio.stone(); puff(4, x, y, z, ROCKC, .7); me.shake = .08; return; }
    if (ray.k === 'piece') { o.hit = (o.hit || 0) + pow[0]; o.hitT = t; audio.chop(); puff(6, x, y, z, WOODC); me.shake = .1; if (o.hit >= 6) { if (o.inv) for (const s of o.inv) if (s) drops.push({ ...s, x: o.x, y: o.y + .5, z: o.z, vx: (R() - .5) * 3, vy: 2 + R() * 2, vz: (R() - .5) * 3, a: R() * 6, t: 0 }); if (o.crop) drop('sem_' + o.crop, 1, o.x, o.y + .3, o.z); if (o.k !== 'canteiro') drop(o.k, 1, o.x, o.y + .5, o.z); G.delPiece(o); } return; }
    const under = cave.open(S.x, S.y + 1, S.z), g = under ? ROCKC : ground(x, z); if (it?.tool === 'pa' && cave.over(x, z)) { audio.stone(); puff(4, x, y + .05, z, ROCKC, .7); ui.say('Aqui a rocha é dura demais para cavar'); return; } if (it?.tool === 'pa') { G.scoop = (G.scoop || 0) + pow[3]; audio.dirt(); puff(8, x, y + .05, z, g, .8, .05); wear(); if (G.scoop >= 4) { G.scoop = 0; if (dig(x, z, -.5) < -.05) { G.send('dg', +x.toFixed(2), +z.toFixed(2), -.5); terrain.touch(x, z, 2); props.clearGrass(); drop('terra', 1, x, y + .3, z, .5); dust(5, x, y, z, g); G.dirty = true; } else ui.say('Fundo demais para cavar'); } }
    else if (it?.tool === 'picareta' || it?.tool === 'machado' || !s || !it?.food) { audio.dirt(); puff(5, x, y + .05, z, g, .6, .04); if (!under && biome(x, z) < .5 && terra(x, z) > .6) { const q = R(); if (q < .22) drop('fibra', 1, x, y + .2, z, .4); else if (q < .31) drop(q < .275 ? 'sem_milho' : 'sem_abobora', 1, x, y + .2, z, .4); } }
  }
  function broke(o, quiet) { // quiet: quem quebrou foi um amigo, e o que caiu é dele
    remove(o); props.cuts.sync(); G.dirty = true; if (!quiet) G.send('rm', o.id); else { if (Math.hypot(o.x - S.x, o.z - S.z) > 90) return; if (W.TREE[o.t] ? o.sc < .5 : true) { puff(14, o.x, o.y + .5, o.z, o.t === 'cactus' || o.t === 'moita' ? [.12, .2, .07] : ROCKC, 1.2, .05); return; } }
    if (o.t === 'cristal') { for (let i = 0; i < 1 + Math.round(R()); i++) drop('cristal', 1, o.x, o.y + .4, o.z); puff(22, o.x, o.y + .4, o.z, [.35, .8, .95], 1.3, .05); audio.fall(); [1300, 1700, 2300].forEach((f, i) => audio.tone(f, f * .97, .5, .07, 'sine', i * .05)); return; }
    if (o.t === 'rock') { const n = 2 + Math.round(o.sc * 2.2); for (let i = 0; i < n; i++) drop('pedra', 1, o.x, o.y + .4, o.z); if (o.ore) for (let i = 0; i < 1 + Math.round(o.sc * 1.4); i++) drop(o.ore === 2 ? 'carvao' : 'ferro', 1, o.x, o.y + .5, o.z); puff(26, o.x, o.y + .4, o.z, ROCKC, 1.5, .06); dust(10, o.x, o.y + .3, o.z, ROCKC, .5); audio.fall(); me.shake = .35; return; }
    if (o.t === 'cactus' || o.t === 'moita' || o.sc < .5) { for (let i = 0; i < 2; i++) drop('fibra', 1, o.x, o.y + 1, o.z); puff(20, o.x, o.y + (o.t === 'moita' ? .5 : 1), o.z, o.t === 'moita' ? LEAFC : [.12, .2, .07], 1.2, .06); audio.crack(); return; }
    // tomba para longe de quem cortou
    const d = Math.atan2(o.x - S.x, o.z - S.z) + (R() - .5) * .5; fell.push({ o: { ...o }, quiet, d, a: .03, v: .12, t: 0, land: 0, m: new T.Matrix4() }); audio.crack();
  }
  const Q = new T.Quaternion(), Q2 = new T.Quaternion(), AX = new T.Vector3(), UP = new T.Vector3(0, 1, 0), V1 = new T.Vector3(), V2 = new T.Vector3();
  function falling(dt) {
    for (let i = fell.length - 1; i >= 0; i--) {
      const f = fell[i], o = f.o, L = tall(o) * .72, dx = Math.sin(f.d), dz = Math.cos(f.d); f.t += dt;
      if (!f.land) { f.v += Math.sin(f.a) * 2.7 * dt; f.a += f.v * dt; const x = o.x + dx * Math.sin(f.a) * L, z = o.z + dz * Math.sin(f.a) * L, y = o.y + Math.cos(f.a) * L; if (y < Math.max(terra(x, z), 0) + .35 * o.sc || f.a > 2) { f.land = 1e-4; audio.fall(); me.shake = Math.max(me.shake, .7 * smooth(16, 3, Math.hypot(S.x - o.x, S.z - o.z))); for (let k = 1; k < 7; k++) { const q = k / 6 * L * 1.2, px = o.x + dx * q, pz = o.z + dz * q; dust(3, px, terra(px, pz) + .2, pz, ground(px, pz), .8, 1.5); puff(5, px, terra(px, pz) + .8, pz, o.t === 'pine' ? PINEC : LEAFC, 1.1, .08, 1.3); } } }
      else if ((f.land += dt) > .75) { if (f.quiet) { fell.splice(i, 1); continue; } const n = 3 + Math.round(o.sc * 2); for (let k = 0; k < n; k++) { const q = .8 + k / n * L, px = o.x + dx * q, pz = o.z + dz * q; drop('madeira', 1, px, Math.max(terra(px, pz), 0) + .5, pz, .4); } const q = L * .9, px = o.x + dx * q, pz = o.z + dz * q, py = Math.max(terra(px, pz), 0) + .6; drop('graveto', 1 + (R() * 2 | 0), px, py, pz); if (R() < .75) drop('fibra', 1 + (R() * 2 | 0), px, py, pz); if (R() < .6) drop('muda', 1, px, py, pz); if (o.t !== 'pine' && R() < .4) drop('pequi', 1 + (R() * 2 | 0), px, py, pz); for (let k = 0; k < 24; k++) puff(1, o.x + dx * R() * L * 1.2 + R() - .5, py + R() * .6, o.z + dz * R() * L * 1.2 + R() - .5, o.t === 'pine' ? PINEC : LEAFC, .7, .09, 1.2); fell.splice(i, 1); continue; }
      AX.set(dz, 0, -dx); Q.setFromAxisAngle(AX, f.a); Q2.setFromAxisAngle(UP, o.r); f.m.compose(V1.set(o.x, o.y + .3 * Math.min(1, f.a), o.z), Q.multiply(Q2), V2.set(o.sc, o.sc * o.sy, o.sc));
    }
  }

  // ---------- coisas soltas no chão
  function loose(dt) {
    for (let i = drops.length - 1; i >= 0; i--) {
      const d = drops[i]; d.t += dt; const dx = S.x - d.x, dy = S.y + .7 - d.y, dz = S.z - d.z, q = Math.hypot(dx, dy, dz);
      if (d.t > .55 && q < 2.1 && !me.dead) {
        if (q < .75) { const left = give(d.id, d.n, d.d), n = d.n - left; if (n > 0) { if (d.net) G.send('dk', d.net, left); S.got[d.id] = (S.got[d.id] || 0) + n; ui.got(d.id, n); audio.pick(); G.inv = 1; } if (!left) { drops.splice(i, 1); continue; } d.n = left; d.t = -2; if (t - (G.fullT || -9) > 4) { G.fullT = t; ui.say('A mochila está cheia'); } }
        else { const k = dt * (10 - q * 3) / q; d.x += dx * k; d.y += dy * k; d.z += dz * k; continue; }
      }
      if (d.t > 420) { drops.splice(i, 1); continue; } if (d.rest) continue;
      d.vy -= 13 * dt; d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt; const h = Math.max(support(d.x, d.z, d.y + .1)[0], -.02); if (d.y < h) { d.y = h; if (d.vy < -1.2) { d.vy *= -.32; d.vx *= .55; d.vz *= .55; } else { d.vy = 0; d.vx *= Math.exp(-9 * dt); d.vz *= Math.exp(-9 * dt); if (Math.hypot(d.vx, d.vz) < .05) d.rest = 1; } }
    }
  }

  // ---------- bichos (creatures.js)
  const newPig = (x, z, home, k) => mobs.spawn(x, z, home, k);
  const hitPig = (p, d) => { if (p.tame) { rd.neigh(.3); ui.say('Este cavalo é seu amigo'); return; } if (G.owner()) mobs.strike(p, d, S, { me: 1 }); else { p.hurt = 1; audio.flesh(); puff(6, p.x, p.y + .6, p.z, [.5, .3, .22], .7); G.send('ht', p.id, d); } };

  // ---------- construir
  const at = (k, x, y, z) => S.pieces.find(p => p.k === k && Math.abs(p.x - x) < .3 && Math.abs(p.z - z) < .3 && Math.abs(p.y - y) < .6);
  const wallAt = (x, y, z) => S.pieces.find(p => ITEMS[p.k].put === 'muro' && Math.abs(p.x - x) < .3 && Math.abs(p.z - z) < .3 && Math.abs(p.y - y) < .9);
  const edges = (cx, cz) => [[cx, cz - 1.5, 0], [cx, cz + 1.5, 0], [cx - 1.5, cz, HALF], [cx + 1.5, cz, HALF]];
  function aim() {
    const s = held(), it = s && ITEMS[s.id]; if (!it?.put) return null; const k = s.id; look(6); const d = dirv(), fl = Math.hypot(d[0], d[2]) || 1, f = [d[0] / fl, d[2] / fl];
    if (it.put === 'terra' || it.put === 'muda') { const ok = ray.k === 'ground' && !cave.over(ray.x, ray.z) && ray.t < 4.5 && ray.y > (it.put === 'muda' ? .4 : -9) && !G.blocked(ray.x, ray.z); return { k, x: ray.x, y: ray.y, z: ray.z, a: 0, ok, why: 'Mire no chão', plain: it.put }; }
    if (it.put === 'livre') {
      const a = Math.atan2(-f[0], -f[1]) + Math.PI; if (k === 'tocha' && ray.k === 'piece' && ITEMS[ray.ref.k].put === 'muro' && ray.t < 4.5) { const along = Math.abs(Math.cos(ray.ref.a)) > .5, n = along ? [0, S.z > ray.ref.z ? 1 : -1] : [S.x > ray.ref.x ? 1 : -1, 0]; return { k, x: along ? ray.x : ray.ref.x + n[0] * .13, y: ray.y - .35, z: along ? ray.ref.z + n[1] * .13 : ray.z, a: Math.atan2(n[0], n[1]), w: 1, ok: true }; }
      const q = Math.min(ray.k ? ray.t * Math.hypot(d[0], d[2]) : 3, 4), x = S.x + f[0] * Math.max(q, 1.2), z = S.z + f[1] * Math.max(q, 1.2), y = support(x, z, Math.max(S.y, ray.k ? ray.y : S.y) + .2)[0], r = FREE[k][0] || .2, flat = Math.max(...[[r, 0], [-r, 0], [0, r], [0, -r]].map(([p, o]) => Math.abs(support(x + p, z + o, y + .3)[0] - y)));
      const hit = around(x, z, 3, near).some(o => !isGone(o) && Math.abs(o.y - y) < 3 && Math.hypot(o.x - x, o.z - z) < radius(o) + r) || S.pieces.some(p => FREE[p.k] && Math.hypot(p.x - x, p.z - z) < FREE[p.k][0] + r && Math.abs(p.y - y) < 1.2); if (k === 'carroca') { const out = cave.open(S.x, S.y + 1, S.z); return { k, x, y, z, a: S.yaw, ok: !hit && !out && flat < .8 && y > -.02, why: hit ? 'Não cabe aqui' : out ? 'A carroça não cabe na mina' : 'Procure um lugar mais plano' }; } return { k, x, y, z, a, ok: !hit && flat < .7 && y > -.02, why: hit ? 'Não cabe aqui' : 'Procure um lugar mais plano' };
    }
    if (cave.open(S.x, S.y + 1, S.z)) return { k, x: S.x + f[0] * 2, y: S.y, z: S.z + f[1] * 2, a: 0, ok: false, why: 'Dentro da mina não dá para construir' };
    // peças de casa encaixam numa grade de 3 m
    const reach = ray.k ? Math.min(ray.t * Math.hypot(d[0], d[2]), 4.4) : 4.2, px = S.x + f[0] * Math.max(1.2, reach), pz = S.z + f[1] * Math.max(1.2, reach), up = S.pitch > .32; let ci = Math.round(px / MOD) * MOD, cj = Math.round(pz / MOD) * MOD;
    const tops = (cx, cz) => edges(cx, cz).flatMap(([x, z]) => S.pieces.filter(p => ITEMS[p.k].put === 'muro' && p.k !== 'cerca' && Math.abs(p.x - x) < .3 && Math.abs(p.z - z) < .3).map(p => p.y + WALL));
    if (it.put === 'piso') {
      const nb = (cx, cz) => S.pieces.filter(p => p.k === 'piso' && Math.abs(p.x - cx) + Math.abs(p.z - cz) < MOD + .3).map(p => p.y).filter(y => Math.abs(y - S.y) < 1.6);
      if (up) { const c = Math.round(S.x / MOD) * MOD, e = Math.round(S.z / MOD) * MOD, U = tops(ci, cj).length ? [ci, cj] : [c, e], y = tops(...U).sort((a, b) => a - b).find(y => y > S.y + 1); if (y !== undefined) { const Y = y + SLAB - WALL; return { k, x: U[0], y: Y, z: U[1], a: 0, ok: !at('piso', U[0], Y, U[1]), why: 'Já tem piso aqui' }; } }
      if (nb(ci, cj).length && at('piso', ci, nb(ci, cj)[0], cj)) { if (Math.abs(f[0]) > Math.abs(f[1])) ci += Math.sign(f[0]) * MOD; else cj += Math.sign(f[1]) * MOD; }
      const cs = [[-1.5, -1.5], [1.5, -1.5], [-1.5, 1.5], [1.5, 1.5], [0, 0]].map(([a, b]) => heightAt(ci + a, cj + b)), hi = Math.max(...cs), lo = Math.min(...cs), n = nb(ci, cj), y = n.length ? n[0] : hi + .12, tree = around(ci, cj, 2.4, near).some(o => !isGone(o) && Math.abs(o.x - ci) < 1.5 + radius(o) && Math.abs(o.z - cj) < 1.5 + radius(o));
      return { k, x: ci, y, z: cj, a: 0, ok: !tree && !at('piso', ci, y, cj) && hi < y + .35 && lo > y - 2.6, why: tree ? 'Tem algo no caminho: quebre antes' : at('piso', ci, y, cj) ? 'Já tem piso aqui' : 'O chão é torto demais aqui' };
    }
    if (it.put === 'muro') {
      let best = null, bs = 1e9; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const [x, z, r] of edges(ci + a * MOD, cj + b * MOD)) {
        const q = Math.hypot(x - px, z - pz); if (q > 3 || (Math.abs(r ? S.x - x : S.z - z) < .75 && Math.abs(r ? S.z - z : S.x - x) < 2)) continue; let y = null; if (k !== 'cerca') for (const p of S.pieces) if (p.k === 'piso' && Math.abs(p.y - S.y) < 1.3 && Math.abs(p.x - x) + Math.abs(p.z - z) < 1.8) y = p.y;
        const has = y !== null; if (y === null) y = Math.min(heightAt(x + (r ? 0 : 1.4), z + (r ? 1.4 : 0)), heightAt(x - (r ? 0 : 1.4), z - (r ? 1.4 : 0))) + .02; let w = wallAt(x, y, z); if (w && up && k !== 'cerca') { while (w) { y = w.y + SLAB; w = wallAt(x, y, z); } } // olhando para cima, empilha
        const sc = q + Math.max(0, 2.3 - Math.abs(r ? S.x - x : S.z - z)) * .6 - (has ? 1.1 : 0) + (w ? 2.5 : 0) - Math.abs(r ? f[0] : f[1]) * .5; if (sc < bs) { bs = sc; best = { k, x, y, z, a: r, ok: !w && Math.abs(y - S.y) < 7, why: 'Já tem parede aqui' }; }
      }
      if (best && around(best.x, best.z, 2, near).some(o => !isGone(o) && Math.abs(o.x - best.x) < (best.a ? .2 : 1.5) + radius(o) && Math.abs(o.z - best.z) < (best.a ? 1.5 : .2) + radius(o))) { best.ok = false; best.why = 'Tem algo no caminho: quebre antes'; } return best;
    }
    let best = null, bs = 1e9; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const x = Math.round(S.x / MOD + f[0] * .45) * MOD + a * MOD, z = Math.round(S.z / MOD + f[1] * .45) * MOD + b * MOD, y = Math.max(-1e9, ...tops(x, z)); if (y < -1e8 || at('telhado', x, y, z)) continue; const q = Math.hypot(x - px, z - pz); if (q < bs) { bs = q; best = { k, x, y, z, ok: true }; } }
    if (!best) return { k, x: ci, y: S.y + 2.7, z: cj, a: 0, ok: false, why: 'O telhado vai em cima de paredes' }; best.a = ((Math.round(Math.atan2(-f[0], -f[1]) / HALF) % 4) + 4) % 4 * HALF; return best;
  }
  function place() {
    const g = aim(); if (!g) return; if (!g.ok) { ui.say(g.why || 'Não dá para colocar aqui'); audio.no(); return; }
    if (g.plain === 'terra') { if (dig(g.x, g.z, .4) < .05) { ui.say('Alto demais para aterrar'); return; } G.send('dg', +g.x.toFixed(2), +g.z.toFixed(2), .4); terrain.touch(g.x, g.z, 2); props.clearGrass(); audio.dirt(); dust(4, g.x, g.y + .2, g.z, EARTH); }
    else if (g.plain === 'muda') { const o = plant(biome(g.x, g.z) > .4 ? 'pine' : 'tree', g.x, g.z, S.time); G.send('pl', { ...o, x: +o.x.toFixed(2), z: +o.z.toFixed(2) }); audio.dirt(); ui.say('Em uns minutos vira árvore'); }
    else { const p = { k: g.k, x: g.x, y: g.y, z: g.z, a: g.a }; if (g.w) p.w = 1; if (BOX[g.k]) p.inv = new Array(24).fill(null); G.addPiece(p); S.put[g.k] = (S.put[g.k] || 0) + 1; audio.place(); dust(4, g.x, g.y + .1, g.z, ground(g.x, g.z), .3); }
    spend(); G.inv = 1; G.dirty = true;
  }
  // o que o botão Usar faz agora
  G.action = () => { const s = held(), it = s && ITEMS[s.id], p = ray.k === 'piece' && ray.t < 3.8 ? ray.ref : null, x = rd.act(p, s) || sk.act(p, s); if (x) return x[0]; if (p?.k === 'porta') return p.open ? 'Fechar' : 'Abrir'; if (p?.k === 'cama') return 'Dormir'; if (p && (p.k === 'bancada' || p.k === 'forno' || p.k === 'fogueira') && !(it?.put && it.put !== 'livre')) return 'Usar'; if (it?.put) return it.put === 'muda' ? 'Plantar' : 'Colocar'; if (it?.food) return 'Comer'; return null; };
  // ---------- remover: tudo o que a pessoa pôs no mundo volta para a mochila com um toque, inteiro
  const keep = (id, n, d, x, y, z) => { const left = give(id, n, d); if (left < n) ui.got(id, n - left); if (left) drops.push({ id, n: left, ...(d !== undefined ? { d } : {}), x, y, z, vx: (R() - .5) * 2, vy: 2, vz: (R() - .5) * 2, a: R() * 6, t: 0 }); };
  G.removable = () => { if (me.ride || me.dead || me.sleep || ray.t > 4.2) return null; if (ray.k === 'piece') return ray.ref; return ray.k === 'obj' && ray.ref.born !== undefined && ray.ref.sc < .5 ? ray.ref : null; };
  G.pull = () => {
    const p = G.removable(); if (!p) return; const at = [p.x, p.y + .5, p.z];
    if (p.born !== undefined) { G.send('rm', p.id); remove(p); G.dirty = true; keep('muda', 1, undefined, ...at); } else {
      if (p.inv) for (const s of p.inv) if (s) keep(s.id, s.n, s.d, ...at); if (p.crop) keep(p.g >= 1 ? p.crop : 'sem_' + p.crop, 1, undefined, ...at); keep(p.k, 1, undefined, ...at); G.delPiece(p); }
    audio.place(); dust(5, p.x, p.y + .15, p.z, ground(p.x, p.z), .3); G.inv = 1; look(3.6);
  };
  // para onde a bússola aponta: objetivo do momento, casa, lugares por perto e amigos. Ângulo 0 = norte
  let goal = null; const SEEK = { arvore: o => W.TREE[o.t], pedra: o => o.t === 'rock' };
  function seek() {
    const k = STEPS[S.step]?.[2]; goal = null; if (!k) return; let bd = 1e9; const near1 = (x, z) => { const d = Math.hypot(x - S.x, z - S.z); if (d < bd) { bd = d; goal = [x, z]; } };
    if (SEEK[k]) { for (const o of around(S.x, S.z, 40)) if (!isGone(o) && SEEK[k](o)) near1(o.x, o.z); } else if (KINDS[k]) { for (const p of pigs) if (p.k === k && !p.dead) near1(p.x, p.z); } else if (k === 'neve') { const d = Math.hypot(S.x, S.z) || 1; goal = [S.x + S.x / d * 99, S.z + (S.z || 1) / d * 99]; } else for (const s of W.sites(S.x, S.z, 700)) if (s.t === k) near1(s.x, s.z);
  }
  G.marks = () => { const L = [], add = (c, x, z) => { if (Math.hypot(x - S.x, z - S.z) > 3) L.push([c, Math.atan2(x - S.x, S.z - z)]); }; for (const s of sitesNear(S.x, S.z)) add('place', s.x, s.z); for (const [k, x, z] of S.flags) if (k === 'casa' || Math.hypot(x - S.x, z - S.z) < 450) add(k, x, z); if (S.home && !S.flags.some(f => f[0] === 'casa')) add('home', ...S.home); for (const f of G.friends()) add('pal', f.x, f.z); if (goal) add('goal', ...goal); for (const p of pigs) { if (p.dead) continue; if (p.tame && !me.ride) add('horse', p.x, p.z); else if (p.k === 'dragao' ? p.mode !== 'ninho' && Math.hypot(p.x - S.x, p.z - S.z) < 260 : KINDS[p.k].day && p.st === 'caça' && Math.hypot(p.x - S.x, p.z - S.z) < 60) add('foe', p.x, p.z); } return L; };
  G.now = () => Date.now(); // os testes trocam esta função para ver outras horas
  G.act = () => {
    if (me.dead || me.sleep) return; const a = G.action(), p = ray.ref; if (!a) return; const q = ray.k === 'piece' && ray.t < 3.8 ? p : null, x = rd.act(q, held()) || sk.act(q, held()); if (x) return x[1]();
    if (a === 'Abrir' || a === 'Fechar') { G.setPiece(p, { open: !p.open }); audio.hit(600, 300, .2, .3, 2); } else if (a === 'Usar') ui.bag();
    else if (a === 'Dormir') { if (pigs.some(q => KINDS[q.k].foe && !q.dead && Math.hypot(q.x - S.x, q.z - S.z) < 16)) return ui.say('Tem perigo por perto: não dá para dormir'); S.home = [p.x + Math.cos(p.a) * 1.2, p.z - Math.sin(p.a) * 1.2]; me.sleep = 1e-4; }
    else if (a === 'Comer') { if (S.food > 97) return ui.say('Você está sem fome'); const it = ITEMS[held().id]; S.food = Math.min(100, S.food + it.food); S.hp = Math.min(100, S.hp + it.food * .15); spend(); audio.eat(); me.eat = .5; G.inv = 1; } else place();
  };

  // ---------- a pessoa
  function hurt(n, why) { if (me.dead || me.sleep) return; S.hp -= n; me.hurt = 1; audio.hurt(); navigator.vibrate?.(50); if (S.hp <= 0) { S.hp = 0; me.dead = 1e-4; if (me.ride) rd.leave(); me.line = null; ui.say(why || 'Você desmaiou', 3); } }
  function walk(dt) {
    let mx = inp.mx, mz = inp.mz; const l = Math.hypot(mx, mz); if (l > 1) { mx /= l; mz /= l; } const run = l > .92 && mz > .4 && S.food > 6 && !me.crouch, sp = me.swim ? 2.5 : me.crouch ? 1.9 : run ? 6.6 : 4.1; me.run += ((run && !me.swim ? 1 : 0) - me.run) * (1 - Math.exp(-6 * dt));
    const s = Math.sin(S.yaw), c = Math.cos(S.yaw), wx = (mx * c - mz * s) * sp, wz = (-mx * s - mz * c) * sp, k = 1 - Math.exp(-(me.ground ? 11 : me.swim ? 4 : 2.2) * dt); me.vx += (wx - me.vx) * k; me.vz += (wz - me.vz) * k;
    const objs = around(S.x, S.z, 4, near), ox = S.x, oz = S.z, y0 = S.y, b = { x: S.x + me.vx * dt, z: S.z + me.vz * dt, y: S.y }; mobs.block(b, .32, 1.75); push(b, .32, 1.75, objs);
    const inC = cave.floor(ox, S.y, oz) !== null, g0 = terra(ox, oz), g1 = terra(b.x, b.z), run2 = Math.hypot(b.x - ox, b.z - oz); if (me.ground && !inC && cave.floor(b.x, S.y, b.z) === null && g1 > y0 + .02 && g1 - g0 > run2 * 1.45) { // barranco: escorrega de lado em vez de subir
      const e = .3, nx = terra(ox + e, oz) - terra(ox - e, oz), nz = terra(ox, oz + e) - terra(ox, oz - e), nl = Math.hypot(nx, nz) || 1, q = ((b.x - ox) * nx + (b.z - oz) * nz) / nl; if (q > 0) { b.x -= nx / nl * q; b.z -= nz / nl * q; } }
    S.x = b.x; S.z = b.z; const [g, m] = support(S.x, S.z, S.y, objs); me.mat = m; const water = m === 'água' && g < -.95;
    me.swim = water && S.y < -.7; if (me.swim) { me.vy += (clamp(-1.08 + Math.sin(t * 1.7) * .05 - S.y, -1, 1) * 5 - me.vy) * (1 - Math.exp(-5 * dt)); S.y += me.vy * dt; me.ground = false; if (inp.jump) me.vy = 1.4; }
    else {
      if (inp.jump && me.ground) { me.crouch = false; me.vy = 5.9; me.ground = false; audio.step(m, 1); } me.vy -= 16 * dt; S.y += me.vy * dt;
      if (me.vy > 0) for (const p of S.pieces) if (p.k === 'piso' && Math.abs(p.x - S.x) < 1.6 && Math.abs(p.z - S.z) < 1.6 && S.y + 1.75 > p.y - .16 && S.y < p.y - 1) { me.vy = 0; S.y = p.y - .16 - 1.75; }
      if (me.vy > 0) { const c = Math.min(ceiling(S.x, S.z, S.y), cave.roof(S.x, S.y, S.z)); if (S.y + 1.72 > c) { S.y = Math.max(g, c - 1.72); me.vy = 0; } }
      const stick = me.ground && me.vy <= 0 && S.y - g < .5; if (S.y <= g || stick) { if (!me.ground && me.vy < -4) { audio.step(m, 1); me.dip = Math.min(1, -me.vy / 12); if (m !== 'água' && me.vy < -11.5) hurt((-me.vy - 11) * 7, 'A queda foi alta demais'); } S.y = g; me.vy = 0; me.ground = true; } else me.ground = false;
    }
    me.speed = Math.hypot(S.x - ox, S.z - oz) / dt; if (me.ground || me.swim) { me.bob += me.speed * dt * (me.swim ? 1 : 1.55); const q = Math.floor(me.bob / Math.PI); if (q !== me.stepK && me.speed > .8) { me.stepK = q; audio.step(m, me.run > .5); if (me.run > .6 && m !== 'água' && m !== 'madeira' && m !== 'pedra') dust(1, S.x, S.y + .05, S.z, ground(S.x, S.z), .25, .5); } }
    me.lift = (me.lift || 0) + (y0 - S.y > -.6 && S.y > y0 && me.ground ? y0 - S.y : 0); me.lift *= Math.exp(-14 * dt); me.dip = (me.dip || 0) * Math.exp(-7 * dt); // sobe degraus sem tranco
  }
  function body(dt) {
    S.food = Math.max(0, S.food - dt * (.075 + me.run * .11)); if (S.food > 62 && S.hp < 100 && Math.abs(S.temp) < .99) { S.hp = Math.min(100, S.hp + dt * 1.6); } if (S.food <= 0 && S.hp > 12) S.hp -= dt * .9;
    if (S.food < 18 && !G.hungry) { G.hungry = 1; ui.say('Você está com fome'); } else if (S.food > 40) G.hungry = 0;
    for (const p of S.pieces) if (p.k === 'fogueira' && Math.hypot(p.x - S.x, p.z - S.z) < .5 && Math.abs(S.y - p.y) < .6 && me.hurt < .3) hurt(7, 'O fogo queima');
    if (me.dead) { me.dead += dt; if (me.dead > 2.6) { me.dead = 0; S.temp = 0; S.hp = 60; S.food = Math.max(S.food, 40); const [x, z] = S.home || [0, 0]; S.x = x; S.z = z; S.y = support(x, z, 1e3)[0] + .05; me.vx = me.vy = me.vz = 0; G.warp = 1; ui.say(S.home ? 'Você acordou na sua cama' : 'Você acordou onde começou'); } }
    if (me.sleep) { me.sleep += dt; if (me.sleep > 1.4 && !me.slept) { me.slept = 1; S.hp = 100; S.food = Math.min(S.food, Math.max(20, S.food - 12)); S.slept++; G.warp = 1; } if (me.sleep > 2.8) { me.sleep = me.slept = 0; ui.say(greet(brasilia(G.now()).h) + '. Você descansou'); // a hora é a de Brasília: dormir recupera a vida, não adianta o relógio
     } }
  }
  let gr = 0; function slow() { // duas vezes por segundo: tempo, abrigo, horta e lugares novos
    const ms = G.now(), c = brasilia(ms), alt = Math.sin(c.u * Math.PI) * (c.day ? .74 : -.62); G.sky = weather(ms); G.noon = c.day ? Math.sin(c.u * Math.PI) : 0; G.night = smooth(.1, -.1, alt) * .25 + smooth(.1, .22, -alt) * .75; G.dry = sk.shelter(); sk.growth(.5);
    if (G.owner()) for (const q of [S, ...G.friends()]) for (const s of sitesNear(q.x, q.z)) if (!S.seen[s.id] && (s.big ? W.reach(s, q.x, q.z) < s.r0 + 45 : Math.hypot(s.x - q.x, s.z - q.z) < 95)) { S.seen[s.id] = 1; for (const p of furnish(s, ITEMS)) { p.i = pid(); S.pieces.push(p); G.send('pp', pack(p)); } reindex(); }
    seek(); for (const s of sitesNear(S.x, S.z)) if (W.reach(s, S.x, S.z) < s.r0 && !S.got['@' + s.t]) { S.got['@' + s.t] = 1; ui.say(s.t === 'vila' ? 'Vila abandonada' : s.t === 'castelo' ? 'Castelo do dragão' : 'Mina antiga', 3); }
  }
  const pack = p => ({ k: p.k, i: p.i, x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2), a: +p.a.toFixed(3), ...(p.w ? { w: 1 } : {}), ...(p.open ? { open: true } : {}), ...(p.crop ? { crop: p.crop, g: +p.g.toFixed(3) } : {}), ...(p.inv ? { inv: p.inv } : {}) }); G.pack = pack;
  G.step = (dt, live) => {
    t += dt; S.time += dt; me.cool -= dt; me.shake = Math.max(0, me.shake - dt * 1.4); me.hurt = Math.max(0, me.hurt - dt * 1.6); me.eat = Math.max(0, (me.eat || 0) - dt); if (me.swim || me.ride) me.crouch = false; me.low += ((me.crouch ? 1 : 0) - me.low) * (1 - Math.exp(-11 * dt)); const h = props.uHit.value; if (h.z > 0) h.z = Math.max(0, h.z - dt * 3.2);
    if (live && !me.dead && !me.sleep) { me.ride ? rd.step(dt) : walk(dt); if (inp.hit && !me.ride && !me.line && me.cool <= 0) { me.cool = .5; me.swing = 1e-4; me.hitAt = .19; audio.whoosh(); } }
    if (me.swing) { if (me.stop > 0) me.stop -= dt; else me.swing += dt; if (me.hitAt && me.swing >= me.hitAt) { me.hitAt = 0; if (live) strike(); } if (me.swing > .46) me.swing = 0; } // me.stop: a lâmina trava um instante no alvo
    if (live) { body(dt); if (!me.dead && !me.sleep) { sk.climate(dt); sk.angle(dt); } if (!S.snow && biome(S.x, S.z) > .5) { S.snow = 1; ui.say('Você chegou na neve'); } while (S.step < STEPS.length && STEPS[S.step][1](S)) { S.step++; audio.done(); } }
    falling(dt); loose(dt); flying(dt); props.cuts.step(dt); mobs.step(dt, G.night); if ((gr -= dt) < 0) { gr = .5; slow(); if (grow(S.time)) G.dirty = true; for (const p of S.pieces) if (p.hit && t - p.hitT > 5) p.hit = 0; }
  };
  G.gone = isGone; G.drop = drop; G.wear = wear; mobs = makeCreatures({ G, audio, parts, support, push, drop, hurt, puff, dust, ui }); G.around = around; sk = makeSkills({ G, me, audio, ui, parts, drop, hurt, puff, wear }); rd = makeRide({ G, me, inp, audio, ui, parts, support, push }); G.mobs = mobs; G.sk = sk; G.rd = rd; G.alt = () => (me.dead || me.sleep ? null : rd.alt());
  G.look = look; G.aim = aim; G.support = support; G.newPig = newPig; G.dirv = dirv; G.reindex = reindex; G.hurt = hurt; G.broke = broke;
  // ---------- guardar e abrir
  G.open = w => {
    const seed = w?.world?.seed ?? (R() * 1e6 | 0), old = w && w.world && w.world.start === undefined; const was = W.load(w?.world || { seed }, w?.pieces || [], w?.seen || {}), swap = L => { for (const o of L || []) if (o) { if (o.k === 'jetski') o.k = 'carroca'; if (o.id === 'jetski') o.id = 'carroca'; if (o.inv) swap(o.inv); } }; if (w) { swap(w.pieces); swap(w.inv); swap(w.loose); } forget(); S = w ? { ...fresh(seed), ...w } : fresh(seed); delete S.world; S.seen = { ...S.seen }; S.flags = flagsOf(S.flags); ui.map.reset(); for (const k of was) delete S.seen[k]; S.pieces = S.pieces.filter(p => ITEMS[p.k]); S.inv = S.inv.map(s => (s && ITEMS[s.id] ? s : null)); if (S.sel >= BAR) S.sel = 0;
    for (const p of S.pieces) { delete p.bx; p.i ||= pid(); if (BOX[p.k]) p.inv ||= new Array(24).fill(null); if (p.crop) p.g ??= 0; } if (was.length) for (const p of S.pieces) for (const f of W.plains()) if (Math.hypot(p.x - f.x, p.z - f.z) < 30 && !p.w) p.y = heightAt(p.x, p.z); // o castelo pequeno deu lugar ao gigante: o que estava nele desce para o chão
    if ((old || was.length) && S.y > -5) S.y = Math.max(S.y, heightAt(S.x, S.z)); // mundo antigo: o chão perto dos lugares novos mudou de altura
    pigs.length = drops.length = fell.length = bits.length = 0; for (const [x, z, k, m] of S.pigs) { const p = newPig(x, z, true, KINDS[k] ? k : 'porco'); if (m && k === 'cavalo') p.tame = 1; pigs.push(p); } for (const d of S.loose || []) if (ITEMS[d.id]) drops.push({ ...d, vx: 0, vy: 0, vz: 0, a: 0, t: 1 }); if (!w) for (const [x, z, k] of [[7, -19], [9.5, -21], [-13, -15], [-11, 9, 'galinha'], [-12.4, 10.5, 'galinha'], [-10, 11, 'galinha'], [17, 21, 'cavalo'], [20, 23.5, 'cavalo']]) pigs.push(newPig(x, z, false, k));
    Object.assign(me, { vx: 0, vy: 0, vz: 0, swing: 0, dead: 0, sleep: 0, shake: 0, hurt: 0, lift: 0, ride: null, line: null }); G.told = {}; G.box = null; mobs.reset(); props.reset(); reindex(); terrain.reset(); slow(); G.inv = G.warp = 1;
  };
  G.save = () => ({ ...S, x: +S.x.toFixed(2), y: +S.y.toFixed(2), z: +S.z.toFixed(2), temp: +S.temp.toFixed(2), pieces: S.pieces.map(pack), pigs: [...pigs.filter(p => p.home && !p.dead).map(p => [+p.x.toFixed(1), +p.z.toFixed(1), p.k, ...(p.tame ? [1] : [])]), ...(me.ride && G.owner() ? [[+me.ride.x.toFixed(1), +me.ride.z.toFixed(1), 'cavalo', 1]] : [])], loose: drops.slice(-60).map(d => ({ id: d.id, n: d.n, ...(d.d !== undefined ? { d: d.d } : {}), x: +d.x.toFixed(1), y: +d.y.toFixed(1), z: +d.z.toFixed(1) })), world: W.dump() });
  return G;
}
