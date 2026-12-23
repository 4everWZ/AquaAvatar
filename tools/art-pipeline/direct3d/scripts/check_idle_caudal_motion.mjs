// Same four quiet contexts + finite action events on the two actual daily rigs.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const repo=fileURLToPath(new URL('../../../../',import.meta.url)),outArg=process.argv[2];
if(!outArg)throw Error('Pass a new JSON result path within .local/reviews.');
const out=path.resolve(outArg),review=fs.realpathSync(path.join(repo,'.local/reviews')),rel=path.relative(review,fs.realpathSync(path.dirname(out)));
if(rel.startsWith('..')||path.isAbsolute(rel)||fs.existsSync(out))throw Error('Use a new file under .local/reviews.');
const mod=(base,p)=>import(pathToFileURL(path.join(base,p)).href);
const {createMotionEngine}=await mod(repo,'packages/motion-engine/index.mjs');
const {parseGlbBrowser}=await mod(repo,'packages/aqua-avatar-runtime/src/preview_gl.mjs');
const {evaluatePoseWorldMatrices,createCaudalFrameLimiter}=await mod(repo,'packages/aqua-avatar-runtime/src/pose_rotations.mjs');
const nav=JSON.parse(fs.readFileSync(path.join(repo,'.local/models/navigation-policy.json')));
const tag=fs.readFileSync(path.join(repo,'apps/desktop-3d/model-milestone.txt'),'utf8').trim();
const xyz=(M,p)=>[0,1,2].map(k=>M[k]*p[0]+M[k+4]*p[1]+M[k+8]*p[2]+M[k+12]);
const d=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
function rigInfo(form){
 const asset=parseGlbBrowser(fs.readFileSync(path.join(repo,'.local/models',form+'_milestones',tag,'aqua_'+form+'_'+tag+'.glb')));
 const skin=asset.skins[0];
 const leaves=skin.joints.map((n,i)=>/^(?:Q fluke|Aqua_fluke)[.][LR]$/i.test(asset.nodes[n].name)?i:-1).filter(i=>i>=0);
 if(leaves.length!==2)throw Error('expected two real leaf bones');
 const hips=asset.nodes.findIndex(n=>n.name===(form==='chibi'?'J_Bip_C_Hips':'hips'));
 const p=asset.meshes.flatMap(m=>m.primitives).find(p=>/sapphire.*fluke|sapphire whale tail/i.test(asset.materials[p.mat]?.name));
 if(!p?.weights)throw Error('tail material absent '+form);
 // Exact real skinned vertices: at least 70% leaf weighting and choose equal random-free spatial sample.
 const samples=leaves.map(j=>{
  const all=[];for(let i=0;i<p.pos.length/3;i++){let a=0;for(let k=0;k<4;k++)if(p.joints[4*i+k]===j)a+=p.weights[4*i+k];if(a>.7)all.push(i);}
  return Array.from({length:Math.min(24,all.length)},(_,i)=>all[Math.floor(i*all.length/Math.min(24,all.length))]);
 });
 if(samples.some(s=>s.length<6))throw Error('no adequate leaf material samples');
 function loc(W,i){
  const src=p.pos.subarray(i*3,i*3+3),sum=[0,0,0];let den=0;
  for(let k=4*i;k<4*i+4;k++){let w=p.weights[k];if(!w)continue;const j=p.joints[k],a=xyz(W[skin.joints[j]],xyz(skin.ibms[j],src));for(let c=0;c<3;c++)sum[c]+=a[c]*w;den+=w;}
  return sum.map(v=>v/den);
 }
 return {form,asset,hips,samples,measure(W,frame){const h=W[hips].slice(12,15);const cos=Math.cos(frame.rootYaw),sin=Math.sin(frame.rootYaw);
  return samples.map(s=>{const pts=s.map(i=>loc(W,i));const a=[0,1,2].map(k=>pts.reduce((z,p)=>z+p[k],0)/pts.length-h[k]);return [cos*a[0]-sin*a[2],a[1],sin*a[0]+cos*a[2]].map(v=>v*1000);});}};
}
const rigs=['chibi','mature'].map(rigInfo);
const cases=[
 {name:'calmIdle',start:'idle',mood:'calm'},
 {name:'cheerfulIdle',start:'idle',mood:'cheerful'},
 {name:'playfulIdle',start:'idle',mood:'playful'},
 {name:'curiousRead',start:'read',mood:'curious'},
 {name:'contextEvent',start:'idle',mood:'cheerful',events:[
 [10,'touch'],[20,'same'],[30,'happy'],[33,'sameHappy'],[40,'walk'],[45,'idle'],[50,'support'],[54,'release']]},
];
const summary=[], traces={};
const quant=(v,t)=>{const a=[...v].sort((a,b)=>a-b);return a[Math.floor((a.length-1)*t)]};
function stats(rows,lo,hi){const a=rows.filter(r=>r.time>=lo&&r.time<hi);if(a.length<2)return {};
 const out=[];for(let l=0;l<2;l++){const p=a.map(r=>r.leaves[l]);const moves=p.slice(1).map((q,i)=>d(q,p[i])),speed=moves.map(v=>v*20);
 let turn=0,sign=0,acc=0;for(let i=1;i<p.length;i++){let delta=p[i][0]-p[i-1][0];if(Math.abs(delta)<.04)continue;acc+=delta;if(Math.abs(acc)>1.0){const s=Math.sign(acc);if(sign&&s!==sign)turn++;sign=s;acc=0;}}
 out.push({span:p[0].map((_,c)=>Math.max(...p.map(v=>v[c]))-Math.min(...p.map(v=>v[c]))),pathMm:moves.reduce((a,b)=>a+b,0),activeFraction:speed.filter(v=>v>5).length/speed.length,speedP95:quant(speed,.95),reversals1mm:turn});}
 return out;
}
for(const c of cases){
 const e=createMotionEngine({navigationWeights:nav,restYaw:0});e.relocate([0,0,0]);e.setIntent({prompt:c.start,mood:c.mood,spatialTarget:[0,0,0]});
 const lim=rigs.map(r=>createCaudalFrameLimiter(r.asset));const rows=rigs.map(()=>[]);let last;
 for(let i=0;i<60*60;i++){
  const tt=i/60;for(const [t,ev] of c.events??[])if(i===t*60){
   if(ev==='touch')e.noteTouch('tail');
   if(ev==='same')e.setIntent({prompt:c.start,mood:c.mood,spatialTarget:[0,0,0]});
   if(ev==='happy'||ev==='sameHappy')e.setIntent({prompt:'happy wag tail',mood:'cheerful',spatialTarget:[0,0,0]});
   if(ev==='walk')e.setIntent({prompt:'walk',mood:'cheerful',spatialTarget:[.8,0,.4]});
   if(ev==='idle')e.setIntent({prompt:'idle',mood:'cheerful',spatialTarget:[...last.rootPosition]});
   if(ev==='support')e.setTailSupport(true);
   if(ev==='release')e.setTailSupport(false);
  }
  last=e.step(1/60);for(let r=0;r<rigs.length;r++){const pose=lim[r].apply(last,1/60);if(i%3)continue;const world=evaluatePoseWorldMatrices(rigs[r].asset.nodes,pose);rows[r].push({time:tt,leaves:rigs[r].measure(world,pose),phase:pose.phase,tail:pose.tailAngles.slice(),root:pose.rootPosition.slice(),rootVelocity:pose.rootVelocity.slice(),breath:pose.secondary.breath,activity:e.getState().intent[15]});}
 }
 for(let r=0;r<rigs.length;r++){const a=rows[r];const row={case:c.name,form:rigs[r].form,leafSamples:rigs[r].samples.map(x=>x.length),stationary:stats(a,5,60),windows:Object.fromEntries([0,5,10,15,20,25,30,35,40,45,50,55].map(t=>[t,stats(a,t,t+5)])),tailActivity:a[100].activity,breathSpan:Math.max(...a.map(r=>r.breath))-Math.min(...a.map(r=>r.breath))};
 summary.push(row);traces[c.name+'-'+rigs[r].form]=a;console.log(c.name,rigs[r].form,JSON.stringify({stationary:row.stationary,tailActivity:row.tailActivity,breathSpan:row.breathSpan}));}
}
fs.writeFileSync(out,JSON.stringify({modelTag:tag,summary,...(process.argv.includes('--trace')?{traces}:{})},null,1));
