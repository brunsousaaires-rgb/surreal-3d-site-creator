import { ITEMS, RECIPES, PLACE } from './items.js';
import { BAR } from './game.js';
import { WEAR } from './skills.js';
import { buildHud, makeHud } from './hud.js';
import { buildMap, makeMap } from './map.js';
import { view } from './screen.js';
import { makeEdit } from './edit.js';

// Mochila, avisos e toque. O painel do jogo está em hud.js. A tela só é redesenhada quando algo muda.
const $ = id => document.getElementById(id);
// toque que vale mesmo com outro dedo no direcional: nesse caso o navegador não gera 'click'
let t = -1e4; // hora do último toque atendido. Vale para todos: se o toque fecha uma tela, o 'click' que vem depois cai no botão que estava embaixo e não pode contar
let hit = null; addEventListener('pointerdown', () => { hit = null; }, true); addEventListener('click', e => { if (hit && !hit.contains(e.target) && performance.now() - t < 500) { e.stopPropagation(); e.preventDefault(); } }, true);
export function press(el, f) {
  el.addEventListener('pointerup', e => { if (e.pointerType === 'mouse') return; const r = el.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return; t = performance.now(); hit = el; f(); });
  el.addEventListener('click', () => { if (performance.now() - t > 500) f(); });
}
export function makeUI({ audio, icons, store }) {
  buildHud(); buildMap(); const hud = makeHud(), map = makeMap({ audio, press, say: (...a) => ui.say(...a), onclose: () => { ui.onbag?.(false); ui.onmap?.(); } });
  const edit = makeEdit({ store, press, onmove: () => ui.onrest?.(), onsample: v => { if (v) hud.sample(); else hud.reset(); }, ondone: () => ui.onedit?.() });
  let G = null, open = false, pick = null, sayT = 0; const feed = []; document.documentElement.style.setProperty('--icons', `url(${icons.url})`);
  const fire = '<svg viewBox="0 0 12 16" aria-hidden="true"><path fill="#ff7a18" d="M6.3 0c.5 3 4.7 5 4.7 9.600C11 13.2 8.7 16 6 16s-5-2.5-5-6c0-2.6 1.7-3.7 2.3-6 .9.7 1.3 1.5 1.4 2.500C5.9 5 6.5 2.7 6.3 0z"/><path fill="#ffd45a" d="M6.4 6.5c.3 1.9 2.3 2.8 2.3 5.2 0 1.9-1.2 3.3-2.7 3.300s-2.6-1.3-2.6-3c0-1.5 1-2 1.2-3.3.5.3.8.7.9 1.2.6-.9.9-2 .9-3.400z"/></svg>';
  const ic = id => `<i class="ic${id === 'tocha' ? ' lit' : ''}" style="background-position:${icons.pos(id)}">${id === 'tocha' ? fire : ''}</i>`;
  const slot = (s, i, extra = '') => `<button class="slot${extra}" data-s="${i}" aria-label="${s ? ITEMS[s.id].name + (s.n > 1 ? ', ' + s.n : '') : 'Espaço vazio'}">${s ? ic(s.id) + (s.n > 1 ? `<b>${s.n}</b>` : '') + (s.d !== undefined && s.d < ITEMS[s.id].dur ? `<u><s style="width:${Math.max(4, s.d / ITEMS[s.id].dur * 100)}%"></s></u>` : '') : ''}</button>`;
  function bar() { $('bar').innerHTML = G.S.inv.slice(0, BAR).map((s, i) => slot(s, i, i === G.S.sel ? ' on' : '').replace('>', `><em>${i + 1}</em>`)).join(''); hud.hold(G.held()); }
  function sheet() {
    $('grid').innerHTML = G.S.inv.map((s, i) => slot(s, i, (i === pick ? ' on' : '') + (i < BAR ? ' q' : ''))).join('');
    const s = pick === null ? null : G.S.inv[pick]; const box = G.box; $('tip').textContent = box ? 'Toque num item para guardar' : s ? `${ITEMS[s.id].name}: toque em outro espaço para mover` : `Os ${BAR} primeiros espaços ficam na barra`;
    $('wear').innerHTML = Object.entries(WEAR).map(([k, n]) => `<button data-w="${k}" aria-pressed="${G.S.wear === k}" ${k === 'quente' && G.S.wear !== k && !G.count('casaco') ? 'disabled' : ''}>${n}</button>`).join('');
    $('side').textContent = box ? ITEMS[box.k].name : 'Fazer'; $('recs').hidden = !!box; $('chest').hidden = $('boxT').hidden = !box; if (box) { $('chest').innerHTML = box.inv.map((s, i) => slot(s, i)).join(''); return; }
    const st = G.stations(), L = RECIPES.map(r => ({ r, ok: G.can(r, st), near: st.has(r[3]), some: Object.keys(r[2]).some(k => G.count(k)) })).map((o, i) => ({ ...o, i })).sort((a, b) => b.ok - a.ok || b.near - a.near || b.some - a.some || a.i - b.i);
    $('recs').innerHTML = L.map(({ r, ok, near, i }) => `<li class="${ok ? 'ok' : ''}">${ic(r[0])}<div><b>${ITEMS[r[0]].name}${r[1] > 1 ? ` <em>${r[1]} un.</em>` : ''}</b><p>${Object.entries(r[2]).map(([k, n]) => `<span class="${G.count(k) >= n ? '' : 'no'}">${ic(k)}${Math.min(G.count(k), 999)}/${n}</span>`).join('')}</p>${near ? '' : `<small>${PLACE[r[3]]}</small>`}</div><button data-r="${i}" ${ok ? '' : 'disabled'}>Fazer</button></li>`).join('');
  }
  const ui = {
    bind(g) { G = g; map.bind(g); }, ic, get open() { return open || map.on; }, get map() { return map; }, chart(v = !map.on) { if (v === map.on) return; if (v) { ui.bag(false); map.open(); ui.onbag?.(true); } else map.close(); },
    say(txt, sec = 2.4) { $('say').textContent = txt; $('say').className = 'show'; sayT = sec; },
    got(id, n) { const f = feed.find(x => x.id === id); if (f) { f.n += n; f.t = 2.6; } else feed.push({ id, n, t: 2.6 }); if (feed.length > 4) feed.shift(); drawFeed(); },
    chest(p) { G.box = p; ui.bag(true, p); audio.hit(500, 250, .25, .3, 2); },
    bag(v = !open, box = null) { map.close(); open = v; pick = null; G.box = box; $('bag').hidden = !v; $('hud').classList.toggle('dim', v); if (v) { sheet(); $('recs').parentNode.scrollTop = 0; } ui.onbag?.(v); },
    frame(dt) {
      if (sayT > 0 && (sayT -= dt) <= 0) $('say').className = ''; let ch = false; for (let i = feed.length - 1; i >= 0; i--) if ((feed[i].t -= dt) < 0) { feed.splice(i, 1); ch = true; } if (ch) drawFeed();
      if (G.inv) { G.inv = 0; bar(); if (open) sheet(); } hud.frame(G); map.frame(dt);
    },
    slow() { hud.slow(G); }, fit: (w, h) => { hud.fit(w, h); map.fit(); edit.apply(); }, get edit() { return edit; },
    select(i) { G.S.sel = i; G.inv = 1; },
  };
  function drawFeed() { $('feed').innerHTML = feed.map(f => `<li>${ic(f.id)}+${f.n} ${ITEMS[f.id].name}</li>`).join(''); }
  // passa a pilha inteira de um lado para o outro
  function stow(A, i, B, n) { const s = A[i], max = ITEMS[s.id].one ? 1 : 99; if (max > 1) for (const c of B) if (c && c.id === s.id && c.n < max && s.n > 0) { const k = Math.min(s.n, max - c.n); c.n += k; s.n -= k; } if (s.n > 0) { let q = -1; for (let k = 0; k < n && q < 0; k++) if (!B[k]) q = k; if (q < 0) { ui.say(A === G.S.inv ? 'O baú está cheio' : 'A mochila está cheia'); G.inv = 1; return; } B[q] = s; } A[i] = null; audio.pick(); G.inv = 1; G.send('pu', G.box.i, { inv: G.box.inv }); }
  $('chest').addEventListener('click', e => { const b = e.target.closest('button'); if (b && G.box) { const i = +b.dataset.s; if (G.box.inv[i]) stow(G.box.inv, i, G.S.inv, 24); } });
  $('wear').addEventListener('click', e => { const b = e.target.closest('button'); if (b) G.dress(b.dataset.w); });
  $('bar').addEventListener('pointerdown', e => { const b = e.target.closest('button'); if (b) { e.preventDefault(); ui.select(+b.dataset.s); } });
  $('grid').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const i = +b.dataset.s, V = G.S.inv; if (G.box) { if (V[i]) stow(V, i, G.box.inv, 24); return; } if (pick === null) { if (V[i]) pick = i; } else { const a = V[pick], c = V[i]; if (i !== pick && a) { if (c && c.id === a.id && !ITEMS[a.id].one) { const k = Math.min(a.n, 99 - c.n); c.n += k; a.n -= k; if (!a.n) V[pick] = null; } else { V[i] = a; V[pick] = c; } } pick = null; } G.inv = 1; });
  $('recs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) G.make(RECIPES[+b.dataset.r]); });
  $('bDrop').addEventListener('click', () => { if (pick === null || !G.S.inv[pick]) return ui.say('Escolha antes o que jogar fora'); const s = G.S.sel; G.S.sel = pick; G.toss(); G.S.sel = s; pick = null; G.inv = 1; });
  press($('bBag'), () => { audio.start(); ui.bag(); }); press($('bShut'), () => ui.bag(false));
  return ui;
}

export { view };

// Toque: metade esquerda anda, metade direita olha; os botões também deixam olhar enquanto seguram
export function makeInput(G, { live, ontap, place = () => [0, 0, 1] }) {
  const I = G.inp, S = () => G.S, stick = $('stick'), nub = $('nub'), key = {}; let RS = 52, left = true, mv = null, x0 = 0, y0 = 0; const unit = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--u')) || 1, rest = () => { const r = $('stick').parentNode, k = unit(), e = getComputedStyle(r); const p = place(); RS = 46 * k * p[2]; x0 = (92 + p[0]) * k + (parseFloat(e.getPropertyValue('--padl')) || 0); y0 = view.h + (p[1] - 84) * k - (parseFloat(e.getPropertyValue('--padb')) || 0); left = x0 < view.w / 2; stick.style.transform = `translate(${x0}px,${y0}px)`; }; const looks = new Map(), sens = () => 3.1 / Math.min(view.w, view.h); let quick = null;
  const turn = (dx, dy, k = sens()) => { const s = S(); s.yaw -= dx * k; s.pitch = Math.max(-1.45, Math.min(1.45, s.pitch - dy * k)); };
  const steer = (X, Y) => { const R = RS, size = place()[2]; let dx = X - x0, dy = Y - y0; const l = Math.hypot(dx, dy); if (l > R * 1.35) { x0 += dx * (1 - R * 1.35 / l); y0 += dy * (1 - R * 1.35 / l); stick.style.transform = `translate(${x0}px,${y0}px)`; dx *= R * 1.35 / l; dy *= R * 1.35 / l; } const k = Math.min(1, Math.hypot(dx, dy) / R), d = Math.hypot(dx, dy) || 1, v = k < .14 ? 0 : k, c = Math.min(1, R / d); I.mx = dx / d * v; I.mz = -dy / d * v; nub.style.transform = `translate(${dx * c / size}px,${dy * c / size}px)`; };
  const T = $('touch');
  T.addEventListener('pointerdown', e => {
    if (!live()) return; try { T.setPointerCapture(e.pointerId); } catch { /* ok */ }
    if (e.pointerType === 'mouse') { if (document.pointerLockElement === T) { if (e.button === 0) I.hit = true; else ontap(); } else T.requestPointerLock?.()?.catch?.(() => {}); return; }
    const [X, Y] = view.at(e); if ((left ? X < view.w * .46 : X > view.w * .54) && mv === null) { mv = e.pointerId; rest(); if (Math.hypot(X - x0, Y - y0) > RS * 1.3) { x0 = X; y0 = Y; stick.style.transform = `translate(${x0}px,${y0}px)`; } stick.className = 'on'; steer(X, Y); }
    else { looks.set(e.pointerId, [X, Y]); quick = [e.pointerId, performance.now(), X, Y]; }
  });
  T.addEventListener('pointermove', e => {
    const [X, Y] = view.at(e);
    if (e.pointerId === mv) steer(X, Y);
    else if (looks.has(e.pointerId)) { const p = looks.get(e.pointerId); turn(X - p[0], Y - p[1]); looks.set(e.pointerId, [X, Y]); }
    else if (e.pointerType === 'mouse' && document.pointerLockElement === T) turn(e.movementX, e.movementY, .0024);
  });
  const up = e => { const [X, Y] = view.at(e); if (e.pointerType === 'mouse') I.hit = false; if (e.pointerId === mv) { mv = null; I.mx = I.mz = 0; stick.className = ''; nub.style.transform = ''; rest(); } if (looks.delete(e.pointerId) && quick?.[0] === e.pointerId && e.type === 'pointerup' && performance.now() - quick[1] < 220 && Math.hypot(X - quick[2], Y - quick[3]) < 9 && G.action() && live()) ontap(); };
  T.addEventListener('pointerup', up); T.addEventListener('pointercancel', up); T.addEventListener('contextmenu', e => e.preventDefault());
  const pad = (el, on, off) => { const last = new Map(); el.addEventListener('pointerdown', e => { e.preventDefault(); if (!live()) return; try { el.setPointerCapture(e.pointerId); } catch { /* ok */ } last.set(e.pointerId, view.at(e)); el.classList.add('on'); on(); }); el.addEventListener('pointermove', e => { const p = last.get(e.pointerId); if (!p) return; const c = view.at(e); turn(c[0] - p[0], c[1] - p[1]); last.set(e.pointerId, c); }); for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(n, e => { if (last.delete(e.pointerId)) { el.classList.remove('on'); off?.(); } }); el.addEventListener('contextmenu', e => e.preventDefault()); };
  pad($('bHit'), () => { I.hit = true; }, () => { I.hit = false; }); pad($('bJump'), () => { I.jump = true; }, () => { I.jump = false; }); pad($('bUse'), ontap); pad($('bLow'), () => { G.me.crouch = !G.me.crouch; }); pad($('bRem'), () => G.pull()); pad($('bAlt'), () => G.alt?.()?.[1]());
  const move = () => { I.mx = (key.d || key.arrowright ? 1 : 0) - (key.a || key.arrowleft ? 1 : 0); I.mz = (key.w || key.arrowup ? 1 : 0) - (key.s || key.arrowdown ? 1 : 0); if (!key.shift && I.mz > 0) { I.mz *= .8; I.mx *= .8; } };
  addEventListener('keydown', e => { const k = e.key.toLowerCase(); if (!live()) return; key[k] = true; if (k === ' ') { I.jump = true; e.preventDefault(); } if (k >= '1' && k <= String(BAR)) { S().sel = +k - 1; G.inv = 1; } if (e.repeat) return move(); if (k === 'c') G.me.crouch = !G.me.crouch; if (k === 'r') G.pull(); if (k === 'g') G.alt?.()?.[1](); if (k === 'f' && !e.repeat) ontap(); move(); });
  addEventListener('keyup', e => { const k = e.key.toLowerCase(); key[k] = false; if (k === ' ') I.jump = false; if (mv === null) move(); });
  rest(); return { rest, clear() { I.mx = I.mz = 0; I.hit = I.jump = false; mv = null; looks.clear(); stick.className = ''; nub.style.transform = ''; rest(); for (const k in key) key[k] = false; for (const b of ['bHit', 'bJump', 'bUse', 'bLow', 'bRem', 'bAlt']) $(b).classList.remove('on'); } };
}
