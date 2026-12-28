import * as T from '../vendor/three.module.min.js';

// Ferramentas de escultura: nada aqui tem canto vivo. Cada vértice leva cor, material, osso e oclusão própria.
export const clamp01 = x => (x < 0 ? 0 : x > 1 ? 1 : x);
export const mix = (a, b, t) => a + (b - a) * t;
export const sstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const rng = s => () => (s = (s * 16807) % 2147483647) / 2147483647;
export const M = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) => new T.Matrix4().compose(new T.Vector3(x, y, z), new T.Quaternion().setFromEuler(new T.Euler(rx, ry, rz)), new T.Vector3(sx, sy, sz));
const h3 = (x, y, z) => { const v = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return v - Math.floor(v); };
export function noise3(x, y, z) { const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), f = t => t * t * (3 - 2 * t), u = f(x - X), v = f(y - Y), w = f(z - Z), k = (a, b, c) => h3(X + a, Y + b, Z + c); return mix(mix(mix(k(0, 0, 0), k(1, 0, 0), u), mix(k(0, 1, 0), k(1, 1, 0), u), v), mix(mix(k(0, 0, 1), k(1, 0, 1), u), mix(k(0, 1, 1), k(1, 1, 1), u), v), w); }

// 12 parede de caverna | 13 alvenaria de pedra, 14 reboco sobre adobe, 15 telha de barro (nestes, me e em guardam a posição na parede) | 18 cristal
// tipo: 0 liso | 1, 2, 3 madeira com veio em x, y, z | 4 pedra | 5 pele e carne | 6 pano e fibra | 7 couro do porco | 8 metal forjado | 9 pedra lascada | 10 cabo de madeira
export class Sculpt {
  constructor() { this.p = []; this.n = []; this.c = []; this.m = []; this.b = []; this.i = []; }
  // paint(x, y, z, nx, ny, nz, k) devolve o que muda em cada vértice: { color, tint, ro, me, ao, bone, kind }
  add(g, { color = 0x808080, ro = .8, me = 0, em = 0, kind = 0, bone = 0, ao = 1, m, tint = 1, paint } = {}) {
    if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]);
    const b = this.p.length / 3, A = g.attributes, c0 = new T.Color(color), G = A.ao, raw = paint && [A.position.array.slice(), A.normal.array.slice()]; if (m) g.applyMatrix4(m);
    const P = A.position, N = A.normal, tc = new T.Color();
    for (let i = 0; i < P.count; i++) {
      const o = paint ? paint(raw[0][i * 3], raw[0][i * 3 + 1], raw[0][i * 3 + 2], raw[1][i * 3], raw[1][i * 3 + 1], raw[1][i * 3 + 2], i) : null, c = o?.color !== undefined ? tc.set(o.color) : c0, k = tint * (o?.tint ?? 1);
      this.p.push(P.getX(i), P.getY(i), P.getZ(i)); this.n.push(N.getX(i), N.getY(i), N.getZ(i)); this.c.push(c.r * k, c.g * k, c.b * k); this.m.push(o?.ro ?? ro, o?.me ?? me, o?.em ?? em, o?.kind ?? kind); this.b.push(o?.bone ?? bone, (G ? G.getX(i) : 1) * ao * (o?.ao ?? 1));
    }
    for (const k of g.index.array) this.i.push(b + k); return this;
  }
  done() { const g = new T.BufferGeometry(); g.setIndex(this.i); for (const [k, a, n] of [['position', this.p, 3], ['normal', this.n, 3], ['color', this.c, 3], ['aMat', this.m, 4], ['aBone', this.b, 2]]) g.setAttribute(k, new T.Float32BufferAttribute(a, n)); return g; }
}
export const make = f => { const S = new Sculpt(); f(S); return S.done(); };

// tábua de cantos arredondados
export function rbox(x, y, z, r = Math.min(x, y, z) * .28, s0 = 3) { // s0 = 1: versão barata, só a luz é que arredonda
  if (s0 === 1) { const g = new T.BoxGeometry(x, y, z), P = g.attributes.position, N = g.attributes.normal; for (let i = 0; i < P.count; i++) { const v = [0, 1, 2].map(k => N.getComponent(i, k) + Math.sign(P.getComponent(i, k)) * .3), l = Math.hypot(...v); N.setXYZ(i, v[0] / l, v[1] / l, v[2] / l); } return g; }
  const g = new T.BoxGeometry(2, 2, 2, 3, 3, 3), P = g.attributes.position, N = g.attributes.normal, h = [x / 2, y / 2, z / 2], v = [0, 0, 0], n = [0, 0, 0];
  for (let i = 0; i < P.count; i++) { let l = 0; for (let k = 0; k < 3; k++) { const q = P.getComponent(i, k), a = Math.abs(q), s = Math.sign(q) || 1, inner = h[k] - r, face = Math.abs(N.getComponent(i, k)) > .5; v[k] = s * inner; n[k] = face ? 1 * s : a > .9 ? .75 * s : 0; l += n[k] * n[k]; } l = Math.sqrt(l); for (let k = 0; k < 3; k++) { P.setComponent(i, k, v[k] + n[k] / l * r); N.setComponent(i, k, n[k] / l); } }
  return g;
}

// Tubo orgânico ao longo de um caminho. path(t) → [x, y, z]; rad(t, ângulo) → raio (ou [raio em u, raio em v]). uv = (volta, comprimento)
export function sweep(path, rad, n = 16, seg = 12, { round = false, flip = [0, 0, 1], turn = 0 } = {}) {
  const pos = [], uv = [], idx = [], rows = []; for (let i = 0; i <= n; i++) rows.push([i / n, 0, 1]);
  if (round) { const e = round === 1 ? [[.7, .5]] : [[.25, .97], [.5, .866], [.75, .66], [.93, .37], [1, .02]]; // 1 = ponta simples, para o que fica longe
    rows.unshift(...e.map(([o, k]) => [0, -o, k]).reverse()); rows.push(...e.map(([o, k]) => [1, o, k])); }
  const P = t => new T.Vector3(...path(t)), u = new T.Vector3(...flip), v = new T.Vector3(), tg = new T.Vector3(), p = new T.Vector3(); const ctr = []; let len = 0, last = null;
  for (const [t, off, k] of rows) {
    P(Math.max(0, t - .01)); tg.copy(P(Math.min(1, t + .01))).sub(P(Math.max(0, t - .01))).normalize(); p.copy(P(t)); u.addScaledVector(tg, -u.dot(tg)).normalize(); v.crossVectors(tg, u); if (off) { const r = rad(t, 0); p.addScaledVector(tg, off * (r.length ? Math.min(...r) : r)); } if (last) len += last.distanceTo(p); last = p.clone(); ctr.push(last);
    for (let j = 0; j <= seg; j++) { const a = j / seg * Math.PI * 2, r = rad(t, a + turn), ru = r.length ? r[0] : r, rv = r.length ? r[1] : r, c = Math.cos(a) * ru * k, s = Math.sin(a) * rv * k; pos.push(p.x + u.x * c + v.x * s, p.y + u.y * c + v.y * s, p.z + u.z * c + v.z * s); uv.push(j / seg, len); }
  }
  const w = seg + 1; for (let i = 0; i < rows.length - 1; i++) for (let j = 0; j < seg; j++) { const a = i * w + j, b = a + 1, c = a + w, d = c + 1; idx.push(a, b, c, b, d, c); }
  const g = new T.BufferGeometry(); g.setIndex(idx); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); g.computeVertexNormals();
  const N = g.attributes.normal; let out = 0; ctr.forEach((c, i) => { for (let j = 0; j < seg; j++) { const k = i * w + j; out += (pos[k * 3] - c.x) * N.getX(k) + (pos[k * 3 + 1] - c.y) * N.getY(k) + (pos[k * 3 + 2] - c.z) * N.getZ(k); } }); if (out < 0) { for (let k = 0; k < N.array.length; k++) N.array[k] *= -1; for (let k = 0; k < idx.length; k += 3) [idx[k + 1], idx[k + 2]] = [idx[k + 2], idx[k + 1]]; g.setIndex(idx); }
  for (let i = 0; i < rows.length; i++) { const a = i * w, b = a + seg, q = new T.Vector3(N.getX(a) + N.getX(b), N.getY(a) + N.getY(b), N.getZ(a) + N.getZ(b)).normalize(); N.setXYZ(a, q.x, q.y, q.z); N.setXYZ(b, q.x, q.y, q.z); } return g;
}
export const spline = (pts, k = .5) => { const c = new T.CatmullRomCurve3(pts.map(p => new T.Vector3(p[0], p[1], p[2])), false, 'catmullrom', k), q = new T.Vector3(); return t => { c.getPoint(clamp01(t), q); return [q.x, q.y, q.z]; }; };
export const limb = (a, b, ra, rb, seg = 10, n = 3) => sweep(t => [0, 1, 2].map(k => mix(a[k], b[k], t)), t => mix(ra, rb, t), n, seg, { round: true, flip: Math.abs(b[2] - a[2]) > Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]) ? [1, 0, 0] : [0, .02, 1] });

// Pedra: planos de quebra com quinas gastas e ruído por cima, sobre uma esfera sem emendas
const ICO = {}; function ico(det) {
  if (ICO[det]) return ICO[det]; const P = new T.IcosahedronGeometry(1, det).attributes.position, map = new Map(), v = [], idx = [];
  for (let i = 0; i < P.count; i++) { const q = [P.getX(i), P.getY(i), P.getZ(i)], k = q.map(x => Math.round(x * 1e4)).join(); let n = map.get(k); if (n === undefined) { map.set(k, n = v.length); v.push(q); } idx.push(n); } return (ICO[det] = { v, idx });
}
export function boulder(rx, ry, rz, det = 5, seed = 1, rough = .1, cuts = 9) {
  const { v, idx } = ico(det), R = rng(seed * 7919 + 13), pl = []; for (let i = 0; i < cuts; i++) { const y = R() * 1.7 - .8, a = R() * 6.283, q = Math.sqrt(Math.max(0, 1 - y * y)); pl.push([q * Math.cos(a), y, q * Math.sin(a), .72 + R() * .2]); }
  const pos = [], ao = []; for (const [x, y, z] of v) { let s = Math.exp(-14); for (const [a, b, c, h] of pl) { const d = a * x + b * y + c * z; if (d > .05) s += Math.exp(-14 * h / d); } const r = -Math.log(s) / 14, n = noise3(x * 2.3 + seed, y * 2.3, z * 2.3) - .5, m = noise3(x * 6 + seed, y * 6, z * 6) - .5, f = r * (1 + n * rough * 2 + m * rough * .8); pos.push(x * f * rx, y * f * ry, z * f * rz); ao.push(clamp01(.92 + m * .5 + Math.min(0, y + .35) * .7)); }
  const g = new T.BufferGeometry(); g.setIndex([...idx]); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('ao', new T.Float32BufferAttribute(ao, 1)); g.computeVertexNormals(); return g;
}

// Topo de tora cortada: miolo claro, anéis de crescimento, uma rachadura e a casca em volta. Plano xz, virado para +y
export function rings(r, seg = 22, n = 9, seed = 3, edge = () => 1) {
  const R = rng(seed * 331 + 7), pos = [0, 0, 0], col = [[.62, .40, .21]], idx = [], crack = R() * 6.28, lig = [.66, .45, .25], dk = [.36, .20, .09], bk = [.10, .062, .038], ph = R() * 9;
  for (let i = 1; i <= n; i++) { const t = i / n; for (let j = 0; j < seg; j++) { const a = j / seg * 6.2832, w = 1 + Math.sin(a * 2 + ph) * .035 * (1 - t) + Math.sin(a * 3 + ph * 2) * .02 * (1 - t), k = r * t * w * mix(1, edge(a), t); pos.push(Math.cos(a) * k, i === n ? -.006 : 0, Math.sin(a) * k); const da = Math.abs(((a - crack + 9.4248) % 6.2832) - 3.1416), cr = i > 1 && da < .16 ? .45 : 1, c = i === n ? bk : i === n - 1 ? [.30, .17, .08] : i % 2 ? dk : lig; col.push(c.map(x => x * cr * (.9 + R() * .2))); } }
  for (let j = 0; j < seg; j++) idx.push(0, 1 + (j + 1) % seg, 1 + j); for (let i = 1; i < n; i++) for (let j = 0; j < seg; j++) { const a = 1 + (i - 1) * seg + j, b = 1 + (i - 1) * seg + (j + 1) % seg, c = a + seg, d = b + seg; idx.push(a, b, c, b, d, c); }
  const g = new T.BufferGeometry(); g.setIndex(idx); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); return { g, col };
}

// ---------- superfície a partir de campos de distância: volumes que se fundem como argila
export const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * .25; };
export const smax = (a, b, k) => -smin(-a, -b, k);
export const ell = (x, y, z, cx, cy, cz, rx, ry, rz) => { const a = (x - cx) / rx, b = (y - cy) / ry, c = (z - cz) / rz, k0 = Math.sqrt(a * a + b * b + c * c), k1 = Math.sqrt(a * a / (rx * rx) + b * b / (ry * ry) + c * c / (rz * rz)); return k1 > 1e-6 ? k0 * (k0 - 1) / k1 : -Math.min(rx, ry, rz); };
export const cap = (x, y, z, a, b, ra, rb) => { const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], px = x - a[0], py = y - a[1], pz = z - a[2], t = clamp01((px * dx + py * dy + pz * dz) / (dx * dx + dy * dy + dz * dz)); return Math.hypot(px - dx * t, py - dy * t, pz - dz * t) - mix(ra, rb, t); };
// f = campo; lo, hi = caixa; h = tamanho da malha; occ = campo extra que só faz sombra (o cabo dentro da mão)
export function skin(f, lo, hi, h, { occ = null, reach = h * 6 } = {}) {
  const n = [0, 1, 2].map(k => Math.ceil((hi[k] - lo[k]) / h) + 1), [X, Y, Z] = n, F = new Float32Array(X * Y * Z), id = new Int32Array(X * Y * Z).fill(-1), at = (i, j, k) => i + X * (j + Y * k);
  for (let k = 0; k < Z; k++) for (let j = 0; j < Y; j++) for (let i = 0; i < X; i++) F[at(i, j, k)] = f(lo[0] + i * h, lo[1] + j * h, lo[2] + k * h);
  const pos = [], idx = [], C = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]], ED = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (let k = 0; k < Z - 1; k++) for (let j = 0; j < Y - 1; j++) for (let i = 0; i < X - 1; i++) {
    const v = C.map(([a, b, c]) => F[at(i + a, j + b, k + c)]); let s = 0; for (let q = 0; q < 8; q++) if (v[q] < 0) s++; if (!s || s === 8) continue; let x = 0, y = 0, z = 0, m = 0;
    for (const [a, b] of ED) if (v[a] < 0 !== v[b] < 0) { const t = v[a] / (v[a] - v[b]); x += mix(C[a][0], C[b][0], t); y += mix(C[a][1], C[b][1], t); z += mix(C[a][2], C[b][2], t); m++; }
    id[at(i, j, k)] = pos.length / 3; pos.push(lo[0] + (i + x / m) * h, lo[1] + (j + y / m) * h, lo[2] + (k + z / m) * h);
  }
  const quad = (a, b, c, d, fl) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; if (fl) idx.push(a, c, b, a, d, c); else idx.push(a, b, c, a, c, d); };
  for (let k = 1; k < Z - 1; k++) for (let j = 1; j < Y - 1; j++) for (let i = 1; i < X - 1; i++) { const a = F[at(i, j, k)] < 0;
    if (a !== F[at(i + 1, j, k)] < 0) quad(id[at(i, j - 1, k - 1)], id[at(i, j, k - 1)], id[at(i, j, k)], id[at(i, j - 1, k)], !a);
    if (a !== F[at(i, j + 1, k)] < 0) quad(id[at(i - 1, j, k - 1)], id[at(i - 1, j, k)], id[at(i, j, k)], id[at(i, j, k - 1)], !a);
    if (a !== F[at(i, j, k + 1)] < 0) quad(id[at(i - 1, j - 1, k)], id[at(i, j - 1, k)], id[at(i, j, k)], id[at(i - 1, j, k)], !a); }
  const N = new Float32Array(pos.length), ao = new Float32Array(pos.length / 3), e = h * .35, all = occ ? (x, y, z) => Math.min(f(x, y, z), occ(x, y, z)) : f;
  for (let q = 0; q < pos.length; q += 3) {
    let x = pos[q], y = pos[q + 1], z = pos[q + 2], gx, gy, gz; for (let r = 0; r < 2; r++) { gx = f(x + e, y, z) - f(x - e, y, z); gy = f(x, y + e, z) - f(x, y - e, z); gz = f(x, y, z + e) - f(x, y, z - e); const l = Math.hypot(gx, gy, gz) || 1; if (!r) { const d = Math.max(-h, Math.min(h, f(x, y, z) / (l / (2 * e)))); x -= gx / l * d; y -= gy / l * d; z -= gz / l * d; } gx /= l; gy /= l; gz /= l; }
    pos[q] = x; pos[q + 1] = y; pos[q + 2] = z; N[q] = gx; N[q + 1] = gy; N[q + 2] = gz; let o = 0; for (let r = 1; r <= 4; r++) { const d = reach * r / 4; o += Math.max(0, d - all(x + gx * d, y + gy * d, z + gz * d)) / d * .25; } ao[q / 3] = clamp01(1 - o * .95);
  }
  const g = new T.BufferGeometry(); g.setIndex(idx); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new T.BufferAttribute(N, 3)); g.setAttribute('ao', new T.BufferAttribute(ao, 1)); return g;
}
