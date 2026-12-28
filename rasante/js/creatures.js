import { clamp, smooth, heightAt, biome, around, mineAt, reach } from './world.js';
import { sitesNear, mobSpots, cave } from './places.js';

// Bichos: os mansos pastam e fogem; os da noite caçam, mas têm medo do fogo e somem quando amanhece.
const R = Math.random;
// r: raio e altura do corpo | v: passo e corrida | hit: alcance, dano e intervalo da mordida | loot: [item, mínimo, máximo]
export const KINDS = {
  porco: { name: 'Porco', hp: 10, r: .42, h: .8, c: .5, v: [.85, 5.1], sc: [.88, 1.12], graze: .75, step: [.32, 7.5, 5.2], loot: [['carne', 1, 2]], home: 1 },
  galinha: { name: 'Galinha', hp: 3, r: .17, h: .5, c: .3, v: [.7, 4.2], sc: [.9, 1.15], graze: 1.1, step: [.45, 15, 9], loot: [['frango', 1, 1], ['fibra', 0, 2]], home: 1 },
  vaca: { name: 'Vaca', hp: 18, r: .62, h: 1.5, c: .9, v: [.75, 4.6], sc: [.95, 1.08], graze: .85, step: [.26, 4.2, 3], loot: [['carne', 2, 4], ['couro', 1, 2]], home: 1 },
  veado: { name: 'Veado', hp: 8, r: .36, h: 1.3, c: .8, v: [1, 7.6], sc: [.92, 1.12], graze: 1.15, step: [.3, 4.8, 2.7], shy: 15, loot: [['carne', 1, 2], ['couro', 1, 1]] },
  capivara: { name: 'Capivara', hp: 9, r: .34, h: .6, c: .4, v: [.7, 4.4], sc: [.9, 1.15], graze: .55, step: [.36, 10, 6], loot: [['carne', 1, 2], ['couro', 0, 1]], home: 1 },
  lobo: { name: 'Lobo', hp: 13, r: .34, h: .9, c: .6, v: [1.4, 6.1], sc: [.95, 1.12], graze: 0, step: [.3, 6.4, 3.6], foe: 1, see: 26, hit: [1.55, 7, 1.15], loot: [['couro', 1, 2], ['osso', 0, 1]] },
  onca: { name: 'Onça-pintada', hp: 22, r: .38, h: .8, c: .55, v: [1.2, 6.3], sc: [1, 1.12], graze: 0, step: [.3, 6, 3.4], foe: 1, see: 24, hit: [1.65, 12, 1.4], loot: [['couro', 2, 3], ['osso', 0, 1]] },
  morto: { name: 'Morto-vivo', hp: 17, r: .33, h: 1.75, c: 1.1, v: [.7, 3.1], sc: [.95, 1.04], graze: 0, step: [.42, 3.4, 2.6], foe: 1, see: 18, hit: [1.45, 9, 1.5], loot: [['osso', 1, 2], ['ferro', 0, 1], ['fibra', 0, 2]] },
};
const VOICE = { galinha: [900, 700, .09, 'square'], vaca: [170, 120, .8, 'sawtooth'], veado: [420, 300, .2, 'triangle'], capivara: [1500, 1200, .1, 'sine'], lobo: [380, 520, 1.3, 'triangle'], onca: [110, 60, .7, 'sawtooth'], morto: [95, 70, 1.1, 'sawtooth'] };

export function makeCreatures({ G, audio, parts, support, push, drop, hurt, puff, dust }) {
  const L = G.pigs, near = []; let herd = 1, foes = 6, seq = 1;
  const spawn = (x, z, home, k = 'porco', y) => { const K = KINDS[k], h = y ?? heightAt(x, z); return { id: seq = (seq + 1) % 60000, k, x, z, y: h < 0 && biome(x, z) > .42 ? 0 : h, yaw: R() * 6.28, ty: R() * 6.28, st: 'pasta', w: R() * 4, ph: R() * 6, sp: 0, hp: K.hp, hurt: 0, head: 0, arm: 0, sc: K.sc[0] + R() * (K.sc[1] - K.sc[0]), dead: 0, home, say: 2 + R() * 12, cool: 0 }; };
  function voice(p, vol) { if (vol < .008) return; if (p.k === 'porco') return audio.oink(vol, false); const [a, b, l, t] = VOICE[p.k], n = p.k === 'galinha' ? 3 : 1; for (let i = 0; i < n; i++) audio.tone(a * (.93 + R() * .14), b, l, vol * (t === 'sawtooth' ? .45 : .6), t, i * .15); }
  // quem está por perto: a pessoa e, no mundo dela, os amigos
  const people = () => { const S = G.S, o = [{ x: S.x, y: S.y, z: S.z, me: 1, dead: G.me.dead || G.me.sleep || G.away }]; for (const f of G.friends()) o.push(f); return o; };
  const nearest = (p, P) => { let b = null, d = 1e9; for (const q of P) { if (q.dead) continue; const e = Math.hypot(q.x - p.x, q.z - p.z); if (e < d && Math.abs(q.y - p.y) < 6) { d = e; b = q; } } return [b, d]; };
  const fires = (x, z, r, y) => G.S.pieces.some(q => (q.k === 'fogueira' || q.k === 'forno' ? Math.hypot(q.x - x, q.z - z) < r : q.k === 'tocha' && Math.hypot(q.x - x, q.z - z) < r * .55) && Math.abs(q.y - y) < 4);
  function strike(p, dmg, from, by) { // pancada em um bicho; from = quem bateu
    const K = KINDS[p.k]; p.hp -= dmg; p.hurt = 1; p.by = by; p.vy = 2.2; audio.flesh(); p.k === 'porco' ? audio.oink(.3, true) : voice(p, .4); puff(6, p.x, p.y + K.c, p.z, p.k === 'morto' ? [.2, .22, .14] : [.5, .3, .22], .7); const a = Math.atan2(-(p.x - from.x), -(p.z - from.z));
    if (K.foe) { p.st = 'caça'; p.x += -Math.sin(a) * .35; p.z += -Math.cos(a) * .35; p.cool = Math.max(p.cool, .5); } else { p.st = 'foge'; p.w = 5 + R() * 3; p.ty = a + (R() - .5) * .7; for (const q of L) if (q !== p && q.k === p.k && Math.hypot(q.x - p.x, q.z - p.z) < 9) { q.st = 'foge'; q.w = 3; q.ty = p.ty + (R() - .5); } } if (p.hp <= 0 && !p.dead) p.dead = 1e-4;
  }
  function loot(k, x, y, z) { for (const [id, a, b] of KINDS[k].loot) { const n = a + Math.floor(R() * (b - a + 1)); for (let i = 0; i < n; i++) drop(id, 1, x, y + .4, z, .5); } }
  function wild(P) { // mantém uns bandos por perto, nascendo fora da vista
    for (let i = L.length - 1; i >= 0; i--) if (!L[i].home && !KINDS[L[i].k].foe && P.every(q => Math.hypot(L[i].x - q.x, L[i].z - q.z) > 130)) L.splice(i, 1);
    for (const p of L) p.home = KINDS[p.k].home && G.S.pieces.some(q => q.k !== 'tocha' && Math.hypot(q.x - p.x, q.z - p.z) < 7);
    const c = P[R() * P.length | 0]; if (L.filter(p => !p.home && !KINDS[p.k].foe).length >= 11 + P.length * 3) return;
    for (let k = 0; k < 12; k++) {
      const a = R() * 6.28, q = 42 + R() * 45, x = c.x + Math.cos(a) * q, z = c.z + Math.sin(a) * q; if (c.me && q < 70 && Math.cos(a) * -Math.sin(G.S.yaw) + Math.sin(a) * -Math.cos(G.S.yaw) > .3) continue; const h = heightAt(x, z); if (h < .35 || Math.abs(heightAt(x + 2, z) - h) > 1.4) continue;
      const b = biome(x, z), w = [18, 0].some(e => heightAt(x + 14, z + e) < -.2 || heightAt(x - 14, z - e) < -.2 || heightAt(x + e - 9, z + 14) < -.2), r = R(), kind = b > .55 ? (r < .75 ? 'veado' : 'porco') : w && r < .6 ? 'capivara' : r < .3 ? 'porco' : r < .52 ? 'galinha' : r < .76 ? 'vaca' : 'veado', n = kind === 'galinha' ? 3 + (R() * 3 | 0) : 2 + (R() * 2 | 0);
      for (let i = 0; i < n; i++) L.push(spawn(x + i * 1.7, z + (R() - .5) * 4, false, kind)); return;
    }
  }
  function haunt(P, night) { // quem aparece no escuro
    const n = L.filter(p => KINDS[p.k].foe && !p.dead).length; for (const c of P) {
      if (n > 3 + P.length || c.dead) continue; const m = cave.floor(c.x, c.y, c.z) !== null ? mineAt(c.x, c.z) : null;
      if (m) { const s = mobSpots(m).filter(q => Math.hypot(q[0] - c.x, q[2] - c.z) > 11 && !fires(q[0], q[2], 4, q[1])); if (s.length && R() < .7) { const q = s[R() * s.length | 0], y = cave.floor(q[0], q[1] + .6, q[2]); if (y !== null && !L.some(p => Math.hypot(p.x - q[0], p.z - q[2]) < 5)) L.push(spawn(q[0], q[2], false, 'morto', y)); } return; }
      if (night < .55) continue; const s = sitesNear(c.x, c.z).find(s => s.t !== 'mina' && (s.big ? reach(s, c.x, c.z) < s.r0 + 20 : Math.hypot(s.x - c.x, s.z - c.z) < 75));
      if (s && R() < .75) { const q = mobSpots(s).filter(q => { const d = Math.hypot(q[0] - c.x, q[2] - c.z); return d > 13 && d < 70 && !fires(q[0], q[2], 9, q[1]); }); if (q.length) { const g = q[R() * q.length | 0]; L.push(spawn(g[0], g[2], false, 'morto', support(g[0], g[2], g[1] + .5)[0])); return; } }
      for (let i = 0; i < 10; i++) { const a = R() * 6.28, d = 30 + R() * 14, x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d, h = heightAt(x, z), b = biome(x, z); if (h < .4 || fires(x, z, 16, h)) continue; const k = b > .4 ? 'lobo' : R() < .45 ? 'onca' : 'lobo', q = k === 'lobo' ? 2 : 1; for (let j = 0; j < q; j++) L.push(spawn(x + j * 1.8, z, false, k)); return; }
    }
  }
  function hunt(p, K, dt, P, night) { // devolve a velocidade desejada
    const [q, d] = nearest(p, P), deep = cave.floor(p.x, p.y, p.z) !== null; p.cool -= dt;
    if (!deep && night < .3) { p.gone = (p.gone || 0) + dt; if (p.k === 'morto') { if (R() < dt * 9) parts.emit(p.x, p.y + 1 + R() * .7, p.z, 0, .8, 0, 1.6, .25, .23, .2, .3, G.t); if (p.gone > 4) { p.dead ||= 1; p.burn = 1; } } else if (d > 45 || p.gone > 25) { p.out = 1; return 0; } if (q) p.ty = Math.atan2(p.x - q.x, p.z - q.z) + Math.PI; return K.v[1] * .9; }
    if (d > 80) { p.out = 1; return 0; } if (!q || d > (p.st === 'caça' ? K.see * 1.5 : K.see)) { p.st = p.st === 'caça' ? 'anda' : p.st; return null; }
    if (p.st !== 'caça') { p.st = 'caça'; voice(p, .5 * smooth(40, 5, d)); } p.ty = Math.atan2(-(q.x - p.x), -(q.z - p.z));
    if (!deep && fires(p.x - Math.sin(p.ty) * 1.5, p.z - Math.cos(p.ty) * 1.5, p.k === 'morto' ? 5 : 7.5, p.y)) { p.ty += (p.id & 1 ? 1 : -1) * 1.75; return K.v[0] * 1.6; } // rodeia a luz do fogo
    if (d < K.hit[0]) { if (p.cool <= 0 && Math.abs(q.y - p.y) < 1.5) { p.cool = K.hit[2]; p.bite = .001; } return 0; } return p.cool > K.hit[2] - .35 ? 0 : K.v[1];
  }
  function step(dt, night) {
    if (!G.owner()) return follow(dt); const P = people(); if ((herd -= dt) < 0) { herd = 3; wild(P); } if ((foes -= dt) < 0) { foes = 7 + R() * 7; haunt(P, night); }
    for (let i = L.length - 1; i >= 0; i--) {
      const p = L[i], K = KINDS[p.k], far = Math.hypot(p.x - G.S.x, p.z - G.S.z); p.hurt = Math.max(0, p.hurt - dt * 3);
      if (p.dead) { p.dead += dt; p.sp = 0; if (p.dead > 1.3) { if (!p.burn) { p.by && !p.by.me ? G.send('mt', p.by.id, p.k, +p.x.toFixed(1), +p.y.toFixed(1), +p.z.toFixed(1)) : loot(p.k, p.x, p.y, p.z); } dust(9, p.x, p.y + .3, p.z, p.burn ? [.2, .18, .16] : [.6, .5, .45], .5); L.splice(i, 1); } continue; }
      let v = K.foe ? hunt(p, K, dt, P, night) : null; if (p.out) { L.splice(i, 1); continue; }
      if (p.bite) { p.bite += dt; if (p.bite > .28) { p.bite = 0; const [q, d] = nearest(p, P); if (q && d < K.hit[0] + .5) q.me ? hurt(K.hit[1], `${K.name} pegou você`) : G.send('at', q.id, K.hit[1], p.k); audio.hit(300, 120, .2, .5 * smooth(20, 2, far), .8, 'lowpass'); } }
      if (v === null) {
        if ((p.w -= dt) < 0) { const k = R(); if (k < .5) { p.st = 'anda'; p.w = 2 + R() * 5; p.ty = p.yaw + (R() - .5) * 2.6; } else if (k < .85) { p.st = 'pasta'; p.w = 3 + R() * 5; } else { p.st = 'olha'; p.w = 1.5 + R() * 2; } }
        if (K.shy && p.st !== 'foge') { const [q, d] = nearest(p, P); if (q && d < K.shy * (q.me && G.me.run > .5 ? 1.3 : .8)) { p.st = 'foge'; p.w = 3 + R() * 2; p.ty = Math.atan2(p.x - q.x, p.z - q.z) + Math.PI + (R() - .5) * .6; } } v = p.st === 'foge' ? K.v[1] : p.st === 'anda' ? K.v[0] : 0;
      }
      p.sp += (v - p.sp) * (1 - Math.exp(-6 * dt)); const quick = p.st === 'foge' || p.st === 'caça'; const dy = ((p.ty - p.yaw) % 6.2832 + 9.4248) % 6.2832 - 3.1416; p.yaw += clamp(dy, -1, 1) * dt * (quick ? 6 : 2.2);
      const hd = p.st === 'pasta' ? K.graze + Math.sin(G.t * 5 + p.ph) * .07 : p.st === 'olha' ? -.15 : p.k === 'morto' ? .25 + Math.sin(G.t * 1.3 + p.id) * .12 : 0; p.head += (hd - p.head) * (1 - Math.exp(-4 * dt)); p.arm += ((p.k === 'morto' ? (p.st === 'caça' ? 1.35 : .25) : 0) - p.arm) * (1 - Math.exp(-4 * dt)); p.ph += p.sp * dt * K.step[p.sp > 3 ? 2 : 1];
      if ((p.say -= dt) < 0) { p.say = (K.foe ? 4 : 6) + R() * 15; voice(p, (K.foe ? .3 : .13) * smooth(K.foe ? 38 : 24, 3, far)); }
      if (p.sp > .03) {
        const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw), ox = p.x, oz = p.z, inC = cave.floor(p.x, p.y, p.z) !== null; if (!inC) { const ah = heightAt(p.x + fx * 1.4, p.z + fz * 1.4); if ((ah < (p.k === 'capivara' ? -.25 : .25) && biome(p.x, p.z) < .42) || Math.abs(ah - p.y) > 1.9) { p.ty = p.yaw + 1.9 * (p.id & 1 ? 1 : -1); p.sp *= .5; } }
        p.x += fx * p.sp * dt; p.z += fz * p.sp * dt; p.bump = 0; if (far < 60 || p.home || K.foe) { push(p, K.r * p.sc, K.h, around(p.x, p.z, 3, near)); if (p.bump && Math.hypot(p.x - ox, p.z - oz) < p.sp * dt * .6) p.ty += dt * (p.id & 1 ? 9 : -9); }
      }
      for (const q of L) if (q !== p && !q.dead) { const dx = p.x - q.x, dz = p.z - q.z, d = Math.hypot(dx, dz), r = (K.r + KINDS[q.k].r) * .95; if (d < r && d > 1e-4) { p.x += dx / d * (r - d) * .3; p.z += dz / d * (r - d) * .3; } }
      sit(p, dt, far);
    }
  }
  function sit(p, dt, far) { const g = support(p.x, p.z, p.y)[0]; p.vy = (p.vy || 0) - 14 * dt; p.y += p.vy * dt; if (p.y < g) { p.y = g; p.vy = 0; } if (far < 50) { const e = .45, fx = -Math.sin(p.yaw) * e, fz = -Math.cos(p.yaw) * e, a = p.k === 'morto' ? 0 : Math.atan2(support(p.x + fx, p.z + fz, p.y)[0] - support(p.x - fx, p.z - fz, p.y)[0], 2 * e); p.tilt = (p.tilt || 0) + (clamp(a, -.6, .6) - (p.tilt || 0)) * Math.min(1, dt * 8); } }
  // no mundo de um amigo, os bichos são dele: aqui eles só seguem as posições que chegam
  function follow(dt) { for (let i = L.length - 1; i >= 0; i--) { const p = L[i], K = KINDS[p.k]; if ((p.age = (p.age || 0) + dt) > 3) { L.splice(i, 1); continue; } p.hurt = Math.max(0, p.hurt - dt * 3); const ox = p.x, oz = p.z, e = 1 - Math.exp(-9 * dt); if (Math.hypot(p.nx - p.x, p.nz - p.z) > 8) { p.x = p.nx; p.z = p.nz; p.y = p.ny; } p.x += (p.nx - p.x) * e; p.z += (p.nz - p.z) * e; const dy = ((p.ty - p.yaw) % 6.2832 + 9.4248) % 6.2832 - 3.1416; p.yaw += dy * e; p.sp += (Math.hypot(p.x - ox, p.z - oz) / dt - p.sp) * .2; p.ph += p.sp * dt * K.step[p.sp > 3 ? 2 : 1]; p.dead = p.nd ? (p.dead || 0) + dt : 0; if (p.k === 'morto') p.arm = p.sp > 1.5 ? 1.35 : .25; p.y += (p.ny - p.y) * e; } }
  return { spawn, strike, step, loot, voice, reset() { herd = 1; foes = 6; } };
}
