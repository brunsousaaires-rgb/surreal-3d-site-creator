import { ITEMS } from './items.js';
import { KINDS } from './creatures.js';
import { cell, dig, isGone, remove, plant, planted } from './world.js';

// Jogar com amigos, sem servidor próprio: cada pessoa mostra aos outros um pequeno estado (até 4 KB) que vai mudando.
// Posição vai sempre a mais nova. O que não pode se perder (quebrou, construiu, bateu) fica numa fila numerada até todos confirmarem.
// O dono do mundo cuida dos bichos; quem visita recebe o mundo em pedaços e guarda à parte só a própria mochila.
const WIN = 1100, CHUNK = 1900, KN = Object.keys(KINDS), num = (v, m = 1e5) => (Number.isFinite(v) && Math.abs(v) <= m ? v : null);
const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); }, un64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const pipe = async (u, T) => new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(T)).arrayBuffer());
const zip = async o => b64(await pipe(new TextEncoder().encode(JSON.stringify(o)), new CompressionStream('deflate-raw')));
async function unzip(s) { const rd = new Blob([un64(s)]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), out = []; let n = 0; for (;;) { const { done, value } = await rd.read(); if (done) break; if ((n += value.length) > 6e6) throw new Error('grande demais'); out.push(value); } return JSON.parse(await new Blob(out).text()); }
const slots = L => (Array.isArray(L) ? L.slice(0, 24) : []).map(s => (s && Object.hasOwn(ITEMS, s.id) && num(s.n, 99) > 0 ? { id: s.id, n: Math.floor(s.n), ...(ITEMS[s.id].dur ? { d: num(s.d, 999) || ITEMS[s.id].dur } : {}) } : null));
// tudo o que chega de fora é conferido antes de entrar no mundo
function piece(p) { if (!p || typeof p !== 'object' || !Object.hasOwn(ITEMS, p.k) || !ITEMS[p.k].put || typeof p.i !== 'string' || p.i.length > 12) return null; for (const k of ['x', 'y', 'z', 'a']) if (num(p[k]) === null) return null; const o = { k: p.k, i: p.i, x: p.x, y: p.y, z: p.z, a: p.a }; if (p.w) o.w = 1; if (p.open) o.open = true; if (p.crop === 'milho' || p.crop === 'abobora') { o.crop = p.crop; o.g = Math.min(1, Math.max(0, num(p.g) ?? 0)); } if (p.k === 'bau' || p.k === 'carroca') { o.inv = slots(p.inv); while (o.inv.length < 24) o.inv.push(null); } return o; }

export function makeNet({ G, props, terrain, ui, onlist, onenter, onleave }) {
  let room = null, user = null, me = '', host = '', open = true, playing = false, tick = 0, wait = 0, gone = 0; const names = new Map(), M = new Map(); // M: quem está no mesmo mundo que eu
  let out = [], seq = 0, dump = null, joining = null; const seen = {}; // seen: até onde li a fila de cada um
  const peers = () => (room ? room.peers().filter(p => !p.sameTab && p.kind === 'viewer') : []), P = p => p.presence || {}, find = id => peers().find(p => p.peer === id);
  const name = id => names.get(find(id)?.by) || 'Amigo';
  const same = p => { const q = P(p); return host ? (p.peer === host || q.w === host) : q.w === me && me; };
  async function start() {
    try { [room, user] = await Promise.all([window.claude?.use?.('room'), window.claude?.use?.('user')]); } catch { room = null; } if (!room || !window.CompressionStream) { room = null; return; }
    room.onPeers(({ peers: L, left }) => { me ||= L.find(p => p.sameTab)?.peer || ''; for (const p of left) if (p.peer === host) gone = 6; learn(L); read(); onlist(worlds()); }, () => { room = null; if (host) quit('A conexão com os amigos caiu'); onlist([]); });
    post({ v: 1 }); onlist(worlds());
  }
  async function learn(L) { const ids = [...new Set(L.map(p => p.by).filter(b => b && !names.has(b)))]; if (!ids.length || !user) return; try { const r = await user.profiles(ids); for (const i of ids) names.set(i, String(r[i]?.name || 'Amigo').slice(0, 22)); onlist(worlds()); } catch { /* sem nome */ } }
  const worlds = () => (host ? [] : peers().filter(p => P(p).v === 1 && P(p).h && !p.isMe).map(p => ({ id: p.peer, name: name(p.peer) })));
  const post = o => room?.presence(o).catch(() => { /* a próxima leva de novo */ });

  // ---------- fila confiável
  G.send = (...a) => { if (!M.size) return; if (a[0] === 'pu' && a[2]?.inv === undefined && out.length > 400) return; out.push([++seq, ...a]); };
  function window_() { let n = 0; const L = []; for (const e of out) { const k = JSON.stringify(e).length; if (L.length && n + k > WIN) break; L.push(e); n += k; if (n > WIN) break; } return L; }
  function trim() { let lo = seq; for (const id of M.keys()) lo = Math.min(lo, num(P(find(id) || {}).a?.[me], 1e9) ?? 0); while (out.length && out[0][0] <= lo) out.shift(); if (out.length > 900) out.splice(0, out.length - 900); }

  // ---------- leitura do que os outros mostram
  function read() {
    if (!room || !me) return; const now = new Set();
    for (const p of peers()) {
      const q = P(p); if (q.v !== 1) continue; if (!playing || !same(p) || joining) { if (joining && p.peer === joining.id) receive(q); continue; } now.add(p.peer); let m = M.get(p.peer);
      if (!m) { M.set(p.peer, m = { id: p.peer, x: 0, y: -99, z: 0, yaw: 0, sp: 0, ph: 0, arm: 0, held: null, wear: 'normal', fresh: 1 }); if (seen[p.peer] === undefined) seen[p.peer] = (num(q.e?.[0]?.[0], 1e9) ?? 1) - 1; ui.say(p.peer === host ? `Você está no mundo de ${name(p.peer)}` : `${name(p.peer)} entrou no mundo`, 3); if (!host && !dump) offer(p.peer); }
      const s = q.s; if (Array.isArray(s) && s.length >= 8 && s.slice(0, 5).every(v => num(v) !== null)) { m.nx = s[0]; m.ny = s[1]; m.nz = s[2]; m.nyaw = s[3]; m.pit = s[4]; m.fl = s[5] | 0; m.held = Object.hasOwn(ITEMS, s[6]) ? s[6] : null; m.wear = ['leve', 'normal', 'quente'][s[7]] || 'normal'; m.sk = Array.isArray(s[8]) && s[8].length === 6 && s[8].every(v => num(v) !== null) ? s[8] : null; m.cart = m.sk && typeof s[9] === 'string' ? s[9] : null; m.ck = m.cart && Array.isArray(s[10]) && s[10].length === 4 && s[10].every(v => num(v) !== null) ? s[10] : null; if (m.fresh) { m.fresh = 0; m.x = m.nx; m.y = m.ny; m.z = m.nz; m.yaw = m.nyaw; } }
      if (Array.isArray(q.e)) for (const e of q.e) { if (!Array.isArray(e) || num(e[0], 1e9) === null || e[0] <= seen[p.peer]) continue; seen[p.peer] = e[0]; try { apply(p.peer, e[1], e.slice(2)); } catch (x) { console.warn('mensagem de amigo ignorada', x); } }
      if (p.peer === host && Array.isArray(q.m)) mobs(q.m);
      if (dump && dump.to === p.peer && q.k && q.k[0] === dump.id && q.k[1] === dump.i) { dump.i++; if (dump.i >= dump.L.length) dump = null; }
      if (!host && !dump && q.ask === 1) offer(p.peer);
    }
    for (const [id, m] of M) if (!now.has(id)) { M.delete(id); if (!host && m.sk) G.rd.park(m.sk[0], m.sk[2], m.sk[3]); if (id !== host) ui.say(`${names.get(id) || 'Seu amigo'} saiu do mundo`); } trim();
  }
  function apply(from, t, a) {
    const S = G.S, by = i => S.pieces.find(p => p.i === a[i]);
    if (t === 'pp') { const p = piece(a[0]); if (p && !S.pieces.some(o => o.i === p.i) && S.pieces.length < 6000) G.addPiece(p, true); }
    else if (t === 'pu') { const p = by(0), o = a[1]; if (!p || !o || typeof o !== 'object') return; const c = piece({ ...G.pack(p), ...o }), n = {}; if (!c) return; for (const k of ['x', 'y', 'z', 'a', 'open', 'g', 'inv']) if (k in o) n[k] = c[k]; if ('crop' in o) { n.crop = c.crop || ''; n.g = c.g || 0; } if ('open' in o) n.open = !!o.open; G.setPiece(p, n, true); if (G.box === p) G.inv = 1; }
    else if (t === 'pr') { const p = by(0); if (p) G.delPiece(p, true); }
    else if (t === 'dg') { if (num(a[0]) === null || num(a[1]) === null) return; dig(a[0], a[1], a[2] > 0 ? .4 : -.5); terrain.touch(a[0], a[1], 2); props.clearGrass(); G.dirty = true; }
    else if (t === 'rm') { const id = String(a[0]); let o = planted().find(p => p.id === id); if (!o && id[0] !== 'm') { const [i, j] = id.split(',').map(Number); if (num(i) === null || num(j) === null) return; o = cell(i, j).find(q => q.id === id); } if (o) { if (!isGone(o)) G.broke(o, true); } else if (/^m[\w,.:-]{1,24}$/.test(id)) remove({ id }); G.dirty = true; }
    else if (t === 'pl') { const o = a[0]; if (o && num(o.x) !== null && num(o.z) !== null && (o.t === 'tree' || o.t === 'pine')) { const p = plant(o.t, o.x, o.z, S.time); p.id = String(o.id).slice(0, 24); p.r = num(o.r) ?? 0; p.v = Math.min(.98, num(o.v) ?? .5); p.full = Math.min(1.5, num(o.full) ?? 1); G.dirty = true; } }
    else if (t === 'ds') { const [net, id, n, d, ...r] = a; if (typeof net !== 'string' || !Object.hasOwn(ITEMS, id) || !(num(n, 99) > 0) || r.length < 5 || r.some(v => num(v) === null)) return; G.drops.push({ id, n, net, ...(d >= 0 && ITEMS[id].dur ? { d: Math.min(d, ITEMS[id].dur) } : {}), x: r[0], y: r[1], z: r[2], vx: r[3], vy: 1.8, vz: r[4], a: 0, t: -1 }); }
    else if (t === 'dk') { const i = G.drops.findIndex(d => d.net === a[0]); if (i >= 0) { if (num(a[1], 99) > 0) G.drops[i].n = a[1]; else G.drops.splice(i, 1); } }
    else if (t === 'mt') { if (a[0] === me && Object.hasOwn(KINDS, a[1]) && a.slice(2, 5).every(v => num(v) !== null)) G.mobs.loot(a[1], a[2], a[3], a[4]); }
    else if (t === 'at') { if (a[0] === me && from === host && Object.hasOwn(KINDS, a[2])) G.hurt(Math.min(30, Math.max(0, num(a[1]) ?? 0)), `${KINDS[a[2]].name} pegou você`); }
    else if (t === 'mn' && !host) { const i = G.pigs.findIndex(p => p.id === a[0] && p.tame); if (i >= 0) G.pigs.splice(i, 1); }
    else if (t === 'dm' && !host) { if (a.slice(0, 3).every(v => num(v) !== null) && a.length >= 3 && G.pigs.filter(p => p.tame).length < 60) G.rd.park(a[0], a[1], a[2]); }
    else if (t === 'fd' && !host) { const p = G.pigs.find(p => p.id === a[0]); if (p?.k === 'cavalo' && !p.dead) G.rd.fed(p); }
    else if (t === 'hc' && !host) { const p = G.pigs.find(p => p.id === a[0] && p.tame); if (p && a.slice(1, 4).every(v => num(v) !== null) && Math.hypot(a[1] - p.x, a[2] - p.z) < 25) Object.assign(p, { x: a[1], z: a[2], yaw: a[3], ty: a[3], sp: 0, st: 'olha', w: 6 }); }
    else if (t === 'ht' && !host) { const p = G.pigs.find(p => p.id === a[0]), f = M.get(from); if (p && !p.dead && f) G.mobs.strike(p, Math.min(20, Math.max(0, num(a[1]) ?? 0)), f, f); }
  }
  function mobs(L) { for (const r of L.slice(0, 24)) { if (!Array.isArray(r) || r.length < 7 || r.some(v => num(v, 1e7) === null) || !KN[r[1]]) continue; const [id, k, x, y, z, a, f] = r; let p = G.pigs.find(p => p.id === id); if (!p) { p = G.mobs.spawn(x / 10, z / 10, false, KN[k], y / 10); p.id = id; p.yaw = a / 50; G.pigs.push(p); } p.nx = x / 10; p.ny = y / 10; p.nz = z / 10; p.ty = a / 50; p.nd = f & 1; p.tame = f & 4 ? 1 : 0; p.air = f & 8; p.blaze = f & 16; if (f & 2 && p.hurt < .3) p.hurt = .8; p.age = 0; } }

  // ---------- mundo indo para quem chega
  async function offer(to) {
    const id = Math.random().toString(36).slice(2, 8); dump = { to, id, i: 0, L: [] }; const s = G.save(), w = { world: s.world, pieces: s.pieces, seen: s.seen, time: s.time, at: [s.x, s.y, s.z], q: { ...seen, [me]: seq } };
    try { const z = await zip(w); if (dump?.id !== id) return; for (let i = 0; i < z.length; i += CHUNK) dump.L.push(z.slice(i, i + CHUNK)); } catch { dump = null; }
  }
  function receive(q) {
    const d = q.d; if (!Array.isArray(d) || d[0] !== me || joining.done || typeof d[4] !== 'string' || !(d[3] > 0 && d[3] < 1500)) return; if (joining.dump !== d[1]) { joining.dump = d[1]; joining.L = []; }
    if (d[2] === joining.L.length) { joining.L.push(d[4]); wait = 0; ui.join?.(joining.L.length / d[3]); } post({ k: [d[1], joining.L.length - 1], ask: null }); if (joining.L.length === d[3]) { joining.done = 1; enter(joining.L.join(''), joining.id); }
  }
  async function enter(z, id) {
    let w; try { w = await unzip(z); if (!w?.world || !Array.isArray(w.pieces)) throw 0; } catch { return quit('Não deu para abrir o mundo do seu amigo'); } if (!joining || joining.id !== id) return;
    const W = w.world, ok = { seed: num(W.seed, 1e9) ?? 1, start: num(W.start, 100) ?? 0, cast: num(W.cast, 60) ?? 0, flats: (Array.isArray(W.flats) ? W.flats : []).slice(0, 60).filter(f => Array.isArray(f) && f.length === 3 && f.every(v => num(v) !== null)), off: (W.off || []).filter(s => typeof s === 'string').slice(0, 400), edits: (W.edits || []).filter(e => Array.isArray(e) && num(e[0], 1e10) !== null && num(e[1], 7) !== null), gone: (W.gone || []).filter(s => typeof s === 'string' && s.length < 32), plants: (W.plants || []).filter(p => p && ['tree', 'pine'].includes(p.t) && ['x', 'y', 'z', 'full', 'sc', 'r', 'v', 'born'].every(k => num(p[k], 1e9) !== null)).map(p => ({ id: String(p.id).slice(0, 24), t: p.t, x: p.x, y: p.y, z: p.z, full: p.full, sc: p.sc, sy: 1, r: p.r, v: p.v, born: p.born })) };
    for (const k in seen) delete seen[k]; for (const k in w.q || {}) if (num(w.q[k], 1e9) !== null) seen[k] = w.q[k]; host = id; out = []; joining = null; const by = find(id)?.by || '';
    onenter({ world: ok, pieces: w.pieces.map(piece).filter(Boolean), seen: Object.fromEntries(Object.keys(w.seen || {}).slice(0, 2000).map(k => [k, 1])), time: num(w.time, 1e9) ?? 0 }, (w.at || []).every(v => num(v) !== null) && w.at?.length === 3 ? w.at : [0, 0, 0], by); playing = true; post({ w: host, h: null, k: null }); read();
  }
  function quit(why, quiet) { const was = host || joining; host = ''; joining = null; dump = null; M.clear(); out = []; gone = 0; post({ w: null, k: null, e: null, m: null, d: null, s: null, ask: null }); G.pigs.length = 0; if (was && !quiet) onleave(why || ''); }

  G.owner = () => !host; G.friends = () => [...M.values()].filter(m => m.y > -90).map(m => ({ id: m.id, x: m.nx, y: m.ny, z: m.nz, dead: m.fl & 1, held: m.held, cart: m.cart }));
  return {
    start, worlds, get on() { return !!room; }, get host() { return host; }, get members() { return M; }, get joining() { return !!joining; }, name, get open() { return open; }, set open(v) { open = v; tick = 0; },
    join(id) { const p = find(id); if (!p) return false; joining = { id, L: [] }; wait = 0; for (const k in seen) delete seen[k]; post({ w: id, ask: 1, h: null, s: null, e: null, a: null }); return true; },
    leave() { if (host || joining) quit('', true); else { playing = false; M.clear(); out = []; dump = null; post({ h: null, s: null, e: null, m: null, d: null }); } },
    play(v) { playing = v; tick = 0; },
    step(dt, away) {
      if (!room) return; if (joining && (wait += dt) > 20) return quit('O mundo do seu amigo não respondeu'); if (host && !find(host)) { gone = gone || 6; if ((gone -= dt) <= 0) return quit('O dono do mundo saiu'); } else gone = 0;
      for (const m of M.values()) { if (m.fresh || m.y < -90) continue; const e = 1 - Math.exp(-9 * dt), ox = m.x, oz = m.z; if (Math.hypot(m.nx - m.x, m.nz - m.z) > 12) { m.x = m.nx; m.y = m.ny; m.z = m.nz; } m.x += (m.nx - m.x) * e; m.y += (m.ny - m.y) * e; m.z += (m.nz - m.z) * e; m.yaw += (((m.nyaw - m.yaw) % 6.2832 + 9.4248) % 6.2832 - 3.1416) * e; m.sp += (Math.hypot(m.x - ox, m.z - oz) / Math.max(dt, .001) - m.sp) * Math.min(1, dt * 8); m.ph += m.sp * dt * (m.sp > 5 ? 1.35 : 1.75); }
      if ((tick -= dt) > 0) return; tick = M.size ? .09 : 1; const S = G.S, g = G.me, o = { h: !host && !joining && playing && open ? 1 : null };
      if (M.size) {
        trim(); const f = (g.dead || away ? 1 : 0) | (g.swing ? 2 : 0) | (g.swim ? 4 : 0), r = g.ride, n2 = v => +v.toFixed(2); o.s = [n2(S.x), n2(S.y), n2(S.z), n2(S.yaw % 6.2832), n2(S.pitch), f, G.held()?.id || 0, ['leve', 'normal', 'quente'].indexOf(S.wear), r ? [n2(r.x), n2(r.y), n2(r.z), n2(r.a % 6.2832), n2(r.pit), n2(r.sp)] : 0]; if (r?.cart) { const c = r.cart; o.s.push(c.i, [n2(c.x), n2(c.y), n2(c.z), n2(c.a % 6.2832)]); }
        o.e = window_(); if (!o.e.length) o.e = null; o.a = {}; for (const id of M.keys()) o.a[id] = seen[id] ?? 0; o.d = dump && dump.L.length ? [dump.to, dump.id, dump.i, dump.L.length, dump.L[dump.i]] : null;
        if (!host) { const L = []; for (const p of G.pigs) { let d = 1e9; for (const m of M.values()) d = Math.min(d, Math.hypot(m.nx - p.x, m.nz - p.z)); if (d < 75 || (KINDS[p.k].big > 2 && d < 260)) L.push([d, p]); } L.sort((a, b) => a[0] - b[0]); o.m = L.slice(0, dump ? 8 : 16).map(([, p]) => [p.id, KN.indexOf(p.k), Math.round(p.x * 10), Math.round(p.y * 10), Math.round(p.z * 10), Math.round((p.yaw % 6.2832) * 50), (p.dead ? 1 : 0) | (p.hurt > .4 ? 2 : 0) | (p.tame ? 4 : 0) | (KINDS[p.k].fly && (p.fold ?? 1) < .5 ? 8 : 0) | (p.fire ? 16 : 0)]); }
      } else { o.s = o.e = o.m = o.d = null; } post(o); if (room) read();
    },
  };
}
