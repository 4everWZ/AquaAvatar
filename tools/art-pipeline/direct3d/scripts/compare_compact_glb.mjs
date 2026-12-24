import fs from 'node:fs';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
const [root,source,compact,form]=process.argv.slice(2);
const mod=rel=>import(pathToFileURL(path.resolve(root,rel)));
const {parseGlbBrowser}=await mod('packages/aqua-avatar-runtime/src/preview_gl.mjs');
const {createMotionEngine}=await mod('packages/motion-engine/index.mjs');
const {evaluatePoseWorldMatrices,createCaudalFrameLimiter,getActivityAnchors}=await mod('packages/aqua-avatar-runtime/src/pose_rotations.mjs');
const assets=[source,compact].map(p=>parseGlbBrowser(fs.readFileSync(p)));
assert.deepStrictEqual(assets[0],assets[1]);
const report={form,nodes:assets[0].nodes.length,meshes:assets[0].meshes.length,images:assets[0].images.length,primitives:assets[0].meshes.reduce((a,m)=>a+m.primitives.length,0),poses:[]};
for(const prompt of ['idle','sit','read']){
 const results=assets.map(rig=>{
  const e=createMotionEngine({autoBlink:false});
  e.setIntent({prompt,mood:'calm',spatialTarget:[0,0,0]});
  const limit=createCaudalFrameLimiter(rig);
  let f;
  for(let i=0;i<180;i++)f=limit.apply(e.step(1/60),1/60);
  const w=evaluatePoseWorldMatrices(rig.nodes,f);
  return {f,w,anchors:getActivityAnchors(rig.nodes,w,f)};
 });
 assert.deepStrictEqual(results[0],results[1]);
 report.poses.push({prompt,activity:results[0].f.activityPose});
}
console.log(JSON.stringify(report));
