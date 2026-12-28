import * as T from '../vendor/three.module.min.js';
import { M, Sculpt, sweep, spline, limb, boulder, noise3, mix, sstep, rng, rbox } from './sculpt.js';
import { TRACK, ROOMS } from './cave.js';

// Vila, castelo e boca da mina: cada um é uma malha só, com a lista de volumes sólidos ao lado.
// Coordenadas do lugar: y = 0 no chão, frente para -z. box = [x0, y0, z0, x1, y1, z1]; ring = [x, z, raio, y0, y1]
const HALF = Math.PI / 2, WOOD = 0x6f4d30;
class Place {
  constructor(seed) { this.S = new Sculpt(); this.box = []; this.ring = []; this.roof = []; this.put = []; this.mobs = []; this.R = rng(seed); this.q = 0; this.ox = this.oz = 0; }
  at(x, z, q, f) { const o = [this.ox, this.oz, this.q]; [this.ox, this.oz, this.q] = [x, z, q]; f(); [this.ox, this.oz, this.q] = o; }
  xz(x, z) { const q = this.q; const [a, b] = q === 0 ? [x, z] : q === 1 ? [z, -x] : q === 2 ? [-x, -z] : [-z, x]; return [a + this.ox, b + this.oz]; }
  m(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s = 1) { return new T.Matrix4().makeRotationY(this.q * HALF).setPosition(this.ox, 0, this.oz).multiply(M(x, y, z, rx, ry, rz, s)); }
  solid(x0, y0, z0, x1, y1, z1) { const [a, b] = this.xz(x0, z0), [c, d] = this.xz(x1, z1); this.box.push([Math.min(a, c), y0, Math.min(b, d), Math.max(a, c), y1, Math.max(b, d)]); }
  // bloco de alvenaria: faces divididas e levemente tortas, que o tempo já gastou
  block(x0, y0, z0, x1, y1, z1, { kind = 13, color = 0x8a8177, amp = .07, hit = true, g = 1, ro = .92, base = 0 } = {}) {
    const w = x1 - x0, h = y1 - y0, d = z1 - z0; if (w < .02 || h < .02 || d < .02) return; const n = v => Math.max(1, Math.round(v / g)), b = new T.BoxGeometry(w, h, d, n(w), n(h), n(d)); b.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    const P = b.attributes.position, N = b.attributes.normal, uv = []; for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i), z = P.getZ(i); uv.push([Math.abs(N.getX(i)) > .5 ? z : x, Math.abs(N.getY(i)) > .5 ? z : y]); const k = amp * 2 * sstep(-.1, .8, y - base); P.setXYZ(i, x + (noise3(x * .9 + 3, y * .9, z * .9 + this.ox) - .5) * k, y + (noise3(x * .8, y * .8 + 7, z * .8 + this.oz) - .5) * k * (y > y0 + .01 ? 1 : 0), z + (noise3(x * .9, y * .9 + 5, z * .9 + 9) - .5) * k); }
    this.S.add(b, { color, kind, ro, m: this.m(), paint: (x, y, z, nx, ny, nz, i) => ({ me: uv[i][1], em: uv[i][0], ao: mix(.5, 1, sstep(-.1, .9, y - base)) }) }); if (hit) this.solid(x0, y0, z0, x1, y1, z1);
  }
  // parede com vãos: axis 'x' corre em x na posição z = at; vão = [de, até, baixo, alto]
  wall(axis, at, a, b, y0, y1, t, holes = [], o = {}) {
    const put = (u0, u1, v0, v1) => axis === 'x' ? this.block(u0, v0, at - t / 2, u1, v1, at + t / 2, o) : this.block(at - t / 2, v0, u0, at + t / 2, v1, u1, o); let u = a;
    for (const [h0, h1, lo, hi] of [...holes].sort((p, q) => p[0] - q[0])) { put(u, h0, y0, y1); if (lo > y0) put(h0, h1, y0, lo); if (hi < y1) put(h0, h1, hi, y1); if (o.beam !== 0 && hi < y1) { const c = (h0 + h1) / 2, L = h1 - h0 + .4; this.wood(axis === 'x' ? [L, .16, t + .06] : [t + .06, .16, L], axis === 'x' ? c : at, hi + .06, axis === 'x' ? at : c, axis === 'x' ? 1 : 3); } u = h1; } put(u, b, y0, y1);
  }
  wood([w, h, d], x, y, z, kind = 1, { color = WOOD, r = [0, 0, 0], tint } = {}) { this.S.add(rbox(w, h, d, .02, 1), { color, kind, ro: .9, tint: tint ?? .7 + this.R() * .45, m: this.m(x, y, z, ...r) }); }
  log(a, b, r, color = 0x5e4430) { this.S.add(limb(a, b, r, r * .9, 8, 2), { color, kind: Math.abs(b[1] - a[1]) > 1 ? 2 : Math.abs(b[2] - a[2]) > Math.abs(b[0] - a[0]) ? 3 : 1, ro: .95, m: this.m() }); }
  rock(x, y, z, s, seed = 1, color = 0x847b70) { this.S.add(boulder(s * 1.1, s * .8, s, 1, (seed * 13 | 0) % 90 + 1, .16), { color, kind: 4, ro: .95, tint: .7 + this.R() * .4, m: this.m(x, y, z, 0, this.R() * 6, 0) }); }
  rubble(x, z, n, r, s = .3) { for (let i = 0; i < n; i++) { const a = this.R() * 6.28, d = Math.sqrt(this.R()) * r, k = s * (.4 + this.R()); this.rock(x + Math.cos(a) * d, k * .2 + (1 - d / r) * s * .9, z + Math.sin(a) * d, k, i + 3); } }
  // água de telhado em faixas de telha: umas cederam, outras caíram. sx = para que lado desce (z)
  tiles(x0, x1, zr, ze, yr, ye, broken = 0) {
    const L = Math.hypot(ze - zr, ye - yr), a = Math.atan2(yr - ye, Math.abs(ze - zr)), s = Math.sign(ze - zr), n = Math.max(1, Math.round((x1 - x0) / .96)), w = (x1 - x0) / n;
    for (let i = 0; i < n; i++) { if (this.R() < broken * .55) continue; const cut = this.R() < broken ? .35 + this.R() * .4 : 1, len = L * cut, g = new T.BoxGeometry(w + .01, .09, len, 4, 1, Math.max(2, Math.round(len / .8))), P = g.attributes.position, uv = []; const sag = .05 + this.R() * .07; for (let k = 0; k < P.count; k++) { const u = P.getX(k), v = P.getZ(k) + len / 2; uv.push([u + x0 + (i + .5) * w, v]); P.setXYZ(k, u, P.getY(k) - Math.sin(v / L * 3.14) * sag + (noise3(u * 1.3 + i, v, 3) - .5) * .06, v); }
      this.S.add(g, { color: 0xa2502c, kind: 15, ro: .85, m: this.m(x0 + (i + .5) * w, yr, zr).multiply(new T.Matrix4().makeRotationX(s > 0 ? a : -a)).multiply(s > 0 ? new T.Matrix4() : new T.Matrix4().makeScale(1, 1, -1)), paint: (x, y, z, nx, ny, nz, k) => ({ em: uv[k][0], me: uv[k][1], ao: ny < -.5 ? .4 : 1 }) }); }
  }
  barrel(x, z, h = .85, lie = 0) { this.S.add(sweep(t => [0, (t - .5) * h, 0], t => .27 * (1 + .22 * Math.sin(t * 3.14)), 8, 14, { round: 1 }), { color: 0x7a5432, kind: 2, ro: .85, m: this.m(x, lie ? .3 : h / 2, z, 0, lie, lie ? HALF : 0) }); for (const k of [-.3, 0, .3]) this.S.add(new T.TorusGeometry(.27 * (1 + .22 * Math.cos(k * 3)) + .006, .014, 5, 18), { color: 0x3a3632, ro: .5, me: .7, kind: 8, m: this.m(x, lie ? .3 : h / 2, z, 0, lie, lie ? HALF : 0).multiply(M(0, k * h, 0, HALF)) }); const [a, b] = this.xz(x, z); this.ring.push([a, b, .32, 0, h]); }
  crate(x, z, s = .7, y = 0) { this.wood([s, s, s], x, y + s / 2, z, 1, { color: 0x8a6238, r: [0, .2, 0] }); for (const k of [-1, 1]) this.wood([s + .05, .08, s + .05], x, y + s / 2 + k * (s / 2 - .05), z, 1, { r: [0, .2, 0] }); const [a, b] = this.xz(x, z); this.box.push([a - s / 2, y, b - s / 2, a + s / 2, y + s, b + s / 2]); }
  chest(x, y, z, a, rich = 0) { const [X, Z] = this.xz(x, z); this.put.push({ k: 'bau', x: X, y, z: Z, a: a + this.q * HALF, rich }); }
  thing(k, x, y, z, a = 0, w = 0) { const [X, Z] = this.xz(x, z); this.put.push({ k, x: X, y, z: Z, a: a + this.q * HALF, ...(w ? { w } : {}) }); }
  cloth(x, y, z, w, h, color, a = 0) { const g = new T.PlaneGeometry(w, h, 6, 10), P = g.attributes.position; for (let i = 0; i < P.count; i++) { const u = P.getX(i), v = P.getY(i), e = v < -h * .25 ? noise3(u * 9, 3, x) * .5 * (-v / h) : 0; P.setXYZ(i, u * (1 - .06 * Math.sin(v * 5)), v + e, Math.sin(u * 9 + v * 2) * .05 + .05); } g.computeVertexNormals(); this.S.add(g, { color, kind: 6, ro: .95, m: this.m(x, y, z, 0, a) }); }
}
const PLASTER = { kind: 14, color: 0xcdbb9c, amp: .05 };

function house(p, x, z, q, { w = 6, d = 5, h = 2.75, broken = 0, door = -.8, rich = 0, bed = true, low = 1 } = {}) {
  p.at(x, z, q, () => {
    const X = w / 2, Z = d / 2, t = .34, rise = d * .3, tall = h * low, o = PLASTER;
    p.block(-X - .1, -.5, -Z - .1, X + .1, .12, Z + .1, { kind: 13, color: 0x8d8374, amp: .03, g: 1.5 }); // alicerce
    p.wall('x', -Z, -X, X, .1, h, t, [[door - .55, door + .55, .12, 2.15], [X - 1.7, X - .8, 1, 1.95]], o); p.wall('x', Z, -X, X, .1, tall, t, tall > 2.4 ? [[-.45, .45, 1, 1.95]] : [], o);
    p.wall('z', -X, -Z + t / 2, Z - t / 2, .1, h, t, [[-.45, .45, 1, 1.95]], o); p.wall('z', X, -Z + t / 2, Z - t / 2, .1, mix(tall, h, .3), t, [], o);
    for (const s of [-1, 1]) { if (s > 0 && broken > .6) continue; const g = new T.BoxGeometry(t, rise, d, 1, 3, 8), P = g.attributes.position, uv = []; for (let i = 0; i < P.count; i++) { const zz = P.getZ(i), y = (P.getY(i) / rise + .5) * rise * (1 - Math.abs(zz) / Z); P.setY(i, y); uv.push([zz, h + y]); } g.computeVertexNormals(); p.S.add(g, { color: o.color, kind: 14, ro: .92, m: p.m(s * X, h - .02, 0), paint: (a, b, c, e, f, k, i) => ({ em: uv[i][0], me: uv[i][1] }) }); }
    const e = .45, yr = h + rise + .1, ye = h - e * rise / Z + .1; for (const s of [-1, 1]) { p.tiles(-X - .35, X + .35, 0, s * (Z + e), yr, ye, s > 0 ? broken : broken * .5); for (let i = 0; i < 4; i++) { const xx = -X + .3 + i * (w - .6) / 3; if (p.R() > broken * .5) p.log([xx, yr - .1, 0], [xx, ye - .06, s * (Z + e - .1)], .055); } }
    p.log([-X - .3, yr - .1, 0], [X + .3, yr - .12, 0], .08); if (broken < .5) p.S.add(sweep(k => [mix(-X - .35, X + .35, k), yr + .02 - Math.sin(k * 3.14) * .05, 0], (k, a) => .12 * (1 + .12 * Math.sin(k * w * 16)), 40, 8), { color: 0x964a2a, ro: .85, kind: 4, m: p.m() });
    p.roof.push([...p.xz(-X, -Z), ...p.xz(X, Z), h, broken]);
    p.wood([1, 1.95, .06], door - .55 - .42, 1.1, -Z - .32, 2, { r: [0, -1.05, .03], color: 0x5d4630 }); // porta velha, aberta
    if (bed) p.thing('cama', X - .95, .12, Z - 1.4, 0); p.wood([1.1, .07, .7], -X + 1, .85, Z - .7, 1); for (const a of [-.45, .45]) for (const b of [-.27, .27]) p.wood([.07, .75, .07], -X + 1 + a, .46, Z - .7 + b, 2); p.solid(-X + .45, .1, Z - 1.05, -X + 1.55, .88, Z - .35);
    if (rich !== null) p.chest(-X + .7, .12, -.1, -HALF, rich); if (broken > .4) p.rubble(X - .6, Z + .9, 14, 1.3, .24);
  });
}

export function buildVillage() {
  const p = new Place(77), R = p.R;
  house(p, -12, -9, 1, { broken: .25, door: .6 }); house(p, -13, 5, 1, { w: 7, broken: .75, low: .55 }); house(p, 12, -11, 3, { w: 7, d: 5.4, broken: .12, rich: 1 }); house(p, 13, 3, 3, { broken: .45 }); house(p, 5, 17, 0, { w: 6.6, broken: .9, low: .4, bed: false, rich: null });
  // capela
  p.at(-6, 19, 0, () => {
    const o = { ...PLASTER, color: 0xd8cbb2 }, h = 4.1, X = 2.9, Z = 4.4; p.block(-X - .2, -.5, -Z - .2, X + .2, .16, Z + .2, { color: 0x8d8374, amp: .03, g: 1.5 });
    p.wall('x', -Z, -X, X, .14, h, .4, [[-.75, .75, .16, 2.6]], o); p.wall('x', Z, -X, X, .14, h, .4, [[-.35, .35, 2, 3.1]], o); for (const s of [-1, 1]) p.wall('z', s * X, -Z + .2, Z - .2, .14, h, .4, [[-2.3, -1.6, 1.5, 2.9], [1.2, 1.9, 1.5, 2.9]], o);
    // telhado com a cumeeira ao longo de z
    p.at(-6, 19, 1, () => { for (const s of [-1, 1]) p.tiles(-Z - .3, Z + .3, 0, s * (X + .4), h + 2, h - .2, .28); p.log([-Z, h + 1.85, 0], [Z, h + 1.85, 0], .09); for (let i = 0; i < 5; i++) for (const s of [-1, 1]) p.log([-Z + .4 + i * 2, h + 1.8, 0], [-Z + .4 + i * 2, h - .1, s * X], .06); });
    for (const s of [-1, 1]) { const g = new T.BoxGeometry(X * 2, 1.9, .4, 8, 3, 1), P = g.attributes.position, uv = []; for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = (P.getY(i) / 1.9 + .5) * 1.9 * (1 - Math.abs(x) / X); P.setY(i, y); uv.push([x, h + y]); } g.computeVertexNormals(); p.S.add(g, { color: o.color, kind: 14, ro: .92, m: p.m(0, h - .02, s * Z), paint: (a, b, c, d, e, f, i) => ({ em: uv[i][0], me: uv[i][1] }) }); }
    p.roof.push([...p.xz(-X, -Z), ...p.xz(X, Z), h, .3]);
    // torre do sino
    const tx = X + 1.25, tz = -Z + 1.1; for (const [a, b] of [[-1, 0], [1, 0]]) p.block(tx + a * .95 - .2, -.3, tz - 1.15, tx + a * .95 + .2, 6.6, tz + 1.15, o); for (const b of [-1, 1]) { p.block(tx - .75, -.3, tz + b * .95 - .2, tx + .75, 4.7, tz + b * .95 + .2, o); p.block(tx - .75, 6.1, tz + b * .95 - .2, tx + .75, 6.6, tz + b * .95 + .2, o); }
    for (const s of [-1, 1]) p.at(p.ox, p.oz, p.q, () => p.tiles(tx - 1.35, tx + 1.35, tz, tz + s * 1.45, 7.9, 6.55, 0)); p.S.add(sweep(t => [0, .5 - t * .5, 0], t => .1 + .2 * Math.pow(t, 2.2) + .05 * t, 8, 16, { round: false }), { color: 0x8a6a34, kind: 8, ro: .4, me: .85, m: p.m(tx, 5.3, tz) }); p.log([tx - .8, 5.9, tz], [tx + .8, 5.9, tz], .06);
    p.wood([.1, 1, .1], tx, 8.3, tz, 2); p.wood([.55, .1, .1], tx, 8.45, tz, 1);
    for (let i = 0; i < 3; i++) for (const s of [-1, 1]) if (i !== 1 || s > 0) { p.wood([1.7, .07, .36], s * 1.5, .55, -1.6 + i * 1.5, 1); for (const k of [-.7, .7]) p.wood([.08, .4, .32], s * 1.5 + k, .35, -1.6 + i * 1.5, 2); p.solid(s * 1.5 - .85, .1, -1.8 + i * 1.5, s * 1.5 + .85, .58, -1.4 + i * 1.5); }
    p.block(-.9, .1, 3, .9, 1.05, 3.6, { color: 0xb0a48f }); p.chest(1.9, .16, 3.3, Math.PI, 1);
  });
  // poço
  { const g = 20; for (let y = 0; y < 3; y++) for (let i = 0; i < 12; i++) { const a = (i + y * .5) / 12 * 6.283; p.S.add(rbox(.5, .27, .34, .06), { color: 0x8a8177, kind: 4, ro: .95, tint: .7 + R() * .4, m: p.m(Math.cos(a) * .92, .12 + y * .27, Math.sin(a) * .92, 0, -a + HALF) }); } p.S.add(new T.CircleGeometry(.8, g).rotateX(-HALF), { color: 0x05080a, ro: .08, m: p.m(0, .35, 0) }); p.ring.push([0, 0, 1.12, -1, .82]); for (const s of [-1, 1]) p.log([s * 1.02, 0, 0], [s * 1.02, 2.3, 0], .07); p.log([-1.1, 1.75, 0], [1.1, 1.75, 0], .08); for (const s of [-1, 1]) p.tiles(-1.35, 1.35, 0, s * .95, 2.85, 2.3, .15); p.log([.1, 1.75, .02], [.1, 1.0, .02], .012, 0xa88b5a); p.S.add(sweep(t => [.1, .72 + t * .28, .02], t => .13 + t * .04, 3, 12), { color: 0x6b4a30, kind: 2, m: p.m() }); }
  // carroça tombada, barris, cercas
  p.at(4.5, -3, 0, () => { p.wood([1.3, .1, 2.2], 0, .72, 0, 3, { r: [.16, .5, 0] }); for (const s of [-1, 1]) { p.wood([.06, .4, 2.2], s * .65 * Math.cos(.5), .95, -s * .65 * Math.sin(.5), 3, { r: [.16, .5, 0] }); const wx = s * .82, m = p.m(0, .55, 0, 0, .5).multiply(M(wx, 0, .1, 0, HALF)); p.S.add(new T.TorusGeometry(.52, .05, 6, 22), { color: WOOD, kind: 1, ro: .9, m: m.clone() }); for (let i = 0; i < 6; i++) p.S.add(limb([0, 0, 0], [Math.cos(i * 1.047) * .5, Math.sin(i * 1.047) * .5, 0], .025, .02, 5, 1), { color: WOOD, kind: 1, m: m.clone() }); } p.log([.3, .7, -1], [1.3, .25, -2.7], .045); p.solid(-1, 0, -1.1, 1, .95, 1.1); });
  p.barrel(8.6, -14.6); p.barrel(9.3, -15.2, .85); p.barrel(-8.4, -4.9, .85, .7); p.crate(-8.2, -12.6); p.crate(-8.7, -13.5, .55); p.crate(9.2, 6.2, .8);
  for (const [x0, z0, x1, z1] of [[-20, -14, -20, 9], [20, -16, 20, 7], [-18, 12, -11, 14]]) { const L = Math.hypot(x1 - x0, z1 - z0), n = Math.round(L / 1.9); for (let i = 0; i <= n; i++) { const a = [mix(x0, x1, i / n), mix(z0, z1, i / n)], b = [mix(x0, x1, (i + 1) / n), mix(z0, z1, (i + 1) / n)], tl = (R() - .5) * .3; if (R() < .18) continue; p.log([a[0], -.4, a[1]], [a[0] + tl, 1.15, a[1] + tl * .5], .07); if (i < n && R() < .72) for (const y of [.45, .9]) if (R() < .8) p.log([a[0], y, a[1]], [b[0], y - R() * .25, b[1]], .04); } }
  p.thing('bancada', 9.6, 0, -4.9, HALF); p.thing('forno', -6.6, 0, .6, HALF);
  p.mobs = [[0, -6], [-5, 9], [7, 9], [-7, -14], [6, -15], [1, 5]]; return done(p);
}

const STONE = 0x8c857b;
export function buildCastle() {
  const p = new Place(41), R = p.R, W = 17, H = 5.2, t = 1.4, st = { color: STONE, amp: .09, g: 1.25 };
  const crown = (axis, at, a, b, y, out) => { const n = Math.round((b - a) / 1.7); for (let i = 0; i < n; i++) { if (R() < .16) continue; const c = a + (i + .5) * (b - a) / n, h = .5 + R() * .45 * (R() < .3 ? .3 : 1), k = at + out * .48; axis === 'x' ? p.block(c - .48, y - .02, k - .2, c + .48, y + h, k + .2, { ...st, amp: .06, g: .6 }) : p.block(k - .2, y - .02, c - .48, k + .2, y + h, c + .48, { ...st, amp: .06, g: .6 }); } };
  p.block(-W, -1.6, -W - t / 2, -3.2, H, -W + t / 2, st); p.block(3.2, -1.6, -W - t / 2, W, H, -W + t / 2, st); crown('x', -W, -W + 2.6, -3.4, H, -1); crown('x', -W, 3.4, W - 2.6, H, -1);
  p.block(-W, -1.6, W - t / 2, W, H, W + t / 2, st); crown('x', W, -W + 2.6, W - 2.6, H, 1); p.block(-W - t / 2, -1.6, -W, -W + t / 2, H, W, st); crown('z', -W, -W + 2.6, W - 2.6, H, -1);
  p.block(W - t / 2, -1.6, -W, W + t / 2, H, -4, st); crown('z', W, -W + 2.6, -5, H, 1); [[-4, -2.6, 3.9], [-2.6, -1.1, 2.5], [-1.1, .8, 1.1], [.8, 2.4, .5], [2.4, 3.9, 1.7], [3.9, 5.4, 3.3], [5.4, 6.8, 4.5]].forEach(([a, b, h]) => p.block(W - t / 2, -1.6, a, W + t / 2, h, b, { ...st, amp: .16, g: .7 })); p.block(W - t / 2, -1.6, 6.8, W + t / 2, H, W, st); crown('z', W, 8, W - 2.6, H, 1); // trecho desabado
  p.rubble(W + 1.8, 1, 26, 2.8, .55); p.rubble(W - 1.8, .6, 20, 2.3, .5);
  // torres redondas
  const tower = (x, z, r, h, roof) => {
    const N = 26, g = sweep(k => [x, mix(-1.6, h, k), z], (k, a) => (r + (k < .16 ? (.16 - k) * 2 : 0)) * (1 + (noise3(Math.cos(a) * 2, k * 9, Math.sin(a) * 2 + x) - .5) * .035), 14, N), uv = g.attributes.uv; p.S.add(g, { color: STONE, kind: 13, ro: .92, paint: (a, y, b, c, d, e, i) => ({ em: uv.getX(i) * Math.round(6.283 * r / .74) * .74, me: y, ao: mix(.5, 1, sstep(-.1, 1, y)) }) }); p.ring.push([x, z, r + .04, -2, h]);
    p.S.add(sweep(k => [x, h - .1 + k * .35, z], () => r + .22, 1, N, { round: false }), { color: STONE, kind: 4, ro: .95 }); p.S.add(new T.CircleGeometry(r + .2, N).rotateX(-HALF), { color: 0x6f6a62, kind: 4, ro: .95, m: M(x, h + .2, z) });
    if (roof) { p.S.add(sweep(k => [x, h + .1 + k * r * 1.55, z], k => Math.max(.02, (r + .5) * (1 - k) * (1 + .05 * Math.sin(k * 3))), 10, N), { color: 0x7e4028, kind: 15, ro: .85, paint: (a, y, b) => ({ em: Math.atan2(b - z, a - x) * r, me: y * 1.6 }) }); p.log([x, h + r * 1.5, z], [x, h + r * 1.5 + 1.3, z], .04); p.cloth(x + .5, h + r * 1.5 + .95, z, .9, .5, 0x8c2a1a); }
    else for (let i = 0; i < 9; i++) if (R() > .22) { const a = i / 9 * 6.283; p.S.add(rbox(.95, .5 + R() * .55, .45, .06, 1), { color: STONE, kind: 4, ro: .95, m: M(x + Math.cos(a) * (r - .05), h + .5, z + Math.sin(a) * (r - .05), 0, -a + HALF) }); }
    for (let i = 0; i < 3; i++) { const a = i * 2.1 + x, y = h * (.45 + i * .14); p.S.add(rbox(.2, 1, .16, .03, 1), { color: 0x0a0908, ro: 1, m: M(x + Math.cos(a) * r, y, z + Math.sin(a) * r, 0, -a + HALF) }); }
  };
  tower(-W, -W, 2.9, 8.4, 1); tower(W, -W, 2.9, 7.2, 0); tower(-W, W, 2.9, 7.6, 0); tower(W, W, 3.1, 9.4, 1);
  // portão
  for (const s of [-1, 1]) { p.block(s > 0 ? 1.9 : -4.4, -1.6, -W - 1.7, s > 0 ? 4.4 : -1.9, 7, -W + 1.1, st); crown('x', -W - 1.2, s > 0 ? 1.9 : -4.4, s > 0 ? 4.4 : -1.9, 7, -1); }
  p.block(-1.9, 3.7, -W - 1.2, 1.9, 5.9, -W + .8, st); crown('x', -W - .7, -1.9, 1.9, 5.9, -1); for (let i = 0; i <= 8; i++) { const a = i / 8 * Math.PI, x = Math.cos(a) * 1.75, y = 2.35 + Math.sin(a) * 1.5; p.S.add(rbox(.62, .4, .5, .05), { color: 0x9a9286, kind: 4, ro: .95, m: M(x, y, -W - 1.45, 0, 0, a) }); }
  for (let i = 0; i < 7; i++) p.S.add(limb([-1.65 + i * .55, 4, -W], [-1.65 + i * .55, 2.35 + (i % 3) * .1, -W], .035, .02, 6, 1), { color: 0x2c2a2a, kind: 8, me: .7, ro: .55 }); for (const y of [2.8, 3.4]) p.S.add(limb([-1.8, y, -W], [1.8, y, -W], .03, .03, 6, 1), { color: 0x2c2a2a, kind: 8, me: .7, ro: .55 });
  // escada para o alto da muralha
  for (let i = 0; i < 18; i++) p.block(-W + t / 2, -.4, -12 + i * .52, -W + t / 2 + 1.5, (i + 1) * H / 18, -12 + (i + 1) * .52, { ...st, amp: .02, g: 2 });
  // torre principal
  const kx = 6, z0 = 3.5, z1 = 14, kh = 9.2; p.block(-kx - .2, -1, z0 - .2, kx + .2, .16, z1 + .2, { ...st, amp: .03 });
  p.wall('x', z0, -kx, kx, .14, kh, 1, [[-.95, .95, .16, 2.7], [-4, -3.5, 1.4, 2.7], [3.5, 4, 1.4, 2.7], [-.4, .4, 5.4, 7]], st); p.wall('x', z1, -kx, kx, .14, kh, 1, [[-3.3, -2.8, 5.2, 6.8], [2.8, 3.3, 5.2, 6.8]], st); for (const s of [-1, 1]) p.wall('z', s * (kx - .5), z0 + .5, z1 - .5, .14, s > 0 ? 7.4 : kh, 1, [[7.6, 8.1, 1.4, 2.7], [9.8, 10.3, 5.2, 6.8]], st);
  crown('x', z0, -kx, kx, kh, -1); crown('x', z1, -kx, kx, kh, 1); crown('z', -kx + .5, z0, z1, kh, -1); p.rubble(kx + 1.6, 10, 16, 1.9, .5);
  const fl = 4.3; for (let i = 0; i < 14; i++) p.block(-kx + 1, .1, 5 + i * .5, -kx + 2.3, .16 + (i + 1) * (fl - .16) / 14, 5 + (i + 1) * .5, { ...st, amp: .02, g: 2 });
  const deck = (x0, a, x1, b) => { for (let x = x0; x < x1 - .1; x += .5) p.wood([.48, .1, b - a], x + .25, fl - .05, (a + b) / 2, 3); p.solid(x0, fl - .2, a, x1, fl, b); }; deck(-kx + 2.4, z0 + .5, kx - 1, z1 - .5); deck(-kx + 1, 12, -kx + 2.4, z1 - .5); for (const z of [5.6, 8.4, 11.2]) p.log([-kx + 2.5, fl - .25, z], [kx - 1, fl - .25, z], .12);
  p.wood([.08, .9, .08], -kx + 2.4, fl + .45, 5.2, 2); p.wood([.08, .9, .08], -kx + 2.4, fl + .45, 8.4, 2); p.wood([.08, .9, .08], -kx + 2.4, fl + .45, 11.8, 2); p.wood([.07, .07, 6.7], -kx + 2.4, fl + .9, 8.5, 3);
  p.roof.push([-kx, z0, kx, z1, fl, 0]); p.cloth(-2.2, 6, z0 - .56, 1.1, 2.9, 0x8c2a1a, Math.PI); p.cloth(2.2, 6, z0 - .56, 1.1, 2.6, 0x8c2a1a, Math.PI); p.wood([2.6, .1, 1.1], 1.6, .95, 9.2, 1); for (const a of [-1.1, 1.1]) for (const b of [-.4, .4]) p.wood([.1, .8, .1], 1.6 + a, .55, 9.2 + b, 2); p.solid(.3, .1, 8.65, 2.9, 1, 9.75);
  p.chest(3.6, fl, 12.2, Math.PI, 2); p.chest(-1.2, .16, 12.7, Math.PI, 1); p.chest(-14.6, 0, 13.6, Math.PI * .5, 1); p.chest(12.6, 0, -13.4, -HALF, 1);
  p.barrel(12, 11.5); p.barrel(12.8, 12.1); p.barrel(11.7, 12.6, .85, .4); p.crate(-10.5, 13.5); p.crate(-11.4, 13.1, .6); p.crate(10.4, -14.6, .8);
  p.at(-10, -6, 0, () => { for (const s of [-1, 1]) p.log([s * .9, 0, 0], [s * .9, 2, 0], .08); p.log([-1.1, 2, 0], [1.1, 2, 0], .08); }); p.thing('fogueira', 6.5, 0, -6);
  p.mobs = [[0, -8], [9, 1], [-9, 6], [0, 8], [10, -8], [2, 11]]; return done(p);
}

export function buildMine() {
  const p = new Place(19), R = p.R, trail = spline(TRACK.map(([x, y, z]) => [x, y, z]));
  const gate = (x, y, z, a, w = 1.42, h = 2.55, r = .14) => { const m = M(x, y, z, 0, a), v = q => new T.Vector3(...q).applyMatrix4(m).toArray(); for (const s of [-1, 1]) p.log(v([s * w, -.3, 0]), v([s * (w - .1), h, 0]), r, 0x6b4b33); p.log(v([-w - .35, h + r, 0]), v([w + .35, h + r + .03, 0]), r * 1.1, 0x6b4b33); for (const s of [-1, 1]) p.log(v([s * (w - .08), h - .62, 0]), v([s * (w - .62), h - .02, 0]), r * .5); };
  gate(0, 0, -33, 0, 1.55, 2.75, .19); for (const [t, a] of [[.36, 0], [.5, 0], [.62, .2], [.75, .35], [.87, .2]]) { const [x, y, z] = trail(t); gate(x, y, z, -a); }
  for (const s of [-1, 1]) { for (let i = 0; i < 7; i++) p.rock(s * (2.15 + R() * 1.7), .2 + i * .42 * R(), -32.4 + R() * .9 + i * .1, .5 + R() * .65, i + s * 3, 0x7d6c60); p.thing('tocha', s * 1.95, 1.2, -33.35, Math.PI, 1); }
  for (let i = 0; i < 6; i++) p.rock(-2 + i * .8, 3.35 + R() * .3, -32 + R() * .5, .45 + R() * .3, i + 30, 0x7d6c60);
  // trilhos
  for (let i = 0; i < 46; i++) { const t = i / 46, [x, y, z] = trail(t), [x2, y2, z2] = trail(t + .01), a = Math.atan2(x2 - x, z2 - z); p.wood([1.15, .08, .17], x, y + .05, z, 1, { color: 0x5a4230, r: [0, a, 0] }); } for (const s of [-1, 1]) p.S.add(sweep(t => { const [x, y, z] = trail(t * .985), [x2, , z2] = trail(t * .985 + .012), l = Math.hypot(x2 - x, z2 - z) || 1; return [x + (z2 - z) / l * s * .38, y + .125, z - (x2 - x) / l * s * .38]; }, () => .032, 60, 6), { color: 0x6a4a38, kind: 8, ro: .5, me: .7 });
  // vagonete carregado
  { const [x, y, z] = trail(.93), m = M(x, y, z, 0, .1), b = (w, h, d, a, c, e, r = 0) => p.S.add(rbox(w, h, d, .025), { color: 0x55483e, kind: 8, ro: .6, me: .6, m: m.clone().multiply(M(a, c, e, 0, 0, r)) }); for (const s of [-1, 1]) { b(.06, .55, 1.15, s * .44, .68, 0, -s * .16); b(.86, .55, .06, 0, .68, s * .56); } b(.8, .06, 1.1, 0, .43, 0); for (const s of [-1, 1]) for (const e of [-.35, .35]) p.S.add(new T.CylinderGeometry(.16, .16, .06, 14), { color: 0x3a3430, kind: 8, me: .7, ro: .5, m: m.clone().multiply(M(s * .39, .27, e, 0, 0, HALF)) }); for (let i = 0; i < 9; i++) p.S.add(boulder(.16, .13, .15, 1, i + 5, .2), { color: i % 3 ? 0x6b6058 : 0xb06a3a, kind: 4, ro: .9, m: m.clone().multiply(M((R() - .5) * .55, .88 + R() * .1, (R() - .5) * .75, 0, R() * 6)) }); p.solid(x - .55, y, z - .65, x + .55, y + 1, z + .65); }
  const inside = [[-6, -3.9, 2.4], [ROOMS[1].c[0] + 1, ROOMS[1].c[1], ROOMS[1].c[2] + 2.5], [ROOMS[2].c[0] - 3, ROOMS[2].c[1], ROOMS[2].c[2] - 4]]; for (const [x, y, z] of inside) p.thing('tocha', x, y, z); const [w1, w2] = [trail(.55), trail(.8)]; p.thing('tocha', w1[0] - 1, w1[1], w1[2]); p.thing('tocha', w2[0] + 1.1, w2[1], w2[2]);
  p.chest(ROOMS[1].c[0] - 2, ROOMS[1].c[1], ROOMS[1].c[2] + 1, HALF, 1); p.chest(ROOMS[3].c[0] + 1, ROOMS[3].c[1], ROOMS[3].c[2], -HALF, 2); p.chest(ROOMS[6].c[0], ROOMS[6].c[1], ROOMS[6].c[2] + .5, Math.PI, 2);
  p.crate(3.6, -36.5); p.crate(4.4, -35.9, .55); p.barrel(-3.7, -36.6); p.wood([1.5, .5, .06], 3.2, 1.75, -39.5, 1, { r: [0, .3, -.05] }); p.log([3.2, -.3, -39.45], [3.25, 2.1, -39.45], .06);
  p.mobs = ROOMS.slice(1, 6).map(r => [r.c[0], r.c[2], r.c[1]]); p.deep = true; return done(p);
}
function done(p) { const geo = p.S.done(); return { geo, box: p.box, ring: p.ring, roof: p.roof, put: p.put, mobs: p.mobs, deep: p.deep }; }
