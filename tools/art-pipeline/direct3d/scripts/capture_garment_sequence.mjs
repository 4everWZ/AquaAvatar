// Offline replay of native motion and the seat/book draw geometry actually present in each frame.
import fs from 'node:fs';import path from 'node:path';import {execFileSync} from 'node:child_process';
import {createMotionEngine} from '../../../../packages/motion-engine/index.mjs';
import {parseGlbBrowser} from '../../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
import {createCaudalFrameLimiter,evaluatePoseWorldMatrices,getActivityAnchors} from '../../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {createActivityProps} from '../../../../packages/aqua-avatar-runtime/src/activity_props.mjs';
const [rootArg,outArg,...args]=process.argv.slice(2);
const flags=args.filter(x=>x.startsWith('--')),inputs=args.filter(x=>!x.startsWith('--'));
if(!rootArg||!outArg||inputs.length>1||flags.length>1||flags.some(x=>x!=='--scenario=holdout-read-turn'))throw Error('Expected: REPO NEW_REVIEW_DIRECTORY [GLB] [--scenario=holdout-read-turn]');
const input=inputs[0],holdout=flags.length===1;
if(holdout&&!input)throw Error('An explicit Chibi GLB is required for the held-out trajectory.');
const root=fs.realpathSync(rootArg),review=fs.realpathSync(path.join(root,'.local','reviews')),dir=path.resolve(outArg);
const parent=fs.realpathSync(path.dirname(dir)),rel=path.relative(review,parent);
if(rel==='..'||rel.startsWith('..'+path.sep)||path.isAbsolute(rel))throw Error('Output must be within the private review tree.');
fs.mkdirSync(dir);
const source=execFileSync('git',['-C',root,'rev-parse','--short','HEAD'],{encoding:'utf8'}).trim();
const raw=fs.readFileSync(input??path.join(review,'volume-graft/chibi/water-silk/Aqua.glb'));const model=parseGlbBrowser(raw);
const e=createMotionEngine({autoBlink:false,restYaw:0}),limiter=createCaudalFrameLimiter(model,{elastic:true,cloth:true});e.relocate([0,0,0]);e.setIntent({prompt:'idle',mood:'calm',urgency:.18,spatialTarget:[0,0,0]});let p=limiter.apply(e.getState().frame,0);
for(let i=0;i<180;i++)p=limiter.apply(e.step(1/60),1/60);
const N=holdout?821:621, nn=model.nodes.length,A=new Float32Array(N*nn*16),contacts=[],events=[],poseFrames=[],seatMeshes={},bookMeshes={};const now=()=>[...e.getState().frame.rootPosition];
function supportTriangles(anchors,task){
 if(!anchors||task.seated<.01)return [];
 let buffer,matrix,col;const layers=[];const gl=new Proxy({createVertexArray(){return{};},createBuffer(){return{};},bufferData(_,vertices){buffer=vertices;},uniformMatrix4fv(_l,_t,v){matrix=Array.from(v);},uniform4f(_l,...v){col=v;},drawArrays(_t,first,count){const vertices=[];for(let i=first;i<first+count;i++){const x=buffer[6*i],y=buffer[6*i+1],z=buffer[6*i+2];vertices.push([0,1,2].map(a=>matrix[a]*x+matrix[4+a]*y+matrix[8+a]*z+matrix[12+a]));}layers.push({vertices,color:col});}}, {get(o,k){return o[k]??(()=>{});}});
 createActivityProps(gl,{}).draw(anchors,task);return layers;
}
function splitProps(layers,task){
 // The actual shared drawing calls: four 32-sided seat layers, then eleven
 // box draws for an open book. Validate count AND primitive sizes, fail if
 // another prop/renderer changes this contract. No synthetic prop geometry.
 const book=task.read>.05,seat=task.seated>.01;
 if(!seat){if(layers.length||book)throw Error('Book or seat without seated support');return {seat:[],book:[]};}
 if(task.eat>.05||layers.length!==4+(book?11:0)||layers.some((q,i)=>q.vertices.length!==(i<4?384:48)||q.vertices.some(v=>v.some(x=>!Number.isFinite(x)))))throw Error('Unexpected activity draw geometry');
 return {seat:layers.slice(0,4),book:layers.slice(4)};
}
const nodes=model.nodes.map(n=>n.name),hips=nodes.indexOf('J_Bip_C_Hips'),knees=['L','R'].map(s=>nodes.indexOf(`J_Bip_${s}_LowerLeg`));
if(holdout&&(!nodes.includes('Q05 skirt lining')||hips<0||knees.some(i=>i<0)))throw Error('Expected the Chibi skirt and its actual hip/knee bones');
const intent=(prompt,target=now(),urgency=.28)=>e.setIntent({prompt,mood:'calm',urgency,spatialTarget:target});
const event=(k,label,fn)=>{events.push([k,label]);fn();};
function heldOut(k){
 if(k===12)event(k,'opposite-side walk',()=>intent('walk',[.48,0,-.12]));
 if(k===80)event(k,'interrupt travel with sit',()=>intent('sit'));
 if(k===105)event(k,'interrupt incomplete sit',()=>intent('idle'));
 if(k===158)event(k,'reverse walk',()=>intent('walk',[-.43,0,.14],.31));
 if(k===284)event(k,'brake reverse walk',()=>intent('idle'));
 if(k===360)event(k,'read seated',()=>{const q=e.getState().q;intent('read',[q[0],q[2],q[1]],.18);});
 if(k===520)event(k,'look away while reading',()=>{const [x,y,z]=now();e.setGazeTarget([x+.32,y+.91,z+.30]);});
 if(k===576)event(k,'return eyes to book',()=>e.setGazeTarget(null));
 if(k===640)event(k,'rise from reading',()=>intent('idle'));
}
function localKneeZ(w){const H=w[hips];return knees.map(i=>{const K=w[i];return (K[12]-H[12])*H[8]+(K[13]-H[13])*H[9]+(K[14]-H[14])*H[10];});}
const heldWitness=[];
function validateHoldout(){
 const f=heldWitness,absMax=(rows,fn)=>Math.max(...rows.map(fn));
 const seat=f.filter(x=>x.seat>.01),read=f.filter(x=>x.read>.05),stable=f.slice(496,520);const reasons=[];
 if(f[79].speed<.02||f[104].seat<.05||f[104].seat>.9||f[155].seat>=f[104].seat*.5)reasons.push('did not interrupt travel and incomplete sit');
 if(f[79].rootX-f[12].rootX<.03||f[270].rootX-f[158].rootX>-.03)reasons.push('opposite directions missing');
 if(!stable.length||stable.some(x=>x.seat<.95||x.read<.95||x.books!==11||x.seats!==4))reasons.push('book unsupported or not settled');
 if(f.some(x=>x.seats!==(x.seat>.01?4:0)||x.books!==(x.read>.05?11:0)))reasons.push('prop separation');
 if(f.at(-1).seat>.01||f.at(-1).read>.05||f.at(-1).seats||f.at(-1).books)reasons.push('did not rise');
 const differences=f.map(x=>x.kneeZ[0]-x.kneeZ[1]);if(Math.min(...differences)>-.02||Math.max(...differences)<.02)reasons.push('knee direction insufficiently varied');
 const gaze=f.slice(536,571),before=f[516];if(gaze.some(x=>x.read<.95||x.seat<.95)||absMax(gaze,x=>Math.abs(x.eyePitch-before.eyePitch)+Math.abs(x.eyeYaw-before.eyeYaw))<.05)reasons.push('reading gaze did not change');
 const summary={settledReadFrames:stable.length,seatFrames:seat.length,bookFrames:read.length,kneeDifferenceRangeM:[Math.min(...differences),Math.max(...differences)],interruptedSeat:f[104].seat,afterInterruptSeat:f[155].seat,walkingSpeedAtSitMps:f[79].speed,rootX:[12,79,158,270].map(i=>f[i].rootX),gazeShift:absMax(gaze,x=>Math.abs(x.eyePitch-before.eyePitch)+Math.abs(x.eyeYaw-before.eyeYaw)),failures:reasons};
 if(reasons.length)throw Error('Invalid held-out trajectory: '+JSON.stringify(summary));return summary;
}
for(let k=0;k<N;k++){
 if(holdout)heldOut(k);else {
 if(k===30){e.setIntent({prompt:'sit',mood:'calm',spatialTarget:now()});events.push([k,'sit']);}
 if(k===180){e.setIntent({prompt:'idle',mood:'calm',spatialTarget:now()});events.push([k,'rise']);}
 if(k===300){e.setIntent({prompt:'walk',mood:'calm',urgency:.28,spatialTarget:[-.15,0,.10]});events.push([k,'turn and reverse-side walk']);}
 if(k===360){e.setIntent({prompt:'idle',mood:'calm',urgency:.18,spatialTarget:now()});events.push([k,'brake']);}
 if(k===450){e.setIntent({prompt:'sit',mood:'calm',spatialTarget:now()});events.push([k,'sit again']);}
 }
 if(k)p=limiter.apply(e.step(1/60),1/60);
 const w=evaluatePoseWorldMatrices(model.nodes,p);w.forEach((m,i)=>A.set(m,(k*nn+i)*16));limiter.support(p,w);
 const seat=p.activityPose?.seated??0;contacts.push({tick:k,rootPosition:[...p.rootPosition],rootVelocity:[...p.rootVelocity],seat,rootYaw:p.rootYaw??0});poseFrames.push({blendShapes:p.blendShapes??{},activity:p.activityPose,rootYaw:p.rootYaw??0});if(!holdout){if(seat>.01)seatMeshes[k]=supportTriangles(getActivityAnchors(model.nodes,w,p),p.activityPose);}
 else {
  const a=getActivityAnchors(model.nodes,w,p),task=p.activityPose,parts=splitProps(supportTriangles(a,task),task);
  if(parts.seat.length)seatMeshes[k]=parts.seat;if(parts.book.length)bookMeshes[k]=parts.book;
  heldWitness.push({seat,read:task.read??0,seats:parts.seat.length,books:parts.book.length,rootX:p.rootPosition[0],speed:Math.hypot(...p.rootVelocity),kneeZ:localKneeZ(w),eyePitch:p.blendShapes?.eyePitch??0,eyeYaw:p.blendShapes?.eyeYaw??0});
 }
}
const fromRepo=holdout?path.relative(root,fs.realpathSync(input)):'';
const split=holdout?{role:'validation',scenario:'holdout-read-turn',trajectoryUnit:'whole-sequence',excludedFromTraining:true,asset:fromRepo.startsWith('..'+path.sep)||path.isAbsolute(fromRepo)?path.basename(input):fromRepo.split(path.sep).join('/'),witness:validateHoldout()}:null;
fs.writeFileSync(path.join(dir,'sit-sweep.bin'),Buffer.from(A.buffer),{flag:'wx'});fs.writeFileSync(path.join(dir,'sit-capture.json'),JSON.stringify({form:'chibi',source,sweep:{frames:N,nodes:nn,tickRate:60,bin:'sit-sweep.bin'},nodeNames:model.nodes.map(n=>n.name),contacts,events,poseFrames,seatMeshes,...(holdout?{split,bookMeshes}:{})}),{flag:'wx'});
if(split)console.log(JSON.stringify(split));else console.log(events,contacts.filter((_,i)=>[0,30,90,179,180,240,299,300,360,420,450,510,620].includes(i)));
