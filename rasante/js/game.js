import * as T from '../vendor/three.module.min.js';
import { clamp, mix, smooth, hash, roadX, roadSlope, roadCurve, groundAt, heightAt, lakeMask, biome, slotItems, SLOT, RACE } from './world.js';
import { THRUST } from './skimodel.js';

export const CRUISE = 61, TURBO = 88, HOVER = .5;
export const LIVERY = [ // cor 1, cor 2, chama
  ['#ff4d08', '#f3efe8', '#ff8a3c'], ['#0b4fd6', '#e9edf2', '#5fb4ff'], ['#f2f0ea', '#c4121c', '#ff7a5a'],
  ['#f0b400', '#141414', '#ffc36a'], ['#0d7d52', '#e8e2cc', '#8affc0'], ['#7a0f22', '#d9c7a0', '#ff9a7a'],
];
export const NAMES = ['Você', 'Caio', 'Iara', 'Tuca', 'Bento', 'Nina'];

export class Rider {
  constructor(i) { this.i = i; this.pos = new T.Vector3(); this.rot = new T.Euler(0, 0, 0, 'YXZ'); this.mat = new T.Matrix4(); this.prev = []; this.reset(0, 0); }
  reset(s, u) { Object.assign(this, { s, u, v: 0, uv: 0, st: 0, vy: 0, h: HOVER, roll: 0, pitch: 0, lean: 0, thrust: .15, boost: 0, padT: 0, hitT: 0, air: false, airT: 0, energy: .35, acc: 0, done: 0, tgt: u, think: 0, wantBoost: false, prev: [] }); this.y = groundAt(s, u) + HOVER; this.head = Math.atan(roadSlope(s)); this.place(); }
  // steer -1..1, turbo, freio; vmax = velocidade de cruzeiro desejada
  step(dt, steer, turbo, brake, vmax, ev) {
    const wet = lakeMask(this.s, this.u), ice = biome(this.s), off = Math.abs(this.u) > 10.2;
    this.st += (steer - this.st) * (1 - Math.exp(-9 * dt));
    this.padT = Math.max(0, this.padT - dt); this.hitT = Math.max(0, this.hitT - dt);
    const bo = this.padT > 0 || (turbo && this.energy > 0); if (turbo && this.padT <= 0) this.energy = Math.max(0, this.energy - dt * .24);
    this.boost += ((bo ? 1 : 0) - this.boost) * (1 - Math.exp(-5 * dt));
    let tv = mix(vmax, vmax * TURBO / CRUISE, this.boost); if (off && wet < .3) tv *= .66; if (brake) tv = 18; if (wet > .5) tv *= 1.03;
    const k = tv > this.v ? (bo ? 1.25 : .62) : brake ? 1.9 : 1.1; this.v += (tv - this.v) * (1 - Math.exp(-k * dt));
    const grip = this.air ? .7 : mix(mix(5.2, 2.7, ice), 3.1, wet), ut = this.st * (6 + this.v * .19);
    this.uv += (ut - this.uv) * (1 - Math.exp(-grip * dt));
    if (!this.air) this.uv -= roadCurve(this.s) * this.v * this.v * 1.7 * dt * (1 + ice * .35);
    const sl = roadSlope(this.s), dir = Math.atan2(this.uv, Math.max(this.v, 12));
    this.s += this.v * Math.cos(dir) / Math.sqrt(1 + sl * sl) * dt; this.u += this.uv * dt;
    const lim = wet > .4 ? 26 : 14.6; if (Math.abs(this.u) > lim) { const o = Math.abs(this.u) - lim; this.uv -= Math.sign(this.u) * o * 42 * dt; if (o > 2.4) { this.u = Math.sign(this.u) * (lim + 2.4); this.uv *= -.3; } }
    // colchão de ar: mola perto do chão, queda livre longe dele
    const g0 = groundAt(this.s + 1.3, this.u), g1 = groundAt(this.s - 1.3, this.u), g = Math.max((g0 + g1) / 2, groundAt(this.s, this.u) - .1), gs = (g0 - g1) / 2.6, gv = gs * this.v;
    let h = this.y - g; const was = this.air;
    if (h < HOVER + .55) { const a = (HOVER - h) * 78 + (gv - this.vy) * 10; this.vy += Math.max(a, -19) * dt; } else this.vy -= 17 * dt;
    this.y += this.vy * dt; h = this.y - g; if (h < .12) { this.y = g + .12; this.vy = Math.max(this.vy, gv); h = .12; }
    this.air = h > 1.25; this.airT = this.air ? this.airT + dt : this.airT; this.h = h;
    if (was && !this.air) { ev?.('land', Math.min(1, this.airT * 1.1)); this.airT = 0; }
    this.gy = g;
    const head = Math.atan(sl) + dir * .95; this.head = head;
    this.roll += (-this.st * .46 - clamp(this.uv * .006, -.12, .12) - this.roll) * (1 - Math.exp(-7 * dt));
    this.pitch += ((this.air ? clamp(this.vy * .022, -.22, .22) : Math.atan(gs) * .9) + (this.boost * .05 - (brake ? .07 : 0)) - this.pitch) * (1 - Math.exp(-9 * dt));
    this.lean += (this.st * .55 - this.lean) * (1 - Math.exp(-6 * dt));
    this.thrust += ((brake ? .12 : .34 + .22 * (this.v < vmax * .9 ? 1 : 0) + this.boost * .6) - this.thrust) * (1 - Math.exp(-6 * dt));
    this.place();
  }
  idle(dt, t) { this.y = groundAt(this.s, this.u) + HOVER + Math.sin(t * 2.1 + this.i) * .035; this.gy = this.y - HOVER; this.roll = Math.sin(t * 1.3 + this.i * 2) * .018; this.thrust += (.22 - this.thrust) * dt * 3; this.place(); }
  place() { this.pos.set(roadX(this.s) + this.u, this.y, -this.s); this.rot.set(this.pitch, -this.head, this.roll); this.mat.makeRotationFromEuler(this.rot).setPosition(this.pos); }
}

// Piloto automático dos rivais e da demonstração
export function think(r, dt, rocks, all, player, race) {
  r.think -= dt;
  if (r.think <= 0) { r.think = .8 + Math.random() * 1.6; r.tgt = (Math.random() - .5) * 11; r.wantBoost = r.energy > .4 && Math.random() < .35; if (Math.random() < .5) { const k = Math.round((r.s + 60 - 250) / SLOT); const it = slotItems(k).find(i => i.t !== 'rock' && i.s > r.s + 10); if (it) r.tgt = it.u; } }
  let tgt = r.tgt;
  for (const k of rocks) { const d = k.s - r.s; if (d > 0 && d < 58) { const gap = k.r + 1.7, off = tgt - k.u; if (Math.abs(off) < gap || Math.abs(r.u - k.u) < gap) tgt = k.u + (r.u >= k.u ? (k.u > 5.5 ? -1 : 1) : (k.u < -5.5 ? 1 : -1)) * (gap + .5); } }
  for (const o of all) if (o !== r) { const d = o.s - r.s; if (d > 0 && d < 12 && Math.abs(o.u - r.u) < 1.9) tgt = r.u + (r.u > o.u ? 3 : -3); }
  tgt = clamp(tgt, -8, 8); const want = clamp((tgt - r.u) * .28 - r.uv * .05 + roadCurve(r.s) * r.v * r.v * .05, -1, 1);
  r.energy = Math.min(1, r.energy + dt * .035); if (r.energy < .05) r.wantBoost = false;
  let vm = 60 + r.i * 1.5 + Math.sin(r.s * .004 + r.i * 2) * 1.6;
  if (race && player) { const gap = player.s - r.s; vm += clamp(gap * .08, -10, 14 + r.i); }
  r.step(dt, want, r.wantBoost, false, vm);
}

const V = new T.Vector3();
export function emitTrail(r, dt, t, P, camD, rate) { // o que cada propulsor levanta do chão
  const b = biome(r.s), wet = lakeMask(r.s, r.u), frozen = r.s > 3300, near = clamp(1.6 - r.h, 0, 1); if (r.v < 4 || near <= 0) return;
  const sn = smooth(.2, .75, b), pw = r.v / 62 * (1 + r.boost * .7) * near;
  r.acc += dt * rate * pw * (wet > .5 && frozen ? .55 : 1); let n = Math.min(18, Math.floor(r.acc)); r.acc -= Math.floor(r.acc);
  const ch = Math.cos(r.head), sh = Math.sin(r.head), g = r.gy ?? r.y - HOVER;
  while (n-- > 0) {
    const k = Math.floor(Math.random() * 3), q = THRUST[k], side = q[0] ? Math.sign(q[0]) : (Math.random() < .5 ? -1 : 1), grain = Math.random() < (wet > .5 && !frozen ? .5 : .34), jit = Math.random() * r.v * dt;
    V.set(q[0] * 1.05, 0, q[2] - .35).applyMatrix4(r.mat); const x = V.x - sh * jit, z = V.z + ch * jit, y = Math.max(g, 0) + .08;
    const out = side * (3 + Math.random() * 7.5) * (.6 + pw * .5) + r.uv * .25, back = r.v * (.72 + Math.random() * .3), up = (1 + Math.random() * 3) * (.5 + pw * .6);
    let c; if (wet > .5 && !frozen) c = [.72, .80, .84]; else { const d = .8 + Math.random() * .4; c = [mix(.62, .9, sn) * d, mix(.33, .94, sn) * d, mix(.17, 1, sn) * d]; }
    P.emit(x, y, z, ch * out + sh * back, grain ? up * 1.9 : up, sh * out - ch * back, grain ? .5 + Math.random() * .4 : .55 + Math.random() * .75, c[0], c[1], c[2], grain ? -(.018 + Math.random() * .035) : .30 + Math.random() * .34, t - Math.random() * dt);
  }
}
export function burst(r, t, P, n, f = 1) { const sn = smooth(.2, .75, biome(r.s)); for (let i = 0; i < n; i++) { const a = Math.random() * 6.283, q = (2 + Math.random() * 6) * f, gr = i % 3 === 0; P.emit(r.pos.x + Math.cos(a) * .6, (r.gy ?? r.y) + .1, r.pos.z + Math.sin(a) * .6, Math.cos(a) * q + Math.sin(r.head) * r.v * .4, 1 + Math.random() * 3 * f, Math.sin(a) * q - Math.cos(r.head) * r.v * .4, .5 + Math.random() * .7, mix(.62, .9, sn), mix(.33, .94, sn), mix(.17, 1, sn), gr ? -.05 : .4 + Math.random() * .4, t); } }
export { RACE, smooth, hash, heightAt };
