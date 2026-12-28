// O mundo em funções puras: a mesma conta decide a malha do terreno, a física e onde nasce cada árvore.
// s = distância percorrida em metros (z do mundo = -s); u = afastamento lateral do eixo da pista.
// Cada percurso é só uma lista de dados: curvas, lagos, desvios (forks) e saltos de montanha a montanha (gaps).
export const TRACKS = [
  { id: 'terra', name: 'Terra à neve', len: 8000, snow: [2500, 4600], day: 0, curve: [[58, .0021, 0], [26, .0057, 2], [7, .0131, .7]],
    lakes: [[1180, 215, 1], [3600, 220, -1], [5130, 235, 1]], forks: [[1610, 560, 1], [4060, 540, -1], [6560, 600, 1]], gaps: [[2680, 150, 48], [6010, 160, 56]] },
  { id: 'cumes', name: 'Dois picos', len: 7400, snow: [1900, 3900], day: 1500, curve: [[70, .0018, 1], [20, .0063, .4], [6, .0142, 2]],
    lakes: [[2770, 230, 1], [5290, 235, -1]], forks: [[1800, 540, -1], [3185, 580, 1]], gaps: [[1050, 165, 62], [4280, 175, 72], [6250, 170, 66]] },
  { id: 'garganta', name: 'Garganta', len: 7800, snow: [3100, 5200], day: 3400, curve: [[48, .0026, 2], [30, .0066, 1], [9, .0137, 0]],
    lakes: [[1950, 210, -1], [5660, 240, 1]], forks: [[620, 640, 1], [2480, 640, -1], [4400, 660, 1], [6300, 680, -1]], gaps: [[3720, 150, 50]] },
];
// cenário da abertura e da demonstração dos 12 efeitos, sem desvios nem saltos
export const DEMO = { id: 'demo', name: '', len: 8000, snow: [2400, 4600], day: 0, curve: TRACKS[0].curve, lakes: [[1180, 215, 1], [3600, 220, -1], [5130, 235, 1]], forks: [], gaps: [] };
export let TR = TRACKS[0];
export const ROAD = 9;

export const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const mix = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

export function hash(x, y = 0) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export function noise(x, y) {
  const i = Math.floor(x), j = Math.floor(y);
  let f = x - i, g = y - j;
  f = f * f * (3 - 2 * f); g = g * g * (3 - 2 * g);
  const a = hash(i, j), b = hash(i + 1, j), c = hash(i, j + 1), d = hash(i + 1, j + 1);
  return a + (b - a) * f + (c - a) * g + (a - b - c + d) * f * g;
}
export const fbm = (x, y) => noise(x, y) * .53 + noise(x * 2.03 + 7, y * 2.03) * .27 + noise(x * 4.1, y * 4.1 + 3) * .13 + noise(x * 8.3 + 1, y * 8.3) * .07;

export function roadX(s) {
  if (s < 60) return 0;
  let x = 0; for (const [a, f, p] of TR.curve) x += a * Math.sin(s * f + p);
  return smooth(60, 460, s) * x;
}
export const roadSlope = s => (roadX(s + 2) - roadX(s - 2)) / 4;
export const roadCurve = s => (roadX(s + 6) - 2 * roadX(s) + roadX(s - 6)) / 36;

export const biome = s => smooth(TR.snow[0], TR.snow[1], s);
export const frozen = s => s > mix(TR.snow[0], TR.snow[1], .45);
export const timeOfDay = s => clamp((Math.max(s, 0) + TR.day) / 9500, 0, 1.25);

// Depois da chegada o percurso continua sem fim: cada trecho de 2600 m repete lago, desvio e salto em ordem sorteada
const WIDE = 1.75;
const far = (kind, s) => {
  const base = TR.len + 300, k = Math.floor((s - base) / 2600); if (k < 0) return null;
  const o = base + k * 2600, sd = hash(k, 5) < .5 ? -1 : 1;
  return kind === 'lake' ? [o + 450, 230, sd] : kind === 'fork' ? [o + 950, 600, -sd] : [o + 2070, 150 + 25 * hash(k, 6), 50 + 25 * hash(k, 7)];
};
const NOLAKE = [-1e6, 1, 1];
export function nearestLake(s) {
  let best = far('lake', s) || NOLAKE, d = Math.abs(s - best[0]);
  for (const l of TR.lakes) { const e = Math.abs(s - l[0]); if (e < d) { d = e; best = l; } }
  return best;
}
export function lakeMask(s, u) {
  const l = nearestLake(s), a = (s - l[0]) / l[1];
  if (a > 1.3 || a < -1.3) return 0;
  const b = (u - l[2] * 62) / 135;
  return 1 - smooth(.6, 1.02, a * a + b * b + (noise(u * .035, s * .03) - .5) * .22);
}
const lakeZone = s => { const l = nearestLake(s); return 1 - smooth(1, WIDE, Math.abs(s - l[0]) / l[1]); };

// DESVIOS: a pista se abre em duas. O lado `hi` sobe a serra e termina em degrau; o outro passa pelo túnel.
export const FW = 24, FH = 15;
export function forkAt(s, pad = 0) {
  for (const f of TR.forks) if (s > f[0] - pad && s < f[0] + f[1] + pad) return f;
  const f = far('fork', s + pad); return f && s > f[0] - pad && s < f[0] + f[1] + pad ? f : null;
}
const openW = (f, s) => FW * smooth(f[0], f[0] + 175, s) * (1 - smooth(f[0] + f[1] - 165, f[0] + f[1], s));
export const forkW = s => { const f = forkAt(s); return f ? openW(f, s) : 0; };
export const tunnelOf = f => ({ a: f[0] + 205, b: f[0] + f[1] - 185, side: -f[2] });
// distância até o eixo do ramal mais próximo, com sinal
export const rel = (s, u) => { const w = forkW(s); return w ? u - Math.sign(u || 1) * w : u; };

// SALTOS: [borda da rampa, vão, altura]
export const KICK = 48;
export function gapAt(s, before = 420, after = 380) {
  for (const g of TR.gaps) if (s > g[0] - before && s < g[0] + g[1] + after) return g;
  for (const q of [s, s + before]) { const g = far('gap', q); if (g && s > g[0] - before && s < g[0] + g[1] + after) return g; }
  return null;
}
export const overGap = s => { const g = gapAt(s, 0, 0); return !!g; };

// Rampas naturais menores: dunas de terra, depois montes de neve
const busy = s => lakeZone(s) > .02 || forkAt(s, 60) || gapAt(s);
const jumpAt = k => 560 + k * 610 + (hash(k, 77) - .5) * 220;
export function jump(s) {
  const k = Math.round((s - 560) / 610);
  let h = 0;
  for (let i = Math.max(0, k - 1); i <= k + 1; i++) {
    const c = jumpAt(i), d = s - c;
    if (d > -48 && d < 16 && !busy(c)) h = Math.max(h, 2.9 * (d < 0 ? Math.pow(1 + d / 48, 1.7) : 1 - smooth(0, 16, d)));
  }
  return h;
}

// Tudo o que só depende de s sai daqui uma vez por linha da malha
let mS = NaN, mR = null;
export function row(s) {
  if (s === mS) return mR;
  const lz = lakeZone(s), g = gapAt(s), f = forkAt(s);
  let y = mix(7 + 3.6 * Math.sin(s * .0063 + .5) + 2 * Math.sin(s * .0151) + .35 * Math.sin(s * .047), .75, lz), m = 0, gd = -1;
  if (g) {
    const d = s - g[0], up = smooth(-400, -60, d), dn = 1 - smooth(g[1] + 40, g[1] + 370, d);
    m = Math.min(up, dn); y = mix(y, 9, m) + g[2] * m - (d > 0 ? 7 * m : 0);
    if (d > -KICK && d <= 0) y += (d + KICK) ** 2 / (2 * KICK) * .33;
    if (d > 0 && d < g[1]) gd = d;
  }
  mR = { x: roadX(s), y: y + jump(s), lz, b: biome(s), g, m, gd, f, w: f ? openW(f, s) : 0, hi: f ? FH * smooth(f[0] + 70, f[0] + 290, s) * (1 - smooth(f[0] + f[1] - 178, f[0] + f[1] - 128, s)) : 0 };
  mS = s; return mR;
}
export function heightAt(s, u, r = row(s)) {
  const x = r.x + u, z = -s, a = r.w ? Math.abs(Math.abs(u) - r.w) : Math.abs(u);
  let h = r.y;
  if (r.f) { h += r.hi * smooth(-9, 9, u * r.f[2]); if (Math.abs(u) < r.w) h += 7 * smooth(9, 20, a) * smooth(8, 22, r.w); }
  if (a > 8) {
    const soft = u > 0 ? .55 : 1; // o lado do sol fica mais baixo para a luz entrar
    h += smooth(9, 16.5, a) * (1.2 + 1.3 * noise(x * .06, z * .06)) * (1 - r.lz * .5) * (1 - r.m * .5);
    const f = smooth(17, 130, a);
    if (f > 0) {
      const k = 1 - .82 * r.m;
      h += f * (4 + 34 * fbm(x * .008, z * .008)) * (1 - .7 * r.lz) * soft * k;
      const m = smooth(.56, .68, noise(x * .0062 + 9, z * .0062)) * smooth(55, 105, a);
      if (m > 0) h += m * (24 + 14 * noise(x * .03, z * .03)) * (1 - .55 * r.b) * (1 - r.lz) * soft * k;
      if (r.m > 0) h -= r.g[2] * r.m * .86 * smooth(15, 105, a + (noise(x * .02, z * .02) - .5) * 24); // a crista cai dos dois lados
    }
  } else h += (noise(x * .22, z * .13) - .5) * .16;
  if (r.gd >= 0) { // o abismo, com um rio no fundo
    const j = a > 11 ? (noise(u * .05, 3.3) - .5) * 26 * smooth(11, 40, a) : 0, d = r.gd + j;
    const k = Math.min(smooth(0, 13, d), 1 - smooth(r.g[1] - 15, r.g[1], r.gd - j));
    if (k > 0) h = mix(h, -3 + 11 * smooth(.42, .8, fbm(x * .02, z * .02)) * smooth(0, 30, a), k);
  } else { const lm = r.lz > 0 ? lakeMask(s, u) : 0; if (lm > 0) h = mix(h, -2.6, lm); else h = Math.max(h, .3); }
  return h;
}
export const groundAt = (s, u) => Math.max(heightAt(s, u), 0); // a água e o gelo sustentam o jet-ski

// O que há na pista: pedras, células de energia e faixas de turbo
export const SLOT = 95;
const cache = new Map();
export function slotItems(k) {
  if (k < 0) return [];
  let out = cache.get(k); if (out) return out; out = [];
  const s = 230 + k * SLOT, end = s + 50, r = hash(k, 11), W0 = forkW(s), W1 = forkW(end), nearGap = gapAt(s, 420, 330) || gapAt(end, 420, 330);
  const f = forkAt(s) || forkAt(end), sides = W0 > 17 && W1 > 17 ? [-1, 1] : f ? [] : [0];
  if (!nearGap) for (const sd of sides) {
    const q = k * 40 + (sd + 1) * 10, c = t => sd * forkW(t), high = f && sd === f[2], rr = f ? hash(k, 30 + sd) * (high ? .8 : 1) : r, narrow = f ? .75 : 1;
    const u = (hash(k, 12 + sd) - .5) * 12 * narrow;
    if (rr < (f ? .34 : .42)) {
      out.push({ t: 'rock', s, u: u + c(s), r: .9 + hash(k, 13) * .7, id: q });
      if (hash(k, 14) > .45) out.push({ t: 'rock', s: s + 27, u: c(s + 27) - u * .8 + (hash(k, 15) - .5) * 3, r: .8 + hash(k, 16) * .6, id: q + 1 });
    } else if (rr < .8) { const w = (hash(k, 17) - .5) * 5; for (let i = 0; i < 5; i++) out.push({ t: 'cell', s: s + i * 9, u: c(s + i * 9) + u * .8 + Math.sin(i * .8) * w, id: q + i }); }
    else out.push({ t: 'pad', s, u: c(s) + u * .7, id: q });
  }
  // cada salto tem três faixas de turbo na subida e um arco de células no ar
  const g = gapAt(s, 260, 260) || gapAt(s + SLOT, 260, 260);
  if (g) {
    for (const [i, d] of [[0, -205], [1, -105]]) { const p = g[0] + d; if (p >= s && p < s + SLOT) for (const j of [-1, 0, 1]) out.push({ t: 'pad', s: p, u: j * 5.4, id: k * 40 + 30 + i * 3 + j + 1 }); }
    const y0 = heightAt(g[0] - 1, 0) + .8; for (let i = 0; i < 9; i++) { const d = 10 + i * 16, p = g[0] + d; if (p >= s && p < s + SLOT) { const t = d / 80; out.push({ t: 'cell', s: p, u: Math.sin(i * .7) * 2, y: y0 + 25 * t - 8.5 * t * t, id: k * 40 + 20 + i }); } }
  }
  cache.set(k, out); if (cache.size > 90) cache.delete(cache.keys().next().value);
  return out;
}
export function itemsIn(a, b, out = []) { out.length = 0; for (let k = Math.max(0, Math.floor((a - 330) / SLOT)); k <= (b - 230) / SLOT; k++) for (const i of slotItems(k)) if (i.s >= a && i.s <= b) out.push(i); return out; }
export const itemY = i => i.y ?? (i.y = Math.max(heightAt(i.s, i.u), 0) + 1.25);

export const inTunnel = (s, u) => { const f = forkAt(s); if (!f || u * f[2] > 0) return false; const t = tunnelOf(f); return s > t.a - 2 && s < t.b + 2; };
export function setTrack(i) { TR = i === -1 ? DEMO : TRACKS[i] || TRACKS[0]; mS = NaN; cache.clear(); }
