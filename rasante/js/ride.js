import { clamp, smooth, heightAt, biome, around } from './world.js';
import { cave } from './places.js';
import { KINDS } from './creatures.js';

// Cavalo e carroça. Quem monta tira o cavalo da lista de bichos e passa a ser o dono dele (me.ride); ao descer, ele volta para a lista.
// A carroça é uma peça como as outras (tem 24 espaços de carga) e, atrelada, é puxada pela ponta dos varais.
export const FEED = ['milho', 'abobora', 'pequi'], NOSE = 1.35, SHAFT = 2.35; // do meio do cavalo até a garupa; do meio da carroça até a ponta dos varais
const R = Math.random, wrap = a => ((a % 6.2832) + 9.4248) % 6.2832 - 3.1416;
export const hitch = c => [c.x - Math.sin(c.a) * SHAFT, c.z - Math.cos(c.a) * SHAFT]; // onde fica a garupa do cavalo
const post = c => [c.x - Math.sin(c.a) * (SHAFT + NOSE), c.z - Math.cos(c.a) * (SHAFT + NOSE)];

export function makeRide({ G, me, inp, audio, ui, parts, support, push }) {
  const near = [], carts = r => G.S.pieces.filter(p => p.k === 'carroca' && Math.hypot(p.x - G.S.x, p.z - G.S.z) < r), tame = (x, z, r) => { let b = null, d = r; for (const p of G.pigs) if (p.tame && !p.dead) { const q = Math.hypot(p.x - x, p.z - z); if (q < d) { d = q; b = p; } } return b; };
  const free = c => !G.friends().some(f => f.cart === c.i);
  function mount(p) {
    const S = G.S, c = carts(9).find(c => { const [x, z] = post(c); return free(c) && Math.hypot(p.x - x, p.z - z) < 1.6; }); G.pigs.splice(G.pigs.indexOf(p), 1); if (!G.owner()) G.send('mn', p.id);
    me.ride = { id: p.id, x: p.x, y: p.y, z: p.z, a: p.yaw, v: 0, vy: 0, ph: p.ph, sp: 0, sc: p.sc, pit: 0, roll: 0, ground: true, cart: null }; if (c) tie(c); me.line = null; me.vx = me.vz = me.vy = 0; S.yaw = p.yaw; S.pitch = -.08; S.rode = 1; audio.hit(420, 200, .3, .35, 1); neigh(.35); G.built = 1;
    if (!G.told.ride) { G.told.ride = 1; ui.say('O direcional anda e vira. Empurre até o fim para galopar', 4); }
  }
  function leave() {
    const p = me.ride, S = G.S; if (!p) return; me.ride = null; const s = p.cart ? 2.1 : 1.15, b = { x: p.x + Math.cos(p.a) * s, z: p.z - Math.sin(p.a) * s, y: p.y }; if (p.cart) { b.x = p.cart.x + Math.cos(p.cart.a) * 1.9; b.z = p.cart.z - Math.sin(p.cart.a) * 1.9; } push(b, .32, 1.7, around(b.x, b.z, 4)); S.x = b.x; S.z = b.z; S.y = support(S.x, S.z, p.y + .6)[0]; me.vy = 0; me.speed = 0; drop(p.cart); park(p.x, p.z, p.a, p.sc);
  }
  const drop = c => { if (!c) return; c.pit = c.pit || 0; G.setPiece(c, { x: +c.x.toFixed(2), y: +c.y.toFixed(2), z: +c.z.toFixed(2), a: +c.a.toFixed(3) }); };
  // o cavalo volta a ser um bicho parado ali; no mundo de um amigo quem guarda é o dono do mundo
  function park(x, z, a, sc) { if (!G.owner()) return G.send('dm', +x.toFixed(1), +z.toFixed(1), +a.toFixed(2)); const h = G.mobs.spawn(x, z, true, 'cavalo', support(x, z, G.S.y + 1)[0]); h.tame = 1; h.yaw = h.ty = a; h.st = 'olha'; h.w = 4; if (sc) h.sc = sc; G.pigs.push(h); }
  function tie(c) { me.ride.cart = c; G.S.hauled = 1; audio.hit(700, 300, .2, .4, 2); audio.hit(500, 200, .2, .3, 2, 'bandpass', .12); }
  function bring(c) { const p = tame(c.x, c.z, 14); if (!p) return; const [x, z] = post(c); if (G.owner()) Object.assign(p, { x, z, y: support(x, z, c.y + 1)[0], yaw: c.a, ty: c.a, sp: 0, st: 'olha', w: 6 }); else G.send('hc', p.id, +x.toFixed(1), +z.toFixed(1), +c.a.toFixed(2)); audio.hit(700, 300, .2, .4, 2); neigh(.2); }
  function feed(p) { const s = G.held(); G.spend(); G.inv = 1; audio.eat(); if (!G.owner()) { G.send('fd', p.id); ui.say('O cavalo comeu da sua mão'); return; } fed(p); ui.say(p.tame ? 'O cavalo confia em você: já dá para montar' : `Ele gostou. Ofereça mais ${s ? 'uma vez' : 'comida'}`, 3); }
  function fed(p) { p.trust = (p.trust || 0) + 1; p.st = 'pasta'; p.w = 6; if (p.trust >= 2 && !p.tame) { p.tame = 1; p.home = true; neigh(.4); } for (let i = 0; i < 5; i++) parts.emit(p.x + (R() - .5), p.y + 1.7 + R() * .5, p.z + (R() - .5), 0, .7, 0, 1.2, .9, .45, .35, .05, G.t); }
  const neigh = v => { audio.tone(620, 980, .16, v * .5, 'sawtooth'); audio.tone(980, 420, .7, v * .45, 'sawtooth', .15); audio.hit(1700, 700, .7, v * .5, 1.6, 'bandpass', .12); };

  function step(dt) {
    const p = me.ride, S = G.S, c = p.cart, l = Math.min(1, Math.hypot(inp.mx, inp.mz)), mz = Math.abs(inp.mz) < .2 ? 0 : inp.mz, top = c ? 7.6 : 11.6, want = mz > 0 ? (l > .93 && S.food > 4 ? top : l * top * .48) : mz * 2.2;
    p.v += (want - p.v) * (1 - Math.exp(-(Math.abs(want) > Math.abs(p.v) ? 1.5 : 3.2) * dt)); const da = -inp.mx * (c ? .85 + .35 * smooth(0, 3, Math.abs(p.v)) : 1.9) * (c && Math.abs(p.v) < .3 ? .25 : 1) * dt * (p.v < -.3 ? -1 : 1); p.a += da; S.yaw += da; if (p.v > 2) S.yaw += wrap(p.a - S.yaw) * (1 - Math.exp(-1.2 * dt));
    const fx = -Math.sin(p.a), fz = -Math.cos(p.a), s = p.v < 0 ? -1 : 1, b = { x: p.x + fx * p.v * dt, z: p.z + fz * p.v * dt, y: p.y }, aX = p.x + fx * s * 1.3, aZ = p.z + fz * s * 1.3, ah = support(aX, aZ, p.y)[0], wet = heightAt(aX, aZ) < -.85 && biome(aX, aZ) < .42;
    if (Math.abs(p.v) > .05 && (wet || (p.ground && ah - p.y > 1.25) || cave.over(aX, aZ))) { if ((wet || cave.over(aX, aZ)) && !(G.told.balk > G.t)) { G.told.balk = G.t + 6; neigh(.25); ui.say(wet ? 'O cavalo não entra na água funda' : 'O cavalo não entra na mina'); } b.x = p.x; b.z = p.z; p.v = 0; }
    for (const e of [.85, -.6]) { const n = { x: b.x + fx * e, z: b.z + fz * e, y: b.y }; if (G.mobs.block(n, .42, 2.2)) { b.x = n.x - fx * e; b.z = n.z - fz * e; b.bump = n.bump; } } push(b, .62, 2, around(b.x, b.z, 5, near)); const got = Math.hypot(b.x - p.x, b.z - p.z), asked = Math.abs(p.v) * dt; if (b.bump && got < asked * .5) p.v *= Math.exp(-9 * dt);
    p.x = b.x; p.z = b.z; const [g, mat] = support(p.x, p.z, p.y, near); if (inp.jump && p.ground && !c) { p.vy = 6.2; p.ground = false; audio.step(mat, 1); } p.vy -= 15 * dt; p.y += p.vy * dt; if (p.y <= g || (p.ground && p.vy <= 0 && p.y - g < .55)) { if (!p.ground && p.vy < -4) { audio.step(mat, 1); G.dust(4, p.x, p.y + .1, p.z, biome(p.x, p.z) > .5 ? [.8, .85, .95] : [.42, .2, .1], .4); if (p.vy < -13) G.hurt((-p.vy - 12) * 6, 'A queda foi alta demais'); } p.y = Math.abs(g - p.y) < .5 && p.ground ? p.y + (g - p.y) * (1 - Math.exp(-18 * dt)) : g; p.vy = 0; p.ground = true; } else p.ground = false;
    const e = 1.05, h0 = support(p.x + fx * e, p.z + fz * e, p.y + .3)[0], h1 = support(p.x - fx * e, p.z - fz * e, p.y + .3)[0]; p.pit += ((p.ground ? clamp(Math.atan2(h0 - h1, 2 * e), -.5, .5) : clamp(p.vy * .06, -.3, .3)) - p.pit) * (1 - Math.exp(-8 * dt)); p.roll += (-inp.mx * smooth(2, 11, Math.abs(p.v)) * .13 - p.roll) * (1 - Math.exp(-5 * dt)); p.sp = Math.abs(p.v);
    const f0 = Math.floor(p.ph / Math.PI * 2); if (p.ground) p.ph += p.sp * dt * KINDS.cavalo.step[p.sp > 3 ? 2 : 1]; if (Math.floor(p.ph / Math.PI * 2) !== f0 && p.sp > .4) { const v = p.sp > 6 ? .3 : .17, stone = mat === 'pedra' || mat === 'madeira'; audio.hit(stone ? 1500 : 420, stone ? 700 : 150, .07, v, stone ? 2.2 : .9); if (p.sp > 6) G.dust(1, p.x - fx * .8, p.y + .08, p.z - fz * .8, biome(p.x, p.z) > .5 ? [.8, .85, .95] : [.42, .2, .1], .4, .6); }
    if (c) haul(c, p, dt); S.x = p.x; S.z = p.z; S.y = p.y; me.speed = p.sp; me.run = p.sp > 6 ? .6 : 0; me.ground = me.swim = false; me.vx = me.vz = me.vy = 0; S.food = Math.max(0, S.food - me.run * dt * .02);
  }
  function haul(c, p, dt) { // a carroça segue a garupa: ponta dos varais presa, rodas atrás
    const X = p.x + Math.sin(p.a) * NOSE, Z = p.z + Math.cos(p.a) * NOSE, was = [c.x, c.z]; let a = Math.atan2(c.x - X, c.z - Z); a = p.a + clamp(wrap(a - p.a), -1.15, 1.15); const b = { x: X + Math.sin(a) * SHAFT, z: Z + Math.cos(a) * SHAFT, y: c.y }, x = b.x, z = b.z; G.mobs.block(b, .9, 1.8); push(b, .85, 1.4, around(b.x, b.z, 4, near)); if (Math.hypot(b.x - x, b.z - z) > .02) { p.v *= Math.exp(-3 * dt); a = Math.atan2(b.x - X, b.z - Z); if (Math.hypot(b.x - x, b.z - z) > .5 && p.v > 0) p.v *= Math.exp(-16 * dt); }
    c.a = a; c.x = X + Math.sin(a) * SHAFT; c.z = Z + Math.cos(a) * SHAFT; const h0 = support(c.x + Math.cos(a) * .85, c.z - Math.sin(a) * .85, c.y + .5)[0], h1 = support(c.x - Math.cos(a) * .85, c.z + Math.sin(a) * .85, c.y + .5)[0], h = (h0 + h1) / 2; c.y += (h - c.y) * (1 - Math.exp(-14 * dt)); c.pit = clamp(Math.atan2(p.y - c.y, SHAFT + NOSE), -.5, .5); c.lean = (c.lean || 0) + (Math.atan2(h0 - h1, 1.7) - (c.lean || 0)) * (1 - Math.exp(-9 * dt)); c.bx = null;
    const d = (c.x - was[0]) * -Math.sin(a) + (c.z - was[1]) * -Math.cos(a); c.roda = (c.roda || 0) + d / .62; c.rang = (c.rang || 0) + Math.abs(d); if (c.rang > 1.6) { c.rang = 0; audio.tone(240 + R() * 60, 190, .16, .03, 'sawtooth'); audio.hit(300, 130, .1, .12, .8, 'lowpass'); }
  }
  // [texto do botão, ação] para o que está na mira
  function act(p, s) {
    if (me.ride) return ['Descer', leave]; const r = G.ray; if (r.k === 'pig' && r.t < 4 && r.ref.k === 'cavalo') { const h = r.ref; if (h.tame) return ['Montar', () => mount(h)]; if (FEED.includes(s?.id)) return ['Alimentar', () => feed(h)]; return ['Montar', () => { ui.say('Ele ainda é arisco: ofereça milho, abóbora ou pequi', 4); audio.no(); }]; }
    if (p?.k !== 'carroca') return null; const [x, z] = post(p), h = tame(x, z, 1.6); return h ? ['Subir', () => mount(h)] : tame(p.x, p.z, 14) ? ['Atrelar', () => bring(p)] : ['Carga', () => ui.chest(p)];
  }
  function alt() {
    const r = me.ride; if (r) { if (r.cart) return ['Soltar carroça', () => { const c = r.cart; r.cart = null; drop(c); audio.hit(500, 200, .2, .4, 2); }]; const c = carts(6).find(free); return c ? ['Atrelar', () => tie(c)] : null; }
    const p = G.ray.k === 'piece' && G.ray.t < 3.8 ? G.ray.ref : null; return p?.k === 'carroca' && act(p)?.[0] !== 'Carga' ? ['Carga', () => ui.chest(p)] : null;
  }
  return { step, leave, act, alt, fed, park, neigh, hitched: p => G.S.pieces.some(c => { if (c.k !== 'carroca') return false; const [x, z] = post(c); return Math.hypot(p.x - x, p.z - z) < 1.6; }) };
}
