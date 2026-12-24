import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {parseGlbBrowser} from './preview_gl.mjs';
import {evaluatePoseWorldMatrices} from './pose_rotations.mjs';
import {MATURE_FLOOR_MODEL_SHA} from './mature_floor_rest.mjs';
import {prepareMatureFloorRestSidecar} from './mature_floor_rear.mjs';
const file=new URL('../../../.local/reviews/volume-graft/tail-tip-rounding/planform-pass/mature-rounded-candidate.glb',import.meta.url);
const chart=new URL('../../../.local/reviews/volume-graft/ground-sit/mature-floor-rest-b90.chart.json',import.meta.url);
const receipt={enabled:true,modelSha256:MATURE_FLOOR_MODEL_SHA,chartSha256:'7314ba7c7230f072771826b111756691038aeb014ead2686739d603cd9700a59'};
test('ordinary non-floor poses spend no mesh scan or upload on an optional fitted rear garment',{skip:!fs.existsSync(file)||!fs.existsSync(chart)},async()=>{
 const asset=parseGlbBrowser(fs.readFileSync(file));
 const source=fs.readFileSync(chart);
 assert.equal(await prepareMatureFloorRestSidecar(asset,source,MATURE_FLOOR_MODEL_SHA,{...receipt,enabled:false}),null);
 const fixture=await prepareMatureFloorRestSidecar(asset,source,MATURE_FLOOR_MODEL_SHA,receipt);
 assert.ok(fixture);const rear=fixture.rear,W=evaluatePoseWorldMatrices(asset.nodes,{})[rear.owner];
 for(let i=0;i<350;i++){const q=rear.sample(W,false);assert.equal(q.receipt.restored,true);assert.equal(q.changed,false);}
 assert.deepEqual(rear.stats(),{bound:true,active:false,solves:0,restores:0,cacheHits:0,sourceScans:0});
 assert.equal(rear.positions.every((v,i)=>v===rear.source.pos[i]),true);assert.equal(rear.normals.every((v,i)=>v===rear.source.nrm[i]),true);
});
