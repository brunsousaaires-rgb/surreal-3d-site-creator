import { heightAt, biome, arid, wood, cell, CELL, TREE, isGone, sites, SITE, toWorld, clamp, mix, smooth } from './world.js';
import { view } from './screen.js';

// Mapa: o redondo do canto e a tela cheia com marcadores. Os dois desenham os mesmos ladrilhos, pintados aos poucos a partir das contas do terreno.
// Norte para cima (-z). S.flags guarda os marcadores: [tipo, x, z].
const $ = id => document.getElementById(id), N = 64, RES = [2, 4, 10]; // metros por ponto em cada nível de zoom
const FLAG = 'M6 2.5v20M6 3.2c3.200-1.500 5.600.9 8.600.1 1.500-.4 2.700-1 4.400-.9l-2.300 4.700 2.300 4.900c-1.700-.1-2.900.5-4.400.9-3 .8-5.400-1.600-8.600-.1z', HOUSE = 'M12 2.800 1.800 11.600h3V21h5.200v-6h4v6h5.200v-9.400h3z', STAR = 'M12 2l2.900 6.300 6.900.8-5.100 4.700 1.400 6.800L12 17.200l-6.100 3.400 1.400-6.800L2.200 9.100l6.900-.8z', BED = 'M2 5v14h2v-3h16v3h2v-6.500c0-1.900-1.600-3.500-3.500-3.500H11v5H4V5zM7.500 9a2 2 0 1 0 0 4 2 2 0 0 0 0-4z';
const TOWER = 'M3 3h3.500v2.500h2V3H12h3.500v2.500h2V3H21v7l-2 2v9h-5v-4a2 2 0 0 0-4 0v4H5v-9l-2-2z', PICK = 'M4 7.500C8.500 2.500 15.500 2.500 20 7.500c-2.300-1-4.300-1.500-6.300-1.700V21h-3.400V5.800C8.300 6 6.300 6.500 4 7.500z', TOWN = 'M7 8 1.500 13H3v7h8v-7h1.500zM17 4l-6 5.500 3.500 3.200V20H22v-9.500h1z';
// anchor: que ponto do desenho (24 x 24) fica em cima do lugar
export const MARK = { perigo: { name: 'Perigo', c: '#ee3b30', d: FLAG, at: [6, 22.5] }, bom: { name: 'Lugar bom', c: '#35c05e', d: FLAG, at: [6, 22.5] }, casa: { name: 'Minha casa', c: '#ffb648', d: HOUSE, at: [12, 13] }, ouro: { name: 'Voltar depois', c: '#ffe04d', d: STAR, at: [12, 12] } };
const PLACE = { vila: TOWN, castelo: TOWER, mina: PICK }, icon = (d, c) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}" fill="${c}" stroke="${d === FLAG ? c : 'none'}" stroke-width="${d === FLAG ? 1.6 : 0}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const P = new Map(), path = d => { let p = P.get(d); if (!p) P.set(d, p = new Path2D(d)); return p; };
export const flagsOf = L => (Array.isArray(L) ? L : []).filter(f => Array.isArray(f) && MARK[f[0]] && Number.isFinite(f[1]) && Number.isFinite(f[2])).slice(0, 80).map(f => [f[0], f[1], f[2]]);

export function buildMap() {
  const m = document.createElement('section'); m.id = 'map'; m.hidden = true; m.setAttribute('aria-label', 'Mapa');
  m.innerHTML = `<canvas id="mapC"></canvas><p id="mapT" class="glass" aria-live="polite"><span></span><button id="mapDel" hidden>Remover</button></p>
  <div id="mapB"><button id="mapShut" class="glass" aria-label="Fechar o mapa"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5 5 19"/></svg></button><button id="mapIn" class="glass" aria-label="Aproximar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v16M4 12h16"/></svg></button><button id="mapOut" class="glass" aria-label="Afastar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16"/></svg></button><button id="mapMe" class="glass" aria-label="Ir para onde estou"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/><circle cx="12" cy="12" r="5"/></svg></button></div>
  <div id="mapK" class="glass" role="group" aria-label="Marcadores">${Object.entries(MARK).map(([k, v]) => `<button data-k="${k}" aria-pressed="false">${icon(v.d, v.c)}<b>${v.name}</b></button>`).join('')}</div>`;
  $('bag').after(m);
}

export function makeMap({ audio, press, say, onclose }) {
  let G = null, on = false, T = 0, mx = 1e9, mz = 0, key = '', dirty = true, tool = '', sel = null, cx = 0, cz = 0, Z = 1, hp = 0; const tiles = new Map(), todo = [];
  const mini = $('mini').firstElementChild, mc = mini.getContext('2d'), arrow = $('miniA'), full = $('mapC'), fc = full.getContext('2d');
  // ---------- ladrilhos
  function tint(x, z, h, hx, hz, o, D, step) {
    const b = biome(x, z), a = arid(x, z), w = wood(x, z); let r, g, l; const s = clamp(((h - hx) + (h - hz)) / step * .55, -.42, .42);
    if (h < 0) { const d = smooth(0, -5, h); r = mix(86, 26, d); g = mix(158, 84, d); l = mix(170, 122, d); if (b > .42) { const k = smooth(.42, .55, b); r = mix(r, 176, k); g = mix(g, 208, k); l = mix(l, 226, k); } }
    else {
      r = mix(146, 92, w); g = mix(138, 106, w); l = mix(80, 56, w); r = mix(r, 201, a); g = mix(g, 158, a); l = mix(l, 102, a); const beach = smooth(.9, .1, h) * (1 - b); r = mix(r, 214, beach); g = mix(g, 192, beach); l = mix(l, 142, beach);
      const rock = smooth(.55, 1.1, Math.abs(h - hx) / step + Math.abs(h - hz) / step) * .8; r = mix(r, 122, rock); g = mix(g, 112, rock); l = mix(l, 102, rock); const sn = smooth(.3, .62, b + smooth(24, 60, h) * .3) * (1 - rock * .5); r = mix(r, 232, sn); g = mix(g, 238, sn); l = mix(l, 246, sn); const k = 1 + s + smooth(4, 40, h) * .12; r *= k; g *= k; l *= k;
    } D[o] = r; D[o + 1] = g; D[o + 2] = l; D[o + 3] = 255;
  }
  function* paint(t) { // pinta uma linha por vez, para caber na sobra de cada quadro
    const m = RES[t.l], x0 = t.i * N * m, z0 = t.j * N * m, im = t.c.createImageData(N, N); let a = new Float32Array(N + 1), b = new Float32Array(N + 1); for (let i = 0; i <= N; i++) a[i] = heightAt(x0 + (i - 1) * m, z0 - m);
    for (let j = 0; j < N; j++) { for (let i = 0; i <= N; i++) b[i] = heightAt(x0 + (i - 1) * m, z0 + j * m); for (let i = 0; i < N; i++) tint(x0 + i * m, z0 + j * m, b[i + 1], b[i], a[i + 1], (j * N + i) * 4, im.data, m); [a, b] = [b, a]; yield; }
    t.c.putImageData(im, 0, 0); if (t.l) return; const k = N * m / CELL, c = t.c;
    for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) { for (const o of cell(Math.floor(x0 / CELL) + i, Math.floor(z0 / CELL) + j)) { if (!TREE[o.t] || isGone(o)) continue; const X = (o.x - x0) / m, Y = (o.z - z0) / m, r = (o.t === 'pine' ? 1.7 : 2.5) * o.sc / m; c.fillStyle = 'rgb(20 26 12/.35)'; c.beginPath(); c.arc(X + .4, Y + .5, r, 0, 7); c.fill(); c.fillStyle = o.t === 'pine' ? '#3f5c49' : o.t === 'palm' ? '#7f9a3e' : ['#b8662a', '#c98a2e', '#7f8a35', '#a4552a'][Math.floor(o.v * 3.99)]; c.beginPath(); c.arc(X, Y, r, 0, 7); c.fill(); } yield; }
  }
  function tile(l, i, j) { const k = l + ',' + i + ',' + j; let t = tiles.get(k); if (!t) { const e = document.createElement('canvas'); e.width = e.height = N; tiles.set(k, t = { l, i, j, e, c: e.getContext('2d'), ok: false, use: 0 }); t.run = paint(t); todo.push(t); } t.use = T; return t; }
  function work(ms) { // trabalha até acabar o tempo combinado; devolve se terminou algum ladrilho
    let got = false; if (!todo.length) return got; const end = performance.now() + ms; do { const t = todo[todo.length - 1]; if (t.use < T - 2) { todo.pop(); tiles.delete(t.l + ',' + t.i + ',' + t.j); continue; } if (t.run.next().done) { t.ok = got = true; t.run = null; todo.splice(todo.indexOf(t), 1); } } while (todo.length && performance.now() < end);
    if (tiles.size > 260) for (const [k, t] of tiles) { if (tiles.size <= 200) break; if (t.ok && t.use < T - 1) tiles.delete(k); } return got;
  }
  function ground(c, w, h, x, z, s, css) { // x, z no meio; s = pontos por metro
    const l = s / css >= .8 ? 0 : s / css >= .3 ? 1 : 2, m = N * RES[l], a = Math.floor((x - w / 2 / s) / m), b = Math.floor((x + w / 2 / s) / m), d = Math.floor((z - h / 2 / s) / m), e = Math.floor((z + h / 2 / s) / m); c.fillStyle = '#4b4a35'; c.fillRect(0, 0, w, h); c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'medium';
    for (let j = d; j <= e; j++) for (let i = a; i <= b; i++) { const t = tile(l, i, j), X = Math.round((i * m - x) * s + w / 2), Y = Math.round((j * m - z) * s + h / 2), X1 = Math.round(((i + 1) * m - x) * s + w / 2), Y1 = Math.round(((j + 1) * m - z) * s + h / 2); if (t.ok) c.drawImage(t.e, .5, .5, N - 1, N - 1, X, Y, X1 - X, Y1 - Y); }
  }
  // ---------- o que vai por cima
  function glyph(c, d, col, x, y, s, at = [12, 12], line = 'rgb(18 14 10/.9)') { c.save(); c.translate(x, y); c.scale(s / 24, s / 24); c.translate(-at[0], -at[1]); const p = path(d); c.lineJoin = c.lineCap = 'round'; c.strokeStyle = line; c.lineWidth = d === FLAG ? 5.4 : 4; c.stroke(p); c.fillStyle = col; c.fill(p); if (d === FLAG) { c.strokeStyle = col; c.lineWidth = 2; c.stroke(p); } c.restore(); }
  const dot = (c, x, y, r, col) => { c.beginPath(); c.arc(x, y, r, 0, 7); c.fillStyle = col; c.fill(); c.lineWidth = r * .45; c.strokeStyle = 'rgb(18 14 10/.85)'; c.stroke(); };
  function over(c, w, h, x, z, s, u, big) {
    const S = G.S, R = big ? 1e9 : w / 2 - 9 * u, at = (a, b, keep) => { let X = (a - x) * s, Y = (b - z) * s; const d = Math.hypot(X, Y); if (d > R) { if (!keep) return null; X *= R / d; Y *= R / d; } return [X + w / 2, Y + h / 2, d > R]; }, name = (t, X, Y) => { c.font = `700 ${11.5 * u}px Roboto,'Segoe UI',system-ui,sans-serif`; c.textAlign = 'center'; c.lineWidth = 3.4 * u; c.lineJoin = 'round'; c.strokeStyle = 'rgb(18 14 10/.85)'; c.strokeText(t, X, Y); c.fillStyle = '#fff'; c.fillText(t, X, Y); };
    for (const q of sites(x, z, big ? Math.hypot(w, h) / 2 / s : 210)) { // vila, castelo e mina: a planta sempre aparece no chão; o nome, só depois de achado
      if (!PLACE[q.t]) continue; const seen = S.seen?.[q.id], p = at(q.x, q.z, 1); if (big && !seen) continue;
      if (q.t === 'castelo' && !p[2]) { const e = 134 * s; c.fillStyle = 'rgb(98 94 90/.75)'; c.strokeStyle = 'rgb(48 44 42/.9)'; c.lineWidth = Math.max(1, 6 * s); c.beginPath(); c.roundRect(p[0] - e, p[1] - e, e * 2, e * 2, 12 * s); c.fill(); c.stroke(); }
      if (q.t === 'vila' && s / u > .5 && !p[2]) { c.fillStyle = 'rgb(96 58 38/.9)'; for (const [a, b] of [[-17, -12], [15, -15], [-19, 13], [13, 14], [0, 24]]) { const [i, j] = toWorld(q, a, b); c.fillRect((i - x) * s + w / 2 - 4 * s, (j - z) * s + h / 2 - 3.5 * s, 8 * s, 7 * s); } }
      if (!seen) { dot(c, p[0], p[1], 3 * u, '#fff'); continue; } glyph(c, PLACE[q.t], '#f3ead9', p[0], p[1], (big ? 25 : p[2] ? 13 : 17) * u); if (big) name(SITE[q.t].name, p[0], p[1] + 25 * u);
    }
    const F = S.flags || [], home = F.some(f => f[0] === 'casa'); if (S.home) { const p = at(...S.home, !home); if (p) glyph(c, home ? BED : HOUSE, home ? '#dfe7ee' : MARK.casa.c, p[0], p[1], (big ? 23 : 15) * u); }
    for (const p of G.pigs) { if (p.dead) continue; const foe = p.k === 'dragao' ? p.mode !== 'ninho' : p.st === 'caça'; if (!p.tame && !foe) continue; if (p.tame && G.me.ride) continue; const q = at(p.x, p.z, p.tame && Math.hypot(p.x - x, p.z - z) < 400); if (q) dot(c, q[0], q[1], (foe ? 3.4 : 2.9) * u, foe ? '#ff4b3a' : '#e8b56a'); }
    for (const f of F) { const p = at(f[1], f[2], f[0] === 'casa' || Math.hypot(f[1] - x, f[2] - z) < 320); if (!p) continue; const M = MARK[f[0]]; if (big && f === sel) { c.beginPath(); c.arc(p[0] + (M.d === FLAG ? 6 * u : 0), p[1] - (M.d === FLAG ? 12 * u : 0), 23 * u, 0, 7); c.fillStyle = 'rgb(255 255 255/.28)'; c.fill(); c.lineWidth = 2 * u; c.strokeStyle = '#fff'; c.stroke(); } glyph(c, M.d, M.c, p[0], p[1], (big ? 29 : p[2] ? 13 : 17) * u, p[2] ? [12, 12] : M.at); }
    for (const f of G.friends()) { const p = at(f.x, f.z, 1); dot(c, p[0], p[1], 4 * u, '#63c8f5'); }
    if (big) { const p = at(S.x, S.z); c.save(); c.translate(p[0], p[1]); c.beginPath(); c.arc(0, 0, 17 * u, 0, 7); c.fillStyle = 'rgb(255 255 255/.22)'; c.fill(); c.rotate(-S.yaw); c.scale(u, u); c.beginPath(); c.moveTo(0, -12); c.lineTo(8.5, 9); c.lineTo(0, 4.5); c.lineTo(-8.5, 9); c.closePath(); c.lineJoin = 'round'; c.lineWidth = 4; c.strokeStyle = 'rgb(18 14 10/.9)'; c.stroke(); c.fillStyle = '#ff7a1f'; c.fill(); c.restore(); }
  }
  // ---------- tela cheia
  const unit = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--u')) || 1, dpr = () => Math.min(2, devicePixelRatio || 1), ask = () => { dirty = true; };
  function text() {
    const S = G.S, d = sel ? Math.round(Math.hypot(sel[1] - S.x, sel[2] - S.z)) : 0; $('mapT').firstElementChild.textContent = tool ? `Toque no mapa: ${MARK[tool].name}` : sel ? `${MARK[sel[0]].name} • ${d < 1000 ? d + ' m' : (d / 1000).toFixed(1).replace('.', ',') + ' km'}` : 'Escolha um marcador e toque no mapa'; $('mapDel').hidden = !sel || !!tool;
    for (const b of $('mapK').children) b.setAttribute('aria-pressed', b.dataset.k === tool); ask();
  }
  function open() { on = true; tool = ''; sel = null; cx = G.S.x; cz = G.S.z; hp = G.S.hp; Z = Math.max(.7, Z); $('map').hidden = false; $('hud').classList.add('dim'); size(); text(); }
  function close() { if (!on) return; on = false; ptr.clear(); $('map').hidden = true; $('hud').classList.remove('dim'); key = ''; onclose(); }
  function size() { const d = dpr(); full.width = Math.round(view.w * d); full.height = Math.round(view.h * d); ask(); }
  const zoom = (k, X = view.w / 2, Y = view.h / 2) => { const z = clamp(Z * k, .14, 3.2), a = (X - view.w / 2), b = (Y - view.h / 2); cx += a / Z - a / z; cz += b / Z - b / z; Z = z; ask(); }, lim = () => { cx = clamp(cx, -9000, 9000); cz = clamp(cz, -9000, 9000); };
  function tap(X, Y) {
    const S = G.S, x = cx + (X - view.w / 2) / Z, z = cz + (Y - view.h / 2) / Z, u = unit(); S.flags ||= [];
    if (tool) { if (tool === 'casa') S.flags = S.flags.filter(f => f[0] !== 'casa'); if (S.flags.length >= 80) { say('Muitos marcadores: remova algum antes', 3); return; } S.flags.push(sel = [tool, Math.round(x * 10) / 10, Math.round(z * 10) / 10]); tool = ''; audio.hit(900, 500, .12, .35, 2); return text(); }
    let b = null, d = 27 * u; for (const f of S.flags) { const M = MARK[f[0]], q = Math.hypot((f[1] - x) * Z + (M.d === FLAG ? 6 * u : 0), (f[2] - z) * Z - (M.d === FLAG ? 12 * u : 0)); if (q < d) { d = q; b = f; } } sel = b; text();
  }
  const ptr = new Map(); let moved = 0;
  full.addEventListener('pointerdown', e => { try { full.setPointerCapture(e.pointerId); } catch { /* ok */ } if (!ptr.size) moved = 0; else moved = 99; ptr.set(e.pointerId, view.at(e)); });
  full.addEventListener('pointermove', e => { const p = ptr.get(e.pointerId); if (!p) return; const q = view.at(e), o = [...ptr].find(([k]) => k !== e.pointerId)?.[1]; if (o) { const a = Math.hypot(p[0] - o[0], p[1] - o[1]), b = Math.hypot(q[0] - o[0], q[1] - o[1]); cx -= (q[0] - p[0]) / 2 / Z; cz -= (q[1] - p[1]) / 2 / Z; if (a > 8 && b > 8) zoom(b / a, (q[0] + o[0]) / 2, (q[1] + o[1]) / 2); } else { moved += Math.hypot(q[0] - p[0], q[1] - p[1]); if (moved > 9) { cx -= (q[0] - p[0]) / Z; cz -= (q[1] - p[1]) / Z; } } ptr.set(e.pointerId, q); lim(); ask(); });
  const up = e => { const p = ptr.get(e.pointerId); if (!p) return; ptr.delete(e.pointerId); if (e.type === 'pointerup' && moved <= 9 && !ptr.size) tap(...p); }; full.addEventListener('pointerup', up); full.addEventListener('pointercancel', up);
  full.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(-e.deltaY * .0015), ...view.at(e)); }, { passive: false });
  press($('mini'), () => { audio.start(); open(); }); press($('mapShut'), close); press($('mapIn'), () => zoom(1.6)); press($('mapOut'), () => zoom(1 / 1.6)); press($('mapMe'), () => { cx = G.S.x; cz = G.S.z; ask(); });
  press($('mapDel'), () => { if (!sel) return; G.S.flags = G.S.flags.filter(f => f !== sel); sel = null; audio.hit(400, 200, .12, .3, 2); text(); }); for (const b of $('mapK').children) press(b, () => { tool = tool === b.dataset.k ? '' : b.dataset.k; sel = null; text(); });
  let wait = 0, seenAt = 0;
  return {
    bind(g) { G = g; }, get on() { return on; }, open, close, fit() { key = ''; if (on) size(); }, reset() { tiles.clear(); todo.length = 0; key = ''; mx = 1e9; },
    frame(dt) {
      const S = G.S; if (!on) { arrow.style.transform = `rotate(${(-S.yaw).toFixed(3)}rad)`; if ((wait -= dt) > 0) { if (todo.length) work(1); return; } wait = .1; T++; const got = work(1.2), k = [S.flags?.length, G.friends().length, G.pigs.filter(p => p.st === 'caça' || p.tame).length].join(); if (Math.hypot(S.x - mx, S.z - mz) < .35 && k === key && !got && ++seenAt % 8) return; key = k; mx = S.x; mz = S.z;
        const u = unit() * dpr(), w = Math.round(104 * u); if (mini.width !== w) mini.width = mini.height = w; const s = w / 150; ground(mc, w, w, mx, mz, s, s); over(mc, w, w, mx, mz, s, u, false); return; }
      if (S.hp < hp - 2.5) { say('Você está sendo atacado!', 3); return close(); } hp = S.hp; T++; if (work(9)) dirty = true; if (!dirty && ++seenAt % 15) return; dirty = false; const d = dpr(), w = full.width, h = full.height; ground(fc, w, h, cx, cz, Z * d, d); over(fc, w, h, cx, cz, Z * d, unit() * d, true);
    },
  };
}
