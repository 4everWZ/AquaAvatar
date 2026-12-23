// Matched counterfactuals on each real rig: press two sites on the same leaf and the opposite leaf.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {parseGlbBrowser} from '../../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
import {createCaudalFrameLimiter,evaluatePoseWorldMatrices} from '../../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {elasticGeometry,elasticProfile} from '../../../../packages/aqua-avatar-runtime/src/caudal_elastic.mjs';
import {createFlukeProbe} from '../../../../packages/aqua-avatar-runtime/src/fluke_contact.mjs';
import {materialHit} from '../../../../packages/aqua-avatar-runtime/src/leaf_indentation.mjs';
import {createMotionEngine} from '../../../../packages/motion-engine/index.mjs';
const root=fileURLToPath(new URL('../../../../.local/reviews/volume-graft/',import.meta.url));
const outArg=process.argv[2];if(!outArg)throw Error('Pass a new JSON path within .local/reviews.');
const out=path.resolve(outArg),reviews=fs.realpathSync(path.join(root,'..')),relative=path.relative(reviews,fs.realpathSync(path.dirname(out)));
if(relative.startsWith('..')||path.isAbsolute(relative)||fs.existsSync(out))throw Error('Choose a new result under .local/reviews.');
const add=(a,b)=>a.map((x,i)=>x+b[i]),sub=(a,b)=>a.map((x,i)=>x-b[i]),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],norm=a=>Math.hypot(...a),scale=(a,s)=>a.map(x=>x*s),dist=(a,b)=>norm(sub(a,b));
const rows=[];
for(const form of ['chibi','mature']){
 const asset=parseGlbBrowser(fs.readFileSync(root+form+'/water-silk/Aqua.glb')),skin=asset.skins[0];
 function initialize(){const e=createMotionEngine({autoBlink:false}),l=createCaudalFrameLimiter(asset,{elastic:true});e.setIntent({prompt:'idle',mood:'calm',spatialTarget:[0,0,0]});let f,w;for(let i=0;i<240;i++){f=l.apply(e.step(1/60),1/60);w=evaluatePoseWorldMatrices(asset.nodes,f);}return {e,l,f,w};}
 const init=initialize(),g=elasticGeometry(asset),p=asset.meshes[g.mesh].primitives[g.primitive],probe=createFlukeProbe(asset),mat=g.indentation?.material;
 assert.ok(mat&&probe);
 const n=p.pos.length/3,terms=[];
 for(let i=0;i<n;i++){const v=p.pos.subarray(3*i,3*i+3),inf=[];let total=0;for(let k=4*i;k<4*i+4;k++){const q=p.weights[k],j=p.joints[k],m=skin.ibms[j];if(!q)continue;total+=q;inf.push([skin.joints[j],[0,1,2].map(a=>m[a]*v[0]+m[a+4]*v[1]+m[a+8]*v[2]+m[a+12]),q]);}terms.push(inf.map(([j,v,q])=>[j,v,q/total]));}
 function one(w,i){const v=[0,0,0];for(const [j,p,q] of terms[i]){const m=w[j];for(let a=0;a<3;a++)v[a]+=q*(m[a]*p[0]+m[a+4]*p[1]+m[a+8]*p[2]+m[a+12]);}return v;}
 const base=terms.map((_,i)=>one(init.w,i));
 const hits={};
 for(const [label,side,target] of [['negRoot',-1,.38],['negTip',-1,.84],['posTip',1,.84]]){
  let candidates=[];
  for(let j=0;j<p.idx.length;j+=3){const tri=j/3,ids=[p.idx[j],p.idx[j+1],p.idx[j+2]];if(g.sideOfTriangle(tri)!==(side<0?'negative-x':'positive-x'))continue;
   const v=ids.map(i=>base[i]),m=[0,1,2,3].map(k=>ids.reduce((s,i)=>s+mat[4*i+k]/3,0)),no=cross(sub(v[1],v[0]),sub(v[2],v[0])),len=norm(no);
   if(len<2e-6||no[1]/len<.45||m[2]<.65||m[3]<.008)continue;
   const score=Math.abs(Math.abs(m[0])-target)*3+Math.abs(m[1]-.5)+.3*(1-m[2]);
   candidates.push({tri,ids,m,score,p:v.reduce((a,b)=>add(a,scale(b,1/3)),[0,0,0])});
  }
  candidates.sort((a,b)=>a.score-b.score);let hit,material;
  for(const c of candidates.slice(0,20)){
   hit=probe.ray(init.w,[c.p[0],c.p[1]+.25,c.p[2]],[0,-1,0],null);
   material=materialHit(g,hit,0,1);if(material&&material.side===side&&Math.abs(material.s-target)<.12&&material.d>.65)break;
  }
  assert.ok(material&&Math.abs(material.s-target)<.12,form+label+JSON.stringify(material));hits[label]={hit,material};
 }
 // Matched actual model and engine; only localized contact point changes.
 for(const [label,{hit,material}] of Object.entries(hits)){
  const {e,l}=initialize();assert.ok(l.noteElasticHit(hit,1));
  let peak=null,peakPos=null,prior=null,speed=0,settle=null;
  const marks=[];
  for(let j=0;j<=150;j++){
   const f=l.apply(e.step(1/60),1/60),w=evaluatePoseWorldMatrices(asset.nodes,f),profile=elasticProfile(asset,f);
   if(profile?.state.presses?.length){const depth=profile.state.presses[0].depth;if(!peak||Math.abs(depth)>Math.abs(peak.depth))peak={j,depth,profile,w};}
   if(j%10===0){let mx=0;for(let i=0;i<n;i+=23){const v=one(w,i),q=profile?profile.warpVertex(g.mesh,g.primitive,i,v):v;mx=Math.max(mx,dist(v,q));}marks.push({j,max:mm(mx)});}
   if(j===150)settle=profile?.state.presses?.length??0;
  }
  assert.ok(peak);
  const a=terms.map((_,i)=>one(peak.w,i)),b=a.map((v,i)=>peak.profile.warpVertex(g.mesh,g.primitive,i,v)),delta=b.map((v,i)=>dist(v,a[i]));
  const at=(s,c,d)=>{let best=Infinity,which=-1;for(let i=0;i<n;i++){const v=mat.subarray(4*i,4*i+4),r=Math.hypot((v[0]-s)*3,v[1]-c,v[2]-d);if(r<best){best=r;which=i;}}return {vertex:which,delta:mm(delta[which])};};
  const marker={};for(const [k,{material:m}] of Object.entries(hits))marker[k]=at(m.side*m.s,m.c,m.d);
  const maxOther=delta.reduce((m,x,i)=>mat[4*i]*material.side<0?Math.max(m,x):m,0);
  const minFloor=b.reduce((m,v)=>Math.min(m,v[1]),Infinity);
  const minBefore=a.reduce((m,v)=>Math.min(m,v[1]),Infinity);
  // True postwarp displacement on barycentric hit face, not nearest pivot.
  const hitDelta=norm(hit.indices.reduce((v,i,k)=>add(v,scale(sub(b[i],a[i]),hit.barycentric[k])),[0,0,0]));
  const result={form,label,material,hit:{triangle:hit.triangle,point:hit.point,normal:hit.normal,barycentric:hit.barycentric},peak:{tick:peak.j,depth:mm(peak.depth),hitDelta:mm(hitDelta),max:mm(Math.max(...delta)),maxOther:mm(maxOther),minBefore:mm(minBefore),minFloor:mm(minFloor),marker},settle,marks};
  console.log(JSON.stringify(result));rows.push(result);
  assert.ok(result.peak.hitDelta>2&&result.peak.hitDelta<12&&result.peak.maxOther<.001&&settle===0);
 }
}
fs.writeFileSync(out,JSON.stringify(rows,null,2)+'\n',{flag:'wx'});
function mm(x){return x*1000;}
