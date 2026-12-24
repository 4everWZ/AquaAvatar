import {test} from 'node:test';
import assert from 'node:assert/strict';
import {includesVirtualFloor,shoePatchOpacity,createMatureSkinFinish} from './figure_finish.mjs';

test('skin-only selects only two known Mature materials and has no floor path',()=>{
 const recorded=[];const gl={getUniformLocation:(_,n)=>n,uniform1i:(n,v)=>recorded.push([n,v])};
 const f=createMatureSkinFinish(gl,{});
 f.setAsset({materials:[{name:'Material_skin_unified'},{name:'Aqua mature | skin below knee'},{name:'Aqua | Eye'},{name:'Cloth'}]});
 for(const [i,enabled] of [[0,true],[0,false],[1,true],[2,true],[3,true],[null,true]])f.material(i,enabled);
 assert.deepEqual(recorded,[['uFigureSkin',1],['uFigureSkin',0],['uFigureSkin',1],['uFigureSkin',0]]);
 assert.deepEqual(f.info(),{skinMaterialNames:['Material_skin_unified','Aqua mature | skin below knee'],floorProgram:false});
 assert.equal(typeof f.draw,'undefined');f.dispose();
});
test('a detached or not yet planted foot has no receiver while landing',()=>{
 const sample=(locomotion,y,planted,seated=0)=>({locomotion,rootPosition:[0,y,0],footContacts:{L:{planted},R:{planted:false}},activityPose:{seated}});
 assert.equal(includesVirtualFloor(sample('ascent',0,true)),false);
 assert.equal(includesVirtualFloor(sample('swim',0,true)),false);
 assert.equal(includesVirtualFloor(sample('landing',.1,true)),false);
 assert.equal(includesVirtualFloor(sample('landing',0,false)),false);
 assert.equal(includesVirtualFloor(sample('landing',.003,true)),true);
 assert.equal(includesVirtualFloor(sample('ground',0,true,.9)),false);
 assert.equal(includesVirtualFloor(sample('run',0,true)),true);
});
test('both low skinned sole geometry and a planted side are required',()=>{
 assert.equal(shoePatchOpacity(0,false),0);
 assert.equal(shoePatchOpacity(.08,true),0);
 assert.equal(shoePatchOpacity(-.04,true),0);
 assert.equal(shoePatchOpacity(NaN,true),0);
 assert.equal(shoePatchOpacity(0,true),.23);
 assert.ok(shoePatchOpacity(.018,true)>0 && shoePatchOpacity(.018,true)<.23);
});
