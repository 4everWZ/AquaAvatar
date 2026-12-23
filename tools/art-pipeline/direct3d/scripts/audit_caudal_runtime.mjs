/** Model-space production caudal envelope audit. No GPU, assets or tracked output changes.
 * node --max-old-space-size=4096 tools/art-pipeline/direct3d/scripts/audit_caudal_runtime.mjs
 * Add --full-leaf to inspect every >=.5 leaf-weight, >=.8 caudal-weight vertex in idle/sit.
 * --stage water-silk (default) or another existing volume-graft variant.
 */
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {createMotionEngine} from '../../../../packages/motion-engine/index.mjs';
import {parseGlbBrowser} from '../../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
import {evaluatePoseWorldMatrices,prepareTailFloorSamples,getActivityAnchors,getTailSpan,createCaudalFrameLimiter} from '../../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
const root=fileURLToPath(new URL('../../../../',import.meta.url)),hz=60,rows=[],geometry=[];
const args=process.argv.slice(2),base=args.indexOf('--stage'),stage=base<0?'water-silk':args[base+1];
if(!/^[a-z][a-z0-9-]{1,45}$/.test(stage??''))throw Error('Select one existing volume-graft stage name.');
const exact=args.includes('--full-leaf');
const output=path.join(root,'.local','reviews','volume-graft','caudal-envelope-'+stage+(exact?'-full-leaf':'')+'.json');
const d=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i])),sub=(a,b)=>a.map((v,i)=>v-b[i]),dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),mag=a=>Math.hypot(...a),pos=(w,i)=>Array.from(w[i].slice(12,15));
const mul=(m,p)=>[0,1,2].map(k=>m[k]*p[0]+m[4+k]*p[1]+m[8+k]*p[2]+m[12+k]);
const stats=(xs)=>[Math.min(...xs),Math.max(...xs)];
const acts={micro:{lift:.008,extension:.003,curl:.010},lift:{lift:1,extension:1,curl:0},highCurl:{lift:1,extension:.2,curl:1},point:{lift:.6,extension:.2,curl:1,target:[.3,.55,-.22],wrapNormal:[0,0,1]},side:{lift:.2,extension:0,curl:-1}};
for(const form of ['chibi','mature']){
 const file=path.join(root,'.local','reviews','volume-graft',form,stage,'Aqua.glb'),a=parseGlbBrowser(fs.readFileSync(file));prepareTailFloorSamples(a);
 const index=n=>a.nodes.findIndex(v=>v.name===n),skin=a.skins[0],bind=evaluatePoseWorldMatrices(a.nodes,{}),span=getTailSpan(a.nodes,bind),chain=(form==='chibi'?['J_Opt_C_FoxTail1_01','J_Opt_C_FoxTail2_01','J_Opt_C_FoxTail3_01','J_Opt_C_FoxTail4_01','J_Opt_C_FoxTail5_01','J_Opt_C_FoxTail5_end_01']:Array.from({length:7},(_,i)=>'Aqua_caudal_0'+(i+1))).map(index);
 const leaves=(form==='chibi'?['Q fluke.L','Q fluke.R']:['Aqua_fluke.L','Aqua_fluke.R']).map(index),mask=new Set([...chain,...leaves]);
 const groups={all:[],leaf:[]}; const select=[];
 for(const p of a.meshes.flatMap(m=>m.primitives)){if(!p.joints||!p.weights)continue;for(let v=0;v<p.pos.length/3;v++){let ws=0,wt=0,wl=0;const inf=[];for(let i=4*v;i<4*v+4;i++){const k=p.joints[i],q=p.weights[i],j=skin.joints[k];if(!q||!skin.ibms[k])continue;ws+=q;if(mask.has(j))wt+=q;if(leaves.includes(j))wl+=q;inf.push([j,mul(skin.ibms[k],p.pos.subarray(v*3,v*3+3)),q]);}if(ws&&wt/ws>=.8){const g=inf.map(([k,p,q])=>[k,p,q/ws]);groups.all.push(g);if(wl/ws>=.5)groups.leaf.push(g);}}}
 function sample(w,inf){const p=[0,0,0];for(const [j,x,q] of inf){const y=mul(w[j],x);for(let k=0;k<3;k++)p[k]+=q*y[k]}return p;}
 const leafPoints=groups.leaf.map(g=>sample(bind,g)),leafExtent=[0,1,2].map(i=>stats(leafPoints.map(p=>p[i]))),height=a.height;
 // Cache representatives of every 1cm voxel of the baseline leaf, retaining both min/max y.
 const cells=new Map(),voxel=Math.max(.007,span.length/44);
 for(let i=0;i<groups.leaf.length;i++){const p=leafPoints[i],key=p.map(x=>Math.floor(x/voxel)).join(';');let c=cells.get(key);if(!c)c=[i,i];if(p[1]<leafPoints[c[0]][1])c[0]=i;if(p[1]>leafPoints[c[1]][1])c[1]=i;cells.set(key,c);}
 const sampledLeaf=exact?groups.leaf:Array.from(new Set([...cells.values()].flat())).map(i=>groups.leaf[i]);
 const hips=index(form==='chibi'?'J_Bip_C_Hips':'hips'),feet=(form==='chibi'?['J_Bip_L_Foot','J_Bip_R_Foot']:['foot.L','foot.R']).map(index);
 function bounds(w,g){
   const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity],cent=[0,0,0];
   for(const inf of g){const p=sample(w,inf);for(let k=0;k<3;k++){min[k]=Math.min(min[k],p[k]);max[k]=Math.max(max[k],p[k]);cent[k]+=p[k]/g.length;}}
   return {min,max,cent,pts:g.map(inf=>sample(w,inf))};
 }
 function frame(pose,act){
  const e=createMotionEngine({autoBlink:false}),limiter=createCaudalFrameLimiter(a);e.setIntent({prompt:pose,mood:'calm',spatialTarget:[0,0,0]});let f;for(let j=0;j<4*hz;j++)f=limiter.apply(e.step(1/hz),1/hz);if(pose==='walk')e.setTarget([.8,0,.4]);
  const b=[];let last,lastPoints;
  for(let j=0;j<=3*hz;j++){
    if(j===3 && act==='touch')e.noteTouch('tail');else if(j===3&&act)e.setTailIntent(acts[act]); if(j===93)e.setTailIntent(null);
    f=limiter.apply(e.step(1/hz),1/hz);const w=evaluatePoseWorldMatrices(a.nodes,f),an=getActivityAnchors(a.nodes,w,f),leaf=bounds(w,sampledLeaf);
    const chainPts=chain.map(i=>pos(w,i)),delta=[];for(let k=1;k+1<chainPts.length;k++){const v=sub(chainPts[k],chainPts[k-1]),u=sub(chainPts[k+1],chainPts[k]);delta.push(Math.acos(Math.max(-1,Math.min(1,dot(v,u)/mag(v)/mag(u))))*180/Math.PI)}
    b.push({t:j/hz,root:chainPts[0],hip:pos(w,hips),feet:feet.map(i=>pos(w,i)),hands:an.hands,seat:an.seat,leaf,delta,absSpeed:last?d(last,leaf.cent)*hz:0,outerSpeed:lastPoints?Math.max(...lastPoints.map((p,i)=>d(p,leaf.pts[i])*hz)):0});last=leaf.cent;lastPoints=leaf.pts;
  }return b;
 }
 const geo={form,height,span,leafExtent,vertices:groups.leaf.length,sampled:sampledLeaf.length};
 geometry.push(geo);console.log(JSON.stringify({geo}));
 for(const p of (exact?['idle','sit']:['idle','sit','read','walk'])){
   const base=frame(p,null);
   for(const act of (exact?[null,'micro','touch','lift','point']:[null,'micro','touch','lift','highCurl','point','side'])){
     const frames=act?frame(p,act):base,max=(f)=>Math.max(...frames.map(f)),min=(f)=>Math.min(...frames.map(f)),r={form,p,act,highestLeaf:max(f=>f.leaf.max[1]),lowestLeaf:min(f=>f.leaf.min[1]),maxAboveHip:max(f=>f.leaf.max[1]-f.hip[1]),maxAboveSeam:max(f=>f.leaf.max[1]-f.root[1]),minAft:min(f=>f.root[2]-f.leaf.cent[2]),peakLeafDelta:max((f)=>d(f.leaf.cent,base[Math.round(f.t*hz)].leaf.cent)),maxSpeed:max(f=>f.absSpeed),maxOuterSpeed:max(f=>f.outerSpeed),maxAddedOuterSpeed:Math.max(...frames.slice(1).map((f,k)=>{let peak=0,old=frames[k],baseline=base[k+1],prior=base[k];for(let i=0;i<f.leaf.pts.length;i++){const a=sub(f.leaf.pts[i],baseline.leaf.pts[i]),b=sub(old.leaf.pts[i],prior.leaf.pts[i]);peak=Math.max(peak,d(a,b)*hz)}return peak;})),maxAngle:max(f=>Math.max(...f.delta)),maxHipDelta:max(f=>d(f.hip,base[Math.round(f.t*hz)].hip)),maxHandDelta:max(f=>Math.max(...f.hands.map((v,i)=>d(v,base[Math.round(f.t*hz)].hands[i])))),maxFootDelta:max(f=>Math.max(...f.feet.map((v,i)=>d(v,base[Math.round(f.t*hz)].feet[i]))))};
     rows.push(r);console.log(JSON.stringify(r));
   }
 }
}
fs.writeFileSync(output,JSON.stringify({stage,exact,hz,geometry,rows},null,2));console.log(output);
