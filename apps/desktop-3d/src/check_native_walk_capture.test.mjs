import assert from 'node:assert/strict';
import test from 'node:test';
import {snapshotWalkPose} from './check_native_walk.mjs';

test('a sampled draw keeps actual hair joint angles without serializing the entire rig or retaining its identity',()=>{
  const nodes=[];nodes.push({nodes});
  const pose={rootPosition:new Float32Array([.25,.5,.75]),cranialKinematic:{binding:{owner:nodes},records:new Map([[7,{angles:new Float32Array([0,.5,-.25]),witness:'runtime-owned'}]])}};
  const snapshot=snapshotWalkPose(pose);
  assert.deepEqual(snapshot,{rootPosition:[.25,.5,.75],cranialTrace:[[7,0,.5,-.25]]});
  assert.equal(pose.cranialKinematic.binding.owner,nodes);
  assert.doesNotThrow(()=>JSON.stringify(snapshot));
});
