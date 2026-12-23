import test from 'node:test';
import assert from 'node:assert/strict';
import {skinContactLabels,contactWeights} from './contact_surface.mjs';
const nodes=[['hips',-1],['head',0],['DS_hair_43',1],['Aqua_caudal_01',0],['Aqua_fluke.L',3],['DS_ribbon_tail_L_03',0],['foot.L',0]].map(([name,parent])=>({name,parent}));
test('skin labels follow ancestry through hair and flukes, not garment names or joint slot order',()=>{
  const labels=skinContactLabels(nodes,{joints:[6,5,4,3,2,1,0]});
  assert.deepEqual(labels.joints,[0,0,2,2,1,1,0]);assert.equal(labels.node(-1),0);
  const p={pos:new Float32Array(9),joints:[4,0,0,0,3,0,0,0,1,0,0,0],weights:[.75,.25,0,0,.3,.1,0,0,1,0,0,0]};
  assert.deepEqual([...contactWeights(p,0,labels)],[191,0,0,191,0,0]);
  assert.deepEqual([...contactWeights({pos:[0,0,0]},2,labels)],[255,0]);
});
test('Chibi fox-tail rig and ear under the head are semantic, ribbon remains body',()=>{
  const root=[['root',-1],['J_Bip_C_Head',0],['J_Opt_L_CatEar1_02',1],['J_Opt_C_FoxTail1_01',0],['Q fluke.R',3],['Q ribbon tip.L',0]].map(([name,parent])=>({name,parent}));
  assert.deepEqual(skinContactLabels(root,{joints:[1,2,3,4,5]}).joints,[1,1,2,2,0]);
});
