/** Emit exactly the joint worlds and seated support triangles used by Aqua's real renderer. */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createMotionEngine} from '../../../../packages/motion-engine/index.mjs';
import {parseGlbBrowser} from '../../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
import {evaluatePoseWorldMatrices,prepareTailFloorSamples,getActivityAnchors,createCaudalFrameLimiter} from '../../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {createActivityProps} from '../../../../packages/aqua-avatar-runtime/src/activity_props.mjs';
const repo=fileURLToPath(new URL('../../../../',import.meta.url));
const sampleTicks={};
function risingMidpoint(rig,form){
 const flukes=rig.nodes.flatMap((n,i)=>/^(?:Q fluke|Aqua_fluke)\.[LR]$/i.test(n.name)?[i]:[]);if(flukes.length!==2)throw Error('real fluke joints missing');
 const e=createMotionEngine({autoBlink:false}),limit=createCaudalFrameLimiter(rig);e.setIntent({prompt:'idle',mood:'calm',spatialTarget:[0,0,0]});
 let fr;for(let i=0;i<180;i++)fr=limit.apply(e.step(1/60),1/60);
 const point=f=>{const w=evaluatePoseWorldMatrices(rig.nodes,f);return [12,13,14].map(i=>(w[flukes[0]][i]+w[flukes[1]][i])/2);};
 const base=point(fr),trace=[];e.setTailIntent({lift:1,extension:1});
 for(let tick=1;tick<=150;tick++){const f=limit.apply(e.step(1/60),1/60),p=point(f);trace.push({f,dist:Math.hypot(...p.map((v,i)=>v-base[i]))});}
 const excursion=trace.at(-1).dist;if(excursion<.02)throw Error('tail did not visibly lift');
 const i=sampleTicks[form]??trace.reduce((best,x,k)=>Math.abs(x.dist/excursion-.5)<Math.abs(trace[best].dist/excursion-.5)?k:best,0);
 sampleTicks[form]=i;return {f:trace[i].f,meta:{tick60Hz:i+1,matchedTickFromOriginal:true,flukeJointExcursionMm:Math.round(excursion*1000),fractionOfFullLift:+(trace[i].dist/excursion).toFixed(4)}};
}
function make(rig,prompt,lift=0){
 const e=createMotionEngine({autoBlink:false}),limit=createCaudalFrameLimiter(rig);e.setIntent({prompt,mood:'calm',spatialTarget:[0,0,0]});
 if(lift)e.setTailIntent({lift,extension:.5});
 let result;for(let i=0;i<180;i++)result=limit.apply(e.step(1/60),1/60);return result;
}
function supportTriangles(anchors,task){
 if(task.seated<.95)return [];
 let buffer,matrix,col;const layers=[];
 const gl=new Proxy({createVertexArray(){return{};},createBuffer(){return{};},bufferData(_,vertices){buffer=vertices;},
  uniformMatrix4fv(_l,_transpose,v){matrix=Array.from(v);},uniform4f(_l,...v){col=v;},
  drawArrays(_t,first,count){const vertices=[];for(let i=first;i<first+count;i++){
   const x=buffer[6*i],y=buffer[6*i+1],z=buffer[6*i+2];vertices.push([0,1,2].map(a=>matrix[a]*x+matrix[4+a]*y+matrix[8+a]*z+matrix[12+a]));}
   layers.push({vertices,color:col});}}, {get(obj,key){return obj[key]??(()=>{});}});
 // The book is independent of the seating support. Export just the four cushion layers.
 createActivityProps(gl,{}).draw(anchors,{...task,read:0,eat:0});if(layers.length!==4)throw Error('expected only four actual cushion layers');return layers;
}
function capture(fn,form,version,out,sweep=false) {
 const rig=parseGlbBrowser(fs.readFileSync(fn));prepareTailFloorSamples(rig);
 const output={form,version,nodeNames:rig.nodes.map(n=>n.name),poses:{}};
 const poses={neutral:{f:make(rig,'idle')},seated:{f:make(rig,'sit')},reading:{f:make(rig,'read')},midlift:risingMidpoint(rig,form)};
 for(const [name,sample] of Object.entries(poses)){const frame=sample.f,world=evaluatePoseWorldMatrices(rig.nodes,frame),anchors=getActivityAnchors(rig.nodes,world,frame);
  if(!anchors||!world.every(m=>m.every(Number.isFinite)))throw Error('invalid world');
  output.poses[name]={world:world.map(m=>Array.from(m)),support:supportTriangles(anchors,frame.activityPose),seated:frame.activityPose.seated,liftSample:sample.meta,seat:anchors.seat};}
 if(sweep){
  // One uninterrupted renderer action trace. Bytes = frame × node × 16 little-endian glTF column-major floats.
  const e=createMotionEngine({autoBlink:false}),limit=createCaudalFrameLimiter(rig);e.setIntent({prompt:'idle',mood:'calm',spatialTarget:[0,0,0]});
  let f;for(let i=0;i<180;i++)f=limit.apply(e.step(1/60),1/60);
  const frames=193,nn=rig.nodes.length,a=new Float32Array(frames*nn*16);
  for(let k=0;k<frames;k++){
   if(k===1)e.setTailIntent({lift:1,extension:1});
   if(k===97)e.setTailIntent(null);
   if(k)f=limit.apply(e.step(1/60),1/60);
   const w=evaluatePoseWorldMatrices(rig.nodes,f);w.forEach((m,i)=>a.set(m,(k*nn+i)*16));
  }
  const bin=path.basename(out,'.json')+'-sweep.bin';if(new Uint8Array(new Uint16Array([1]).buffer)[0]!==1)throw Error('little endian floats required');
  fs.writeFileSync(path.join(path.dirname(out),bin),Buffer.from(a.buffer));output.sweep={bin,frames,nodes:nn,tickRate:60,liftFrom:1,releaseFrom:97};
 }
 fs.writeFileSync(out,JSON.stringify(output));console.log(form,version,rig.nodes.length,'nodes; neutral, seated, reading, matched midlift'+(sweep?', lift/release trace':''));
}
const args=process.argv.slice(2),opt=k=>args[args.indexOf(k)+1];
if(args.includes('--single')){
 const form=opt('--form'),tick=args.includes('--mid-tick')?Number(opt('--mid-tick')):null;
 if(!['chibi','mature'].includes(form)||(tick!==null&&(!Number.isInteger(tick)||tick<1||tick>150)))throw Error('supply actual form and, when matching another rig, its measured midpoint tick');
 if(tick!==null)sampleTicks[form]=tick-1;
 capture(opt('--single'),form,'candidate',opt('--output'),args.includes('--sweep'));
}else for(const form of ['chibi','mature']){
 const base=path.join(repo,'.local','reviews','volume-graft',form),socket=args.includes('--socket');
 const folder=socket?path.join(base,'waist-fit'):base;
 for(const [version,fn] of Object.entries({original:socket?path.join(base,'Aqua.glb'):path.join(repo,'.local','models',form+'_milestones','r18_flow','aqua_'+form+'_r18_flow.glb'),guide:path.join(folder,'Aqua.glb')}))
  capture(fn,form,version,path.join(folder,version+'-review-poses.json'));
}