import {SKIN_LIGHT} from './figure_finish.mjs';

export const figureVertex = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNrm; layout(location=2) in vec2 aUv;
layout(location=3) in uvec4 aJ; layout(location=4) in vec4 aW; layout(location=5) in vec4 aCol;
layout(location=6) in vec3 aContact; out vec2 vContact; flat out float vRegion;
layout(location=15) in vec2 aHand;out vec2 vHand;
layout(location=7) in float aTailU;
layout(location=8) in float aLeafArc;layout(location=9) in vec3 aGradTail;
layout(location=10) in vec3 aGradArc;
layout(location=11) in vec4 aLeafMaterial;
layout(location=12) in vec3 aGradSpan;layout(location=13) in vec3 aGradChord;layout(location=14) in vec3 aGradDorsal;
uniform int uPressCount;uniform vec4 uPressCenter[4],uPressShape[4];uniform vec3 uPressDir[4];
uniform int uElEnabled,uElGround,uElN;
uniform vec3 uElCenter;uniform vec2 uElYaw,uElFloor;uniform vec4 uElBow;
uniform float uElChord,uElShaft[7];uniform vec4 uElLeaf[2];uniform sampler2D uElTable;
uniform mat4 uVP; uniform mat4 uModel; uniform sampler2D uJTex; uniform int uJCnt; uniform int uSkin; uniform int uHasCol; uniform float uOut;
out vec3 vN; out vec3 vP; out vec2 vUv; out vec4 vCol;
mat4 fJ(uint idx){
  int j = int(min(idx, uint(max(0, uJCnt - 1))));
  return mat4(texelFetch(uJTex,ivec2(0,j),0), texelFetch(uJTex,ivec2(1,j),0), texelFetch(uJTex,ivec2(2,j),0), texelFetch(uJTex,ivec2(3,j),0));
}
float elEase(float x){x=clamp(x,0.,1.);return x*x*x*(10.+x*(-15.+6.*x));}
vec3 localPress(vec4 m,float u){
  vec3 outp=vec3(0.);float side=m.x<0.?-1.:1.,gate=elEase((u-.65)/.2)*elEase((abs(m.x)-.16)/.09);
  for(int i=0;i<4;i++){
    if(i>=uPressCount)break;
    vec4 q=uPressCenter[i],s=uPressShape[i];if(q.x!=side)continue;
    float r=length(vec2((abs(m.x)-q.y)/s.x,(m.y-q.z)/s.y));
    float center=1.-elEase(r),ring=.12*elEase((r-.65)/.27)*(1.-elEase((r-.95)/.40));
    float face=1.-elEase(abs(m.z-q.w)/.62);
    float v=clamp(s.z,-m.w*.04,m.w*.16)*(center-ring)*face*gate;
    outp+=uPressDir[i]*v;
  }return outp;
}
vec3 elWarp(vec3 p,float u,float arc,vec4 material){
  vec3 d=p-uElCenter;
  float x=d.x*uElYaw.x-d.z*uElYaw.y,z=d.x*uElYaw.y+d.z*uElYaw.x,ax=abs(x);
  int l=x<0.?0:1;vec4 v=uElLeaf[l];
  float us=ax/v.w,gate=elEase((us-.19)/.72),region=elEase((u-.68)/.25);
  float c=v.x*gate*region,sc=inversesqrt(1.-c),base=ax/v.w*128.;
  int i=int(clamp(floor(base),0.,127.));float a=clamp(base-float(i),0.,1.);
  float dv=mix(texelFetch(uElTable,ivec2(i,l),0).r,texelFetch(uElTable,ivec2(i+1,l),0).r,a);
  dv+=max(0.,ax-v.w)*inversesqrt(1.-v.x);
  float q=clamp(u,0.,1.)*float(uElN-1);int k=int(floor(q));
  float shaft=mix(uElShaft[k],uElShaft[min(k+1,uElN-1)],q-float(k));
  float vert=(1.-gate*region)*shaft*elEase((u-.22)/.20)+gate*region*(v.y*pow(clamp(us,0.,1.),2.)+v.z*(arc<0.?clamp(z/uElChord,-1.,1.):arc));
  float y=p.y;
  float ref=uElCenter.y*(1.-uElFloor[l]);
  if(uElGround==0||y>=0.)y=ref+(y-ref)*(1.-c);
  if(uElGround>0&&y>=0.&&vert<0.)vert=y>1e-8?y*tanh(vert/y):0.;
  y+=vert;float xx=(x<0.?-1.:1.)*mix(ax,dv,region),zz=z*sc;
  float t=clamp((u-uElBow.z)*uElBow.w,0.,1.);float b=16.*t*t*(1.-t)*(1.-t);
  vec3 press=localPress(material,u);
  if(uElGround>0&&y>=0.&&press.y<0.)press.y=y>1e-8?y*tanh(press.y/y):0.;
  return vec3(uElCenter.x+(xx+press.x)*uElYaw.x+(zz+press.z)*uElYaw.y+b*uElBow.x,y+press.y,uElCenter.z-(xx+press.x)*uElYaw.y+(zz+press.z)*uElYaw.x+b*uElBow.y);
}
void main(){
  mat4 sm = uModel;
  if(uSkin>0 && uJCnt>0){ float ws=aW.x+aW.y+aW.z+aW.w; if(ws>0.0001){ vec4 w=aW/ws;
    sm = fJ(aJ.x)*w.x + fJ(aJ.y)*w.y + fJ(aJ.z)*w.z + fJ(aJ.w)*w.w; } }
  vec4 wp=sm*vec4(aPos,1.0);
  vec3 rawN=mat3(sm)*aNrm;
  vec3 wn=length(rawN)>1e-6?normalize(rawN):vec3(0.0,1.0,0.0);
  if(uElEnabled>0&&aTailU>=0.){
    vec3 a=abs(wn.y)<.9?normalize(cross(wn,vec3(0.,1.,0.))):normalize(cross(wn,vec3(1.,0.,0.)));
    vec3 b=cross(wn,a),p=elWarp(wp.xyz,aTailU,aLeafArc,aLeafMaterial);
    mat3 linear=mat3(sm);mat3 cov=abs(determinant(linear))>1e-7?transpose(inverse(linear)):mat3(1.);
    vec3 du=cov*aGradTail,dc=cov*aGradArc;float e=.001;
    vec3 ds=cov*aGradSpan,dh=cov*aGradChord,dd=cov*aGradDorsal;
    vec4 ma=aLeafMaterial+vec4(dot(ds,a),dot(dh,a),dot(dd,a),0.)*e,mb=aLeafMaterial+vec4(dot(ds,b),dot(dh,b),dot(dd,b),0.)*e;
    ma.xyz=clamp(ma.xyz,vec3(-1.,0.,0.),vec3(1.));mb.xyz=clamp(mb.xyz,vec3(-1.,0.,0.),vec3(1.));
    vec3 pa=elWarp(wp.xyz+a*e,aTailU+dot(du,a)*e,aLeafArc<0.?-1.:max(0.,aLeafArc+dot(dc,a)*e),ma);
    vec3 pb=elWarp(wp.xyz+b*e,aTailU+dot(du,b)*e,aLeafArc<0.?-1.:max(0.,aLeafArc+dot(dc,b)*e),mb);
    vec3 n=cross(pa-p,pb-p);
    if(length(n)>1e-10)wn=normalize(n);wp.xyz=p;
  }
  if(uOut>0.0) wp.xyz += wn*uOut;
  vHand=aHand;vContact=aContact.xy;vRegion=aContact.z; vP=wp.xyz; vN=wn; vUv=aUv; vCol=uHasCol>0?aCol:vec4(1.0); gl_Position=uVP*wp;
}`;
export const figureFragment = (high,qRearHair=false) => `#version 300 es
precision highp float;
in vec3 vN; in vec3 vP; in vec2 vUv; in vec4 vCol; in vec2 vContact;flat in float vRegion;in vec2 vHand;
${high ? 'uniform bool uFigureSkin;' : ''}uniform int uContact;
uniform vec4 uAirSphere;
uniform vec4 uCol; uniform sampler2D uTex; uniform int uHasTex;
uniform int uAMode; uniform float uACut;${qRearHair ? 'uniform bool uQRearPaint; uniform sampler2D uQRearTex;' : ''}
uniform vec3 uL; uniform vec3 uCam; uniform float uIsOut;
out vec4 fc;
void main(){
  vec4 tc=uHasTex>0?texture(uTex,vUv):vec4(1.0);
  float a=tc.a*uCol.a*vCol.a;
  if(uAMode==1){ if(a<uACut) discard; a=1.0; }
  else if(uAMode==2){ if(a<0.02) discard; }
  else { a=1.0; }
  if(uContact>0){
    if(a<=6.0/255.0)discard;
    if(uContact==3){fc=vec4(.5,0.,.5,1.);return;} // hand bubble ID only
    if(uContact==4||uContact==5){
      vec3 q=(vP-uAirSphere.xyz)/uAirSphere.w;
      // Other opaque skin/clothes still write depth and zero alpha, so a hidden
      // hand, a back-facing outline or a projected near-miss cannot pass.
      bool hit=(uContact==4?vHand.x:vHand.y)>.99&&dot(q,q)<=1.0;
      fc=hit?vec4(q*.5+.5,1.):vec4(0.);return;
    }
    float body=max(0.0,1.0-vContact.x-vContact.y);
    vec3 id=uContact==2?vec3(1.0):vContact.x>body&&vContact.x>=vContact.y?vec3(1,0,vRegion):vContact.y>body?vec3(0,vRegion,1):vec3(0,1,vRegion);
    fc=vec4(id,a);return;
  }
  if(uIsOut<-.5){
    vec3 N=normalize(vN),V=normalize(uCam-vP),L=normalize(vec3(-.5,.75,.65));
    float rim=pow(1.0-max(dot(N,V),0.0),1.7),glint=smoothstep(.962,.994,dot(N,normalize(V+L)));
    vec3 film=mix(vec3(.48,.87,.99),vec3(.85,.7,1.),smoothstep(-.65,.55,N.x-N.y));
    if(uIsOut < -1.5){
      // A split dark/light film rim stays legible on the desktop at a few pixels across.
      // Its transparent interior and the original colliding sphere are unchanged.
      float edge=smoothstep(.02,.53,rim),lit=smoothstep(-.35,.55,dot(N,L));
      film=mix(film,mix(vec3(.14,.31,.55),vec3(.35,.78,.93),lit),edge);
      fc=vec4(mix(film,vec3(1.),glint),min(.96,.16+.70*edge+.80*glint));return;
    }
    fc=vec4(mix(film,vec3(1.),glint),min(.95,.19+.68*rim+.70*glint));return;
  }
  if(uIsOut>0.5){ fc=vec4(0.102,0.137,0.259,1.0); return; }
  ${high ? SKIN_LIGHT : ''}${qRearHair ? `vec3 alb;
  if(uQRearPaint){
    vec3 oldRgb=tc.rgb*uCol.rgb;
    vec3 newRgb=texture(uQRearTex,vCol.xy).rgb*uCol.rgb;
    alb=mix(oldRgb,newRgb,step(.5,vCol.z));
  }else alb=tc.rgb*uCol.rgb*vCol.rgb;` : 'vec3 alb=tc.rgb*uCol.rgb*vCol.rgb;'}
  vec3 N=normalize(vN); vec3 L=normalize(uL); vec3 V=normalize(uCam-vP);
  float cel=smoothstep(0.46,0.52,dot(N,L)*0.5+0.5);
  vec3 col=mix(alb*vec3(0.76,0.82,0.94),alb,cel);
  col+=vec3(0.61,0.91,0.97)*smoothstep(0.55,0.88,pow(clamp(1.0-max(dot(N,V),0.0),0.0,1.0),3.0))*0.20;
  fc=vec4(col,a);
}`;
