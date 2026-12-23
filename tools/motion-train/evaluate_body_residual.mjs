/**
 * Controlled, single-run body skeleton-acceleration output ablation on actual Aqua r18 FK.
 * Paired original/ablated/repeat controllers; each scenario keeps the same stage boundaries.
 * Reproduce: node tools/motion-train/evaluate_body_residual.mjs --out NEW_DIRECTORY [--traces]
 */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {parseArgs} from 'node:util';
import assert from 'node:assert/strict';
const {values: cli} = parseArgs({options:{repo:{type:'string'},out:{type:'string'},traces:{type:'boolean',default:false}}});
if (!cli.out) throw Error('Set --out to a new, private output directory. Add --traces to save the full per-frame data.');
const root=path.resolve(cli.repo ?? fileURLToPath(new URL('../../',import.meta.url)));
const out=path.resolve(cli.out),abs=f=>path.join(root,f),load=f=>import(pathToFileURL(abs(f)));
fs.mkdirSync(out,{recursive:false});
const {createMotionEngine,createNeuralPolicy,POSE_NAMES,POSE_DIM,JOINT_LIMITS}=await load('packages/motion-engine/index.mjs');
const {BLENDSHAPE_START}=await load('packages/motion-engine/neural_policy.mjs');
const {parseGlbBrowser}=await load('packages/aqua-avatar-runtime/src/preview_gl.mjs');
const {evaluatePoseWorldMatrices,createCaudalFrameLimiter,getActivityAnchors,getAirBallArmBindings}=await load('packages/aqua-avatar-runtime/src/pose_rotations.mjs');
const files={body:'packages/motion-engine/weights.json',nav:'.local/models/navigation-policy.json',engine:'packages/motion-engine/index.mjs',policy:'packages/motion-engine/neural_policy.mjs',constraints:'packages/motion-engine/constraints.mjs',fk:'packages/aqua-avatar-runtime/src/pose_rotations.mjs',limb:'packages/aqua-avatar-runtime/src/limb_ik.mjs',chibi:'.local/models/chibi_milestones/r18_flow/aqua_chibi_r18_flow.glb',mature:'.local/models/mature_milestones/r18_flow/aqua_mature_r18_flow.glb'};
const sha=x=>createHash('sha256').update(x).digest('hex'),originalBytes=fs.readFileSync(abs(files.body)),body=JSON.parse(originalBytes),navigationWeights=JSON.parse(fs.readFileSync(abs(files.nav)));
assert.equal(POSE_DIM,30);assert.equal(BLENDSHAPE_START,22);assert.equal(body.outputDim,33);
const zero=structuredClone(body),cols=Array.from({length:BLENDSHAPE_START},(_,i)=>i);let altered=0;
for(let i=0;i<body.hiddenDim;i++)for(const c of cols){const k=i*body.outputDim+c;altered+=+(body.W3[k]!==0);zero.W3[k]=0;}
for(const c of cols){altered+=+(body.b3[c]!==0);zero.b3[c]=0;}
for(const k of Object.keys(body))if(!['W3','b3'].includes(k))assert.deepEqual(zero[k],body[k]);
for(let i=0;i<body.hiddenDim;i++)for(let c=0;c<body.outputDim;c++)assert.equal(zero.W3[i*body.outputDim+c], c<BLENDSHAPE_START?0:body.W3[i*body.outputDim+c]);
for(let c=0;c<body.outputDim;c++)assert.equal(zero.b3[c],c<BLENDSHAPE_START?0:body.b3[c]);
const zeroBytes=JSON.stringify(zero);fs.writeFileSync(path.join(out,'body-skeleton-accel-zero.json'),zeroBytes);
const manifest={scope:'CPU matched deterministic engine + actual r18 default caudal limiter + real FK, not skin contact, animation quality or generalization.',files:Object.fromEntries(Object.entries(files).map(([k,v])=>[k,{file:v,sha256:sha(fs.readFileSync(abs(v)))}])),ablation:{sha256:sha(zeroBytes),columns:cols.map(i=>[i,POSE_NAMES[i]]),retained:Array.from({length:11},(_,i)=>i+22).map(i=>[i,POSE_NAMES[i]??({30:'dPhase',31:'rootVelX',32:'rootVelZ'}[i])]),matrixLayout:'W3[h*outputDim+c] with hiddenDim=48 outputDim=33, b3[c]; zero 22 columns (bone/root/tail), leave face/eye accel, phase, old root velocities and outScale unchanged',weightsChangedNonzero:altered,rootXYHardZero:'index 0,1 hard zero independent of W3; explicit nav also skips integrating q2,3 and q14..17',originalTrainingMetadata:body.metrics,navigationTrainingMetadata:navigationWeights.metrics},seed:20261223,stepHz:60};
const seed=manifest.seed,dt=1/60,Z=[0,0,0],idle={prompt:'idle',mood:'calm',urgency:.18,spatialTarget:Z};
const cases=[
 {name:'idle',n:240,stages:[{name:'idle-settle',start:0,end:60,action:'intent',value:idle},{name:'idle-steady',start:60,end:240}]},
 {name:'walk-turn',n:750,stages:[{name:'walk-warmup',start:0,end:90,action:'intent',value:idle},{name:'walk-to-A',start:90,end:270,action:'intent',value:{prompt:'walk forward',mood:'calm',urgency:.27,spatialTarget:[.62,0,.78]}},{name:'absolute-retarget',start:270,end:450,action:'target',value:[-.62,0,.42]},{name:'settle-at-B',start:450,end:750}]},
 {name:'read-glance',n:540,stages:[{name:'read-warmup',start:0,end:90,action:'intent',value:idle},{name:'read-enter-hold',start:90,end:270,action:'intent',value:{prompt:'read',mood:'calm',urgency:.18,spatialTarget:Z}},{name:'read-side-gaze',start:270,end:360,action:'gaze',value:[.55,.56,.52]},{name:'read-resume',start:360,end:540,action:'gaze',value:null}]},
 {name:'affect-event',n:570,stages:[{name:'affect-warmup',start:0,end:90,action:'intent',value:idle},{name:'happy',start:90,end:240,action:'intent',value:{prompt:'happy wag',mood:'cheerful',urgency:.54,spatialTarget:Z}},{name:'happy-release',start:240,end:330,action:'intent',value:idle},{name:'look-interrupt-no-gaze',start:330,end:420,action:'intent',value:{prompt:'被叫住突然转头看向左边',mood:'curious',urgency:.6,spatialTarget:Z}},{name:'event-release',start:420,end:570,action:'intent',value:idle}]}
];
manifest.cases=cases;manifest.provenance='body: checked-in original synthetic analytical teacher, 10 skills, DAgger-style scheduled roll-ins; recorded metrics only, not retraining. Nav: local synthetic teacher; both shared same weights between groups. These fixed semantic API scenario commands and local rig captures were constructed for diagnosis; not held-out policy-quality/generalization or human motion capture.';
fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify(manifest,null,2));
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v)),sum=(a,b)=>a.map((v,i)=>v+b[i]),sub=(a,b)=>a.map((v,i)=>v-b[i]),mul=(a,x)=>a.map(v=>v*x),dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],norm=a=>Math.hypot(...a),unit=a=>mul(a,1/Math.max(norm(a),1e-12)),dist=(a,b)=>norm(sub(a,b)),rad=180/Math.PI,ang=(a,b)=>Math.atan2(norm(cross(a,b)),dot(a,b))*rad;
const basis=M=>{const x=unit(Array.from(M.slice(0,3))),v=Array.from(M.slice(4,7)),y=unit(sub(v,mul(x,dot(x,v)))),z=unit(cross(x,y));return [x,y,z]};
const rot=(B,p)=>sum(sum(mul(B[0],p[0]),mul(B[1],p[1])),mul(B[2],p[2]));
const inv=(B,p)=>B.map(a=>dot(a,p)),pos=(w,i)=>Array.from(w[i].slice(12,15)),maxAbs=(a,b)=>a.reduce((v,x,i)=>Math.max(v,Math.abs(x-b[i])),0);
const relBasis=(localB,B)=>B.map(a=>inv(localB,a));
function rotangle(A,B){
 const R=A.map(a=>B.map(b=>dot(a,b))),c=clamp((R[0][0]+R[1][1]+R[2][2]-1)*.5,-1,1),s=.5*Math.hypot(R[2][1]-R[1][2], R[0][2]-R[2][0], R[1][0]-R[0][1]);
 return Math.atan2(s,c)*rad;
}
const wrapdiff=(a,b)=>Math.abs(Math.atan2(Math.sin(a-b),Math.cos(a-b)))*rad;
const fieldsNav=['rootVelX','rootVelY','rootVelZ','yawRate','omega','strideTrigger','swingDuration','footLift','swimTuck','flightOverlap'];
const faceFields=['Mouth_Gulp_Open','Cheek_Puff_Chew','Eye_Peek_Curious','Eye_Happy_Arc','blink','jawOpen','eyeYaw','eyePitch'];
function bindings(model,which){
 const byName=n=>{const idx=model.nodes.findIndex(v=>v.name===n);assert(idx>=0,n);return idx};
 const q=which==='chibi',tail=q?[1,2,3,4,5].map(i=>'J_Opt_C_FoxTail'+i+'_01').concat('J_Opt_C_FoxTail5_end_01'):Array.from({length:7},(_,i)=>'Aqua_caudal_0'+(i+1));
 return {hips:byName(q?'J_Bip_C_Hips':'hips'),head:byName(q?'J_Bip_C_Head':'head'),chest:byName(q?'J_Bip_C_Chest':'chest'),neck:byName(q?'J_Bip_C_Neck':'neck'),arms:getAirBallArmBindings(model.nodes),
 eyes:['L','R'].map(s=>byName(q?'J_Adj_'+s+'_FaceEye':'eye.'+s)),feet:['L','R'].map(s=>byName(q?'J_Bip_'+s+'_Foot':'foot.'+s)),tail:tail.map(byName),flukes:['L','R'].map(s=>byName(q?'Q fluke.'+s:'Aqua_fluke.'+s))};
}
function realize(model,b,cal,frame,world){
 const h=pos(world,b.hips),H=basis(world[b.hips]),Hd=basis(world[b.head]),toHip=p=>inv(H,sub(p,h));
 const a=getActivityAnchors(model.nodes,world,frame);assert(a,'missing real activity anchors');
 return {
  hips:h,head:toHip(pos(world,b.head)),headForward:inv(H,rot(Hd,cal.head)),headBasis:relBasis(H,Hd),headRelativeNeck:relBasis(basis(world[b.neck]),Hd),chestBasis:relBasis(H,basis(world[b.chest])),
  eyes:b.eyes.map((i,s)=>inv(Hd,rot(basis(world[i]),cal.eyes[s]))),
  shoulders:['L','R'].map(s=>toHip(pos(world,b.arms[s][0]))),
  elbows:['L','R'].map(s=>toHip(pos(world,b.arms[s][1]))), wrists:['L','R'].map(s=>toHip(pos(world,b.arms[s][2]))),
  palms:a.hands.map(toHip),seat:toHip(a.seat),seatWorld:a.seat, palmsWorld:a.hands,
  feet:b.feet.map(i=>toHip(pos(world,i))),tail:b.tail.map(i=>toHip(pos(world,i))),flukes:b.flukes.map(i=>toHip(pos(world,i))),flukeBasis:b.flukes.map(i=>relBasis(H,basis(world[i]))),
 };
}
const unablatedProbe=createNeuralPolicy(body),ablatedProbe=createNeuralPolicy(zero);
function probe(state){
 const q=Float32Array.from(state.q),v=state.v,q0=q[0],q1=q[1],q2=q[2];q[2]=clamp(q[2],JOINT_LIMITS[2][0],JOINT_LIMITS[2][1]);q[3]=clamp(Math.atan2(Math.sin(q[3]),Math.cos(q[3])),JOINT_LIMITS[3][0],JOINT_LIMITS[3][1]);
 const args=[q,v,state.phase,state.intent,state.target[0]-q0,state.target[1]-q2,state.target[2]-q1],a=unablatedProbe.forward(...args),b=ablatedProbe.forward(...args);
 const skeleton=Array.from(a.accel.slice(0,22)),sz=Array.from(b.accel.slice(0,22)),retA=[...a.accel.slice(22),a.dPhase,a.omega,a.rootVelX,a.rootVelZ],retB=[...b.accel.slice(22),b.dPhase,b.omega,b.rootVelX,b.rootVelZ];
 assert.equal(Math.max(...sz.map(Math.abs)),0);assert.equal(maxAbs(retA,retB),0);
 return {active:{skeleton,retained:retA},zero:{skeleton:sz,retained:retB}};
}
function stateRow(model,b,cal,frame,world,engine,mode){
 const s=engine.getState();assert.equal(frame.navigation.source,'neural');const p=probe(s);const r=realize(model,b,cal,frame,world);
 return {q:Array.from(s.q),v:Array.from(s.v),phase:s.phase,target:s.target,intent:Array.from(s.intent),meta:{dominantSkill:s.meta.dominantSkill,mood:s.meta.mood,urgency:s.meta.urgency,skillWeights:s.meta.skillWeights},root:frame.rootPosition,rootYaw:frame.rootYaw,rootVel:frame.rootVelocity,nav:fieldsNav.map(k=>frame.navigation[k]),activity:['seated','read','nap','eat','bite'].map(k=>frame.activityPose[k]),gaze:[frame.gaze.yaw,frame.gaze.pitch],face:faceFields.map(k=>frame.blendShapes[k]),feet:['L','R'].map(s=>[frame.footContacts[s].x,frame.footContacts[s].y,frame.footContacts[s].z,Number(frame.footContacts[s].planted)]),locomotion:frame.locomotion,rig:r,policy:p[mode==='zero'?'zero':'active']};
}
function run(model,b,cal,episode,mode,comparison=null){
 let rng=seed>>>0,randomCalls=0;const originalRandom=Math.random;Math.random=()=>{randomCalls++;rng=(Math.imul(1664525,rng)+1013904223)>>>0;return rng/4294967296};
 const engine=createMotionEngine({weights:mode==='zero'?zero:body,navigationWeights,autoBlink:false,restYaw:0});
 const limit=createCaudalFrameLimiter(model);engine.relocate(Z);
 const neutral=limit.apply(engine.getState().frame,0),world0=evaluatePoseWorldMatrices(model.nodes,neutral);
 const row0={rig:realize(model,b,cal,neutral,world0),root:neutral.rootPosition,rootYaw:neutral.rootYaw,gaze:[neutral.gaze.yaw,neutral.gaze.pitch]};
 const rows=[],flat=mode==='active'?new Float32Array(episode.n*model.nodes.length*16):null;
 const control={matrixAbsMax:0,qAbsMax:0,vAbsMax:0,phaseAbsMax:0,rootAbsMax:0,navAbsMax:0,activityAbsMax:0,intentAbsMax:0,faceAbsMax:0,feetAbsMax:0,frames:0};
 try{
  for(let t=0;t<episode.n;t++){
   const stage=episode.stages.find(a=>a.start===t);
   if(stage?.action==='intent')engine.setIntent(stage.value);
   else if(stage?.action==='target')engine.setTarget(stage.value);
   else if(stage?.action==='gaze')engine.setGazeTarget(stage.value);
   const frame=limit.apply(engine.step(dt),dt),world=evaluatePoseWorldMatrices(model.nodes,frame),row=stateRow(model,b,cal,frame,world,engine,mode);
   if(flat)for(let i=0;i<world.length;i++)flat.set(world[i],16*(t*world.length+i));
   if(comparison){
    const ref=comparison.rows[t];
    for(let i=0;i<world.length;i++)control.matrixAbsMax=Math.max(control.matrixAbsMax,maxAbs(Array.from(world[i]),comparison.flat.subarray(16*(t*world.length+i),16*(t*world.length+i+1))));
    for(const [k,f] of Object.entries({qAbsMax:'q',vAbsMax:'v',rootAbsMax:'root',navAbsMax:'nav',activityAbsMax:'activity',intentAbsMax:'intent',faceAbsMax:'face'}))control[k]=Math.max(control[k],maxAbs(row[f],ref[f]));
    control.phaseAbsMax=Math.max(control.phaseAbsMax,Math.abs(row.phase-ref.phase));control.feetAbsMax=Math.max(control.feetAbsMax,maxAbs(row.feet.flat(),ref.feet.flat()));control.frames++;
   }else rows.push(row);
  }
 }finally{Math.random=originalRandom}
 return {rows,flat,initial:row0,control,randomCalls};
}
const rigDist=(a,b)=>dist(a,b)*1000;
function measurements(a,b){
 const A=a.rig,B=b.rig,paired=(f,side)=>rigDist(A[f][side],B[f][side]);
 return {
  headDirectionDeg:ang(A.headForward,B.headForward),headOrientationDeg:rotangle(A.headBasis,B.headBasis),headRelativeNeckDeg:rotangle(A.headRelativeNeck,B.headRelativeNeck),headPivotMm:rigDist(A.head,B.head),chestOrientationDeg:rotangle(A.chestBasis,B.chestBasis),
  eyeRelativeHeadMaxDeg:Math.max(...A.eyes.map((q,i)=>ang(q,B.eyes[i]))),
  shoulderMaxMm:Math.max(paired('shoulders',0),paired('shoulders',1)),elbowMaxMm:Math.max(paired('elbows',0),paired('elbows',1)),
  wristLMm:paired('wrists',0),wristRMm:paired('wrists',1),palmLMm:paired('palms',0),palmRMm:paired('palms',1),
  footMaxMm:Math.max(paired('feet',0),paired('feet',1)),
  tailBaseMm:paired('tail',0),tailMidMm:paired('tail',Math.floor(A.tail.length/2)),tailEndMm:paired('tail',A.tail.length-1),tailJointMaxMm:Math.max(...A.tail.map((q,i)=>rigDist(q,B.tail[i]))),flukePivotMaxMm:Math.max(paired('flukes',0),paired('flukes',1)),flukeOrientationMaxDeg:Math.max(...A.flukeBasis.map((q,i)=>rotangle(q,B.flukeBasis[i]))),
  seatAnchorWorldMm:rigDist(A.seatWorld,B.seatWorld),rootWorldMm:rigDist(a.root,b.root),rootYawDeg:wrapdiff(a.rootYaw,b.rootYaw),gazeCommandDeg:dist(a.gaze,b.gaze)*rad,
 };
}
function stats(a){const s=[...a].sort((x,y)=>x-y);if(!s.length)return null;return {mean:a.reduce((x,y)=>x+y,0)/a.length,rms:Math.sqrt(a.reduce((x,y)=>x+y*y,0)/a.length),p95:s[Math.floor(.95*(s.length-1))],max:s.at(-1),end:a.at(-1)}}
const collect=(rows)=>Object.fromEntries(Object.keys(rows[0]).map(k=>[k,stats(rows.map(x=>x[k]))]));
function summarize(a,b,stage){
 const dif=[],ampA=[],ampB=[],a0=stage.start?a.rows[stage.start-1]:a.initial,b0=stage.start?b.rows[stage.start-1]:b.initial;
 const x=a.rows.slice(stage.start,stage.end),y=b.rows.slice(stage.start,stage.end);
 for(let i=0;i<x.length;i++){const p=x[i],q=y[i];dif.push(measurements(p,q));ampA.push(measurements(p,a0));ampB.push(measurements(q,b0));}
 const e=x.at(-1),f=y.at(-1);
 return {fromTick:stage.start,toExclusive:stage.end,durationSeconds:x.length/60,command:stage.action?{kind:stage.action,value:stage.value}:null,metaActive:x[0].meta,metaZero:y[0].meta,
  AminusB:collect(dif),activeExcursionFromStageEntry:collect(ampA),zeroExcursionFromStageEntry:collect(ampB),
  bodyAccelOriginalSameStateProbePerChannel:Object.fromEntries(POSE_NAMES.slice(0,22).map((name,i)=>[name,stats(x.map(z=>Math.abs(z.policy.skeleton[i])))])),
  qChannelDifference:Object.fromEntries(POSE_NAMES.map((name,i)=>[name,stats(x.map((z,j)=>Math.abs(z.q[i]-y[j].q[i])))])),
  sameCommandTargetMaxAbs:Math.max(...x.map((z,j)=>maxAbs(z.target,y[j].target))),intentMaxAbs:Math.max(...x.map((z,j)=>maxAbs(z.intent,y[j].intent))),
  navPerChannelMaxAbs:Object.fromEntries(fieldsNav.map((k,i)=>[k,Math.max(...x.map((z,j)=>Math.abs(z.nav[i]-y[j].nav[i])))])),
  phaseMaxDiffDeg:Math.max(...x.map((z,j)=>wrapdiff(z.phase,y[j].phase))),otherBodyHeadOwnStatePredDiff:Object.fromEntries(['face22','face23','face24','face25','face26','face27','eye28','eye29','dPhase','omega','oldRootVelX','oldRootVelZ'].map((k,i)=>[k,Math.max(...x.map((z,j)=>Math.abs(z.policy.retained[i]-y[j].policy.retained[i])))])),
  endActive:{root:e.root,goal:e.target,goalErrorMm:rigDist(e.root,e.target),gaze:e.gaze,activity:e.activity,tailEnd:e.rig.tail.at(-1)},
  endZero:{root:f.root,goal:f.target,goalErrorMm:rigDist(f.root,f.target),gaze:f.gaze,activity:f.activity,tailEnd:f.rig.tail.at(-1)},
  activityMaxAbs:Math.max(...x.map((z,j)=>maxAbs(z.activity,y[j].activity))),footPlantFlagMismatches:x.filter((z,j)=>z.feet.some((f,i)=>f[3]!==y[j].feet[i][3])).length,
  rootSpeedPeakActive:Math.max(...x.map(z=>norm(z.rootVel))),rootSpeedPeakZero:Math.max(...y.map(z=>norm(z.rootVel))),navSources:['neural','neural'],
  locomotionActive:Object.fromEntries([...new Set(x.map(z=>z.locomotion))].map(k=>[k,x.filter(z=>z.locomotion===k).length])),locomotionZero:Object.fromEntries([...new Set(y.map(z=>z.locomotion))].map(k=>[k,y.filter(z=>z.locomotion===k).length]))
 };
}
const report={manifest,rigs:{},sameStateProbe:{pairs:0,zeroSkeletonMaxAbs:0,retainedMaxAbs:0,meaning:'probe on actual recorded post-step states re-fed as same observations, exact preserved other outputs by construction; not equality on later diverged closed-loop states.'}};
for(const which of ['chibi','mature']){
 const model=parseGlbBrowser(fs.readFileSync(abs(files[which]))),b=bindings(model,which);
 assert(b.arms,'expected actual arm bindings');
 const neutralEngine=createMotionEngine({weights:body,navigationWeights,autoBlink:false,restYaw:0}),lim=createCaudalFrameLimiter(model);neutralEngine.relocate(Z);
 const nw=evaluatePoseWorldMatrices(model.nodes,lim.apply(neutralEngine.getState().frame,0)),cal={head:inv(basis(nw[b.head]),[0,0,1]),eyes:b.eyes.map(i=>inv(basis(nw[i]),[0,0,1]))};
 const bn=Object.fromEntries(Object.entries(b).map(([k,v])=>[k,Array.isArray(v)?v.map(i=>model.nodes[i].name):typeof v==='object'?Object.fromEntries(Object.entries(v).map(([s,w])=>[s,w.map(i=>model.nodes[i].name)])):model.nodes[v].name]));
 const subreport={assetHeight:model.height,numNodes:model.nodes.length,bones:bn,forwardConvention:'Neutral head/eye +Z world direction expressed in respective real bone local frame; per tick actual transformed direction projected into hip/head rotation frame. Hip-relative positions retain units metres without dividing by model height; stable bone pivot/grasp anchors not skin vertices.',episodes:{}};
 report.rigs[which]=subreport;
 for(const e of cases){
  console.log('run',which,e.name,'active/zero/repeat',e.n);
  const A=run(model,b,cal,e,'active'),B=run(model,b,cal,e,'zero'),A2=run(model,b,cal,e,'repeat',A);
  assert.equal(A.rows.length,B.rows.length);assert.equal(A2.control.frames,e.n);assert.equal(Math.max(...Object.values(A2.control).filter((v,i)=>i!==Object.keys(A2.control).indexOf('frames'))),0,'same-weight repeat differed');
  for(let t=0;t<e.n;t++)assert.deepEqual(A.rows[t].target,B.rows[t].target);
  report.sameStateProbe.pairs+=3*e.n;
  const stages=Object.fromEntries(e.stages.map(s=>[s.name,summarize(A,B,s)]));
  subreport.episodes[e.name]={ticks:e.n,randomCalls:{A:A.randomCalls,B:B.randomCalls,A2:A2.randomCalls},control:A2.control,stages};
  if (cli.traces) fs.writeFileSync(path.join(out,which+'-'+e.name+'-trace.json'),JSON.stringify({active:A.rows,zero:B.rows,initial:{active:A.initial,zero:B.initial}}));
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));
 }
}
console.log('COMPLETE',report.sameStateProbe.pairs);
