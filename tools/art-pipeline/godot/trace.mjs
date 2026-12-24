import fs from 'node:fs';
import path from 'node:path';
import {parseGlbBrowser,resolveMorphWeightBrowser} from './runtime/packages/aqua-avatar-runtime/src/preview_gl.mjs';
import {createMotionEngine} from './runtime/packages/motion-engine/index.mjs';
import {createCaudalFrameLimiter,evaluatePoseWorldMatrices,getGroundNeutralFootCalibration,faceWeights,getWalkingDrapeReadiness} from './runtime/packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {bindSoleRocker} from './runtime/packages/aqua-avatar-runtime/src/sole_rocker_binding.mjs';
import {makeRockerProfile} from './runtime/packages/motion-engine/stride_progression.mjs';
import {createPhasePrior} from './runtime/packages/aqua-avatar-runtime/src/contact_phase_prior.mjs';
import {contactPhaseCoefficients} from './runtime/packages/aqua-avatar-runtime/src/contact_phase_coefficients.mjs';
const [models,out]=process.argv.slice(2),nav=JSON.parse(fs.readFileSync(path.join(models,'navigation-policy.json')));
for(const form of ['chibi','mature']){
 const raw=fs.readFileSync(path.join(models,form+'.glb')),asset=parseGlbBrowser(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength));
 const engine=createMotionEngine({navigationWeights:nav,restYaw:0,horizontalNavigationLimit:64,groundedGaitEnabled:true,routeSupportEnabled:true,requireRouteCalibration:true,autoBlink:true});
 const cal=getGroundNeutralFootCalibration(asset.nodes),roll=bindSoleRocker(asset,makeRockerProfile),q=form==='chibi';
 if(!cal||!roll||!engine.setRouteSupportFeet(cal,q?raw=>getWalkingDrapeReadiness(asset.nodes,raw).ready:undefined,true,()=>createPhasePrior(asset,roll.calibration,roll.profiles,contactPhaseCoefficients,{form,freeArms:q})))throw Error('unbound rig '+form);
 const limiter=createCaudalFrameLimiter(asset,{cranial:true,swingSoleClearance:true});
 engine.relocate([0,0,0]);engine.setIntent({prompt:'idle',mood:'calm',spatialTarget:[0,0,0]});
 const step=()=>{let p=engine.step(1/60);if(q)p={...p,emptyHandLayout:1,...(p.routeSupport?.active?{walkPelvisDrape:{mode:'owned'}}:{})};return limiter.apply(p,1/60);};
 for(let i=0;i<120;i++)step();
 const frames=[];let turn=false,touch=false,sourceYaw=[];
 for(let i=0;i<360;i++){
  if(i===120)turn=engine.requestRestFacing(Math.PI/2);
  if(i===240)touch=engine.noteTouch('poke',{region:'face',side:'R',gesture:'tap',mood:'calm'});
  const p=step();sourceYaw.push(p.rootYaw);
  // 60-Hz pose source; two renderers get the same 30Hz sampled frame and weight.
  if(i%2===0){
   const ms=evaluatePoseWorldMatrices(asset.nodes,p).map(m=>Array.from(m));
   const morphs={};for(const [mi,m] of asset.meshes.entries()){
    const records=m.primitives.filter(x=>x.targets?.length);
    if(!records.length)continue;
    const pr=records[0],bs=faceWeights(pr.targets,p.blendShapes);
    const target=Object.fromEntries(pr.targets.map((t,k)=>[t.name,resolveMorphWeightBrowser(t.name,bs,m.defaultWeights[k]??0)]));
    morphs[mi]=target;
   }
   frames.push({i,pose:p,ms,morphs,phase:i<120?'idle':i<240?'turn':'touch'});
  }
 }
 if(!turn||!touch)throw Error('real source turn/touch not accepted '+form+' '+turn+' '+touch);
 const changes=Math.max(...sourceYaw)-Math.min(...sourceYaw);if(changes<.35)throw Error('real turn did not move '+form+' '+changes);
 fs.writeFileSync(path.join(out,form+'-trace.json'),JSON.stringify({form,height:asset.height,dt:1/30,turnAccepted:turn,touchAccepted:touch,actualYawRange:changes,nodes:asset.nodes.map(n=>({name:n.name,mesh:n.mesh,skin:n.skin,parent:n.parent})),frames}));
 console.log(form,asset.height,frames.length,changes);
}
