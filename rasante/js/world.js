// O mundo em funções puras: a mesma conta decide a malha do terreno, a física e onde nasce cada árvore.
// s = distância percorrida em metros (z do mundo = -s); u = afastamento lateral do eixo da pista.
export const RACE = 8000;
export const SNOW_A = 2400, SNOW_B = 4600; // a neve começa em A e domina em B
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
  return smooth(60, 460, s) * (58 * Math.sin(s * .0021) + 26 * Math.sin(s * .0057 + 2) + 7 * Math.sin(s * .0131 + .7));
}
export const roadSlope = s => (roadX(s + 2) - roadX(s - 2)) / 4;
export const roadCurve = s => (roadX(s + 6) - 2 * roadX(s) + roadX(s - 6)) / 36;

export const biome = s => smooth(SNOW_A, SNOW_B, s);
export const timeOfDay = s => clamp(Math.max(s, 0) / 9500, 0, 1.25);

const LAKES = [[1180, 215, 1], [3180, 230, -1], [5520, 270, 1]];
export function lake(k) {
  if (k < 3) return LAKES[k];
  return [7900 + (k - 3) * 2300 + 700, 220 + 60 * hash(k, 5), k % 2 ? -1 : 1];
}
export function nearestLake(s) {
  let best = lake(0), d = 1e9;
  const k0 = s < 7500 ? 0 : 3 + Math.max(0, Math.round((s - 8600) / 2300) - 1);
  for (let k = k0; k < k0 + 4; k++) { const l = lake(k), e = Math.abs(s - l[0]); if (e < d) { d = e; best = l; } }
  return best;
}
export function lakeMask(s, u) {
  const l = nearestLake(s), a = (s - l[0]) / l[1];
  if (Math.abs(a) > 1.3) return 0;
  const b = (u - l[2] * 62) / 135;
  return 1 - smooth(.6, 1.02, a * a + b * b + (noise(u * .035, s * .03) - .5) * .22);
}
const lakeZone = s => { const l = nearestLake(s); return 1 - smooth(1, 1.75, Math.abs(s - l[0]) / l[1]); };

// Rampas naturais: dunas de terra, depois montes de neve
const jumpAt = k => 640 + k * 830 + (hash(k, 77) - .5) * 260;
export function jump(s) {
  const k = Math.round((s - 640) / 830);
  let h = 0;
  for (let i = Math.max(0, k - 1); i <= k + 1; i++) {
    const c = jumpAt(i);
    if (lakeZone(c) > .02) continue;
    const d = s - c;
    if (d > -48 && d < 16) h = Math.max(h, 2.9 * (d < 0 ? Math.pow(1 + d / 48, 1.7) : 1 - smooth(0, 16, d)));
  }
  return h;
}

export function roadY(s) {
  const raw = 7 + 3.6 * Math.sin(s * .0063 + .5) + 2 * Math.sin(s * .0151) + .35 * Math.sin(s * .047);
  return mix(raw, .75, lakeZone(s));
}
export function heightAt(s, u) {
  const a = Math.abs(u), x = roadX(s) + u, z = -s;
  let h = roadY(s) + jump(s) * (1 - smooth(9, 14, a));
  const lz = lakeZone(s);
  if (a > 8) {
    const soft = u > 0 ? .55 : 1; // o lado do sol fica mais baixo para a luz entrar
    h += smooth(9, 16.5, a) * (1.2 + 1.3 * noise(x * .06, z * .06)) * (1 - lz * .5);
    const far = smooth(17, 130, a);
    if (far > 0) {
      h += far * (4 + 34 * fbm(x * .008, z * .008)) * (1 - .7 * lz) * soft;
      const m = smooth(.56, .68, noise(x * .0062 + 9, z * .0062)) * smooth(55, 105, a);
      if (m > 0) h += m * (24 + 14 * noise(x * .03, z * .03)) * (1 - .55 * biome(s)) * (1 - lz) * soft;
    }
  } else h += (noise(x * .22, z * .13) - .5) * .16;
  const lm = lakeMask(s, u);
  return lm > 0 ? mix(h, -2.6, lm) : Math.max(h, .3);
}
export const groundAt = (s, u) => Math.max(heightAt(s, u), 0); // a água e o gelo sustentam o jet-ski

// O que há na pista a cada 105 m: pedras, células de energia ou faixas de turbo
export const SLOT = 105;
export function slotItems(k) {
  const s = 250 + k * SLOT, r = hash(k, 11), out = [];
  if (k < 0) return out;
  const u = (hash(k, 12) - .5) * 12;
  if (r < .46) {
    out.push({ t: 'rock', s, u, r: .9 + hash(k, 13) * .7, id: k * 10 });
    if (hash(k, 14) > .45) out.push({ t: 'rock', s: s + 26, u: -u * .8 + (hash(k, 15) - .5) * 3, r: .8 + hash(k, 16) * .6, id: k * 10 + 1 });
  } else if (r < .8) {
    const w = (hash(k, 17) - .5) * 5;
    for (let i = 0; i < 5; i++) out.push({ t: 'cell', s: s + i * 9, u: u * .8 + Math.sin(i * .8) * w, id: k * 10 + i });
  } else out.push({ t: 'pad', s, u: u * .75, id: k * 10 });
  return out;
}
