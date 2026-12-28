import * as T from '../vendor/three.module.min.js';
import { makeTextures, foliageAtlas } from './textures.js';
import { makeTerrain, makeWater, makeMountains } from './terrain.js';
import { makeProps } from './props.js';
import { makeParticles, makeWeather } from './particles.js';
import { makePipeline } from './pipeline.js';
import { makeAudio } from './audio.js';
import { buildSki, skiMaterial, skiDepthMaterial, flameGeometry, flameMaterial, simplify } from './skimodel.js';
import { Rider, think, emitTrail, burst, LIVERY, NAMES, CRUISE } from './game.js';
import { clamp, mix, smooth, roadX, roadSlope, groundAt, heightAt, biome, timeOfDay, nearestLake, lakeMask, itemsIn, itemY, setTrack, forkAt, gapAt, tunnelOf, inTunnel, TRACKS, TR } from './world.js';

const $ = id => document.getElementById(id);
const FX = [
  ['Ruído procedural', 'o papel branco vira terra e neve'], ['Mapa de normais', 'a marca do propulsor afunda'], ['Mapa de rugosidade', 'o gelo brilha, a borracha não'],
  ['Oclusão de ambiente', 'sombra debaixo das árvores'], ['Céu HDRI', 'chega o fim de tarde'], ['Sombras suaves', 'a floresta deita na estrada'],
  ['Reflexo planar', 'o lago vira espelho'], ['Dispersão de luz', 'a neve acende por dentro'], ['Partículas', 'poeira e neve voando de cada propulsor'],
  ['Luz volumétrica', 'o farol ganha facho'], ['Desfoque de movimento', 'agora parece rápido'], ['Correção de cor', 'o jogo vira filme'],
];
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('rasante.' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('rasante.' + k, JSON.stringify(v)); } catch { /* sem armazenamento */ } } };
function fail(m) { $('menu').hidden = true; $('err').hidden = false; $('errT').textContent = m; }

const touch = matchMedia('(pointer:coarse)').matches;
// Automática: começa leve e ajusta a resolução para ficar em 60 quadros por segundo. px = pixels desenhados, out = pixels na tela.
const LITE = { msaa: 0, shadow: 1024, dens: .7, near: 0, lite: 1, parts: 700 };
const LEVELS = [[9e5, 1.35e6, 380], [6.6e5, 1.1e6, 280], [4.8e5, 9e5, 240], [3.4e5, 7e5, 200], [2.3e5, 5.5e5, 170]].map(([px, out, refl]) => ({ ...LITE, px, out, refl }));
const QUAL = { auto: LEVELS[2], baixa: { ...LEVELS[3], dens: .5 }, alta: { px: 2.1e6, out: 2.1e6, msaa: 4, shadow: 2048, refl: 720, dens: 1, near: 1, lite: 0, parts: 1600 } };
let qName = store.get('q2', touch ? 'auto' : 'alta'); if (!QUAL[qName]) qName = 'auto';

function boot() {
  let renderer;
  try { renderer = new T.WebGLRenderer({ canvas: $('c'), antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' }); }
  catch { return fail('Este navegador não liberou o WebGL 2, que desenha o jogo. Tente abrir no Chrome ou no Safari atualizados.'); }
  renderer.outputColorSpace = T.LinearSRGBColorSpace; renderer.info.autoReset = true; renderer.setPixelRatio(1);
  $('c').addEventListener('webglcontextlost', e => { e.preventDefault(); fail('O celular liberou a memória da placa de vídeo. Recarregue a página para voltar a correr.'); });

  let level = clamp(store.get('lv', 2), 0, 4), q = qName === 'auto' ? LEVELS[level] : QUAL[qName];
  const V3 = (x = 0, y = 0, z = 0) => ({ value: new T.Vector3(x, y, z) }), F = v => ({ value: v });
  const U = {
    uTime: F(0), uTod: F(0), uBio: F(0), uFogK: F(.0034), uHead: F(.4), uSnow: { value: new T.Vector2(2400, 4600) }, uTun: { value: new T.Vector4(1e7, 1e7, 1, 0) }, uAnchor: V3(), uSunDir: V3(.6, .25, -.7), uSunCol: V3(5, 3, 2), uHeadPos: V3(), uHeadDir: V3(0, 0, -1), uGlowPos: V3(), uGlowCol: V3(),
    uEnv: F(null), uNoise: F(null), uNorm: F(null), uFx: F(new Array(12).fill(1)), uShadow: F(null), uShadowMat: F(new T.Matrix4()), uShadowRad: { value: new T.Vector2() },
    uTrail: F(null), uAoMap: F(null), uAoWin: { value: new T.Vector4(0, 0, 200, 200) }, uTrailWin: { value: new T.Vector2() }, uBlob: { value: [0, 1, 2, 3].map(() => new T.Vector4(0, -99, 0, 0)) }, uReflect: F(0), uRefl: F(null), uMirror: F(new T.Matrix4()), uWind: V3(1.5, 0, 1),
  };
  const tx = makeTextures(renderer, 1024); U.uNoise.value = tx.noise; U.uNorm.value = tx.norm;
  const scene = new T.Scene(), shadowScene = new T.Scene(), cam = new T.PerspectiveCamera(62, 1, .3, 3200);
  const opts = { ...q }, pipe = makePipeline(renderer, U, scene, shadowScene, opts);
  const terrain = makeTerrain(U, scene), water = makeWater(U, scene), hills = makeMountains(U, scene);
  const props = makeProps(U, scene, shadowScene, foliageAtlas()); props.setDensity(q.dens, q.near); opts.simple = props.simple;
  const parts = makeParticles(U, scene, 1300), weather = makeWeather(U, scene, touch ? 420 : 900);
  const audio = makeAudio(); audio.mute(store.get('mute', false));

  // jet-skis
  const geo = buildSki(), geoM = simplify(geo, .045), geoF = simplify(geo, .1), fgeo = flameGeometry();
  const riders = LIVERY.map((c, i) => {
    const r = new Rider(i), m = new T.Mesh(geo, skiMaterial(U, c)), d = new T.Mesh(geoF, skiDepthMaterial()), f = new T.Mesh(fgeo, flameMaterial(U, c[2]));
    for (const o of [m, d, f]) { o.matrixAutoUpdate = false; o.frustumCulled = false; } f.renderOrder = 7; scene.add(m, f); shadowScene.add(d); const all = [m, d, f];
    r.meshes = all; r.on = !i; r.fc = new T.Color(c[2]); return r;
  });
  const me = riders[0];

  // o modo leve muda os programas da placa de vídeo, não só os números
  function setLite(v) { const all = [...pipe.mats]; for (const sc of [scene, shadowScene]) sc.traverse(o => { if (o.material) all.push(o.material); }); for (const m of new Set(all)) { if (v) m.defines = { ...m.defines, LITE: 1 }; else if (m.defines) delete m.defines.LITE; m.needsUpdate = true; } }
  setLite(q.lite);
  function resize() {
    const w = innerWidth, h = innerHeight, max = Math.min(devicePixelRatio || 1, 3), size = px => { const k = Math.min(max, Math.sqrt(px / (w * h))); return [Math.max(2, Math.round(w * k / 2) * 2), Math.max(2, Math.round(h * k / 2) * 2)]; };
    const [W, H] = size(q.px), [A, B] = size(q.out); renderer.setSize(A, B, false); pipe.resize(W, H); cam.aspect = w / h; pipe.cut();
  }
  function setLevel(n) { level = n; q = LEVELS[n]; Object.assign(opts, q); store.set('lv', n); resize(); }
  function setQuality(n) { const was = q.lite; qName = n; q = n === 'auto' ? LEVELS[level] : QUAL[n]; Object.assign(opts, q); if (was !== q.lite) setLite(q.lite); pipe.makeShadow(q.shadow); props.setDensity(q.dens, q.near); lastC = null; resize(); drawQual(); gov.reset(); store.set('q2', n); }
  let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(resize, 120); });

  // estado
  let mode = 'title', t = 0, raceT = 0, count = 0, lastC = null, topV = 0, shake = 0, flash = 0, fade = 0, demoT = 0, demoI = -1, msgT = 0, paused = false, snowSaid = false;
  const fxOn = store.get('fx', null) || new Array(12).fill(true), camY = { y: 0 }; let camH = 0, camU = 0, fovK = 0, orb = 0, slow = 0, tipS = 0, lastPos = 0, track = clamp(store.get('track', 0), 0, 2), worldT = null;
  const key = {}, inp = { steer: 0, turbo: false, brake: false };

  function say(txt, sec = 1, small = false) { const b = $('big'); b.textContent = txt; b.className = 'show' + (small ? ' small' : ''); msgT = sec; }
  function show(id) { for (const k of ['menu', 'pause', 'end']) $(k).hidden = k !== id; }
  function world(i) { if (worldT === i) return; worldT = i; setTrack(i); terrain.reset(); props.reset(); U.uSnow.value.set(TR.snow[0], TR.snow[1]); lastC = null; $('route').style.setProperty('--a', TR.snow[0] / TR.len * 100 + '%'); $('route').style.setProperty('--b', TR.snow[1] / TR.len * 100 + '%'); }
  const TITLE = [[330, 1480], [2400, 3120], [1330, 2380]];
  function setup(kind) {
    world(kind === 'demo' ? -1 : track); slow = 0; tipS = 0; lastPos = 0; msgT = 0; $('big').className = '';
    mode = kind; raceT = 0; topV = 0; paused = false; props.taken.clear(); lastC = null; pipe.resetTrails(); pipe.cut(); parts.clear(); snowSaid = false; fade = 0; shake = 0; demoI = -1; demoT = 0;
    const race = kind === 'race';
    const s0 = kind === 'title' ? TITLE[track][0] : kind === 'demo' ? 4275 : race ? -40 : 20;
    me.reset(s0, race ? 2.6 : 0); me.energy = race || kind === 'free' ? .5 : 1; if (kind === 'title' || kind === 'demo') me.v = 40;
    riders.forEach((r, i) => { r.on = !i || race; if (i && race) r.reset(-34 + i * 5.6, i % 2 ? -2.6 : 2.6); });
    camH = me.head; camU = me.u; camY.y = me.y; orb = 0;
    if (kind !== 'demo') fxOn.forEach((v, i) => { U.uFx.value[i] = v ? 1 : 0; }); else U.uFx.value.fill(0);
    $('hud').hidden = kind === 'title' || kind === 'demo'; $('cap').hidden = kind !== 'demo'; $('pos').style.visibility = race ? '' : 'hidden'; $('route').style.visibility = race ? '' : 'hidden';
    show(kind === 'title' ? 'menu' : null); count = race ? 3.6 : 0; if (kind === 'free') say('Vá o mais longe que puder', 2, true);
    if (kind === 'title') { const b = store.get('best.' + TR.id, null), d = store.get('far', 0); $('best').textContent = [b && `Melhor tempo: ${fmt(b)}`, d > 500 && `Mais longe: ${km(d)}`].filter(Boolean).join('   ·   '); }
  }
  const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')},${Math.floor(s * 10 % 10)}`, km = m => (m / 1000).toFixed(1).replace('.', ',') + ' km';
  const far = () => { if (mode === 'free' && me.s > store.get('far', 0)) store.set('far', Math.round(me.s)); };

  function finish() {
    const p = place(), bk = 'best.' + TR.id, best = store.get(bk, null), rec = !best || raceT < best; if (rec) store.set(bk, raceT);
    const list = riders.map(r => ({ n: NAMES[r.i], me: !r.i, t: r.done || raceT + (TR.len - r.s) / Math.max(r.v, 55), c: LIVERY[r.i][0] })).sort((a, b) => a.t - b.t); $('rank').innerHTML = list.map((r, i) => `<li${r.me ? ' class="me"' : ''}><b>${i + 1}</b><i style="background:${r.c}"></i><span>${r.n}</span><em>${fmt(r.t)}</em></li>`).join('');
    mode = 'done'; msgT = 0; $('big').className = ''; $('hud').hidden = true; show('end'); $('endT').textContent = p === 1 ? 'Vitória' : `${p}º lugar`; $('endS').textContent = rec && best ? 'Novo recorde seu nesta pista' : TR.name; $('endTime').textContent = fmt(raceT); $('endV').textContent = `${Math.round(topV * 3.6)} km/h`; $('endB').textContent = fmt(rec ? raceT : best);
    [523, 659, 784, 1046].forEach((f, i) => audio.tone(f, f, .5, .14, 'triangle', i * .11));
  }
  const place = () => 1 + riders.filter((r, i) => i && r.on && (r.done ? !me.done || r.done < me.done : r.s > me.s)).length;

  const ev = (k, a, d) => {
    if (k === 'jump') { slow = 1.5; audio.tone(260, 1150, .7, .1, 'sine'); }
    if (k === 'fell') { flash = .6; fade = .2; pipe.cut(); say('Faltou velocidade na rampa', 2, true); audio.thud(.8); }
    if (k === 'land' && d > 120) { say(`Salto de ${Math.round(d)} m`, 1.8, true); me.energy = Math.min(1, me.energy + .25); audio.tone(520, 1040, .3, .14); }
    if (k === 'land') { shake = Math.max(shake, .25 + a * .5); audio.thud(.25 + a * .35); burst(me, t, parts, Math.round(12 + a * 26), .7 + a); } };
  const near = [];
  function tips() { // avisos do que vem pela frente
    if (me.s < tipS) return; const g = gapAt(me.s, 400, 0), f = forkAt(me.s, 170);
    if (g && me.s < g[0] - 200) { tipS = g[0] + g[1]; say('Salto à frente: segure o turbo', 2.2, true); }
    else if (f && me.s < f[0] + 10) { tipS = f[0] + 200; say(f[2] < 0 ? '‹ Serra   ·   Túnel ›' : '‹ Túnel   ·   Serra ›', 2.6, true); }
  }
  function rules() {
    tips();
    // pedras, células e faixas de turbo
    for (const it of itemsIn(me.s - 8, me.s + 8, near)) {
      const ds = Math.abs(it.s - me.s), du = Math.abs(it.u - me.u), hh = it.t === 'cell' ? Math.abs(me.y + .5 - itemY(it)) : me.y - Math.max(heightAt(it.s, it.u), 0);
      if (it.t === 'cell' && ds < 2.4 && du < 1.9 && hh < 2.4 && !props.taken.has(it.id)) { props.taken.add(it.id); me.energy = Math.min(1, me.energy + .11); audio.tone(660 + (it.id % 10) * 90, 990 + (it.id % 10) * 120, .16, .13); }
      if (it.t === 'pad' && ds < 4.8 && du < 2.6 && hh < 1.6 && me.padT < .8 && lakeMask(it.s, it.u) < .05) { me.padT = 1.5; shake = Math.max(shake, .25); audio.tone(180, 760, .4, .16, 'sawtooth'); }
      if (it.t === 'rock' && ds < it.r + 1.1 && du < it.r * .85 + .55 && hh < it.r * 1.05 + .3 && me.hitT <= 0 && lakeMask(it.s, it.u) < .2) { me.hitT = 1; me.v *= .42; me.uv = (me.u >= it.u ? 1 : -1) * 11; me.vy = 4.5; shake = 1; flash = .22; audio.thud(.9); burst(me, t, parts, 46, 1.5); navigator.vibrate?.(60); }
    }
    for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) { const a = riders[i], b = riders[j]; if (!a.on || !b.on) continue; const ds = a.s - b.s, du = a.u - b.u; if (Math.abs(ds) < 2.9 && Math.abs(du) < 1.75 && Math.abs(a.y - b.y) < 1.4) { const p = (1.75 - Math.abs(du)) * (du >= 0 ? 1 : -1); a.u += p * .5; b.u -= p * .5; a.uv += p * 3.5; b.uv -= p * 3.5; if (!i && t - (me.bump || 0) > .5) { me.bump = t; shake = Math.max(shake, .35); audio.thud(.35); } } }
  }

  function step(dt) {
    const rocks = props.rocksNear(), race = mode === 'race', auto = mode === 'title' || mode === 'demo' || mode === 'done';
    if (race && count > 0) { const a = Math.ceil(count - .6); count -= dt; const b = Math.ceil(count - .6); if (a !== b) { if (b > 0) { say(String(b), .7); audio.tone(440, 440, .18, .2); } else if (b === 0) { say('Já!', .8); audio.tone(880, 880, .5, .25); } } if (count > .6) { riders.forEach(r => r.on && r.idle(dt, t)); return; } count = Math.max(count, 0); if (count <= .6) count = 0; }
    if (auto) { const vm = mode === 'demo' ? 38 : mode === 'title' ? 40 : 60; me.think -= dt; if (me.think <= 0) { me.think = 2.5; me.tgt = Math.sin(me.s * .013) * (mode === 'title' ? 2 : 4); } me.energy = 1; const sv = me.think; think(me, dt, rocks, [me], null, false, null, vm); me.think = sv; }
    else { const st = clamp(inp.steer + (key.ArrowRight || key.d ? 1 : 0) - (key.ArrowLeft || key.a ? 1 : 0), -1, 1); me.energy = Math.min(1, me.energy + dt * .018); me.step(dt, st, (inp.turbo || key[' '] || key.Shift || key.ArrowUp || key.w) && !inp.brake, inp.brake || key.ArrowDown || key.s, CRUISE, ev); raceT += dt; topV = Math.max(topV, me.v); rules(); }
    for (let i = 1; i < 6; i++) if (riders[i].on) { think(riders[i], dt, rocks, riders.filter(r => r.on), race ? me : null, race); if (!riders[i].done && riders[i].s >= TR.len) riders[i].done = raceT; }
    if (race && me.s >= TR.len && !me.done) { me.done = raceT; finish(); }
    if (mode === 'title' && me.s > TITLE[track][1]) { setup('title'); }
    if (!snowSaid && (race || mode === 'free') && me.s > TR.snow[0] + 200) { snowSaid = true; say('A neve está chegando', 2, true); }
  }
  // câmera
  let jumpK = 0; const look = new T.Vector3(), tmp = new T.Vector3(), prevCam = new T.Vector3();
  function camera(dt) {
    const port = cam.aspect < 1, sp = clamp((me.v - 30) / 60); const e = k => 1 - Math.exp(-k * dt);
    fovK += (sp * 8 + me.boost * 9 - fovK) * e(4);
    const base = clamp(2 * Math.atan(Math.tan(.43) / cam.aspect) * 180 / Math.PI, 54, 80); cam.fov = Math.min(96, base + fovK * (port ? .6 : 1)); cam.updateProjectionMatrix();
    const rh = Math.atan(roadSlope(me.s + 14)); camH += (mix(rh, me.head, .45) - camH) * e(5); camU += (me.u - camU) * e(9); camY.y += (me.y - camY.y) * e(me.jumpS ? 10 : me.air ? 5 : 8);
    const px = roadX(me.s) + camU, intro = mode === 'race' && count > 0 ? smooth(0, 1, (count - .5) / 3.1) : 0, ca = camH + intro * 2.35, cs = Math.cos(camH), sn = Math.sin(camH), big = me.jumpS ? smooth(.3, 1.2, me.airT) : 0; jumpK += (big - jumpK) * e(2.5);
    if (mode === 'title' || mode === 'done' || (mode === 'demo' && demoI === 2 - 1)) {
      orb += dt * .11; const a = mode === 'demo' ? camH + .5 : camH + (mode === 'done' ? 2.5 + orb * 1.5 : 2.55 + Math.sin(orb) * .5), R = mode === 'demo' ? 5 : port ? 6.2 : 5.2;
      const x = px - Math.sin(a) * R, z = -me.s + Math.cos(a) * R, sC = -z, uC = x - roadX(sC); cam.position.set(x, Math.max(camY.y + (mode === 'demo' ? 2.6 : 1.15 + .35 * Math.sin(orb * .7)), groundAt(sC, uC) + .7), z);
      look.set(px, me.y + (mode === 'title' ? (port ? -.15 : .75) : .3), -me.s); if (mode === 'title' && !port) look.addScaledVector(tmp.set(Math.cos(a), 0, Math.sin(a)), -1.7);
    } else {
      const R = (port ? 6.6 : 5.9) + me.boost * 1.1 + sp * .5 + jumpK * 3.2 - intro * 1.4, hh = (port ? 2.75 : 2.25) + jumpK * 1.7 - intro * 1.2, sd = ca + jumpK * .42; const x = px - Math.sin(sd) * R, z = -me.s + Math.cos(sd) * R, sC = -z, uC = x - roadX(sC);
      cam.position.set(x, Math.max(camY.y + hh, groundAt(sC, uC) + 1.1), z); const lk = 9 * (1 - Math.min(1, intro * 1.6)) * (1 - jumpK * .55); look.set(px + sn * lk, camY.y + mix(port ? 1.0 : 1.15, .35, Math.max(intro, jumpK * .8)) + (me.air ? -jumpK * .8 : clamp((groundAt(me.s + 16, me.u) - me.gy || 0) * .3, -1.2, 1.4)), -me.s - cs * lk);
    }
    shake = Math.max(0, shake - dt * 1.9); const k = shake * shake * .35 + me.boost * .012 + sp * .004; cam.position.x += (Math.sin(t * 71) + Math.sin(t * 43)) * k * .5; cam.position.y += (Math.sin(t * 83) + Math.cos(t * 57)) * k * .5;
    cam.up.set(0, 1, 0); cam.lookAt(look); cam.rotateZ(-me.st * .035 * (mode === 'race' || mode === 'free' ? 1 : 0)); cam.updateMatrixWorld();
  }

  // luz do dia acompanha a distância: fim de tarde → pôr do sol → noite com aurora
  let tunK = 0;
  function light() {
    const s = me.s, tod = timeOfDay(s), b = biome(s); U.uTod.value = tod; U.uBio.value = b;
    const az = 40 * Math.PI / 180, el = mix(15.5, 6.2, clamp(tod)) * Math.PI / 180; U.uSunDir.value.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    const f5 = U.uFx.value[4], n = 1 - .93 * smooth(.8, 1.2, tod);
    U.uSunCol.value.set(mix(1.5, mix(6.6, 5.9, tod) * n, f5), mix(1.5, mix(3.75, 2.5, tod) * n, f5), mix(1.5, mix(1.85, 1.3, tod) * n + (1 - n) * .3, f5));
    if (f5 < 1) U.uSunDir.value.lerp(tmp.set(.35, .85, -.3), 1 - f5).normalize();
    U.uFogK.value = mix(.0027, .0033, b) * mix(.75, 1, f5); const tn = inTunnel(me.s, me.u) ? 1 : 0; tunK += (tn - tunK) * .08; U.uHead.value = mix(.4, 1.15, Math.max(smooth(.15, .8, tod), tunK)); const F2 = forkAt(s + 60, 260); if (F2) { const T2 = tunnelOf(F2); U.uTun.value.set(T2.a, T2.b, T2.side, 1); } else U.uTun.value.x = U.uTun.value.y = 1e7;
    U.uWind.value.set(mix(1.2, 3.4, b), .2, mix(1.5, 3, b));
  }

  function demo(dt) {
    demoT += dt; const D = 4.3, i = Math.floor((demoT - 2) / D);
    if (demoI !== i) { demoI = i; if (i > 13) { $('cap').hidden = true; return setup('title'); } const k = clamp(i, 0, 11); $('capN').textContent = i < 0 ? '0' : i > 11 ? '12' : i + 1; $('capA').textContent = i < 0 ? 'Sem nenhum comando' : i > 11 ? 'Tudo ligado' : FX[k][0]; $('capB').textContent = i < 0 ? 'o mundo é papel branco' : i > 11 ? 'é assim que você corre' : (i ? FX[k][1] : 'o papel branco vira neve'); if (i >= 0) audio.tone(320 + i * 30, 640 + i * 60, .25, .1); }
  }

  let warmed = false;
  const segs = [], qv = new T.Vector3(), weath = new T.Vector3();
  function frame(dt) {
    if (slow > 0 && !paused) { slow -= dt; dt *= slow < 1.15 && slow > 0 ? mix(1, .5, smooth(0, .25, slow) * smooth(1.15, .9, slow)) : 1; } // o salto grande ganha um instante em câmera lenta
    let left = dt; if (!paused) { while (left > 1e-4) { const h = Math.min(left, 1 / 50); step(h); left -= h; } t += dt; if (mode === 'demo') demo(dt); }
    U.uTime.value = t; for (let i = 0; i < 12; i++) { const g = mode === 'demo' ? (demoI >= i ? 1 : 0) : fxOn[i] ? 1 : 0, f = U.uFx.value; f[i] += clamp(g - f[i], -dt * 1.5, dt * 1.5); if (Math.abs(f[i] - g) < .002) f[i] = g; }
    const c = Math.floor(me.s / 48); if (c !== lastC) { lastC = c; warmed = false; terrain.update(me.s); props.fill(me.s, renderer); } else { terrain.update(me.s); if (!warmed && me.s / 48 - c > .6) { warmed = true; props.warm(me.s); } }
    light(); camera(Math.max(dt, 1e-4)); U.uAnchor.value.copy(cam.position);
    segs.length = 0; let bi = 0;
    for (const r of riders) {
      const vis = r.on && r.s > me.s - 70 && r.s < me.s + 560; r.meshes.forEach(m => { m.visible = vis; m.matrix.copy(r.mat); m.matrixWorldNeedsUpdate = true; }); if (!vis) continue;
      const [m, d, f] = r.meshes; m.geometry = r.i ? (r.s - me.s < 16 ? geoM : geoF) : geo; m.material.uniforms.uLean.value = d.material.uniforms.uLean.value = r.lean; m.material.uniforms.uThrust.value = f.material.uniforms.uThrust.value = r.thrust * (.93 + .07 * Math.sin(t * 47 + r.i)); m.material.uniforms.uFrost.value = smooth(mix(...TR.snow, .27), mix(...TR.snow, 1.25), r.s);
      if (bi < 4) U.uBlob.value[bi++].set(r.pos.x, 0, r.pos.z, clamp(1.4 - r.h * .8, 0, 1));
      if (!paused) { const x = r.pos.x - Math.sin(r.head) * .4, z = r.pos.z + Math.cos(r.head) * .4, k = clamp(1.35 - r.h * .75, 0, 1) * clamp(r.v / 14, 0, 1) * (.8 + r.boost * .2); if (r.prev.length && r.s - me.s < 54 && r.s - me.s > -20) segs.push([r.prev[0], r.prev[1], x, z, k]); r.prev = [x, z]; if (r.s - me.s < 170) emitTrail(r, dt, t, parts, 0, (r.i ? 80 : 190) * (q.lite ? .55 : 1.1)); }
    }
    while (bi < 4) U.uBlob.value[bi++].set(0, -99, 0, 0);
    parts.flush(); const nofx = U.uFx.value[8] < .01; parts.mesh.visible = !nofx; weather.mesh.visible = !nofx;
    U.uHeadPos.value.set(0, .69, -1.62).applyMatrix4(me.mat); U.uHeadDir.value.set(0, -.045, -1).transformDirection(me.mat); U.uGlowPos.value.set(0, .12, 1.0).applyMatrix4(me.mat); const gk = me.thrust * 1.5 * clamp(1.6 - me.h, 0, 1); U.uGlowCol.value.set(me.fc.r * gk, me.fc.g * gk, me.fc.b * gk);
    if (dt > 0) weather.uCamV.value.copy(cam.position).sub(prevCam).divideScalar(dt).clampLength(0, 100); prevCam.copy(cam.position);
    const b = U.uBio.value; if (!paused) { weath.x += dt * mix(1, 5, b); weath.y -= dt * mix(.15, 2.6, b); weath.z += dt * mix(.6, 3, b); } const wr = (v, m) => ((v % m) + m) % m; weather.uDrift.value.set(wr(weath.x - cam.position.x, 44), wr(weath.y - cam.position.y, 20), wr(weath.z - cam.position.z, 52)); weather.uCamV.value.x -= mix(1, 5, b); weather.uCamV.value.y += 2.6 * b;
    hills.position.set(cam.position.x, 0, cam.position.z);
    const L = nearestLake(me.s), lake = L[0] - L[1] - 40 < me.s + 420 && L[0] + L[1] > me.s - 30, river = !lake && !!(gapAt(me.s, 620, 40) || gapAt(me.s + 200, 420, 0)); water.visible = lake || river; water.uRiver.value = river ? 1 : 0; water.position.set(roadX(me.s + 200), 0, -me.s - 300);
    props.frame(me.s, t, mode === 'race' || mode === 'done', mode !== 'race' && mode !== 'done');
    fade = Math.min(1, fade + dt * 1.8); flash = Math.max(0, flash - dt * 1.2); pipe.P.uFade.value = fade; pipe.P.uFlash.value = flash;
    qv.set(cam.position.x, 0, cam.position.z); tmp.set(0, 0, -1).applyQuaternion(cam.quaternion); tmp.y = 0; tmp.normalize(); qv.addScaledVector(tmp, 58); qv.y = me.y + 4;
    pipe.trails(me.s, segs); pipe.render(cam, paused ? 1 : dt, { focus: qv, lake, hide: [water, parts.mesh, weather.mesh] });
    hud(dt);
    audio.update(!paused && mode !== 'title' && document.visibilityState === 'visible', me.v, me.boost, me.air ? 1 : 0);
  }

  const foes = riders.slice(1).map(r => { const d = document.createElement('s'); d.style.background = LIVERY[r.i][0]; $('dot').before(d); return d; });
  let hudT = 0;
  function hud(dt) {
    if (msgT > 0) { msgT -= dt; if (msgT <= 0) $('big').className = $('big').className.replace('show', ''); }
    hudT -= dt; if (hudT > 0 || $('hud').hidden) return; hudT = .07;
    $('kmh').textContent = Math.round(me.v * 3.6); $('ring').style.transform = `scaleX(${me.energy.toFixed(3)})`; $('bTurbo').classList.toggle('on', me.boost > .4); $('bBrake').classList.toggle('on', !!(inp.brake || key.ArrowDown || key.s));
    if (mode === 'race') { const p = place(); if (p !== lastPos) { $('posN').textContent = p; if (lastPos) { $('pos').className = ''; void $('pos').offsetWidth; $('pos').className = p < lastPos ? 'up' : 'down'; if (p < lastPos) audio.tone(700, 1050, .14, .07); } lastPos = p; } $('clock').textContent = fmt(raceT); $('dot').style.left = clamp(me.s / TR.len) * 100 + '%'; foes.forEach((d, i) => { d.style.left = clamp(riders[i + 1].s / TR.len) * 100 + '%'; }); } else $('clock').textContent = km(Math.max(0, me.s));
  }

  // entradas: arrastar em qualquer lugar vira; botões seguram
  const T0 = $('touch'); let pid = null, x0 = 0;
  T0.addEventListener('pointerdown', e => { if (pid !== null) return; pid = e.pointerId; x0 = e.clientX; try { T0.setPointerCapture(pid); } catch { /* ok */ } });
  T0.addEventListener('pointermove', e => { if (e.pointerId !== pid) return; const R = clamp(innerWidth * .16, 46, 92), d = e.clientX - x0; if (Math.abs(d) > R) x0 = e.clientX - Math.sign(d) * R; const v = clamp((e.clientX - x0) / R, -1, 1); inp.steer = Math.sign(v) * Math.pow(Math.abs(v), 1.25); });
  const up = e => { if (e.pointerId === pid) { pid = null; inp.steer = 0; } }; T0.addEventListener('pointerup', up); T0.addEventListener('pointercancel', up);
  const hold = (el, k) => { el.addEventListener('pointerdown', e => { e.preventDefault(); inp[k] = true; try { el.setPointerCapture(e.pointerId); } catch { /* ok */ } }); for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(n, () => { inp[k] = false; }); el.addEventListener('contextmenu', e => e.preventDefault()); }; hold($('bTurbo'), 'turbo'); hold($('bBrake'), 'brake');
  const norm = k => k.length === 1 ? k.toLowerCase() : k;
  addEventListener('keydown', e => { const k = norm(e.key); if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(k) && !$('hud').hidden && !paused) e.preventDefault(); if ((k === 'Escape' || k === 'p') && !e.repeat) { if (paused) resume(); else pause(); } key[k] = true; });
  addEventListener('keyup', e => { key[norm(e.key)] = false; }); addEventListener('blur', () => { for (const k in key) key[k] = false; inp.turbo = inp.brake = false; });
  addEventListener('contextmenu', e => { if (e.target === T0) e.preventDefault(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { pause(); audio.update(false, 0, 0, 0); } });

  function pause() { if (paused || (mode !== 'race' && mode !== 'free')) return; paused = true; far(); show('pause'); $('hud').hidden = true; $('bBack').focus({ preventScroll: true }); }
  function resume() { paused = false; show(null); $('hud').hidden = false; pipe.cut(); }
  const on = (id, f) => $(id).addEventListener('click', () => { audio.start(); f(); });
  let lastKind = 'race'; const go = k => { far(); lastKind = k === 'title' ? lastKind : k; setup(k); };
  on('bRace', () => go('race')); on('bFree', () => go('free')); on('bDemo', () => { setup('demo'); }); on('bCap', () => go('title')); on('bPause', pause); on('bBack', resume); on('bAgain', () => go(lastKind)); on('bMenu', () => go('title')); on('bMenu2', () => go('title')); on('bAgain2', () => go('race'));
  on('bOn', () => { mode = 'free'; lastKind = 'free'; riders.forEach((r, i) => { r.on = !i; }); show(null); $('hud').hidden = false; $('pos').style.visibility = $('route').style.visibility = 'hidden'; pipe.cut(); });
  on('bSound', () => { audio.mute(!audio.muted); store.set('mute', audio.muted); drawSound(); });
  function drawSound() { const b = $('bSound'); b.textContent = audio.muted ? 'Desligado' : 'Ligado'; b.setAttribute('aria-pressed', !audio.muted); }
  function drawQual() { $('qual').innerHTML = [['auto', 'Automática'], ['baixa', 'Leve'], ['alta', 'Máxima']].map(([k, n]) => `<button data-q="${k}" aria-pressed="${k === qName}">${n}</button>`).join(''); }
  $('qual').addEventListener('click', e => { const k = e.target.dataset.q; if (k) setQuality(k); });
  $('fx').innerHTML = FX.map(([a, b], i) => `<li><button data-i="${i}" aria-pressed="${fxOn[i]}"><b>${i + 1}</b><span>${a}<small>${b}</small></span><i></i></button></li>`).join('');
  $('fx').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const i = +b.dataset.i; fxOn[i] = !fxOn[i]; b.setAttribute('aria-pressed', fxOn[i]); store.set('fx', fxOn); });
  drawSound(); drawQual();
  // escolha da pista, com o traçado desenhado a partir dos mesmos dados do jogo
  function drawTracks() {
    $('tracks').innerHTML = TRACKS.map((k, i) => { const y = s => { let h = 34; for (const g of k.gaps) h -= 26 * Math.min(smooth(-420, -20, s - g[0]), 1 - smooth(g[1] + 20, g[1] + 420, s - g[0])) * (s > g[0] && s < g[0] + g[1] ? 0 : 1); return h; }; let d = '', pen = 'M', fk = ''; for (let s = 0; s <= k.len; s += 40) { const gap = k.gaps.some(g => s > g[0] && s < g[0] + g[1]); if (gap) { pen = 'M'; continue; } d += `${pen}${(s / k.len * 100).toFixed(1)} ${y(s).toFixed(1)}`; pen = 'L'; } for (const f of k.forks) { const a = f[0] / k.len * 100, b = (f[0] + f[1]) / k.len * 100; fk += `M${a.toFixed(1)} 34C${(a + 2).toFixed(1)} 20 ${(b - 2).toFixed(1)} 20 ${b.toFixed(1)} 34`; } return `<button data-t="${i}" aria-pressed="${i === track}"><b>${k.name}</b><svg viewBox="-2 0 104 40" preserveAspectRatio="none" aria-hidden="true"><path d="${d}${fk}"/></svg><small>${km(k.len)} · ${k.gaps.length} salto${k.gaps.length > 1 ? 's' : ''} · ${k.forks.length} desvios</small></button>`; }).join('');
  }
  $('tracks').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; audio.start(); track = +b.dataset.t; store.set('track', track); drawTracks(); setup('title'); });
  drawTracks();
  let fpsOn = store.get('fps', false); const drawFps = () => { $('bFps').textContent = fpsOn ? 'Ligado' : 'Desligado'; $('bFps').setAttribute('aria-pressed', fpsOn); $('fps').hidden = !fpsOn; }; on('bFps', () => { fpsOn = !fpsOn; store.set('fps', fpsOn); drawFps(); });
  if (document.fullscreenEnabled) { $('fullRow').hidden = false; on('bFull', () => { (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => { $('fullRow').hidden = true; }); }); document.addEventListener('fullscreenchange', () => { $('bFull').textContent = document.fullscreenElement ? 'Sair' : 'Entrar'; }); }
  if (!touch) $('help').textContent = 'Setas ou A e D viram. Espaço é o turbo. Seta para baixo freia. Esc pausa.';

  // Mantém 60 quadros: mede blocos de quadros e troca de nível. Se baixar o nível não ajuda, o limite não é a placa de vídeo e ele volta.
  const gov = (() => {
    let sum = 0, n = 0, skip = 40, first = 0, lock = 0, good = 0; const failed = new Set();
    return {
      reset() { sum = n = 0; skip = 40; first = lock = good = 0; failed.clear(); },
      tick(raw) {
        if (qName !== 'auto' || raw > .25) return; if (skip > 0) { skip--; return; } sum += raw; if (++n < 32) return; const a = sum / n; sum = n = 0;
        if (a > 1 / 55) { good = 0; if (lock) return; if (!first) first = a; failed.add(level); if (level < 4) { setLevel(Math.min(4, level + (a > 1 / 38 ? 2 : 1))); skip = 18; } else { lock = 1; if (a > first * .92) { setLevel(2); skip = 18; } } }
        else if (++good > (mode === 'title' ? 4 : 14) && level > 0 && !failed.has(level - 1) && !lock) { good = 0; setLevel(level - 1); skip = 18; }
      },
    };
  })();

  drawFps(); resize(); setup('title');
  // desenha tudo uma vez antes de liberar o botão, para nada engasgar quando aparecer na pista
  renderer.compile(scene, cam); renderer.compile(shadowScene, cam);
  frame(1 / 60); { const off = []; for (const sc of [scene, shadowScene]) sc.traverse(o => { if (o.isMesh && !o.visible && o.geometry.attributes.position) { off.push(o); o.visible = true; } }); pipe.render(cam, 1 / 60, { focus: me.pos, lake: true, hide: [water] }); off.forEach(o => { o.visible = false; }); }
  let last = 0, fN = 0, fT = 0, fW = 0;
  const auto = !/[#]teste/.test(location.hash);
  function loop(now) {
    requestAnimationFrame(loop); if (document.hidden || (paused && now - last < 90)) { if (!paused) last = now; return; } // na pausa, desenha pouco para não esquentar o aparelho
    const raw = (now - last) / 1000; last = now; let dt = clamp(raw, 1 / 240, 1 / 12); for (const k of [1 / 120, 1 / 90, 1 / 60]) if (Math.abs(dt - k) < k * .14) dt = k; // passo regular: o movimento fica liso
    frame(paused ? 0 : dt); if (!paused) gov.tick(raw);
    if (fpsOn) { fT += raw; fN++; fW = Math.max(fW, raw); if (fT > .5) { $('fps').textContent = `${Math.round(fN / fT)} fps · nível ${qName === 'auto' ? level + 1 : '–'} · pior ${Math.round(fW * 1000)} ms`; fT = fN = fW = 0; } }
  }
  if (auto) requestAnimationFrame(n => { last = n; loop(n); });
  for (const [k, l] of [['bRace', 'Correr'], ['bFree', null], ['bDemo', null]]) { $(k).disabled = false; if (l) $(k).textContent = l; }
  window.rasante = { sim(n, h = 1 / 50) { for (let i = 0; i < n; i++) { step(h); t += h; if (Math.floor(me.s / 48) !== lastC) { lastC = Math.floor(me.s / 48); props.fill(me.s, renderer); } } }, place, me, riders, U, terrain, gov, setLevel, TRACKS, pick(i) { track = i; }, get level() { return level; }, scene, frame, setup, setQuality, fxOn, pipe, renderer, cam, props, inp, get mode() { return mode; }, set count(v) { count = v; }, set demoT(v) { demoT = v; }, set fade(v) { fade = v; } };
}
requestAnimationFrame(() => setTimeout(() => { try { boot(); } catch (e) { console.error(e); fail('Algo falhou ao montar a pista. Recarregue a página; se continuar, tente outro navegador.'); } }, 30));
