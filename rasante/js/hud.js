import { ITEMS, STEPS } from './items.js';
import { BAR } from './game.js';

// Painel do jogo: vidas, objetivo, bússola, barra e botões. Cada peça é um componente: monta o próprio HTML uma vez e depois só mexe no que mudou.
// O visual está em hud.css. Toda medida lá é múltiplo de --u, que segue o tamanho da tela.
const $ = id => document.getElementById(id), svg = (d, a = '') => `<svg viewBox="0 0 24 24" aria-hidden="true" ${a}>${d}</svg>`;
export const ICON = {
  heart: svg('<path fill="#f0392f" d="M12 21C5 15.6 2.2 12.3 2.2 8.3 2.2 5.3 4.5 3.2 7.2 3.2c2 0 3.8 1.1 4.8 2.9 1-1.8 2.8-2.9 4.8-2.9 2.7 0 5 2.1 5 5.1 0 4-2.8 7.3-9.8 12.700z"/><path fill="#ff8a7d" d="M6.8 5.4c-1.6.2-2.5 1.5-2.5 3" stroke="#ff8a7d" stroke-width="1.3" stroke-linecap="round" fill-opacity="0"/>'),
  food: svg('<path fill="#c8742c" d="M20.7 3.5c-3-3-8.2-2.5-11 .5-2 2.2-2.3 4.7-2.6 7.3l5.5 5.5c2.7-.3 5.3-.7 7.4-2.7 3-2.9 3.6-7.7.7-10.600z"/><path fill="#e79a4e" d="M18.7 4.7c-2-1.7-5.3-1.3-7.2.7-1.2 1.3-1.7 2.9-1.9 4.5 2-3.3 5-5 9.1-5.200z"/><path fill="#f3e3c8" d="m8 13.2-3.3 3.2c-1.2-.4-2.3.2-2.6 1.3-.3 1 .3 1.9 1.3 2.1.1 1.1 1 1.8 2.1 1.6 1.1-.2 1.8-1.3 1.5-2.5l3.3-3.300z"/>'),
  cold: svg('<g stroke="#7fd6ff" stroke-width="1.7" stroke-linecap="round" fill="none"><path d="M12 2v20M3.3 7l17.4 10M20.7 7 3.3 17"/><path d="m9.3 3.6 2.7 2.6 2.7-2.6M9.3 20.4l2.7-2.6 2.7 2.6M3 10.6l3.6-1L5.6 6M21 13.4l-3.6 1 1 3.6M5.6 18l1-3.6-3.6-1M18.4 6l-1 3.6 3.6 1"/></g>'),
  gear: svg('<path fill="currentColor" fill-rule="evenodd" d="m10 2-.5 2.6-1.7 1L5.3 4.7l-2 3.5 2 1.7v2.2l-2 1.7 2 3.5 2.5-.9 1.7 1L10 22h4l.5-2.6 1.7-1 2.5.9 2-3.5-2-1.7v-2.2l2-1.7-2-3.5-2.5.9-1.7-1L14 2zm2 6.400a3.6 3.6 0 1 1 0 7.2 3.6 3.6 0 0 1 0-7.200z"/>'),
  pause: svg('<path fill="currentColor" d="M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z"/>'),
  bag: svg('<path fill="currentColor" fill-rule="evenodd" d="M9 5.200V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1.2c2.6.9 4 3 4 5.8v9.500A1.5 1.5 0 0 1 17.5 22h-11A1.5 1.5 0 0 1 5 20.500V11c0-2.8 1.4-4.9 4-5.800zm1.6-.4a9 9 0 0 1 2.8 0V4c0-.3-.2-.5-.5-.5h-1.8c-.3 0-.5.2-.5.500zM8 9.5v1.3h8V9.500zM8 14v4.5h8V14h-2.5v1.8h-3V14z"/><path fill="currentColor" d="M2.5 13H4v6H2.500zM20 13h1.5v6H20z"/>'),
  axe: svg('<path fill="currentColor" d="M3.4 19.2 12.6 9l1.9 1.7-9.2 10.2c-.5.6-1.4.6-1.9.1-.6-.5-.6-1.3 0-1.800z"/><path fill="currentColor" d="M10.7 7.3 13.4 4c.3-.3.7-.3 1 0l1.2 1c2-.4 3.7.1 5.2 1.5-.3 3.5-1.9 6.2-4.9 8.2-1-1.4-1.5-2.7-1.4-4.2l-3.7-3.200z"/><path d="M20.3 14.5c-.8 1.7-2 3.1-3.7 4.2M22.3 13c-.8 2.9-2.5 5.2-5 6.9" stroke="currentColor" stroke-width="1" fill="none" stroke-linecap="round" opacity=".75"/>'),
  crouch: svg('<circle cx="13.6" cy="4" r="2.6" fill="currentColor"/><path fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" d="M12.4 8.8 10.2 14.2l5.6.4v5.6M10.2 14.2 8.2 20.3H4.8"/><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="m13 9.4 2.8 2.6 1.6-.6"/>'),
  trash: svg('<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10.5 11v5.5M13.5 11v5.5"/>'),
  arrow: '<path d="M0-5 5.5 4h-11z"/>',
};
// componentes
const Vital = (k, icon, name) => `<p class="vital ${k} glass" id="${k}B">${ICON[icon]}<b>${name}</b><i><u id="${k}"></u></i><span><em id="${k}N">100</em>/100</span></p>`;
// os botões em arco abraçam o botão de bater: o anel é cortado por dois ângulos, com os cantos arredondados
function arc(cx, cy, r0, r1, a0, a1, c = 7) {
  const P = (r, a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)], q = p => p.map(v => v.toFixed(1)).join(' '), e1 = c / r1, e0 = c / r0;
  return `M${q(P(r1, a0 + e1))}A${r1} ${r1} 0 0 1 ${q(P(r1, a1 - e1))}Q${q(P(r1, a1))} ${q(P(r1 - c, a1))}L${q(P(r0 + c, a1))}Q${q(P(r0, a1))} ${q(P(r0, a1 - e0))}A${r0} ${r0} 0 0 0 ${q(P(r0, a0 + e0))}Q${q(P(r0, a0))} ${q(P(r0 + c, a0))}L${q(P(r1 - c, a0))}Q${q(P(r1, a0))} ${q(P(r1, a0 + e1))}Z`;
}
const Wedge = (id, text, a0, a1, tx, ty) => `<button id="${id}" class="wedge" aria-label="${text}"><svg viewBox="0 0 236 212" aria-hidden="true"><path d="${arc(104, 96, 52, 108, a0, a1)}"/><text x="${tx}" y="${ty}">${text}</text></svg></button>`;
const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'], STEP = 40; // píxeis (em --u) entre dois pontos vizinhos da bússola
const Compass = () => `<div id="compass" class="glass" aria-hidden="true"><div><div id="rose">${[0, 1, 2].map(c => DIRS.map((d, i) => `<b class="${d.length > 1 ? 'mid' : ''}" style="left:calc(${(c * 8 + i) * STEP}*var(--u))">${d}</b>${[1, 2, 3].map(k => `<s style="left:calc(${(c * 8 + i + k / 4) * STEP}*var(--u))"></s>`).join('')}`).join('')).join('')}<span id="marks"></span></div></div></div>`;
const dpad = r => `<g>${[0, 90, 180, 270].map(a => `<g transform="rotate(${a}) translate(0 ${-r})">${ICON.arrow}</g>`).join('')}</g>`;

export function buildHud() {
  $('hud').innerHTML = `<p id="fps" hidden></p>
  <div id="vit">${Vital('hp', 'heart', 'VIDA')}${Vital('food', 'food', 'FOME')}${Vital('temp', 'cold', 'FRIO')}</div>
  <p id="step" class="glass" hidden><i></i><span></span></p>
  <button id="bGear" class="sq glass" aria-label="Configurações">${ICON.gear}</button><button id="bPause" class="sq glass" aria-label="Pausar">${ICON.pause}</button>
  ${Compass()}<svg id="needle" viewBox="0 0 12 8" aria-hidden="true"><path d="M1 0h10L6 8z"/></svg>
  <div id="aim"><svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 3v9M16 20v9M3 16h9M20 16h9"/></svg><p id="aimN"></p><i id="aimB" hidden><u></u></i></div>
  <div id="names" aria-hidden="true"></div><ul id="feed"></ul>
  <div id="stick" aria-hidden="true"><svg viewBox="-60 -60 120 120">${dpad(47)}</svg><i id="nub"><svg viewBox="-28 -28 56 56">${dpad(17)}</svg></i></div>
  <div id="acts">${Wedge('bUse', 'Usar', -1.12, .02, 181, 76)}${Wedge('bJump', 'Pular', .13, 1.32, 175, 154)}
    <button id="bHit" aria-label="Bater">${ICON.axe}<b>BATER</b></button><button id="bLow" class="round glass" aria-label="Agachar" aria-pressed="false">${ICON.crouch}</button></div>
  <button id="bRem" class="chip glass" hidden>${ICON.trash}<b>Remover</b></button><button id="bAlt" class="chip glass" hidden><b></b></button>
  <p id="hold"></p><div id="low" class="glass"><div id="bar" role="group" aria-label="Barra de itens"></div><button id="bBag" class="slot" aria-label="Abrir a mochila"><em>${BAR + 1}</em>${ICON.bag}</button></div>`;
}

export function makeHud(ui) {
  let last = {}, roseAt = 1e9; const set = (id, v) => { if (last[id] !== v) { last[id] = v; return true; } return false; };
  const bar = (k, v, low) => { const n = Math.round(v * 100); if (set(k, n)) { $(k).style.transform = `scaleX(${v.toFixed(3)})`; $(k + 'N').textContent = n; } if (set(k + 'low', low)) $(k + 'B').classList.toggle('low', low); };
  const word = (id, t) => { if (set(id, t)) { const e = $(id); const x = e.querySelector('text'); x.textContent = t; x.style.fontSize = t.length > 7 ? (13 * 7.6 / t.length).toFixed(1) + 'px' : ''; e.setAttribute('aria-label', t); } };
  return {
    fit(w, h) { document.documentElement.style.setProperty('--u', Math.max(.78, Math.min(1.7, Math.min(h / 400, w / 760))).toFixed(3) + 'px'); },
    // dez vezes por segundo já basta
    slow(G) {
      const S = G.S, T = S.temp || 0; bar('hp', Math.max(0, S.hp) / 100, S.hp < 25); bar('food', Math.max(0, S.food) / 100, S.food < 18); bar('temp', Math.min(1, Math.abs(T)), Math.abs(T) > .7);
      if (set('hot', T > .04)) { $('tempB').classList.toggle('hot', T > .04); $('tempB').querySelector('b').textContent = T > .04 ? 'CALOR' : 'FRIO'; }
      const l = G.label(), a = G.action(), alt = G.alt?.(), rem = G.removable(); if (set('aim', l ? l[0] : '')) $('aimN').textContent = l ? l[0] : ''; const m = l && l[1] !== null ? Math.max(0, l[1]) : -1; if (set('aimb', m)) { $('aimB').hidden = m < 0; if (m >= 0) $('aimB').firstElementChild.style.transform = `scaleX(${m.toFixed(3)})`; }
      word('bUse', a || 'Usar'); if (set('use', !!a)) $('bUse').classList.toggle('off', !a);
      if (set('rem', !!rem)) $('bRem').hidden = !rem; if (set('alt', alt ? alt[0] : '')) { $('bAlt').hidden = !alt; if (alt) $('bAlt').lastElementChild.textContent = alt[0]; }
      const ride = G.me.ride ? (G.me.ride.cart ? 2 : 1) : 0; if (set('ride', ride)) { $('acts').className = ride ? 'ride' : ''; $('bJump').classList.toggle('off', ride === 2); } if (set('low', !!G.me.crouch)) $('bLow').setAttribute('aria-pressed', !!G.me.crouch);
      const st = STEPS[S.step]; if (set('step', st ? st[0] : '')) { $('step').hidden = !st; $('step').lastElementChild.textContent = st ? st[0] : ''; }
      // pontos na bússola: objetivo, casa, lugares e amigos
      const M = G.marks(), k = M.map(m => m[0] + Math.round(m[1] * 60)).join(); if (set('marks', k)) $('marks').innerHTML = M.map(([c, r]) => { const x = ((r / (Math.PI * 2)) % 1 + 1) % 1 * 8 * STEP; return [0, 1, 2].map(q => `<i class="${c}" style="left:calc(${(x + q * 8 * STEP).toFixed(1)}*var(--u))"></i>`).join(''); }).join('');
    },
    frame(G) { const h = ((-G.S.yaw / (Math.PI * 2)) % 1 + 1) % 1; if (Math.abs(h - roseAt) > .0006) { roseAt = h; $('rose').style.transform = `translate3d(calc(${(-(h + 1) * 8 * STEP).toFixed(2)}*var(--u)),0,0)`; } },
    hold(s) { $('hold').textContent = s ? ITEMS[s.id].name : ''; }, reset() { last = {}; roseAt = 1e9; },
  };
}
