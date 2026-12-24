// Reproduce the private 8-second daily-life review with the real 60 Hz engine, per-rig limiter and desktop renderer.
// Usage: node render_daily_motion_review.mjs <AquaAvatar repository> <new .local/reviews/... directory>
// Inputs: .local/reviews/volume-graft/{chibi,mature}/water-silk/Aqua.glb.
// Requires Chromium/Chrome/Edge, FFmpeg and FFprobe; set CHROME, FFMPEG or FFPROBE to override.
import http from 'node:http';
import {captureSoftMotion,rankLeafSites} from './soft_motion_camera.mjs';
import {observeDrawnMaterial} from './material_observation.mjs';
import {captureGarmentAB} from './garment_blind_camera.mjs';
import {spawn,spawnSync} from 'node:child_process';
import {randomUUID,createHash,randomInt} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const [rootArg,outArg,...extra]=process.argv.slice(2);
const usage='Usage: node render_daily_motion_review.mjs <repository> <new review directory> [--soft-review=chibi|mature] [--source=<local-git-sha>] [--asset=<local-review-tag>] [--stimulus=local-press --response=on|off --output=stills|tracks]';
const garment=extra.includes('--garment-ab');
const garmentUsage='Usage: node render_daily_motion_review.mjs <repository> <new review directory> --garment-ab --baseline=<GLB> --candidate=<GLB> --capture=<60Hz capture JSON> --ticks=<first:last> --yaw=<degrees> [--fps=20]';
if(!rootArg||!outArg||extra.some(x=>garment?!/^--(?:garment-ab|(?:baseline|candidate|capture|ticks|yaw|fps)=.+)$/.test(x):!/^--(?:soft-review=(?:chibi|mature)|source=[a-f0-9]{7,40}|asset=[a-z0-9][a-z0-9-]{0,40}|stimulus=local-press|response=(?:on|off)|output=(?:stills|tracks))$/.test(x)))throw Error(garment?garmentUsage:usage);
const option=name=>extra.find(q=>q.startsWith('--'+name+'='))?.slice(name.length+3);
const softForm=option('soft-review'),source=option('source')??'current',candidate=option('asset')??'water-silk';
const stimulus=option('stimulus')??'daily',response=option('response')??'on';
const materialObservations=option('output')==='tracks';
const stills=option('output')==='stills'?[0,36,48,56,83,122,133,142,171,209]:null;
if(!garment&&((!softForm&&extra.length)||((option('response')||stills||materialObservations)&&stimulus!=='local-press')))throw Error(usage);
const root=await fs.realpath(rootArg), reviews=await fs.realpath(path.join(root,'.local','reviews'));
const out=path.resolve(root,outArg);
const within=(parent,child)=>{const p=path.relative(parent,child);return !!p&&p!=='..'&&!p.startsWith('..'+path.sep)&&!path.isAbsolute(p);};
if(!within(reviews,out))throw Error('Output must be inside existing .local/reviews.');
// Avoid overwriting an existing review or following a junction out of this private directory.
const parent=await fs.realpath(path.dirname(out));
if(parent!==reviews&&!within(reviews,parent))throw Error('Review parent escaped .local/reviews.');
const FPS=garment?Number(option('fps')??20):materialObservations?12:softForm?60:30;
let garmentConfig=null,garmentInputs=null;
if(garment){
  if(!['baseline','candidate','capture','ticks','yaw'].every(k=>option(k))||![10,12,15,20,30,60].includes(FPS))throw Error(garmentUsage);
  const [first,last,...rest]=option('ticks').split(':').map(Number),yaw=Number(option('yaw'));
  if(rest.length||![first,last].every(Number.isSafeInteger)||first<0||last<first||!Number.isFinite(yaw)||Math.abs(yaw)>360)throw Error(garmentUsage);
  const take=async p=>{const real=await fs.realpath(path.resolve(root,p));if(!within(reviews,real))throw Error('Input must be in the private review root');return real;};
  const baseline=await take(option('baseline')),alt=await take(option('candidate')),capture=await take(option('capture'));
  const m=JSON.parse(await fs.readFile(capture,'utf8')),s=m.sweep;
  if(s?.tickRate!==60||!Number.isInteger(s.frames)||!Number.isInteger(s.nodes)||last>=s.frames||s.nodes<1||s.nodes>4096||s.frames<1||s.frames>36000||path.basename(s.bin)!==s.bin)throw Error('Invalid capture sweep');
  const sweep=await take(path.join(path.dirname(capture),s.bin));
  const ticks=Array.from({length:Math.floor((last-first)/(60/FPS))+1},(_,i)=>first+i*(60/FPS));
  if(!ticks.length||ticks.length>999)throw Error('Choose a segment of at most 999 rendered frames');
  const order=randomInt(2)?[0,1]:[1,0];
  // The separate key is intentionally excluded from capture.json and the video.
  garmentConfig={ticks,yaw,order};garmentInputs={baseline,alt,capture,sweep,meta:{sweep:s,nodeNames:m.nodeNames,poseFrames:m.poseFrames,contacts:m.contacts}};
}
await fs.mkdir(out); // no recursive creation or overwrite after parsing the replay inputs
const frames=path.join(out,'frames');await fs.mkdir(frames);
const WIDTH=garment?1280:softForm?864:1980,HEIGHT=garment?520:softForm?1152:1460,COUNT=garment?garmentConfig.ticks.length:materialObservations?42:stimulus==='local-press'?210:softForm?461:241;
const engine='packages/motion-engine/index.mjs', renderer='packages/aqua-avatar-runtime/src/preview_gl.mjs';
const inputs=new Map(),mimes=new Map();
const add=(key,value,mime)=>{inputs.set(key,value);mimes.set(key,mime);};
async function allowModule(rel){
  if(inputs.has(rel))return;
  if(!/^packages\/(?:aqua-avatar-runtime\/src|motion-engine|contracts)\/.*\.mjs$/.test(rel))throw Error('unexpected source import '+rel);
  let code;
  if(source==='current')code=await fs.readFile(path.join(root,rel),'utf8');
  else{const r=spawnSync('git',['-C',root,'show',source+':'+rel],{encoding:'utf8',maxBuffer:16*1024*1024,windowsHide:true});if(r.status!==0)throw Error('Cannot read committed '+rel+' at '+source+' '+r.stderr);code=r.stdout;}
  // Only this one private HTTP module is instrumented for an archived pose.
  // Renderer source on disk and all runtime/desktop inputs remain unchanged.
  if(garment&&rel===renderer){
    const anchor='const world = evaluatePoseWorldMatrices(asset.nodes, pose);';
    if(code.split(anchor).length!==2)throw Error('Renderer replay anchor changed');
    code=code.replace(anchor,'const world = pose.qaCapturedWorld;');
  }
  add(rel,Buffer.from(code),'text/javascript');
  for(const m of code.matchAll(/(?:from|import)\s*['"](\.[^'"]+\.mjs)['"]/g))
    await allowModule(path.posix.normalize(path.posix.join(path.posix.dirname(rel),m[1])));
}
for(const p of [engine,renderer,'packages/aqua-avatar-runtime/src/pose_rotations.mjs'])await allowModule(p);
const weights='packages/motion-engine/weights.json';add(weights,await fs.readFile(path.join(root,weights)),'application/json');
if(garment){
  const {baseline,alt,capture,sweep,meta}=garmentInputs,bytes=await fs.readFile(sweep);
  if(bytes.length!==meta.sweep.frames*meta.sweep.nodes*64)throw Error('Capture matrix byte count mismatch');
  add('garment-source.glb',await fs.readFile(baseline),'model/gltf-binary');
  add('garment-candidate.glb',await fs.readFile(alt),'model/gltf-binary');
  add('garment-capture.json',Buffer.from(JSON.stringify(meta)),'application/json');
  add('garment-sweep.bin',bytes,'application/octet-stream');
  await fs.writeFile(path.join(out,'private-blind-key.json'),JSON.stringify({left:garmentConfig.order[0]===0?'baseline':'candidate',right:garmentConfig.order[1]===0?'baseline':'candidate',baseline,alt,capture},null,2),{flag:'wx'});
}
if(!garment)for(const form of (softForm?[softForm]:['chibi','mature']))for(const version of [candidate]){
  const rel=path.join(root,'.local/reviews/volume-graft',form,version,'Aqua.glb');
  const real=await fs.realpath(rel), within=path.relative(reviews,real);
  if(within.startsWith('..')||path.isAbsolute(within))throw Error('Candidate path escaped review root');
  add(form+'-'+version+'.glb',await fs.readFile(real),'model/gltf-binary');
}
const identity=stimulus==='local-press'?{
  asset:createHash('sha256').update(inputs.get(softForm+'-'+candidate+'.glb')).digest('hex'),
  runtime:createHash('sha256').update(Buffer.concat([...inputs].filter(([name])=>name.startsWith('packages/')).sort(([a],[b])=>a.localeCompare(b)).flatMap(([name,buffer])=>[Buffer.from(name+'\\0'),buffer]))).digest('hex')
}:null;
let browser;
const systemBrowsers=process.platform==='win32'
  ? [path.join(process.env.ProgramFiles||'C:/Program Files','Google/Chrome/Application/chrome.exe'),
     path.join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Microsoft/Edge/Application/msedge.exe')]
  : process.platform==='darwin'
    ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']
    : ['/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser','/usr/bin/microsoft-edge'];
for(const p of [process.env.CHROME,...systemBrowsers].filter(Boolean)){
  try{await fs.access(p);browser=p;break;}catch{}
}
if(!browser)throw Error('No supported Chromium browser found; set CHROME to its executable.');
async function capture({createMotionEngine,parseGlbBrowser,createBrowserGlRenderer,evaluatePoseWorldMatrices,getActivityAnchors,createActivityProps,createCaudalFrameLimiter},candidate){
  const panels=[],CW=960,CH=644,FW=1980,FH=1460,DW=1400,DH=1400,SW=1050,SH=705,BG='#eaf0f4';
  const sheet=document.createElement('canvas');sheet.width=FW;sheet.height=FH;const ink=sheet.getContext('2d');
  function text(s,x,y,size=20){ink.fillStyle='#18313e';ink.font=size+'px "Microsoft YaHei", "Segoe UI", sans-serif';ink.fillText(s,x,y);}
  for(const form of ['chibi','mature']){
    const res=await fetch('./'+form+'-'+candidate+'.glb');if(!res.ok)throw Error('Cannot load '+form);
    const model=parseGlbBrowser(await res.arrayBuffer()),subjectHeight=model.height;model.height*=1.32;
    const views=[];
    for(const [kind,w,h,yaw] of [['full',CW,CH,55],['detail',DW,DH,139]]){
      const c=document.createElement('canvas');c.width=w;c.height=h;
      const view=createBrowserGlRenderer(c);if(!view)throw Error('WebGL failed '+form);
      view.setAsset(model);await view.whenTexturesReady();
      views.push({kind,w,h,yaw,c,view,gl:c.getContext('webgl2'),rgba:new Uint8Array(w*h*4),minimum:Infinity});
    }
    const e=createMotionEngine({autoBlink:true,restYaw:0});
    e.relocate([0,0,0]);e.setIntent({prompt:'idle',mood:'calm',urgency:.18,spatialTarget:[0,0,0]});
    if(!e.setTailSupport(true))throw Error('Standing-tail posture request rejected '+form);
    const limiter=createCaudalFrameLimiter(model);let f=limiter.apply(e.getState().frame,0),brace=null;
    for(let k=0;k<240;k++){f=limiter.apply(e.step(1/60),1/60);brace=limiter.support(f,evaluatePoseWorldMatrices(model.nodes,f));}
    if(!brace?.established)throw Error('Warm standing posture never acquired verified floor contact '+form);
    const flukes=model.nodes.flatMap((n,i)=>/^(?:Q fluke|Aqua_fluke)\.[LR]$/i.test(n.name)?[i]:[]);
    if(flukes.length!==2)throw Error('Not full rig '+form);
    panels.push({form,subjectHeight,model,views,e,limiter,f,flukes,goal:[.20,0,0],stats:[],nn:model.nodes.length,worldBuffer:new Float32Array(481*model.nodes.length*16),contactFrames:[],keyPoses:{}});
  }
  function box(p){
    const {rgba,gl,w,h}=p;gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
    if(gl.getError()!==gl.NO_ERROR)throw Error('WebGL read failure');
    let l=w,r=-1,t=h,b=-1,n=0;
    for(let q=3;q<rgba.length;q+=4)if(rgba[q]>24){const j=(q-3)/4,x=j%w,y=h-1-Math.floor(j/w);l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);n++;}
    if(n<1000||r<=l||b<=t)throw Error('Empty body');
    return {box:[l,t,r,b],count:n,margin:Math.min(l,w-1-r,t,h-1-b)};
  }
  function supportTriangles(anchors,task){
    if(!anchors||task.seated<.95)return [];
    let buffer,matrix,col;const layers=[];
    const gl=new Proxy({createVertexArray(){return{};},createBuffer(){return{};},bufferData(_,vertices){buffer=vertices;},
      uniformMatrix4fv(_l,_t,v){matrix=Array.from(v);},uniform4f(_l,...v){col=v;},drawArrays(_t,first,count){
      const vertices=[];for(let i=first;i<first+count;i++){const x=buffer[6*i],y=buffer[6*i+1],z=buffer[6*i+2];vertices.push([0,1,2].map(a=>matrix[a]*x+matrix[4+a]*y+matrix[8+a]*z+matrix[12+a]));}
      layers.push({vertices,color:col});}}, {get(o,k){return o[k]??(()=>{});}});
    createActivityProps(gl,{}).draw(anchors,task);if(layers.length!==4)throw Error('Expected four actual seat layers');return layers;
  }
  if(new Uint8Array(new Uint16Array([1]).buffer)[0]!==1)throw Error('Little-endian required');
  let saved=0;
  try{
    for(let k=0;k<=480;k++){
      for(const p of panels){
        if(k===90){if(!p.e.noteTouch('tail'))throw Error('Tail stimulus rejected');}
        if(k===104)p.e.setGazeTarget([.38,.62,.34]);
        if(k===200){p.e.setGazeTarget(null);p.e.setTailIntent(null);}
        if(k===240)p.e.setIntent({prompt:'walk',mood:'calm',urgency:.18,spatialTarget:p.goal});
        if(k===345)p.e.setIntent({prompt:'sit',mood:'calm',urgency:.18,spatialTarget:p.goal});
        let readiness=null;
        if(k){
          const {q,v,target}=p.e.getState();const motion=Math.hypot(v[0],v[1],v[2]),remaining=Math.hypot(target[0]-q[0],target[1]-q[2],target[2]-q[1]);
          readiness=1-Math.min(1,Math.max(0,motion/.35,remaining/.15)); // exact pre-step updateActivity formula
          p.f=p.limiter.apply(p.e.step(1/60),1/60);
        }
        const world=evaluatePoseWorldMatrices(p.model.nodes,p.f);world.forEach((m,i)=>p.worldBuffer.set(m,(k*p.nn+i)*16));
        if(world.some(m=>!m.every(Number.isFinite)))throw Error('Nonfinite world matrix');
        const anchors=getActivityAnchors(p.model.nodes,world,p.f);
        const brace=p.limiter.support(p.f,world);
        if((k<90)!==brace.established)throw Error('Unexpected floor-support receipt '+p.form+' tick '+k+' '+JSON.stringify(brace));
        const meta={tick:k,tailGroundSupport:{established:brace.established,minima:brace.minima??null,age:brace.age??null},readinessPreStep:readiness,seatRequested:k>=345,seated:p.f.activityPose.seated,seatRendered:p.f.activityPose.seated>.01,seat:anchors?.seat??null,seatRadius:anchors?.seatRadius??null,forward:anchors?.forward??null,footContacts:p.f.footContacts??null,rootPosition:p.f.rootPosition,rootVelocity:p.f.rootVelocity};
        p.contactFrames.push(meta);
        const key={0:'neutral',120:'touchResponse',200:'released',300:'walking',480:'seated'}[k]??(p.f.activityPose.seated>=.95&&!p.keyPoses.firstFullSeat?'firstFullSeat':null);
        if(key)p.keyPoses[key]={world:world.map(m=>Array.from(m)),support:supportTriangles(anchors,p.f.activityPose),...meta};
        if([0,90,120,200,240,345,420,480].includes(k))p.stats.push({tick:k,root:[...p.f.rootPosition],headYaw:p.f.headYaw,seated:p.f.activityPose.seated,tailLocalPitch:[...p.f.tailLocalPitch]});
      }
      if(k%2)continue;
      ink.fillStyle=BG;ink.fillRect(0,0,FW,FH);
      text('Aqua 日常动作 · 撑尾站定、轻碰、转步、坐下',18,29,24);
      const label=k<90?'站定 · 双脚双叶触地':k<104?'轻触尾巴':k<200?'身体和视线回应':k<240?'回到平静':k<345?'步态与转向':'平稳坐下';
      text(label+'　'+(k/60).toFixed(2)+'s / 8.00s　实际骨架控制 · 30fps',18,53,18);
      for(const [j,p] of panels.entries()){
        const w=evaluatePoseWorldMatrices(p.model.nodes,p.f),pt=p.flukes.map(i=>[12,13,14].map(a=>w[i][a]));
        for(const [i,v] of p.views.entries()){
          if(!v.view.render(p.f,v.yaw*Math.PI/180,false))throw Error('Render failed '+p.form+' '+v.kind);
          const x=20+j*976,y=64+i*674;ink.fillStyle='#fff';ink.fillRect(x,y,CW,CH+26);
          text((p.form==='chibi'?'Chibi':'Mature')+' | '+(i===0?'全身':'尾部近景'),x+10,y+22,16);
          if(!i){
            const b=box(v);v.minimum=Math.min(v.minimum,b.margin);
            if(b.margin<3)throw Error('Full body clipping '+p.form+' tick '+k+' '+JSON.stringify(b));
            ink.drawImage(v.c,x,y+26,CW,CH);
          }else{
            if(!v.crop){
              const a=pt.map(q=>v.view.projectPoint(q));if(a.some(q=>!q))throw Error('Cannot locate tail');
              const center=[(a[0][0]+a[1][0])*.5*DW,(a[0][1]+a[1][1])*.5*DH];
              v.crop=[Math.max(0,Math.min(DW-SW,Math.round(center[0]-SW/2))),Math.max(0,Math.min(DH-SH,Math.round(center[1]-SH*.48)))];
            }
            ink.drawImage(v.c,v.crop[0],v.crop[1],SW,SH,x,y+26,CW,CH);
          }
        }
      }
      text('Local controls · one touch · no model call · character-local fixed cameras',20,FH-12,16);
      const blob=await new Promise(resolve=>sheet.toBlob(resolve,'image/png'));if(!blob)throw Error('PNG encode failure');
      const n=String(saved++).padStart(3,'0'),res=await fetch('./frame/'+n,{method:'POST',body:blob});if(!res.ok)throw Error('Frame write failure '+n);
    }
    if(saved!==241)throw Error('Capture incomplete');
    for(const p of panels){
      const filename='daily-review-poses-sweep.bin';
      for(const [name,data] of [[filename,p.worldBuffer.buffer],['daily-review-poses.json',JSON.stringify({form:p.form,version:candidate,nodeNames:p.model.nodes.map(n=>n.name),poses:p.keyPoses,sweep:{bin:filename,frames:481,nodes:p.nn,tickRate:60,steadyTailGroundSupportThrough:89,touchAt:90,gazeAt:104,walkAt:240,sitAt:345},contacts:p.contactFrames,layout:'Little-endian tick × node × 16 column-major Float32. Readiness is exact pre-step updateActivity formula; planted is engine contact flag, not proof of actual shoe floor contact.'})]]){
        const r=await fetch('./motion/'+p.form+'/'+name,{method:'POST',body:data});
        if(!r.ok)throw Error('Motion evidence write failed '+p.form+' '+name);
      }
    }
    for(const p of panels){const final=p.stats.at(-1);if(Math.hypot(...final.root.map((v,i)=>v-p.goal[i]))>.018||final.seated<.95)throw Error('Not settled: '+p.form+' '+JSON.stringify(final));}
    return {width:FW,height:FH,fps:30,tickRate:60,ticks:481,frames:saved,firstTick:0,lastTick:480,touchOnly:true,standingFloorSupportVerified:true,coordinateSpace:'character-local; navigation window translation is not rendered',panels:panels.map(p=>({form:p.form,subjectHeightM:p.subjectHeight,camHeightM:p.model.height,fullMinMargin:p.views[0].minimum,detailCrop:p.views[1].crop,stats:p.stats}))};
  }finally{for(const p of panels)for(const v of p.views)v.view.dispose();}
}
const html=`<!doctype html><meta charset="utf-8"><script>addEventListener("error",e=>fetch("./done",{method:"POST",body:JSON.stringify({error:String(e.message||"module error")})}));addEventListener("unhandledrejection",e=>fetch("./done",{method:"POST",body:JSON.stringify({error:String(e.reason)})}));</script><script type="module">
import {createMotionEngine} from "./${engine}";
import {parseGlbBrowser,createBrowserGlRenderer} from "./${renderer}";
import {evaluatePoseWorldMatrices,getActivityAnchors,createCaudalFrameLimiter} from "./packages/aqua-avatar-runtime/src/pose_rotations.mjs";
import {createActivityProps} from "./packages/aqua-avatar-runtime/src/activity_props.mjs";
const local=${JSON.stringify(stimulus==='local-press')};
const elasticGeometry=local?(await import("./packages/aqua-avatar-runtime/src/caudal_elastic.mjs")).elasticGeometry:null;
const materialHit=local?(await import("./packages/aqua-avatar-runtime/src/leaf_indentation.mjs")).materialHit:null;
const observeDrawnMaterial=(${observeDrawnMaterial.toString()});
const rankLeafSites=(${rankLeafSites.toString()});
try {const result=await (${(garment?captureGarmentAB:softForm?captureSoftMotion:capture).toString()})({createMotionEngine,parseGlbBrowser,createBrowserGlRenderer,evaluatePoseWorldMatrices,getActivityAnchors,createActivityProps,createCaudalFrameLimiter,elasticGeometry,materialHit,rankLeafSites,observeDrawnMaterial},${JSON.stringify(garment?garmentConfig:softForm?{form:softForm,source,candidate,stimulus,response,stills,identity,materialObservations}:candidate)});await fetch("./done",{method:"POST",body:JSON.stringify(result)});}catch(e){await fetch("./done",{method:"POST",body:JSON.stringify({error:String(e.stack||e)})});}
</script>`;
add('test.html',Buffer.from(html),'text/html; charset=utf-8');
let finish,proc,timer,browserLog='';const done=new Promise(resolve=>finish=resolve), prefix='/'+randomUUID()+'/';const written=new Set();
async function bytes(req,max){
  let n=0;const chunks=[];for await(const b of req){n+=b.length;if(n>max)throw Error('Request too large');chunks.push(b);}return Buffer.concat(chunks);
}
const server=http.createServer(async(req,res)=>{
  try{
    if(!req.url.startsWith(prefix)){res.writeHead(404).end();return;}
    const key=req.url.slice(prefix.length);
    if(req.method==='GET'&&inputs.has(key)){res.writeHead(200,{'Content-Type':mimes.get(key),'Cache-Control':'no-store'}).end(inputs.get(key));return;}
    const hit=/^frame\/(\d{3})$/.exec(key);
    if(hit&&req.method==='POST'){
      const n=Number(hit[1]);if(n<0||n>=COUNT||(stills&&!stills.includes(n))||written.has(n)){res.writeHead(409).end();return;}
      const b=await bytes(req,12_000_000);if(b.length<24||!b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||b.readUInt32BE(16)!==WIDTH||b.readUInt32BE(20)!==HEIGHT)throw Error('Invalid PNG frame dimensions');
      await fs.writeFile(path.join(frames,'frame-'+hit[1]+'.png'),b,{flag:'wx'});written.add(n);res.writeHead(200).end();return;
    }
    const evidence=/^motion\/(chibi|mature)\/(daily-review-poses(?:-sweep\.bin|\.json)|material-observations\.json)$/.exec(key);
    if(evidence&&req.method==='POST'&&(evidence[2]!=='material-observations.json'||materialObservations&&evidence[1]===softForm)){
      const dir=path.join(out,evidence[1]);await fs.mkdir(dir,{recursive:true});
      const b=await bytes(req,40_000_000);if(!b.length)throw Error('Empty motion evidence');
      await fs.writeFile(path.join(dir,evidence[2]),b,{flag:'wx'});res.writeHead(200).end();return;
    }
    if(key==='done'&&req.method==='POST'){const b=await bytes(req,100_000);res.writeHead(200).end();finish(JSON.parse(b));return;}
    res.writeHead(404).end();
  }catch(e){res.writeHead(500).end();finish({error:String(e)});}
});
const tmp=await fs.realpath(os.tmpdir()),profile=await fs.mkdtemp(path.join(tmp,'aqua-motion-private-'));let report;
try{
  await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
  proc=spawn(browser,['--headless=new','--user-data-dir='+profile,'--no-first-run','--no-default-browser-check','--disable-extensions','--disable-sync','--disable-background-networking','--disable-background-timer-throttling','--disable-renderer-backgrounding','--enable-webgl','--use-angle=swiftshader','--enable-unsafe-swiftshader','http://127.0.0.1:'+server.address().port+prefix+'test.html'],{stdio:['ignore','ignore','pipe'],windowsHide:true});
  proc.stderr.on('data',d=>{browserLog=(browserLog+d.toString()).slice(-1100);});
  proc.once('exit',(c,s)=>finish({error:'Browser exited '+(c??s)+': '+browserLog}));
  proc.on('error',e=>finish({error:String(e)}));timer=setTimeout(()=>finish({error:'Timeout after '+written.size+' frames: '+browserLog}),20*60*1000);
  report=await done;if(report.error)throw Error(report.error);
  if(written.size!==(stills?.length??COUNT)||report.frames!==(stills?.length??COUNT))throw Error('Missing frames: '+written.size);
}finally{
  clearTimeout(timer);if(proc&&proc.exitCode===null)proc.kill();server.closeAllConnections();server.close();
  const resolved=await fs.realpath(profile).catch(()=>null);
  if(resolved&&path.dirname(resolved)===tmp&&path.basename(resolved).startsWith('aqua-motion-private-'))await fs.rm(resolved,{recursive:true,force:true,maxRetries:4,retryDelay:200}).catch(()=>{});
}
if(stills){
  const result={...report,recording:'selected frames only; no animation supplied',renderedPhysicsTicks:stills};
  await fs.writeFile(path.join(out,'capture.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(result));process.exit(0);
}
const video=path.join(out,garment?'Aqua-garment-blind.mp4':materialObservations?'Aqua-material-tracks.mp4':softForm?'Aqua-material-motion.mp4':'Aqua-daily-motion.mp4');
const transcode=spawnSync(process.env.FFMPEG||'ffmpeg',['-hide_banner','-nostdin','-loglevel','error','-n','-framerate',String(FPS),'-start_number','0','-i',path.join(frames,'frame-%03d.png'),'-frames:v',String(COUNT),'-c:v','libx264',...(materialObservations?['-threads','1']:[]),'-crf','18','-preset','fast','-pix_fmt','yuv420p','-movflags','+faststart',video],{encoding:'utf8',windowsHide:true});
if(transcode.error||transcode.status!==0)throw Error('ffmpeg failed: '+(transcode.error||transcode.stderr));
const probe=spawnSync(process.env.FFPROBE||'ffprobe',['-v','error','-select_streams','v:0','-show_entries','stream=codec_name,width,height,r_frame_rate,nb_frames,duration','-of','json',video],{encoding:'utf8',windowsHide:true});
if(probe.error||probe.status!==0)throw Error('ffprobe failed: '+(probe.error||probe.stderr));
const info=JSON.parse(probe.stdout).streams[0];if(info.width!==WIDTH||info.height!==HEIGHT||info.r_frame_rate!==String(FPS)+'/1'||Number(info.nb_frames)!==COUNT)throw Error('Unexpected encoded output '+JSON.stringify(info));
report.encoded=info;
const decode=spawnSync(process.env.FFMPEG||'ffmpeg',['-hide_banner','-nostdin','-v','error','-i',video,'-f','null','-'],{encoding:'utf8',windowsHide:true});
if(decode.error||decode.status!==0)throw Error('Full-stream decode failed: '+(decode.error||decode.stderr));
report.decoded=true;
for(const [label,num] of ((garment||materialObservations)?[['first',0],['last',COUNT-1]]:stimulus==='local-press'?[['first',0],['root',56],['tip',142],['settled',209]]:softForm?[['first',0],['release',85],['touch',265],['brake',367],['last',460]]:[['first',0],['response',60],['walk',140],['last',240]]))await fs.copyFile(path.join(frames,'frame-'+String(num).padStart(3,'0')+'.png'),path.join(out,label+'.png'));
await fs.writeFile(path.join(out,'capture.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
if(materialObservations){
  // The movie, source times and two inspection stills are retained. Remove only
  // PNG files created by this run, after a complete verified decoded stream.
  for(const n of written)await fs.unlink(path.join(frames,'frame-'+String(n).padStart(3,'0')+'.png'));
  await fs.rmdir(frames);
}
console.log(JSON.stringify({video,...report},null,2));
