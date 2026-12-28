import * as T from '../vendor/three.module.min.js';

// 1 e 2. Ruído procedural e mapa de normais: as texturas nascem na placa de vídeo, sem nenhuma imagem baixada.
const NOISE = /* glsl */`
varying vec2 vUv;
float sat1(float x){ return clamp(x,0.,1.); }
uint hu(uvec2 q){ q=1103515245U*((q>>1U)^(q.yx)); return 1103515245U*((q.x)^(q.y>>3U)); }
float h1(vec2 p,float per){ p=mod(p,per); uint n=hu(uvec2(p)+uvec2(17U,59U)); return float(n>>8U)/16777215.; }
vec2 h2(vec2 p,float per){ return vec2(h1(p,per),h1(p+vec2(37.,91.)*per+vec2(3.,7.),per*1.)*.999); }
float vn(vec2 p,float per){ vec2 i=floor(p),f=fract(p); f=f*f*f*(f*(f*6.-15.)+10.);
  return mix(mix(h1(i,per),h1(i+vec2(1,0),per),f.x),mix(h1(i+vec2(0,1),per),h1(i+vec2(1,1),per),f.x),f.y); }
float fb(vec2 u,float per,int o){ float a=.5,s=0.,n=0.; for(int i=0;i<o;i++){ s+=a*vn(u*per+float(i)*13.,per); n+=a; a*=.52; per*=2.; } return s/n; }
vec2 vor(vec2 u,float per){ vec2 p=u*per,i=floor(p),f=fract(p); float a=8.,b=8.;
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec2 g=vec2(x,y); vec2 c=i+g; vec2 o=vec2(h1(c,per),h1(c+11.,per)); vec2 r=g+o-f; float d=dot(r,r); if(d<a){b=a;a=d;}else if(d<b)b=d; }
  return sqrt(vec2(a,b)); }
float cracks(vec2 u){ vec2 w=vec2(fb(u,16.,3),fb(u+.37,16.,3))-.5; vec2 v=vor(u+w*.035,14.); return smoothstep(0.,.12,v.y-v.x); }
float pebbles(vec2 u){ vec2 v=vor(u,56.); float a=sat1(1.-v.x*1.9); vec2 w=vor(u+.5,22.); return max(a*a*.6*step(.45,vn(u*20.,20.)),pow(sat1(1.-w.x*2.4),1.5)); }
float ripples(vec2 u){ float w=fb(u,6.,4); return .5+.5*sin((u.y*14.+w*3.2)*6.28318); }
`;
const VS = 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }';

export function makeTextures(renderer, size) {
  const cam = new T.Camera(), geo = new T.PlaneGeometry(2, 2);
  const bake = (frag) => {
    const rt = new T.WebGLRenderTarget(size, size, { depthBuffer: false, generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter, magFilter: T.LinearFilter, wrapS: T.RepeatWrapping, wrapT: T.RepeatWrapping, anisotropy: 4 });
    const m = new T.ShaderMaterial({ vertexShader: VS, fragmentShader: NOISE + frag, depthTest: false, depthWrite: false });
    const mesh = new T.Mesh(geo, m); mesh.frustumCulled = false;
    renderer.setRenderTarget(rt); renderer.render(mesh, cam); renderer.setRenderTarget(null);
    m.dispose();
    return rt.texture;
  };
  const noise = bake(`void main(){ vec2 u=vUv; float f=smoothstep(.22,.78,fb(u,6.,6)); gl_FragColor=vec4(f,ripples(u),cracks(u),fb(u+.21,48.,4)); }`);
  const norm = bake(`
    float he(vec2 u){ return fb(u,10.,6)*2.4+pebbles(u)*.75+cracks(u)*.42+fb(u,90.,3)*.35; }
    float hs(vec2 u){ return fb(u,5.,5)*3.2+ripples(u)*.42+fb(u,110.,2)*.22; }
    void main(){ vec2 e=vec2(1./${size}.,0.),u=vUv; float k=${(size / 1024).toFixed(3)}*7.;
      vec4 n=vec4(he(u+e)-he(u-e),he(u+e.yx)-he(u-e.yx),hs(u+e)-hs(u-e),hs(u+e.yx)-hs(u-e.yx))*k;
      gl_FragColor=vec4(n.xy/sqrt(1.+dot(n.xy,n.xy)),n.zw/sqrt(1.+dot(n.zw,n.zw)))*.5+.5; }`);
  // cascalho: pedrinhas arredondadas de três tamanhos. RG = inclinação, B = altura do cascalho, A = altura da terra
  const grav = bake(`
    float peb(vec2 u,float n,float k){ vec2 w=u+(vec2(vn(u*n*2.,n*2.),vn(u*n*2.+5.,n*2.))-.5)*.5/n; vec2 v=vor(w,n); float e=v.y-v.x, z=.18+.42*vn(u*n*.5+3.,n*.5); return smoothstep(0.,.16,e)*smoothstep(z,z*.45,v.x)*(.55+.45*vn(u*n*.5+9.,n*.5)); }
    float hg(vec2 u){ float a=peb(u,14.,0.), b=peb(u+.31,34.,0.), c=peb(u+.77,78.,0.); return max(a,max(b*.66,c*.42))*.8+fb(u,60.,4)*.24; }
    float ht(vec2 u){ return fb(u,12.,5)*.62+fb(u+.4,60.,3)*.26+pebbles(u)*.3; }
    void main(){ vec2 e=vec2(1./${size}.,0.),u=vUv; vec2 n=vec2(hg(u+e)-hg(u-e),hg(u+e.yx)-hg(u-e.yx))*${(size / 1024 * 11).toFixed(2)}; gl_FragColor=vec4(n/sqrt(1.+dot(n,n))*.5+.5,hg(u),clamp(ht(u),0.,1.)); }`);
  return { noise, norm, grav };
}
