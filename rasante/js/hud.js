import { ITEMS, STEPS } from './items.js';
import { BAR } from './game.js';

// Painel do jogo: minimapa (map.js), vidas, objetivo, bússola, barra e botões. Cada peça é um componente: monta o próprio HTML uma vez e depois só mexe no que mudou.
// O visual está em hud.css. Toda medida lá é múltiplo de --u, que segue o tamanho da tela.
const $ = id => document.getElementById(id), svg = (d, a = '') => `<svg viewBox="0 0 24 24" aria-hidden="true" ${a}>${d}</svg>`;
export const ICON = {
  gear: svg('<path fill="currentColor" fill-rule="evenodd" d="m10 2-.5 2.6-1.7 1L5.3 4.7l-2 3.5 2 1.7v2.2l-2 1.7 2 3.5 2.5-.9 1.7 1L10 22h4l.5-2.6 1.7-1 2.5.9 2-3.5-2-1.7v-2.2l2-1.7-2-3.5-2.5.9-1.7-1L14 2zm2 6.400a3.6 3.6 0 1 1 0 7.2 3.6 3.6 0 0 1 0-7.200z"/>'),
  pause: svg('<path fill="currentColor" d="M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z"/>'),
  bag: svg('<path fill="currentColor" fill-rule="evenodd" d="M9 5.200V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1.2c2.6.9 4 3 4 5.8v9.500A1.5 1.5 0 0 1 17.5 22h-11A1.5 1.5 0 0 1 5 20.500V11c0-2.8 1.4-4.9 4-5.800zm1.6-.4a9 9 0 0 1 2.8 0V4c0-.3-.2-.5-.5-.5h-1.8c-.3 0-.5.2-.5.500zM8 9.5v1.3h8V9.500zM8 14v4.5h8V14h-2.5v1.8h-3V14z"/><path fill="currentColor" d="M2.5 13H4v6H2.500zM20 13h1.5v6H20z"/>'),
  axe: svg('<path fill="currentColor" d="M3.4 19.2 12.6 9l1.9 1.7-9.2 10.2c-.5.6-1.4.6-1.9.1-.6-.5-.6-1.3 0-1.800z"/><path fill="currentColor" d="M10.7 7.3 13.4 4c.3-.3.7-.3 1 0l1.2 1c2-.4 3.7.1 5.2 1.5-.3 3.5-1.9 6.2-4.9 8.2-1-1.4-1.5-2.7-1.4-4.2l-3.7-3.200z"/><path d="M20.3 14.5c-.8 1.7-2 3.1-3.7 4.2M22.3 13c-.8 2.9-2.5 5.2-5 6.9" stroke="currentColor" stroke-width="1" fill="none" stroke-linecap="round" opacity=".75"/>'),
  crouch: svg('<circle cx="13.6" cy="4" r="2.6" fill="currentColor"/><path fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" d="M12.4 8.8 10.2 14.2l5.6.4v5.6M10.2 14.2 8.2 20.3H4.8"/><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="m13 9.4 2.8 2.6 1.6-.6"/>'),
  trash: svg('<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10.5 11v5.5M13.5 11v5.5"/>'),
  arrow: '<path d="M0-5 5.5 4h-11z"/>',
};
// componentes
const Pill = (k, name) => `<i class="pill ${k}" id="${k}B" role="meter" aria-label="${name}" aria-valuemin="0" aria-valuemax="100"><u id="${k}"></u></i>`; // só a cor: cheia é bom, vazia é ruim
// os botões em arco abraçam o botão de bater: o anel é cortado por dois ângulos, com os cantos arredondados
function arc(cx, cy, r0, r1, a0, a1, c = 7) {
  const P = (r, a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)], q = p => p.map(v => v.toFixed(1)).join(' '), e1 = c / r1, e0 = c / r0;
  return `M${q(P(r1, a0 + e1))}A${r1} ${r1} 0 0 1 ${q(P(r1, a1 - e1))}Q${q(P(r1, a1))} ${q(P(r1 - c, a1))}L${q(P(r0 + c, a1))}Q${q(P(r0, a1))} ${q(P(r0, a1 - e0))}A${r0} ${r0} 0 0 0 ${q(P(r0, a0 + e0))}Q${q(P(r0, a0))} ${q(P(r0 + c, a0))}L${q(P(r1 - c, a0))}Q${q(P(r1, a0))} ${q(P(r1, a0 + e1))}Z`;
}
// o nome corre dentro do anel: no de cima, descendo com a curva; no de baixo, subindo, para nunca ficar de cabeça para baixo
const rail = (cx, cy, r, a, b) => `M${(cx + r * Math.cos(a)).toFixed(1)} ${(cy + r * Math.sin(a)).toFixed(1)}A${r} ${r} 0 0 ${b > a ? 1 : 0} ${(cx + r * Math.cos(b)).toFixed(1)} ${(cy + r * Math.sin(b)).toFixed(1)}`;
const Wedge = (id, text, a0, a1, up) => `<button id="${id}" class="wedge" aria-label="${text}"><svg viewBox="0 0 236 212" aria-hidden="true"><path d="${arc(104, 96, 52, 108, a0, a1)}"/><path id="${id}P" class="rail" d="${up ? rail(104, 96, 84.6, a1 + .3, a0 - .3) : rail(104, 96, 75.4, a0 - .3, a1 + .3)}"/><text><textPath href="#${id}P" startOffset="50%">${text}</textPath></text></svg></button>`;
const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'], STEP = 40; // píxeis (em --u) entre dois pontos vizinhos da bússola
const Compass = () => `<div id="compass" class="glass" aria-hidden="true"><div><div id="rose">${[0, 1, 2].map(c => DIRS.map((d, i) => `<b class="${d.length > 1 ? 'mid' : ''}" style="left:calc(${(c * 8 + i) * STEP}*var(--u))">${d}</b>${[1, 2, 3].map(k => `<s style="left:calc(${(c * 8 + i + k / 4) * STEP}*var(--u))"></s>`).join('')}`).join('')).join('')}<span id="marks"></span></div></div><svg id="needle" viewBox="0 0 12 8" aria-hidden="true"><path d="M1 0h10L6 8z"/></svg></div>`;
const dpad = r => `<g>${[0, 90, 180, 270].map(a => `<g transform="rotate(${a}) translate(0 ${-r})">${ICON.arrow}</g>`).join('')}</g>`;

export function buildHud() {
  $('hud').innerHTML = `<p id="fps" hidden></p>
  <button id="mini" class="glass" aria-label="Abrir o mapa"><canvas></canvas><svg id="miniA" viewBox="-12 -12 24 24" aria-hidden="true"><path d="M0-10 7 8 0 4.300-7 8z"/></svg><b>N</b></button>
  <p id="step" class="glass" hidden><i></i><span></span></p>
  <button id="bGear" class="sq glass" aria-label="Configurações">${ICON.gear}</button><button id="bPause" class="sq glass" aria-label="Pausar">${ICON.pause}</button>
  ${Compass()}
  <div id="aim"><svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 3v9M16 20v9M3 16h9M20 16h9"/></svg><p id="aimN"></p><i id="aimB" hidden><u></u></i></div>
  <div id="names" aria-hidden="true"></div><ul id="feed"></ul>
  <div id="stick" aria-hidden="true"><svg viewBox="-60 -60 120 120">${dpad(47)}</svg><i id="nub"><svg viewBox="-28 -28 56 56">${dpad(17)}</svg></i></div>
  <div id="acts">${Wedge('bUse', 'Usar', -1.12, .02)}${Wedge('bJump', 'Pular', .13, 1.32, true)}
    <button id="bHit" aria-label="Bater">${ICON.axe}<b>BATER</b></button><button id="bLow" class="round glass" aria-label="Agachar" aria-pressed="false">${ICON.crouch}</button></div>
  <button id="bRem" class="chip glass" aria-label="Remover" hidden>${ICON.trash}</button><button id="bAlt" class="chip glass" hidden><b></b></button>
  <div id="vit"><p id="hold"></p>${Pill('hp', 'Vida')}${Pill('food', 'Fome')}${Pill('temp', 'Temperatura do corpo')}</div><div id="low" class="glass"><div id="bar" role="group" aria-label="Barra de itens"></div><button id="bBag" class="slot" aria-label="Abrir a mochila"><em>${BAR + 1}</em>${ICON.bag}</button></div>`;
}

export function makeHud(ui) {
  let last = {}, roseAt = 1e9; const set = (id, v) => { if (last[id] !== v) { last[id] = v; return true; } return false; };
  const bar = (k, v, low) => { const n = Math.round(v * 100); if (set(k, n)) { $(k).style.transform = `translateX(${n - 100}%)`; $(k + 'B').setAttribute('aria-valuenow', n); } if (set(k + 'low', low)) $(k + 'B').classList.toggle('low', low); };
  const word = (id, t) => { if (set(id, t)) { const e = $(id); const x = e.querySelector('text'); x.firstElementChild.textContent = t; x.style.fontSize = t.length > 8 ? (13 * 8.6 / t.length).toFixed(1) + 'px' : ''; e.setAttribute('aria-label', t); } };
  return {
    fit(w, h) { document.documentElement.style.setProperty('--u', Math.max(.78, Math.min(1.7, Math.min(h / 400, w / 760))).toFixed(3) + 'px'); },
    // dez vezes por segundo já basta
    slow(G) {
      const S = G.S, T = S.temp || 0; bar('hp', Math.max(0, S.hp) / 100, S.hp < 25); bar('food', Math.max(0, S.food) / 100, S.food < 18); bar('temp', 1 - Math.min(1, Math.abs(T)), Math.abs(T) > .7);
      if (set('hot', T > .04)) $('tempB').classList.toggle('hot', T > .04);
      const l = G.label(), a = G.action(), alt = G.alt?.(), rem = G.removable(); if (set('aim', l ? l[0] : '')) $('aimN').textContent = l ? l[0] : ''; const m = l && l[1] !== null ? Math.max(0, l[1]) : -1; if (set('aimb', m)) { $('aimB').hidden = m < 0; if (m >= 0) $('aimB').firstElementChild.style.transform = `scaleX(${m.toFixed(3)})`; }
      word('bUse', a || 'Usar'); if (set('use', !!a)) $('bUse').classList.toggle('off', !a);
      if (set('rem', !!rem)) $('bRem').hidden = !rem; if (set('alt', alt ? alt[0] : '')) { $('bAlt').hidden = !alt; if (alt) $('bAlt').lastElementChild.textContent = alt[0]; }
      const ride = G.me.ride ? (G.me.ride.cart ? 2 : 1) : 0; if (set('ride', ride)) { $('acts').className = ride ? 'ride' : ''; $('bJump').classList.toggle('off', ride === 2); } if (set('low', !!G.me.crouch)) $('bLow').setAttribute('aria-pressed', !!G.me.crouch);
      const st = STEPS[S.step]; if (set('step', st ? st[0] : '')) { $('step').hidden = !st; $('step').lastElementChild.textContent = st ? st[0] : ''; }
      // pontos na bússola: objetivo, casa, lugares e amigos
      const M = G.marks(), k = M.map(m => m[0] + Math.round(m[1] * 60)).join(); if (set('marks', k)) $('marks').innerHTML = M.map(([c, r]) => { const x = ((r / (Math.PI * 2)) % 1 + 1) % 1 * 8 * STEP; return [0, 1, 2].map(q => `<i class="${c}" style="left:calc(${(x + q * 8 * STEP).toFixed(1)}*var(--u))"></i>`).join(''); }).join('');
    },
    frame(G) { const h = ((-G.S.yaw / (Math.PI * 2)) % 1 + 1) % 1; if (Math.abs(h - roseAt) > .0006) { roseAt = h; $('rose').style.transform = `translate3d(calc(${(-(h + 1) * 8 * STEP).toFixed(2)}*var(--u)),0,0)`; } },
    hold(s) { $('hold').textContent = s ? ITEMS[s.id].name : ''; }, reset() { last = {}; roseAt = 1e9; }, sample() { $('step').hidden = $('bRem').hidden = $('bAlt').hidden = false; for (const [k, t] of [['step', 'Objetivo atual'], ['bAlt', 'Atrelar']]) if (!$(k).lastElementChild.textContent) $(k).lastElementChild.textContent = t; }, // tudo à vista, para arrumar o painel
  };
}
