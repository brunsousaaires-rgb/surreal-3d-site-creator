import * as T from '../vendor/three.module.min.js';
import { hash, clamp, mix } from './world.js';
import { sweep, spline, boulder, rings, noise3 } from './sculpt.js';

// Formas da natureza: árvore do cerrado, pinheiro, cacto, pedra, toco, capim e mato.
// aMat = rugosidade, oclusão própria, translucidez | aUv.x: 0 a 1 = cartão de folha; menor que -1 = casca (volta, altura); -0.9 = sólido
class Geo {
  constructor() { this.p = []; this.n = []; this.c = []; this.u = []; this.m = []; this.i = []; }
  v(p, n, c, u, m) { this.p.push(...p); this.n.push(...n); this.c.push(...c); this.u.push(...u); this.m.push(...m); return this.p.length / 3 - 1; }
  tri(a, b, c) { this.i.push(a, b, c); }
  // junta uma malha pronta; f(i, x, y, z, nx, ny, nz) devolve [cor, uv, material]
  mesh(g, f, at = [0, 0, 0]) { const b = this.p.length / 3, P = g.attributes.position, N = g.attributes.normal; for (let i = 0; i < P.count; i++) { const p = [P.getX(i) + at[0], P.getY(i) + at[1], P.getZ(i) + at[2]], n = [N.getX(i), N.getY(i), N.getZ(i)], [c, u, m] = f(i, ...p, ...n); this.v(p, n, c, u, m); } for (const k of g.index.array) this.i.push(b + k); }
  done() { const g = new T.BufferGeometry(); g.setIndex(this.i); for (const [k, a, n] of [['position', this.p, 3], ['normal', this.n, 3], ['color', this.c, 3], ['aUv', this.u, 2], ['aMat', this.m, 3]]) g.setAttribute(k, new T.Float32BufferAttribute(a, n)); return g; }
}
const SOLID = [-.9, 0], norm = v => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
// pts = [x, y, z, raio]. flare: raízes que se abrem no pé; bump: casca em relevo na própria malha
function wood(g, pts, col, n, seg, { flare = 0, lobes = 5, bump = .1, seed = 1, ao0 = .5 } = {}) {
  const path = spline(pts), R = t => { const q = clamp(t, 0, 1) * (pts.length - 1), k = Math.min(pts.length - 2, q | 0); return mix(pts[k][3], pts[k + 1][3], q - k); };
  const rad = (t, a) => { const [, y] = path(t), f = flare * Math.exp(-Math.max(y, -.15) / .3) * (.35 + .65 * Math.pow(.5 + .5 * Math.cos(a * lobes + seed + Math.sin(a * 2) * .7), 1.6)); return R(t) * (1 + f + (noise3(Math.cos(a) * 2.2 + seed, y * 2.1, Math.sin(a) * 2.2) - .5) * bump * 2); };
  const G = sweep(path, rad, n, seg, { flip: [1, 0, 0] }), uv = G.attributes.uv; g.mesh(G, (i, x, y) => [col, [-1 - uv.getX(i), uv.getY(i)], [.93, clamp(ao0 + Math.max(0, y) * .16, .25, 1), 0]]);
}
function pine(T0, nb, fine) {
  const g = new Geo(), H = 9.6; wood(g, [[0, -.7, 0, .30], [0, .0, 0, .25], [.03, 1.2, .02, .20], [-.02, 4, .02, .145], [0, 7, 0, .08], [0, H * .985, 0, .015]], [.125, .076, .052], fine ? 16 : 7, fine ? 13 : 7, { flare: .75, bump: .08 });
  for (let t = 0; t < T0; t++) {
    const f = t / (T0 - 1), y = 1.15 + (H - 1.55) * Math.pow(f, .92), L = mix(2.75, .5, Math.pow(f, .85)), n = f > .8 ? Math.min(nb, 5) : nb;
    for (let b = 0; b < n; b++) {
      const a = (b + t * .5) / n * 6.283 + (hash(t, b) - .5) * .5, l = L * (.8 + .4 * hash(b, t + 9)), dr = mix(.72, .2, f) + (hash(t * 3, b) - .5) * .25, w = l * (fine ? .5 : .58), c = Math.cos(a), s = Math.sin(a), px = -s, pz = c, cb = [.024, .058, .034], ct = [.075, .145, .07];
      const row = (k, yy, ao, wk) => { const r = l * k, h = y + yy, m = [.85, ao, .55], col = [0, 1, 2].map(i => mix(cb[i], ct[i], k)), nn = norm([c * .55, .85, s * .55]), W = w * wk;
        return [g.v([c * r + px * W, h - .16 * l * k, s * r + pz * W], norm([nn[0] + px * .6, nn[1], nn[2] + pz * .6]), col, [0, k], m), g.v([c * r, h + .1 * l * k, s * r], nn, col, [1 / 6, k], m), g.v([c * r - px * W, h - .16 * l * k, s * r - pz * W], norm([nn[0] - px * .6, nn[1], nn[2] - pz * .6]), col, [1 / 3, k], m)]; };
      const Q = fine ? [row(0, 0, .2, 1), row(.36, -dr * l * .14, .45, 1), row(.7, -dr * l * .44, .8, 1), row(1, -dr * l * .82, 1, 1)] : [row(0, 0, .25, 1), row(1, -dr * l * .85, 1, 1)];
      for (let q = 0; q < Q.length - 1; q++) for (let i = 0; i < 2; i++) { const A = Q[q], B = Q[q + 1]; g.tri(A[i], B[i], A[i + 1]); g.tri(A[i + 1], B[i], B[i + 1]); }
    }
  }
  return g.done();
}
function pineFar() {
  const g = new Geo(), H = 9.6; wood(g, [[0, -.6, 0, .24], [0, 2.2, 0, .17]], [.09, .055, .038], 1, 5, { bump: 0 });
  for (let t = 0; t < 5; t++) { const f = t / 4, y = 1.0 + (H - 2.6) * f, r = mix(2.5, .75, f), h = mix(2.8, 2.1, f), n = 12, top = g.v([0, y + h, 0], [0, 1, 0], [.05, .10, .055], SOLID, [.9, .7, .5]); let pr = null, f0 = null;
    for (let j = 0; j < n; j++) { const a = j / n * 6.283 + t, k = (j % 2 ? .7 : 1) * (.88 + .24 * hash(j, t)), q = g.v([Math.cos(a) * r * k, y + (j % 2 ? .35 : -.12), Math.sin(a) * r * k], norm([Math.cos(a), .75, Math.sin(a)]), j % 2 ? [.026, .058, .034] : [.06, .115, .06], SOLID, [.9, j % 2 ? .4 : .95, .5]); if (pr !== null) g.tri(top, q, pr); else f0 = q; pr = q; } g.tri(top, f0, pr); }
  return g.done();
}
const LEAF = [[.300, .215, .050], [.175, .185, .045]], BARK = [.150, .092, .060], BARK2 = [.165, .118, .082];
// copa: tufos de folhas em cartões curvos em volta de cada ponta de galho, com miolo escuro que dá volume
function tree(nq, size, fine, tall = 0) {
  const BARK = tall ? BARK2 : [.150, .092, .060], g = new Geo(); wood(g, [[.02, -.7, -.02, .33], [.0, .02, .0, .285], [.12, 1.0, .07, .225], [.05, 1.75, .15, .2], [-.15, 2.55, .2, .175]], BARK, fine ? 22 : 8, fine ? 18 : 8, { flare: 1.15, bump: fine ? .13 : .08 });
  const top = [-.14, 2.42, .2], puffs = [];
  for (let b = 0; b < 6; b++) {
    const a = b / 6 * 6.283 + hash(b, 3), r = 1.5 + hash(b, 4) * 1.5, e = [top[0] + Math.cos(a) * r, 4.15 + hash(b, 5) * 1.1, top[2] + Math.sin(a) * r], mid = [mix(top[0], e[0], .5) + Math.sin(a) * .18, mix(top[1], e[1], .38), mix(top[2], e[2], .5) - Math.cos(a) * .18];
    wood(g, [[...top, .14], [...mid, .088], [...e, .03]], BARK, fine ? 9 : 3, fine ? 9 : 5, { bump: fine ? .12 : 0, seed: b, ao0: .6 }); puffs.push([...e, 1]);
    if (fine) for (let k = 0; k < 2; k++) { const q = a + (k ? .75 : -.8), o = [mid[0] + Math.cos(q) * .85, mid[1] + .95 + k * .25, mid[2] + Math.sin(q) * .85]; wood(g, [[...mid, .05], [mix(mid[0], o[0], .55), mid[1] + .35, mix(mid[2], o[2], .55), .034], [...o, .012]], BARK, 4, 6, { bump: 0, seed: k, ao0: .5 }); }
  }
  puffs.push([-.1, 5.35, .1, 1.05]); if (tall) for (const [x, y, z, r] of [[.75, 5.9, .55, .95], [-.95, 5.85, -.2, .95], [.15, 5.95, -.95, .9], [-.1, 6.85, .1, .95]]) puffs.push([x, y, z, r]);
  puffs.forEach((e, k) => {
    if (fine) { const B = boulder(.60, .34, .60, 2, k + 1, .25, 3); g.mesh(B, (i, x, y, z, nx, ny) => [[.16, .14, .036], SOLID, [.9, clamp(.6 + ny * .25, .4, .9), .47]], [e[0], e[1] - .05, e[2]]); }
    for (let i = 0; i < nq; i++) {
      const u = 1 - 2 * (i + .5) / nq, a = i * 2.39996 + k, q = Math.sqrt(1 - u * u), d = [q * Math.cos(a), u * .62, q * Math.sin(a)], rr = (.86 + .3 * hash(i, k * 7)) * e[3], c = [e[0] + d[0] * rr * 1.12, e[1] + d[1] * rr, e[2] + d[2] * rr * 1.12], n = norm([d[0], d[1] + .42, d[2]]);
      const ax = hash(i, k * 7 + 2) * 6.283, up = Math.abs(n[1]) < .9 ? [0, 1, 0] : [1, 0, 0]; let R = norm([up[1] * n[2] - up[2] * n[1], up[2] * n[0] - up[0] * n[2], up[0] * n[1] - up[1] * n[0]]), W = [n[1] * R[2] - n[2] * R[1], n[2] * R[0] - n[0] * R[2], n[0] * R[1] - n[1] * R[0]]; const til = (hash(i, k * 7 + 3) - .5) * 1.5, ca = Math.cos(ax), sa = Math.sin(ax), A = R.map((x, j) => x * ca + W[j] * sa); let C = R.map((x, j) => -x * sa + W[j] * ca); C = norm(C.map((x, j) => x * Math.cos(til) + n[j] * Math.sin(til)));
      const col = LEAF[0].map((x, j) => mix(LEAF[1][j], x, hash(i, k))), ao = clamp(.5 + d[1] * .8, .28, 1), sz = size * (.8 + .4 * hash(i, k + 40)), t0 = hash(i, k + 5) < .5 ? 1 / 3 : 2 / 3, cols = fine ? 3 : 2, id = [];
      for (let x = 0; x < cols; x++) for (let y = 0; y < 2; y++) { const X = x / (cols - 1) * 2 - 1, Y = y * 2 - 1, cv = fine ? (1 - X * X) * .28 * sz : 0, nn = norm([0, 1, 2].map(j => n[j] + A[j] * X * .45 + C[j] * Y * .3)); id.push(g.v([0, 1, 2].map(j => c[j] + A[j] * X * sz + C[j] * Y * sz + n[j] * cv), nn, col, [t0 + .004 + (X * .5 + .5) * .3253, y ? .996 : .004], [.62, ao, .9])); }
      for (let x = 0; x < cols - 1; x++) { const o = x * 2; g.tri(id[o], id[o + 2], id[o + 3]); g.tri(id[o], id[o + 3], id[o + 1]); }
    }
  });
  return g.done();
}
function treeFar(det) { const g = new Geo(); wood(g, [[0, -.6, 0, .34], [.08, 1.2, .05, .22], [-.1, 3.8, .1, .13]], BARK, Math.max(1, det), 5, { bump: 0 }); for (const [X, Y, Z, r, h] of [[1.25, 4.6, .5, 1.6, .85], [-1.15, 4.75, .75, 1.55, .9], [-.1, 4.65, -1.35, 1.55, .85], [0, 5.35, 0, 1.45, .8]]) { const B = boulder(r, h, r, det, X * 5 + 11, .34, 2); g.mesh(B, (i, x, y, z, nx, ny) => { const q = .45 + .55 * noise3(x * 1.7, y * 2, z * 1.7); return [[.27 * q + .05, .22 * q + .04, .055 * q + .01], SOLID, [.85, clamp(.55 + ny * .42, .2, 1), .5]]; }, [X, Y, Z]); } return g.done(); } // quatro tufos, não um chapéu
function cactus(n, seg, spokes, round = true) {
  const g = new Geo(), arm = (pts, sd) => { const path = spline(pts), N = Math.max(2, Math.round(n * (pts.length > 4 ? 1.3 : 1))), rb = a => .5 + .5 * Math.cos(a * spokes), G = sweep(path, (t, a) => { const q = clamp(t, 0, 1) * (pts.length - 1), k = Math.min(pts.length - 2, q | 0), r = mix(pts[k][3], pts[k + 1][3], q - k); return r * (.84 + .24 * Math.pow(rb(a), .7)) * (1 + .03 * Math.sin(t * 40 + sd)); }, N, seg, { round, flip: [1, 0, 0] }), uv = G.attributes.uv;
    g.mesh(G, i => { const k = Math.pow(rb(uv.getX(i) * 6.2832), .8); return [[mix(.050, .125, k), mix(.092, .185, k), mix(.044, .080, k)], [-.6, uv.getY(i)], [.6, mix(.42, 1, k), .25]]; }); };
  arm([[0, -.5, 0, .24], [0, .6, 0, .27], [.02, 2.2, 0, .27], [.04, 3.8, 0, .25], [.04, 4.55, 0, .2]], 0);
  for (const [a, y, h] of [[.4, 1.5, 1.9], [2.6, 2.1, 1.7], [4.3, 1.2, 1.5]]) { const c = Math.cos(a), s = Math.sin(a); arm([[c * .1, y, s * .1, .13], [c * .46, y + .06, s * .46, .15], [c * .7, y + .42, s * .7, .165], [c * .74, y + h * .7, s * .74, .165], [c * .74, y + h, s * .74, .13]], a); }
  return g.done();
}
// palmeira da beira d'água: tronco fino e anelado, folhas compridas que arqueiam com o próprio peso
function palm(nf, parts, fine) {
  const g = new Geo(), H = 7.1; wood(g, [[0, -.6, 0, .27], [0, .1, 0, .22], [.1, 1.8, .03, .165], [.3, 4.3, .06, .14], [.42, H, .05, .125]], [.200, .150, .105], fine ? 20 : 5, fine ? 12 : 6, { flare: .5, bump: fine ? .09 : .02 });
  if (fine) { const B = boulder(.24, .3, .24, 2, 3, .2, 3); g.mesh(B, (i, x, y) => [[.16, .13, .05], SOLID, [.9, clamp(.6 + y, .3, 1), .2]], [.42, H + .05, .05]); for (let i = 0; i < 7; i++) { const a = i * .9, C = boulder(.085, .1, .085, 1, i + 2, .05, 1); g.mesh(C, () => [[.30, .13, .045], SOLID, [.5, .7, .1]], [.42 + Math.cos(a) * .24, H - .2 - (i % 3) * .11, .05 + Math.sin(a) * .24]); } }
  for (let i = 0; i < nf; i++) {
    const a = i * 2.39996, lift = mix(1.15, -.35, i / nf), L = 2.9 + hash(i, 61) * .8, c = Math.cos(a), s = Math.sin(a), px = -s, pz = c, W = fine ? .62 : .74; let old = null, r = 0, y = H + .12, e = lift;
    for (let k = 0; k <= parts; k++) {
      const t = k / parts, w = W * (.35 + .65 * Math.sin(Math.min(1, t * 1.05 + .16) * 2.9)), ao = mix(.45, 1, t), col = [0, 1, 2].map(j => mix([.060, .105, .022][j], [.155, .215, .050][j], t)), n = norm([-Math.sin(e) * c * .6, Math.cos(e) + .3, -Math.sin(e) * s * .6]), x0 = .42 + c * r, z0 = .05 + s * r, m = [.6, ao, .75];
      const now = [g.v([x0 + px * w, y - w * .34, z0 + pz * w], norm([n[0] + px * .7, n[1], n[2] + pz * .7]), col, [.004, mix(.02, .985, t)], m), g.v([x0, y, z0], n, col, [1 / 6, mix(.02, .985, t)], m), g.v([x0 - px * w, y - w * .34, z0 - pz * w], norm([n[0] - px * .7, n[1], n[2] - pz * .7]), col, [.329, mix(.02, .985, t)], m)];
      if (old) for (let j = 0; j < 2; j++) { g.tri(old[j], now[j], old[j + 1]); g.tri(old[j + 1], now[j], now[j + 1]); } old = now; r += Math.cos(e) * L / parts; y += Math.sin(e) * L / parts; e -= (1.75 / parts) * (.6 + t);
    }
  }
  return g.done();
}
function rock(det, cuts) { const g = new Geo(), B = boulder(1.02, .86, .92, det, 5, .11, cuts), ao = B.attributes.ao; g.mesh(B, (i, x, y) => [[1, 1, 1], SOLID, [.86, clamp(ao.getX(i) * (.55 + clamp(y + .55, 0, 1) * .5), .2, 1), 0]], [0, .28, 0]); return g.done(); }
function stump() {
  const g = new Geo(), seg = 24; wood(g, [[0, -.6, 0, .33], [.0, .0, .0, .285], [.02, .34, .01, .262]], BARK, 9, seg, { flare: 1.15, bump: .13 });
  const e = rings(.268, seg, 12, 5), c = e.g.attributes.position.count; g.mesh(e.g, i => [e.col[i], [-.75, 0], [.8, i > c - seg - 1 ? .7 : 1, .1]], [.02, .343, .01]); return g.done();
}
// lâminas de capim: curvas, finas, cada uma com inclinação e altura próprias. q = partes por lâmina
function blades(n, q, { r = .2, h0 = .26, h1 = .46, w0 = .010, w1 = .009, lean = .34, leaf = 0 } = {}, sd = 0) {
  const p = [], h = [], idx = [];
  for (let i = 0; i < n; i++) {
    const a = hash(i, 5 + sd) * 6.283, rr = Math.sqrt(hash(i, 6 + sd)) * r, cx = Math.cos(a) * rr, cz = Math.sin(a) * rr, b = a + (hash(i, 7 + sd) - .5) * 2.4, l = h0 + hash(i, 8 + sd) * h1, e = (.12 + hash(i, 9 + sd) * lean) * (l / .5), w = w0 + hash(i, 10 + sd) * w1, sx = -Math.sin(b), sz = Math.cos(b), o = p.length / 3, dr = hash(i, 11 + sd) * .35;
    for (let k = 0; k <= q; k++) { const t = k / q, wd = leaf ? w * Math.sin(Math.min(1, t * 1.02 + .06) * 3.05) * (t < .28 ? .35 + t : 1) : w * (1 - Math.pow(t, 2.2)), y = l * (t - dr * t * t * t), x = e * Math.pow(t, 1.8); if (k === q) { p.push(cx + Math.cos(b) * x, y - .03, cz + Math.sin(b) * x); h.push(t, 0, b, i / n); } else for (const s of [-1, 1]) { p.push(cx + Math.cos(b) * x + sx * s * wd, y - .03 + (leaf ? .25 * wd : 0), cz + Math.sin(b) * x + sz * s * wd); h.push(t, s, b, i / n); } }
    for (let k = 0; k < q - 1; k++) { const c = o + k * 2; idx.push(c, c + 1, c + 2, c + 1, c + 3, c + 2); } const c = o + (q - 1) * 2; idx.push(c, c + 1, c + 2);
  }
  const g = new T.InstancedBufferGeometry(); g.setIndex(idx); g.setAttribute('position', new T.Float32BufferAttribute(p, 3)); g.setAttribute('aH', new T.Float32BufferAttribute(h, 4)); return g;
}
export const buildGrass = () => ({ perto: blades(17, 4), longe: blades(9, 2, { w0: .014, w1: .010 }), mato: blades(13, 4, { r: .1, h0: .16, h1: .26, w0: .022, w1: .016, lean: .5, leaf: 1 }, 50) });
// árvore de mata: tronco grosso e comprido, copa alta em três andares
const lofty = g => { const P = g.attributes.position; for (let i = 0; i < P.count; i++) { const y = P.getY(i), t = clamp((y - .9) / 1.7, 0, 1), k = t * t * (3 - 2 * t), c = clamp((y - 2.4) / 1.2, 0, 1), s = mix(1.42, .8, c); P.setY(i, y + 2.9 * k + (y > 4 ? (y - 4) * .5 : 0)); P.setX(i, P.getX(i) * s); P.setZ(i, P.getZ(i) * s); } return g; };
// a mesma árvore ao longe: cinco massas de folha, de contorno quebrado
function mataFar(det) { const g = new Geo(); wood(g, [[0, -.6, 0, .46], [.08, 1.6, .05, .33], [-.1, 6.2, .1, .15]], BARK2, 3, 5, { bump: 0 }); for (const [x, y, z, r, h] of [[0, 6.6, 0, 1.75, 1.35], [1.05, 5.6, .5, 1.35, .95], [-1.1, 5.7, .2, 1.3, .95], [.1, 5.4, -1.15, 1.25, .9], [-.1, 7.7, .2, 1.1, .95]]) { const B = boulder(r, h, r, det, x * 7 + 9, .34, 2); g.mesh(B, (i, px, py, pz, nx, ny) => { const q = .45 + .55 * noise3(px * 1.7, py * 2, pz * 1.7); return [[.26 * q + .04, .215 * q + .035, .05 * q + .01], SOLID, [.85, clamp(.58 + ny * .34 + (py - 6.4) * .1, .22, 1), .5]]; }, [x, y, z]); } return g.done(); }
// moita: galhos finos saindo do chão e tufos de folha
function bush(nq, size, fine) {
  const g = new Geo(); if (fine) for (let i = 0; i < 6; i++) { const a = i * 1.05, c = Math.cos(a), s = Math.sin(a); wood(g, [[c * .04, -.1, s * .04, .02], [c * .22, .3, s * .22, .014], [c * .42, .62, s * .42, .006]], BARK2, 4, 5, { bump: 0, seed: i }); }
  for (const [x, y, z, r] of [[0, .62, 0, .5], [.42, .4, .1, .38], [-.36, .42, .24, .4], [-.05, .38, -.42, .38]]) for (let i = 0; i < nq; i++) { const u = 1 - 1.75 * (i + .5) / nq, a = i * 2.39996 + x * 9, q = Math.sqrt(1 - u * u), n = norm([q * Math.cos(a), u + .35, q * Math.sin(a)]), c = [x + q * Math.cos(a) * r, y + u * r * .8, z + q * Math.sin(a) * r], X = norm([-n[2], 0, n[0]]), Y = norm([n[1] * X[2] - n[2] * X[1], n[2] * X[0] - n[0] * X[2], n[0] * X[1] - n[1] * X[0]]), sz = size * (.8 + .4 * hash(i, 71)), t0 = i & 1 ? 1 / 3 : 2 / 3, col = [[.105, .150, .075], [.080, .125, .072]][i % 2], id = [];
    for (const [p, w] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) id.push(g.v([0, 1, 2].map(j => c[j] + (X[j] * p + Y[j] * w) * sz), norm([0, 1, 2].map(j => n[j] + X[j] * p * .4 + Y[j] * w * .3)), col, [t0 + .004 + (p * .5 + .5) * .3253, w > 0 ? .996 : .004], [.62, clamp(.45 + u * .5 + y * .3, .25, 1), .9])); g.tri(id[0], id[1], id[2]); g.tri(id[0], id[2], id[3]); }
  return g.done();
}
export const buildFlora = () => ({ mata: lofty(tree(15, .72, true, 1)), mataM: lofty(tree(5, 1.2, false, 1)), mataF: mataFar(1), mataX: mataFar(0), moita: bush(26, .165, true), moitaF: bush(6, .34, false), pine: pine(14, 7, true), pineM: pine(10, 6, false), pineF: pineFar(), tree: tree(21, .62, true), treeM: tree(7, 1.05, false), treeF: treeFar(1), treeX: treeFar(0), palm: palm(17, 7, true), palmM: palm(13, 4, false), palmF: palm(9, 3, false), cactus: cactus(16, 36, 12), cactusF: cactus(2, 6, 3, 1), rock: rock(8, 11), rockF: rock(2, 9), rockX: rock(1, 5), stump: stump() });

// Folhagem desenhada uma vez em canvas e guardada como dado: R = tom da folha, G e B = inclinação dela, A = recorte
export function foliageAtlas() {
  const S = 512, W = S * 3, mk = bg => { const c = document.createElement('canvas'); c.width = W; c.height = S; const g = c.getContext('2d', { willReadFrequently: true }); if (bg) { g.fillStyle = bg; g.fillRect(0, 0, W, S); } g.lineCap = 'round'; return g; }, A = mk(''), D = mk('rgb(120,128,128)');
  let sd = 7; const R = () => (sd = (sd * 16807) % 2147483647) / 2147483647, both = f => { f(A, 1); f(D, 0); }, rgb = (l, x, y) => `rgb(${l * 255 | 0},${128 + x * 120 | 0},${128 + y * 120 | 0})`;
  const line = (x, y, a, l, w, col) => both((g, m) => { g.strokeStyle = m ? '#fff' : col; g.lineWidth = m ? w : w + 3; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke(); });
  // galho de pinheiro: base embaixo, agulhas finas
  line(256, 508, -1.5708, 470, 13, rgb(.28, 0, 0));
  const twig = (x, y, a, len) => { line(x, y, a, len, 6, rgb(.34, 0, 0)); for (let t = .03; t < 1; t += .045) for (const k of [-1, 1]) line(x + Math.cos(a) * len * t, y + Math.sin(a) * len * t, a + k * (.62 + R() * .35), 50 * (1.1 - t * .55), 4.6, rgb(.35 + R() * .55, Math.cos(a) * .4, k * .5)); };
  for (let y = 484; y > 56; y -= 27) { const l = 36 + 184 * Math.pow((y - 16) / 492, .75) * (.8 + R() * .3); twig(256, y, -.62 + R() * .15, l); twig(256, y, -2.52 - R() * .15, l); }
  // dois ramos de folha larga: cada folha tem duas metades, nervura e tom próprios
  for (const ox of [S, 2 * S]) {
    for (const g of [A, D]) { g.save(); g.beginPath(); g.rect(ox + 3, 3, S - 6, S - 6); g.clip(); }
    const cx = ox + 256, st = []; for (let i = 0; i < 9; i++) { const a = i / 9 * 6.283 + R() * .5, l = 110 + R() * 100; line(cx, 256, a, l, 5, rgb(.25, 0, 0)); for (let t = .25; t <= 1.02; t += .13) for (const k of [-1, 1]) st.push([cx + Math.cos(a) * l * t, 256 + Math.sin(a) * l * t, a + k * (.55 + R() * .6)]); }
    st.sort(() => R() - .5); st.forEach(([x, y, a], i) => { const L = 44 + R() * 26, w = L * (.27 + R() * .09), lum = mix(.32, .95, i / st.length) * (.8 + R() * .3), tx = (R() - .5) * .9, ty = (R() - .5) * .9;
      both((g, m) => { g.save(); g.translate(x, y); g.rotate(a); for (const s of [-1, 1]) { g.fillStyle = g.strokeStyle = m ? '#fff' : rgb(Math.min(1, lum * (s > 0 ? 1 : .84)), clamp(tx - Math.sin(a) * s * .35, -1, 1), clamp(ty + Math.cos(a) * s * .35, -1, 1)); g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(L * .3, w * 1.25 * s, L * .75, w * s, L, 0); g.closePath(); g.fill(); if (!m) { g.lineWidth = 1.5; g.stroke(); } } if (!m) { g.strokeStyle = rgb(Math.min(1, lum * 1.3), tx, ty); g.lineWidth = 2.2; g.beginPath(); g.moveTo(0, 0); g.lineTo(L * .92, 0); g.stroke(); } g.restore(); }); });
    for (const g of [A, D]) g.restore();
  }
  const a = A.getImageData(0, 0, W, S).data, d = D.getImageData(0, 0, W, S).data, o = new Uint8Array(W * S * 4); for (let y = 0; y < S; y++) for (let x = 0; x < W; x++) { const i = ((S - 1 - y) * W + x) * 4, k = (y * W + x) * 4; o[k] = d[i]; o[k + 1] = d[i + 1]; o[k + 2] = d[i + 2]; o[k + 3] = a[i + 3]; }
  const t = new T.DataTexture(o, W, S, T.RGBAFormat); t.generateMipmaps = true; t.minFilter = T.LinearMipmapLinearFilter; t.magFilter = T.LinearFilter; t.anisotropy = 4; t.needsUpdate = true; return t;
}
