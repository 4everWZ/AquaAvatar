import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const [repoArg,originalArg,newArg,outArg,navArg]=process.argv.slice(2);
if(!repoArg||!originalArg||!newArg||!outArg||!navArg)throw Error('repo originalQ derivative output.json navigation-policy.json');
const repo=path.resolve(repoArg),runtime=path.join(repo,'packages/aqua-avatar-runtime/src');
const imp=p=>import(pathToFileURL(p));const {parseGlbBrowser,resolveMorphWeightBrowser}=await imp(path.join(runtime,'preview_gl.mjs'));
const {evaluatePoseWorldMatrices,createCaudalFrameLimiter,faceWeights}=await imp(path.join(runtime,'pose_rotations.mjs'));
const {skinContactLabels,contactWeights}=await imp(path.join(runtime,'contact_surface.mjs'));
const {footSkinSamples}=await imp(path.join(runtime,'sole_probe.mjs'));
const {elasticGeometry}=await imp(path.join(runtime,'caudal_elastic.mjs'));
const {prepareDeskCandidate,combinedDeskModelSha}=await imp(path.join(runtime,'desk_candidate.mjs'));
const {originalQSurfaceEncoder}=await imp(path.join(repo,'apps/desktop-3d/src/forearm_surface_packet.mjs'));
const {createMotionEngine}=await imp(path.join(repo,'packages/motion-engine/index.mjs'));
const raw=[fs.readFileSync(originalArg),fs.readFileSync(newArg)],sha=raw.map(x=>createHash('sha256').update(x).digest('hex'));
const a=raw.map(parseGlbBrowser);assert.equal(sha[0],combinedDeskModelSha);
const [old,nw]=a;assert.equal(old.nodes.length,329);assert.equal(nw.nodes.length,329);assert.equal(old.skins[0].joints.length,177);
function digestMesh(asset){
 const rows=[];for(const node of asset.nodes){if(node.mesh==null)continue;
 for(const [pi,p]of asset.meshes[node.mesh].primitives.entries())rows.push({node:node.i,mi:node.mesh,pi,targets:p.targets.length,triangles:(p.idx?.length??p.pos.length/3)/3});}
 return rows;
}
const mp=a.map(digestMesh);const morph=mp.map(rows=>rows.filter(p=>p.targets).length);assert.deepEqual(morph,[33,34]);
const mapping=mp.map(rows=>Object.fromEntries(rows.map((p,i)=>[p.node+'/'+p.pi,i])));
const shifted=mp[0].filter(p=>mapping[0][p.node+'/'+p.pi]!==mapping[1][p.node+'/'+p.pi]).length;
const sr=a.map(asset=>asset.meshes.flatMap((m,mi)=>m.primitives.flatMap((p,pi)=>asset.seatedRear?.surfaces.has(p)?[mi+'/'+pi]:[])));
assert.equal(sr[0].length,24);assert.deepEqual(sr[0],sr[1]);
const ci=a.map(asset=>{
 const owner=asset.nodes.find(n=>n.mesh===66).i,labels=skinContactLabels(asset.nodes,asset.skins[0]);return {whole:contactWeights(asset.meshes[66].primitives[13],owner,labels),extra:asset.meshes[66].primitives[33]?contactWeights(asset.meshes[66].primitives[33],owner,labels):null,labels:labels.joints};
});assert.deepEqual(ci[0].labels,ci[1].labels);assert.deepEqual(ci[0].whole,ci[1].whole);assert.deepEqual(ci[0].whole.slice(0,452*2),ci[1].extra);
const fsamples=a.map(asset=>{
 const feet=Object.fromEntries(['L','R'].map(s=>[s,asset.nodes.findIndex(n=>n.name==='J_Bip_'+s+'_Foot')]));
 return footSkinSamples(asset,feet,m=>!!m&&/Patent shoes|Shoes_01_CLOTH/i.test(m.name));});
assert.deepEqual(fsamples[0],fsamples[1]);
const support=a.map(asset=>{
 const rest=evaluatePoseWorldMatrices(asset.nodes,{});const bones={};
 for(const s of ['L','R']){const q=['UpperArm','LowerArm','Hand','Foot'].map(v=>asset.nodes.findIndex(n=>n.name==='J_Bip_'+s+'_'+v));bones[rest[q[0]][12]<0?'L':'R']=q;}
 const cnt={L:0,R:0};for(const node of asset.nodes){if(node.mesh==null||node.skin==null)continue;const skin=asset.skins[node.skin];
 for(const p of asset.meshes[node.mesh].primitives){if(!p.joints||!p.weights)continue;for(const i of new Set(p.idx??Array.from({length:p.pos.length/3},(_,i)=>i))){
 let total=0,sw={L:0,R:0};for(let k=0;k<4;k++){const j=skin.joints[p.joints[i*4+k]],w=p.weights[i*4+k];total+=w;for(const s of ['L','R'])if(j===bones[s][1])sw[s]+=w;}
 for(const s of ['L','R'])if(total>0&&sw[s]/total>=.65)cnt[s]++;
 }}}return cnt;
});assert.deepEqual(support[0],support[1]);assert.deepEqual(support[0],{L:553,R:566});
const admitted=a.map((asset,i)=>prepareDeskCandidate(asset,sha[i],{combinedTrial:true})?.profile??null);
assert.deepEqual(admitted,['q_combined_dual_arm',null]);
const encoder=a.map(asset=>{try{originalQSurfaceEncoder(asset);return 'accepted';}catch(e){return String(e.message)};});
assert.equal(encoder[0],'accepted');assert.notEqual(encoder[1],'accepted');
const opts={elastic:true,cloth:true,shaftTissue:true,swingSoleClearance:true};
const limiters=a.map(asset=>createCaudalFrameLimiter(asset,opts));
const geom=a.map(asset=>{const e=elasticGeometry(asset);return e?{mesh:e.mesh,primitive:e.primitive}:null});
assert.deepEqual(geom[0],geom[1]);assert.ok(geom[0]);
const nav=JSON.parse(fs.readFileSync(navArg));const e=createMotionEngine({navigationWeights:nav,autoBlink:false,restYaw:0});e.relocate([0,0,0]);e.setIntent({prompt:'idle',mood:'calm',spatialTarget:[0,0,0]});
const phases={0:[.55,0,0],36:[-.55,0,.05],72:[-.40,.22,.08],124:[-.37,0,.04]};let maxDiff=0,number=0,changedFrame=0;
for(let i=0;i<222;i++){
 if(phases[i])e.setIntent({prompt:'move with tail',spatialTarget:phases[i],mood:'calm',urgency:.68});
 const pose=e.step(1/60),f=limiters.map(l=>l.apply(pose,1/60));const w=a.map((asset,k)=>evaluatePoseWorldMatrices(asset.nodes,f[k]));
 let d=0;for(let j=0;j<w[0].length;j++)for(let k=0;k<16;k++)d=Math.max(d,Math.abs(w[0][j][k]-w[1][j][k]));
 maxDiff=Math.max(maxDiff,d);changedFrame+=+(d!==0);number++;assert.equal(d,0,'source and candidate physical matrix differ under held same controller');
}
const report={sourceSha:sha[0],derivativeSha:sha[1],nodes:329,joints:177,parents:mp.map(x=>x.length),morphParents:morph,morphSlots:mp.map(x=>x.reduce((s,v)=>s+v.targets,0)),originalParentLabelsShifted:shifted,selectedNewParent:mp[1].find(x=>x.mi===66&&x.pi===33),seatedRearBindings:sr[0],elasticTarget:geom[0],soleWitnessCounts:[fsamples[0].L.length,fsamples[0].R.length],sameSoleWitnesses:true,armSupportSampleCounts:support[0],sameAllHeadTailRigLabelsAndSelectedBytes:true,deskExplicitTrialProfileByActualSha:admitted,originalEncoderByActualParsedRig:encoder,offlineRealControllerSteps:number,physicalMatrixMaxAbsDifference:maxDiff,matrixDifferenceFrames:changedFrame,authority:'Not source/cert grant. Old runtime rejected derivative from actual sha and changed counts. Existing original model may keep its existing admission; candidate only geometric equivalence.'};
fs.writeFileSync(outArg,JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify(report));
