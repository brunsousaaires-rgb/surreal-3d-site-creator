import { view } from './screen.js';

// Arrumar o painel: cada peça pode mudar de lugar, tamanho e opacidade. Guardado como { id: [dx, dy, tamanho, opacidade] }, com dx e dy em --u, a partir do lugar original.
const $ = id => document.getElementById(id), clamp = (x, a, b) => Math.max(a, Math.min(b, x));
// nome e canto que fica parado quando a peça cresce
export const PARTS = { mini: ['Minimapa', '0 0'], step: ['Objetivo', '0 0'], bGear: ['Configurações', '100% 0'], bPause: ['Pausa', '100% 0'], compass: ['Bússola', '100% 0'], stick: ['Direcional', '0 0'], acts: ['Botões de ação', '100% 100%'], bRem: ['Lixeira', '100% 100%'], bAlt: ['Botão extra', '100% 100%'], vit: ['Barras de vida, fome e frio', '50% 100%'], low: ['Barra de itens', '50% 100%'] };
const unit = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--u')) || 1, NEW = () => [0, 0, 1, 1];

export function makeEdit({ store, press, onmove, onsample, ondone }) {
  let on = false, sel = '', L = clean(store.get('painel', {})); const boxes = {};
  function clean(o) { const r = {}; for (const k of ['all', ...Object.keys(PARTS)]) { const a = o?.[k]; if (Array.isArray(a) && a.length === 4 && a.every(Number.isFinite)) r[k] = [clamp(a[0], -2000, 2000), clamp(a[1], -2000, 2000), clamp(a[2], .5, 1.8), clamp(a[3], .1, 1)]; } return r; }
  const get = k => L[k] || NEW(), size = k => clamp(get(k)[2] * get('all')[2], .4, 2);
  function rect(k) { // retângulo na tela deitada
    const e = $(k), r = (k === 'stick' ? e.firstElementChild : e).getBoundingClientRect(), a = view.at({ clientX: r.left, clientY: r.top }), b = view.at({ clientX: r.right, clientY: r.bottom }); return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
  }
  function put(k) {
    const e = $(k), a = L[k], s = size(k), o = get(k)[3] * get('all')[3]; e.style.opacity = o < .999 ? o.toFixed(2) : ''; if (k === 'stick') { e.style.scale = s === 1 ? '' : s; onmove(); return; }
    e.style.transformOrigin = PARTS[k][1]; e.style.transform = a?.[0] || a?.[1] || s !== 1 ? `translate(calc(${(a?.[0] || 0).toFixed(1)}*var(--u)),calc(${(a?.[1] || 0).toFixed(1)}*var(--u))) scale(${s.toFixed(3)})` : '';
  }
  function inside(k) { // nada some para fora da tela
    const r = rect(k); if (r[2] - r[0] < 1) return; const x = r[0] < 0 ? -r[0] : r[2] > view.w ? view.w - r[2] : 0, y = r[1] < 0 ? -r[1] : r[3] > view.h ? view.h - r[3] : 0; if (Math.abs(x) + Math.abs(y) < .5) return; const a = L[k] ||= NEW(), u = unit(); a[0] += x / u; a[1] += y / u; put(k);
  }
  function apply() { for (const k in PARTS) put(k); if (!$('hud').hidden) for (const k in L) if (PARTS[k]) inside(k); if (on) draw(); }
  function draw() {
    for (const k in PARTS) { const r = rect(k), s = boxes[k].style, w = r[2] - r[0], h = r[3] - r[1]; s.transform = `translate(${r[0]}px,${r[1]}px)`; s.width = w + 'px'; s.height = h + 'px'; s.zIndex = Math.round(1e4 - Math.min(9e3, w * h / 20)); boxes[k].classList.toggle('on', k === sel); }
    const a = get(sel || 'all'); $('edN').textContent = sel ? PARTS[sel][0] : 'Painel inteiro'; $('edS').textContent = Math.round(a[2] * 100) + '%'; $('edO').textContent = Math.round(a[3] * 100) + '%'; $('edAll').hidden = !sel;
  }
  function nudge(i, d) { const k = sel || 'all', a = L[k] ||= NEW(); a[i] = clamp(Math.round((a[i] + d) * 10) / 10, i === 2 ? .5 : .2, i === 2 ? 1.8 : 1); if (i === 2) $('hud').offsetWidth; apply(); if (i === 2) { for (const q of sel ? [sel] : Object.keys(PARTS)) inside(q); draw(); } }
  const m = document.createElement('section'); m.id = 'edit'; m.hidden = true; m.setAttribute('aria-label', 'Arrumar painel');
  const row = (n, id, a, b) => `<div class="edR"><span>${n}</span><button id="${a}" aria-label="Diminuir ${n.toLowerCase()}">−</button><b id="${id}"></b><button id="${b}" aria-label="Aumentar ${n.toLowerCase()}">+</button></div>`;
  m.innerHTML = `${Object.keys(PARTS).map(k => `<i class="edB" data-k="${k}"></i>`).join('')}<div id="edP" class="glass"><p id="edN" aria-live="polite"></p><small>Arraste as peças. Esta janela também se move</small>${row('Tamanho', 'edS', 'edS0', 'edS1')}${row('Opacidade', 'edO', 'edO0', 'edO1')}<div class="edR"><button id="edAll">Tudo</button><button id="edZ">Restaurar</button><button id="edOk">Pronto</button></div></div>`;
  $('hud').after(m); for (const b of m.querySelectorAll('.edB')) boxes[b.dataset.k] = b;
  let drag = null, win = [0, 0];
  m.addEventListener('pointerdown', e => { if (e.target.closest('#edP')) { if (!e.target.closest('button')) { drag = { id: e.pointerId, p: view.at(e), w: [...win] }; try { m.setPointerCapture(e.pointerId); } catch { /* ok */ } } return; } e.preventDefault(); m.classList.add('drag'); sel = e.target.dataset.k || ''; if (sel) { drag = { id: e.pointerId, p: view.at(e), a: [...get(sel)] }; try { m.setPointerCapture(e.pointerId); } catch { /* ok */ } } draw(); });
  m.addEventListener('pointermove', e => { if (drag?.id !== e.pointerId) return; const q = view.at(e), u = unit(); if (drag.w) { win = [clamp(drag.w[0] + q[0] - drag.p[0], -view.w * .4, view.w * .4), clamp(drag.w[1] + q[1] - drag.p[1], -view.h * .3, view.h * .4)]; $('edP').style.transform = `translate(${win[0]}px,${win[1]}px)`; return; } const a = L[sel] ||= NEW(); a[0] = drag.a[0] + (q[0] - drag.p[0]) / u; a[1] = drag.a[1] + (q[1] - drag.p[1]) / u; put(sel); inside(sel); draw(); });
  const up = e => { if (drag?.id === e.pointerId) drag = null; m.classList.remove('drag'); }; m.addEventListener('pointerup', up); m.addEventListener('pointercancel', up);
  for (const [id, i, d] of [['edS0', 2, -.1], ['edS1', 2, .1], ['edO0', 3, -.1], ['edO1', 3, .1]]) press($(id), () => nudge(i, d));
  press($('edAll'), () => { sel = ''; draw(); }); press($('edZ'), () => { if (sel) delete L[sel]; else L = {}; apply(); draw(); }); press($('edOk'), () => { stop(); ondone(); });
  function start() { on = true; sel = ''; $('hud').hidden = false; m.hidden = false; onsample(true); apply(); }
  function stop() { if (!on) return; on = false; drag = null; m.hidden = true; onsample(false); store.set('painel', L); }
  return { start, stop, apply, get on() { return on; }, get stick() { const a = get('stick'); return [a[0], a[1], size('stick')]; } };
}
