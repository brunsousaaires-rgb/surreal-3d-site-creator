import { smooth, heightAt, sites, reach } from './world.js';
import { perch, roofed, cave } from './places.js';

// Quem voa. O dragão grande mora no terraço do castelo: dorme, dá voltas pelas muralhas e, se vê alguém a céu aberto lá embaixo, ataca.
// Ataque: mergulho com sopro de fogo, algumas vezes, e um pouso para brigar no chão, que é quando dá para acertá-lo. Telhado protege.
// Os pequenos andam em bando e só revidam se apanharem.
const R = Math.random, wrap = a => ((a % 6.2832) + 9.4248) % 6.2832 - 3.1416, mix = (a, b, t) => a + (b - a) * t, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const REST = 900; // segundos de jogo até o castelo ter outro dragão
export const mouth = (p, K) => { const b = K.big * p.sc, s = p.k === 'dragao' ? [1.72, 1.86] : [1.36, 1.6], f = s[0] * b, h = (p.fold > .5 ? s[1] - (p.head || 0) * .9 : s[1]) * b; return [p.x - Math.sin(p.yaw) * f, p.y + h, p.z - Math.cos(p.yaw) * f]; };

export function makeWyrms({ G, L, K, audio, parts, support, push, hurt, ui, spawn, nearest }) {
  const near = [];
  const roar = (p, v) => { const d = Math.hypot(p.x - G.S.x, p.z - G.S.z), k = v * smooth(320, 20, d); if (k < .02) return; audio.tone(92, 44, 1.9, k * .8, 'sawtooth'); audio.tone(139, 61, 1.6, k * .5, 'sawtooth', .06); audio.hit(420, 110, 1.9, k, .7, 'lowpass'); if (d < 60) G.me.shake = Math.max(G.me.shake, .25 * smooth(60, 10, d)); };
  const chirp = (p, v) => { const k = v * smooth(26, 3, Math.hypot(p.x - G.S.x, p.z - G.S.z)); if (k > .01) { audio.tone(900 + R() * 300, 500, .14, k * .5, 'sawtooth'); audio.tone(700, 1100, .1, k * .4, 'triangle', .13); } };
  const burn = (q, n, why) => (q.me ? hurt(n, why) : G.send('at', q.id, n, 'dragao')), open = q => !roofed(q.x, q.y + .5, q.z) && cave.floor(q.x, q.y, q.z) === null;
  const set = (p, m, t = 0) => { p.mode = m; p.mt = t; };
  // voa na direção de um ponto, virando aos poucos; devolve a distância no plano
  function fly(p, dt, x, y, z, v, turn = .9) {
    const d = Math.hypot(x - p.x, z - p.z), to = Math.atan2(-(x - p.x), -(z - p.z)), dy = wrap(to - p.yaw), t = clamp(dy, -1, 1) * turn; p.yaw += t * dt; p.sp += (v - p.sp) * (1 - Math.exp(-1.6 * dt)); const c = clamp((y - p.y) * .7, -v * .62, v * .5); p.vy = (p.vy || 0) + (c - (p.vy || 0)) * (1 - Math.exp(-2.2 * dt));
    p.x -= Math.sin(p.yaw) * p.sp * dt; p.z -= Math.cos(p.yaw) * p.sp * dt; p.y += p.vy * dt; const g = support(p.x, p.z, p.y)[0] + (p.k === 'dragao' ? 1.5 : .5); if (p.y < g) { p.y = g; p.vy = Math.max(0, p.vy); } p.ty = p.yaw;
    p.roll = (p.roll || 0) + (clamp(t * 1.1, -.7, .7) - (p.roll || 0)) * (1 - Math.exp(-3 * dt)); p.tilt = (p.tilt || 0) + (clamp(p.vy / Math.max(4, v), -.5, .5) - (p.tilt || 0)) * (1 - Math.exp(-3 * dt)); p.glide = (p.glide || 0) + ((p.vy < -1.2 ? 1 : p.vy > .6 ? 0 : .35 * (1 + Math.sin(G.t * .5 + p.id))) - (p.glide || 0)) * (1 - Math.exp(-2 * dt)); return d;
  }
  function flap(p, dt, rate) { p.fold = (p.fold ?? 1) * Math.exp(-3.4 * dt); const a = p.wing || 0; p.wing = a + dt * rate * (1 - (p.glide || 0) * .75); if (p.k === 'dragao' && Math.floor(a / 6.2832) !== Math.floor(p.wing / 6.2832) && (p.glide || 0) < .7) { const v = smooth(110, 8, Math.hypot(p.x - G.S.x, p.y - G.S.y, p.z - G.S.z)); if (v > .03) audio.hit(210, 70, .5, v * .7, .8, 'lowpass'); } p.head += (0 - p.head) * Math.min(1, dt * 3); }
  function still(p, dt, y) { p.fold = 1 - (1 - (p.fold ?? 1)) * Math.exp(-2.6 * dt); p.roll = (p.roll || 0) * Math.exp(-5 * dt); p.y += (y - p.y) * (1 - Math.exp(-9 * dt)); p.vy = 0; }
  // jato de fogo da boca até um ponto; quem desenha as labaredas é main.js, lendo p.fire
  function blow(p, dt, x, y, z, who, dmg, rad) {
    const m = mouth(p, K[p.k]), big = p.k === 'dragao', d = Math.hypot(x - m[0], y - m[1], z - m[2]) || 1; if (!p.fire) { p.fire = [0, 0, 0, 0]; const v = smooth(big ? 120 : 20, 4, Math.hypot(m[0] - G.S.x, m[2] - G.S.z)); audio.hit(700, 160, big ? 1.7 : .5, v * .9, .6, 'lowpass'); audio.hit(1800, 500, big ? 1.5 : .4, v * .35, .8, 'bandpass'); }
    p.fire[0] = Math.min(1, p.fire[0] + dt * (big ? 3.4 : 7)); p.fire[1] = x; p.fire[2] = y; p.fire[3] = z; const n = big ? 7 : 1, v = big ? 26 : 9; for (let i = 0; i < n; i++) if (R() < dt * 45) parts.emit(m[0], m[1], m[2], (x - m[0]) / d * v + (R() - .5) * 4, (y - m[1]) / d * v + (R() - .5) * 3, (z - m[2]) / d * v + (R() - .5) * 4, d / v * 1.25, 2.6, .9, .16, big ? .2 + R() * .5 : .08, G.t); if (big && R() < dt * 14) parts.emit(x + (R() - .5) * 4, y + .6, z + (R() - .5) * 4, 0, 2.4, 0, 2.2, .16, .14, .13, .7, G.t);
    if (p.fire[0] > .85 && (p.heat = (p.heat || 0) - dt) < 0) { p.heat = .42; for (const q of who) if (!q.dead && open(q) && Math.hypot(q.x - x, q.z - z) < rad && Math.abs(q.y - y) < 4) burn(q, dmg, big ? 'O fogo do dragão pegou você' : 'Um dragãozinho queimou você'); }
  }
  const cool = p => { p.fire = null; };

  function dragon(p, dt, P) {
    const s = sites(p.nest[0], p.nest[1], 5).find(s => s.big); if (!s) { p.out = 1; return; } const N = perch(s); let [q, d] = [null, 1e9]; for (const c of P) if (!c.dead) { const e = Math.hypot(c.x - p.x, c.z - p.z); if (e < d) { d = e; q = c; } } const from = Math.min(...P.map(c => reach(s, c.x, c.z))), seen = q && reach(s, q.x, q.z) < 150 && open(q);
    p.mt -= dt; if (from > 440) { p.out = 1; return; } if (p.hit) { p.hit = 0; p.anger = 60; if (p.mode === 'ninho') { roar(p, 1); set(p, 'sobe', 3); } } p.anger = Math.max(0, (p.anger || 0) - dt); if (p.hurt > .9) p.anger = 60;
    if (p.mode === 'ninho') { // cochila no terraço; acorda com gente no pátio
      still(p, dt, N[1]); p.x += (N[0] - p.x) * Math.min(1, dt * 2); p.z += (N[2] - p.z) * Math.min(1, dt * 2); p.sp = 0; p.tilt = 0; const wake = seen && reach(s, q.x, q.z) < 118; p.head += ((wake || p.mt < 3 ? -.25 : .75 + Math.sin(G.t * .8) * .05) - p.head) * Math.min(1, dt * 1.5); if (p.hp < K.dragao.hp) p.hp = Math.min(K.dragao.hp, p.hp + dt * 1.5);
      if (R() < dt * 1.2) { const m = mouth(p, K.dragao); parts.emit(m[0], m[1], m[2], (R() - .5) * .4, 1.2, (R() - .5) * .4, 2.6, .3, .29, .28, .3, G.t); } if (wake && p.mt > 3) p.mt = 3; if (p.mt < 0) { roar(p, 1); if (wake) { p.anger = 60; ui.say('O dragão acordou! Procure um teto', 4); } set(p, 'sobe', 3.2); } return;
    }
    if (p.mode === 'chão') { // pousado: anda, morde e sopra. É a hora de bater
      const [g] = support(p.x, p.z, p.y + 1); still(p, dt, g); p.tilt = (p.tilt || 0) * Math.exp(-4 * dt); if (!q || d > 45 || (p.mt < 0 && !p.fire) || !open(q)) { cool(p); set(p, 'sobe', 3); roar(p, .7); return; }
      p.ty = Math.atan2(-(q.x - p.x), -(q.z - p.z)); const a = wrap(p.ty - p.yaw), b = d - K.dragao.r; p.cool -= dt; p.yaw += clamp(a, -1, 1) * dt * (p.fire ? .35 : 1.1); let v = 0;
      if (p.tell) { p.tell -= dt; p.head += (-.45 - p.head) * Math.min(1, dt * 5); if (p.tell <= 0) { p.tell = 0; p.blow = 1.5; } } // ergue a cabeça antes de soprar: é o aviso para sair da frente
      else if (p.blow > 0) { p.blow -= dt; p.head += (.45 - p.head) * Math.min(1, dt * 6); const r = clamp(d, 7, 15), x = p.x - Math.sin(p.yaw) * r, z = p.z - Math.cos(p.yaw) * r; blow(p, dt, x, support(x, z, p.y + 1)[0] + .4, z, P, 10, 3.4); if (p.blow <= 0) { cool(p); p.cool = 2.2; } }
      else if (p.bite) { p.bite += dt; p.head += ((p.bite < .35 ? -.4 : .9) - p.head) * Math.min(1, dt * 12); if (p.bite > .5) { p.bite = 0; if (b < 5.6 && Math.abs(a) < .9 && Math.abs(q.y - p.y) < 3.5) burn(q, 20, 'O dragão mordeu você'); audio.hit(300, 90, .25, .7, .8, 'lowpass'); } }
      else { p.head += (.12 - p.head) * Math.min(1, dt * 4); if (p.cool <= 0 && Math.abs(a) < .5) { if (b < 5) { p.bite = .001; p.cool = 1.9; } else if (d < 17) { p.tell = .85; roar(p, .5); p.cool = 4; } } if (b > 3.6 && Math.abs(a) < 1.2) v = d > 14 ? K.dragao.v[1] : K.dragao.v[0]; }
      p.sp += (v - p.sp) * (1 - Math.exp(-3 * dt)); if (p.sp > .05) { const o = p.ph; p.x -= Math.sin(p.yaw) * p.sp * dt; p.z -= Math.cos(p.yaw) * p.sp * dt; push(p, K.dragao.r, 4, G.around(p.x, p.z, 4, near)); p.ph += p.sp * dt * K.dragao.step[1]; if (Math.floor(o / Math.PI) !== Math.floor(p.ph / Math.PI)) { audio.hit(130, 45, .3, .8 * smooth(40, 5, d), .8, 'lowpass'); G.me.shake = Math.max(G.me.shake, .12 * smooth(26, 5, d)); } } return;
    }
    flap(p, dt, p.mode === 'sobe' ? 5.2 : 3.6); const H = s.h + 58;
    if (p.mode === 'sobe') { fly(p, dt, p.x - Math.sin(p.yaw + .3) * 40, p.y + 22, p.z - Math.cos(p.yaw + .3) * 40, 12, .5); p.vy = Math.max(p.vy, 7); if (p.y > s.h + 44 || p.mt < -3) set(p, 'ronda', p.anger ? 3 + R() * 3 : 45 + R() * 30); return; }
    if (p.mode === 'ronda') { const a = Math.atan2(p.x - s.x, p.z - s.z) + .38, r = 104; fly(p, dt, s.x + Math.sin(a) * r, H + Math.sin(G.t * .23) * 9, s.z + Math.cos(a) * r, 17); cool(p);
      if (seen && p.mt < (p.anger ? 0 : 30) && reach(s, q.x, q.z) < 132) { p.pass = (p.pass || 0) + 1; if (p.pass % 3 === 0 && ground(q)) { p.spot = ground(q); set(p, 'pousa', 12); } else { set(p, 'mergulho', 14); roar(p, .9); } if (!p.anger) { p.anger = 50; ui.say('O dragão viu você! Procure um teto', 4); } } else if (p.mt < 0 && !(seen && p.anger)) { if (p.anger > 0) p.mt = 6; else set(p, 'volta', 60); } return; }
    if (p.mode === 'mergulho') { // passa por cima soprando
      if (!q) { set(p, 'ronda', 5); return; } const g = support(q.x, q.z, q.y + .5)[0], far = fly(p, dt, q.x, g + 11 + smooth(20, 90, d) * 22, q.z, 21, 1.25), a = Math.abs(wrap(Math.atan2(-(q.x - p.x), -(q.z - p.z)) - p.yaw)); if (!p.aim && far < 36 && a < .5) { p.aim = [q.x, g, q.z]; p.blow = 1.9; }
      if (p.aim) { p.blow -= dt; p.head += (.5 - p.head) * Math.min(1, dt * 5); const u = 1.9 - p.blow, x = p.aim[0] - Math.sin(p.yaw) * (u - .7) * 7, z = p.aim[2] - Math.cos(p.yaw) * (u - .7) * 7; blow(p, dt, x, support(x, z, p.aim[1] + 1)[0] + .4, z, P, 11, 4); if (p.blow <= 0) { p.aim = null; cool(p); set(p, 'sobe', 2.5); p.mt = 1; } } else if (p.mt < 0 || !open(q)) { cool(p); set(p, 'sobe', 2); } return;
    }
    if (p.mode === 'pousa' || p.mode === 'volta') { const home = p.mode === 'volta', t = home ? N : p.spot, far = Math.hypot(t[0] - p.x, t[2] - p.z), e = fly(p, dt, t[0], t[1] + smooth(6, 60, far) * 26 + 1.6, t[2], clamp(far * .55, 3.5, 17), 1.6); if (home && seen && p.anger) { set(p, 'ronda', 1); return; } p.glide *= smooth(4, 24, far); if (far < 20) { const k = 1 - Math.exp(-dt * mix(3, .4, far / 20)); p.x += (t[0] - p.x) * k; p.z += (t[2] - p.z) * k; p.y += (t[1] - p.y) * k * .6; } if (e < 3 && p.y - t[1] < 4) { p.y += (t[1] - p.y) * .3; audio.hit(90, 35, .6, smooth(70, 6, d), .8, 'lowpass'); G.dust(18, p.x, t[1] + .3, p.z, [.5, .42, .34], 2.2, 1.2); G.me.shake = Math.max(G.me.shake, .3 * smooth(40, 6, d)); if (home) { set(p, 'ninho', 60 + R() * 60); } else { set(p, 'chão', 17); p.cool = 1; roar(p, .8); } } else if (p.mt < 0) set(p, 'sobe', 2); }
  }
  // um lugar plano e aberto perto da pessoa, onde caiba o dragão
  function ground(q) { for (let i = 0; i < 14; i++) { const a = R() * 6.28, r = 11 + R() * 7, x = q.x + Math.sin(a) * r, z = q.z + Math.cos(a) * r, y = support(x, z, q.y + 1)[0]; if (Math.abs(y - q.y) > 2) continue; let ok = !G.around(x, z, 3.5, near).length; for (let k = 0; ok && k < 8; k++) { const b = k * .785, u = x + Math.sin(b) * 3.6, v = z + Math.cos(b) * 3.6; if (Math.abs(support(u, v, y + 9)[0] - y) > .9 || roofed(u, y + 1, v)) ok = false; } if (ok) return [x, y, z]; } return null; }

  function tiny(p, dt, P, night) { // bando de pequenos: voa em volta de um ponto, pousa, foge de quem chega; se apanha, o bando todo ataca
    const [q, d] = nearest(p, P); p.mt = (p.mt || 0) - dt; p.anger = Math.max(0, (p.anger || 0) - dt); p.o ||= [p.x, p.z]; if (p.hit) { p.hit = 0; for (const o of L) if (o.k === p.k && Math.hypot(o.x - p.x, o.z - p.z) < 25) { o.anger = 11; o.mode = 'voa'; } } if ((p.say -= dt) < 0) { p.say = 5 + R() * 12; chirp(p, .3); } p.cool -= dt;
    if (p.mode === 'chão' && !p.anger) { const [g] = support(p.x, p.z, p.y); still(p, dt, g); p.sp = 0; p.tilt = 0; p.head += ((Math.sin(G.t * .7 + p.id) > .3 ? .5 : -.1) - p.head) * Math.min(1, dt * 4); if (p.mt < 0 || (q && d < (G.me.crouch && q.me ? 2.2 : 5))) { chirp(p, .5); set(p, 'voa', 8 + R() * 10); p.vy = 3; } return; }
    flap(p, dt, 15); if (p.anger && q && d < 40) { p.near = !p.fire && p.cool > .6; const a = G.t * .9 + p.id, far = fly(p, dt, q.x + Math.sin(a) * 3, q.y + 1.7 + Math.sin(G.t * 2 + p.id) * .5, q.z + Math.cos(a) * 3, d > 6 ? 7 : 3, 4); if (d < 4.6) { p.yaw += clamp(wrap(Math.atan2(-(q.x - p.x), -(q.z - p.z)) - p.yaw), -1, 1) * dt * 5; if (p.cool <= 0) { p.cool = 2.4 + R(); p.blow = .6; } } if (p.blow > 0) { p.blow -= dt; blow(p, dt, q.x, q.y + 1.1, q.z, P, 3, 1); if (p.blow <= 0) cool(p); } else cool(p); return far; } cool(p);
    if (!p.go || p.mt < 0 || Math.hypot(p.go[0] - p.x, p.go[2] - p.z) < 1.5) { const a = R() * 6.28, r = 4 + R() * 12, x = p.o[0] + Math.sin(a) * r, z = p.o[1] + Math.cos(a) * r, land = p.mt < 0 && heightAt(x, z) > .3 && !night; p.go = [x, Math.max(0, heightAt(x, z)) + (land ? 0 : 3 + R() * 5), z, land]; if (p.mt < 0) p.mt = 7 + R() * 6; }
    if (q && d < 4) p.go = [p.x + (p.x - q.x) * 4, p.y + 4, p.z + (p.z - q.z) * 4, false]; const e = fly(p, dt, p.go[0], p.go[1] + (p.go[3] ? .3 : 0), p.go[2], p.go[3] ? clamp(Math.hypot(p.go[0] - p.x, p.go[2] - p.z), 1.4, 4) : 4.6, 2.8); if (p.go[3] && e < 1.6 && p.y - p.go[1] < 1) { p.go = null; set(p, 'chão', 8 + R() * 14); }
  }
  function step(p, dt, P, night) { p.k === 'dragao' ? dragon(p, dt, P) : tiny(p, dt, P, night); }
  // o castelo sempre tem o seu dragão, a não ser que alguém o tenha vencido há pouco
  function nests(P) {
    for (const c of P) for (const s of sites(c.x, c.z, 240)) { if (!s.big || reach(s, c.x, c.z) > 340 || L.some(p => p.k === 'dragao')) continue; const was = G.S.slain?.[s.id]; if (was !== undefined && G.S.time - was < REST) continue; const N = perch(s), p = spawn(N[0], N[2], false, 'dragao', N[1]); p.nest = [s.x, s.z, s.id]; p.yaw = s.a; p.fold = 1; set(p, 'ninho', 25 + R() * 30); L.push(p); return; }
  }
  function fell(p) { if (p.nest) { (G.S.slain ||= {})[p.nest[2]] = Math.round(G.S.time); G.S.got['@dragao'] = 1; ui.say('Você venceu o dragão!', 5); roar(p, .8); } }
  return { step, nests, fell, roar };
}
