// Som sintetizado: motor, jato, vento e efeitos. Nenhum arquivo de áudio.
export function makeAudio() {
  let ac = null, n = null, muted = false;
  function start() {
    if (ac) { ac.resume?.(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    try { ac = new AC(); } catch { return; }
    const out = ac.createGain(); out.gain.value = muted ? 0 : .8; const cmp = ac.createDynamicsCompressor(); out.connect(cmp).connect(ac.destination);
    const buf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate), d = buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const noise = (type, f, q) => { const s = ac.createBufferSource(); s.buffer = buf; s.loop = true; const b = ac.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; const g = ac.createGain(); g.gain.value = 0; s.connect(b).connect(g).connect(out); s.start(); return { b, g }; };
    const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 500; lp.Q.value = 3; const eg = ac.createGain(); eg.gain.value = 0; lp.connect(eg).connect(out);
    const osc = [['sawtooth', 1, .5], ['sawtooth', 1.007, .5], ['square', .5, .35]].map(([t, k, v]) => { const o = ac.createOscillator(), g = ac.createGain(); o.type = t; g.gain.value = v; o.connect(g).connect(lp); o.start(); return { o, k }; });
    const wh = ac.createOscillator(), whg = ac.createGain(); wh.type = 'sine'; whg.gain.value = 0; wh.connect(whg).connect(out); wh.start();
    n = { out, lp, eg, osc, wh, whg, jet: noise('bandpass', 900, .7), wind: noise('highpass', 1800, .3), buf };
  }
  const set = (p, v, t = .08) => p.setTargetAtTime(v, ac.currentTime, t);
  return {
    start, get muted() { return muted; },
    mute(m) { muted = m; if (n) set(n.out.gain, m ? 0 : .8, .02); },
    update(on, v, boost, air) {
      if (!n) return; const k = on ? 1 : 0, r = v / 62, f = 46 + r * 62 + boost * 34 + air * 16;
      n.osc.forEach(({ o, k: q }) => set(o.frequency, f * q)); set(n.lp.frequency, 260 + r * 620 + boost * 1300); set(n.eg.gain, k * (.07 + r * .06));
      set(n.wh.frequency, 420 + r * 900 + boost * 700); set(n.whg.gain, k * (.004 + r * .007 + boost * .007));
      set(n.jet.b.frequency, 500 + r * 800 + boost * 900); set(n.jet.g.gain, k * (.03 + r * .07 + boost * .2)); set(n.wind.g.gain, k * r * r * .035);
    },
    tone(f0, f1, len, vol = .2, type = 'triangle', delay = 0) { if (!n) return; const t = ac.currentTime + delay, o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + len); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t + len); o.connect(g).connect(n.out); o.start(t); o.stop(t + len); },
    thud(v = .5) { if (!n) return; const t = ac.currentTime, s = ac.createBufferSource(), b = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = n.buf; b.type = 'lowpass'; b.frequency.setValueAtTime(900, t); b.frequency.exponentialRampToValueAtTime(90, t + .3); g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(.001, t + .35); s.connect(b).connect(g).connect(n.out); s.start(t); s.stop(t + .4); this.tone(120, 38, .3, v * .7, 'sine'); },
  };
}
