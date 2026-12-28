import * as T from '../vendor/three.module.min.js';
import { makeTextures } from './textures.js';
import { foliageAtlas } from './flora.js';
import { makeTerrain, makeWater, makeMountains } from './terrain.js';
import { makeProps } from './props.js';
import { makeParticles, makeWeather } from './particles.js';
import { makePipeline } from './pipeline.js';
import { makeAudio } from './audio.js';
import { buildModels, buildPig, buildHand, objMaterials, Batch, makeFire, makeIcons } from './models.js';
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

function boot() {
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
  };
  const tx = makeTextures(renderer, 1024); U.uNoise.value = tx.noise; U.uNorm.value = tx.norm; U.uGrav.value = tx.grav;
  const scene = new T.Scene(), shadowScene = new T.Scene(), cam = new T.PerspectiveCamera(70, 1, .06, 3200); cam.rotation.order = 'YXZ';
  const opts = { ...q }, pipe = makePipeline(renderer, U, scene, shadowScene, opts), terrain = makeTerrain(U, scene), water = makeWater(U, scene), hills = makeMountains(U, scene);
  const props = makeProps(U, scene, shadowScene, foliageAtlas()); props.quality(q); opts.simple = props.simple;
  const parts = makeParticles(U, scene, 900), weather = makeWeather(U, scene, 420), fire = makeFire(U, scene), audio = makeAudio(); audio.mute(store.get('mute', false));

  // modelos e lotes
  const models = buildModels(), mats = objMaterials(U), pigB = new Batch(buildPig(), mats, 24, scene), pigF = new Batch(buildPig(false), mats, 24, scene), pigS = new Batch(pigF.geo, { mat: mats.dep }, 24, shadowScene), handB = new Batch(buildHand(), mats, 1, scene), B = {}, D = {}, H = {}, GH = {};
  const PCAP = { piso: 240, parede: 320, janela: 120, porta: 60, folha: 60, aba: 240, oitao: 200, fundo: 120, telhado: 1, cerca: 240, tocha: 90 };
  for (const k in models) { const it = ITEMS[k]; if (['folha', 'aba', 'oitao', 'fundo'].includes(k) || (it?.put && !['terra', 'muda'].includes(it.put))) B[k] = new Batch(models[k], mats, PCAP[k] || 30, scene, shadowScene); }
  const lazy = (o, k, cap) => (o[k] ||= new Batch(models[k], mats, cap, scene));
  const ISO = [0, 0, 0], ROT = { machado: [0, -.9, -.6], picareta: [0, -.9, -.6], espada: [0, -.9, -.7], pa: [0, .3, -.7], madeira: [0, .5, .2], graveto: [0, .4, .5], carne: [0, .9, 0], assado: [0, .9, 0], forno: [0, 2.9, 0], cama: [0, 2.6, 0], bancada: [0, 2.8, 0], telhado: [0, 2.4, 0] };
  const icons = makeIcons(renderer, models, tx.noise, Object.keys(ITEMS).map(k => [k, k, ROT[ITEMS[k].tool || k] || ISO]));
  const ui = makeUI({ audio, icons }), G = makeGame({ audio, parts, terrain, props, ui }), me = G.me; ui.bind(G);

  function resize() { view.fit(touch); const w = view.w, h = view.h, max = Math.min(devicePixelRatio || 1, 3), size = px => { const k = Math.min(max, Math.sqrt(px / (w * h))); return [Math.max(2, Math.round(w * k / 2) * 2), Math.max(2, Math.round(h * k / 2) * 2)]; }; const [W, X] = size(q.px), [a, b] = size(q.out); renderer.setSize(a, b, false); pipe.resize(W, X); cam.aspect = w / h; cam.fov = clamp(2 * Math.atan(Math.tan(.52) / Math.min(1, cam.aspect * 1.25)) * 180 / Math.PI, 62, 76); cam.updateProjectionMatrix(); pipe.cut(); }
  function setLevel(n) { const old = q; level = n; q = LEVELS[n]; Object.assign(opts, q); U.uPar.value = n < 3 ? 1 : 0; store.set('lv.' + qName, n); if (old.shadow !== q.shadow) pipe.makeShadow(q.shadow); if (old.dens !== q.dens) { props.quality(q); G.dirty = true; } resize(); }
  function setQuality(n) { qName = n; store.set('q3', n); setLevel(clamp(store.get('lv.' + n, QUAL[n][1]), QUAL[n][2], LOW)); gov.reset(); drawQual(); }
  let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(resize, 120); });

  // ---------- estado da partida
  let mode = 'title', t = 0, orb = 0, fade = 0, fpsOn = store.get('fps', false); const live = () => mode === 'play' && !ui.open;
  function save() { if (mode === 'title') return true; const ok = store.set('mundo', G.save()); if (!ok && !save.told) { save.told = 1; ui.say('Este navegador não deixou guardar o mundo', 4); } return ok; }
  const input = makeInput(G, { live, ontap: () => { audio.start(); G.look(3.8); G.act(); } });
  function begin(w) { G.open(w); terrain.update(G.S.x, G.S.z, true); if (!w) G.S.y = heightAt(0, 0); pipe.cut(); fade = 0; }

  // ---------- sol, lua e hora
  const tmp = new T.Vector3(), sd = new T.Vector3(); let night = 0;
  function light() {
    const { day, u } = brasilia(G.now()), alt = Math.sin(u * Math.PI) * (day ? .74 : -.62), dusk = !day && alt > -.1; // altura do sol; no crepúsculo (uns 35 min) o clarão fica do lado em que ele se pôs
    const az = (day ? 8 + u * 150 : dusk ? (u < .5 ? 158 : 8) : -30 + u * 120) * Math.PI / 180, e = Math.max(dusk ? 0 : Math.abs(alt), .045); sd.set(Math.sin(az) * Math.cos(e), Math.sin(e), -Math.cos(az) * Math.cos(e));
    const n = smooth(.1, .22, -alt), tod = day ? (alt > .3 ? -smooth(.3, .62, alt) : smooth(.3, .06, alt)) : 1 + .25 * n; night = smooth(.1, -.1, alt) * .25 + n * .75;
    const b = biome(cam.position.x, cam.position.z); U.uTod.value = tod; U.uBio.value = b; U.uSunDir.value.copy(sd); const f5 = U.uFx.value[4], k = smooth(-.1, .12, alt), w = Math.max(tod, 0), h = Math.max(-tod, 0);
    U.uSunCol.value.set(mix(1.5, mix(5.5, 5.2, w) * k * (1 - h * .32) + .34 * n, f5), mix(1.5, mix(mix(3.25, 2.25, w), 3.95, h) * k + .50 * n, f5), mix(1.5, mix(mix(1.72, 1.2, w), 3.0, h) * k + .84 * n, f5)); if (f5 < 1) U.uSunDir.value.lerp(tmp.set(.35, .85, -.3), 1 - f5).normalize();
    U.uFogK.value = mix(.0019, .0031, b) * mix(.75, 1, f5); U.uWind.value.set(mix(1, 3, b), .15, mix(1.2, 2.6, b)); pipe.P.uNight.value = night; U.uFill.value = 1 + 2.6 * smooth(.06, -.1, alt);
  }

  // ---------- câmera e o que está na mão
  const look = new T.Vector3(), m1 = new T.Matrix4(), m2 = new T.Matrix4(), qa = new T.Quaternion(), eu = new T.Euler(), pv = new T.Vector3(), sc = new T.Vector3(1, 1, 1), tip = new T.Vector3(0, -99, 0); let lagX = 0, lagY = 0, py = 0, pp = 0, runF = 0;
  const TRS = (m, x, y, z, rx = 0, ry = 0, rz = 0, s = 1) => m.compose(pv.set(x, y, z), qa.setFromEuler(eu.set(rx, ry, rz, 'YXZ')), sc.setScalar(s));
  function camera(dt) {
    const S = G.S; if (mode === 'title') { orb += dt * .035; const a = -.95 + Math.sin(orb) * .4, R = 9; cam.position.set(Math.sin(a) * -R, 0, Math.cos(a) * R); cam.position.y = Math.max(heightAt(cam.position.x, cam.position.z), 0) + 2.3; look.set(18, 5.4, -30); cam.lookAt(look); cam.updateMatrixWorld(); return; }
    const k = me.speed > .5 && me.ground ? 1 : 0, b = me.bob, am = k * (.022 + me.run * .02), sh = me.shake * me.shake * .09, fall = me.dead ? smooth(0, .7, me.dead) : me.sleep ? smooth(0, .8, me.sleep) : 0;
    cam.position.set(S.x + Math.cos(b) * am * Math.cos(S.yaw), S.y + 1.62 + (me.lift || 0) - (me.dip || 0) * .22 - Math.abs(Math.sin(b)) * am * 1.7 - fall * 1.25, S.z - Math.cos(b) * am * Math.sin(S.yaw));
    cam.rotation.set(S.pitch + Math.sin(t * 71) * sh + fall * .3, S.yaw + Math.sin(t * 57) * sh, -Math.cos(b) * am * .25 + fall * .7); runF += (me.run - runF) * (1 - Math.exp(-5 * dt)); if (Math.abs((cam.zoom - (1 - runF * .07))) > .002) { cam.zoom = 1 - runF * .07; cam.updateProjectionMatrix(); } cam.updateMatrixWorld();
  }
  function hands(dt) {
    for (const k in H) H[k].begin(); handB.begin(); const S = G.S, s = G.held();
    if (mode !== 'title' && !me.dead && !me.sleep) {
      const e = 1 - Math.exp(-10 * dt); let dy = S.yaw - py; if (Math.abs(dy) > 1) dy = 0; lagX += (clamp(dy * 1.4, -.09, .09) - lagX) * e; lagY += (clamp((S.pitch - pp) * 1.4, -.07, .07) - lagY) * e; py = S.yaw; pp = S.pitch;
      const w = me.swing ? Math.min(1, me.swing / .4) : 0, a = w ? (w < .38 ? Math.sin(w / .38 * Math.PI / 2) : Math.cos((w - .38) / .62 * Math.PI / 2)) : 0, it = s && ITEMS[s.id], big = !it?.tool, eat = me.eat ? Math.sin(me.eat * 25) * .03 + .08 : 0, bx = Math.cos(me.bob) * (.006 + me.run * .012), by = -Math.abs(Math.sin(me.bob)) * (.008 + me.run * .014), port = cam.aspect < 1, ox = port ? .17 : .34;
      // golpe: o braço sobe pouco e desce cruzando a tela
      TRS(m1, ox - a * .13 + bx + lagX - eat * 1.4, -.2 + a * .1 + by + lagY + eat * 1.3 + (me.swim ? -.05 : 0), -.62 - a * .1, .1 - a * 1.3, .3 + a * .3, .2 + a * .4); m1.premultiply(cam.matrixWorld); handB.put(m1, 0, 0, 0, 2);
      if (s) { const b = lazy(H, s.id, 1), small = big ? (it.put && !['terra', 'muda'].includes(it.put) ? (s.id === 'tocha' ? .5 : s.id === 'fogueira' ? .19 : .085) : .62) : 1; if (it.tool) TRS(m2, 0, -.01, 0, -.42, s.id[0] === 'p' ? .5 : .8, 0, .86); else if (s.id === 'tocha') TRS(m2, 0, -.1, 0, -.2, 0, 0, .62); else TRS(m2, -.015, .055, -.035, -.15, .5, 0, small); m2.premultiply(m1); b.put(m2, 0, 0, 0, 2); if (s.id === 'tocha') tip.set(0, .74, 0).applyMatrix4(m2); }
    }
    handB.end(); for (const k in H) H[k].end();
  }

  // ---------- o que muda de lugar
  function roof(p) { // lateral e fundo só onde o telhado termina
    const c = Math.cos(p.a), s = Math.sin(p.a), nb = (lx, lz, same) => G.S.pieces.some(o => o.k === 'telhado' && Math.abs(o.y - p.y) < .3 && Math.abs(o.x - p.x - lx * c - lz * s) < .3 && Math.abs(o.z - p.z + lx * s - lz * c) < .3 && (!same || Math.abs(Math.cos(o.a - p.a) - 1) < .1));
    B.aba.put(m1, 0, 0, 0, 1); if (!nb(3, 0, 1)) B.oitao.put(m1, 0, 0, 0, 1); if (!nb(-3, 0, 1)) B.oitao.put(m2.makeTranslation(-2.92, 0, 0).premultiply(m1), 0, 0, 0, 1); if (!nb(0, -3)) B.fundo.put(m1, 0, 0, 0, 1);
  }
  const flames = [], lamps = [], VZ = new T.Vector4(); let smoke = 0, swingDoor = 0;
  function things(dt) {
    const S = G.S; let anim = false; for (const p of S.pieces) if (p.k === 'porta') { const g = p.open ? 1 : 0; p.o ??= g; if (p.o !== g) { p.o = Math.abs(g - p.o) < .02 ? g : p.o + (g - p.o) * Math.min(1, dt * 9); anim = true; } }
    if (G.built || anim || swingDoor) { G.built = 0; swingDoor = anim; for (const k in B) B[k].begin(); for (const p of S.pieces) { TRS(m1, p.x, p.y, p.z, p.w ? .42 : 0, p.a); if (p.w) { eu.set(0, p.a, 0, 'YXZ'); m1.makeRotationY(p.a).setPosition(p.x, p.y, p.z).multiply(m2.makeRotationX(.42)); } if (p.k === 'telhado') { roof(p); continue; } B[p.k].put(m1, 0, 0, 0, 1); if (p.k === 'porta') { TRS(m2, -.57, .08, 0, 0, p.o * 1.75, 0); m2.premultiply(m1); B.folha.put(m2, 0, 0, 0, 1); } } for (const k in B) B[k].end(); }
    for (const k in D) D[k].begin(); for (const d of G.drops) { const x = d.x - cam.position.x, z = d.z - cam.position.z; if (x * x + z * z > 3600) continue; const big = ITEMS[d.id].put && !['terra', 'muda'].includes(ITEMS[d.id].put) && d.id !== 'tocha', s = big ? .16 : 1.15; TRS(m1, d.x, d.y + (ITEMS[d.id].tool ? .04 : 0), d.z, 0, d.a, ITEMS[d.id].tool ? Math.PI / 2 : 0, s); lazy(D, d.id, 60).put(m1); } for (const k in D) D[k].end();
    pigB.begin(); pigF.begin(); pigS.begin(); for (const p of G.pigs) { const x = p.x - cam.position.x, z = p.z - cam.position.z; if (x * x + z * z > 32000) continue; const f = p.dead ? smooth(0, .45, p.dead) : 0; eu.set(p.tilt || 0, p.yaw, f * 1.5, 'YXZ'); m1.compose(pv.set(p.x, p.y + f * .2, p.z), qa.setFromEuler(eu), sc.setScalar(p.sc)); const w = p.hurt > 0 ? 5 + p.hurt : 0, st = clamp(p.sp * .32, 0, .75); (x * x + z * z < 130 ? pigB : pigF).put(m1, p.ph, st, p.head, w); if (x * x + z * z < 3600) pigS.put(m1, p.ph, st, p.head, w); } pigB.end(); pigF.end(); pigS.end();
    // fogo, brasas e as quatro luzes mais próximas
    flames.length = lamps.length = 0; const add = (x, y, z, w, I) => { const d = Math.hypot(x - cam.position.x, y - cam.position.y, z - cam.position.z); if (d > 90) return; flames.push([x, y, z, w]); if (d < 45) lamps.push([d, x, y + .35, z, I * (.88 + .12 * Math.sin(t * 11 + x * 3) * Math.sin(t * 17 + z))]); };
    let near = 0; for (const p of S.pieces) { if (p.k === 'fogueira') { add(p.x, p.y + .08, p.z, .8, 2.9); near = Math.max(near, smooth(9, 1.5, Math.hypot(p.x - S.x, p.z - S.z))); } else if (p.k === 'tocha') { const o = p.w ? .3 : 0; add(p.x + Math.sin(p.a) * o, p.y + (p.w ? .66 : .7), p.z + Math.cos(p.a) * o, .19, 1.5); } else if (p.k === 'forno') { const s = Math.sin(p.a), c = Math.cos(p.a); lamps.push([Math.hypot(p.x - S.x, p.z - S.z), p.x - s * .8, p.y + .4, p.z - c * .8, 1.1]); near = Math.max(near, .5 * smooth(6, 1.5, Math.hypot(p.x - S.x, p.z - S.z))); } }
    if (mode !== 'title' && G.held()?.id === 'tocha' && !me.swim) lamps.push([0, S.x - Math.sin(S.yaw) * .5, S.y + 1.7, S.z - Math.cos(S.yaw) * .5, 1.3]); if (mode !== 'title' && G.held()?.id === 'tocha' && !me.dead && !me.sleep) flames.push([tip.x, tip.y - .01, tip.z, .075]);
    lamps.sort((a, b) => a[0] - b[0]); U.uLamp.value.forEach((v, i) => { const l = lamps[i]; if (l) v.copy(VZ.set(l[1], l[2], l[3], l[4])); else v.w = 0; }); fire.set(flames);
    if ((smoke -= dt) < 0 && dt > 0) { smoke = .13; for (const p of S.pieces) if ((p.k === 'fogueira' || p.k === 'forno') && Math.hypot(p.x - S.x, p.z - S.z) < 60) parts.emit(p.x, p.y + (p.k === 'forno' ? 1.7 : .8), p.z, (Math.random() - .5) * .3, 1.7, (Math.random() - .5) * .3, 3, .3, .28, .27, .32, G.t); }
    return near;
  }
  // projeção da peça antes de colocar
  let gKey = ''; function ghost() { const g = mode === 'play' && !ui.open ? G.aim() : null; G.ghost = g; const k = g && !g.plain ? g.k : ''; if (gKey && gKey !== k) { GH[gKey].begin(); GH[gKey].end(); } gKey = k; if (!k) return; const b = lazy(GH, k, 1); b.begin(); m1.makeRotationY(g.a).setPosition(g.x, g.y + .004, g.z); if (g.w) m1.multiply(m2.makeRotationX(.42)); b.put(m1, 0, 0, 0, g.ok ? 3 : 4); b.end(); }

  // ---------- quadro
  let fx = 1e9, fz = 0, fd = 9, slowT = 0, saveT = 12, was = 0; const drift = new T.Vector3(), prev = new T.Vector3(), foc = new T.Vector3();
  function frame(dt) {
    const S = G.S, run = mode === 'play'; if (dt > 0 && mode !== 'pause') { let left = dt; while (left > 1e-4) { const h = Math.min(left, 1 / 50); G.step(h, run); left -= h; } t += dt; }
    U.uTime.value = G.t; for (let i = 0; i < 12; i++) { const f = U.uFx.value, g = fxOn[i] ? 1 : 0; f[i] += clamp(g - f[i], -dt * 1.5, dt * 1.5); if (Math.abs(f[i] - g) < .002) f[i] = g; }
    if (G.warp) { G.warp = 0; terrain.update(S.x, S.z, true); pipe.cut(); fx = 1e9; }
    camera(Math.max(dt, 1e-4)); light(); const C = cam.position; U.uAnchor.value.copy(C); terrain.update(C.x, C.z);
    tmp.set(0, 0, -1).applyQuaternion(cam.quaternion); const l = Math.hypot(tmp.x, tmp.z) || 1, dx = tmp.x / l, dz = tmp.z / l, dir = Math.atan2(dx, dz); let dd = Math.abs(dir - fd); if (dd > Math.PI) dd = 2 * Math.PI - dd;
    if (G.dirty || Math.hypot(C.x - fx, C.z - fz) > 2.5 || dd > .13) { G.dirty = false; fx = C.x; fz = C.z; fd = dir; props.fill(C.x, C.z, dx, dz, renderer, G.blocked); }
    props.uEye.value.set(C.x, C.z, props.uEye.value.z); props.drawFalling(G.fell); const near = things(dt); hands(Math.max(dt, 1e-4)); if (run) { G.look(3.6); ghost(); } else if (gKey) ghost();
    parts.flush(); parts.mesh.visible = weather.mesh.visible = U.uFx.value[8] > .01;
    if (dt > 0) weather.uCamV.value.copy(C).sub(prev).divideScalar(dt).clampLength(0, 12); prev.copy(C); const b = U.uBio.value; drift.x += dt * mix(.7, 4, b); drift.y -= dt * mix(.1, 2.2, b); drift.z += dt * mix(.4, 2.4, b); const wr = (v, m) => ((v % m) + m) % m; weather.uDrift.value.set(wr(drift.x - C.x, 44), wr(drift.y - C.y, 20), wr(drift.z - C.z, 52)); weather.uCamV.value.x -= mix(.7, 4, b); weather.uCamV.value.y += 2.2 * b;
    hills.position.set(C.x, 0, C.z); water.position.set(C.x, 0, C.z); water.visible = terrain.lake < 700;
    const dark = me.sleep ? 1 - smooth(.3, 1.3, me.sleep) + smooth(1.6, 2.7, me.sleep) : me.dead ? 1 - smooth(1.2, 2.4, me.dead) : 1; fade = Math.min(1, fade + dt * 1.6); pipe.P.uFade.value = Math.min(fade, dark); pipe.P.uHurt.value = Math.max(me.hurt * .7, run && S.hp < 22 ? .22 + .1 * Math.sin(t * 4) : 0);
    foc.set(C.x + dx * 26, S.y + 2, C.z + dz * 26); pipe.render(cam, mode === 'pause' ? 1 : dt, { focus: foc, lake: water.visible && terrain.lake < 130 && terrain.wet(cam), hide: [water, parts.mesh, weather.mesh, fire.mesh, handB.m, ...Object.values(H).map(h => h.m)] });
    if (run) { if ((slowT -= dt) < 0) { slowT = .1; ui.slow(); } if ((saveT -= dt) < 0) { saveT = 15; save(); } } ui.frame(dt); audio.update(run && document.visibilityState === 'visible', dt, { snow: b, night, fire: near });
  }

  // ---------- telas
  function show(id) { for (const k of ['menu', 'pause']) $(k).hidden = k !== id; $('hud').hidden = id !== null; }
  function play() { mode = 'play'; show(null); G.inv = 1; me.lift = 0; pipe.cut(); }
  function pause() { if (mode !== 'play') return; ui.bag(false); mode = 'pause'; input.clear(); document.exitPointerLock?.(); save(); show('pause'); $('bBack').focus({ preventScroll: true }); }
  function title() { if (mode !== 'title') save(); mode = 'title'; input.clear(); const w = store.get('mundo', null); begin(w ? { ...w, time: 30 } : null); G.S.x = G.S.z = 0; terrain.update(0, 0, true); show('menu'); $('bPlay').textContent = w ? 'Continuar' : 'Jogar'; $('bNew').hidden = !w; arm = 0; $('bNew').textContent = 'Começar outro mundo'; }
  let arm = 0; const on = (id, f) => $(id).addEventListener('click', () => { audio.start(); f(); });
  // tela cheia e deitada, onde o navegador deixa; onde não deixa, a caixa girada resolve
  const wide = () => { if (!touch || !document.fullscreenEnabled || document.fullscreenElement) return; document.documentElement.requestFullscreen({ navigationUI: 'hide' }).then(() => screen.orientation?.lock?.('landscape')).catch(() => {}); };
  on('bPlay', () => { wide(); const w = store.get('mundo', null); begin(w); play(); save(); if (!w) ui.say('Arraste à esquerda para andar e à direita para olhar', 5); });
  on('bNew', () => { if (!arm) { arm = 1; $('bNew').textContent = 'Apagar o mundo atual? Toque de novo'; return; } wide(); store.del('mundo'); begin(null); play(); save(); });
  press($('bPause'), () => { audio.start(); pause(); }); on('bBack', play); on('bMenu', title); ui.onbag = () => input.clear();
  addEventListener('keydown', e => { const k = e.key.toLowerCase(); if (e.repeat) return; if (k === 'e' && mode === 'play') { ui.bag(); if (ui.open) document.exitPointerLock?.(); } if (k === 'escape' || k === 'p') { if (ui.open) ui.bag(false); else if (mode === 'pause') play(); else pause(); } });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { pause(); audio.update(false, 0, {}); } }); addEventListener('pagehide', save); addEventListener('blur', () => input.clear());
  on('bSound', () => { audio.mute(!audio.muted); store.set('mute', audio.muted); drawSound(); });
  function drawSound() { const b = $('bSound'); b.textContent = audio.muted ? 'Desligado' : 'Ligado'; b.setAttribute('aria-pressed', !audio.muted); }
  function drawQual() { $('qual').innerHTML = Object.entries(QUAL).map(([k, v]) => `<button data-q="${k}" aria-pressed="${k === qName}">${v[0]}</button>`).join(''); }
  $('qual').addEventListener('click', e => { const k = e.target.dataset.q; if (k) setQuality(k); });
  $('fx').innerHTML = FX.map(([a, b], i) => `<li><button data-i="${i}" aria-pressed="${fxOn[i]}"><b>${i + 1}</b><span>${a}<small>${b}</small></span><i></i></button></li>`).join('');
  $('fx').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const i = +b.dataset.i; fxOn[i] = !fxOn[i]; b.setAttribute('aria-pressed', fxOn[i]); store.set('fx', fxOn); });
  const drawFps = () => { $('bFps').textContent = fpsOn ? 'Ligado' : 'Desligado'; $('bFps').setAttribute('aria-pressed', fpsOn); $('fps').hidden = !fpsOn; }; on('bFps', () => { fpsOn = !fpsOn; store.set('fps', fpsOn); drawFps(); });
  if (document.fullscreenEnabled) { $('fullRow').hidden = false; on('bFull', () => { (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().then(() => screen.orientation?.lock?.('landscape')?.catch?.(() => {}))).catch(() => { $('fullRow').hidden = true; }); }); document.addEventListener('fullscreenchange', () => { $('bFull').textContent = document.fullscreenElement ? 'Sair' : 'Entrar'; }); }
  if (!touch) $('help').textContent = 'W A S D andam, o mouse olha. Clique bate, F usa, Espaço pula, E abre a mochila, Esc pausa.';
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
  { for (const k in ITEMS) { lazy(D, k, 60); lazy(H, k, 1); if (B[k]) lazy(GH, k, 1); } renderer.compile(scene, cam); renderer.compile(shadowScene, cam); frame(1 / 60); const off = []; for (const s of [scene, shadowScene]) s.traverse(o => { if (o.isMesh && !o.visible && o.geometry.attributes.position && !terrain.owns?.(o)) { off.push(o); o.visible = true; } }); pipe.render(cam, 1 / 60, { focus: foc, lake: true, hide: [water] }); off.forEach(o => { o.visible = false; }); fx = 1e9; pipe.cut(); }
  let last = 0, fN = 0, fT = 0, fW = 0;
  function loop(now) {
    requestAnimationFrame(loop); const slowly = mode === 'pause' || ui.open; if (document.hidden || (slowly && now - last < (ui.open ? 30 : 90))) { if (!slowly) last = now; return; } // na pausa e na mochila, desenha menos para não esquentar o aparelho
    const raw = (now - last) / 1000; last = now; let dt = clamp(raw, 1 / 240, 1 / 12); for (const k of [1 / 120, 1 / 90, 1 / 60]) if (Math.abs(dt - k) < k * .14) dt = k;
    frame(mode === 'pause' ? 0 : dt); if (!slowly) { gov.tick(raw); if (was) gov.reset(); } was = slowly;
    if (fpsOn) { fT += raw; fN++; fW = Math.max(fW, raw); if (fT > .5) { $('fps').textContent = `${Math.round(fN / fT)} fps · nível ${level + 1} de ${LOW + 1} · pior ${Math.round(fW * 1000)} ms`; fT = fN = fW = 0; } }
  }
  if (!/[#]teste/.test(location.hash)) requestAnimationFrame(n => { last = n; loop(n); });
  $('bPlay').disabled = false; $('bPlay').textContent = store.get('mundo', null) ? 'Continuar' : 'Jogar';
  window.rasante = { G, U, cam, pipe, renderer, scene, terrain, props, ui, gov, frame, begin, play, pause, title, save, setLevel, setQuality, LEVELS, SLOTS, store, get level() { return level; }, get mode() { return mode; }, set fade(v) { fade = v; } };
}
requestAnimationFrame(() => setTimeout(() => { try { boot(); } catch (e) { console.error(e); fail('Algo falhou ao montar o mundo. Recarregue a página; se continuar, tente outro navegador.'); } }, 30));
