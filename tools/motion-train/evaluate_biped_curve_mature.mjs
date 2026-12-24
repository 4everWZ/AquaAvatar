/** Matched existing vs pooled 6-coefficient Mature-only gait pilot on real rig.
 * Runs actual route/IK/caudal limiter and same material sole probes. No change to
 * tracked runtime, no visual acceptance claim. Pass candidate JSON from offline fit.
 */
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import{parseArgs}from'node:util';import{fileURLToPath,pathToFileURL}from'node:url';
const{values:a}=parseArgs({options:{repo:{type:'string'},curves:{type:'string'},out:{type:'string'}}});assert(a.curves&&a.out);
const repo=path.resolve(a.repo??fileURLToPath(new URL('../../',import.meta.url))),load=f=>import(pathToFileURL(path.join(repo,f))),read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const{createMotionEngine}=await load('packages/motion-engine/index.mjs');const{makeRockerProfile}=await load('packages/motion-engine/stride_progression.mjs');
const{parseGlbBrowser}=await load('packages/aqua-avatar-runtime/src/preview_gl.mjs');const{bindSoleRocker}=await load('packages/aqua-avatar-runtime/src/sole_rocker_binding.mjs');
const{evaluatePoseWorldMatrices:fk,createCaudalFrameLimiter}=await load('packages/aqua-avatar-runtime/src/pose_rotations.mjs');
const{footSkinSamples,registerSolePatches,skinSoleWitness}=await load('packages/aqua-avatar-runtime/src/sole_probe.mjs');
const{createPhasePrior}=await load('packages/aqua-avatar-runtime/src/contact_phase_prior.mjs');const{contactPhaseCoefficients:base}=await load('packages/aqua-avatar-runtime/src/contact_phase_coefficients.mjs');
const fit=read(a.curves).coefficients['group-balanced-pooled'],candidate={...base,swingHorizontalResidual:fit[0],swingVerticalPolynomial:fit[1]};
assert.equal(fit.flat().length,6);assert(fit.flat().every(Number.isFinite));
const form='mature',asset=parseGlbBrowser(fs.readFileSync(path.join(repo,'.local/models/mature_milestones/r18_flow/aqua_mature_r18_flow.glb'))),nav=read(path.join(repo,'.local/models/navigation-policy.json'));
const {calibration:cal,profiles}=bindSoleRocker(asset,makeRockerProfile), dt=1/60,s=cal.scale;
const rest=fk(asset.nodes,{}),raw=['foot.L','foot.R'].map(n=>asset.nodes.findIndex(x=>x.name===n)).sort((i,j)=>rest[i][12]-rest[j][12]);
assert(raw[0]>=0&&raw[1]>=0);const feet={L:raw[0],R:raw[1]},sides=['L','R'];
const samples=footSkinSamples(asset,feet,mat=>/patent shoes|Shoes_01_CLOTH/i.test(mat?.name??''));
const patches=Object.fromEntries(sides.map(side=>{const i=feet[side],j=asset.nodes.findIndex(n=>n.parent===i&&/toe/i.test(n.name));assert(j>=0);const p=registerSolePatches(samples[side],rest,[0,1,2].map(k=>rest[j][12+k]-rest[i][12+k]),.003*s);assert(p.forefoot.length>=3&&p.heel.length>=3);return[side,p];}));
const scenarios=[{name:'straight-stop',initial:[0,0,1/s]},{name:'retarget-positive',initial:[0,0,1/s],tick:90,goal:[.48/s,0,.58/s]},{name:'retarget-negative',initial:[0,0,1/s],tick:90,goal:[-.48/s,0,.58/s]}];
const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
function run(prior,scenario){
 let seed=267,old=Math.random;Math.random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
 try{
 const engine=createMotionEngine({navigationWeights:nav,routeSupportEnabled:true,requireRouteCalibration:true,restYaw:0,horizontalNavigationLimit:64,autoBlink:false});
 assert(engine.setRouteSupportFeet(cal,undefined,true,()=>createPhasePrior(asset,cal,profiles,prior,{form,freeArms:false})));
 const limiter=createCaudalFrameLimiter(asset);engine.relocate([0,0,0]);engine.setIntent({prompt:'idle',spatialTarget:[0,0,0]});for(let i=0;i<90;i++)limiter.apply(engine.step(dt),dt);
 let goal=scenario.initial; const go=()=>engine.setIntent({prompt:'慢慢走去看看',urgency:.33,mood:'curious',spatialTarget:goal,gazeTarget:[goal[0],.49,goal[2]]});go();
 let prev=null,settled=0,ticks=0,landing=0,rootMismatch=0,unsupported=0,maxAnkleJump=0,rootSpeed=0,floorBelow=0,plantedPairs=0,plantNearFloorMaxDrift=0,plantNearFloorDisplacements=[],stanceMaxAnkleDrift=0,rootPath=0,peakSwing=0;
 for(let tick=0;tick<850;tick++){
  if(tick===scenario.tick){goal=scenario.goal;go();}
  const frame=limiter.apply(engine.step(dt),dt), world=fk(asset.nodes,frame), contact=frame.footContacts,r=frame.rootPosition;
  const current={root:r,feet:{}};
  const targetError=s*Math.hypot(r[0]-goal[0],r[2]-goal[2]);
  if(contact.L.planted&&contact.R.planted&&targetError<.004&&!frame.phaseMotion)settled++;else settled=0;
  if(frame.routeSupport?.supportRoot){const own=frame.routeSupport.supportRoot;rootMismatch=Math.max(rootMismatch,s*Math.hypot(own.x-r[0],own.z-r[2]));}
  if(!(contact.L.planted||contact.R.planted))unsupported++;
  rootSpeed=Math.max(rootSpeed,s*Math.hypot(frame.rootVelocity[0],frame.rootVelocity[2]));
  for(const side of sides){
   const model=world[feet[side]],point=v=>[v[0]+r[0]*s,v[1],v[2]+r[2]*s];
   const all=[...patches[side].forefoot,...patches[side].heel].map(w=>point(skinSoleWitness(w,world)));
   const ankle=point(Array.from(model.slice(12,15)));current.feet[side]={points:all,ankle,plant:contact[side].planted};
   const floorMin=Math.min(...all.map(v=>v[1]));floorBelow=Math.max(floorBelow,Math.max(0,-floorMin));
   if(!contact[side].planted)peakSwing=Math.max(peakSwing,floorMin);
   if(prev){const last=prev.feet[side];maxAnkleJump=Math.max(maxAnkleJump,distance(last.ankle,ankle));if(!last.plant&&contact[side].planted)landing++;
    if(last.plant&&contact[side].planted){stanceMaxAnkleDrift=Math.max(stanceMaxAnkleDrift,distance(last.ankle,ankle));
      for(let j=0;j<all.length;j++){const x=all[j],y=last.points[j];if(Math.abs(x[1])<.003*s&&Math.abs(y[1])<.003*s){const d=Math.hypot(x[0]-y[0],x[2]-y[2]);plantNearFloorMaxDrift=Math.max(plantNearFloorMaxDrift,d);plantNearFloorDisplacements.push(d);plantedPairs++;}}
    }
   }
  }
  if(prev)rootPath+=distance(prev.root,r)*s;prev=current;ticks=tick+1;if(settled>=39&&tick>=(scenario.tick??0))break;
 }
 assert(settled>=39,'did not settle');assert.equal(unsupported,0,'both feet lost support');assert(rootMismatch<1e-5,'common root ownership broken');assert(maxAnkleJump<.045,'ankle jumped');
 plantNearFloorDisplacements.sort((x,y)=>x-y);return {ticks,settled,landing,unsupported,rootMismatchMm:rootMismatch*1000,rootSpeedPeak:rootSpeed,rootPath,ankleJumpMaxMm:maxAnkleJump*1000,consecutivePlantedAnkleDriftMaxMm:stanceMaxAnkleDrift*1000,
  nearFloorMaterialPairs:plantedPairs,nearFloorMaterialDriftMaxMm:plantNearFloorMaxDrift*1000,nearFloorMaterialDriftP95Mm:(plantNearFloorDisplacements[Math.floor(.95*(plantedPairs-1))]??0)*1000,
  maxSoleBelowFloorMm:floorBelow*1000,peakAirborneLowestWitnessMm:peakSwing*1000};
 }finally{Math.random=old;}
}
const report={form,source:'Mature r18 actual bones/shoe-only material witnesses and full 60Hz pose solver. These are geometric proxies, not a renderer occlusion or actual force observation.',candidate:fit,soleWitnesses:Object.fromEntries(sides.map(x=>[x,{heel:patches[x].heel.length,forefoot:patches[x].forefoot.length}])),scenarios:{}};
for(const scenario of scenarios)report.scenarios[scenario.name]={baseline:run(base,scenario),candidate:run(candidate,scenario)};
fs.writeFileSync(a.out,JSON.stringify(report,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(report,null,2));
