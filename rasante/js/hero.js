import * as T from '../vendor/three.module.min.js';
import { M, make, sweep, spline, skin, smin, smax, ell, cap, rng, sstep, clamp01, mix, noise3 } from './sculpt.js';

// O que a pessoa vê de perto o tempo todo: a mão, as ferramentas e o porco.
const ball = (r, w = 14, h = 10) => new T.SphereGeometry(r, w, h);

// ---------- ferramentas: cabo em pé (y), mão em y = 0, cabeça no alto, corte para -z
const HAFT = { color: 0x8a5f38, ro: .62, kind: 10 }, CORD = { color: 0x6a4a30, ro: .88, kind: 6 };
// curva ergonômica: barriga à frente da mão, volta para trás no pé
const bend = y => -.013 * Math.sin(9 * y) * sstep(.42, .3, y);
function haft(S, top = .5, bot = -.115) {
  S.add(sweep(t => { const y = mix(bot, top, t); return [.0015 * Math.sin(y * 21), y, bend(y)]; }, (t, a) => { const y = mix(bot, top, t), knob = Math.exp(-Math.pow((y - bot - .012) / .02, 2)) * .38, k = (1 + knob - .1 * sstep(.05, .3, y)) * (1 + (noise3(Math.cos(a) * 1.4 + 3, y * 16, Math.sin(a) * 1.4) - .5) * .1 + .16 * Math.exp(-(Math.pow((y - .225) / .012, 2) + Math.pow(Math.sin((a - 1.1) / 2) / .3, 2)))); return [.0205 * k, .0152 * k]; }, 44, 16, { round: true }),
    { ...HAFT, paint: (x, y) => ({ ao: 1 - .5 * sstep(.075, .04, Math.abs(y)), ro: mix(.62, .4, sstep(.16, .05, Math.abs(y))), tint: 1 - .25 * sstep(.1, .03, Math.abs(y)) }) });
}
// amarração de couro cru: voltas que se cruzam sobre a cabeça da ferramenta
function lash(S, y0, rx, rz, amp, turns = 5, z0 = 0, seed = 4) {
  const R = rng(seed), pts = []; for (let i = 0; i <= turns * 14; i++) { const a = i / 14 * 6.2832, c = Math.cos(a), s = Math.sin(a), q = Math.pow(Math.pow(Math.abs(c), 2.6) + Math.pow(Math.abs(s), 2.6), -1 / 2.6), g = 1 + (R() - .5) * .05; pts.push([c * q * rx * g, y0 + amp * Math.sin(a * .5 + (i / 14 | 0) * .35) + (R() - .5) * .002, z0 + s * q * rz * g]); }
  S.add(sweep(spline(pts), (t, a) => .0042 * (1 + .18 * Math.cos(a * 2)), turns * 26, 7, { round: true, flip: [0, 1, 0] }), { ...CORD, ao: .82 });
}
const scars = (seed, n, box, T0, r0, r1, dep) => { const R = rng(seed), L = []; for (let i = 0; i < n; i++) { const y = mix(box[0], box[1], R()), z = mix(box[2], box[3], R()), r = mix(r0, r1, R()), s = i & 1 ? 1 : -1; L.push([s * (T0(y, z) + r - dep * (.5 + R())), y, z, r]); } return L; };
const grain = (d, x, y, z, k) => (d > .008 || d < -.008 ? d : d + (noise3(x * 90, y * 90, z * 90) - .5) * k);
const chip = (d, L, x, y, z, k) => { if (d > .014 || d < -.014) return d; for (const [a, b, c, r] of L) { const e = Math.hypot(x - a, y - b, z - c); if (e < r + .02) d = smax(d, r - e, k); } return d; };
// cor e brilho da cabeça: fio polido, miolo gasto
const face = (k, edge) => (x, y, z) => { const e = edge(x, y, z), n = noise3(x * 60, y * 60, z * 60); return k === 2 ? { color: 0x9aa0a8, kind: 8, me: .92, ro: mix(.44, .2, e), tint: mix(.55 + n * .25, 1.15, e) } : k === 1 ? { color: 0x6e6c6c, kind: 9, me: .06, ro: mix(.52, .3, e), tint: mix(.72 + n * .4, 1.3, e) } : { color: 0xa87b48, kind: 10, me: 0, ro: .6, tint: mix(.8, 1.12, e) }; };
const tool = {
  machado: k => make(S => {
    haft(S, .505); const yc = .447, TH = (y, z) => k === 2 ? (z > -.095 ? mix(.0115, .019, sstep(-.09, .0, z)) : mix(.0012, .0115, clamp01((z + .152) / .057))) : .0025 + (k ? .0245 : .023) * Math.pow(clamp01((z + .152) / .16), .78), L = k === 1 ? scars(11, 34, [.35, .55, -.15, .03], TH, .016, .036, .0045) : k === 2 ? scars(5, 12, [.4, .5, -.09, .02], TH, .05, .07, .0009) : [];
    const f = (x, y, z) => { const v = y - yc + (z < 0 ? z * .1 : 0), u = clamp01((-.012 - z) / .13), H = (k === 2 ? .036 : .046) + (k === 2 ? .068 : .044) * Math.pow(u, 1.5); let d = smax(Math.abs(x) - TH(y, z), Math.abs(v) - H, .014); d = smax(d, -.150 + v * v * 2.2 - z, .006); d = smax(d, z - .042, .018); if (k === 2) d = smin(d, smax(Math.hypot(x, z - .008) - .029, Math.abs(v) - .036, .008), .012); d = chip(d, L, x, y, z, .0016); return grain(d * .8, x, y, z, (k === 1 ? .0011 : .0005)); };
    S.add(skin(f, [-.036, .325, -.164], [.036, .575, .056], k === 2 ? .0052 : .0048, { reach: .016 }), { paint: face(k, (x, y, z) => sstep(-.098, -.128, z - (y - yc) * (y - yc) * 1.4)) });
    if (k < 2) lash(S, yc, .031, .032, .05, 6, .006); else S.add(sweep(t => [mix(-.006, .006, t), .512, .004], () => .006, 2, 8, { round: true }), { color: 0x5a3b22, ro: .8, kind: 10 }); // cunha
  }),
  picareta: k => make(S => {
    haft(S, .505); const c = z => .482 - z * z * 1.25, q = z => Math.pow(clamp01(1 - Math.abs(z) / .252), .62), TH = (y, z) => .005 + .021 * q(z), L = k === 1 ? scars(23, 40, [.4, .5, -.23, .23], TH, .014, .03, .004) : [];
    const f = (x, y, z) => { const rx = .003 + .022 * q(z), ry = .004 + .028 * q(z), a = x / rx, b = (y - c(z)) / ry, r = Math.pow(Math.pow(Math.abs(a), 2.5) + Math.pow(Math.abs(b), 2.5), .4); let d = (r - 1) * Math.min(rx, ry); d = smax(d, Math.abs(z) - .246, .008); if (k === 2) d = smin(d, smax(Math.hypot(x, z) - .029, Math.abs(y - .477) - .036, .008), .012); d = chip(d, L, x, y, z, .0016); return grain(d * .75, x, y, z, (k === 1 ? .0011 : .0005)); };
    S.add(skin(f, [-.036, .37, -.262], [.036, .535, .262], .0056, { reach: .016 }), { paint: face(k, (x, y, z) => sstep(.15, .225, Math.abs(z))) }); if (k < 2) lash(S, .475, .031, .034, .044, 6);
  }),
  espada: k => make(S => {
    S.add(sweep(t => [0, mix(-.085, .055, t), 0], (t, a) => { const y = t * .14, r = 1 + .1 * Math.abs(Math.sin(y * 175 + a * .5)) + .12 * Math.sin(t * 3.14); return [.0175 * r, .0135 * r]; }, 64, 12), { color: 0x4a2f1e, ro: .8, kind: 6, paint: (x, y) => ({ ao: .55 + .45 * sstep(.04, .055, Math.abs(y)) }) });
    S.add(ball(.024, 18, 12), { ...(k === 2 ? { color: 0x8d8f94, me: .85, ro: .35, kind: 8 } : HAFT), m: M(0, -.1, 0, 0, 0, 0, .85, .95, 1) });
    S.add(sweep(spline([[0, .078, -.088], [0, .064, -.05], [0, .061, 0], [0, .064, .05], [0, .078, .088]]), t => { const e = Math.abs(t - .5) * 2, r = mix(.0145, .009, e) * (1 + .45 * Math.exp(-Math.pow((e - 1) / .13, 2))); return [r * .9, r]; }, 26, 12, { round: true, flip: [1, 0, 0] }), k === 2 ? { color: 0x8d8f94, me: .85, ro: .35, kind: 8 } : HAFT);
    const w = y => mix(.034, .023, sstep(.08, .52, y)) * Math.pow(clamp01((.645 - y) / .14), .6), L = k === 1 ? scars(31, 60, [.08, .6, -.034, .034], () => .009, .012, .026, .0032) : [];
    const f = (x, y, z) => { const W = Math.max(.0015, w(y)), t = k ? .0095 : .012, a = Math.abs(x) / t, b = Math.abs(z) / W; let d = (Math.pow(Math.pow(a, 1.25) + Math.pow(b, 1.25), .8) - 1) * t * .8; if (k === 2) d = smax(d, .006 - Math.hypot(x - Math.sign(x) * .0115, z * .8) - sstep(.4, .5, y) * .01, .002); d = smax(d, .062 - y, .004); d = smax(d, y - .64, .003); return grain(chip(d, L, x, y, z, .0012) * .8, x, y, z, k === 1 ? .0004 : .0002); };
    S.add(skin(f, [-.016, .054, -.042], [.016, .652, .042], .0046, { reach: .01 }), { paint: face(k, (x, y, z) => sstep(.55, .85, Math.abs(z) / Math.max(.002, w(y)))) });
  }),
  pa: k => make(S => {
    haft(S, .56); const W = y => .082 * Math.pow(clamp01((.765 - y) / .12), .5), L = k === 1 ? scars(41, 34, [.5, .75, -.03, .03], () => .012, .014, .03, .003).map(([a, b, c, r]) => [c * 2.4, b, a, r]) : [];
    const f = (x, y, z) => { const dish = x * x * 3.4 - .02 + Math.pow(clamp01((y - .5) / .27), 2) * .02, t = k ? .0055 : .008; let d = smax(Math.abs(z - dish) - t, Math.abs(x) - Math.max(.004, W(y)), .009); d = smax(d, .5 - y + x * x * 2, .012); d = smax(d, y - .765, .006); d = smin(d, cap(x, y, z, [0, .43, 0], [0, .62, -.012], .022, .009), .016); return chip(d, L, x, y, z, .0014) * .8; };
    S.add(skin(f, [-.094, .4, -.046], [.094, .775, .036], .006, { reach: .014 }), { paint: face(k, (x, y) => sstep(.67, .74, y + Math.abs(x) * .4)) }); if (k < 2) lash(S, .462, .025, .026, .02, 4);
  }),
};
export function buildTools() { const g = {}; for (const k in tool) for (let i = 0; i < 3; i++) g[k + (i + 1)] = tool[k](i); return g; }

// ---------- mão direita fechada no cabo (origem = palma, cabo em y) e manga com dobras
// style: normal (camisa), quente (casaco de couro com pelo) ou leve (braço nu)
export function buildHand(style = 'normal') {
  const FY = [.036, .0125, -.011, -.0335], fr = [.0112, .0118, .0112, .0096], bones = FY.map((y, i) => { const s = [1, 1.05, 1.02, .93][i], r = fr[i]; return { r, p: [[.043 * s, y, .024], [.0365 * s, y - .001, -.012], [.007, y - .003, -.0335 * s], [-.0265, y - .004, -.0165], [-.0265, y - .004, -.0005]] }; });
  const wr = [.02, -.036, .093], el = [.052, -.17, .36], TH = [[.012, -.012, .066], [-.013, .024, .044], [-.0315, .0385, .012], [-.0265, .0425, -.0165]];
  const f = (x, y, z) => {
    let palm = 1; for (let i = 0; i < 4; i++) palm = smin(palm, cap(x, y, z, bones[i].p[0], [wr[0] + .006 - i * .003, wr[1] + .010 - i * .008, wr[2] - .008], .0132, .0145), .012); // metacarpos
    palm = smin(palm, cap(x, y, z, TH[0], TH[1], .0175, .0135), .016); palm = smin(palm, cap(x, y, z, wr, el, .0265, .042), .022); // base do polegar e punho
    let d = palm; for (const { r, p } of bones) { let q = cap(x, y, z, p[0], p[1], r * 1.08, r); q = smin(q, cap(x, y, z, p[1], p[2], r * 1.02, r * .95), .005); q = smin(q, cap(x, y, z, p[2], p[3], r * .95, r * .86), .004); q = smin(q, cap(x, y, z, p[3], p[4], r * .86, r * .72), .004); q = smin(q, Math.hypot(x - p[0][0] - .003, y - p[0][1], z - p[0][2] + .002) - r * .95, .008); d = smin(d, q, .0035); }
    let t = cap(x, y, z, TH[1], TH[2], .0132, .0118); t = smin(t, cap(x, y, z, TH[2], TH[3], .0122, .0098), .004); return smin(d, t, .006);
  };
  const nails = [...bones.map(b => [b.p[4][0] - b.r * .72, b.p[4][1], b.p[4][2] - .004, b.r * .62]), [TH[3][0] - .0085, TH[3][1] + .004, TH[3][2] + .004, .0075]];
  const knuck = [...bones.flatMap(b => [b.p[0], b.p[1], b.p[2]]), TH[1], TH[2]];
  return make(S => {
    S.add(skin(f, [-.052, -.115, -.05], [.075, .064, .185], .0047, { occ: (x, y, z) => Math.hypot(x, z) - .017, reach: .015 }), { color: 0xa8714f, ro: .55, kind: 5, paint: (x, y, z) => { let k = 0, n = 0; for (const p of knuck) k = Math.max(k, 1 - Math.hypot(x - p[0], y - p[1], z - p[2]) / .019); for (const p of nails) n = Math.max(n, sstep(p[3] * 1.05, p[3] * .8, Math.hypot(x - p[0], (y - p[1]) * 1.05, z - p[2]))); return n > .5 ? { color: 0xd3a088, ro: .28, kind: 0 } : { color: k > .15 ? 0xa5674a : 0xa8714f, tint: 1 - .12 * noise3(x * 70, y * 70, z * 70) }; } });
    if (style === 'leve') { S.add(sweep(t => [mix(wr[0] + .012, .128, t), mix(wr[1] - .05, -.46, t), mix(.165, .98, t)], (t, a) => mix(.0325, .07, Math.pow(t, .7)) * (1 + .04 * Math.sin(a * 2 + t * 4)) * (1 + .12 * Math.exp(-Math.pow((t - .3) / .16, 2))), 40, 24, { flip: [1, 0, 0] }), { color: 0xa8714f, ro: .55, kind: 5, paint: (x, y, z) => ({ tint: 1 - .12 * noise3(x * 70, y * 70, z * 70) }) }); return; }
    const warm = style === 'quente', fat = warm ? 1.2 : 1; if (warm) S.add(sweep(t => [.0215 + .006 * t, -.0475 - .016 * t, .098 + t * .05], (t, a) => (.062 + .010 * Math.sin(t * 3.14)) * (1 + .12 * noise3(Math.cos(a) * 9, t * 9, Math.sin(a) * 9)), 14, 44, { round: true, flip: [1, 0, 0] }), { color: 0xd9c7a4, ro: .95, kind: 6, paint: (x, y, z) => ({ tint: .62 + .6 * noise3(x * 160, y * 160, z * 90) }) });
    // manga: tecido grosso, com barra virada no punho e dobras que se acumulam perto dela
    const A = [.0215, -.0475, .112], B = [.128, -.46, .98], R = rng(9), folds = [...Array(17)].map((_, i) => ({ t: .03 + Math.pow(i / 17, 1.35) * .8 + R() * .012, a: R() * 6.28, w: .008 + i * .0012, h: .0085 + R() * .006, b: .012 + R() * .02 }));
    const relief = (t, a) => { let s = 0; for (const f of folds) { const q = (t - f.t - f.b * Math.cos(a - f.a)) / f.w; if (q * q < 9) s += f.h * Math.exp(-q * q) * (.45 + .55 * Math.cos(a - f.a - .6)); } return s + .003 * Math.sin(a * 3 + t * 30); };
    S.add(sweep(t => [mix(A[0], B[0], t), mix(A[1], B[1], t) - Math.sin(t * 3) * .012, mix(A[2], B[2], t)], (t, a) => fat * mix(.0385, .088, Math.pow(t, .8)) + (t < .034 ? .0046 * Math.sqrt(Math.max(0, 1 - Math.pow((t - .017) / .0172, 2))) + .0015 : relief(t, a)), 110, 30, { flip: [1, 0, 0] }), { color: warm ? 0x6b4226 : 0xa24a2a, ro: warm ? .7 : .92, kind: warm ? 7 : 6, paint: (x, y, z, nx, ny, nz, i) => { const row = i / 31 | 0, t = row / 110, a = (i % 31) / 30 * 6.2832; return { ao: t < .034 ? .9 : clamp01(.42 + relief(t, a) * 58) * mix(.75, 1, sstep(.034, .06, t)), tint: t < .034 ? .82 : 1 }; } });
    S.add(sweep(t => [mix(A[0], A[0] - .002, t), mix(A[1], A[1] - .004, t), A[2] + t * .014], t => mix(.0385, .03, t), 3, 24, { flip: [1, 0, 0] }), { color: 0x4a1f12, ro: .95, kind: 6, ao: .35 }); // boca da manga
  });
}

// ---------- porco (frente = -z). osso = inteiro (0 corpo, 1 a 4 pernas, 5 cabeça, 6 orelhas, 7 rabo) + peso na parte quebrada
export function buildPig(fine = true) {
  const LG = [[.142, -.30], [.150, .41]];
  const body = (x, y, z) => { let d = ell(x, y, z, 0, .575, .1, .262, .256, .5); d = smin(d, ell(x, y, z, 0, .59, -.24, .22, .235, .27), .12); d = smin(d, ell(x, y, z, 0, .605, .38, .23, .235, .26), .1); return smin(d, cap(x, y, z, [0, .63, -.3], [0, .645, -.5], .205, .155), .1); };
  const head = (x, y, z) => { // x já é o módulo: a cabeça é espelhada
    let d = ell(x, y, z, 0, .65, -.53, .15, .152, .18); d = smin(d, cap(x, y, z, [0, .607, -.62], [0, .56, -.835], .102, .069), .075); d = smin(d, ell(x, y, z, .083, .55, -.5, .072, .08, .12), .06); d = smin(d, ell(x, y, z, .082, .712, -.575, .046, .03, .062), .035); d = smin(d, cap(x, y, z, [0, .535, -.62], [0, .503, -.79], .06, .038), .03); // focinho, bochecha, sobrancelha, queixo
    d = smin(d, ell(x, y, z, 0, .556, -.868, .083, .073, .021), .011); d = smax(d, -ell(x, y, z, .031, .56, -.893, .0135, .019, .02), .008); d = smax(d, -cap(x, y, z, [.02, .507, -.86], [.082, .533, -.665], .0065, .004), .01); // disco, narina e boca
    d = smax(d, -(Math.hypot(x - .137, y - .674, z + .612) - .021), .016); for (let i = 0; i < 3; i++) d = smax(d, -cap(x, y, z, [0, .662 - i * .017, -.745 - i * .03], [.055, .648 - i * .017, -.725 - i * .03], .0045, .002), .012); return d; // órbita e rugas
  };
  const leg = (x, y, z, bk) => { const [X] = LG[bk]; let d;
    if (bk) { d = ell(x, y, z, X - .005, .5, .39, .105, .2, .165); d = smin(d, cap(x, y, z, [X, .39, .42], [X, .245, .462], .083, .047), .06); d = smin(d, cap(x, y, z, [X, .245, .462], [X, .1, .425], .044, .037), .03); }
    else { d = ell(x, y, z, X - .012, .5, -.285, .092, .17, .125); d = smin(d, cap(x, y, z, [X, .41, -.3], [X, .265, -.285], .075, .047), .05); d = smin(d, cap(x, y, z, [X, .265, -.285], [X, .1, -.3], .046, .037), .03); }
    const hz = bk ? .415 : -.312; d = smin(d, cap(x, y, z, [X - .016, .082, hz + .004], [X - .02, .026, hz - .012], .029, .026), .014); d = smin(d, cap(x, y, z, [X + .016, .082, hz + .004], [X + .02, .026, hz - .012], .029, .026), .014); d = smin(d, Math.hypot(x - X, y - .108, z - hz - .043) - .015, .012); return smax(d, -y + .002, .008); };
  const f = (x, y, z) => { x = Math.sqrt(x * x + 1e-6); let d = body(x, y, z); if (z < -.28) d = smin(d, head(x, y, z), .07); return z < .06 ? smin(d, leg(x, y, z, 0), .055) : smin(d, leg(x, y, z, 1), .055); };
  const eye = z => { let x = .2; for (let i = 0; i < 24; i++) x -= f(x, .674, z) * .7; return x; }, hide = { color: 0xbf8f84, ro: .68, kind: 7 };
  return make(S => {
    S.add(skin(f, [-.32, -.03, -.92], [.32, .9, .7], fine ? .031 : .05, { reach: .16 }), { ...hide, paint: (x, y, z, nx, ny) => {
      const X = Math.abs(x), bk = z > .06 ? 1 : 0, w = sstep(.58, .38, y) * clamp01(.5 + (body(X, y, z) - leg(X, y, z, bk)) / .07), hw = sstep(-.3, -.47, z) * (1 - w), hoof = sstep(.066, .052, y), sn = sstep(-.845, -.868, z), nos = z < -.86 ? sstep(.021, .012, Math.hypot(X - .031, y - .56)) : 0, mouth = z < -.6 ? sstep(.012, .004, cap(X, y, z, [.02, .507, -.86], [.082, .533, -.665], .0065, .004)) : 0, n = noise3(x * 9, y * 9, z * 9);
      const c = new T.Color(0xbf8f84).lerp(new T.Color(0xa85f55), Math.max(sn * .8, .25 * sstep(.5, .36, y))).lerp(new T.Color(0x6e4b3c), .5 * sstep(.3, .1, y) + .15 * n).lerp(new T.Color(0x2b1e19), Math.max(hoof, nos, mouth * .8));
      return { color: c, ro: hoof > .5 ? .5 : sn > .5 ? .38 : .68, kind: hoof > .5 ? 0 : 7, bone: w > .03 ? (bk ? (x < 0 ? 3 : 4) : x < 0 ? 1 : 2) + Math.min(.98, w) : hw > .01 ? 5 + Math.min(.98, hw) : 0 }; } });
    const ex = eye(-.612), ear = skin((x, y, z) => { const b = z + y * y * 4.2 - x * x * 2.2, wd = .064 * Math.pow(clamp01(1 - Math.pow(Math.max(0, y) / .15, 1.7)), .55) + .001; let d = Math.max(Math.abs(b) - .0062, Math.abs(x) - wd); d = smax(d, y - .148, .004); return smax(d, -y - .02, .004) * .7; }, [-.075, -.03, -.11], [.075, .156, .03], fine ? .0105 : .016, { reach: .03 });
    for (const k of [-1, 1]) {
      S.add(ball(.0215, fine ? 18 : 7, fine ? 14 : 5), { color: 0x1a0f0a, ro: .05, bone: 5.98, m: M(k * (ex + .002), .674, -.612) });
      for (const [dy, r] of fine ? [[.0155, .5], [-.0165, -.35]] : []) S.add(sweep(spline([[k * (ex - .006), .674 + dy * .2, -.638], [k * (ex + .0125), .674 + dy, -.622], [k * (ex + .0145), .674 + dy, -.602], [k * (ex + .003), .674 + dy * .2, -.585]]), t => .0068 * Math.sin(.35 + t * 2.44) * (r > 0 ? 1.25 : 1), 12, 9, { round: true, flip: [0, 1, 0] }), { color: 0x94604f, ro: .6, kind: 7, bone: 5.98 }); // pálpebras
      S.add(ear.clone(), { color: 0xb5705f, ro: .6, kind: 11, bone: 6.98, m: M(k * .098, .758, -.462, -.28, k * -.42, k * -.52, 1.12, 1.18, 1.12), paint: (x, y) => ({ color: y > .1 ? 0x9c5e50 : 0xb5705f }) });
    }
    S.add(sweep(t => [Math.sin(t * 11) * .034 * Math.min(1, t * 3), .69 + Math.cos(t * 11) * .032 * Math.min(1, t * 3) + t * .015, .6 + t * .13], t => mix(.017, .006, t), fine ? 46 : 20, fine ? 8 : 4, { round: true, flip: [1, 0, 0] }), { color: 0xb07463, ro: .62, kind: 7, bone: 7.98 });
  });
}
