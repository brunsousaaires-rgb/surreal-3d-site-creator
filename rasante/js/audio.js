// Som sintetizado: machado, pedra, passos, bichos, fogo, vento, chuva, trovão, cavalo, pássaros e grilos. Nenhum arquivo de áudio.
export function makeAudio() {
  let ac = null, n = null, muted = false, bird = 3, crick = 1;
  function start() {
    if (ac) { ac.resume?.(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return; try { ac = new AC(); } catch { return; }
    const out = ac.createGain(); out.gain.value = muted ? 0 : .85; const cmp = ac.createDynamicsCompressor(); out.connect(cmp).connect(ac.destination);
    const buf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate), d = buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const loop = (type, f, q) => { const s = ac.createBufferSource(); s.buffer = buf; s.loop = true; const b = ac.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; const g = ac.createGain(); g.gain.value = 0; s.connect(b).connect(g).connect(out); s.start(); return { b, g }; };
    n = { out, buf, wind: loop('bandpass', 420, .6), fire: loop('bandpass', 900, .5), rain: loop('highpass', 1500, .4) };
  }
  const set = (p, v, k = .3) => p.setTargetAtTime(v, ac.currentTime, k);
  // ruído curto filtrado: a base de toda pancada
  function hit(f0, f1, len, vol, q = .8, type = 'bandpass', delay = 0) { if (!n) return; const t = ac.currentTime + delay, s = ac.createBufferSource(), b = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = n.buf; b.type = type; b.Q.value = q; b.frequency.setValueAtTime(f0, t); b.frequency.exponentialRampToValueAtTime(f1, t + len); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t + len); s.connect(b).connect(g).connect(n.out); s.start(t, Math.random()); s.stop(t + len + .02); }
  function tone(f0, f1, len, vol = .2, type = 'triangle', delay = 0) { if (!n) return; const t = ac.currentTime + delay, o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + len); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t + len); o.connect(g).connect(n.out); o.start(t); o.stop(t + len); }
  function oink(vol, scared) { // garganta: dente de serra com tremor, passando por dois formantes
    if (!n || vol < .01) return; const k = scared ? 1 : 1 + Math.floor(Math.random() * 3); for (let i = 0; i < k; i++) { const t = ac.currentTime + i * .19, len = scared ? .55 : .14, o = ac.createOscillator(), l = ac.createOscillator(), lg = ac.createGain(), g = ac.createGain(), f = scared ? 420 : 95 + Math.random() * 25; o.type = 'sawtooth'; o.frequency.setValueAtTime(f, t); o.frequency.linearRampToValueAtTime(f * (scared ? 1.7 : .8), t + len * .5); o.frequency.linearRampToValueAtTime(f * .8, t + len); l.frequency.value = scared ? 38 : 27; lg.gain.value = f * .3; l.connect(lg).connect(o.frequency); g.gain.setValueAtTime(.001, t); g.gain.linearRampToValueAtTime(vol, t + .025); g.gain.exponentialRampToValueAtTime(.001, t + len); for (const [q, v] of [[scared ? 1500 : 520, 1], [scared ? 2800 : 1250, .5]]) { const b = ac.createBiquadFilter(), bg = ac.createGain(); b.type = 'bandpass'; b.frequency.value = q; b.Q.value = 3; bg.gain.value = v; o.connect(b).connect(bg).connect(g); } g.connect(n.out); o.start(t); l.start(t); o.stop(t + len); l.stop(t + len); }
  }
  return {
    start, tone, hit, oink, get muted() { return muted; }, mute(m) { muted = m; if (n) set(n.out.gain, m ? 0 : .85, .02); },
    chop() { hit(1500, 500, .09, .55, 1.4); tone(190, 95, .12, .4, 'triangle'); }, stone() { hit(3800, 2400, .06, .5, 3); tone(1250, 900, .05, .12, 'square'); hit(700, 200, .12, .35); }, dirt() { hit(700, 220, .16, .5, .7, 'lowpass'); }, flesh() { hit(420, 160, .13, .6, .8, 'lowpass'); tone(130, 60, .1, .3, 'sine'); }, whoosh() { hit(500, 1400, .13, .06, 1); },
    fall() { hit(900, 160, .9, .7, .6, 'lowpass', .02); tone(90, 34, .5, .6, 'sine'); for (let i = 0; i < 5; i++) hit(2600 - i * 300, 900, .08, .25, 2, 'bandpass', i * .06); }, crack() { for (let i = 0; i < 6; i++) hit(1900, 700, .05, .3, 3, 'bandpass', i * .07 + Math.random() * .04); tone(140, 70, .7, .12, 'sawtooth'); },
    step(k, run) { const v = run ? .13 : .08; if (k === 'neve') { hit(2200, 1200, .11, v, .8); hit(900, 500, .08, v * .6, .8, 'bandpass', .04); } else if (k === 'madeira') { hit(500, 180, .07, v * 1.7, 1.4); } else if (k === 'água') hit(900, 1900, .18, v * 1.2, 1); else hit(650, 260, .09, v * 1.3, .7); },
    pick() { tone(520, 880, .09, .12, 'triangle'); }, make() { hit(1400, 600, .06, .3, 1.5); hit(1300, 500, .06, .3, 1.5, 'bandpass', .12); tone(440, 660, .16, .12, 'triangle', .2); }, place() { hit(800, 220, .12, .5, 1); tone(150, 90, .12, .3); }, eat() { for (let i = 0; i < 3; i++) hit(1300, 500, .07, .2, 1.2, 'bandpass', i * .13); }, hurt() { tone(210, 110, .22, .3, 'sawtooth'); hit(500, 200, .15, .4); }, no() { tone(200, 150, .12, .1, 'square'); }, done() { [523, 659, 784].forEach((f, i) => tone(f, f, .35, .1, 'triangle', i * .09)); },
    thunder(v = .5) { hit(260, 38, 3.2, v, .5, 'lowpass'); hit(900, 90, .5, v * .5, .6, 'lowpass', .04); hit(140, 40, 2.4, v * .7, .6, 'lowpass', .7); },
    update(on, dt, { snow = 0, night = 0, fire = 0, rain = 0, dry = false, under = 0 }) {
      if (!n) return; const t = ac.currentTime; set(n.rain.g.gain, on ? rain * (1 - under) * (dry ? .035 : .06) : 0, .5); set(n.rain.b.frequency, dry ? 600 : 1500);
      if (on && under > .5 && Math.random() < dt * .5) tone(1500 + Math.random() * 900, 700, .09, .05, 'sine'); set(n.wind.g.gain, on ? (.012 + snow * .05) * (1 - under * .7) : 0); set(n.wind.b.frequency, 380 + snow * 240 + Math.sin(t * .4) * 120); set(n.fire.g.gain, on ? fire * (.035 + Math.random() * .05) : 0, .04); if (!on) return;
      if (fire > .1 && Math.random() < dt * 5) hit(2600, 1500, .02, fire * .25, 3);
      if ((bird -= dt) < 0) { bird = 2.5 + Math.random() * 8; if (night < .3 && snow < .5 && rain < .3 && under < .5) { const f = 2100 + Math.random() * 1500, k = 2 + Math.random() * 4 | 0; for (let i = 0; i < k; i++) tone(f * (1 + Math.random() * .2), f * (.8 + Math.random() * .5), .09, .014, 'sine', i * .13); } }
      if ((crick -= dt) < 0) { crick = .7 + Math.random() * .7; if (night > .6 && snow < .4 && rain < .3 && under < .5) for (let i = 0; i < 4; i++) tone(4300, 4250, .035, .008, 'sine', i * .055); }
    },
  };
}
