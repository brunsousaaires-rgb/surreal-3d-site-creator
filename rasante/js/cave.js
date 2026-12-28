import { smin, smax, ell, noise3, clamp01, mix, skin } from './sculpt.js';
import { hill, toLocal, toWorld, setVeins } from './world.js';

// A mina por dentro: um só volume escavado (túneis que se abrem em salões), igual em todas; muda a posição, o giro e o que há nela.
// Tudo em coordenadas do lugar, com y = 0 no chão da entrada.
const J = { a: [0, 0, -44], b: [0, 0, -21], c: [3, -1.8, -10], A: [4, -3.4, 2], d: [-9, -4.2, 5], B: [-20, -5, 12], e: [-13, -6, 23], f: [-2, -6.8, 27], C: [16, -7, 22], g: [15, -5, 11], h: [17, -2.6, -5], i: [27, -2.2, -12], j: [-27, -5, 1], k: [28, -6.4, 31] };
const WAY = [['a', 'b', 1.72], ['b', 'c', 1.8], ['c', 'A', 1.9], ['A', 'd', 1.7], ['d', 'B', 1.75], ['B', 'e', 1.6], ['e', 'f', 1.6], ['f', 'C', 1.8], ['A', 'g', 1.8], ['g', 'C', 1.9], ['A', 'h', 1.55], ['h', 'i', 1.5], ['B', 'j', 1.5], ['C', 'k', 1.6]].map(([p, q, r]) => [J[p], J[q], r]);
export const ROOMS = [['A', 6.4, 3.5, 5.6], ['B', 6.6, 3.7, 6.2], ['C', 9.5, 5.6, 8.4], ['i', 3.6, 2.7, 3.4], ['j', 3.4, 2.6, 3.6], ['f', 3.8, 2.8, 3.2], ['k', 3, 2.4, 3]].map(([n, x, y, z]) => ({ c: J[n], r: [x, y, z] }));
function raw(x, y, z) {
  let d = 9; for (const [a, b, r] of WAY) { const vx = b[0] - a[0], vy = b[1] - a[1], vz = b[2] - a[2], px = x - a[0], pz = z - a[2], t = clamp01((px * vx + pz * vz) / (vx * vx + vz * vz)), fx = px - vx * t, fz = pz - vz * t, fl = a[1] + vy * t, q = fx * fx + fz * fz; if (q > 40) continue; d = smin(d, smax(Math.hypot(Math.sqrt(q), (y - fl - r * .72) * .92) - r, fl - y, .4), .8); }
  for (const { c, r } of ROOMS) { if (Math.abs(x - c[0]) > r[0] + 3 || Math.abs(z - c[2]) > r[2] + 3) continue; d = smin(d, smax(ell(x, y, z, c[0], c[1] + r[1] * .42, c[2], ...r), c[1] - y, .6), 1.1); }
  if (d > -1.6 && d < 1.6) { const w = z < -28 ? .25 : 1; d += ((noise3(x * .55, y * .6, z * .55) - .5) * 1.25 + (noise3(x * 1.7, y * 1.7, z * 1.7) - .5) * .42) * w * mix(.2, 1, clamp01((y - floorOf(x, z)) / 1.2)); }
  return d;
}
function floorOf(x, z) { let best = 1e9, f = 0; for (const [a, b] of WAY) { const vx = b[0] - a[0], vz = b[2] - a[2], t = clamp01(((x - a[0]) * vx + (z - a[2]) * vz) / (vx * vx + vz * vz)), q = Math.hypot(x - a[0] - vx * t, z - a[2] - vz * t); if (q < best) { best = q; f = a[1] + (b[1] - a[1]) * t; } } return f; }
const LO = [-33, -9.6, -34.6], H = .56, NX = 119, NY = 32, NZ = 128; let F = null;
function carve() { if (F) return; F = new Float32Array(NX * NY * NZ); let i = 0; for (let k = 0; k < NZ; k++) for (let j = 0; j < NY; j++) for (let q = 0; q < NX; q++) F[i++] = raw(LO[0] + q * H, LO[1] + j * H, LO[2] + k * H); }
// campo da caverna: negativo onde há ar
export function air(x, y, z) {
  carve(); const a = (x - LO[0]) / H, b = (y - LO[1]) / H, c = (z - LO[2]) / H, i = Math.floor(a), j = Math.floor(b), k = Math.floor(c); if (i < 0 || j < 0 || k < 0 || i > NX - 2 || j > NY - 2 || k > NZ - 2) return 3;
  const u = a - i, v = b - j, w = c - k, at = i + NX * (j + NY * k), Y = NX, Z = NX * NY, l = (p, q, t) => p + (q - p) * t; return l(l(l(F[at], F[at + 1], u), l(F[at + Y], F[at + Y + 1], u), v), l(l(F[at + Z], F[at + Z + 1], u), l(F[at + Z + Y], F[at + Z + Y + 1], u), v), w);
}
const inner = (x, y, z) => z > -32.3 && y < Math.max(hill(x, z) + .3, z < -26 ? 3.1 : 0) && air(x, y, z) < .25;
// piso debaixo de um ponto dentro da caverna, ou null se o ponto está fora dela
export function caveFloor(s, X, Y, Z) { const [x, z] = toLocal(s, X, Z), y = Y + .9 - s.h; if (!inner(x, y, z)) return null; let q = y; while (q > LO[1] && air(x, q, z) < 0) q -= .2; let lo = q, hi = q + .2; for (let i = 0; i < 4; i++) { const m = (lo + hi) / 2; if (air(x, m, z) < 0) hi = m; else lo = m; } return s.h + hi; }
export const hollow = (s, X, Y, Z) => { const [x, z] = toLocal(s, X, Z); return z > -32.4 && air(x, Y - s.h, z) < 0; };
export function caveRoof(s, X, Y, Z) { const [x, z] = toLocal(s, X, Z); let q = Y - s.h; for (let i = 0; i < 30 && air(x, q, z) < 0; i++) q += .2; return s.h + q; }
// afasta um corpo das paredes
export function caveWall(s, b, rad) {
  let [x, z] = toLocal(s, b.x, b.z); const y = b.y + 1 - s.h; if (z < -32.2 || !inner(x, y - .1, z)) return; let hit = 0;
  for (let i = 0; i < 3; i++) { const d = air(x, y, z) + rad; if (d <= 0) break; const e = .3, gx = air(x + e, y, z) - air(x - e, y, z), gz = air(x, y, z + e) - air(x, y, z - e), l = Math.hypot(gx, gz); if (l < 1e-4) break; x -= gx / l * d; z -= gz / l * d; hit = 1; } if (hit) { [b.x, b.z] = toWorld(s, x, z); b.bump = 1; }
}
export function buildCave() {
  carve(); const g = skin((x, y, z) => -air(x, y, z), [LO[0] + H, LO[1] + H, LO[2] + H], [LO[0] + H * (NX - 3), LO[1] + H * (NY - 3), LO[2] + H * (NZ - 3)], H, { reach: 2.6 });
  const P = g.attributes.position, I = g.index.array, out = []; const bad = i => P.getZ(i) < -33 || P.getY(i) > (P.getZ(i) < -27 ? hill(P.getX(i), P.getZ(i) + .9) + .5 : hill(P.getX(i), P.getZ(i)) + .02); // só o que está debaixo da terra
  for (let i = 0; i < I.length; i += 3) if (!bad(I[i]) && !bad(I[i + 1]) && !bad(I[i + 2])) out.push(I[i], I[i + 1], I[i + 2]); g.setIndex(out); return g;
}
// pedras com carvão e ferro, e cristais, encostados nas paredes
setVeins((s, rnd) => {
  const L = []; let q = 0; const R = () => rnd(q++, 41);
  const drop = (c, rx, rz, t, ore, sc) => { for (let k = 0; k < 14; k++) { const a = R() * 6.283, d = .5 + R() * .5, x = c[0] + Math.cos(a) * rx * d, z = c[2] + Math.sin(a) * rz * d, w = air(x, c[1] + 1, z); if (z < -26 || w > -.35 || w < -1.7) continue; const [X, Z] = toWorld(s, x, z), y = caveFloor(s, X, s.h + c[1] + .3, Z); if (y === null || L.some(o => Math.hypot(o.x - X, o.z - Z) < 1.3)) continue; L.push({ id: 'm' + s.id + ':' + L.length, t, x: X, z: Z, y: y - .08, sc, sy: .85 + R() * .4, r: R() * 6.28, v: ore ? ore + R() * .9 : R() * .98, ore, hit: 0, cave: 1 }); return; } };
  for (const { c, r } of ROOMS) { const n = Math.round(r[0] * 1.1); for (let i = 0; i < n; i++) { const k = R(); drop(c, r[0], r[2], 'rock', k < .38 ? 2 : k < .8 ? 3 : 0, .5 + R() * .5); } }
  for (const [i, n] of [[2, 4], [3, 2], [4, 2], [6, 3], [1, 1]]) for (let k = 0; k < n; k++) drop(ROOMS[i].c, ROOMS[i].r[0], ROOMS[i].r[2], 'cristal', 0, .8 + R() * .5);
  return L;
});
export const TRACK = [J.a, J.b, J.c, J.A];
