import * as T from '../vendor/three.module.min.js';
import { COMMON } from './glsl.js';
import { CELL, TREE, hash, heightAt, biome, arid, cell, planted, isGone, noise, clamp, smooth } from './world.js';
import { share } from './models.js';
import { buildFlora, buildGrass } from './flora.js';
import { CUTS, makeCuts } from './cuts.js';

// Vegetação e pedras desenhadas em lote: cada forma de flora.js é enviada uma vez e repetida centenas de vezes, com versões leves ao longe.
const INST = `attribute float aVar; attribute vec3 color; attribute vec2 aUv; attribute vec3 aMat; uniform float uTime; uniform vec4 uHit; uniform vec3 uEye;
vec3 sway(vec3 p,mat4 im,float v){ float k=aMat.z*p.y*p.y*.0016; p.x+=sin(uTime*1.7+im[3].x+p.y*.4+v*6.)*k; p.z+=cos(uTime*1.3+im[3].z+v*3.)*k*.8;
  if(uHit.z>0.&&distance(im[3].xz,uHit.xy)<.05) p.xz+=vec2(sin(uTime*46.),cos(uTime*39.))*uHit.z*p.y*(.006+.004*aMat.z); // tremor da pancada
  return p*smoothstep(uEye.z,uEye.z*.86,distance(im[3].xz,uEye.xy)); }`;

export const FAR = 330;
export function makeProps(U, scene, shadowScene, atlas) {
  const uHit = { value: new T.Vector4() }, uEye = { value: new T.Vector3(0, 0, FAR) };
  const cuts = makeCuts(U, scene);
  const mk = (def, more) => new T.ShaderMaterial({
    side: T.DoubleSide, defines: { [def]: 1, ...more }, uniforms: { ...U, ...cuts.uni, uHit, uEye, uAtlas: { value: atlas } },
    vertexShader: INST + `varying vec3 vP,vN,vC,vM,vO; varying vec2 vT; varying float vVar;
void main(){ vec3 p=sway(position,instanceMatrix,aVar); vO=position; vC=color; vM=aMat; vT=aUv; vVar=aVar; vec4 l=instanceMatrix*vec4(p,1.); vP=l.xyz; vN=mat3(instanceMatrix)*normal; gl_Position=projectionMatrix*viewMatrix*l; }`,
    fragmentShader: COMMON + CUTS + /* glsl */`uniform sampler2D uAtlas; varying vec3 vP,vN,vC,vM,vO; varying vec2 vT; varying float vVar;
void main(){
  bool card=vT.x>-.5, bark=vT.x<-.99; vec4 lf=card?texture(uAtlas,vT):vec4(.5,.5,.5,1.); if(card){ float w=max(fwidth(vT.y)*512.,1.), al=lf.a*(1.+.22*log2(w)); if((al-.45)/max(fwidth(al),.02)+.5<ign(gl_FragCoord.xy)*.6+.2) discard; }
  #ifndef LITE
  float ct=9.; if(uCutN>0&&(bark||!card)&&vC.r<.99){ ct=cutAt(vP); if(ct<.97) discard; }
  #endif
  vec3 N=normalize(vN), V=normalize(cameraPosition-vP); if(!card&&dot(N,V)<0.) N=-N;
  float bio=bioAt(vP.xz), var=fract(vVar); vec3 a=vC; float ro=vM.x, me=0., tr=vM.z;
  vec4 n=texture(uNoise,vec2(vP.x+vP.y*.6,vP.z-vP.y*.7)*.23+var), n2=texture(uNoise,vec2(vP.x-vP.z,vP.y)*.7); float ao=vM.y;
  if(!card&&vM.z>.41&&vM.z<.6&&n2.a<.62-abs(dot(N,V))*(vM.z<.48?.5:.95)) discard; // copa ao longe: contorno de folha, não de bola
  if(vC.r>.99){ // pedra; as de carvão e de ferro mostram o veio
    vec3 bw=abs(vN); bw=bw*bw*bw; bw/=bw.x+bw.y+bw.z; float str=texture(uNoise,vec2(var,vP.y*.22+n.r*.1)).r;
    vec4 g=texture(uNoise,vP.zy*1.7+var)*bw.x+texture(uNoise,vP.xz*1.7+var)*bw.y+texture(uNoise,vP.xy*1.7+var)*bw.z, m=texture(uNoise,vP.zy*.42+var)*bw.x+texture(uNoise,vP.xz*.42+var)*bw.y+texture(uNoise,vP.xy*.42+var)*bw.z; float cr=smoothstep(0.,.5,m.b);
    a=mix(mix(vec3(.215,.150,.110),vec3(.385,.300,.225),str),mix(vec3(.10,.11,.13),vec3(.27,.28,.30),str),max(bio,vVar>=2.?.75:.25))*(.45+.55*g.a+.45*m.r)*mix(.5,1.,cr); ao*=mix(.65,1.,cr);
    float li=smoothstep(.60,.72,m.a*.6+m.r*.5)*smoothstep(-.1,.5,N.y)*(1.-bio); a=mix(a,vec3(.20,.215,.085)*(.6+.8*g.a),li*.7); ro=clamp(ro-.25*smoothstep(.6,.9,g.r)+li*.1,.4,1.); // líquen
    N=normalize(N+(vec3(g.r,m.r,g.a)-.5)*.85*uFx[1]);
    #ifndef LITE
    for(int i=0;i<4;i++){ if(uChip[i].w<=0.) continue; vec3 q=(vP-uChip[i].xyz)/uChip[i].w; float d=length(q); if(d>2.2) continue; float an=atan(q.y,q.x+q.z*.7), rf=texture(uNoise,q.xy*.21+q.z*.17+float(i)*.3).r; // lascado: pó claro no centro e rachaduras que correm para fora
      a=mix(a,vec3(.60,.57,.53)*(.65+.6*g.a),smoothstep(1.,.35,d+(rf-.5)*.9)*.8); float cr2=smoothstep(.10,.0,abs(sin(an*2.5+float(i)+rf*3.4))*d*.55)*smoothstep(2.1,.3,d); a*=1.-.78*cr2; ao*=1.-.5*cr2; }
    #endif
    if(vVar>=2.){ vec4 o=texture(uNoise,vec2(vO.x+vO.y*.7,vO.z-vO.y*.6)*.62+var); float s=smoothstep(.56,.64,o.a*.55+o.r*.45); if(vVar<3.){ a=mix(a,vec3(.012,.012,.015),s); ro=mix(ro,.3,s); } else { a=mix(a,vec3(.62,.26,.10)*(.7+.6*n2.a),s); ro=mix(ro,.38,s); me=s*.55; } }
  } else if(card||tr>.4){ a*=.65+.75*var; if(card){ a*=.38+1.15*lf.r; N=normalize(N+(normalize(cross(N,vec3(.01,1.,.02)))*(lf.g-.5)+vec3(0.,1.,0.)*(lf.b-.5))*1.3*uFx[1]); ro=mix(.72,.48,lf.r); ao*=.5+.6*lf.r; } if(vC.b<.07){ // outono: cada árvore tem o seu tom, do verde ao âmbar, ao cobre e ao vinho; umas folhas puxam para o vizinho
      float v=fract(var*7.31+n.r*.22); vec3 t=v<.30?vec3(.72,1.08,.70):v<.54?vec3(1.36,1.02,.55):v<.74?vec3(1.62,.78,.36):v<.84?vec3(1.55,.50,.30):vec3(.95,1.05,.62); a=mix(a,a*t,(1.-bio)*.92*uFx[0]); } a*=.7+.6*n2.r; if(vC.r<.4){ float sec=aridAt(vP.xz)*uFx[0]; a=mix(a,vec3(dot(a,vec3(.45,.5,.05)))*vec3(1.35,1.05,.55),sec*.8); } }
  #ifdef MEIO
  else if(bark){ vec2 bu=vec2((-vT.x-1.)*2.,vT.y*.34+var); float g=smoothstep(.35,1.2,texture(uNoise,bu).b*.55+texture(uNoise,bu*vec2(2.,.6)+.3).r*.6+n2.a*.35); a*=.34+.72*g; a=mix(a,a*vec3(.86,.95,1.05)+.006,n.r*.7); ao*=.62+.42*g; a=mix(a,vec3(.165,.165,.130)*(.4+.7*g),smoothstep(.64,.78,n2.r)*.4*g*(1.-bio)); } // a mesma casca, sem o relevo
  else a*=.55+.7*n2.a;
  #elif defined(LITE)
  else a*=.55+.7*n2.a;
  #else
  else if(bark){ // casca: placas altas separadas por sulcos fundos, com o relevo tirado da própria altura
    vec2 bu=vec2((-vT.x-1.)*2.,vT.y*.34+var); vec2 e=vec2(.012,0.); 
    #define BK(q) (texture(uNoise,(q)*vec2(1.,1.)).b*.55+texture(uNoise,(q)*vec2(2.,.6)+.3).r*.6+texture(uNoise,(q)*vec2(4.,2.4)).a*.35)
    float h=BK(bu), hx=BK(bu+e), hy=BK(bu+e.yx); vec3 tg=normalize(cross(vec3(0.,1.,0.),N)+1e-4); N=normalize(N+(tg*(hx-h)+vec3(0.,1.,0.)*(hy-h)*.45)*-5.*uFx[1]);
    float g=smoothstep(.35,1.2,h); a*=.34+.72*g; a=mix(a,a*vec3(.86,.95,1.05)+.006,n.r*.7); float fk=texture(uNoise,bu*vec2(3.,1.1)+.7).r; a=mix(a,vec3(.255,.120,.055)*(.35+.7*g),smoothstep(.62,.74,fk)*.6*g); a=mix(a,vec3(.165,.165,.130)*(.4+.7*g),smoothstep(.64,.78,n2.r)*.4*g*(1.-bio)); a*=.80+.4*texture(uNoise,bu*vec2(7.,5.)).a; /* lascas soltas cor de ferrugem e líquen claro */ ao*=.62+.42*g; ro=1.-.18*g; float mo=smoothstep(.55,.75,n.a*.5+n.r*.5+(1.-smoothstep(0.,1.3,vO.y))*.22)*(1.-bio); a=mix(a,vec3(.095,.125,.035)*(.6+g),mo*.4); // musgo no pé
    a*=mix(1.,.45+.55*smoothstep(1.,1.35,ct),step(ct,1.4)); // casca machucada na beira do corte
  } else if(vT.x<-.7) a*=.8+.4*n2.a; else { a*=.7+.5*n2.a+.2*n.r; float sp=step(.86,fract(vT.y*9.))*smoothstep(.72,.95,vM.y); a=mix(a,vec3(.72,.66,.48),sp*smoothstep(26.,6.,distance(cameraPosition,vP))*.6); } // topo cortado; cacto com espinhos nas quinas
  #endif
  float sn=(1.-cavern(vP))*smoothstep(.0,.35,bio*1.7-.35+(n.r-.5)*.6)*smoothstep(card?.35:.28,card?.75:.72,N.y+(n2.r-.5)*(card?.9:.5)+(var-.5)*.2);
  if(card&&vT.x<.334) sn*=smoothstep(.1,.5,vT.y+.12);
  a=mix(a,vec3(.84,.88,.95),sn*.92); ro=mix(ro,.75,sn); me*=1.-sn;
  a=mix(vec3(.80,.80,.79),a,uFx[0]);
  float sh=shadowAt(vP,N);
  vec3 c=lit(vP,N,V,a,ro,me,ao,sh*mix(1.,smoothstep(.1,.6,ao),uFx[3]*.5),max(tr,sn*.8)*uFx[0],mix(mix(a,vec3(.5,.3,.05),.35),vec3(.62,.8,1.)*a,sn));
  gl_FragColor=vec4(applyFog(c+popped(vP,a),vP),1.);
}` });
  const mat = mk('FOLHA'), matF = mk('LITE'), matM = mk('LITE', { MEIO: 1 }); // de perto e de longe: o de longe pula casca, brilho e sombra fina
  const dep = new T.ShaderMaterial({ side: T.DoubleSide, colorWrite: false, uniforms: { uTime: U.uTime, uHit, uEye, uAtlas: { value: atlas } }, vertexShader: INST + 'varying vec2 vT; void main(){ vT=aUv; gl_Position=projectionMatrix*viewMatrix*instanceMatrix*vec4(sway(position,instanceMatrix,aVar),1.); }', fragmentShader: 'uniform sampler2D uAtlas; varying vec2 vT; void main(){ if(vT.x>-.5&&texture2D(uAtlas,vT).a<.4) discard; gl_FragColor=vec4(1.); }' });
  const kinds = {}, e = new Float32Array(16); e[15] = 1;
  const def = (k, geo, cap, sc, m0) => { const g = share(geo), v = new T.InstancedBufferAttribute(new Float32Array(cap), 1); g.setAttribute('aVar', v); const m = new T.InstancedMesh(g, m0, cap); m.frustumCulled = false; m.count = 0; m.visible = false; sc.add(m); return (kinds[k] = { m, v, cap, n: 0 }); };
  const G = buildFlora();
  const cap = { pine: 60, pineM: 240, pineF: 1300, tree: 60, treeM: 240, treeF: 500, treeX: 1100, palm: 24, palmM: 60, palmF: 260, mata: 40, mataM: 150, mataF: 400, mataX: 900, moita: 60, moitaF: 420, rockX: 500, cactus: 30, cactusF: 160, rock: 70, rockF: 600, stump: 120 };
  const far = k => /[FX]$/.test(k); for (const k in G) def(k, G[k], cap[k], scene, far(k) ? matF : /M$/.test(k) ? matM : mat).m.renderOrder = far(k) ? 4 : /M$/.test(k) ? 2 : 1; // do perto para o longe: o que fica coberto nem é pintado
  for (const [k, g] of [['pine', 'pineF'], ['tree', 'treeF'], ['palm', 'palmF'], ['mata', 'mataF'], ['moita', 'moitaF'], ['cactus', 'cactusF'], ['rock', 'rockF']]) def('s_' + k, G[g], 260, shadowScene, dep); // sombra com a versão leve
  for (const k of ['pine', 'tree', 'palm', 'mata']) { def('d_' + k, G[k], 4, scene, mat); def('ds_' + k, G[k + 'F'], 4, shadowScene, dep); } // árvores caindo
  const push = (K, o) => { if (K.n >= K.cap) return; const c = Math.cos(o.r) * o.sc, s = Math.sin(o.r) * o.sc; e[0] = c; e[1] = 0; e[2] = -s; e[4] = 0; e[5] = o.sc * o.sy; e[6] = 0; e[8] = s; e[9] = 0; e[10] = c; e[12] = o.x; e[13] = o.y; e[14] = o.z; K.m.instanceMatrix.array.set(e, K.n * 16); K.v.array[K.n] = o.v; K.n++; };
  const send = K => { K.m.count = K.n; K.m.visible = K.n > 0; if (!K.n) return; for (const [a, k] of [[K.m.instanceMatrix, 16], [K.v, 1]]) { a.clearUpdateRanges(); a.addUpdateRange(0, K.n * k); a.needsUpdate = true; } };

  // 4. mapa de oclusão visto de cima
  const aoCap = 700, aoG = new T.InstancedBufferGeometry(); { const p = new T.PlaneGeometry(2, 2); aoG.index = p.index; aoG.attributes.position = p.attributes.position; }
  const aoA = new T.InstancedBufferAttribute(new Float32Array(aoCap * 4), 4); aoG.setAttribute('aI', aoA);
  const aoMesh = new T.Mesh(aoG, new T.ShaderMaterial({ depthTest: false, depthWrite: false, transparent: true, blending: T.CustomBlending, blendEquation: T.AddEquation, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcColorFactor, uniforms: { uAoWin: U.uAoWin }, vertexShader: 'attribute vec4 aI; uniform vec4 uAoWin; varying vec2 q; varying float a; void main(){ q=position.xy; a=aI.w; gl_Position=vec4((aI.xy+position.xy*aI.z)/uAoWin.zw*2.,0.,1.); }', fragmentShader: 'varying vec2 q; varying float a; void main(){ float d=1.-min(1.,length(q)); gl_FragColor=vec4(vec3(a*d*d*(3.-2.*d)),1.); }' })); aoMesh.frustumCulled = false;
  const aoRT = new T.WebGLRenderTarget(512, 512, { depthBuffer: false }), aoCam = new T.Camera(); U.uAoMap.value = aoRT.texture;

  // capim perto (lâmina curva de 4 partes), capim longe (2 partes) e mato de folha larga: três lotes, um só material
  const GG = buildGrass(), GCAP = { perto: 760, longe: 3000, mato: 420 }, GK = {}, uGR = { value: 24 }, uLeaf = [{ value: 0 }, { value: 1 }];
  const gmat = uL => new T.ShaderMaterial({ side: T.DoubleSide, uniforms: { ...U, uGR, uLeaf: uL }, vertexShader: '#define VERT\n' + COMMON + `uniform float uGR,uLeaf; attribute vec4 aH; attribute vec4 aP; attribute vec3 aQ; varying vec3 vC; varying vec2 vS;
void main(){ float r=aP.w*6.283, c=cos(r), s=sin(r), h=aH.x; mat2 R=mat2(c,s,-s,c); vec3 p=position; float d=distance(aP.xz,cameraPosition.xz), k=aQ.x*smoothstep(uGR,uGR*.7,d), v=fract(aH.w*7.3+aP.w*5.);
  vec2 sd=vec2(-sin(aH.z),cos(aH.z)); p.xz+=sd*aH.y*(1.-h)*d*.0011; // ao longe a lâmina engorda um tico: menos que um pixel vira serrilhado
  p.xz=R*p.xz; sd=R*sd; p*=vec3(1.1,.8+.45*v,1.1)*k; vec3 P=aP.xyz+p;
  float w=sin(uTime*2.1+P.x*.35+P.z*.22)+.5*sin(uTime*4.7+P.x*1.3+v*6.); P.xz+=vec2(.06,.036)*w*h*h*k; vec2 q=P.xz-cameraPosition.xz; float ql=length(q); P.xz+=q/max(ql,.05)*smoothstep(1.,.2,ql)*.28*h; // abre caminho para quem passa
  vec3 V=normalize(cameraPosition-P), N=normalize(vec3(c*.2,1.,s*.2)+vec3(sd.x,0.,sd.y)*aH.y*.75); float bio=bioAt(aP.xz), sec=aridAt(aP.xz);
  vec3 dry=mix(vec3(.37,.27,.10),vec3(.47,.36,.15),v), gre=mix(vec3(.085,.150,.030),vec3(.185,.235,.050),v), tip=mix(mix(dry,gre,aQ.y),mix(vec3(.10,.15,.045),vec3(.21,.20,.06),v),uLeaf*.8);
  vec3 a=mix(vec3(.105,.070,.032),tip,smoothstep(-.1,.75,h))*(.68+.5*aQ.z+.25*v); a=mix(a,a*vec3(1.25,1.,.62),step(.8,v)*h*.7); a=mix(a,vec3(.52,.40,.21)*(.6+.5*h),sec*.85);
  if(uLeaf>.5&&v>.52&&bio<.2){ vec3 fl=v<.64?vec3(.95,.62,.05):v<.76?vec3(.86,.16,.42):v<.88?vec3(.90,.88,.84):vec3(.42,.24,.88); a=mix(a,fl,smoothstep(.66,.8,h)*(1.-sec)); } // flores do campo
  a=mix(a,vec3(.82,.86,.93),bio*smoothstep(.35,.9,h)*.8); a=mix(vec3(.8),a,uFx[0]);
  float sh=shadow1(P); vC=applyFog(lit(P,N,V,a,.8,0.,mix(.22,1.,smoothstep(0.,.8,h)),sh*mix(.45,1.,smoothstep(0.,.6,h)),.7*h*uFx[0],a*vec3(1.1,.95,.5)),P); vS=vec2(aH.y*(1.-h*.5),uLeaf); gl_Position=projectionMatrix*viewMatrix*vec4(P,1.); }`,
    fragmentShader: 'varying vec3 vC; varying vec2 vS; void main(){ float e=abs(vS.x); vec3 c=vC*mix(1.1-.28*e,.82+.3*smoothstep(0.,.14,e)-.12*e,vS.y); gl_FragColor=vec4(c,1.); }' });
  const mg = [gmat(uLeaf[0]), gmat(uLeaf[1])]; for (const k in GG) { const g = GG[k], c = GCAP[k], A = new T.InstancedBufferAttribute(new Float32Array(c * 4), 4), Bq = new T.InstancedBufferAttribute(new Float32Array(c * 3), 3); g.setAttribute('aP', A); g.setAttribute('aQ', Bq); g.instanceCount = 0; const m = new T.Mesh(g, mg[k === 'mato' ? 1 : 0]); m.frustumCulled = false; m.renderOrder = 2; scene.add(m); GK[k] = { g, m, A, B: Bq, n: 0, cap: c }; }
  const tiles = new Map(), TS = 8; let dens = 1;
  function tile(a, b, blocked) {
    const k = a + ',' + b; let t = tiles.get(k); if (t) return t; const L = []; let q = 0; const R = () => hash(a * 3571 + q++, b * 8111 + 77);
    for (let i = 0; i < 84; i++) { const x = (a + R()) * TS, z = (b + R()) * TS, f = noise(x / 9 + 4, z / 9) * .6 + noise(x / 31, z / 31 + 8) * .55, sz = R(), g = R(), v = R(); if (f < .42 + R() * .17) continue; if (R() < biome(x, z) * .82 || R() < arid(x, z) * .93) continue; const y = heightAt(x, z); if (y < .5) continue; if (blocked(x, z)) continue; L.push([x, y, z, v, (.6 + sz * .75) * (.75 + f * .5), clamp(smooth(6.5, 1.2, y) * .8 + (g - .5) * .5, 0, 1), v, hash(a * 91 + i, b * 57 + 3) < .13 ? 1 : 0]); }
    tiles.set(k, L); if (tiles.size > 260) for (const c of tiles.keys()) { tiles.delete(c); if (tiles.size < 200) break; } return L;
  }

  let hidden = new Set();
  return {
    mat, cuts, simple: Object.values(GK).map(k => k.m), uHit, uEye, falling: [], drawn: 0,
    quality(q) { dens = q.dens; uGR.value = q.grass; tiles.clear(); },
    clearGrass() { tiles.clear(); }, hide(o) { hidden.add(o); }, reset() { tiles.clear(); hidden = new Set(); cuts.reset(); },
    // refaz as listas quando a pessoa anda ou vira; fora do campo de visão nada é enviado, menos quem faz sombra
    // extra: pedras de dentro da mina; deep: lá no fundo, o que está do lado de fora nem é montado
    fill(x, z, dx, dz, renderer, blocked, extra = [], deep = false) {
      for (const k in kinds) if (k[0] !== 'd') kinds[k].n = 0; let na = 0; U.uAoWin.value.set(x + dx * 60, z + dz * 60, 200, 200); const ax = x + dx * 60, az = z + dz * 60, cos = .42, fx = x + dx * 26, fz = z + dz * 26;
      const near = [], one = o => {
        const ox = o.x - x, oz = o.z - z, d = Math.hypot(ox, oz); if (d > FAR || hidden.has(o) || (o.t === 'moita' && d > 95)) return; const cut = isGone(o), f = ox * dx + oz * dz, seen = d < 9 || f > d * cos, tr = TREE[o.t] === 1;
        if (cut) { if (tr && seen && d < 70) push(kinds.stump, { ...o, sy: 1, y: o.y + .04 }); return; }
        if (seen) near.push([d, kinds[tr ? (d < 20 ? o.t : d < 78 ? o.t + 'M' : d > 140 && (o.t === 'tree' || o.t === 'mata') ? o.t + 'X' : o.t + 'F') : d < 30 ? o.t : o.t === 'rock' && d > 80 ? 'rockX' : o.t + 'F'], o]);
        if (o.cave) return; if (Math.hypot(o.x - fx, o.z - fz) < 62) push(kinds['s_' + o.t], o);
        if (na < aoCap && Math.abs(o.x - ax) < 108 && Math.abs(o.z - az) < 108) aoA.array.set([o.x - ax, o.z - az, (tr ? 3.1 : o.t === 'rock' ? 1.9 : 1) * o.sc * 1.2, .85], na++ * 4);
      };
      const R = Math.ceil(FAR / CELL), cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
      for (const o of extra) if (o.t === 'rock') one(o);
      if (!deep) for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) { const mx = (cx + a + .5) * CELL - x, mz = (cz + b + .5) * CELL - z, d = Math.hypot(mx, mz); if (d > FAR + 23) continue; if (d > 110 && mx * dx + mz * dz < d * cos - 24) continue; for (const o of cell(cx + a, cz + b)) one(o); }
      if (!deep) for (const o of planted()) one(o);
      near.sort((p, q) => p[0] - q[0]); for (const [, K, o] of near) push(K, o);
      for (const k in kinds) if (k[0] !== 'd') send(kinds[k]);
      for (const k in GK) GK[k].n = 0; const gr = uGR.value;
      if (!deep) for (let a = Math.floor((x - gr) / TS); a <= Math.floor((x + gr) / TS); a++) for (let b = Math.floor((z - gr) / TS); b <= Math.floor((z + gr) / TS); b++) { const L = tile(a, b, blocked), m = Math.round(L.length * dens); for (let i = 0; i < m; i++) { const t = L[i], ox = t[0] - x, oz = t[2] - z, d = Math.hypot(ox, oz); if (d > gr || (d > 4 && ox * dx + oz * dz < d * cos - .5)) continue; const K = t[7] ? GK.mato : d < 9 && GK.perto.n < GK.perto.cap ? GK.perto : GK.longe; if (K.n >= K.cap) continue; K.A.array.set([t[0], t[1], t[2], t[3]], K.n * 4); K.B.array.set([t[4], t[5], t[6]], K.n * 3); K.n++; } }
      for (const k in GK) { const K = GK[k]; K.g.instanceCount = K.n; K.m.visible = K.n > 0; for (const [a, w] of [[K.A, 4], [K.B, 3]]) { a.clearUpdateRanges(); a.addUpdateRange(0, K.n * w); a.needsUpdate = true; } }
      aoG.instanceCount = na; aoA.needsUpdate = true; renderer.setRenderTarget(aoRT); renderer.setClearColor(0, 1); renderer.clear(); if (na) renderer.render(aoMesh, aoCam); renderer.setRenderTarget(null);
    },
    // árvores tombando: lista de { o, m } com a matriz já inclinada
    drawFalling(list) { for (const k of ['pine', 'tree', 'palm', 'mata']) { const A = kinds['d_' + k], B = kinds['ds_' + k]; A.n = B.n = 0; for (const f of list) if (f.o.t === k && A.n < 4) { f.m.toArray(A.m.instanceMatrix.array, A.n * 16); f.m.toArray(B.m.instanceMatrix.array, A.n * 16); A.v.array[A.n] = B.v.array[A.n] = f.o.v; A.n++; B.n++; } send(A); send(B); } },
  };
}
