import * as T from '../vendor/three.module.min.js';
import { COMMON } from './glsl.js';
import { heightAt, editAt, noise, sites, toWorld } from './world.js';

const VERT = /* glsl */`
attribute float aDig; varying vec3 vP,vN; varying float vD;
void main(){ vec4 w=modelMatrix*vec4(position,1.); vP=w.xyz; vN=normal; vD=aDig; gl_Position=projectionMatrix*viewMatrix*w; }`;

const FRAG = COMMON + /* glsl */`
uniform sampler2D uAoMap; uniform vec4 uAoWin; uniform float uReflect; uniform sampler2D uGrav; uniform float uPar; varying vec3 vP,vN; varying float vD;
#ifdef BOCA
void mouth(){ if(uMine.w<1.5) return; vec2 d=vP.xz-uMine.xy; vec2 l=vec2(d.x*uMineR.x-d.y*uMineR.y,d.x*uMineR.y+d.y*uMineR.x); float y=vP.y-uMine.z; if(l.y>(y<.3?-31.9:-33.)&&l.y<-26.&&length(vec2(l.x,(y-1.24)*.92))<1.58) discard; } // boca da mina
#endif
float gr0(float y){ return .10*smoothstep(3.,9.,y); }
void main(){
  #ifdef BOCA
  mouth();
  #endif
  vec3 V=cameraPosition-vP; float dist=length(V); V/=dist; vec2 w=vP.xz;
  float bio=bioAt(w), sec=aridAt(w);
  vec4 n0=texture(uNoise,w*.0117), n1=texture(uNoise,w*.053+.31), n2=texture(uNoise,w*.29);
  vec3 N0=normalize(vN); float slope=1.-N0.y;
  float shore=1.-smoothstep(.1,1.1,vP.y+(n1.r-.5)*.5), dug=smoothstep(.06,.4,abs(vD)+(n1.a-.5)*.12);
  // onde a neve já pousou: começa em manchas, some nas paredes e no que foi cavado
  float cover=bio*1.75-.32+(n0.r-.5)*.75+(n1.r-.5)*.5-slope*1.15*(1.2-bio*.7)-dug*2.-1.2*smoothstep(.22,0.,bio);
  float sn=smoothstep(.12,.42,cover);

  // TERRA em camadas: poeira clara, terra seca, cascalho, terra úmida e musgo. Quem decide a mistura é o relevo, a água e a altura de cada grão
  vec2 g0=w; float near0=smoothstep(22.,9.,dist)*uFx[1]*(1.-sn);
  float gm=smoothstep(.56,.76,n1.a*.42+n0.r*.38+n1.r*.30+slope*.7-gr0(vP.y))*(1.-dug*.6);
  if(near0*uPar>.01&&uReflect<.5){ // paralaxe: o olho vê o grão da frente cobrir o de trás
    vec2 k=V.xz/max(V.y,.34)*near0*mix(.030,.062,gm); for(int i=0;i<2;i++){ vec4 q=texture(uGrav,g0*.74); float hh=mix(q.a,q.b,gm); g0=w-k*(.72-hh)*(i==0?.7:1.); }
  }
  vec4 gt=texture(uGrav,g0*.74), gf=texture(uGrav,g0*.17+.37); float hD=gt.a, hG=gt.b;
  float gk=smoothstep(.0,.3,gm*1.0-(1.-hG)*.92); // o cascalho aflora primeiro nas pedras mais altas
  float lit0=0., lv2=0.; vec2 lvN=vec2(0.);
  vec3 e1=vec3(.31,.135,.068), e2=vec3(.43,.235,.125), e3=vec3(.175,.075,.042);
  vec3 earth=mix(e3,e1,smoothstep(.1,.6,n0.r)); earth=mix(earth,e2,smoothstep(.45,.95,n1.r)*.75);
  earth*=(.62+.42*n2.a)*mix(.55,1.18,smoothstep(.18,.78,hD));
  float dust=smoothstep(.52,.78,n0.a*.5+n1.r*.55)*(1.-gm)*(1.-dug); earth=mix(earth,vec3(.47,.305,.185)*(.86+.2*n2.r),dust*.6*smoothstep(.75,.3,hD));
  if(sec>.01){ // sertão: areia clara, ondas de vento e barro rachado nas baixadas
    float rp=sin(w.x*3.1+w.y*1.3+n1.r*9.)*.5+.5, ck=1.-smoothstep(.0,.16,texture(uNoise,w*.19).b); vec3 sd=mix(vec3(.60,.405,.225),vec3(.70,.52,.32),n1.r)*(.80+.22*n2.a)*(.93+.10*rp); sd=mix(sd,sd*vec3(.42,.36,.32),ck*smoothstep(.5,.72,n0.a)*(1.-slope*2.)); earth=mix(earth,sd,sec*.88*(1.-dug)); }
  float strat=smoothstep(.26,.5,slope);
  if(strat>.01){ float band=texture(uNoise,vec2(.07,vP.y*.034+n0.r*.05)).r;
    earth=mix(earth,mix(vec3(.25,.085,.045),vec3(.56,.32,.19),band)*(.65+.5*n1.a),strat); }
  vec3 tone=mix(vec3(.27,.215,.175),mix(vec3(.40,.27,.18),vec3(.20,.195,.20),step(.5,gf.a)),smoothstep(.3,.7,texture(uNoise,floor(g0*9.)*.137).r));
  earth=mix(earth,tone*mix(earth*2.6,vec3(1.),.55)*(.35+.85*hG),gk*(1.-strat*.6));
  // capim baixo e musgo: verde e fofo perto da água e na sombra, palha no seco
  float gr=(1.-sec*.95)*smoothstep(.33,.56,n0.r*.55+n1.r*.5)*(1.-strat)*(1.-dug)*(1.-gk*.8)*smoothstep(.5,1.4,vP.y);
  float hum=smoothstep(4.2,.9,vP.y+(n1.r-.5)*4.); vec3 gc=mix(vec3(.235,.225,.070),vec3(.105,.175,.040),max(hum,n0.a*.7))*(.42+.8*n2.r)*mix(.6,1.15,hD);
  earth=mix(earth,gc,gr*.78);
  if(bio<.5&&sec<.9&&uReflect<.5){ // folhas caídas: cada uma com giro, tom e nervura; debaixo das árvores o chão some
    vec2 aw=(w-uAoWin.xy)/uAoWin.zw+.5; float shd=textureLod(uAoMap,aw,0.).r*step(max(abs(aw.x-.5),abs(aw.y-.5)),.49), dens=(.10+.95*smoothstep(.02,.5,shd))*(1.-sec)*(1.-strat)*(1.-dug)*smoothstep(.45,.9,vP.y)*(1.-bio*2.);
    vec3 lt=mix(vec3(.30,.135,.040),vec3(.42,.235,.065),n1.r)*(.5+.75*n2.r); earth=mix(earth,lt,dens*.5*smoothstep(.25,.6,n2.a+n1.r*.4)); lit0=dens;
    if(dist<17.) for(int k=0;k<2;k++){ vec2 g=w*(k==0?7.5:11.)+float(k)*3.7, i=floor(g); float r=fract(sin(dot(i,vec2(127.1,311.7)))*43758.5453), r2=fract(r*57.3); if(r2>dens*.95) continue; float an=r*6.283; vec2 u=mat2(cos(an),-sin(an),sin(an),cos(an))*(fract(g)-.5-(vec2(r2,fract(r*91.7))-.5)*.3); float e=length(vec2(u.x*1.05,u.y*(1.7+.8*u.x)))-.30; float m=smoothstep(.03,-.03,e)*smoothstep(17.,9.,dist);
      vec3 lc=r<.3?vec3(.52,.27,.055):r<.6?vec3(.45,.14,.035):r<.85?vec3(.34,.20,.07):vec3(.40,.34,.07); lc*=.65+.5*fract(r*13.)-.35*smoothstep(.03,.0,abs(u.y))+.25*(u.x+.3); earth=mix(earth,lc,m); hD=mix(hD,.85,m); lv2=max(lv2,m); lvN=mix(lvN,vec2(cos(an),sin(an))*(u.y>0.?.5:-.5),m); }
  }
  float mo=smoothstep(.60,.82,hum*.55+n1.a*.42+n2.r*.12)*(1.-dug)*(1.-strat)*(1.-sec)*smoothstep(.35,.9,vP.y); earth=mix(earth,vec3(.085,.115,.028)*(.55+.9*hD),mo*.75);
  earth=mix(earth,vec3(.135,.062,.036)*(.5+.9*hD),dug*.85);
  float wet=shore*(1.-sn); earth*=1.-.6*max(wet,hum*.35*(1.-gr));
  float ro=mix(mix(.95,.70,gk),.2,smoothstep(.45,1.,wet)); ro=mix(ro,.6,hum*.4*(1.-gr));
  float cav=mix(1.,mix(mix(.62,1.,smoothstep(.15,.6,hD)),mix(.38,1.,smoothstep(.05,.5,hG)),gk),smoothstep(60.,15.,dist));
  // chuva: a terra escurece e a água para nas partes baixas
  float pud=0.; if(uWet>.01){ float dr=uWet*(1.-sn); pud=dr*smoothstep(.50,.40,n0.r*.45+n1.r*.35+hD*.22)*smoothstep(.09,.03,slope)*(1.-gr*.6); earth*=1.-.42*dr; ro=mix(ro,.5,dr*.6); earth=mix(earth,earth*.45,pud); ro=mix(ro,.05,pud); }
  // NEVE
  float dune=texture(uNoise,vec2(w.x*.021+n0.r*.2,w.y*.0055)).r; vec3 snow=mix(vec3(.55,.64,.80),vec3(.80,.84,.90),smoothstep(.25,.68,dune*.6+n1.r*.45))*(.93+.1*n2.r); // o vento deixa a neve em faixas: crista clara, vale azulado
  vec3 alb=mix(earth,snow,sn); ro=mix(ro,.68,sn);

  // 2. relevo: mapa de normais
  vec3 N=N0; float near=smoothstep(260.,20.,dist);
  if(uReflect<.5){
    vec4 a=texture(uNorm,w*.043)*2.-1., b=dist<110.?texture(uNorm,g0*.21+.4)*2.-1.:vec4(0.);
    vec2 nn=mix(mix(a.xy*.34+b.xy*.62,a.xy*.25+(gt.xy*2.-1.)*1.15,gk)*(1.-.6*wet)*(1.-.35*mo),a.zw*.62+b.zw*.34,sn)*(.35+.65*near)*uFx[1];
    nn=mix(nn,lvN,lv2*.8*uFx[1]*(1.-sn)); N=normalize(N0+vec3(-nn.x,0.,-nn.y)*(1.-pud*.93)); N=normalize(mix(N,vec3(0.,1.,0.),pud*.8));
  }
  // 1. sem ruído, tudo é papel branco
  alb=mix(vec3(.80,.80,.79),alb,uFx[0]); ro=mix(.9,ro,uFx[0]);
  // 4. oclusão: copas e pedras num mapa visto de cima
  vec2 au2=(w-uAoWin.xy)/uAoWin.zw+.5; vec2 ed=smoothstep(.5,.46,abs(au2-.5));
  float ao=mix(cav,1.,sn)*(1.-textureLod(uAoMap,au2,0.).r*.88*ed.x*ed.y); ao*=1.-.45*smoothstep(0.,-2.5,vD);
  float sh=uReflect>.5?1.:shadowAt(vP,N0);
  vec3 col=lit(vP,N,V,alb,ro,0.,ao,sh*mix(1.,smoothstep(.3,.85,mix(cav,1.,sn)),uFx[3]*.55),mix(.05+.3*mo,.95,sn)*uFx[0],mix(mix(vec3(.6,.25,.1),vec3(.7,.9,.3),mo),vec3(.62,.80,1.),sn)*alb);
  if(sn>.4&&dist<32.&&uReflect<.5){ // cristais de neve que piscam no sol
    vec2 c=floor(w*26.); float r=fract(sin(dot(c,vec2(12.9898,78.233)))*43758.5453);
    col+=step(.986,r)*pow(.5+.5*sin(r*900.+dot(V,vec3(60.,40.,50.))),12.)*uSunCol*(sh*.55+.05)*smoothstep(32.,8.,dist)*uFx[7];
  }
  gl_FragColor=vec4(applyFog(col,vP),1.);
}`;

// Malha em árvore: quadrados de 32 m com 1 m de detalhe perto, até 256 m com 8 m de detalhe longe.
// Cada quadrado novo é calculado algumas linhas por quadro, e o antigo só sai de cena quando o novo está pronto.
const N = 32, ROOT = 256, FARR = 880;
export function makeTerrain(U, scene) {
  const mat = new T.ShaderMaterial({ uniforms: U, vertexShader: VERT, fragmentShader: FRAG }), matB = new T.ShaderMaterial({ defines: { BOCA: 1 }, uniforms: U, vertexShader: VERT, fragmentShader: FRAG }); // só o quadrado que tem a boca de uma mina paga pelo recorte
  const n1 = N + 1, idx = [], edge = []; // edge: contorno, para a saia que esconde frestas
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) { const a = i * n1 + j, b = a + 1, c = a + n1, d = c + 1; if ((i + j) & 1) idx.push(a, c, b, b, c, d); else idx.push(a, c, d, a, d, b); }
  for (let j = 0; j < N; j++) edge.push(j); for (let i = 0; i < N; i++) edge.push(i * n1 + N); for (let j = N; j > 0; j--) edge.push(N * n1 + j); for (let i = N; i > 0; i--) edge.push(i * n1);
  const E = edge.length, nv = n1 * n1 + E; edge.forEach((a, k) => { const b = edge[(k + 1) % E], c = n1 * n1 + k, d = n1 * n1 + (k + 1) % E; idx.push(a, b, c, b, d, c); });
  const index = new T.BufferAttribute(new Uint16Array(idx), 1), free = [], nodes = new Map(); let tick = 0, job = null, wants = [];
  const grab = () => { if (free.length) return free.pop(); const g = new T.BufferGeometry(); g.setIndex(index); g.setAttribute('position', new T.BufferAttribute(new Float32Array(nv * 3), 3)); g.setAttribute('normal', new T.BufferAttribute(new Float32Array(nv * 3), 3)); g.setAttribute('aDig', new T.BufferAttribute(new Float32Array(nv), 1)); g.boundingSphere = new T.Sphere(); const m = new T.Mesh(g, mat); m.visible = false; m.matrixAutoUpdate = false; m.renderOrder = 3; scene.add(m); return m; };
  const node = (x, z, sz) => { const k = sz + ':' + x + ':' + z; let n = nodes.get(k); if (!n) nodes.set(k, n = { k, x, z, sz, m: null, min: 0, use: 0 }); n.use = tick; return n; };
  const W = N + 3, H = new Float32Array(W * W);
  function rows(j, n) { const st = j.n.sz / N; for (; n > 0 && j.i < W; n--, j.i++) for (let q = 0; q < W; q++) H[j.i * W + q] = heightAt(j.n.x + (q - 1) * st, j.n.z + (j.i - 1) * st); return j.i >= W; }
  function finish(n) {
    const st = n.sz / N, m = n.m || grab(), g = m.geometry, p = g.attributes.position.array, q = g.attributes.normal.array, d = g.attributes.aDig.array; let lo = 1e9, hi = -1e9;
    for (let i = 0; i < n1; i++) for (let j = 0; j < n1; j++) {
      const c = (i + 1) * W + j + 1, k = i * n1 + j, h = H[c]; lo = Math.min(lo, h); hi = Math.max(hi, h); p[k * 3] = j * st; p[k * 3 + 1] = h; p[k * 3 + 2] = i * st;
      const dx = (H[c + 1] - H[c - 1]) / (2 * st), dz = (H[c + W] - H[c - W]) / (2 * st), l = 1 / Math.hypot(dx, 1, dz); q[k * 3] = -dx * l; q[k * 3 + 1] = l; q[k * 3 + 2] = -dz * l; d[k] = n.sz < 100 ? editAt(n.x + j * st, n.z + i * st) : 0;
    }
    const drop = st * 1.6 + .3; for (let e = 0; e < E; e++) { const a = edge[e] * 3, b = (n1 * n1 + e) * 3; for (let c = 0; c < 3; c++) { p[b + c] = p[a + c]; q[b + c] = q[a + c]; } p[b + 1] -= drop; d[n1 * n1 + e] = d[edge[e]]; }
    for (const a of ['position', 'normal', 'aDig']) g.attributes[a].needsUpdate = true;
    g.boundingSphere.center.set(n.sz / 2, (lo + hi) / 2, n.sz / 2); g.boundingSphere.radius = Math.hypot(n.sz * .708, (hi - lo) / 2 + drop); m.matrix.makeTranslation(n.x, 0, n.z); m.matrixWorldNeedsUpdate = true; n.m = m; n.min = lo; m.material = n.sz <= 64 && sites(n.x + n.sz / 2, n.z + n.sz / 2, n.sz + 40).some(s => { if (s.t !== 'mina') return false; const [x, z] = toWorld(s, 0, -29.5); return x > n.x - 4 && x < n.x + n.sz + 4 && z > n.z - 4 && z < n.z + n.sz + 4; }) ? matB : mat;
  }
  const dist = (n, x, z) => Math.hypot(Math.max(n.x - x, 0, x - n.x - n.sz), Math.max(n.z - z, 0, z - n.z - n.sz));
  function visit(n, x, z, out) { // devolve se cobriu a área
    const d = dist(n, x, z); n.use = tick;
    if (n.sz > 32 && d < n.sz * 1.15) {
      const h = n.sz / 2, kids = [node(n.x, n.z, h), node(n.x + h, n.z, h), node(n.x, n.z + h, h), node(n.x + h, n.z + h, h)];
      if (kids.every(k => k.m)) { for (const k of kids) visit(k, x, z, out); return; }
      for (const k of kids) if (!k.m) wants.push([dist(k, x, z) - k.sz * .1, k]);
    }
    if (n.m) out.push(n); else wants.push([d - 500, n]);
  }
  const shown = [], fr = new T.Frustum(), fm = new T.Matrix4(), ws = new T.Sphere(); let lake = 1e9;
  function select(x, z) {
    tick++; wants = []; for (const n of shown) if (n.m) n.m.visible = false; shown.length = 0;
    for (let a = Math.floor((x - FARR) / ROOT); a <= Math.floor((x + FARR) / ROOT); a++) for (let b = Math.floor((z - FARR) / ROOT); b <= Math.floor((z + FARR) / ROOT); b++) { const n = node(a * ROOT, b * ROOT, ROOT); if (dist(n, x, z) < FARR) visit(n, x, z, shown); }
    lake = 1e9; for (const n of shown) { n.m.visible = true; if (n.min < 0) lake = Math.min(lake, dist(n, x, z)); }
    if (nodes.size > 420) for (const [k, n] of nodes) if (n.use < tick - 200 && n !== job?.n) { if (n.m) { n.m.visible = false; free.push(n.m); } nodes.delete(k); }
    wants.sort((a, b) => b[0] - a[0]);
  }
  let lx = 1e9, lz = 1e9, dirty = true;
  return {
    mat, get lake() { return lake; }, // há água à frente? só então o reflexo é desenhado
    wet(cam) { fr.setFromProjectionMatrix(fm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)); return shown.some(n => { if (n.min > -.06 || dist(n, cam.position.x, cam.position.z) > 130) return false; const b = n.m.geometry.boundingSphere; ws.center.set(b.center.x + n.x, b.center.y, b.center.z + n.z); ws.radius = b.radius; return fr.intersectsSphere(ws); }); }, get busy() { return !!(job || wants.length); }, get count() { return shown.length; },
    reset() { for (const n of nodes.values()) if (n.m) { n.m.visible = false; free.push(n.m); } nodes.clear(); shown.length = 0; job = null; dirty = true; },
    update(x, z, all) {
      if (all) { for (let i = 0; i < 12; i++) { select(x, z); if (!wants.length) break; job = null; for (const [, n] of wants) { const j = { n, i: 0 }; rows(j, W); finish(n); } } lx = x; lz = z; dirty = false; return; }
      if (dirty || Math.hypot(x - lx, z - lz) > 5) { select(x, z); lx = x; lz = z; dirty = false; }
      if (!job && wants.length) { const n = wants.pop()[1]; if (!n.m) job = { n, i: 0 }; }
      if (job && rows(job, 9)) { finish(job.n); job = null; dirty = true; }
    },
    touch(x, z, r) { for (const n of nodes.values()) if (n.m && x + r > n.x - 1 && x - r < n.x + n.sz + 1 && z + r > n.z - 1 && z - r < n.z + n.sz + 1) { if (n.sz <= 64) { const j = { n, i: 0 }; rows(j, W); finish(n); if (job) job.i = 0; } } },
  };
}

// 7. Reflexo planar: o lago é um plano que mostra o mundo desenhado de novo, de cabeça para baixo
export function makeWater(U, scene) {
  const g = new T.PlaneGeometry(1900, 1900, 1, 1).rotateX(-Math.PI / 2);
  const mat = new T.ShaderMaterial({
    uniforms: U, vertexShader: `uniform mat4 uMirror; varying vec3 vP; varying vec4 vR; void main(){ vec4 w=modelMatrix*vec4(position,1.); vP=w.xyz; vR=uMirror*w; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: COMMON + /* glsl */`
uniform sampler2D uRefl; uniform float uPlanar; varying vec3 vP; varying vec4 vR;
void main(){
  vec3 V=cameraPosition-vP; float dist=length(V); V/=dist; vec2 w=vP.xz;
  float fr=smoothstep(.2,.42,bioAt(w));
  vec4 n0=texture(uNoise,w*.0093), n1=texture(uNoise,w*.045), c1=texture(uNoise,w*.028+.2), c2=texture(uNoise,w*.093+.6);
  float t=uTime;
  vec2 wv=(texture(uNorm,w*.045+vec2(t*.011,t*.017)).ba+texture(uNorm,w*.11-vec2(t*.021,t*.009)).ba-1.)*.13;
  // gelo: rachaduras em duas escalas, manchas foscas e neve soprada
  float cr=max(smoothstep(.55,.0,c1.b),smoothstep(.5,.0,c2.b)*.55);
  float frost=smoothstep(.5,.78,n0.r*.7+n1.r*.4);
  float dust=smoothstep(.62,.84,n0.r*.55+n1.r*.55);
  float ro=mix(.03,.10+frost*.34+cr*.2,fr);
  vec2 dis=mix(wv*(1.-.4*sat(dist/200.)),(texture(uNorm,w*.06).ba-.5)*.06,fr);
  dis*=uFx[1];
  vec3 N=normalize(vec3(-dis.x,1.,-dis.y));
  float nv=max(dot(N,V),0.); float F=mix(.03,.06,fr)+.95*pow(1.-nv,mix(4.6,4.,fr));
  vec2 ruv=vR.xy/vR.w+dis*vec2(.55,.9)*mix(1.,.5,fr);
  vec3 R=reflect(-V,N); R.y=abs(R.y);
  vec3 refl=uPlanar<.5?env(R,1.5+ro*3.):textureLod(uRefl,ruv,ro*uFx[2]*7.).rgb;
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
  col=mix(col,sc,sat(dust*fr*.9)*uFx[0]);
  for(int i=0;i<4;i++){ if(uLamp[i].w<=0.) break; vec3 g=uLamp[i].xyz-vP; float d2=dot(g,g); col+=vec3(1.,.5,.19)*uLamp[i].w*(.06+.3*fr)/(1.+d2*.22)*smoothstep(196.,20.,d2); }
  gl_FragColor=vec4(applyFog(col,vP),1.);
}` });
  const m = new T.Mesh(g, mat); m.frustumCulled = false; m.visible = false; m.renderOrder = 3.5; scene.add(m);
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
  const m = new T.Mesh(g, mat); m.frustumCulled = false; m.renderOrder = 3.6; scene.add(m);
  return m;
}
