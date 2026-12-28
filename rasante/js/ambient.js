import * as T from '../vendor/three.module.min.js';
import { COMMON } from './glsl.js';
import { clamp, smooth, heightAt, around, isGone, tall } from './world.js';

// Vida e tempo em volta da pessoa: borboletas, pássaros, vaga-lumes, folhas caindo, chuva e trovoada.
const R = Math.random, TAU = Math.PI * 2;
const OVER = { transparent: true, depthWrite: false, blending: T.CustomBlending, blendEquation: T.AddEquation, blendSrc: T.SrcAlphaFactor, blendDst: T.OneMinusSrcAlphaFactor, blendSrcAlpha: T.ZeroFactor, blendDstAlpha: T.OneFactor };

// asa: leque de triângulos em torno da raiz. aW = lado (-1, 1, ou 0 no corpo), distância da borda e qual asa
function wings(outlines, body) {
  const p = [], w = [], ix = []; for (const s of [-1, 1]) outlines.forEach(([root, pts], k) => { const at = p.length / 3; p.push(root[0] * s, 0, root[1]); w.push(s, 0, k); for (const [x, z] of pts) { p.push(x * s, 0, z); w.push(s, 1, k); } for (let i = 1; i < pts.length; i++) ix.push(at, at + i, at + i + 1); });
  const g = new T.SphereGeometry(1, 8, 6), at = p.length / 3, q = g.attributes.position; for (let i = 0; i < q.count; i++) { p.push(q.getX(i) * body[0], q.getY(i) * body[0], q.getZ(i) * body[1] + body[2]); w.push(0, 0, 9); } for (const i of g.index.array) ix.push(at + i);
  const o = new T.InstancedBufferGeometry(); o.setIndex(ix); o.setAttribute('position', new T.Float32BufferAttribute(p, 3)); o.setAttribute('aW', new T.Float32BufferAttribute(w, 3)); return o;
}
const curve = (f, n = 12) => [...Array(n + 1)].map((_, i) => f(i / n));
const FLY = () => wings([[[.02, -.1], curve(t => { const a = -1.25 + t * 1.55, r = .98 + .16 * Math.sin(t * 3.1) + .03 * Math.sin(t * 19); return [Math.cos(a) * r, -.1 + Math.sin(a) * r * .95]; })], [[.02, .08], curve(t => { const a = .05 + t * 1.35, r = .82 + .08 * Math.sin(t * 17) + (t > .62 && t < .8 ? .2 : 0); return [Math.cos(a) * r, .06 + Math.sin(a) * r]; })]], [.055, .42, 0]);
const BIRD = () => wings([[[.04, -.05], [[.05, -.22], [.35, -.3], [.62, -.24], [1.05, .02], [.8, .06], [.55, .1], [.3, .16], [.05, .2]]], [[.0, .3], [[.0, .3], [.09, .62], [.0, .56]]]], [.085, .36, 0]);

export function makeAmbient(U, scene) {
  const flock = (geo, N, bird) => {
    const g = geo, A = new T.InstancedBufferAttribute(new Float32Array(N * 4), 4), B = new T.InstancedBufferAttribute(new Float32Array(N * 4), 4); g.setAttribute('aA', A); g.setAttribute('aB', B); g.instanceCount = 0;
    const m = new T.Mesh(g, new T.ShaderMaterial({ side: T.DoubleSide, defines: { LITE: 1 }, uniforms: U, vertexShader: `attribute vec3 aW; attribute vec4 aA,aB; varying vec3 vP,vN,vW; varying vec2 vO; varying float vK;
void main(){ vec3 p=position; float f=aB.y, s=aW.x; vec3 n=vec3(0.,1.,0.); if(s!=0.){ ${bird ? 'float b=smoothstep(.3,1.,abs(p.x)); f=f*(1.+b*.5);' : ''} float c=cos(f), q=sin(f); n=vec3(-s*q,c,0.); p=vec3(p.x*c,abs(p.x)*q,p.z); } vO=position.xz; vW=aW; vK=aB.z; p.yz=mat2(cos(aB.w),sin(aB.w),-sin(aB.w),cos(aB.w))*p.yz;
  float y=aB.x, c=cos(y), q=sin(y); p.xz=vec2(p.x*c+p.z*q,-p.x*q+p.z*c); n.xz=vec2(n.x*c+n.z*q,-n.x*q+n.z*c); vN=n; vP=aA.xyz+p*aA.w; gl_Position=projectionMatrix*viewMatrix*vec4(vP,1.); }`,
      fragmentShader: COMMON + (bird ? `varying vec3 vP,vN,vW; varying vec2 vO; varying float vK; void main(){ vec3 a=mix(vec3(.05,.045,.045),vec3(.35,.33,.30),step(.5,vK)*(1.-smoothstep(.5,.95,abs(vO.x)))); gl_FragColor=vec4(applyFog(a*(env(vec3(0.,1.,0.),6.)+uSunCol*.25),vP),1.); }`
        : `varying vec3 vP,vN,vW; varying vec2 vO; varying float vK; void main(){ vec3 N=normalize(vN), V=normalize(cameraPosition-vP); if(dot(N,V)<0.) N=-N; vec3 a=vec3(.03,.022,.018);
  if(vW.x!=0.){ float e=vW.y, k=floor(vK*5.); vec3 c=k<1.?vec3(.90,.30,.03):k<2.?vec3(.06,.30,.85):k<3.?vec3(.92,.70,.08):k<4.?vec3(.86,.82,.74):vec3(.62,.10,.24); c*=mix(1.25,.75,e); float an=atn(vO.y,abs(vO.x)), vein=smoothstep(.07,.02,abs(fract(an*3.2)-.5)*e); a=mix(c,vec3(.025,.02,.02),max(smoothstep(.70,.80,e),vein*.7*smoothstep(.15,.4,e))); vec2 d=vec2(fract(an*4.6)-.5,(e-.88)*9.); a=mix(a,vec3(.9,.87,.78),step(length(d),.24)*step(.5,1.-vW.z)); }
  gl_FragColor=vec4(applyFog(lit(vP,N,V,a,.8,0.,1.,shadowAt(vP,N),.7,a),vP),1.); }`) }));
    m.frustumCulled = false; m.visible = false; m.renderOrder = 2; scene.add(m); return { m, g, A, B, N, L: [] };
  };
  const fly = flock(FLY(), 26), bird = flock(BIRD(), 16, 1);
  const send = K => { let n = 0; for (const o of K.L) if (n < K.N) { K.A.array.set([o.x, o.y, o.z, o.s], n * 4); K.B.array.set([o.a, o.f, o.k, o.p || 0], n * 4); n++; } K.g.instanceCount = n; K.m.visible = n > 0; if (n) K.A.needsUpdate = K.B.needsUpdate = true; };

  // vaga-lumes: pontos de luz que acendem e apagam
  const GN = 34, gg = new T.InstancedBufferGeometry(), gq = new T.PlaneGeometry(2, 2); gg.index = gq.index; gg.attributes.position = gq.attributes.position; const GA = new T.InstancedBufferAttribute(new Float32Array(GN * 4), 4), glow = []; gg.setAttribute('aA', GA); gg.instanceCount = 0;
  const gm = new T.Mesh(gg, new T.ShaderMaterial({ transparent: true, depthWrite: false, blending: T.CustomBlending, blendEquation: T.AddEquation, blendSrc: T.OneFactor, blendDst: T.OneFactor, blendSrcAlpha: T.ZeroFactor, blendDstAlpha: T.OneFactor, vertexShader: 'attribute vec4 aA; varying vec2 q; varying float a; void main(){ q=position.xy; a=aA.w; vec4 v=viewMatrix*vec4(aA.xyz,1.); v.xy+=position.xy*.085; gl_Position=projectionMatrix*v; }', fragmentShader: 'varying vec2 q; varying float a; void main(){ float d=length(q); gl_FragColor=vec4(vec3(.75,1.25,.16)*a*(pow(max(0.,1.-d),3.)*.7+smoothstep(.2,.06,d)*2.4),1.); }' })); gm.frustumCulled = false; gm.renderOrder = 6; gm.visible = false; scene.add(gm);

  // chuva: riscos numa caixa que acompanha a câmera; onde há telhado ou caverna ela não cai
  const RN = 1500, rg = new T.InstancedBufferGeometry(); rg.index = gq.index; rg.attributes.position = gq.attributes.position; rg.instanceCount = RN; { const s = new Float32Array(RN * 4); for (let i = 0; i < s.length; i++) s[i] = R(); rg.setAttribute('aS', new T.InstancedBufferAttribute(s, 4)); }
  const uRain = { value: 0 }, uDry = { value: new T.Vector4(0, 0, -1, -1) }, uTop = { value: 0 }, uFall = { value: new T.Vector3() }, uCamV = { value: new T.Vector3() };
  const rm = new T.Mesh(rg, new T.ShaderMaterial({ ...OVER, side: T.DoubleSide, uniforms: { ...U, uRain, uDry, uTop, uFall, uCamV }, vertexShader: '#define VERT\n' + COMMON + `attribute vec4 aS; uniform float uRain,uTop; uniform vec4 uDry; uniform vec3 uFall,uCamV; varying float vA; varying vec2 q; varying vec3 vL;
void main(){ vec3 B=vec3(30.,17.,30.), p=(fract(aS.xyz+uFall/B)-.5)*B+vec3(0.,3.,0.), P=p+cameraPosition; q=position.xy; vL=vec3(0.); vA=step(aS.w,uRain)*(1.-smoothstep(.25,.6,bioAt(P.xz))); if(uDry.z>uDry.x&&P.x>uDry.x&&P.x<uDry.z&&P.z>uDry.y&&P.z<uDry.w&&P.y<uTop) vA=0.; if(cavern(P)>.02) vA=0.;
  mat3 vr=mat3(viewMatrix); vec3 a=vr*p, d=vr*(vec3(1.4,-17.,.8)-uCamV); vec2 u=d.xy*-a.z+a.xy*d.z; float l=length(u); u=l>1e-4?u/l:vec2(0.,1.); if(a.z>-.5||vA<.5){ gl_Position=vec4(2.,2.,2.,1.); return; }
  float len=.36+.26*fract(aS.w*31.), w=max(.0045,-a.z*.0016); vA*=smoothstep(15.,8.,length(p))*smoothstep(.5,1.6,-a.z)*.62; a.xy+=u*position.y*len+vec2(-u.y,u.x)*position.x*w; vL=env(vec3(0.,1.,0.),6.)*1.9+uSunCol*.12; for(int i=0;i<4;i++){ if(uLamp[i].w<=0.) break; vec3 g=uLamp[i].xyz-P; vL+=vec3(1.,.5,.19)*uLamp[i].w*.5/(1.+dot(g,g)*.4); } gl_Position=projectionMatrix*vec4(a,1.); }`,
    fragmentShader: 'varying float vA; varying vec2 q; varying vec3 vL; void main(){ gl_FragColor=vec4(vL,vA*(1.-abs(q.x))*(1.-q.y*q.y)); }' })); rm.frustumCulled = false; rm.renderOrder = 6; rm.visible = false; scene.add(rm);

  let leafT = 1, birdT = 2, boom = 20, flash = 0, thunder = 0, near = []; const calm = matchMedia('(prefers-reduced-motion:reduce)').matches, mod = (v, m) => ((v % m) + m) % m;
  return {
    hide: [fly.m, bird.m, gm, rm], flash: 0, reset() { fly.L = []; bird.L = []; glow.length = 0; },
    step(dt, t, C, { night, sky, bio, under, dry, parts, audio, camV }) {
      const out = under < .5, day = night < .35 && out;
      // borboletas: ficam baixas, em voo quebrado, e às vezes pousam e abrem as asas
      const want = day && sky.rain < .15 ? Math.round(24 * (1 - smooth(.15, .5, bio))) : 0;
      for (let i = fly.L.length - 1; i >= 0; i--) { const o = fly.L[i]; if (Math.hypot(o.x - C.x, o.z - C.z) > 30 || (fly.L.length > want && R() < dt * .7)) fly.L.splice(i, 1); }
      for (let k = 0; k < 3 && fly.L.length < want; k++) { const a = R() * TAU, d = 5 + R() * 21, x = C.x + Math.cos(a) * d, z = C.z + Math.sin(a) * d, y = heightAt(x, z); if (y < .4) continue; fly.L.push({ x, z, y: y + .5 + R(), a: R() * TAU, ta: R() * TAU, f: 0, k: R(), s: .075 + R() * .06, ph: R() * 9, h: .5 + R() * 1.3, w: R() * 2, sit: 0 }); }
      for (const o of fly.L) {
        const g = Math.max(heightAt(o.x, o.z), 0), scare = Math.hypot(o.x - C.x, o.z - C.z) < 1.8; if (o.sit > 0) { o.sit -= dt; o.f = .75 + .6 * Math.sin(t * 1.6 + o.ph); o.y += (g + .03 - o.y) * Math.min(1, dt * 4); if (scare) o.sit = 0; if (o.sit <= 0) o.h = .6 + R() * 1.4; continue; }
        if ((o.w -= dt) < 0) { o.w = .4 + R() * 1.5; o.ta = scare ? Math.atan2(C.x - o.x, C.z - o.z) : o.ta + (R() - .5) * 3.2; if (Math.hypot(o.x - C.x, o.z - C.z) > 20) o.ta = Math.atan2(-(C.x - o.x), -(C.z - o.z)) + (R() - .5); o.h = clamp(o.h + (R() - .5) * .9, .3, 2.4); if (R() < .07 && g > .4) { o.sit = 3 + R() * 6; } }
        o.a += (mod(o.ta - o.a + Math.PI, TAU) - Math.PI) * Math.min(1, dt * 3.5); const v = scare ? 2.8 : 1.15, beat = Math.sin(t * 17 + o.ph); o.x -= Math.sin(o.a) * v * dt; o.z -= Math.cos(o.a) * v * dt; o.y += (g + o.h - o.y) * dt * 1.8 + Math.max(0, beat) * dt * .9 - dt * .25; o.f = .25 + beat * 1.05; o.p = .15;
      }
      send(fly);
      // pássaros: bandos que atravessam o céu em V, e urubus planando em círculo
      if ((birdT -= dt) < 0) { birdT = 14 + R() * 22; if (day && sky.rain < .4 && !bird.L.length) { const a = R() * TAU, n = 5 + (R() * 7 | 0), soar = R() < .4, dx = -Math.sin(a), dz = -Math.cos(a), h = Math.max(C.y, 0) + 24 + R() * 22; for (let i = 0; i < (soar ? 3 : n); i++) { const s = i % 2 ? 1 : -1, q = Math.ceil(i / 2); bird.L.push(soar ? { soar: 1, cx: C.x + dx * 40, cz: C.z + dz * 40, r: 22 + i * 7, y: h + 14 + i * 4, ph: i * 2.1, a: 0, f: .16, k: .2, s: 1.05, t: 0 } : { x: C.x - dx * 150 + dz * s * q * 2.6 + (R() - .5), z: C.z - dz * 150 - dx * s * q * 2.6 + (R() - .5), y: h + q * .3, a, vx: dx, vz: dz, ph: i * .7, f: 0, k: .8, s: .62, t: 0, bx: q * 2.4 }); } for (const b of bird.L) if (!b.soar) { b.x -= b.vx * b.bx; b.z -= b.vz * b.bx; } } }
      for (let i = bird.L.length - 1; i >= 0; i--) { const o = bird.L[i]; o.t += dt; if (o.soar) { const a = t * .16 + o.ph; o.x = o.cx + Math.cos(a) * o.r; o.z = o.cz + Math.sin(a) * o.r; o.a = -a + Math.PI; o.f = .14 + .05 * Math.sin(t * .9 + o.ph); } else { o.x += o.vx * 11 * dt; o.z += o.vz * 11 * dt; o.f = .1 + .62 * Math.sin(t * 8.5 + o.ph) * (.4 + .6 * smooth(-.2, .5, Math.sin(t * .8 + o.ph))); } if (o.t > (o.soar ? 55 : 30) || !out) bird.L.splice(i, 1); } send(bird);
      // vaga-lumes
      const gw = night > .6 && out && sky.rain < .2 ? Math.round(GN * (1 - smooth(.1, .4, bio))) : 0; if (glow.length > gw) glow.length = Math.max(gw, glow.length - 1);
      for (let k = 0; k < 2 && glow.length < gw; k++) { const a = R() * TAU, d = 4 + R() * 16, x = C.x + Math.cos(a) * d, z = C.z + Math.sin(a) * d, y = heightAt(x, z); if (y > .1) glow.push({ x, z, y: y + .3 + R() * 1.5, ph: R() * 9, h: .3 + R() * 1.6 }); } for (let i = glow.length - 1; i >= 0; i--) { const o = glow[i]; o.x += Math.sin(t * .5 + o.ph * 3) * dt * .5; o.z += Math.cos(t * .4 + o.ph * 5) * dt * .5; o.y += (heightAt(o.x, o.z) + o.h + Math.sin(t * .8 + o.ph) * .2 - o.y) * dt; if (Math.hypot(o.x - C.x, o.z - C.z) > 23) { glow.splice(i, 1); continue; } GA.array.set([o.x, o.y, o.z, Math.pow(Math.max(0, Math.sin(t * 1.5 + o.ph * 4)), 3) * night], i * 4); } gg.instanceCount = glow.length; gm.visible = glow.length > 0; GA.needsUpdate = true;
      // folhas soltas das copas por perto
      if ((leafT -= dt) < 0) { leafT = .12 + R() * .35; if (out && bio < .6) { around(C.x, C.z, 16, near); const L = near.filter(o => o.t === 'tree' && o.sc > .6 && !isGone(o)); if (L.length) { const o = L[R() * L.length | 0], a = R() * TAU, r = R() * 2.2 * o.sc, v = .7 + R() * .6; parts.emit(o.x + Math.cos(a) * r, o.y + tall(o) * (.55 + R() * .25), o.z + Math.sin(a) * r, .8 + R() * .8, 1.6, .3 + R() * .6, 2.2, .34 * v, .24 * v, .06 * v, -.045, t); } } }
      // chuva, respingos e trovoada
      const rain = sky.rain * (1 - smooth(.3, .6, bio)); uRain.value = rain * (1 - .9 * smooth(.85, 1, under)); rm.visible = uRain.value > .01 && U.uFx.value[8] > .01; if (dry) { uDry.value.set(dry[0], dry[1], dry[2], dry[3]); uTop.value = dry[4]; } else uDry.value.set(0, 0, -1, -1);
      uCamV.value.copy(camV); const F = uFall.value; F.x += 1.4 * dt - camV.x * dt; F.y += -17 * dt - camV.y * dt; F.z += .8 * dt - camV.z * dt; F.set(mod(F.x, 30), mod(F.y, 17), mod(F.z, 30));
      if (rain > .05 && out) for (let i = 0, n = rain * dt * 70 + R(); i < Math.floor(n); i++) { const a = R() * TAU, d = 1.2 + R() * 8, x = C.x + Math.cos(a) * d, z = C.z + Math.sin(a) * d; if (dry && x > dry[0] && x < dry[2] && z > dry[1] && z < dry[3]) continue; const y = Math.max(heightAt(x, z), 0) + .02; for (let k = 0; k < 2; k++) parts.emit(x, y, z, (R() - .5) * 1.4, .9 + R() * .9, (R() - .5) * 1.4, .28, .5, .56, .62, -.009, t); }
      flash = Math.max(0, flash - dt * 3.2); if (rain > .65 && (boom -= dt) < 0) { boom = 24 + R() * 50; if (!calm && out) flash = .75; thunder = .8 + R() * 2.6; } if (thunder > 0 && (thunder -= dt) <= 0) audio.thunder(.35 + R() * .5); this.flash = flash * flash * .2 * (dry ? .4 : 1); this.rain = rain;
    },
  };
}
