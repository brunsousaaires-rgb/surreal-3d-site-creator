// Trechos de GLSL que todos os materiais compartilham.
// uFx[i] é o interruptor do comando i+1 da lista: 0 desligado, 1 ligado (e a transição entre os dois).
export const COMMON = /* glsl */`
uniform float uTime, uTod, uBio, uFogK, uHead;
uniform vec3 uAnchor, uSunDir, uSunCol, uHeadPos, uHeadDir, uGlowPos, uGlowCol;
uniform sampler2D uEnv, uNoise, uNorm;
uniform float uFx[12];
uniform highp sampler2DShadow uShadow;
uniform mat4 uShadowMat;
uniform vec2 uShadowRad,uSnow;
#define bioAt(s) smoothstep(uSnow.x,uSnow.y,s)
#define sat(x) clamp(x,0.,1.)
const float PI=3.14159265;
vec2 envUv(vec3 d){ return vec2(atan(d.z,d.x)/(2.*PI)+.5, asin(clamp(d.y,-1.,1.))/PI+.5); }
vec3 env(vec3 d,float lod){ return textureLod(uEnv,envUv(d),lod).rgb; }
float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }

// 6. Sombras suaves: disco de amostras sobre comparação por hardware. No modo leve, quatro amostras fixas.
vec4 shadowUv(vec3 P,vec3 N){
  vec3 q=(uShadowMat*vec4(P-uAnchor+N*.14,1.)).xyz; vec2 e=abs(q.xy-.5);
  return vec4(q,q.z>1.?0.:smoothstep(.5,.44,max(e.x,e.y)));
}
#ifndef VERT
float shadowAt(vec3 P,vec3 N){
  float fx=uFx[5]; if(fx<.01) return 1.;
  vec4 q=shadowUv(P,N); if(q.w<=0.) return 1.;
  float s=0.; float z=q.z-.0011;
#ifdef LITE
  vec2 r=uShadowRad*.62;
  s=texture(uShadow,vec3(q.xy+vec2(-.4,-1.)*r,z))+texture(uShadow,vec3(q.xy+vec2(1.,-.4)*r,z))+texture(uShadow,vec3(q.xy+vec2(.4,1.)*r,z))+texture(uShadow,vec3(q.xy+vec2(-1.,.4)*r,z)); s*=.25;
#else
  float a=ign(gl_FragCoord.xy)*6.283;
  for(float i=0.;i<7.;i++){ float rr=sqrt((i+.5)/7.), t=a+i*2.39996; s+=texture(uShadow,vec3(q.xy+vec2(cos(t),sin(t))*rr*uShadowRad,z)); }
  s/=7.;
#endif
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
  float f=1.-exp(-pow(l*uFogK+1e-5,1.45));
  f*=mix(1.,exp(-max(P.y-14.,0.)*.018),.7);
  return mix(c,fogColor(d/l),f);
}

// Luz: sol (GGX), céu HDR como ambiente e reflexo, farol e brilho dos propulsores.
// trans = quanto a luz atravessa (comando 8)
vec3 lit(vec3 P,vec3 N,vec3 V,vec3 alb,float ro,float me,float ao,float sh,float trans,vec3 tcol){
  vec3 L=uSunDir;
  ro=mix(.92,clamp(ro,.05,1.),uFx[2]); me*=uFx[2];
  ao=mix(1.,ao,uFx[3]);
  float nl=dot(N,L), dl=max(nl,0.), nv=max(dot(N,V),.02);
  vec3 amb=env(normalize(N+vec3(0.,.25,0.)),6.)*ao;
  vec3 dif=uSunCol*sh*dl+amb;
  // 8. Dispersão de luz: o sol entra pela neve (ou pela folha) e sai do outro lado
  float t=trans*uFx[7];
  if(t>.01){
    float wrap=sat((nl+.65)/1.65);
    float thr=pow(sat(dot(-V,normalize(L+N*.35))),3.);
    dif+=t*tcol*uSunCol*(mix(sh,1.,.12)*(wrap-dl*.6)*.38+sh*thr*.75);
  }
  vec3 hp=P-uHeadPos; float hd=length(hp); hp/=hd;
  float spot=smoothstep(.87,.985,dot(hp,uHeadDir))*uHead/(1.+hd*hd*.0022);
  float hl=max(dot(N,-hp),0.);
  dif+=vec3(1.,.93,.8)*spot*(hl*.9+.1)*7.;
  vec3 gp=uGlowPos-P; dif+=uGlowCol/(1.+dot(gp,gp)*1.4)*ao;
  vec3 col=alb*(1.-me)*dif;
  vec3 F0=mix(vec3(.04),alb,me);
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
  vec3 R=reflect(-V,N);
  col+=env(R,1.+ro*5.)*(F0*AB.x+AB.y)*ao*uFx[4]*mix(1.,.35+.65*sh,.4);
  return col;
}
`;

// 5. Céu HDRI: fim de tarde calculado em alta faixa dinâmica, com nuvens, estrelas e aurora
export const SKY = /* glsl */`
float h31(vec3 p){ p=fract(p*.1031); p+=dot(p,p.zyx+31.32); return fract((p.x+p.y)*p.z); }
vec3 skyColor(vec3 d,bool disc){
  float t=sat(uTod), night=smoothstep(.72,1.2,uTod);
  float y=max(d.y,0.);
  float mu=max(dot(d,uSunDir),0.);
  float side=sat(.5+.5*dot(normalize(d.xz+1e-4),normalize(uSunDir.xz)));
  vec3 zen=mix(vec3(.13,.27,.56),vec3(.07,.10,.30),t);
  zen=mix(zen,vec3(.012,.02,.06),night);
  vec3 horA=mix(vec3(.62,.56,.55),vec3(.34,.33,.52),t), horB=mix(vec3(1.12,.60,.28),vec3(1.2,.42,.27),t);
  vec3 hor=mix(horA,horB,pow(side,2.2));
  hor=mix(hor,mix(vec3(.04,.06,.14),vec3(.2,.13,.2),side),night);
  vec3 c=mix(zen,hor,exp(-y*mix(5.2,4.2,t)));
  c+=vec3(.55,.16,.12)*pow(side,1.5)*exp(-abs(y-.13)*9.)*t*(1.-night);
  float day=1.-night*.92;
  vec3 sc=uSunCol/max(uSunCol.r,.001);
  c+=sc*(pow(mu,9.)*.2+pow(mu,60.)*.42+pow(mu,900.)*3.)*day;
  if(d.y>0.){
    vec2 p=d.xz/(d.y+.16);
    float n=texture(uNoise,p*.045+uTime*.0004).r*.62+texture(uNoise,p*.15+vec2(.3,uTime*.0009)).r*.28+texture(uNoise,p*.5).r*.1;
    float cov=mix(.52,.46,uBio);
    float cl=smoothstep(cov,cov+.2,n)*smoothstep(.0,.13,d.y);
    float thick=smoothstep(cov+.05,cov+.34,n);
    vec3 edge=sc*(.75+2.6*pow(mu,5.)+.5*side)*mix(1.,.75,t);
    vec3 core=mix(vec3(.42,.38,.44),vec3(.2,.19,.31),t);
    vec3 cc=mix(edge,core,thick*(1.-.55*pow(mu,3.)));
    c=mix(c,cc*day,cl*.82);
    if(night>.01){
      vec3 g=floor(d*210.); float st=step(.9972,h31(g))*(.4+.6*h31(g+7.));
      c+=st*night*(1.-cl)*1.3*smoothstep(.05,.3,d.y);
      float w=texture(uNoise,vec2(d.x*.32+uTime*.0012,.2)).r;
      float b=texture(uNoise,vec2(d.x*1.9+uTime*.003,uTime*.0007)).g;
      float curt=smoothstep(.11,0.,abs(d.y-.16-w*.42)-.03)*smoothstep(.3,.7,b);
      c+=curt*night*mix(vec3(.05,.75,.42),vec3(.35,.2,.8),sat(d.y*2.2-.4))*.55*(1.-cl*.6);
    }
  } else {
    // abaixo do horizonte: a cor que o chão devolve para o ambiente
    vec3 g=mix(vec3(.36,.19,.10),vec3(.72,.77,.88),uBio)*(hor*.55+zen*.35);
    c=mix(c,g,smoothstep(0.,-.12,d.y));
  }
  if(disc) c+=uSunCol*smoothstep(.9994,.9998,dot(d,uSunDir))*1.9*day;
  return mix(vec3(.74,.745,.76),c,uFx[4]);
}
`;
