import { clamp, heightAt, biome, around } from './world.js';
import { cave, roofed } from './places.js';

// O que se aprende depois de ter casa: roupa e temperatura, pesca e horta. Cavalo e carroça estão em ride.js.
const R = Math.random, MOD = 3;
export const WEAR = { leve: 'Sem camisa', normal: 'Camisa', quente: 'Casaco' };
export const CROP = { sem_milho: 'milho', sem_abobora: 'abobora' };

export function makeSkills({ G, me, audio, ui, parts, drop, hurt, puff, wear }) {
  // ---------- abrigo: telhado, laje ou casa pronta em cima. Devolve o retângulo seco [x0, z0, x1, z1, altura]
  function shelter() {
    const S = G.S, r = roofed(S.x, S.y, S.z); if (r) return [r[0] - .4, r[1] - .4, r[2] + .4, r[3] + .4, r[4]]; const top = new Map(); for (const p of S.pieces) if ((p.k === 'telhado' || p.k === 'piso') && p.y > S.y + 1.4 && p.y < S.y + 7 && Math.abs(p.x - S.x) < 26 && Math.abs(p.z - S.z) < 26) top.set(Math.round(p.x / MOD) + ',' + Math.round(p.z / MOD), p.y);
    const i = Math.round(S.x / MOD), j = Math.round(S.z / MOD), k0 = i + ',' + j; if (!top.has(k0)) return null; const Q = [[i, j]], done = new Set([k0]); let a = i, b = j, c = i, d = j, y = 1e9;
    while (Q.length) { const [u, v] = Q.pop(); a = Math.min(a, u); c = Math.max(c, u); b = Math.min(b, v); d = Math.max(d, v); y = Math.min(y, top.get(u + ',' + v)); for (const [e, f] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const k = (u + e) + ',' + (v + f); if (top.has(k) && !done.has(k)) { done.add(k); Q.push([u + e, v + f]); } } } return [(a - .5) * MOD, (b - .5) * MOD, (c + .5) * MOD, (d + .5) * MOD, y];
  }

  // ---------- frio e calor: S.temp vai de -1 (congelando) a 1 (calor demais)
  let ache = 0;
  G.fireNear = r => G.S.pieces.some(p => (p.k === 'fogueira' || p.k === 'forno') && Math.hypot(p.x - G.S.x, p.z - G.S.z) < r && Math.abs(p.y - G.S.y) < 2.5);
  function climate(dt) {
    const S = G.S, b = biome(S.x, S.z), deep = cave.floor(S.x, S.y, S.z) !== null, dry = !!G.dry || deep, fire = G.fireNear(3.2), W = G.sky; let cold = b * 1.05 + (1 - b) * G.night * .2 + W.rain * .22 * (dry ? 0 : 1); if (deep) cold *= .4; else if (dry) cold *= .85; if (me.swim) cold += .2 + .5 * b; if (S.wear === 'leve' && cold > .25) cold += .35; if (S.wear === 'quente') cold -= 1.35;
    const heat = deep ? 0 : Math.max(0, 1 - b * 1.6) * (G.noon > 0 ? .28 + .62 * G.noon * (1 - W.cloud * .55) : 0) + (S.wear === 'quente' ? .5 : S.wear === 'leve' ? -.6 : -.45) - (me.swim ? .5 : 0) - W.rain * (dry ? 0 : .3);
    const f = fire ? (S.wear === 'quente' && heat > .62 ? .4 : 0) : cold > .52 ? -(cold - .3) / 56 : heat > .62 ? (heat - .4) / 62 : 0; me.warm = fire; if (f) S.temp = clamp(S.temp + f * dt, -1, 1); else S.temp -= Math.sign(S.temp) * Math.min(Math.abs(S.temp), dt / (fire ? 5 : 11));
    if (S.temp < -.35 && f < 0 && !G.told.frio) { G.told.frio = 1; ui.say('Está muito frio: chegue perto do fogo ou vista um casaco', 4); } if (S.temp > -.05) G.told.frio = 0; if (S.temp > .35 && f > 0 && !G.told.calor) { G.told.calor = 1; ui.say('Que calor! Tire o casaco na mochila', 4); } if (S.temp < .05) G.told.calor = 0;
    if (Math.abs(S.temp) >= .999 && (ache -= dt) < 0) { ache = 2.2; hurt(S.temp < 0 ? 6 : 4, S.temp < 0 ? 'O frio venceu você' : 'O calor venceu você'); }
    if (b > .45 && S.temp < .1 && !deep && R() < dt * .8) parts.emit(S.x - Math.sin(S.yaw) * .5, S.y + 1.5, S.z - Math.cos(S.yaw) * .5, -Math.sin(S.yaw) * .5, .15, -Math.cos(S.yaw) * .5, 1.1, .7, .75, .82, .11, G.t); // bafo
  }
  G.dress = w => { const S = G.S; if (w === S.wear) return; if (w === 'quente') { if (!G.count('casaco')) { ui.say('Faça um casaco com couro'); audio.no(); return; } G.take('casaco', 1); } else if (S.wear === 'quente' && G.give('casaco', 1) > 0) { ui.say('A mochila está cheia'); audio.no(); return; } S.wear = w; audio.hit(700, 300, .25, .25, .7); G.inv = 1; };

  // ---------- pesca
  G.water = reach => { const S = G.S, d = G.dirv(); if (d[1] > -.03 || S.y < -1.2) return null; const q = (S.y + 1.62) / -d[1], h = Math.hypot(d[0], d[2]); if (q * h > reach) return null; const x = S.x + d[0] * q, z = S.z + d[2] * q; for (let k = .15; k < 1; k += .17) if (heightAt(S.x + d[0] * q * k, S.z + d[2] * q * k) > S.y + 1.62 + d[1] * q * k) return null; return heightAt(x, z) < -.3 && biome(x, z) < .4 ? [x, z] : null; };
  function cast() { const w = G.water(15); if (!w) return ui.say('Mire na água'); me.line = { x: w[0], z: w[1], t: 0, at: 4 + R() * 8 * (1 - G.sky.rain * .5), bite: 0 }; me.swing = 1e-4; audio.whoosh(); audio.hit(1500, 500, .2, .18, 1, 'bandpass', .5); }
  function reel() {
    const S = G.S, l = me.line; me.line = null; me.swing = 1e-4; if (l.bite > 0) { const n = R() < .15 ? 2 : 1, a = Math.atan2(S.x - l.x, S.z - l.z); G.drops.push({ id: R() < .06 ? 'cristal' : 'peixe', n, x: l.x, y: .1, z: l.z, vx: Math.sin(a) * Math.hypot(S.x - l.x, S.z - l.z) * .95, vy: 6.6 + S.y * .7, vz: Math.cos(a) * Math.hypot(S.x - l.x, S.z - l.z) * .95, a: R() * 6, t: -.6 }); splash(l.x, l.z, 12); audio.done(); S.fish = (S.fish || 0) + n; wear(); } else audio.whoosh();
  }
  const splash = (x, z, n) => { for (let i = 0; i < n; i++) parts.emit(x, .05, z, (R() - .5) * 2.2, 1.5 + R() * 2, (R() - .5) * 2.2, .7, .55, .65, .7, -.035, G.t); }; G.splash = splash;
  function angle(dt) {
    const l = me.line, S = G.S; if (!l) return; if (G.held()?.id !== 'vara' || Math.hypot(l.x - S.x, l.z - S.z) > 19 || me.swim || me.dead) { me.line = null; return; } l.t += dt;
    if (l.bite) { l.bite -= dt; if (R() < dt * 16) splash(l.x + (R() - .5) * .3, l.z + (R() - .5) * .3, 1); if (l.bite <= 0) { l.bite = 0; l.at = l.t + 3 + R() * 7; ui.say('O peixe escapou'); } } else if (l.t > l.at) { l.bite = 1.7; ui.say('Fisgou! Puxe agora', 1.5); audio.hit(1200, 500, .25, .4, 1); audio.tone(700, 500, .15, .12); splash(l.x, l.z, 8); navigator.vibrate?.(80); }
  }

  // ---------- horta
  const soil = () => { const S = G.S, r = G.ray, x = Math.round(r.x / 1.5) * 1.5, z = Math.round(r.z / 1.5) * 1.5; if (r.k !== 'ground' || r.t > 4) return null; const y = heightAt(x, z); return { x, z, y, ok: !cave.over(x, z) && y > .4 && !G.blocked(x, z) && Math.max(Math.abs(heightAt(x + .7, z) - heightAt(x - .7, z)), Math.abs(heightAt(x, z + .7) - heightAt(x, z - .7))) < .45 && !S.pieces.some(p => Math.hypot(p.x - x, p.z - z) < 1.1) && !around(x, z, 2).some(o => !G.gone(o) && Math.hypot(o.x - x, o.z - z) < 1.1) }; };
  function till() { const s = soil(); if (!s?.ok) { ui.say('Procure terra livre e plana'); audio.no(); return; } if (biome(s.x, s.z) > .45) return ui.say('Na neve nada cresce'); G.addPiece({ k: 'canteiro', x: s.x, y: s.y, z: s.z, a: 0 }); audio.dirt(); puff(12, s.x, s.y + .1, s.z, [.35, .17, .09], .8, .05); me.swing = 1e-4; wear(); G.S.put.canteiro = (G.S.put.canteiro || 0) + 1; }
  function harvest(p) { const c = p.crop, n = 2 + (R() * 2 | 0); for (let i = 0; i < (c === 'milho' ? n : 1 + (R() * 1.6 | 0)); i++) drop(c, 1, p.x, p.y + .5, p.z, .4); drop('sem_' + c, 1 + (R() * 1.8 | 0), p.x, p.y + .4, p.z, .4); G.S.crop = (G.S.crop || 0) + 1; audio.hit(1800, 700, .2, .3, 1); puff(10, p.x, p.y + .5, p.z, [.24, .32, .1], .8, .05); G.setPiece(p, { crop: '', g: 0 }); }
  function growth(dt) { let ch = 0; for (const p of G.S.pieces) if (p.k === 'canteiro' && p.crop && p.g < 1) { const o = Math.floor(p.g * 24); p.g = Math.min(1, p.g + dt / 260 * (1 + G.sky.rain * 1.4)); if (Math.floor(p.g * 24) !== o) ch = 1; } if (ch) G.built = 1; }

  return {
    shelter, climate, angle, growth,
    // o que cada coisa faz quando se toca em Usar: devolve [texto do botão, ação] ou null
    act(p, s) {
      if (me.line) return [me.line.bite ? 'Puxar' : 'Recolher', reel];
      if (p?.k === 'bau') return ['Abrir', () => ui.chest(p)];
      if (p?.k === 'canteiro') { if (p.crop && p.g >= 1) return ['Colher', () => harvest(p)]; if (!p.crop && CROP[s?.id]) return ['Semear', () => { G.setPiece(p, { crop: CROP[s.id], g: 0 }); G.spend(); G.inv = 1; audio.dirt(); puff(5, p.x, p.y + .1, p.z, [.35, .17, .09], .5, .03); }]; if (p.crop && s?.id === 'osso') return ['Adubar', () => { G.setPiece(p, { g: Math.min(1, p.g + .4) }); G.spend(); G.inv = 1; audio.dirt(); puff(8, p.x, p.y + .4, p.z, [.8, .78, .7], .5, .03); }]; }
      if (s?.id === 'vara') return G.water(15) ? ['Pescar', cast] : null; if (s?.id === 'enxada') return G.ray.k === 'ground' && G.ray.t < 4 ? ['Arar', till] : null; if (s?.id === 'casaco') return ['Vestir', () => G.dress('quente')]; if (CROP[s?.id]) return ['Semear', () => ui.say('Are a terra com a enxada e semeie no canteiro', 3)]; return null;
    },
    soil,
  };
}
