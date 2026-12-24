/** Replay only an observed event duration through the real current gaze owner.
 * Neither pixel tracks nor generated-video pose are treated as calibrated 3D.
 * node ... --repo REPO --observations PRIVATE.json --out NEW.json
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
const {values:cli}=parseArgs({options:{repo:{type:'string'},observations:{type:'string'},out:{type:'string'},"event-start":{type:'string',default:'0'},"event-end":{type:'string',default:'0'}}});
assert(cli.observations&&cli.out,'A private observation file and fresh output are required');
const root=path.resolve(cli.repo??fileURLToPath(new URL('../../',import.meta.url))), load=f=>import(pathToFileURL(path.join(root,f)));
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const source=read(cli.observations);
assert.equal(source.schema,'motion-observation-v0');assert.equal(source.sourceKind,'video');
assert.equal(source.jointRotations,null);assert.equal(source.rootTrajectory,null);assert.equal(source.footContacts,null);
const identify=i=>source.events[+i];
const rise=identify(cli['event-start']), release=identify(cli['event-end']);
assert(rise&&release&&/head lift|head raise|head lifts/i.test(rise.event),'A manually reviewed head-rise event is required');
const start=rise.observedTimeBracketSeconds[0];
const end=release===rise?rise.observedTimeBracketSeconds[1]:release.observedTimeBracketSeconds[0];
assert(end>start&&end-start<=5,'Bounded source event window <=5s');
const returnWindow=release===rise?null:release.observedTimeBracketSeconds[1]-end;
const hz=60, duration=Math.round((end-start)*hz), cueStart=240, cueEnd=cueStart+duration, total=cueEnd+120;
const {createMotionEngine}=await load('packages/motion-engine/index.mjs');
const {parseGlbBrowser}=await load('packages/aqua-avatar-runtime/src/preview_gl.mjs');
const {evaluatePoseWorldMatrices, createCaudalFrameLimiter, getActivityAnchors}=await load('packages/aqua-avatar-runtime/src/pose_rotations.mjs');
const body=read(path.join(root,'packages/motion-engine/weights.json'));
const nav=read(path.join(root,'.local/models/navigation-policy.json'));
const position=(w,i)=>Array.from(w[i].slice(12,15));
const dist=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const angle=(a,b)=>{const [u,v,d]=[Math.hypot(...a),Math.hypot(...b),a.reduce((s,t,i)=>s+t*b[i],0)];return Math.acos(Math.max(-1,Math.min(1,d/(u*v))))*180/Math.PI;};
const axis=(w,i)=>Array.from(w[i].slice(8,11));
const matrixDistance=(a,b)=>Math.max(...a.map((v,i)=>Math.abs(v-b[i])));
const peak=(rows,k)=>Math.max(...rows.map(r=>r[k]));
const run=(model,form,condition)=>{
 const q=form==='chibi', byName=n=>{const i=model.nodes.findIndex(x=>x.name===n);assert(i>=0,n);return i;};
 const head=byName(q?'J_Bip_C_Head':'head'),neck=byName(q?'J_Bip_C_Neck':'neck'),feet=['L','R'].map(s=>byName(q?'J_Bip_'+s+'_Foot':'foot.'+s));
 let seed=177,old=Math.random;Math.random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
 const engine=createMotionEngine({weights:body,navigationWeights:nav,autoBlink:false,restYaw:0});
 const limiter=createCaudalFrameLimiter(model);engine.relocate([0,0,0]);
 engine.setIntent({prompt:'read',mood:'calm',urgency:.18,spatialTarget:[0,0,0]});
 const rows=[];
 // The reference determines only timing, not the direction/physical scale.
 // Explicit, identical low-cost test target from the existing reading scene.
 const target=[.48,.8,.5];
 try{for(let i=0;i<total;i++){
   if(condition&&i===cueStart)engine.setGazeTarget(target);
   if(condition&&i===cueEnd)engine.setGazeTarget(null);
   const frame=limiter.apply(engine.step(1/hz),1/hz), world=evaluatePoseWorldMatrices(model.nodes,frame), anchors=getActivityAnchors(model.nodes,world,frame);
   assert(anchors?.hands?.length===2,'real grasp anchors');
   rows.push({gaze:[frame.gaze.yaw,frame.gaze.pitch],head:axis(world,head),neck:axis(world,neck),palms:anchors.hands,seat:anchors.seat,
     feet:feet.map(z=>position(world,z)),root:frame.rootPosition,feetIntent:JSON.stringify(frame.footContacts),activity:['seated','read','nap','eat','bite'].map(k=>frame.activityPose[k]),
     headMatrix:Array.from(world[head])});
 }} finally {Math.random=old;}
 return rows;
};
const report={source:{event:rise.event,bracket:rise.observedTimeBracketSeconds,release:release.event,releaseBracket:release.observedTimeBracketSeconds,
  interpretation:'Use bounded event interval only; explicit target chosen in the runtime scene. No force, source 3D labels or motion quality claim.'},Hz:hz,cueStart,cueEnd,durationSeconds:duration/hz,returnWindowSeconds:returnWindow,rigs:{}};
for(const form of ['chibi','mature']){
 const model=parseGlbBrowser(fs.readFileSync(path.join(root,`.local/models/${form}_milestones/r18_flow/aqua_${form}_r18_flow.glb`)));
 const baseline=run(model,form,false), active=run(model,form,true);
 const dif=active.map((a,i)=>{const b=baseline[i];return {tick:i,headAngleDeg:angle(a.head,b.head),neckAngleDeg:angle(a.neck,b.neck),gazeDeg:dist(a.gaze,b.gaze)*180/Math.PI,
  palmMm:1000*Math.max(...a.palms.map((x,j)=>dist(x,b.palms[j]))),seatMm:1000*dist(a.seat,b.seat),
  footMm:1000*Math.max(...a.feet.map((x,j)=>dist(x,b.feet[j]))),rootMm:1000*dist(a.root,b.root),footIntentEqual:a.feetIntent===b.feetIntent,
  activityDelta:matrixDistance(a.activity,b.activity),headMatrixDelta:matrixDistance(a.headMatrix,b.headMatrix)};});
 const cue=dif.slice(cueStart,cueEnd),after=dif.slice(cueEnd),pre=dif.slice(0,cueStart);
 const onset=cue.find(r=>r.headAngleDeg>1);const settle=after.findIndex((r,i)=>after.slice(i).every(x=>x.headAngleDeg<=1));
 assert.equal(peak(pre,'headMatrixDelta'),0);assert(onset,'head does not respond');assert(settle>=0,'did not recover within 2s');if(returnWindow!==null)assert((settle+1)/hz<=returnWindow,'did not recover within observed return bound');assert.equal(peak(dif,'rootMm'),0);assert.equal(peak(dif,'seatMm'),0);assert(dif.every(r=>r.footIntentEqual));assert.equal(peak(dif,'activityDelta'),0);
 report.rigs[form]={nodes:model.nodes.length,onsetSeconds:(onset.tick-cueStart+1)/hz,settleSeconds:(settle+1)/hz,
  peakHeadAngleDeg:peak(cue,'headAngleDeg'),peakNeckAngleDeg:peak(cue,'neckAngleDeg'),peakGazeDeg:peak(cue,'gazeDeg'),
  palmShiftMaxMm:peak(dif,'palmMm'),footShiftMaxMm:peak(dif,'footMm'),rootShiftMaxMm:peak(dif,'rootMm'),seatShiftMaxMm:peak(dif,'seatMm'),
  footIntentMismatches:dif.filter(r=>!r.footIntentEqual).length,activityMaxDelta:peak(dif,'activityDelta'),settledReadPoseFinal:active.at(-1).activity};
}
fs.writeFileSync(cli.out,JSON.stringify(report,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(report,null,2));
