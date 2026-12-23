// Offline replay of the real runtime, including the collision geometry emitted by the actual seat renderer.
import fs from 'node:fs';import path from 'node:path';import {execFileSync} from 'node:child_process';
import {createMotionEngine} from '../../../../packages/motion-engine/index.mjs';
import {parseGlbBrowser} from '../../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
import {createCaudalFrameLimiter,evaluatePoseWorldMatrices,getActivityAnchors} from '../../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {createActivityProps} from '../../../../packages/aqua-avatar-runtime/src/activity_props.mjs';
const [rootArg,outArg,input]=process.argv.slice(2);if(!rootArg||!outArg)throw Error('Expected: REPO NEW_REVIEW_DIRECTORY [GLB]');
const root=fs.realpathSync(rootArg),review=fs.realpathSync(path.join(root,'.local','reviews')),dir=path.resolve(outArg);
const parent=fs.realpathSync(path.dirname(dir)),rel=path.relative(review,parent);
if(rel==='..'||rel.startsWith('..'+path.sep)||path.isAbsolute(rel))throw Error('Output must be within the private review tree.');
fs.mkdirSync(dir);
const source=execFileSync('git',['-C',root,'rev-parse','--short','HEAD'],{encoding:'utf8'}).trim();
const raw=fs.readFileSync(input??path.join(review,'volume-graft/chibi/water-silk/Aqua.glb'));const model=parseGlbBrowser(raw);
const e=createMotionEngine({autoBlink:false,restYaw:0}),limiter=createCaudalFrameLimiter(model,{elastic:true,cloth:true});e.relocate([0,0,0]);e.setIntent({prompt:'idle',mood:'calm',urgency:.18,spatialTarget:[0,0,0]});let p=limiter.apply(e.getState().frame,0);
for(let i=0;i<180;i++)p=limiter.apply(e.step(1/60),1/60);
const N=621, nn=model.nodes.length,A=new Float32Array(N*nn*16),contacts=[],events=[],poseFrames=[],seatMeshes={};const now=()=>[...e.getState().frame.rootPosition];
function supportTriangles(anchors,task){
 if(!anchors||task.seated<.01)return [];
 let buffer,matrix,col;const layers=[];const gl=new Proxy({createVertexArray(){return{};},createBuffer(){return{};},bufferData(_,vertices){buffer=vertices;},uniformMatrix4fv(_l,_t,v){matrix=Array.from(v);},uniform4f(_l,...v){col=v;},drawArrays(_t,first,count){const vertices=[];for(let i=first;i<first+count;i++){const x=buffer[6*i],y=buffer[6*i+1],z=buffer[6*i+2];vertices.push([0,1,2].map(a=>matrix[a]*x+matrix[4+a]*y+matrix[8+a]*z+matrix[12+a]));}layers.push({vertices,color:col});}}, {get(o,k){return o[k]??(()=>{});}});
 createActivityProps(gl,{}).draw(anchors,task);return layers;
}
for(let k=0;k<N;k++){
 if(k===30){e.setIntent({prompt:'sit',mood:'calm',spatialTarget:now()});events.push([k,'sit']);}
 if(k===180){e.setIntent({prompt:'idle',mood:'calm',spatialTarget:now()});events.push([k,'rise']);}
 if(k===300){e.setIntent({prompt:'walk',mood:'calm',urgency:.28,spatialTarget:[-.15,0,.10]});events.push([k,'turn and reverse-side walk']);}
 if(k===360){e.setIntent({prompt:'idle',mood:'calm',urgency:.18,spatialTarget:now()});events.push([k,'brake']);}
 if(k===450){e.setIntent({prompt:'sit',mood:'calm',spatialTarget:now()});events.push([k,'sit again']);}
 if(k)p=limiter.apply(e.step(1/60),1/60);
 const w=evaluatePoseWorldMatrices(model.nodes,p);w.forEach((m,i)=>A.set(m,(k*nn+i)*16));limiter.support(p,w);
 const seat=p.activityPose?.seated??0;contacts.push({tick:k,rootPosition:[...p.rootPosition],rootVelocity:[...p.rootVelocity],seat,rootYaw:p.rootYaw??0});poseFrames.push({blendShapes:p.blendShapes??{},activity:p.activityPose,rootYaw:p.rootYaw??0});if(seat>.01)seatMeshes[k]=supportTriangles(getActivityAnchors(model.nodes,w,p),p.activityPose);
}
fs.writeFileSync(path.join(dir,'sit-sweep.bin'),Buffer.from(A.buffer),{flag:'wx'});fs.writeFileSync(path.join(dir,'sit-capture.json'),JSON.stringify({form:'chibi',source,sweep:{frames:N,nodes:nn,tickRate:60,bin:'sit-sweep.bin'},nodeNames:model.nodes.map(n=>n.name),contacts,events,poseFrames,seatMeshes}),{flag:'wx'});
console.log(events,contacts.filter((_,i)=>[0,30,90,179,180,240,299,300,360,420,450,510,620].includes(i)));
