import * as T from '../vendor/three.module.min.js';
import { makeTextures } from './textures.js';
import { foliageAtlas } from './flora.js';
import { makeTerrain, makeWater, makeMountains } from './terrain.js';
import { makeProps } from './props.js';
import { makeParticles, makeWeather } from './particles.js';
import { makeAmbient } from './ambient.js';
import { makePlaces, STAGES } from './places.js';
import { KINDS } from './creatures.js';
import { mouth } from './wyrm.js';
import { buildBeast, buildPerson } from './beasts.js';
import { makeNet } from './net.js';
import { makePipeline } from './pipeline.js';
import { makeAudio } from './audio.js';
import { buildModels, buildPig, buildHand, objMaterials, Batch, makeFire, makeBreath, makeIcons } from './models.js';
import { makeGame, SLOTS } from './game.js';
import { brasilia } from './clock.js';
import { makeUI, makeInput, view, press } from './ui.js';
import { ITEMS } from './items.js';
import { clamp, mix, smooth, heightAt, biome, SNOW } from './world.js';

const $ = id => document.getElementById(id);
const FX = [
  ['Ruído procedural', 'o papel branco vira terra e neve'], ['Mapa de normais', 'relevo no chão, na casca e na pedra'], ['Mapa de rugosidade', 'a água brilha, a terra não'],
  ['Oclusão de ambiente', 'sombra debaixo das árvores'], ['Céu HDRI', 'dia, tarde e noite na hora de Brasília'], ['Sombras suaves', 'a árvore deita no chão'],
  ['Reflexo planar', 'o lago vira espelho'], ['Dispersão de luz', 'a folha e a neve acendem por dentro'], ['Partículas', 'lascas, poeira e neve no ar'],
  ['Luz volumétrica', 'raios de sol entre os troncos'], ['Desfoque de movimento', 'leve, só ao virar rápido'], ['Correção de cor', 'o jogo vira filme'],
];
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('rasante.' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('rasante.' + k, JSON.stringify(v)); return true; } catch { return false; } }, del(k) { try { localStorage.removeItem('rasante.' + k); } catch { /* sem armazenamento */ } } };
function fail(m) { $('menu').hidden = true; $('err').hidden = false; $('errT').textContent = m; }
const touch = matchMedia('(pointer:coarse)').matches;

// Todas as qualidades se ajustam sozinhas para ficar em 60 quadros por segundo; elas só mudam onde começam e até onde sobem.
// px = pixels desenhados, out = pixels na tela, every = de quantos em quantos quadros a sombra é refeita
const LEVELS = [
  { px: 2.0e6, out: 2.2e6, shadow: 2048, refl: 620, ao: 2, dens: 1, grass: 30, every: 1, blur: .5 }, { px: 1.45e6, out: 1.9e6, shadow: 2048, refl: 460, ao: 2, dens: 1, grass: 28, every: 2, blur: .5 },
  { px: 1.05e6, out: 1.5e6, shadow: 1024, refl: 340, ao: 1, dens: .9, grass: 26, every: 2, blur: .4 }, { px: 7.6e5, out: 1.2e6, shadow: 1024, refl: 270, ao: 1, dens: .75, grass: 24, every: 2, blur: .4 },
  { px: 5.4e5, out: 9.5e5, shadow: 1024, refl: 220, ao: 1, dens: .6, grass: 21, every: 3, blur: 0 }, { px: 3.8e5, out: 7.4e5, shadow: 1024, refl: 0, ao: 0, dens: .45, grass: 18, every: 3, blur: 0 }, { px: 2.5e5, out: 5.6e5, shadow: 512, refl: 0, ao: 0, dens: .3, grass: 15, every: 4, blur: 0 },
];
const LOW = LEVELS.length - 1, QUAL = { auto: ['Automática', 3, 1], baixa: ['Leve', 5, 4], alta: ['Máxima', 1, 0] }; // nome, nível inicial, nível mais alto permitido
let qName = store.get('q3', 'auto'); if (!QUAL[qName]) qName = 'auto';

const breathe = txt => { if (txt) $('bPlay').textContent = txt; return new Promise(r => setTimeout(r, 0)); }; // deixa a tela respirar entre uma etapa e outra
async function boot() {
  let renderer;
  try { renderer = new T.WebGLRenderer({ canvas: $('c'), antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' }); }
  catch { return fail('Este navegador não liberou o WebGL 2, que desenha o jogo. Tente abrir no Chrome ou no Safari atualizados.'); }
  renderer.outputColorSpace = T.LinearSRGBColorSpace; renderer.setPixelRatio(1);
  $('c').addEventListener('webglcontextlost', e => { e.preventDefault(); save(); fail('O celular liberou a memória da placa de vídeo. Recarregue a página: seu mundo está guardado.'); });

  const lv0 = store.get('lv.' + qName, QUAL[qName][1]); let level = clamp(lv0, QUAL[qName][2], LOW), q = LEVELS[level];
  const V3 = (x = 0, y = 0, z = 0) => ({ value: new T.Vector3(x, y, z) }), F = v => ({ value: v }), fxOn = store.get('fx', null) || new Array(12).fill(true);
  const U = {
    uTime: F(0), uTod: F(0), uBio: F(0), uFogK: F(.0024), uFill: F(1), uSnow: { value: new T.Vector2(...SNOW) }, uAnchor: V3(), uSunDir: V3(.6, .25, -.7), uSunCol: V3(5, 3, 2), uLamp: { value: [0, 1, 2, 3].map(() => new T.Vector4()) },
    uEnv: F(null), uNoise: F(null), uNorm: F(null), uGrav: F(null), uPar: F(level < 3 ? 1 : 0), uFx: F(fxOn.map(v => (v ? 1 : 0))), uShadow: F(null), uShadowMat: F(new T.Matrix4()), uShadowRad: { value: new T.Vector2() },
    uAoMap: F(null), uAoWin: { value: new T.Vector4(0, 0, 200, 200) }, uReflect: F(0), uPlanar: F(0), uRefl: F(null), uMirror: F(new T.Matrix4()), uWind: V3(1.5, 0, 1),
    uMine: { value: new T.Vector4() }, uMineR: { value: new T.Vector2(1, 0) }, uUnder: F(0), uWet: F(0), uCloud: F(0),
  };
  const tx = makeTextures(renderer, 1024); U.uNoise.value = tx.noise; U.uNorm.value = tx.norm; U.uGrav.value = tx.grav;
  const scene = new T.Scene(), shadowScene = new T.Scene(), cam = new T.PerspectiveCamera(70, 1, .06, 3200); cam.rotation.order = 'YXZ';
  const opts = { ...q }, pipe = makePipeline(renderer, U, scene, shadowScene, opts), terrain = makeTerrain(U, scene), water = makeWater(U, scene), hills = makeMountains(U, scene);
  const props = makeProps(U, scene, shadowScene, foliageAtlas()); props.quality(q); opts.simple = props.simple;
  const parts = makeParticles(U, scene, 900), weather = makeWeather(U, scene, 700), amb = makeAmbient(U, scene), fire = makeFire(U, scene), breath = makeBreath(U, scene), audio = makeAudio(); audio.mute(store.get('mute', false));

  // modelos e lotes
  await breathe('Fazendo ferramentas…'); const models = buildModels(), mats = objMaterials(U), hand = {}; for (const k of ['normal', 'quente', 'leve']) { await breathe(); hand[k] = new Batch(buildHand(k), mats, 1, scene); }
  for (const [k, f] of STAGES) { await breathe(k === 'vila' ? 'Erguendo a vila…' : k === 'castelo' ? 'Erguendo o castelo…' : 'Cavando a mina…'); f(); } const places = makePlaces(U, scene, shadowScene, mats);
  await breathe('Soltando os bichos…'); const herd = {}; for (const k in KINDS) { const g = f => (k === 'porco' ? buildPig(f) : k === 'morto' ? buildPerson(true, f) : buildBeast(k, f)), a = g(true), b = g(false), mt = a.rig ? mats.rig(a) : mats; herd[k] = { near: new Batch(a, mt, 16, scene), far: new Batch(b, mt, 24, scene), sh: new Batch(b, { mat: mt.dep }, 20, shadowScene) }; await breathe(); }
  const folk = (() => { const a = buildPerson(false, true), mt = mats.rig(a); return { near: new Batch(a, mt, 12, scene), sh: new Batch(buildPerson(false, false), { mat: mt.dep }, 12, shadowScene) }; })(); await breathe('Criando o mundo…'); const crys = new Batch(models.cristais, mats, 40, scene), boia = new Batch(models.boia, mats, 1, scene), cart = new Batch(models.carro, mats, 12, scene, shadowScene), wheel = new Batch(models.roda, mats, 24, scene, shadowScene), sela = new Batch(models.sela, mats, 6, scene);
  const line = new T.Line(new T.BufferGeometry().setAttribute('position', new T.BufferAttribute(new Float32Array(14 * 3), 3)), new T.LineBasicMaterial({ color: 0x9a9488 })); line.frustumCulled = false; line.visible = false; line.renderOrder = 5; scene.add(line);
  const B = {}, D = {}, H = {}, GH = {};
  const PCAP = { piso: 240, parede: 320, janela: 120, porta: 60, folha: 60, aba: 240, oitao: 200, fundo: 120, telhado: 1, cerca: 240, tocha: 90, canteiro: 160, pemilho: 160, pemilhoM: 160, peabobora: 160, peaboboraM: 160 };
  for (const k in models) { const it = ITEMS[k]; if (['folha', 'aba', 'oitao', 'fundo', 'pemilho', 'pemilhoM', 'peabobora', 'peaboboraM'].includes(k) || (it?.put && !['terra', 'muda', 'carroca'].includes(it.put) && k !== 'carroca')) B[k] = new Batch(models[k], mats, PCAP[k] || 30, scene, shadowScene); }
  const bitB = { lasca: new Batch(models.lasca, mats, 60, scene), caco: new Batch(models.caco, mats, 60, scene) };
  const lazy = (o, k, cap) => (o[k] ||= new Batch(models[k], mats, cap, scene));
  const ISO = [0, 0, 0], ROT = { machado: [0, -.9, -.6], picareta: [0, -.9, -.6], espada: [0, -.9, -.7], pa: [0, .3, -.7], madeira: [0, .5, .2], graveto: [0, .4, .5], carne: [0, .9, 0], assado: [0, .9, 0], forno: [0, 2.9, 0], cama: [0, 2.6, 0], bau: [0, 2.7, 0], carroca: [0, .75, 0], enxada: [0, -.9, -.6], vara: [0, -.7, -.7], casaco: [0, .4, 0], peixe: [0, 2.2, .1], peixe_a: [0, 2.2, .1], bancada: [0, 2.8, 0], telhado: [0, 2.4, 0] };
  const icons = makeIcons(renderer, models, tx.noise, Object.keys(ITEMS).map(k => [k, k, ROT[ITEMS[k].tool || k] || ISO]));
  const ui = makeUI({ audio, icons, store }), G = makeGame({ audio, parts, terrain, props, ui }), me = G.me; ui.bind(G); await breathe();

  let input = null; function resize() { view.fit(touch); const w = view.w, h = view.h; ui.fit(w, h); input?.rest(); const max = Math.min(devicePixelRatio || 1, 3), size = px => { const k = Math.min(max, Math.sqrt(px / (w * h))); return [Math.max(2, Math.round(w * k / 2) * 2), Math.max(2, Math.round(h * k / 2) * 2)]; }; const [W, X] = size(q.px), [a, b] = size(q.out); renderer.setSize(a, b, false); pipe.resize(W, X); cam.aspect = w / h; cam.fov = clamp(2 * Math.atan(Math.tan(.52) / Math.min(1, cam.aspect * 1.25)) * 180 / Math.PI, 62, 76); cam.updateProjectionMatrix(); pipe.cut(); }
  function setLevel(n) { const old = q; level = n; q = LEVELS[n]; Object.assign(opts, q); U.uPar.value = n < 3 ? 1 : 0; store.set('lv.' + qName, n); if (old.shadow !== q.shadow) pipe.makeShadow(q.shadow); if (old.dens !== q.dens) { props.quality(q); G.dirty = true; } resize(); }
  function setQuality(n) { qName = n; store.set('q3', n); setLevel(clamp(store.get('lv.' + n, QUAL[n][1]), QUAL[n][2], LOW)); gov.reset(); drawQual(); }
  let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(resize, 120); });

  // ---------- estado da partida
  let mode = 'title', t = 0, orb = 0, fade = 0, fpsOn = store.get('fps', true); const live = () => mode === 'play' && !ui.open;
  const OWN = ['hp', 'food', 'inv', 'sel', 'got', 'made', 'put', 'step', 'slept', 'snow', 'home', 'temp', 'wear', 'fish', 'crop', 'rode', 'hauled', 'flags', 'x', 'y', 'z', 'yaw', 'pitch']; let guest = '';
  function save() { if (mode === 'title') return true; const all = G.save(), ok = net.host ? !guest || store.set('visita.' + guest, Object.fromEntries(OWN.map(k => [k, all[k]]))) : store.set('mundo', all); // na casa de um amigo, só a própria mochila é guardada, e à parte
    if (!ok && !save.told) { save.told = 1; ui.say('Este navegador não deixou guardar o mundo', 4); } return ok; }
  input = makeInput(G, { live, place: () => ui.edit.stick, ontap: () => { audio.start(); G.look(3.8); G.act(); } });
  function begin(w) { G.open(w); terrain.update(G.S.x, G.S.z, true); amb.reset(); places.reset(); cloudK = -1; if (!w) G.S.y = heightAt(0, 0); pipe.cut(); fade = 0; }

  // ---------- sol, lua e hora
  const tmp = new T.Vector3(), sd = new T.Vector3(); let night = 0, cloudK = -1;
  function light() {
    const { day, u } = brasilia(G.now()), alt = Math.sin(u * Math.PI) * (day ? .74 : -.62), dusk = !day && alt > -.1; // altura do sol; no crepúsculo (uns 35 min) o clarão fica do lado em que ele se pôs
    const az = (day ? 8 + u * 150 : dusk ? (u < .5 ? 158 : 8) : -30 + u * 120) * Math.PI / 180, e = Math.max(dusk ? 0 : Math.abs(alt), .045); sd.set(Math.sin(az) * Math.cos(e), Math.sin(e), -Math.cos(az) * Math.cos(e));
    const n = smooth(.1, .22, -alt), tod = day ? (alt > .3 ? -smooth(.3, .62, alt) : smooth(.3, .06, alt)) : 1 + .25 * n; night = smooth(.1, -.1, alt) * .25 + n * .75;
    const b = biome(cam.position.x, cam.position.z), W = G.sky, cl = (cloudK += (W.cloud - cloudK) * (cloudK < 0 ? 1 : .02)); U.uCloud.value = cl; U.uWet.value = W.wet; U.uTod.value = tod; U.uBio.value = b; U.uSunDir.value.copy(sd); const f5 = U.uFx.value[4], k = smooth(-.1, .12, alt), w = Math.max(tod, 0), h = Math.max(-tod, 0);
    U.uSunCol.value.set(mix(1.5, mix(5.5, 5.2, w) * k * (1 - h * .32) + .34 * n, f5), mix(1.5, mix(mix(3.25, 2.25, w), 3.30, h) * k + .50 * n, f5), mix(1.5, mix(mix(1.72, 1.2, w), 2.42, h) * k + .84 * n, f5)); { const c = U.uSunCol.value, g = (c.x + c.y + c.z) / 3, d = 1 - .72 * cl * f5; c.set(mix(c.x, g, cl * .5) * d, mix(c.y, g, cl * .5) * d, mix(c.z, g, cl * .5) * d); } if (f5 < 1) U.uSunDir.value.lerp(tmp.set(.35, .85, -.3), 1 - f5).normalize();
    U.uFogK.value = mix(.0027, .0031, b) * mix(.75, 1, f5) * (1 + W.rain * .7); U.uWind.value.set(mix(1, 3, b), .15, mix(1.2, 2.6, b)); pipe.P.uNight.value = night; U.uFill.value = 1 + 2.6 * smooth(.06, -.1, alt) + cl * .25 * (1 - night);
  }

  // ---------- câmera e o que está na mão
  const look = new T.Vector3(), m1 = new T.Matrix4(), m2 = new T.Matrix4(), qa = new T.Quaternion(), eu = new T.Euler(), pv = new T.Vector3(), sc = new T.Vector3(1, 1, 1), tip = new T.Vector3(0, -99, 0); let lagX = 0, lagY = 0, py = 0, pp = 0, runF = 0, rideK = 0;
  const TRS = (m, x, y, z, rx = 0, ry = 0, rz = 0, s = 1) => m.compose(pv.set(x, y, z), qa.setFromEuler(eu.set(rx, ry, rz, 'YXZ')), sc.setScalar(s));
  function camera(dt) {
    const S = G.S; if (mode === 'title') { orb += dt * .035; const a = -.95 + Math.sin(orb) * .4, R = 9; cam.position.set(Math.sin(a) * -R, 0, Math.cos(a) * R); cam.position.y = Math.max(heightAt(cam.position.x, cam.position.z), 0) + 2.3; look.set(18, 5.4, -30); cam.lookAt(look); cam.updateMatrixWorld(); return; }
    if (me.ride) { // de trás e de cima do cavalo, sem entrar no chão nem em parede
      const p = me.ride, d = (p.cart ? 8.2 : 4.6) + me.speed * .06, h = (p.cart ? 3 : 2.45) - S.pitch * 2.6; if (!rideK) { rideK = 1; pipe.cut(); } cam.position.set(p.x + Math.sin(S.yaw) * d, p.y + h, p.z + Math.cos(S.yaw) * d); cam.position.y = Math.max(cam.position.y, heightAt(cam.position.x, cam.position.z) + .6, .5); look.set(p.x - Math.sin(S.yaw) * 5, p.y + 1.45 + S.pitch * 2, p.z - Math.cos(S.yaw) * 5); cam.lookAt(look); cam.rotation.z = p.roll * .3 + Math.sin(t * 57) * me.shake * me.shake * .09;
      const z = 1 - smooth(6, 11.5, me.speed) * .1; if (Math.abs(cam.zoom - z) > .002) { cam.zoom = z; cam.updateProjectionMatrix(); } cam.updateMatrixWorld(); return;
    } if (rideK) { rideK = 0; pipe.cut(); }
    const k = me.speed > .5 && me.ground ? 1 : 0, b = me.bob, am = k * (.022 + me.run * .02), sh = me.shake * me.shake * .09, fall = me.dead ? smooth(0, .7, me.dead) : me.sleep ? smooth(0, .8, me.sleep) : 0;
    cam.position.set(S.x + Math.cos(b) * am * Math.cos(S.yaw), S.y + 1.62 - me.low * .62 + (me.lift || 0) - (me.dip || 0) * .22 - Math.abs(Math.sin(b)) * am * 1.7 - fall * 1.25, S.z - Math.cos(b) * am * Math.sin(S.yaw));
    cam.rotation.set(S.pitch + Math.sin(t * 71) * sh + fall * .3, S.yaw + Math.sin(t * 57) * sh, -Math.cos(b) * am * .25 + fall * .7); runF += (me.run - runF) * (1 - Math.exp(-5 * dt)); if (Math.abs((cam.zoom - (1 - runF * .07))) > .002) { cam.zoom = 1 - runF * .07; cam.updateProjectionMatrix(); } cam.updateMatrixWorld();
  }
  function hands(dt) {
    for (const k in H) H[k].begin(); for (const k in hand) hand[k].begin(); boia.begin(); line.visible = false; const S = G.S, s = G.held(), handB = hand[S.wear] || hand.normal;
    if (mode !== 'title' && !me.ride && !me.dead && !me.sleep) {
      const e = 1 - Math.exp(-10 * dt); let dy = S.yaw - py; if (Math.abs(dy) > 1) dy = 0; lagX += (clamp(dy * 1.4, -.09, .09) - lagX) * e; lagY += (clamp((S.pitch - pp) * 1.4, -.07, .07) - lagY) * e; py = S.yaw; pp = S.pitch;
      // golpe em quatro tempos: arma para trás, desce rápido, crava (e treme) no alvo, volta. a vai de -1 (armado) a 1 (cravado)
      const w = me.swing, a = !w ? 0 : w < .1 ? -Math.sin(w / .1 * Math.PI / 2) : w < .19 ? -1 + 2 * ((w - .1) / .09) ** 2 : w < .25 ? 1 - (w - .19) * 3 + (me.stop > 0 ? Math.sin(t * 90) * .03 : 0) : .82 * (1 - smooth(.25, .46, w)), fw = Math.max(a, 0), bk = Math.max(-a, 0), it = s && ITEMS[s.id], big = !it?.tool, eat = me.eat ? Math.sin(me.eat * 25) * .03 + .08 : 0, bx = Math.cos(me.bob) * (.010 + me.run * .016), by = -Math.abs(Math.sin(me.bob)) * (.013 + me.run * .018) + Math.sin(t * 1.6) * .003 + clamp(-me.vy * .006, -.04, .05), side = clamp((me.vx * Math.cos(S.yaw) - me.vz * Math.sin(S.yaw)) * .006, -.03, .03), port = cam.aspect < 1, ox = port ? .17 : .34;
      TRS(m1, ox - fw * .16 + bk * .05 + bx + lagX - side - eat * 1.4, -.2 + fw * .09 + bk * .10 + by + lagY + eat * 1.3 + (me.swim ? -.05 : 0), -.62 - fw * .17 + bk * .07, .1 - fw * .98 + bk * .42 - by * 1.5, .3 + fw * .42 - bk * .14, .2 + fw * .34 - bk * .2 + bx * 1.6 + side * 2); m1.premultiply(cam.matrixWorld); handB.put(m1, 0, 0, 0, 2);
      if (s) { const b = lazy(H, s.id, 1), small = big ? (it.put && !['terra', 'muda'].includes(it.put) ? (s.id === 'tocha' ? .5 : s.id === 'fogueira' ? .19 : .085) : .62) : 1; if (it.tool) TRS(m2, 0, -.01, 0, -.42, s.id[0] === 'p' ? .5 : .8, 0, .86); else if (s.id === 'tocha') TRS(m2, 0, -.1, 0, -.2, 0, 0, .62); else TRS(m2, -.015, .055, -.035, -.15, .5, 0, small); m2.premultiply(m1); b.put(m2, 0, 0, 0, 2); if (s.id === 'tocha') tip.set(0, .75, 0).applyMatrix4(m2);
        if (me.line) { const l = me.line, y = .02 + Math.sin(t * 2.1) * .03 - (l.bite ? .13 + Math.sin(t * 23) * .06 : 0), P = line.geometry.attributes.position; TRS(m1, l.x, y, l.z, 0, 0, Math.sin(t * 1.7) * .16); boia.put(m1); pv.set(0, 1.25, -.14).applyMatrix4(m2); const a = pv.clone(); for (let i = 0; i < 14; i++) { const q = i / 13; P.setXYZ(i, mix(a.x, l.x, q), mix(a.y, y + .1, q) - Math.sin(q * Math.PI) * (l.bite ? .05 : .5), mix(a.z, l.z, q)); } P.needsUpdate = true; line.visible = true; } }
    }
    for (const k in hand) hand[k].end(); boia.end(); for (const k in H) H[k].end();
  }

  // ---------- o que muda de lugar
  function roof(p) { // lateral e fundo só onde o telhado termina
    const c = Math.cos(p.a), s = Math.sin(p.a), nb = (lx, lz, same) => G.S.pieces.some(o => o.k === 'telhado' && Math.abs(o.y - p.y) < .3 && Math.abs(o.x - p.x - lx * c - lz * s) < .3 && Math.abs(o.z - p.z + lx * s - lz * c) < .3 && (!same || Math.abs(Math.cos(o.a - p.a) - 1) < .1));
    B.aba.put(m1, 0, 0, 0, 1); if (!nb(3, 0, 1)) B.oitao.put(m1, 0, 0, 0, 1); if (!nb(-3, 0, 1)) B.oitao.put(m2.makeTranslation(-2.92, 0, 0).premultiply(m1), 0, 0, 0, 1); if (!nb(0, -3)) B.fundo.put(m1, 0, 0, 0, 1);
  }
  const flames = [], lamps = [], jets = [], VZ = new T.Vector4(); let smoke = 0, swingDoor = 0, pcx = 1e9, pcz = 0; const rider = [.8, .8, 2], coach = [.75, .75, 1];
  const flap = p => { const f = p.fold ?? 1, g = p.glide || 0, w = p.wing || 0; return [mix2(Math.sin(w) * .62 + .10, .14, g), mix2(Math.sin(w - 1.05) * .55 - .06, .02, g), f]; }, mix2 = (a, b, t) => a + (b - a) * t;
  function things(dt) {
    const S = G.S; let anim = false; for (const p of S.pieces) if (p.k === 'porta') { const g = p.open ? 1 : 0; p.o ??= g; if (p.o !== g) { p.o = Math.abs(g - p.o) < .02 ? g : p.o + (g - p.o) * Math.min(1, dt * 9); anim = true; } }
    if (G.built || anim || swingDoor || Math.hypot(cam.position.x - pcx, cam.position.z - pcz) > 18) { pcx = cam.position.x; pcz = cam.position.z; G.built = 0; swingDoor = anim; for (const k in B) B[k].begin(); for (const p of S.pieces) { if (p.k === 'carroca' || Math.hypot(p.x - pcx, p.z - pcz) > 170) continue; TRS(m1, p.x, p.y, p.z, p.w ? .42 : 0, p.a); if (p.w) { eu.set(0, p.a, 0, 'YXZ'); m1.makeRotationY(p.a).setPosition(p.x, p.y, p.z).multiply(m2.makeRotationX(.42)); } if (p.k === 'telhado') { roof(p); continue; } B[p.k].put(m1, 0, 0, 0, 1); if (p.crop) { const g = p.g >= 1 ? 1 : .22 + p.g * .72, b = B['pe' + p.crop + (p.g >= 1 ? 'M' : '')], h = p.x * 7.1 + p.z * 3.3; for (let i = 0; i < (p.crop === 'milho' ? 4 : 2); i++) { TRS(m2, p.x + (p.crop === 'milho' ? (i & 1 ? .33 : -.33) : (i ? .32 : -.32)) + Math.sin(h + i) * .06, p.y + .06, p.z + (p.crop === 'milho' ? (i & 2 ? .33 : -.33) : (i ? .2 : -.2)) + Math.cos(h + i * 2) * .06, 0, h + i * 1.9, 0, g * (.92 + .16 * Math.abs(Math.sin(h + i * 3)))); b.put(m2, 0, 0, 0, 1); } } if (p.k === 'porta') { TRS(m2, -.57, .08, 0, 0, p.o * 1.75, 0); m2.premultiply(m1); B.folha.put(m2, 0, 0, 0, 1); } } for (const k in B) B[k].end(); }
    for (const k in D) D[k].begin(); for (const d of G.drops) { const x = d.x - cam.position.x, z = d.z - cam.position.z; if (x * x + z * z > 3600) continue; const big = ITEMS[d.id].put && !['terra', 'muda'].includes(ITEMS[d.id].put) && d.id !== 'tocha', s = big ? .16 : 1.15; TRS(m1, d.x, d.y + (ITEMS[d.id].tool ? .04 : 0), d.z, 0, d.a, ITEMS[d.id].tool ? Math.PI / 2 : 0, s); lazy(D, d.id, 60).put(m1); }
    bitB.lasca.begin(); bitB.caco.begin(); for (const b of G.bits) { TRS(m1, b.x, b.y, b.z, b.rx, b.ry, 0, b.s * smooth(14, 12.5, b.t)); bitB[b.k].put(m1); } bitB.lasca.end(); bitB.caco.end();
    for (const k in herd) for (const b in herd[k]) herd[k][b].begin();
    for (const p of G.pigs) { const x = p.x - cam.position.x, z = p.z - cam.position.z, q = x * x + z * z, K = KINDS[p.k], H2 = herd[p.k]; const big = K.big || 1; if (q > (big > 2 ? 4e5 : 32000) || (places.under > .9 && p.y > cam.position.y + 5)) continue; const f = p.dead ? smooth(0, .45, p.dead) : 0; eu.set(p.tilt || 0, p.yaw, f * 1.5 + (p.roll || 0), 'YXZ'); m1.compose(pv.set(p.x, p.y + f * K.r * .5, p.z), qa.setFromEuler(eu), sc.setScalar(p.sc * big)); const w = p.hurt > 0 ? 5 + p.hurt : 0, st = clamp(p.sp * K.step[0], 0, p.sp > 3 ? .85 : .6), j = K === KINDS.morto ? [p.arm + (p.bite ? .5 : 0), p.arm * .85, 0] : K.fly ? flap(p) : undefined; (q < 200 * Math.max(1, big * big) ? H2.near : H2.far).put(m1, p.ph, st, p.head, w, j); if (q < (big > 2 ? 9000 : 3000)) H2.sh.put(m1, p.ph, st, p.head, w, j); }
    // carroças, e quem está montado: a pessoa vai no lombo ou, puxando carroça, no banco dela
    cart.begin(); wheel.begin(); sela.begin(); for (const p of S.pieces) { if (p.k !== 'carroca' || Math.hypot(p.x - cam.position.x, p.z - cam.position.z) > 170) continue; eu.set(p.pit || 0, p.a, p.lean || 0, 'YXZ'); m2.compose(pv.set(p.x, p.y, p.z), qa.setFromEuler(eu), sc.setScalar(1)); cart.put(m2, 0, 0, 0, 1); for (const e of [-1, 1]) { m1.makeRotationX(-(p.roda || 0) * 1).setPosition(e * .95, .62, .1).premultiply(m2); wheel.put(m1, 0, 0, 0, 1); } } cart.end(); wheel.end();
    folk.near.begin(); folk.sh.begin(); const rideAt = (x, y, z, a, pit, roll, ph, sp, size, c) => { eu.set(pit, a, roll, 'YXZ'); m1.compose(pv.set(x, y, z), qa.setFromEuler(eu), sc.setScalar(size)); const K = KINDS.cavalo, st = clamp(sp * K.step[0], 0, sp > 3 ? .8 : .5), hd = -.12 + Math.sin(ph * 2) * .05 * st, bob = Math.abs(Math.sin(ph)) * .07 * st; m1.elements[13] += bob; herd.cavalo.near.put(m1, ph, st, hd); herd.cavalo.sh.put(m1, ph, st, hd); if (!c) { sela.put(m1); m2.makeTranslation(0, .53, .02).premultiply(m1); folk.near.put(m2, 0, 0, -.06, 0, rider); folk.sh.put(m2, 0, 0, 0, 0, rider); return; } eu.set(c.pit || 0, c.a, c.lean || 0, 'YXZ'); m1.compose(pv.set(c.x, c.y, c.z), qa.setFromEuler(eu), sc.setScalar(1)); m2.makeTranslation(0, .5, -.76).premultiply(m1); folk.near.put(m2, 0, 0, -.05, 0, coach); folk.sh.put(m2, 0, 0, 0, 0, coach); };
    if (me.ride && mode !== 'title') { const p = me.ride; rideAt(p.x, p.y, p.z, p.a, p.pit, p.roll, p.ph, p.sp, p.sc, p.cart); }
    for (const f of net.members.values()) { if (f.y < -90) continue; if (f.sk) { const k = f.sk; f.sm ||= k.slice(); for (let i = 0; i < 6; i++) { let d = (k[i] || 0) - f.sm[i]; if (i === 3) d = ((d % 6.2832) + 9.4248) % 6.2832 - 3.1416; f.sm[i] += d * Math.min(1, dt * 9); } const o = f.cart && S.pieces.find(p => p.i === f.cart); if (o && f.ck) { const e = Math.min(1, dt * 9), c = f.ck, ox = o.x, oz = o.z; o.x += (c[0] - o.x) * e; o.y += (c[1] - o.y) * e; o.z += (c[2] - o.z) * e; o.a += (((c[3] - o.a) % 6.2832 + 9.4248) % 6.2832 - 3.1416) * e; o.bx = null; o.roda = (o.roda || 0) + Math.hypot(o.x - ox, o.z - oz) / .62; } const [x, y, z, a, pit, sp] = f.sm; f.rp = (f.rp || 0) + sp * dt * KINDS.cavalo.step[sp > 3 ? 2 : 1]; rideAt(x, y, z, a, pit, 0, f.rp, sp, 1, f.ck && o); continue; } f.sm = null; const run = clamp(f.sp * .16, 0, .75), sw = f.fl & 2 ? 1.3 + Math.sin(t * 16) * .7 : f.held ? .55 : 0; f.arm += (sw - f.arm) * Math.min(1, dt * 14); TRS(m1, f.x, f.y - (f.fl & 4 ? .3 : 0), f.z, f.fl & 1 ? -1.45 : 0, f.yaw); folk.near.put(m1, f.ph, run, clamp(-f.pit * .7, -.6, .6), 0, [f.arm, 0, 0]); folk.sh.put(m1, f.ph, run, 0, 0, [f.arm, 0, 0]);
      if (f.held && ITEMS[f.held]) { const b = lazy(D, f.held, 60), it = ITEMS[f.held], sm = it.put && !['terra', 'muda'].includes(it.put) && f.held !== 'tocha' ? .12 : it.tool || f.held === 'tocha' ? .9 : .7; m2.makeRotationFromEuler(eu.set(f.arm - (it.tool || f.held === 'tocha' ? .9 : 0), 0, 0)).scale(sc.setScalar(sm)).setPosition(.275, 1.43 - .575 * Math.cos(f.arm), -.03 - .575 * Math.sin(f.arm)); m2.premultiply(m1); b.put(m2); } }
    folk.near.end(); folk.sh.end(); sela.end(); for (const k in herd) for (const b in herd[k]) herd[k][b].end(); for (const k in D) D[k].end();
    crys.begin(); for (const o of places.veins) if (o.t === 'cristal') { TRS(m1, o.x, o.y, o.z, 0, o.r, 0, o.sc); crys.put(m1); } crys.end();
    // fogo, brasas e as quatro luzes mais próximas
    flames.length = lamps.length = jets.length = 0; const add = (x, y, z, w, I) => { const d = Math.hypot(x - cam.position.x, y - cam.position.y, z - cam.position.z); if (d > 90) return; flames.push([x, y, z, w]); if (d < 45) lamps.push([d, x, y + .35, z, I * (.88 + .12 * Math.sin(t * 11 + x * 3) * Math.sin(t * 17 + z))]); };
    let near = 0; for (const p of S.pieces) { if (p.k === 'fogueira') { add(p.x, p.y + .1, p.z, .82, 3.1); near = Math.max(near, smooth(9, 1.5, Math.hypot(p.x - S.x, p.z - S.z))); } else if (p.k === 'tocha') { const o = p.w ? .3 : 0; add(p.x + Math.sin(p.a) * o, p.y + (p.w ? .66 : .7), p.z + Math.cos(p.a) * o, .3, 1.7); } else if (p.k === 'forno') { const s = Math.sin(p.a), c = Math.cos(p.a); lamps.push([Math.hypot(p.x - S.x, p.z - S.z), p.x - s * .8, p.y + .4, p.z - c * .8, 1.1]); near = Math.max(near, .5 * smooth(6, 1.5, Math.hypot(p.x - S.x, p.z - S.z))); } }
    if (mode !== 'title' && G.held()?.id === 'tocha' && !me.swim) lamps.push([0, S.x - Math.sin(S.yaw) * .5, S.y + 1.7, S.z - Math.cos(S.yaw) * .5, 1.7]); if (mode !== 'title' && G.held()?.id === 'tocha' && !me.dead && !me.sleep) flames.push([tip.x, tip.y - .012, tip.z, .15]);
    for (const p of G.pigs) if (p.fire && !p.dead) { // sopro: labaredas que crescem da boca até o chão
      const K = KINDS[p.k], [x, y, z] = mouth(p, K), [u, X, Y, Z] = p.fire, big = K.big > 2; jets.push([x, y, z, u, X, Y, Z, big ? 3.1 : .3]); if (u > .9 && big) for (let i = 0; i < 4; i++) flames.push([X + Math.sin(i * 1.6 + 1) * 1.8, Y - .3, Z + Math.cos(i * 1.6 + 1) * 1.8, 1.5]); lamps.push([1, X, Y + 1.6, Z, big ? 6 : .8]); if (big) lamps.push([1.5, x, y, z, 4]); }
    for (const f of net.members.values()) if (f.held === 'tocha' && f.y > -90 && !(f.fl & 5)) { flames.push([f.x - Math.sin(f.yaw) * .75 + Math.cos(f.yaw) * .24, f.y + 1.75, f.z - Math.cos(f.yaw) * .75 - Math.sin(f.yaw) * .24, .24]); lamps.push([Math.hypot(f.x - S.x, f.z - S.z), f.x - Math.sin(f.yaw) * .6, f.y + 1.9, f.z - Math.cos(f.yaw) * .6, 1.3]); }
    if (places.under > .3) for (const o of places.veins) if (o.t === 'cristal') { const d = Math.hypot(o.x - cam.position.x, o.y - cam.position.y, o.z - cam.position.z); if (d < 4) lamps.push([d + 3, o.x, o.y + .5, o.z, .16]); }
    if (flames.length > 48) flames.sort((a, b) => Math.hypot(a[0] - S.x, a[2] - S.z) - Math.hypot(b[0] - S.x, b[2] - S.z)); lamps.sort((a, b) => a[0] - b[0]); U.uLamp.value.forEach((v, i) => { const l = lamps[i]; if (l) v.copy(VZ.set(l[1], l[2], l[3], l[4])); else v.w = 0; }); fire.set(flames); breath.set(jets);
    if ((smoke -= dt) < 0 && dt > 0) { smoke = .13; for (const p of S.pieces) if ((p.k === 'fogueira' || p.k === 'forno') && Math.hypot(p.x - S.x, p.z - S.z) < 60) parts.emit(p.x, p.y + (p.k === 'forno' ? 1.7 : .8), p.z, (Math.random() - .5) * .3, 1.7, (Math.random() - .5) * .3, 3, .3, .28, .27, .32, G.t); }
    return near;
  }
  // projeção da peça antes de colocar
  let gKey = ''; function ghost() { const g = mode === 'play' && !ui.open && ['Colocar', 'Plantar'].includes(G.action()) ? G.aim() : null; G.ghost = g; const k = g && !g.plain ? g.k : ''; if (gKey && gKey !== k) { GH[gKey].begin(); GH[gKey].end(); } gKey = k; if (!k) return; const b = lazy(GH, k, 1); b.begin(); m1.makeRotationY(g.a).setPosition(g.x, g.y + .004, g.z); if (g.w) m1.multiply(m2.makeRotationX(.42)); b.put(m1, 0, 0, 0, g.ok ? 3 : 4); b.end(); }

  // ---------- quadro
  let fx = 1e9, fz = 0, fd = 9, wasDeep = false, hadV = 0, slowT = 0, saveT = 12, was = 0; const drift = new T.Vector3(), prev = new T.Vector3(), foc = new T.Vector3();
  function frame(dt) {
    const S = G.S, run = mode === 'play'; G.away = !run; if (dt > 0 && (mode !== 'pause' || net.members.size)) { let left = dt; while (left > 1e-4) { const h = Math.min(left, 1 / 50); G.step(h, run); left -= h; } t += dt; }
    U.uTime.value = G.t; for (let i = 0; i < 12; i++) { const f = U.uFx.value, g = fxOn[i] ? 1 : 0; f[i] += clamp(g - f[i], -dt * 1.5, dt * 1.5); if (Math.abs(f[i] - g) < .002) f[i] = g; }
    if (G.warp) { G.warp = 0; terrain.update(S.x, S.z, true); pipe.cut(); fx = 1e9; }
    camera(Math.max(dt, 1e-4)); places.draw(cam); light(); const C = cam.position; U.uAnchor.value.copy(C); terrain.update(C.x, C.z);
    tmp.set(0, 0, -1).applyQuaternion(cam.quaternion); const l = Math.hypot(tmp.x, tmp.z) || 1, dx = tmp.x / l, dz = tmp.z / l, dir = Math.atan2(dx, dz); let dd = Math.abs(dir - fd); if (dd > Math.PI) dd = 2 * Math.PI - dd;
    const deep = places.under > .98 && places.lz > -8; if (deep !== wasDeep) { wasDeep = deep; G.dirty = true; } if (!places.veins.length !== !hadV) { hadV = places.veins.length; G.dirty = true; } if (G.dirty || Math.hypot(C.x - fx, C.z - fz) > 2.5 || dd > .13) { G.dirty = false; fx = C.x; fz = C.z; fd = dir; props.fill(C.x, C.z, dx, dz, renderer, G.blocked, places.veins, deep); }
    props.uEye.value.set(C.x, C.z, props.uEye.value.z); props.drawFalling(G.fell); const near = things(dt); hands(Math.max(dt, 1e-4)); if (run) { G.look(3.6); ghost(); } else if (gKey) ghost();
    parts.flush(); parts.mesh.visible = weather.mesh.visible = U.uFx.value[8] > .01;
    if (dt > 0) amb.step(dt, G.t, C, { night, sky: G.sky, bio: U.uBio.value, under: places.under, dry: G.dry, parts, audio, camV: tmp.copy(C).sub(prev).divideScalar(dt).clampLength(0, 40) }); pipe.P.uFlash.value = amb.flash; if (dt > 0) weather.uCamV.value.copy(C).sub(prev).divideScalar(dt).clampLength(0, 12); prev.copy(C); const b = U.uBio.value; drift.x += dt * mix(.7, 4, b); drift.y -= dt * mix(.1, 2.2, b); drift.z += dt * mix(.4, 2.4, b); const wr = (v, m) => ((v % m) + m) % m; weather.uDrift.value.set(wr(drift.x - C.x, 44), wr(drift.y - C.y, 20), wr(drift.z - C.z, 52)); weather.uCamV.value.x -= mix(.7, 4, b); weather.uCamV.value.y += 2.2 * b;
    hills.position.set(C.x, 0, C.z); water.position.set(C.x, 0, C.z); water.visible = terrain.lake < 700;
    const dark = me.sleep ? 1 - smooth(.3, 1.3, me.sleep) + smooth(1.6, 2.7, me.sleep) : me.dead ? 1 - smooth(1.2, 2.4, me.dead) : 1; fade = Math.min(1, fade + dt * 1.6); pipe.P.uFade.value = Math.min(fade, dark); pipe.P.uHurt.value = Math.max(me.hurt * .7, run && S.hp < 22 ? .22 + .1 * Math.sin(t * 4) : 0); pipe.P.uCold.value = run ? -Math.sign(S.temp) * smooth(.3, 1, Math.abs(S.temp)) : 0;
    foc.set(C.x + dx * 26, S.y + 2, C.z + dz * 26); if (!ui.map.on) pipe.render(cam, mode === 'pause' ? 1 : dt, { focus: foc, lake: water.visible && places.under < .5 && terrain.lake < 130 && terrain.wet(cam), hide: [water, props.cuts.mesh, parts.mesh, weather.mesh, fire.mesh, line, ...amb.hide, ...Object.values(hand).map(h => h.m), ...Object.values(H).map(h => h.m)] });
    if (run) { if ((slowT -= dt) < 0) { slowT = .1; ui.slow(); } if ((saveT -= dt) < 0) { saveT = 15; save(); } } ui.frame(dt); audio.update(run && document.visibilityState === 'visible', dt, { snow: b, night, fire: near, rain: amb.rain || 0, dry: !!G.dry, under: places.under }); net.step(dt, !run); labels();
  }

  // nome em cima de cada amigo
  const tags = new Map(); function labels() { // nome em cima de cada amigo
   
    for (const [id, b] of tags) if (!net.members.has(id)) { b.remove(); tags.delete(id); } if (!net.members.size) return;
    for (const [id, f] of net.members) { let b = tags.get(id); if (!b) { b = document.createElement('b'); $('names').append(b); tags.set(id, b); } const n = net.name(id); if (b.textContent !== n) b.textContent = n; tmp.set(f.x, f.y + 2.15, f.z).project(cam); const ok = tmp.z < 1 && f.y > -90 && Math.abs(tmp.x) < 1.1 && Math.hypot(f.x - cam.position.x, f.z - cam.position.z) < 120; b.style.display = ok ? '' : 'none'; if (ok) b.style.transform = `translate(${((tmp.x + 1) / 2 * view.w).toFixed(1)}px,${((1 - tmp.y) / 2 * view.h).toFixed(1)}px) translate(-50%,-100%)`; }
  }

  // ---------- telas
  function show(id) { ui.edit.stop(); for (const k of ['menu', 'pause']) $(k).hidden = k !== id; $('hud').hidden = id !== null; }
  function play() { mode = 'play'; net.play(true); show(null); G.inv = 1; me.lift = 0; pipe.cut(); }
  function pause(all) { if (mode !== 'play') return; $('pause').classList.toggle('brief', all !== true); ui.bag(false); mode = 'pause'; input.clear(); document.exitPointerLock?.(); save(); drawPals(); show('pause'); $('bBack').focus({ preventScroll: true }); }
  function title() { if (mode !== 'title') save(); mode = 'title'; guest = ''; net.leave(); input.clear(); const w = store.get('mundo', null); begin(w ? { ...w, time: 30 } : null); G.S.x = G.S.z = 0; terrain.update(0, 0, true); show('menu'); $('bPlay').textContent = w ? 'Continuar' : 'Jogar'; $('bNew').hidden = !w; arm = 0; $('bNew').textContent = 'Começar outro mundo'; }
  let arm = 0; const on = (id, f) => $(id).addEventListener('click', () => { audio.start(); f(); });
  // tela cheia e deitada, onde o navegador deixa; onde não deixa, a caixa girada resolve
  const wide = () => { if (!touch || !document.fullscreenEnabled || document.fullscreenElement) return; document.documentElement.requestFullscreen({ navigationUI: 'hide' }).then(() => screen.orientation?.lock?.('landscape')).catch(() => {}); };
  on('bPlay', () => { wide(); const w = store.get('mundo', null); begin(w); play(); save(); if (!w) ui.say('Arraste à esquerda para andar e à direita para olhar', 5); });
  on('bNew', () => { if (!arm) { arm = 1; $('bNew').textContent = 'Apagar o mundo atual? Toque de novo'; return; } wide(); store.del('mundo'); begin(null); play(); save(); });
  // amigos: mundos abertos no menu, e a chave na pausa
  const net = makeNet({ G, props, terrain, ui,
    onlist(L) { const el = $('pals'); el.hidden = !L.length || net.joining; el.replaceChildren(...L.slice(0, 3).map(w => { const b = document.createElement('button'); b.textContent = `Entrar no mundo de ${w.name}`; b.onclick = () => { audio.start(); wide(); if (net.join(w.id)) { el.hidden = true; $('bPlay').disabled = true; $('bPlay').textContent = `Entrando no mundo de ${w.name}…`; } }; return b; })); drawPals(); },
    onenter(w, at, by) { guest = String(by || '').replace(/[^\w-]/g, '').slice(0, 60); const own = (guest && store.get('visita.' + guest, null)) || { x: at[0] + 1.5, y: at[1] + .5, z: at[2] + 1.5, yaw: 0 }; begin({ ...own, ...w, pigs: [], loose: [] }); $('bPlay').disabled = false; play(); },
    onleave(why) { $('bPlay').disabled = false; guest = ''; if (mode !== 'title') { mode = 'title'; ui.bag(false); } title(); if (why) ui.say(why, 4); },
  }); ui.join = k => { $('bPlay').textContent = `Entrando… ${Math.round(k * 100)}%`; };
  function drawPals() { $('openRow').hidden = !net.on || !!net.host; const b = $('bOpen'); b.textContent = net.open ? 'Sim' : 'Não'; b.setAttribute('aria-pressed', net.open); const n = net.members.size, p = $('palT'); p.hidden = !net.on; p.textContent = n ? `Com você agora: ${[...net.members.keys()].map(net.name).join(', ')}.` : 'Para chamar alguém, compartilhe esta página pelo menu do Claude. O mundo aparece no menu do jogo da pessoa.'; }
  net.open = store.get('aberto', true); on('bOpen', () => { net.open = !net.open; store.set('aberto', net.open); drawPals(); });
  press($('bPause'), () => { audio.start(); pause(); }); press($('bGear'), () => { audio.start(); pause(true); }); on('bSet', () => $('pause').classList.remove('brief')); on('bBack', play); on('bEdit', () => { show('edit'); ui.edit.start(); }); ui.onrest = () => { if (input) input.rest(); }; ui.onedit = () => { show('pause'); }; on('bMenu', title); ui.onbag = () => input.clear(); ui.onmap = () => { pipe.cut(); save(); };
  addEventListener('keydown', e => { const k = e.key.toLowerCase(); if (e.repeat) return; if (k === 'e' && mode === 'play') { ui.bag(); if (ui.open) document.exitPointerLock?.(); } if (k === 'm' && mode === 'play') { ui.chart(); if (ui.open) document.exitPointerLock?.(); } if (k === 'escape' || k === 'p') { if (ui.edit.on) show('pause'); else if (ui.open) ui.bag(false); else if (mode === 'pause') play(); else pause(); } });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { pause(); audio.update(false, 0, {}); } }); addEventListener('pagehide', save); addEventListener('blur', () => input.clear());
  on('bSound', () => { audio.mute(!audio.muted); store.set('mute', audio.muted); drawSound(); });
  function drawSound() { const b = $('bSound'); b.textContent = audio.muted ? 'Desligado' : 'Ligado'; b.setAttribute('aria-pressed', !audio.muted); }
  function drawQual() { $('qual').innerHTML = Object.entries(QUAL).map(([k, v]) => `<button data-q="${k}" aria-pressed="${k === qName}">${v[0]}</button>`).join(''); }
  $('qual').addEventListener('click', e => { const k = e.target.dataset.q; if (k) setQuality(k); });
  $('fx').innerHTML = FX.map(([a, b], i) => `<li><button data-i="${i}" aria-pressed="${fxOn[i]}"><b>${i + 1}</b><span>${a}<small>${b}</small></span><i></i></button></li>`).join('');
  $('fx').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const i = +b.dataset.i; fxOn[i] = !fxOn[i]; b.setAttribute('aria-pressed', fxOn[i]); store.set('fx', fxOn); });
  const drawFps = () => { $('bFps').textContent = fpsOn ? 'Ligado' : 'Desligado'; $('bFps').setAttribute('aria-pressed', fpsOn); $('fps').hidden = !fpsOn; }; on('bFps', () => { fpsOn = !fpsOn; store.set('fps', fpsOn); drawFps(); });
  if (document.fullscreenEnabled) { $('fullRow').hidden = false; on('bFull', () => { (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().then(() => screen.orientation?.lock?.('landscape')?.catch?.(() => {}))).catch(() => { $('fullRow').hidden = true; }); }); document.addEventListener('fullscreenchange', () => { $('bFull').textContent = document.fullscreenElement ? 'Sair' : 'Entrar'; }); }
  if (!touch) $('help').textContent = 'W A S D andam, o mouse olha. Clique bate, F usa, Espaço pula, E abre a mochila, M abre o mapa, Esc pausa.';
  drawSound(); drawQual(); drawFps();

  // Mantém 60 quadros: mede blocos de quadros e troca de nível. Se baixar não ajuda, o limite não é a placa de vídeo e ele volta.
  const gov = (() => {
    let sum = 0, n = 0, skip = 50, first = 0, from = 0, lock = 0, good = 0; const failed = new Map();
    return {
      reset() { sum = n = 0; skip = 50; first = lock = good = 0; failed.clear(); },
      tick(raw) {
        if (raw > .25) return; if (lock > 0 && (lock -= raw) <= 0) { lock = 0; first = 0; failed.clear(); } if (skip > 0) { skip--; return; } sum += raw; if (++n < 30) return; const a = sum / n; sum = n = 0;
        if (a > 1 / 56) { good = 0; if (lock) return; if (!first) { first = a; from = level; } failed.set(level, (failed.get(level) || 0) + 1); if (level < LOW) { setLevel(Math.min(LOW, level + (a > 1 / 28 ? 3 : a > 1 / 42 ? 2 : 1))); skip = 20; } else if (from < LOW && a > first * .92) { lock = 300; setLevel(Math.max(from, 3)); skip = 20; } else lock = 60; }
        else { if (a < 1 / 58) first = 0; if (++good > 16 && level > QUAL[qName][2] && !failed.has(level - 1) && !lock) { good = 0; setLevel(level - 1); skip = 20; } }
      },
    };
  })();

  resize(); title();
  // desenha tudo uma vez antes de liberar o botão, para nada engasgar na primeira vez que aparece
  { for (const k in ITEMS) { lazy(D, k, 60); lazy(H, k, 1); if (B[k]) lazy(GH, k, 1); } await breathe('Aquecendo a placa de vídeo…'); renderer.compile(scene, cam); await breathe(); renderer.compile(shadowScene, cam); frame(1 / 60); const off = []; for (const s of [scene, shadowScene]) s.traverse(o => { if (o.isMesh && !o.visible && o.geometry.attributes.position && !terrain.owns?.(o)) { off.push(o); o.visible = true; } }); pipe.render(cam, 1 / 60, { focus: foc, lake: true, hide: [water] }); off.forEach(o => { o.visible = false; }); fx = 1e9; pipe.cut(); }
  let last = 0, fN = 0, fT = 0, fW = 0;
  function loop(now) {
    requestAnimationFrame(loop); const slowly = mode === 'pause' || ui.open; if (document.hidden || (slowly && now - last < (ui.open ? 30 : 90))) { if (!slowly) last = now; return; } // na pausa e na mochila, desenha menos para não esquentar o aparelho
    const raw = (now - last) / 1000; last = now; let dt = clamp(raw, 1 / 240, 1 / 12); for (const k of [1 / 120, 1 / 90, 1 / 60]) if (Math.abs(dt - k) < k * .14) dt = k;
    frame(mode === 'pause' && !net.members.size ? 0 : dt); if (!slowly) { gov.tick(raw); if (was) gov.reset(); } was = slowly;
    if (fpsOn) { fT += raw; fN++; fW = Math.max(fW, raw); if (fT > .5) { $('fps').textContent = `${Math.round(fN / fT)} fps • nível ${level + 1} de ${LOW + 1} • ${Math.round(fW * 1000)} ms`; fT = fN = fW = 0; } }
  }
  if (!/[#]teste/.test(location.hash)) requestAnimationFrame(n => { last = n; loop(n); });
  $('bPlay').disabled = false; $('bPlay').textContent = store.get('mundo', null) ? 'Continuar' : 'Jogar';
  net.start(); window.rasante = { net, places, amb, herd, G, U, cam, pipe, renderer, scene, terrain, props, ui, gov, frame, begin, play, pause, title, save, setLevel, setQuality, LEVELS, SLOTS, store, get level() { return level; }, get mode() { return mode; }, set fade(v) { fade = v; } };
}
requestAnimationFrame(() => setTimeout(async () => { try { await boot(); } catch (e) { console.error(e); fail('Algo falhou ao montar o mundo. Recarregue a página; se continuar, tente outro navegador.'); } }, 30));
