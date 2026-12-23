import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {DT,stages,validate,snap,outcomes} from './scenario.mjs';
const [repo,stage]=process.argv.slice(2);
const load=(root,relative)=>import(pathToFileURL(path.join(root,relative)));
const original=await load(repo,'packages/motion-engine/index.mjs');
const variant=await load(stage,'packages/motion-engine/index.mjs');
const contract=await load(repo,'packages/contracts/motion.mjs');
const navigationWeights=JSON.parse(fs.readFileSync(path.join(stage,'navigation-policy.json'),'utf8'));
assert.deepEqual(navigationWeights,JSON.parse(fs.readFileSync(path.join(repo,'.local/models/navigation-policy.json'),'utf8')));
const options={navigationWeights,restYaw:0};
function run(pairName){
 const a=original.createMotionEngine(options),b=variant.createMotionEngine(options);
 assert.deepEqual(a.metadata,b.metadata);
 assert.deepEqual(a.getState(),b.getState());
 let prev=null,frames=0,results=[];
 for(const stage of stages){
  stage.enter(a);stage.enter(b);
  assert.deepEqual(a.getState(),b.getState());
  let last;
  for(let n=0;n<stage.n;n++){
   const x=a.step(DT),y=b.step(DT);
   assert.deepEqual(x,y);
   assert.deepEqual(a.getState(),b.getState());
   const r1=original.mapPoseToChibiV1Rig(x),r2=variant.mapPoseToChibiV1Rig(y);
   const c1=contract.validatePoseFrame(original.toContractPoseFrame(x)),c2=contract.validatePoseFrame(variant.toContractPoseFrame(y));
   assert.deepEqual(r1,r2);assert.deepEqual(c1,c2);
   validate(a,x,r1,c1,prev);prev=x;frames++;
   last=snap(x,a);
  }
  results.push({name:stage.name,n:stage.n,last});
 }
 return {pairName,frames,results,outcomes:outcomes(results)};
}
const cold=run('first module pair');
const warm=run('same imported modules after complete first trajectory');
assert.deepEqual(cold.outcomes,warm.outcomes);
console.log(JSON.stringify({runtime:process.version,exactTickPairs:cold.frames+warm.frames,rawFrameStateRigAndContract:'deepStrictEqual on every tick',cold,warm},null,2));
