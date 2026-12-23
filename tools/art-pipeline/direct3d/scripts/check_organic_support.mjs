/** Real organic-y support regression. Assets remain read-only. */
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
import {parseArgs} from 'node:util';
const opts=parseArgs({options:{repo:{type:'string'},output:{type:'string'},chibi:{type:'string'},mature:{type:'string'},pose:{type:'string'},elastic:{type:'string'}}}).values;
const root=opts.repo??fileURLToPath(new URL('../../../../',import.meta.url));
const load=p=>import(pathToFileURL(path.resolve(p)).href);
const source=name=>path.join(root,'packages/aqua-avatar-runtime/src',name+'.mjs');
const {parseGlbBrowser}=await load(source('preview_gl'));
const {createMotionEngine}=await load(path.join(root,'packages/motion-engine/index.mjs'));
const {createCaudalFrameLimiter,evaluatePoseWorldMatrices}=await load(opts.pose??source('pose_rotations'));
const {elasticProfile,prepareElasticGeometry}=await load(opts.elastic??source('caudal_elastic'));
const dt=1/60,epsilon=2e-7,results=[];
/** Direct exhaustive visible GLB vertex scan, independent of support witnesses,
 *  time-slicing, analytical bounds, optimization and compact weighted cache.
 *  Reuse the renderer's actual post-skin warp field, not bone-only positions. */
function exactScanner(asset){
  const rest=evaluatePoseWorldMatrices(asset.nodes,{}),geometry=prepareElasticGeometry(asset,rest);
  assert.ok(geometry?.section,'organic tail geometry must support measured leaf sections');
  assert.equal(asset.skins.length,1);
  const skin=asset.skins[0],nodes=asset.nodes;
  const feet=nodes.flatMap((n,i)=>/^(J_Bip_[LR]_Foot|foot\.[LR])$/.test(n.name)?[i]:[]).sort((a,b)=>rest[a][12]-rest[b][12]);
  assert.equal(feet.length,2);
  const masks=skin.joints.map(n=>{
    let flags=0;
    if(/^(Aqua_caudal_0[1-7]|J_Opt_C_FoxTail[1-5]_01|J_Opt_C_FoxTail5_end_01)$/.test(nodes[n].name)) flags|=1;
    if(/^(Q fluke\.[LR]|Aqua_fluke\.[LR])$/.test(nodes[n].name)) flags|=1|(rest[n][12]<rest[nodes[n].parent][12]?2:4);
    for(let k=n;k>=0;k=nodes[k].parent){
      if(k===feet[0])flags|=8;
      if(k===feet[1])flags|=16;
    }
    return flags;
  });
  const entries=[],counts=[0,0,0,0,0];
  for(const [mi,m] of asset.meshes.entries())for(const [pi,p] of m.primitives.entries()){
    if(!p.joints||!p.weights)continue;
    const visible=p.idx?new Set(p.idx):null;
    const isTail=geometry.mesh===mi&&geometry.primitive===pi;
    for(let i=0;i<p.pos.length/3;i++){
      if(visible&&!visible.has(i))continue;
      let total=0;const sums=[0,0,0,0,0],channels=[];
      for(let k=0;k<4;k++){
        const j=p.joints[4*i+k],w=p.weights[4*i+k];
        if(!w||!skin.ibms[j])continue;
        total+=w;channels.push([j,w]);
        for(let g=0;g<5;g++)if(masks[j]&(1<<g))sums[g]+=w;
      }
      if(!total)continue;
      let group=0;
      if(sums[0]/total>=.8){group|=1;for(let g=1;g<=2;g++)if(sums[g]/total>=.5)group|=1<<g;}
      for(let g=3;g<=4;g++)if(sums[g]/total>.98)group|=1<<g;
      if(!group)continue;
      for(let g=0;g<5;g++)if(group&(1<<g))counts[g]++;
      entries.push({group,p,i,isTail,channels,total});
    }
  }
  assert.ok(counts.every(n=>n>0),'empty visible surface group');
  return {counts,scan(frame){
    const world=evaluatePoseWorldMatrices(nodes,frame),profile=elasticProfile(asset,frame);
    if(frame.caudalElastic)assert.ok(profile,'capture is missing owned post-skin elastic field');
    const minima=[Infinity,Infinity,Infinity,Infinity,Infinity];
    for(const {group,p,i,isTail,channels,total} of entries){
      const x=p.pos[3*i],y=p.pos[3*i+1],z=p.pos[3*i+2];
      let X=0,Y=0,Z=0;
      for(const [j,weight] of channels){
        const w=weight/total,b=skin.ibms[j],m=world[skin.joints[j]];
        const px=b[0]*x+b[4]*y+b[8]*z+b[12],py=b[1]*x+b[5]*y+b[9]*z+b[13],pz=b[2]*x+b[6]*y+b[10]*z+b[14];
        X+=w*(m[0]*px+m[4]*py+m[8]*pz+m[12]);
        Y+=w*(m[1]*px+m[5]*py+m[9]*pz+m[13]);
        Z+=w*(m[2]*px+m[6]*py+m[10]*pz+m[14]);
      }
      if(profile&&isTail&&geometry.axis[i]>=0)Y=profile.warp.warpY(X,Y,Z,geometry.axis[i],geometry.section.basis[i],geometry.indentation?.material.subarray(i*4,i*4+4));
      for(let g=0;g<5;g++)if(group&(1<<g))minima[g]=Math.min(minima[g],Y);
    }
    return minima;
  }};
}
function summarize(rows,ask,end){
  const rs=rows.filter(x=>x.k>=ask&&x.k<end),truth=rs.filter(x=>x.established),unknown=rs.filter(x=>!x.verified);
  let last=-1,run=0,longest=0;
  for(const x of truth){run=x.k===last+1?run+1:1;last=x.k;longest=Math.max(longest,run);}
  const reasons={};for(const z of rs.filter(x=>!x.established))reasons[z.reason]=(reasons[z.reason]??0)+1;
  const eligible=rs.filter(x=>x.weight>=.999),eligibleUnknown=eligible.filter(x=>!x.verified).length;
  return {ask,end,first:truth[0]?.k??null,held:truth.length,longestTicks:longest,longestSeconds:longest*dt,unknown:unknown.length,unknownShare:unknown.length/rs.length,afterSettledUnknown:eligibleUnknown,afterSettledTicks:eligible.length,reasons};
}
for(const form of ['chibi','mature'])for(const mode of ['daily','controlled']){
  const file=opts[form]??path.join(root,'.local/reviews/volume-graft',form,'organic-y/Aqua.glb');
  const a=parseGlbBrowser(fs.readFileSync(file)),e=createMotionEngine({autoBlink:false,restYaw:0}),l=createCaudalFrameLimiter(a,{elastic:true,cloth:true,shaftTissue:true});
  e.relocate([0,0,0]);e.setIntent({prompt:'idle',mood:'calm',spatialTarget:[0,0,0]});let f;
  for(let i=0;i<180;i++)f=l.apply(e.step(dt),dt);
  const selected=[],rows=[],timing=[],N=mode==='daily'?340:480,t0=performance.now();
  for(let k=0;k<=N;k++){
    if(mode==='daily'){
      if(k===30)e.setTailIntent({lift:.42,extension:.12,curl:.12});
      if(k===78){e.setTailIntent(null);e.setTailSupport(true);}
      if(k===252)e.noteTouch('tail');
      if(k===290)e.setTarget([.19,0,.065]);
    }else{
      if(k===0)e.setTailSupport(true);
      if(k===210)e.setTailIntent({lift:.6,extension:.2});
      if(k===260){e.setTailIntent(null);e.setTailSupport(true);}
      if(k===440)e.setTarget([.8,0,.4]);
    }
    if(k||mode==='controlled')f=l.apply(e.step(dt),dt);
    const w=evaluatePoseWorldMatrices(a.nodes,f),ts=performance.now(),s=l.support(f,w);timing.push(performance.now()-ts);
    const reason=s.established?'established':!f.tailSupport?'request-off':f.caudalKinematic?.supportWeight<.999?'settling':!s.minima?'scan-pending':s.age>.2?'scan-stale':!s.verified?'bound-invalid':s.lowerMinima?.some(x=>x<0)?'nonpenetration-margin':s.minima.some(x=>x>.003)?'height-excess':s.speed>.015?'point-speed':'other';
    const row={k,requested:f.tailSupport,weight:f.caudalKinematic?.supportWeight,established:s.established,verified:s.verified,reason,minima:s.minima,lower:s.lowerMinima,drift:s.drift,speed:s.speed,age:s.age};rows.push(row);
    if(s.established||[0,77,120,160,180,200,209,210,211,220,240,251,252,253,260,290,320,360,380,400,420,439,440,441,480].includes(k))selected.push({row,f});
    if(mode==='daily'&&k>=252||mode==='controlled'&&(k>=210&&k<260||k>=440))assert.equal(s.established,false,'Support not revoked at '+k);
    if(!s.verified)assert.equal(s.established,false,'Unverified state asserted established at '+k);
    if(k===(mode==='daily'?78:0))assert.equal(f.tailSupport,true,'Support request not issued');
    if(mode==='controlled'&&k===260)assert.equal(f.tailSupport,true,'Second support request not issued');
  }
  const elapsed=performance.now()-t0;timing.sort((a,b)=>a-b);
  const perf={p50:timing[Math.floor(.50*timing.length)],p95:timing[Math.floor(.95*timing.length)],p99:timing[Math.floor(.99*timing.length)],max:timing.at(-1)};
  const scanner=exactScanner(a);
  let checked=0;
  for(const {row,f} of selected){
    const exact=scanner.scan(f);row.actual=exact;
    if(row.established){
      checked++;
      assert.ok(row.lower?.length===5&&row.minima?.length===5&&row.speed<=.015,'Incomplete current proof');
      assert.ok(exact.every((v,i)=>v>=0&&v<=.003&&v>=row.lower[i]-epsilon&&v<=row.minima[i]+epsilon),'Exhaustive visible post-skin scan contradicted support proof '+JSON.stringify(row));
    }
  }
  const r={form,mode,file,elapsedMs:elapsed,scanCallMs:perf,visibleGroupCounts:scanner.counts,checkedEstablished:checked,evidence:checked?'verified established ticks':'no established ticks; geometry sampled but runtime proof inconclusive',episodes:mode==='daily'?[summarize(rows,78,252)]:[summarize(rows,0,210),summarize(rows,260,440)],rows};
  results.push(r);console.log(JSON.stringify({...r,rows:undefined}));
  if(opts.output)fs.writeFileSync(opts.output,JSON.stringify(results,null,2));
}
if(!results.every(r=>r.checkedEstablished>0))console.warn('At least one scenario remained inconclusive under this scheduling load; no minimum success-rate claim.');
