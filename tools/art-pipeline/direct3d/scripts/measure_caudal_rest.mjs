// Measure real weighted fluke skin at rest, through one small intention, on touch and after release.
import fs from 'node:fs';
import {createMotionEngine} from '../../../../packages/motion-engine/index.mjs';
import {parseGlbBrowser} from '../../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
import {evaluatePoseWorldMatrices,prepareTailFloorSamples,getActivityAnchors,createCaudalFrameLimiter} from '../../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../../../../',import.meta.url));
const variant=process.argv[2]||'water-silk';
if(!['lining-fit','water-silk'].includes(variant))throw Error('expected lining-fit or water-silk');
const hz=120,hold=1.5,params=[[.008,.003,.010],[.015,0,0]];
const sub=(a,b)=>a.map((v,i)=>v-b[i]),d=(a,b)=>Math.hypot(...sub(a,b)),mag=a=>Math.hypot(...a),dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),pos=(w,i)=>Array.from(w[i].slice(12,15)),maxD=(a,b)=>Math.max(...a.map((v,i)=>d(v,b[i])));
const mul=(m,p)=>[0,1,2].map(k=>m[k]*p[0]+m[4+k]*p[1]+m[8+k]*p[2]+m[12+k]),pct=(a,q)=>[...a].sort((a,b)=>a-b)[Math.floor((a.length-1)*q)];
const results=[];
for(const form of ['chibi','mature']){
 const a=parseGlbBrowser(fs.readFileSync(root+'/.local/reviews/volume-graft/'+form+'/'+variant+'/Aqua.glb'));prepareTailFloorSamples(a);
 const names=form==='chibi'?['J_Opt_C_FoxTail1_01','J_Opt_C_FoxTail2_01','J_Opt_C_FoxTail3_01','J_Opt_C_FoxTail4_01','J_Opt_C_FoxTail5_01','J_Opt_C_FoxTail5_end_01']:['Aqua_caudal_01','Aqua_caudal_02','Aqua_caudal_03','Aqua_caudal_04','Aqua_caudal_05','Aqua_caudal_06','Aqua_caudal_07'];
 const index=n=>a.nodes.findIndex(v=>v.name===n),chain=names.map(index),feet=(form==='chibi'?['J_Bip_L_Foot','J_Bip_R_Foot']:['foot.L','foot.R']).map(index),pelvis=index(form==='chibi'?'J_Bip_C_Hips':'hips');
 const w0=evaluatePoseWorldMatrices(a.nodes,{}),skin=a.skins[0],leaf=(form==='chibi'?['Q fluke.L','Q fluke.R']:['Aqua_fluke.L','Aqua_fluke.R']).map(index),len=chain.slice(1).reduce((n,v,i)=>n+d(pos(w0,chain[i]),pos(w0,v)),0);
 function sample(w,inf){const p=[0,0,0];for(const [j,x,q] of inf){const y=mul(w[j],x);for(let k=0;k<3;k++)p[k]+=q*y[k]}return p;}
 const markers=leaf.map(j=>{
  const out=[];for(const p of a.meshes.flatMap(m=>m.primitives)){if(!p.joints||!p.weights)continue;for(let v=0;v<p.pos.length/3;v++){let ws=0,wl=0;const inf=[];for(let i=4*v;i<4*v+4;i++){const k=p.joints[i],q=p.weights[i];if(!q||!skin.ibms[k])continue;ws+=q;if(skin.joints[k]===j)wl+=q;inf.push([skin.joints[k],mul(skin.ibms[k],p.pos.subarray(v*3,v*3+3)),q]);}if(ws&&wl/ws>=.70)out.push(inf.map(([k,p,q])=>[k,p,q/ws]));}}
  return out.sort((x,y)=>d(sample(w0,y),pos(w0,j))-d(sample(w0,x),pos(w0,j))).slice(0,12);
 });
 if(markers.some(x=>!x.length))throw Error(form+' no leaf markers');
 function obs(e,f,t){const w=evaluatePoseWorldMatrices(a.nodes,f),an=getActivityAnchors(a.nodes,w,f),tips=markers.map(m=>{const p=[0,0,0];for(const x of m){const y=sample(w,x);for(let k=0;k<3;k++)p[k]+=y[k]/m.length}return p});return {t,tail:chain.map(j=>pos(w,j)),tips,feet:feet.map(i=>pos(w,i)),pelvis:pos(w,pelvis),hands:an.hands,root:[...f.rootPosition]};}
 function timeline(pose,p,touch=false){
  const e=createMotionEngine({autoBlink:false}),limiter=createCaudalFrameLimiter(a);limiter.apply(e.getState().frame,0);const step=()=>limiter.apply(e.step(1/hz),1/hz);e.setIntent({prompt:pose,mood:'calm',spatialTarget:[0,0,0]});let f;for(let j=0;j<4*hz;j++)f=step();const samples=[obs(e,f,0)];if(p)e.setTailIntent({lift:p[0],extension:p[1],curl:p[2]});
  for(let j=1;j<=24*hz;j++){if(p&&!touch&&j===Math.round(hold*hz)+1)e.setTailIntent(null);if(touch&&j===Math.round(.45*hold*hz)+1){e.setTailIntent(null);e.noteTouch('tail')}f=step();if(j<4.5*hz?j%2===0:j%10===0)samples.push(obs(e,f,j/hz));}return samples;
 }
 function digest(ref,b,stop=hold){
  const r=b.map((v,i)=>({t:v.t,delta:sub(v.tips[0],ref[i].tips[0]),dv:maxD(v.tips,ref[i].tips),tail:v.tail.map((p,j)=>d(p,ref[i].tail[j])),hand:maxD(v.hands,ref[i].hands),foot:maxD(v.feet,ref[i].feet),hip:d(v.pelvis,ref[i].pelvis),root:d(v.root,ref[i].root),above:Math.max(...v.tips.map(p=>p[1]-v.tail[0][1])),aft:Math.min(...v.tips.map(p=>v.tail[0][2]-p[2]))}));
  const peak=r.reduce((a,b)=>a.dv>b.dv?a:b),main=peak.delta,den=mag(main)||1,speed=[],rest=[],diff=[];
  for(let i=1;i<r.length;i++){const dt=r[i].t-r[i-1].t;const sv=maxD(b[i].tips,b[i-1].tips)/dt;speed.push(sv);diff.push(d(r[i].delta,r[i-1].delta)/dt);if(r[i].t>=stop+2)rest.push(sv)}
  const first=r.find(v=>v.dv>=.9*peak.dv),last=r.filter(v=>v.t>=stop&&v.dv>.05*peak.dv).at(-1);
  return {peakMm:peak.dv*1e3,peakPct:peak.dv/len*100,atPeak:peak.t,to90:first?.t,settleS:last?Math.max(0,last.t-stop):0,reboundMm:Math.max(0,...r.filter(v=>v.t>stop).map(v=>-dot(v.delta,main)/den))*1e3,peakSpeedMmS:Math.max(...speed)*1e3,peakDiffSpeedMmS:Math.max(...diff)*1e3,restP95MmS:pct(rest,.95)*1e3,restQuietFrac:rest.filter(v=>v<.02*len).length/rest.length,aboveRootMaxMm:Math.max(...r.map(v=>v.above))*1e3,minAftMm:Math.min(...r.map(v=>v.aft))*1e3,maxHandMm:Math.max(...r.map(v=>v.hand))*1e3,maxFootMm:Math.max(...r.map(v=>v.foot))*1e3,maxRootMm:Math.max(...r.map(v=>v.root))*1e3,maxHipMm:Math.max(...r.map(v=>v.hip))*1e3,shaftPeakMm:chain.map((_,j)=>Math.max(...r.map(v=>v.tail[j]))*1e3),endMm:r.at(-1).dv*1e3};
 }
 const rounded=o=>Object.fromEntries(Object.entries(o).map(([k,v])=>[k,typeof v==='number'?+v.toFixed(3):Array.isArray(v)?v.map(x=>+x.toFixed(3)):v]));
 for(const pose of ['idle','sit','read']){
  const ref=timeline(pose,null);let row={form,pose,tailLengthMm:+(1e3*len).toFixed(2),baseline:rounded(digest(ref,ref)),options:[]};
  for(const p of params){row.options.push({p,trial:rounded(digest(ref,timeline(pose,p))),touch:rounded(digest(ref,timeline(pose,p,true),.45*hold))})}
  console.log(JSON.stringify({form,pose,restSpeed:row.baseline.restP95MmS,peaks:row.options.map(o=>[o.p,o.trial.peakMm,o.trial.peakDiffSpeedMmS,o.trial.reboundMm,o.touch.peakMm])}));results.push(row);
 }
}
const out=path.join(root,'.local/reviews/volume-graft/motion-review','quiet-tail-'+variant+'.json');
fs.writeFileSync(out,JSON.stringify(results,null,2)+'\n');console.log(out);
