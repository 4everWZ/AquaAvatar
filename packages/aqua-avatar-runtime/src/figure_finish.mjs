// Optional local desktop finish: two named Mature skin surfaces and shoe-floor proximity.
// No atlas/eye remapping, new textures, source geometry, room shadows, or hit-test pixels.
import {footSkinSamples} from './sole_probe.mjs';
import {matrixMultiply,matrixTRS} from './pose_math.mjs';
export const SKIN_LIGHT=`if(uFigureSkin){
 vec3 skin=tc.rgb*uCol.rgb*vCol.rgb,N=normalize(vN),L=normalize(uL),V=normalize(uCam-vP);
 float wrap=smoothstep(-.55,.43,dot(N,L)),nv=max(dot(N,V),0.);
 float sheen=pow(1.-nv,2.)*(.35+.65*smoothstep(-.38,.62,dot(N,L)));
 float glaze=(.0102*pow(max(0.,dot(N,normalize(L+V))),12.)+.006*sheen)
  *(.09+.91*smoothstep(.035,.69,dot(skin,vec3(.2126,.7152,.0722))));
 vec3 lin=skin*skin,shade=mix(vec3(.86,.76,.78),vec3(1.),wrap);
 fc=vec4(sqrt(clamp(mix(lin*shade*shade,mix(lin,vec3(1.,.7056,.5776),.4),glaze),0.,1.)),a);return;
}`;
const matureSkinNames=new Set(['Material_skin_unified','Aqua mature | skin below knee']);
// Local material path only; no extra shader, texture, foot geometry or drawing.
export function createMatureSkinFinish(gl,bodyProgram){
 let last=-1,classified=[],names=[];
 const skin=gl.getUniformLocation(bodyProgram,'uFigureSkin');
 if(skin===null)throw Error('Mature skin uniform unavailable');
 return {setAsset(a){classified=a.materials.map(m=>matureSkinNames.has(m.name));names=a.materials.filter((_,i)=>classified[i]).map(m=>m.name);last=-1;},
   material(i,enabled=true){const n=+(enabled&&(classified[i]??false));if(n!==last){gl.uniform1i(skin,n);last=n;}},
   info(){return {skinMaterialNames:[...names],floorProgram:false};},dispose(){}};
}
const sides=['L','R'];
function bindWorld(nodes){
 const out=[];function solve(i){if(out[i])return out[i];const n=nodes[i],m=n.m??new Float32Array(16);
  if(!n.m)matrixTRS(m,n.t,n.r,n.s);if(n.parent<0)return out[i]=m;
  const w=new Float32Array(16);matrixMultiply(w,solve(n.parent),m);return out[i]=w;}
 nodes.forEach((_,i)=>solve(i));return out;
}
function xyz(ts,world){let x=0,y=0,z=0;for(const [i,a,b,c,w] of ts){const m=world[i];
 x+=m[0]*a+m[4]*b+m[8]*c+m[12]*w;y+=m[1]*a+m[5]*b+m[9]*c+m[13]*w;z+=m[2]*a+m[6]*b+m[10]*c+m[14]*w;}return [x,y,z];}
function bindPatches(asset){
 if(asset.skins.length!==1)return null;
 const feet=Object.fromEntries(sides.map(s=>[s,asset.nodes.findIndex(n=>n.name==='J_Bip_'+s+'_Foot'||n.name==='foot.'+s)]));
 if(Object.values(feet).some(i=>i<0))return null;
 const rows=footSkinSamples(asset,feet,m=>!!m&&/Patent shoes|Shoes_01_CLOTH/i.test(m.name));
 const w=bindWorld(asset.nodes);
 return sides.map(side=>{const p=rows[side].map(term=>({term,xyz:xyz(term,w)}));
  if(!p.length)return null;const floor=Math.min(...p.map(q=>q.xyz[1]));
  const lo=p.filter(q=>q.xyz[1]<floor+.008*asset.height).sort((a,b)=>a.xyz[2]-b.xyz[2]);
  if(lo.length<3)return null;return [0,.2,.4,.6,.8,1].map(f=>lo[Math.round(f*(lo.length-1))].term);
 });
}
const VS=`#version 300 es
precision highp float;uniform mat4 P;uniform vec4 A[2];uniform float h;uniform float invH;out vec2 q;out float strength;
void main(){int k=gl_VertexID/6,j=gl_VertexID%6;
 q=vec2((j==0||j==3||j==5)?-1.:1.,(j==0||j==1||j==3)?-1.:1.);
 vec4 s=A[k];vec3 v=vec3(s.x+q.x*h*.074,0.,s.z+q.y*h*.117);
 gl_Position=P*vec4(v,1.);gl_Position.y+=q.y*2.8*invH*gl_Position.w;strength=s.w;}`;
const FS=`#version 300 es
precision mediump float;in vec2 q;in float strength;out vec4 c;
void main(){float r=dot(q,q),a=strength*max(0.,(exp(-2.8*r)-.06081)/.93919);c=vec4(vec3(.12,.15,.23)*a,a);}`;
const smooth=(a,b,x)=>{const t=Math.min(1,Math.max(0,(x-a)/(b-a)));return t*t*(3-2*t);};
export function includesVirtualFloor(pose){
 const rootY=pose.rootPosition?.[1];
 const inLandingContact=pose.locomotion==='landing'&&Number.isFinite(rootY)&&rootY<=.004
  &&(pose.footContacts?.L?.planted===true||pose.footContacts?.R?.planted===true);
 return !(pose.activityPose?.seated>.1)&&(pose.locomotion==='ground'||pose.locomotion==='run'||inLandingContact);
}
export function shoePatchOpacity(signedHeightRatio,planted){
 return planted===true&&Number.isFinite(signedHeightRatio)
  ? .23*smooth(-.018,-.003,signedHeightRatio)*(1-smooth(.004,.032,signedHeightRatio)):0;
}
export function createFigureFinish(gl,compile,bodyProgram,observe){
 let feet=null,last=-1,classified=[];
 const skin=gl.getUniformLocation(bodyProgram,'uFigureSkin');
 const p=gl.createProgram(),v=compile(gl.VERTEX_SHADER,VS),f=compile(gl.FRAGMENT_SHADER,FS);if(!v||!f)throw Error('figure floor shader');
 gl.attachShader(p,v);gl.attachShader(p,f);gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error('figure floor link');
 const L=Object.fromEntries(['P','A[0]','h','invH'].map(k=>[k,gl.getUniformLocation(p,k)])), packed=new Float32Array(8);
 return {setAsset(a){feet=bindPatches(a);classified=a.materials.map(m=>matureSkinNames.has(m.name));last=-1;},
 material(i){const n=+(classified[i]??false);if(n!==last){gl.uniform1i(skin,n);last=n;}},
 draw(world,pose,vp,h,pixelHeight){
  const rootY=pose.rootPosition?.[1];
  if(!feet||!includesVirtualFloor(pose)){observe?.({gate:'off',locomotion:pose.locomotion,rootY});return;}
  let any=false;for(let i=0;i<2;i++){const ts=feet[i];if(!ts){packed[i*4+3]=0;continue;}
   let x=0,y=Infinity,z=0;for(const t of ts){const q=xyz(t,world);x+=q[0];y=Math.min(y,q[1]);z+=q[2];}
   const signed=y/h, pl=pose.footContacts?.[sides[i]]?.planted===true;
   // A contact patch belongs only to a planted, near-floor sole. An airborne host has no desktop receiver.
   const alpha=shoePatchOpacity(signed,pl);
   packed[i*4]=x/ts.length;packed[i*4+1]=y;packed[i*4+2]=z/ts.length;packed[i*4+3]=alpha;any||=alpha>.002;
  }
  observe?.({gate:any?'draw':'empty',locomotion:pose.locomotion,rootY,points:Array.from(packed),height:h});
  if(!any)return;
  gl.useProgram(p);gl.disable(gl.CULL_FACE);gl.disable(gl.DEPTH_TEST);gl.depthMask(false);gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  gl.uniformMatrix4fv(L.P,false,vp);gl.uniform4fv(L['A[0]'],packed);gl.uniform1f(L.h,h);gl.uniform1f(L.invH,1/pixelHeight);
  gl.bindVertexArray(null);gl.drawArrays(gl.TRIANGLES,0,12);
 },dispose(){gl.deleteProgram(p);gl.deleteShader(v);gl.deleteShader(f);}};
}
