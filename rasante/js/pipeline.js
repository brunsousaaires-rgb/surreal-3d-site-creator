import * as T from '../vendor/three.module.min.js';
import { COMMON, SKY } from './glsl.js';

// Ordem de cada quadro: rastro → céu HDR → sombras → reflexo do lago → cena → luz volumétrica e oclusão → brilho → final
const FS = 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,1.,1.); }';

export function makePipeline(renderer, U, scene, shadowScene, opts) {
  const gl = renderer.getContext();
  const hdr = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
  const TYPE = hdr ? T.HalfFloatType : T.UnsignedByteType;
  const cam0 = new T.Camera(), tri = new T.PlaneGeometry(2, 2);
  const mats = [];
  const pass = (frag, uniforms, extra = {}) => { const m = new T.Mesh(tri, new T.ShaderMaterial({ vertexShader: FS, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, ...extra })); m.frustumCulled = false; mats.push(m.material); return m; };
  const draw = (mesh, rt) => { renderer.setRenderTarget(rt); renderer.render(mesh, cam0); };
  const rt = (w, h, o = {}) => new T.WebGLRenderTarget(Math.max(1, w | 0), Math.max(1, h | 0), { type: TYPE, depthBuffer: false, minFilter: T.LinearFilter, magFilter: T.LinearFilter, ...o });

  // céu
  const envRT = rt(512, 256, { generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter, wrapS: T.RepeatWrapping });
  const envPass = pass(COMMON + SKY + 'varying vec2 vUv; void main(){ float a=(vUv.x-.5)*6.2831853, b=(vUv.y-.5)*3.14159265; gl_FragColor=vec4(min(skyColor(vec3(cos(b)*cos(a),sin(b),cos(b)*sin(a)),false),vec3(40.)),1.); }', U);
  // o céu é refeito em fatias, uma por quadro; só a última gera as versões borradas
  let slice = 0, envWait = 0, lastSky = '';
  function drawEnv(all) {
    const n = all ? 1 : 8, w = envRT.width / n; envRT.texture.generateMipmaps = all || slice === n - 1; envRT.scissorTest = !all; envRT.scissor.set(all ? 0 : slice * w, 0, w, envRT.height);
    renderer.autoClear = false; draw(envPass, envRT); renderer.autoClear = true; U.uEnv.value = envRT.texture; slice = all ? 0 : (slice + 1) % n; if (!slice) envWait = 0;
  }
  const sky = new T.Mesh(tri, new T.ShaderMaterial({ uniforms: U, depthWrite: false, vertexShader: 'varying vec3 vD; void main(){ vec4 v=inverse(projectionMatrix)*vec4(position.xy,1.,1.); vec3 d=v.xyz/v.w; if(d.z>0.) d=-d; vD=transpose(mat3(viewMatrix))*d; gl_Position=vec4(position.xy,1.,1.); }', fragmentShader: COMMON + SKY + 'varying vec3 vD; void main(){ vec3 d=normalize(vD); vec3 c=skyColor(d,true); c=mix(c,fogColor(d),exp(-max(d.y,0.)*mix(17.,9.,uBio))*mix(.8,.92,uBio)*step(-.02,d.y)+step(d.y,-.02)); gl_FragColor=vec4(min(c,vec3(60.)),1.); }' }));
  sky.frustumCulled = false; sky.renderOrder = 2; scene.add(sky);

  // rastro dos propulsores (altura escavada), repetido a cada 80 m
  const TR = 80, trailRT = rt(opts.lite ? 768 : 1024, opts.lite ? 768 : 1024, { type: T.UnsignedByteType, wrapS: T.RepeatWrapping, wrapT: T.RepeatWrapping });
  U.uTrail.value = trailRT.texture;
  const MAXQ = 64, tg = new T.BufferGeometry(), tp = new T.BufferAttribute(new Float32Array(MAXQ * 12), 3), ta = new T.BufferAttribute(new Float32Array(MAXQ * 16), 4), ti = [];
  for (let i = 0; i < MAXQ; i++) ti.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 1, i * 4 + 3, i * 4 + 2);
  tg.setIndex(ti); tg.setAttribute('position', tp); tg.setAttribute('aT', ta);
  const tm = (o) => new T.ShaderMaterial({ depthTest: false, depthWrite: false, side: T.DoubleSide, uniforms: { uNoise: U.uNoise }, vertexShader: 'attribute vec4 aT; varying vec4 vT; void main(){ vT=aT; gl_Position=vec4(position,1.); }', ...o });
  const stamp = new T.Mesh(tg, tm({ transparent: true, blending: T.CustomBlending, blendEquation: T.MaxEquation, blendSrc: T.OneFactor, blendDst: T.OneFactor, fragmentShader: 'uniform sampler2D uNoise; varying vec4 vT; void main(){ float n=texture2D(uNoise,vT.zw*.12).r, m=texture2D(uNoise,vT.zw*.5).a; float l=abs(vT.x)+(n-.5)*.16; float k=smoothstep(.0,.25,vT.y)*vT.y; float t=exp(-pow((l-.80)/.23,2.)*1.1), c=exp(-pow(vT.x/.2,2.))*.55, r=exp(-pow((l-1.22)/.13,2.))+exp(-pow((l-.42)/.1,2.))*.4; gl_FragColor=vec4(max(t,c)*k*(.72+.4*m),r*k*(.35+.9*n),0.,1.); }' }));
  const wipe = new T.Mesh(tg, tm({ blending: T.NoBlending, fragmentShader: 'void main(){ gl_FragColor=vec4(0.,0.,0.,1.); }' }));
  stamp.frustumCulled = wipe.frustumCulled = false;
  let nq = 0;
  function quad(p, l0, l1, k) { // quatro cantos em metros; repete nas bordas do quadro
    const mx = (Math.min(p[0], p[2], p[4], p[6])), Mx = Math.max(p[0], p[2], p[4], p[6]), mz = Math.min(p[1], p[3], p[5], p[7]), Mz = Math.max(p[1], p[3], p[5], p[7]);
    for (let i = Math.floor(mx / TR); i <= Math.floor(Mx / TR); i++) for (let j = Math.floor(mz / TR); j <= Math.floor(Mz / TR); j++) {
      if (nq >= MAXQ) return;
      for (let v = 0; v < 4; v++) { tp.setXYZ(nq * 4 + v, (p[v * 2] - i * TR) / TR * 2 - 1, (p[v * 2 + 1] - j * TR) / TR * 2 - 1, 0); ta.setXYZW(nq * 4 + v, v % 2 ? l1 : l0, k, p[v * 2] % 1000, p[v * 2 + 1] % 1000); }
      nq++;
    }
  }
  function flushQuads(mesh) { if (!nq) return; tg.setDrawRange(0, nq * 6); tp.needsUpdate = ta.needsUpdate = true; draw(mesh, trailRT); nq = 0; }
  let wipedTo = null;
  function trails(s, segs) {
    const a = s - 22, b = s + 56; U.uTrailWin.value.set(a, b);
    renderer.autoClear = false;
    if (wipedTo === null || Math.abs(b - wipedTo) > 40) { renderer.setRenderTarget(trailRT); renderer.setClearColor(0, 1); renderer.clear(); wipedTo = b; }
    else if (b > wipedTo) { const x = 0, w = TR - .001; quad([x, -b - 1, x + w, -b - 1, x, -wipedTo, x + w, -wipedTo], 0, 0, 0); flushQuads(wipe); wipedTo = b; }
    for (const [x0, z0, x1, z1, k] of segs) { const dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz); if (L < .02 || L > 14) continue; const nx = -dz / L * 1.5, nz = dx / L * 1.5, ex = dx / L * .1, ez = dz / L * .1; quad([x0 - nx - ex, z0 - nz - ez, x0 + nx - ex, z0 + nz - ez, x1 - nx + ex, z1 - nz + ez, x1 + nx + ex, z1 + nz + ez], -1.5, 1.5, k); }
    flushQuads(stamp); renderer.autoClear = true;
  }

  // 6. mapa de sombras
  const SW = 84, SH = 40, shadowCam = new T.OrthographicCamera(-SW, SW, SH, -SH, 1, 420); let shadowRT = null;
  function makeShadow(n) {
    shadowRT?.dispose(); const d = new T.DepthTexture(n, n, T.UnsignedIntType); d.compareFunction = T.LessEqualCompare; d.minFilter = d.magFilter = T.LinearFilter;
    shadowRT = new T.WebGLRenderTarget(n, n, { depthTexture: d }); shadowRT.sz = n; shadowRT.texture.minFilter = shadowRT.texture.magFilter = T.NearestFilter; renderer.initRenderTarget(shadowRT); renderer.setRenderTarget(shadowRT); renderer.clear(); renderer.setRenderTarget(null); U.uShadow.value = d; U.uShadowRad.value.set(.3 / (2 * SW), .26 / (2 * SH));
  }
  const m4 = new T.Matrix4(), bias = new T.Matrix4().set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1), v3 = new T.Vector3(), v4 = new T.Vector3();
  function shadows(focus) {
    if (U.uFx.value[5] < .01) return;
    const d = U.uSunDir.value, n = shadowRT.sz; shadowCam.up.set(0, 1, 0); shadowCam.position.copy(d); shadowCam.lookAt(0, 0, 0); shadowCam.updateMatrixWorld();
    // passos inteiros de texel, para a sombra não tremer
    const rx = v3.setFromMatrixColumn(shadowCam.matrixWorld, 0), ry = v4.setFromMatrixColumn(shadowCam.matrixWorld, 1), tx = 2 * SW / n, ty = 2 * SH / n;
    const px = Math.round(focus.dot(rx) / tx) * tx - focus.dot(rx), py = Math.round(focus.dot(ry) / ty) * ty - focus.dot(ry);
    shadowCam.position.copy(focus).addScaledVector(rx, px).addScaledVector(ry, py).addScaledVector(d, 210); shadowCam.updateMatrixWorld();
    const a = U.uAnchor.value; U.uShadowMat.value.copy(bias).multiply(shadowCam.projectionMatrix).multiply(shadowCam.matrixWorldInverse).multiply(m4.makeTranslation(a.x, a.y, a.z));
    renderer.setRenderTarget(shadowRT); renderer.autoClear = false; renderer.clear(); renderer.render(shadowScene, shadowCam); renderer.autoClear = true; gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.COLOR_ATTACHMENT0]);
  }

  // 7. câmera espelhada no plano do lago
  const mirCam = new T.PerspectiveCamera(); let reflRT = null; const clip = new T.Vector4(), plane = new T.Plane(), q4 = new T.Vector4();
  function reflection(cam, hide) {
    hide = [...hide, ...(opts.lite ? opts.simple || [] : [])]; const vis = hide.map(o => o.visible); hide.forEach(o => { o.visible = false; });
    mirCam.position.set(cam.position.x, -cam.position.y, cam.position.z);
    const f = new T.Vector3(0, 0, -1).applyQuaternion(cam.quaternion), up = new T.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    mirCam.up.set(up.x, -up.y, up.z).negate(); mirCam.lookAt(mirCam.position.x + f.x, mirCam.position.y - f.y, mirCam.position.z + f.z);
    mirCam.updateMatrixWorld(); mirCam.projectionMatrix.copy(cam.projectionMatrix);
    U.uMirror.value.copy(bias).multiply(mirCam.projectionMatrix).multiply(mirCam.matrixWorldInverse);
    plane.setFromNormalAndCoplanarPoint(v3.set(0, 1, 0), v4.set(0, -.06, 0)).applyMatrix4(mirCam.matrixWorldInverse); clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const P = mirCam.projectionMatrix, e = P.elements; q4.set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]); clip.multiplyScalar(2 / clip.dot(q4));
    e[2] = clip.x; e[6] = clip.y; e[10] = clip.z + 1; e[14] = clip.w; mirCam.projectionMatrixInverse.copy(P).invert();
    U.uReflect.value = 1; renderer.setRenderTarget(reflRT); renderer.autoClear = false; renderer.clear(); renderer.render(scene, mirCam); renderer.autoClear = true; U.uReflect.value = 0;
    hide.forEach((o, i) => { o.visible = vis[i]; });
  }

  // alvos que dependem do tamanho
  let main = null, half = null, bl = [], W = 0, H = 0, NB = 5;
  const P = { tCol: { value: null }, tDepth: { value: null }, tHalf: { value: null }, tBloom: { value: null }, uPx: { value: new T.Vector2() }, uHalfPx: { value: new T.Vector2() }, uInvP: { value: new T.Matrix4() }, uProj: { value: new T.Matrix4() }, uCamW: { value: new T.Matrix4() }, uRe: { value: new T.Matrix4() }, uBlur: { value: 1 }, uSteps: { value: 10 }, uFade: { value: 1 }, uFlash: { value: 0 }, uBloom: { value: .06 } };
  function resize(w, h) {
    W = w; H = h; for (const r of [main, half, ...bl]) if (r) { r.depthTexture?.dispose(); r.dispose(); }
    main = rt(w, h, { depthBuffer: true, samples: opts.msaa, depthTexture: new T.DepthTexture(w, h, T.UnsignedIntType), minFilter: T.LinearFilter });
    const hd = opts.lite ? 3 : 2; NB = opts.lite ? 3 : 5; P.uBloom.value = opts.lite ? .1 : .06; half = rt(w / hd, h / hd); bl = []; let a = w / 4, b = h / 4; for (let i = 0; i < NB; i++) { bl.push(rt(a, b)); a /= 2; b /= 2; }
    P.uPx.value.set(1 / w, 1 / h); P.uHalfPx.value.set(hd / w, hd / h);
    if (!reflRT || Math.abs(reflRT.width / reflRT.height - w / h) > .02 || reflRT.want !== opts.refl) { reflRT?.dispose(); const s = opts.refl, k = Math.sqrt(w / h); reflRT = rt(s * k, s / k, { depthBuffer: true, generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter }); reflRT.want = s; U.uRefl.value = reflRT.texture; }
  }

  // 10. luz volumétrica (sol entre as árvores + farol) e 4. oclusão em espaço de tela, em meia resolução
  const halfPass = pass(COMMON + /* glsl */`uniform sampler2D tDepth; uniform mat4 uInvP,uCamW,uProj; uniform vec2 uPx; uniform float uSteps; varying vec2 vUv;
vec2 snap(vec2 uv){ return (floor(uv/uPx)+.5)*uPx; } // centro do pixel: sem isso a oclusão cria faixas no chão
vec3 vpos(vec2 uv,float d){ vec4 p=uInvP*vec4(vec3(uv,d)*2.-1.,1.); return p.xyz/p.w; }
void main(){
  vec2 c=snap(vUv); float d=textureLod(tDepth,c,0.).r; vec3 p=vpos(c,d); float len=length(p); vec3 rd=mat3(uCamW)*(p/len); float j=ign(gl_FragCoord.xy);
  vec3 L=vec3(0.); float fx=uFx[9];
  if(fx>.01){
    float mu=dot(rd,uSunDir), g=.68; float ph=(1.-g*g)/pow(max(1.+g*g-2.*g*mu,.01),1.5)*.08+.018;
    float mx=min(len,78.), st=mx/uSteps, acc=0.;
    for(float i=0.;i<uSteps;i++){ float t=(i+j)*st; vec3 r=rd*t; vec3 wp=uAnchor+r; vec3 q=(uShadowMat*vec4(r,1.)).xyz; vec2 e=abs(q.xy-.5); float s=max(e.x,e.y)>.49||q.z>1.?1.:texture(uShadow,vec3(q.xy,q.z-.001)); float h=exp(-max(wp.y-2.,0.)*.075); acc+=s*h*exp(-t*.012); }
    float dust=texture(uNoise,(uAnchor.xz+rd.xz*22.)*.02+uTime*.012).r;
    L+=uSunCol*acc*st*ph*mix(.0085,.0095,uBio)*(.5+1.*dust);
    // farol: amostragem equiangular em torno da lâmpada
#ifdef LITE
    const float HN=5.;
#else
    const float HN=9.;
#endif
    vec3 o=uAnchor-uHeadPos; float tc=-dot(o,rd), D=max(length(o+rd*tc),.02), soft=smoothstep(.0,1.6,D)*.75+.25; float a0=atan(-tc/D), a1=atan((min(len,90.)-tc)/D); float sum=0.;
    for(float i=0.;i<HN;i++){ float a=mix(a0,a1,(i+mix(.5,j,.25))/HN); float x=D*tan(a); vec3 w=uAnchor+rd*(tc+x); vec3 r=w-uHeadPos; float l=length(r); float c=dot(r/l,uHeadDir); float dn=.45+1.1*texture(uNoise,w.xz*.11+vec2(uTime*.05,w.y*.2)).r; sum+=smoothstep(.90,.985,c)*dn*exp(-l*.05); }
    L+=vec3(1.,.92,.78)*sum*(a1-a0)/(HN*D)*uHead*soft*mix(.4,.95,uBio)*1.1; L*=fx;
  }
  float ao=1.;
#ifndef LITE
  if(uFx[3]>.01&&d<1.&&len<70.){
    vec3 n=normalize(cross(dFdx(p),dFdy(p))); float R=.85, pr=R*uProj[1][1]*.5/-p.z, a=j*6.283, s=0.; pr=min(pr,.12); float as=uProj[1][1]/uProj[0][0];
    for(float i=0.;i<8.;i++){ float r=(i+.6)/8.*pr; a+=2.39996; vec2 uv=snap(vUv+vec2(cos(a)/as,sin(a))*r); vec3 v=vpos(uv,textureLod(tDepth,uv,0.).r)-p; float vv=dot(v,v); s+=max(0.,dot(v,n)-.02+p.z*.0016)/(vv+.03)*smoothstep(R*R*1.6,0.,vv); }
    ao=1.-uFx[3]*min(.8,s*R*.26)*smoothstep(70.,35.,len);
  }
#endif
  gl_FragColor=vec4(min(L,vec3(12.)),ao);
}`, { ...U, ...P });

  const down0 = pass('uniform sampler2D t; uniform vec2 px; varying vec2 vUv; void main(){ vec3 c=vec3(0.); for(int i=0;i<4;i++){ vec2 o=vec2(i&1,i>>1)*2.-1.; vec3 s=texture2D(t,vUv+o*px).rgb; s=mix(vec3(0.),min(s,vec3(24.)),vec3(lessThan(s,vec3(1e4)))); c+=s/(1.+.06*max(s.r,max(s.g,s.b))); } c*=.25; float l=max(c.r,max(c.g,c.b)); gl_FragColor=vec4(c*smoothstep(.75,2.2,l),1.); }', { t: { value: null }, px: { value: new T.Vector2() } });
  const down = pass('uniform sampler2D t; uniform vec2 px; varying vec2 vUv; void main(){ vec3 c=texture2D(t,vUv).rgb*4.; for(int i=0;i<4;i++){ vec2 o=vec2(i&1,i>>1)*2.-1.; c+=texture2D(t,vUv+o*px*1.2).rgb; } gl_FragColor=vec4(c/8.,1.); }', { t: { value: null }, px: { value: new T.Vector2() } });
  const upP = pass('uniform sampler2D t; uniform vec2 px; varying vec2 vUv; void main(){ vec3 c=vec3(0.); for(int i=0;i<4;i++){ vec2 o=vec2(i&1,i>>1)*2.-1.; c+=texture2D(t,vUv+o*px*.7).rgb*2.; c+=texture2D(t,vUv+vec2(o.x*(o.x*o.y+1.),o.y*(1.-o.x*o.y))*px*.7).rgb; } gl_FragColor=vec4(c/12.,1.); }', { t: { value: null }, px: { value: new T.Vector2() } }, { transparent: true, blending: T.CustomBlending, blendEquation: T.AddEquation, blendSrc: T.OneFactor, blendDst: T.OneFactor });

  // 11. desfoque de movimento + 12. correção de cor
  const final = pass(/* glsl */`uniform sampler2D tCol,tDepth,tHalf,tBloom; uniform mat4 uRe; uniform vec2 uPx,uHalfPx; uniform float uBlur,uFx[12],uTime,uBio,uTod,uFade,uFlash,uBloom; varying vec2 vUv;
vec4 tx(vec2 u){ vec4 c=texture2D(tCol,u); return mix(vec4(0.),c,vec4(lessThan(c,vec4(1e4)))); } // descarta pixel inválido
float lm(vec3 c){ float l=dot(c,vec3(.3,.59,.11)); return l/(1.+l); }
#ifdef LITE
const float BN=7., BL=.04;
#else
const float BN=9., BL=.055;
#endif
vec4 hp(vec2 u){ vec4 c=vec4(0.); for(int i=0;i<4;i++){ vec2 o=vec2(i&1,i>>1)*2.-1.; c+=texture2D(tHalf,u+o*uHalfPx); } return c*.25; }
vec3 film(vec3 x){ // curva de filme (ACES, ajuste de Stephen Hill)
  x=mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777)*x; x=(x*(x+.0245786)-.000090537)/(x*(.983729*x+.4329510)+.238081);
  return clamp(mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602)*x,0.,1.); }
void main(){
  vec2 c0=vUv-.5; float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  vec4 base=tx(vUv); vec3 col=base.rgb; float still=1.;
  float mb=uFx[10]*uBlur;
  if(mb>.01&&base.a>.02){
    float d=texture2D(tDepth,vUv).r; vec4 p=uRe*vec4(vec3(vUv,d)*2.-1.,1.); vec2 v=(vUv-(p.xy/p.w*.5+.5))*mb; float l=length(v); v*=min(1.,BL/max(l,1e-5));
    if(l>uPx.y*1.5){ still=0.; float w=1.; for(float i=0.;i<BN;i++){ vec2 u=vUv+v*((i+j)/BN-.5)*1.35; vec4 s=tx(clamp(u,.001,.999)); float k=smoothstep(.0,.8,s.a); col+=min(s.rgb,vec3(20.))*k; w+=k; } col=mix(base.rgb,col/w,base.a); }
  }
#ifdef LITE
  // bordas lisas onde a imagem está parada (jet-ski, horizonte); no resto o desfoque já resolve
  if(still>.5||base.a<.98){
    vec3 nw=tx(vUv+vec2(-.5,.5)*uPx).rgb,ne=tx(vUv+vec2(.5,.5)*uPx).rgb,sw=tx(vUv+vec2(-.5,-.5)*uPx).rgb,se=tx(vUv+vec2(.5,-.5)*uPx).rgb;
    float a=lm(nw),b=lm(ne),c=lm(sw),e=lm(se),m=lm(col),mn=min(m,min(min(a,b),min(c,e))),mx=max(m,max(max(a,b),max(c,e)));
    if(mx-mn>.035){
      vec2 d=vec2(-((a+b)-(c+e)),(a+c)-(b+e)); d*=vec2(-1.,1.); d=clamp(d/(min(abs(d.x),abs(d.y))+max((a+b+c+e)*.03,.008)),-6.,6.)*uPx;
      vec3 A=.5*(tx(vUv+d*-.1667).rgb+tx(vUv+d*.1667).rgb), B=A*.5+.25*(tx(vUv-d*.5).rgb+tx(vUv+d*.5).rgb); float q=lm(B); vec3 r=q<mn||q>mx?A:B; col=mix(r,col,(1.-still)*step(.98,base.a));
    } else col=max(col+(col-(nw+ne+sw+se)*.25)*.9*still,vec3(0.)); // realça o detalhe fino perdido na ampliação
  }
#endif
  vec4 h=hp(vUv); col=col*h.a+h.rgb;
  float g=uFx[11];
  col+=texture2D(tBloom,vUv).rgb*uBloom*g;
  // sem o comando 12: imagem crua, sem curva
  vec3 raw=pow(clamp(col*.9,0.,1.),vec3(1./2.2));
  vec3 f=col*mix(1.02,.84,uBio); f=film(f*1.12);
  float lum=dot(f,vec3(.2126,.7152,.0722));
  vec3 sh=mix(vec3(.93,.99,1.10),vec3(.86,.98,1.16),uBio), hi=mix(vec3(1.06,.995,.93),vec3(1.05,1.0,.95),uBio);
  f*=mix(sh,hi,smoothstep(.02,.62,lum)); f=mix(vec3(dot(f,vec3(.2126,.7152,.0722))),f,mix(1.12,1.08,uBio));
  f=pow(clamp(f,0.,1.),vec3(1./2.2)); f=mix(f,f*f*(3.-2.*f),.38);
  f*=1.-dot(c0,c0)*.62; f+=(fract(sin(dot(gl_FragCoord.xy+fract(uTime)*61.,vec2(12.9898,78.233)))*43758.5453)-.5)*.026;
  vec3 o=mix(raw,f,g)*uFade; o=mix(o,vec3(1.,.96,.9),uFlash);
  gl_FragColor=vec4(o,1.);
}`, { ...P, uFx: U.uFx, uTime: U.uTime, uBio: U.uBio, uTod: U.uTod });

  const prevVP = new T.Matrix4(), VP = new T.Matrix4(), inv = new T.Matrix4(); let hasPrev = false;
  function setT(m, tex, w, h) { m.material.uniforms.t.value = tex; m.material.uniforms.px.value.set(1 / w, 1 / h); }
  makeShadow(opts.shadow);
  return {
    mats,
    get size() { return [W, H]; }, resize, trails, makeShadow, resetTrails() { wipedTo = null; }, cut() { hasPrev = false; envWait = 999; slice = 0; }, P, hdr,
    render(cam, dt, { focus, lake, hide }) {
      renderer.setClearColor(0, 1); renderer.autoClear = true;
      const key = U.uFx.value[4].toFixed(2); if (envWait >= 999 || key !== lastSky) { lastSky = key; envWait = 0; drawEnv(true); } else if (slice || ++envWait > 24) drawEnv(false);
      shadows(focus);
      if (lake && U.uFx.value[6] > .01) reflection(cam, hide);
      renderer.setRenderTarget(main); renderer.autoClear = false; renderer.clear(); renderer.render(scene, cam); renderer.autoClear = true;
      VP.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); inv.copy(VP).invert(); if (!hasPrev) prevVP.copy(VP); hasPrev = true;
      P.uRe.value.multiplyMatrices(prevVP, inv); prevVP.copy(VP); P.uBlur.value = Math.min(1.6, (1 / 60) / Math.max(dt, 1 / 240)) * .95;
      P.uInvP.value.copy(cam.projectionMatrixInverse); P.uProj.value.copy(cam.projectionMatrix); P.uCamW.value.copy(cam.matrixWorld);
      P.tCol.value = main.texture; P.tDepth.value = main.depthTexture; P.uSteps.value = opts.lite ? 6 : 12;
      if (U.uFx.value[9] > .01 || U.uFx.value[3] > .01) draw(halfPass, half); else { renderer.setRenderTarget(half); renderer.setClearColor(0, 1); renderer.clear(); }
      P.tHalf.value = half.texture;
      if (U.uFx.value[11] > .01) {
        setT(down0, main.texture, W, H); draw(down0, bl[0]);
        for (let i = 1; i < NB; i++) { setT(down, bl[i - 1].texture, bl[i - 1].width, bl[i - 1].height); draw(down, bl[i]); }
        renderer.autoClear = false; for (let i = NB - 1; i > 0; i--) { setT(upP, bl[i].texture, bl[i].width, bl[i].height); draw(upP, bl[i - 1]); } renderer.autoClear = true;
      }
      P.tBloom.value = bl[0].texture;
      draw(final, null);
    },
  };
}
