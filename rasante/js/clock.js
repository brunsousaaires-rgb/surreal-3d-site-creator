// Hora de verdade em Brasília (UTC-3, sem horário de verão), seja qual for o fuso do celular.
const DAYMS = 864e5, LAT = -15.79 * Math.PI / 180, LON = -47.88;

// hora do nascer e do pôr do sol em Brasília, em horas, no dia n do ano
export function sunTimes(n) {
  const b = 2 * Math.PI * (n - 81) / 365, dec = 23.45 * Math.PI / 180 * Math.sin(b), eq = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b); // eq: adianto do sol, em minutos
  const noon = 12 - (LON + 45) / 15 - eq / 60, half = Math.acos((Math.sin(-.833 * Math.PI / 180) - Math.sin(LAT) * Math.sin(dec)) / (Math.cos(LAT) * Math.cos(dec))) * 12 / Math.PI;
  return [noon - half, noon + half];
}
// { h: hora do relógio, day: sol acima do horizonte, u: 0 a 1 do nascer ao pôr (ou do pôr ao nascer) }
export function brasilia(ms = Date.now()) {
  const d = ms - 3 * 36e5, h = (d % DAYMS) / 36e5, n = Math.floor((d - Date.UTC(new Date(d).getUTCFullYear(), 0, 1)) / DAYMS) + 1, [a, b] = sunTimes(n), day = h >= a && h < b;
  return { h, day, u: day ? (h - a) / (b - a) : ((h - b + 24) % 24) / (24 - b + a) };
}
export const greet = h => (h >= 5 && h < 12 ? 'Bom dia' : h >= 12 && h < 18 ? 'Boa tarde' : 'Boa noite');

// Tempo: sai só do relógio, então amigos no mesmo mundo veem a mesma chuva. Uma pancada a cada 15 minutos, mais ou menos.
const rnd = i => { const v = Math.sin(i * 127.1 + 11.7) * 43758.5453; return v - Math.floor(v); };
const wave = (t, s) => { const i = Math.floor(t), f = t - i, k = f * f * (3 - 2 * f); return rnd(i + s) * (1 - k) + rnd(i + 1 + s) * k; };
const ramp = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export function weather(ms = Date.now()) {
  const f = t => wave(t / 6.5, 0) * .72 + wave(t / 2.7, 500) * .28, m = ms / 6e4 % 1e6, n = f(m); let wet = 0;
  for (let k = 0; k < 6; k++) wet = Math.max(wet, ramp(.62, .72, f(m - k * .7)) * (1 - k / 6)); // o chão demora uns minutos para secar
  return { cloud: ramp(.4, .64, n), rain: ramp(.62, .74, n), wet };
}
