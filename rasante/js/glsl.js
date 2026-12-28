// Trechos de GLSL que todos os materiais compartilham.
// uFx[i] é o interruptor do comando i+1 da lista: 0 desligado, 1 ligado (e a transição entre os dois).
export const COMMON = /* glsl */`
uniform float uTime, uTod, uBio, uFogK, uFill; // uFill: luz do céu reforçada à noite, para dar para jogar
uniform vec3 uAnchor, uSunDir, uSunCol;
uniform vec4 uLamp[4]; // tochas e fogueiras mais próximas: posição e força
uniform sampler2D uEnv, uNoise, uNorm;
uniform float uFx[12];
uniform highp sampler2DShadow uShadow;
uniform mat4 uShadowMat;
uniform vec2 uShadowRad,uSnow;
float bioAt(vec2 w){ return smoothstep(uSnow.x,uSnow.y,length(w)+46.*sin(w.x*.0061)+46.*sin(w.y*.0073+1.)); }
#define sat(x) clamp(x,0.,1.)
float aridAt(vec2 w){ return smoothstep(.3,.78,sin(w.x*.0087-1.1)*cos(w.y*.0079+.4)+.28*sin((w.x-w.y)*.013))*(1.-smoothstep(0.,.08,bioAt(w))); } // sertão: igual a arid em world.js
// dentro da mina mais próxima: 0 fora, 1 lá no fundo. A conta do morro é a de world.js (hill)
uniform vec4 uMine; uniform vec2 uMineR; uniform float uUnder,uWet,uCloud;
float cavern(vec3 P){ if(uMine.w<.5) return 0.; vec2 d=P.xz-uMine.xy; if(max(abs(d.x),abs(d.y))>46.) return 0.; vec2 l=vec2(d.x*uMineR.x-d.y*uMineR.y,d.x*uMineR.y+d.y*uMineR.x);
  float h=(5.2*smoothstep(-32.4,-30.,l.y)+6.*smoothstep(-31.,-12.,l.y))*smoothstep(46.,34.,abs(l.x))*smoothstep(47.,36.,l.y); return smoothstep(-32.,-21.,l.y)*step(P.y-uMine.z,h-.7); }
const float PI=3.14159265;
// arco-tangente e arco-seno aproximados (erro abaixo de 0,002): esta conta roda várias vezes por pixel
float atn(float y,float x){ vec2 a=abs(vec2(x,y)); float t=min(a.x,a.y)/max(max(a.x,a.y),1e-6), s=t*t, r=((-.0464964749*s+.15931422)*s-.327622764)*s*t+t; if(a.y>a.x) r=1.57079633-r; if(x<0.) r=PI-r; return y<0.?-r:r; }
float asn(float x){ float a=min(abs(x),1.); return sign(x)*(1.57079633-sqrt(1.-a)*(1.5707288+a*(-.2121144+a*(.074261-.0187293*a)))); }
vec2 envUv(vec3 d){ return vec2(atn(d.z,d.x)/(2.*PI)+.5, asn(d.y)/PI+.5); }
vec3 env(vec3 d,float lod){ return textureLod(uEnv,envUv(d),lod).rgb; }
float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }

// 6. Sombras suaves: quatro amostras sobre comparação por hardware.
vec4 shadowUv(vec3 P,vec3 N){
  vec3 q=(uShadowMat*vec4(P-uAnchor+N*.14,1.)).xyz; vec2 e=abs(q.xy-.5);
  return vec4(q,q.z>1.?0.:smoothstep(.5,.44,max(e.x,e.y)));
}
#ifndef VERT
float shadowAt(vec3 P,vec3 N){
  float fx=uFx[5]; if(fx<.01) return 1.;
  vec4 q=shadowUv(P,N); if(q.w<=0.) return 1.;
  float s=0.; float z=q.z-.0011;
  vec2 r=uShadowRad;
  #ifdef LITE
  return mix(1.,texture(uShadow,vec3(q.xy,z)),q.w*fx);
  #endif
  s=texture(uShadow,vec3(q.xy+vec2(-.4,-1.)*r,z))+texture(uShadow,vec3(q.xy+vec2(1.,-.4)*r,z))+texture(uShadow,vec3(q.xy+vec2(.4,1.)*r,z))+texture(uShadow,vec3(q.xy+vec2(-1.,.4)*r,z)); s*=.25;
  return mix(1.,s,q.w*fx);
}
#endif
float shadow1(vec3 P){ vec4 q=shadowUv(P,vec3(0.)); return mix(1.,texture(uShadow,vec3(q.xy,q.z-.0011)),q.w*uFx[5]); }

vec3 fogColor(vec3 d){ // interpolação suavizada: a bilinear comum deixaria faixas verticais na névoa
  vec2 z=vec2(64.,32.), u=envUv(normalize(vec3(d.x,.05+max(d.y,0.)*.5,d.z)))*z+.5, i=floor(u), f=u-i; f=f*f*f*(f*(f*6.-15.)+10.);
  return textureLod(uEnv,(i+f-.5)/z,3.).rgb;
}
vec3 applyFog(vec3 c,vec3 P){
  vec3 d=P-cameraPosition; float l=length(d);
  float f=(1.-exp(-pow(l*uFogK+1e-5,1.45)))*(1.-uUnder);
  f*=mix(1.,exp(-max(P.y-14.,0.)*.018),.7);
  return mix(c,fogColor(d/l),f);
}

// Luz: sol (GGX), céu HDR como ambiente e reflexo, tochas e fogueiras.
// trans = quanto a luz atravessa (comando 8)
vec3 lit(vec3 P,vec3 N,vec3 V,vec3 alb,float ro,float me,float ao,float sh,float trans,vec3 tcol){
  vec3 L=uSunDir;
  ro=mix(.92,clamp(ro,.05,1.),uFx[2]); me*=uFx[2];
  ao=mix(1.,ao,uFx[3]);
  float cv=cavern(P); sh*=1.-cv;
  float nl=dot(N,L), dl=max(nl,0.), nv=max(dot(N,V),.02);
  vec3 amb=env(normalize(N+vec3(0.,.25,0.)),6.)*ao*mix(1.38,1.,sat(uTod))*uFill; amb=mix(amb,vec3(.060,.068,.088)*ao,cv);
  vec3 dif=uSunCol*sh*dl+amb;
  // 8. Dispersão de luz: o sol entra pela neve (ou pela folha) e sai do outro lado
  float t=trans*uFx[7];
  if(t>.01){
    float wrap=sat((nl+.65)/1.65);
    float thr=pow(sat(dot(-V,normalize(L+N*.35))),3.);
    dif+=t*tcol*uSunCol*(mix(sh,1.,.12)*(wrap-dl*.6)*.38+sh*thr*.75);
  }
  for(int i=0;i<4;i++){ if(uLamp[i].w<=0.) break; vec3 g=uLamp[i].xyz-P; float d2=dot(g,g); dif+=mix(vec3(1.,.5,.19),vec3(1.,.60,.31),cv)*uLamp[i].w*(1.+cv*3.4)*(.3+.7*max(dot(N,g/sqrt(d2+.01)),0.))/(1.+d2*mix(.22,.045,cv))*smoothstep(mix(196.,520.,cv),20.,d2)*ao; } // nas paredes da caverna a luz do fogo rebate e vai mais longe
  vec3 col=alb*(1.-me)*dif;
  #ifdef LITE
  return col; // longe, brilho de superfície não aparece
  #endif
  #ifdef FOLHA
  if(trans>.5) return col+uSunCol*sh*dl*.04*pow(max(dot(N,normalize(L+V)),0.),12.)*uFx[2]; // folha: só o lustro da cera
  #endif
  vec3 F0=mix(vec3(.045),alb,me);
  float a2=ro*ro; a2*=a2;
  vec3 H=normalize(L+V); float nh=max(dot(N,H),0.), vh=max(dot(V,H),0.);
  float d=nh*nh*(a2-1.)+1.;
  float D=a2/(PI*d*d), k=ro*ro*.5+.0001;
  float G=.25/((dl*(1.-k)+k)*(nv*(1.-k)+k));
  vec3 F=F0+(1.-F0)*pow(sat(1.-vh),5.);
  col+=min(D*G,40.)*F*uSunCol*sh*dl;
  vec4 c0=vec4(-1.,-.0275,-.572,.022), c1=vec4(1.,.0425,1.04,-.04);
  vec4 r=ro*c0+c1; float a004=min(r.x*r.x,exp2(-9.28*nv))*r.x+r.y;
  vec2 AB=vec2(-1.04,1.04)*a004+r.zw;
  vec3 rf=amb/max(ao,.05); if(ro<.7) rf=mix(env(reflect(-V,N),1.+ro*5.)*(1.-cv),rf,smoothstep(.5,.7,ro)); // áspero demais para espelhar: usa a luz ambiente já lida
  col+=rf*(F0*AB.x+AB.y)*ao*uFx[4]*mix(1.,.35+.65*sh,.4);
  // contorno de luz: o céu acende a borda de cada coisa e o sol atrás dela risca um fio dourado
  float rim=pow(1.-nv,3.5)*ao*(1.-cv)*uFx[2]; col+=(alb*.75+.05)*rim*(amb*.55+uSunCol*sh*pow(sat(dot(-V,L)*.6+.4),2.)*.55*(1.-uCloud*.7));
  return col;
}
`;

// 5. Céu HDRI: fim de tarde calculado em alta faixa dinâmica, com nuvens, estrelas e aurora
export const SKY = /* glsl */`
float h31(vec3 p){ p=fract(p*.1031); p+=dot(p,p.zyx+31.32); return fract((p.x+p.y)*p.z); }
vec3 skyColor(vec3 d,bool disc){
  float t=sat(uTod), night=smoothstep(.72,1.2,uTod), noon=sat(-uTod);
  float y=max(d.y,0.);
  float mu=max(dot(d,uSunDir),0.);
  float side=sat(.5+.5*dot(normalize(d.xz+1e-4),normalize(uSunDir.xz)));
  vec3 zen=mix(vec3(.13,.27,.56),vec3(.07,.10,.30),t);
  zen=mix(zen,vec3(.055,.215,.70),noon*.9); zen=mix(zen,vec3(.012,.02,.06),night);
  vec3 horA=mix(vec3(.62,.56,.55),vec3(.34,.33,.52),t), horB=mix(vec3(1.12,.60,.28),vec3(1.2,.42,.27),t);
  vec3 hor=mix(horA,horB,pow(side,2.2)); hor=mix(hor,vec3(.56,.77,1.0),noon*.8);
  hor=mix(hor,mix(vec3(.04,.06,.14),vec3(.2,.13,.2),side),night);
  vec3 grey=mix(vec3(.50,.54,.60),vec3(.30,.29,.34),t); grey=mix(grey,vec3(.030,.036,.055),night); hor=mix(hor,grey*1.1,uCloud*.8); zen=mix(zen,grey*.7,uCloud*.6); // céu fechado
  vec3 c=mix(zen,hor,exp(-y*mix(5.2,4.2,t)));
  c+=vec3(.55,.16,.12)*pow(side,1.5)*exp(-abs(y-.13)*9.)*t*(1.-night);
  float day=1.-night*.92;
  vec3 sc=uSunCol/max(uSunCol.r,.001);
  c+=sc*(pow(mu,9.)*.2+pow(mu,60.)*.42+pow(mu,900.)*2.)*day*mix(.7,1.,t)*(1.-.75*uCloud);
  if(d.y>0.){
    vec2 p=d.xz/(d.y+.16);
    vec4 m1=texture(uNoise,p*.5), m2=texture(uNoise,p*.15+vec2(.3,uTime*.0009)); float n=texture(uNoise,p*.045+uTime*.0004).r*.52+m2.r*.30+m1.r*.13+texture(uNoise,p*1.3).r*.05;
    // fiapos altos, esticados pelo vento
    float ci=texture(uNoise,p*vec2(.030,.11)+vec2(uTime*.0002,.6)).r*.7+texture(uNoise,p*vec2(.11,.42)+.2).a*.3; ci=smoothstep(.46,.80,ci)*smoothstep(.02,.22,d.y)*.3; c=mix(c,(sc*(.95+1.4*pow(mu,6.))*mix(1.,.8,t)+vec3(.05))*day+vec3(.03,.035,.05)*night,ci*(1.-uCloud));
    float cov=mix(mix(.525,.47,uBio),.20,uCloud);
    float cl=smoothstep(cov,cov+mix(.085,.2,uCloud),n)*smoothstep(.0,.13,d.y);
    vec2 to=normalize(uSunDir.xz/(uSunDir.y+.16)-p+1e-4)*.55; float n2=texture(uNoise,(p+to)*.045+uTime*.0004).r*.62+texture(uNoise,(p+to)*.15+vec2(.3,uTime*.0009)).r*.28+.09; // quanto há de nuvem entre este ponto e o sol
    float thick=sat(smoothstep(cov+.05,cov+.34,n)*.6+smoothstep(-.06,.16,n2-n+.04)*.55*(1.-uCloud*.5));
    vec3 edge=sc*(.98+2.4*pow(mu,5.)+.4*side)*mix(1.,.75,t);
    vec3 core=mix(vec3(.50,.55,.64),vec3(.27,.20,.34),t);
    vec3 cc=mix(edge,core,thick*(1.-.55*pow(mu,3.))); cc=mix(cc,mix(vec3(.62,.65,.70),vec3(.34,.32,.38),t)*mix(1.42,.36,smoothstep(.30,.66,n+(n2-n)*.7)),uCloud*.88);
    c=mix(c,cc*day+vec3(.022,.026,.040)*night*(.5+n),cl*mix(.88,.97,uCloud));
    if(night>.01){
      vec3 g=floor(d*210.); float st=step(.9972,h31(g))*(.4+.6*h31(g+7.));
      c+=st*night*(1.-cl)*1.3*smoothstep(.05,.3,d.y);
      float w=texture(uNoise,vec2(d.x*.32+uTime*.0012,.2)).r;
      float b=texture(uNoise,vec2(d.x*.7+uTime*.003,uTime*.0007)).g;
      float curt=smoothstep(.11,0.,abs(d.y-.16-w*.42)-.03)*smoothstep(.25,.8,b)*(.1+.9*uBio);
      c+=curt*night*mix(vec3(.05,.75,.42),vec3(.35,.2,.8),sat(d.y*2.2-.4))*.55*(1.-cl*.6);
    }
  } else {
    // abaixo do horizonte: a cor que o chão devolve para o ambiente
    vec3 g=mix(vec3(.36,.19,.10),vec3(.72,.77,.88),uBio)*(hor*.55+zen*.35);
    c=mix(c,g,smoothstep(0.,-.12,d.y));
  }
  if(disc) c+=(1.-uCloud*.97)*uSunCol*vec3(1.,.9,.7)*(smoothstep(.9988,.99995,dot(d,uSunDir))*2.*day+smoothstep(.9993,.9997,dot(d,uSunDir))*night*3.);
  return mix(vec3(.74,.745,.76),c,uFx[4]);
}
`;
