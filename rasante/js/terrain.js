import * as T from '../vendor/three.module.min.js';
import { COMMON } from './glsl.js';
import { heightAt, row, noise } from './world.js';

export const CH = 48, AHEAD = 12, BEHIND = 1; // faixas de terreno de 48 m
const ROWS = 24;
// colunas mais juntas na pista; nos desvios elas se abrem para dar conta das duas pistas (w = afastamento de cada ramal)
const NC = 33, FAR = [330, 520, 780]; const COLS = []; for (let j = -NC; j <= NC; j++) COLS.push(j);
const colU = (j, w) => { const a = Math.abs(j), k = 1 + w / 17.5; return Math.sign(j) * (a > NC - 3 ? FAR[a - NC + 2] : a <= 15 ? a * 1.1 * k : 16.5 * k + Math.pow(a - 15, 1.88) * .98); };

const VERT = /* glsl */`
attribute vec3 aU; varying vec3 vP,vN,vU;
void main(){ vec4 w=modelMatrix*vec4(position,1.); vP=w.xyz; vN=normal; vU=aU; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`;

const FRAG = COMMON + /* glsl */`
uniform sampler2D uTrail,uAoMap; uniform vec4 uAoWin; uniform vec2 uTrailWin; uniform vec4 uBlob[4]; uniform float uReflect;
uniform vec4 uTun; varying vec3 vP,vN,vU;
float trail(vec2 w){ vec2 t=textureLod(uTrail,w/80.,0.).rg; return t.g*.35-t.r; }
void main(){
  vec3 V=cameraPosition-vP; float dist=length(V); V/=dist;
  float s=-vP.z; vec2 w=vP.xz; float au=vU.y;
  float bio=bioAt(s);
  vec4 n0=texture(uNoise,w*.0117), n1=texture(uNoise,w*.053+.31), n2=texture(uNoise,w*.29);
  vec3 N0=normalize(vN); float slope=1.-N0.y;
  float road=1.-smoothstep(5.6,9.6,au+(n1.r-.5)*4.5);
  float shore=1.-smoothstep(.1,1.1,vP.y+(n1.r-.5)*.5);

  // onde a neve já pousou: começa em manchas, some nas paredes
  float cover=bio*1.75-.32+(n0.r-.5)*.75+(n1.r-.5)*.5-slope*1.15*(1.2-bio*.7)-road*.12*(1.-bio);
  float sn=smoothstep(.12,.42,cover);

  // sulcos antigos de quem já passou
  float rk=road*(1.-shore)*mix(.8,.55,sn)*smoothstep(.25,.6,n1.r+.18)*smoothstep(150.,40.,dist), rut=0., rutD=0.;
  if(rk>.01){
    float r1=vU.x-(texture(uNoise,vec2(s*.0021,.13)).r-.5)*3.4;
    for(int i=0;i<3;i++){ float k=r1-(float(i)*3.1-3.1+(i==1?.6:0.)), q=(k>0.?k-.72:k+.72)/.23, g=exp(-q*q); rut+=g; rutD+=2.*q*g*.39; }
    rut*=rk; rutD*=rk;
  }

  // TERRA
  vec3 e1=vec3(.40,.128,.048), e2=vec3(.56,.225,.092), e3=vec3(.21,.066,.030);
  vec3 earth=mix(e3,e1,smoothstep(.1,.6,n0.r)); earth=mix(earth,e2,smoothstep(.45,.95,n1.r)*.75);
  earth=mix(earth,vec3(.52,.215,.092)*(.75+.45*n1.a),road*.6);
  earth*=.72+.5*n2.a; earth*=mix(1.,.6+.4*n2.b,(1.-road*.55)*.8);
  float strat=smoothstep(.26,.5,slope);
  if(strat>.01) { float band=texture(uNoise,vec2(.07,vP.y*.034+n0.r*.05)).r;
  earth=mix(earth,mix(vec3(.27,.075,.035),vec3(.66,.34,.18),band)*(.65+.5*n1.a),strat); }
  float dry=smoothstep(.5,.75,n0.r)*smoothstep(9.,16.,au)*(1.-strat);
  earth=mix(earth,vec3(.36,.235,.08)*(.6+.7*n2.r),dry*.5);
  float wet=max(shore*(1.-sn), road*smoothstep(.79,.93,n0.r*.55+n1.r*.5)*(1.-sn));
  earth*=1.-.62*wet; earth*=1.-.3*rut;
  float ro=mix(.94,.13,smoothstep(.45,1.,wet));

  // NEVE e placas de gelo
  vec3 snow=vec3(.83,.875,.94)*(.93+.1*n1.r);
  snow=mix(snow,vec3(.70,.755,.83),road*.55); snow*=1.-.16*rut;
  float ice=0., crack=0.;
  if(sn>.01){
  ice=sn*road*smoothstep(.60,.655,texture(uNoise,w*vec2(.021,.013)+.7).r+(n2.r-.5)*.09)*step(uReflect,.5);
  crack=1.-texture(uNoise,w*.11).b;
  vec3 iceC=mix(vec3(.10,.22,.31),vec3(.5,.67,.76),crack*.75+.16*n2.r);
  snow=mix(snow,iceC,ice); }
  vec3 alb=mix(earth,snow,sn);
  ro=mix(ro,mix(.68,.07+.25*crack,ice),sn);

  // relevo: mapa de normais + rastro fresco dos propulsores
  vec3 N=N0; float cav=1.; float tr=0.;
  float near=smoothstep(260.,20.,dist);
  if(uReflect<.5){
    vec4 a=texture(uNorm,w*.043)*2.-1., b=dist<130.?texture(uNorm,w*.17+.4)*2.-1.:vec4(0.);
    vec2 ne=(a.xy*.75+b.xy*.9), ns=(a.zw*.62+b.zw*.34)*(1.-ice*.9);
    vec2 nn=mix(ne*(1.-.7*wet),ns,sn)*(.35+.65*near);
    nn.x-=rutD*2.2;
    vec2 tw=vec2(s-uTrailWin.x,uTrailWin.y-s);
    float tm=smoothstep(0.,5.,min(tw.x,tw.y))*smoothstep(26.,20.,au);
    if(tm>0.){
      float e=.085; vec2 q=textureLod(uTrail,w/80.,0.).rg; tr=q.r*tm;
#ifdef LITE
      e=.13; float t0=q.g*.35-q.r; vec2 g=vec2(trail(w+vec2(e,0.))-t0,trail(w+vec2(0.,e))-t0)*1.5;
#else
      vec2 g=vec2(trail(w+vec2(e,0.))-trail(w-vec2(e,0.)),trail(w+vec2(0.,e))-trail(w-vec2(0.,e)));
#endif
      nn-=g*tm*1.9*(1.-ice*.8);
      cav=1.-.6*tr; float mark=tr*uFx[1];
      alb=mix(alb,mix(earth*.42,vec3(.60,.70,.84),sn),mark*.75*(1.-ice*.8));
      alb*=1.+q.g*tm*.22*uFx[1]; ro=mix(ro,.55,mark*.4);
    }
    nn*=uFx[1]; N=normalize(N0+vec3(-nn.x,0.,-nn.y));
  }
  // 1. sem ruído, tudo é papel branco
  alb=mix(vec3(.80,.80,.79),alb,uFx[0]); ro=mix(.9,ro,uFx[0]);

  // 4. oclusão: copas e pedras (mapa visto de cima), sulcos e a barriga dos jet-skis
  vec2 au2=(w-uAoWin.xy)/uAoWin.zw+.5; vec2 ed=smoothstep(.5,.46,abs(au2-.5));
  float ao=1.-textureLod(uAoMap,au2,0.).r*.85*ed.x*ed.y; ao*=cav*(1.-.25*rut);
  if(dist<70.) for(int i=0;i<4;i++){ vec3 d=vP-uBlob[i].xyz; ao*=1.-uBlob[i].w*.72*exp(-dot(d.xz,d.xz)*.55); }
  float it=s<uTun.x?0.:smoothstep(uTun.x,uTun.x+9.,s)*smoothstep(uTun.y,uTun.y-9.,s)*smoothstep(2.,9.,vU.z*uTun.z); ao*=1.-.62*it;
  float sh=uReflect>.5?1.:shadowAt(vP,N0);
  float tk=mix(.05,.95*(1.-ice),sn)*uFx[0];
  vec3 col=lit(vP,N,V,alb,ro,0.,ao,sh,tk,mix(vec3(.6,.25,.1),vec3(.62,.80,1.),sn)*alb);
  if(it>.01){ float k=abs(fract(s/14.)-.5)*2.; col+=alb*it*vec3(1.,.62,.3)*(.12+1.5*pow(k,7.)); } // lâmpadas do túnel
#ifndef LITE
  // cristais de neve que piscam no sol
  if(sn>.4&&dist<45.&&uReflect<.5){
    vec2 c=floor(w*26.); float r=fract(sin(dot(c,vec2(12.9898,78.233)))*43758.5453);
    float g=step(.986,r)*pow(.5+.5*sin(r*900.+dot(V,vec3(60.,40.,50.))),12.);
    col+=g*uSunCol*(sh*.55+.05)*smoothstep(45.,8.,dist)*uFx[7]*(1.-ice);
  }
#endif
  gl_FragColor=vec4(applyFog(col,vP),1.);
}`;

export function makeTerrain(U, scene) {
  const mat = new T.ShaderMaterial({ uniforms: U, vertexShader: VERT, fragmentShader: FRAG });
  const nc = COLS.length, nv = nc * (ROWS + 1), idx = [];
  for (let i = 0; i < ROWS; i++) for (let j = 0; j < nc - 1; j++) { const a = i * nc + j, b = a + 1, c = a + nc, d = c + 1; if ((i + j) & 1) idx.push(a, b, c, b, d, c); else idx.push(a, b, d, a, d, c); }
  const full = idx.length; // longe, metade das linhas basta: as bordas continuam iguais e não abre fresta
  for (let i = 0; i < ROWS; i += 2) for (let j = 0; j < nc - 1; j++) { const a = i * nc + j, b = a + 1, c = a + nc * 2, d = c + 1; if ((i / 2 + j) & 1) idx.push(a, b, c, b, d, c); else idx.push(a, b, d, a, d, c); }
  const index = new T.BufferAttribute(new Uint16Array(idx), 1);
  const pool = [];
  for (let k = 0; k < AHEAD + BEHIND + 2; k++) {
    const g = new T.BufferGeometry(); g.setIndex(index);
    g.setAttribute('position', new T.BufferAttribute(new Float32Array(nv * 3), 3));
    g.setAttribute('normal', new T.BufferAttribute(new Float32Array(nv * 3), 3));
    g.setAttribute('aU', new T.BufferAttribute(new Float32Array(nv * 3), 3));
    const m = new T.Mesh(g, mat); m.frustumCulled = false; m.userData.c = null; scene.add(m); pool.push(m);
  }
  // cada faixa nova é calculada aos poucos, algumas linhas por quadro, para não engasgar
  const grid = new Float32Array(nc * (ROWS + 3)), ug = new Float32Array(nc * (ROWS + 3)), rx = new Float32Array(ROWS + 3), rw = new Float32Array(ROWS + 3), st = CH / ROWS;
  let job = null;
  function begin(m, c) { m.visible = false; m.userData.c = null; job = { m, c, i: 0 }; }
  function work(n) {
    if (!job) return; const s0 = job.c * CH;
    for (; n > 0 && job.i < ROWS + 3; n--, job.i++) { const i = job.i, s = s0 + (i - 1) * st, r = row(s); rx[i] = r.x; rw[i] = r.w; for (let j = 0; j < nc; j++) { const u = colU(COLS[j], r.w); ug[i * nc + j] = u; grid[i * nc + j] = heightAt(s, u, r); } }
    if (job.i < ROWS + 3 || n <= 0) return;
    const { m, c } = job, P = m.geometry.attributes.position, N = m.geometry.attributes.normal, A = m.geometry.attributes.aU, p = P.array, q = N.array, z = A.array;
    for (let i = 0; i <= ROWS; i++) for (let j = 0; j < nc; j++) {
      const k = (i * nc + j) * 3, g = (i + 1) * nc + j, jl = Math.max(0, j - 1), jr = Math.min(nc - 1, j + 1), o = (i + 1) * nc, u = ug[g], w = rw[i + 1];
      p[k] = rx[i + 1] + u; p[k + 1] = grid[g]; p[k + 2] = -i * st; z[k] = u - Math.sign(u || 1) * w; z[k + 1] = Math.abs(Math.abs(u) - w); z[k + 2] = u;
      const dx = (grid[o + jr] - grid[o + jl]) / (ug[o + jr] - ug[o + jl]);
      const ds = (grid[g + nc] - grid[g - nc]) / (2 * st) - dx * (rx[i + 2] + ug[g + nc] - rx[i] - ug[g - nc]) / (2 * st);
      const l = 1 / Math.hypot(dx, 1, ds); q[k] = -dx * l; q[k + 1] = l; q[k + 2] = ds * l;
    }
    P.needsUpdate = N.needsUpdate = A.needsUpdate = true; m.position.z = -s0; m.userData.c = c; job = null;
  }
  let last = null;
  return {
    mat, meshes: pool,
    reset() { last = null; job = null; for (const m of pool) m.userData.c = null; },
    update(s) {
      const c0 = Math.floor(s / CH); if (c0 === last) return work(2); last = c0;
      const want = new Set(); for (let c = c0 - BEHIND; c <= c0 + AHEAD; c++) want.add(c);
      if (job && want.has(job.c)) work(99); else job = null;
      const free = []; for (const m of pool) if (!want.delete(m.userData.c)) free.push(m);
      for (const c of want) { begin(free.pop(), c); work(99); }
      for (const m of pool) { const d = m.userData.c - c0; m.visible = m.userData.c !== null && d >= -BEHIND && d <= AHEAD; m.geometry.setDrawRange(d > 3 ? full : 0, d > 3 ? idx.length - full : full); }
      if (free.length) begin(free.pop(), c0 + AHEAD + 1);
    },
  };
}

// 7. Reflexo planar: o lago é um plano que mostra o mundo desenhado de novo, de cabeça para baixo
export function makeWater(U, scene) {
  const g = new T.PlaneGeometry(1500, 800, 1, 1).rotateX(-Math.PI / 2), uRiver = { value: 0 };
  const mat = new T.ShaderMaterial({
    uniforms: { ...U, uRiver }, vertexShader: `uniform mat4 uMirror; varying vec3 vP; varying vec4 vR; void main(){ vec4 w=modelMatrix*vec4(position,1.); vP=w.xyz; vR=uMirror*w; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: COMMON + /* glsl */`
uniform sampler2D uRefl,uTrail; uniform vec2 uTrailWin; uniform float uRiver; varying vec3 vP; varying vec4 vR;
void main(){
  vec3 V=cameraPosition-vP; float dist=length(V); V/=dist; vec2 w=vP.xz; float s=-vP.z;
  float fr=smoothstep(mix(uSnow.x,uSnow.y,.23),mix(uSnow.x,uSnow.y,.5),s);
  vec4 n0=texture(uNoise,w*.0093), n1=texture(uNoise,w*.045), c1=texture(uNoise,w*.028+.2), c2=texture(uNoise,w*.093+.6);
  float t=uTime;
  vec2 wv=(texture(uNorm,w*.045+vec2(t*.011,t*.017)).ba+texture(uNorm,w*.11-vec2(t*.021,t*.009)).ba-1.)*.13;
  float tm=0.; vec2 q=vec2(0.); vec2 g=vec2(0.);
  vec2 tw=vec2(s-uTrailWin.x,uTrailWin.y-s); tm=smoothstep(0.,5.,min(tw.x,tw.y))*step(dist,90.);
  if(tm>0.){ float e=.12; q=textureLod(uTrail,w/80.,0.).rg*tm;
    g=vec2(textureLod(uTrail,(w+vec2(e,0.))/80.,0.).r-textureLod(uTrail,(w-vec2(e,0.))/80.,0.).r,textureLod(uTrail,(w+vec2(0.,e))/80.,0.).r-textureLod(uTrail,(w-vec2(0.,e))/80.,0.).r)*tm; }
  // gelo: rachaduras em duas escalas, manchas foscas e neve soprada
  float cr=max(smoothstep(.55,.0,c1.b),smoothstep(.5,.0,c2.b)*.55);
  float frost=smoothstep(.5,.78,n0.r*.7+n1.r*.4);
  float dust=smoothstep(.62,.84,n0.r*.55+n1.r*.55);
  float ro=mix(.03,.10+frost*.34+cr*.2,fr);
  vec2 dis=mix(wv*(1.-.4*sat(dist/200.)),(texture(uNorm,w*.06).ba-.5)*.06,fr)+g*mix(.5,.16,fr);
  dis*=uFx[1];
  vec3 N=normalize(vec3(-dis.x,1.,-dis.y));
  float nv=max(dot(N,V),0.); float F=mix(.03,.06,fr)+.95*pow(1.-nv,mix(4.6,4.,fr));
  vec2 ruv=vR.xy/vR.w+dis*vec2(.55,.9)*mix(1.,.5,fr);
  vec3 R=reflect(-V,N); R.y=abs(R.y);
  vec3 refl=uRiver>.5?env(R,1.5+ro*3.):textureLod(uRefl,ruv,ro*uFx[2]*7.).rgb;
  float sh=shadowAt(vP,vec3(0.,1.,0.));
  vec3 amb=env(vec3(0.,1.,0.),6.);
  vec3 deep=mix(vec3(.045,.075,.07),vec3(.05,.17,.25),fr);
  vec3 body=deep*(amb*1.4+uSunCol*sh*.12);
  body=mix(body,vec3(.62,.78,.86)*(amb+uSunCol*sh*max(uSunDir.y,0.)*1.5),fr*(cr*.55+frost*.14));
  body+=fr*vec3(.05,.22,.32)*uSunCol*.1*uFx[7];
  vec3 flatc=mix(vec3(.62,.64,.66),mix(vec3(.18,.25,.27),vec3(.52,.66,.74),fr),uFx[0])*(amb+.2);
  vec3 col=mix(body,refl,sat(F+mix(.10,.16,fr)));
  float nh=max(dot(N,normalize(uSunDir+V)),0.); float gl=mix(900.,260.,fr*frost);
  col+=uSunCol*pow(nh,gl)*sh*mix(5.,3.,fr)*uFx[2];
  col=mix(flatc*(.7+.3*sh),col,uFx[6]);
  vec3 sc=vec3(.83,.88,.95)*(amb+uSunCol*sh*(max(uSunDir.y,0.)+.2*uFx[7]));
  col=mix(col,sc,sat(dust*fr*.9+q.r*mix(.28,.5,fr)*(.5+n1.r)+q.g*mix(.7,.5,fr))*uFx[0]);
  vec3 hp=vP-uHeadPos; float hd=length(hp); col+=vec3(1.,.93,.8)*smoothstep(.87,.985,dot(hp/hd,uHeadDir))*uHead*.5*(.1+fr*.5)/(1.+hd*hd*.0022);
  vec3 gp=uGlowPos-vP; col+=uGlowCol*(.05+.25*fr)/(1.+dot(gp,gp)*1.4);
  gl_FragColor=vec4(applyFog(col,vP),1.);
}` });
  const m = new T.Mesh(g, mat); m.frustumCulled = false; m.visible = false; m.uRiver = uRiver; scene.add(m);
  return m;
}

// Serra ao fundo, em duas camadas, com neve chegando aos picos
export function makeMountains(U, scene) {
  const pos = [], idx = [], aH = []; let base = 0;
  for (const [R, H, sd] of [[1500, 250, 3], [980, 120, 41]]) {
    const n = 220, rows = 7;
    for (let i = 0; i <= n; i++) {
      const a = i / n * Math.PI * 2, k = i % n;
      const per = f => { const x = k / n * f, y = sd; const t = smoothT(k / n); return noise(x, y) * (1 - t) + noise(x - f, y) * t; };
      const h = H * (.18 + .95 * Math.pow(per(9), 1.5) + .34 * per(26) + .13 * per(70));
      for (let j = 0; j <= rows; j++) { const t = j / rows; const rr = R + (1 - t) * -90 + (noise(k * .7, j * 1.3 + sd) - .5) * 40; pos.push(Math.cos(a) * rr, h * t - 14, Math.sin(a) * rr); aH.push(t * h / H); }
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < rows; j++) { const a = base + i * (rows + 1) + j, b = a + rows + 1; idx.push(a, a + 1, b, b, a + 1, b + 1); }
    base += (n + 1) * (rows + 1);
  }
  function smoothT(t) { return t * t * (3 - 2 * t); }
  const g = new T.BufferGeometry(); g.setIndex(idx); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('aH', new T.Float32BufferAttribute(aH, 1)); g.computeVertexNormals();
  const mat = new T.ShaderMaterial({
    side: T.DoubleSide, uniforms: U, vertexShader: 'attribute float aH; varying float vH; varying vec3 vN,vL; void main(){ vH=aH; vN=normal; vL=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: COMMON + /* glsl */`varying float vH; varying vec3 vN,vL;
void main(){ vec3 d=normalize(vL); vec3 N=normalize(vN); if(dot(N,d)>0.) N=-N;
  float an=atan(d.z,d.x); vec4 n=texture(uNoise,vec2(an*1.9,vL.y*.006)), m=texture(uNoise,vec2(an*7.,vL.y*.02));
  N=normalize(N+vec3(n.r-.5,m.r-.4,m.a-.5)*1.1);
  float l=max(dot(N,uSunDir),0.);
  vec3 rock=mix(vec3(.30,.13,.08),vec3(.17,.19,.25),uBio)*(.6+.7*m.r);
  float line=mix(1.25,-.1,uBio); float sn=smoothstep(line,line+.22,vH+(m.r-.5)*.35+(N.y-.4)*.25);
  vec3 a=mix(vec3(.8),mix(rock,vec3(.82,.86,.95),sn),uFx[0]);
  vec3 c=a*(env(vec3(N.x,.6,N.z),6.)+uSunCol*l*.8);
  float f=mix(.68,.60,sat((length(vL.xz)-900.)/500.))+.25*(1.-sat(vL.y*.012)); f=mix(f,sat(f+.12),uBio);
  gl_FragColor=vec4(mix(c,fogColor(normalize(vec3(d.x,max(d.y,.01),d.z))),sat(f)),1.); }` });
  const m = new T.Mesh(g, mat); m.frustumCulled = false; scene.add(m);
  return m;
}
