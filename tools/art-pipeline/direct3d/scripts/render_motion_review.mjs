// Record the exported rigs with the desktop WebGL renderer and the real 60 Hz motion engine.
// Usage: node render_motion_review.mjs <AquaAvatar repository> <new .local/reviews/... directory> [yawDegrees] [outer-flex|lining-fit]
import http from 'node:http';
import {spawn,spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const [rootArg,outArg,yawArg='139',candidate='lining-fit']=process.argv.slice(2);
if(!['outer-flex','lining-fit'].includes(candidate))throw Error('Invalid candidate variant');
if(!rootArg||!outArg)throw Error('Usage: node render_motion_review.mjs <repository> <new review directory> [yawDegrees] [outer-flex|lining-fit]');
const root=await fs.realpath(rootArg), reviews=await fs.realpath(path.join(root,'.local','reviews'));
const out=path.resolve(root,outArg), rel=path.relative(reviews,out), yaw=Number(yawArg);
if(!rel||rel.startsWith('..')||path.isAbsolute(rel)||!Number.isFinite(yaw)||Math.abs(yaw)>360)throw Error('Output must be inside existing .local/reviews; supply a valid yaw.');
// Avoid overwriting an existing review or following a junction out of this private directory.
const parent=await fs.realpath(path.dirname(out));
const parentRel=path.relative(reviews,parent);
if(parentRel.startsWith('..')||path.isAbsolute(parentRel))throw Error('Review parent escaped .local/reviews.');
await fs.mkdir(out); // no recursive creation or overwrite
const frames=path.join(out,'frames');await fs.mkdir(frames);
const WIDTH=1980,HEIGHT=1460,COUNT=97,FPS=30;
const engine='packages/motion-engine/index.mjs', renderer='packages/aqua-avatar-runtime/src/preview_gl.mjs';
const inputs=new Map(),mimes=new Map();
const add=(key,value,mime)=>{inputs.set(key,value);mimes.set(key,mime);};
async function allowModule(rel){
  if(inputs.has(rel))return;
  if(!/^packages\/(?:aqua-avatar-runtime\/src|motion-engine|contracts)\/.*\.mjs$/.test(rel))throw Error('unexpected source import '+rel);
  const code=await fs.readFile(path.join(root,rel),'utf8');add(rel,Buffer.from(code),'text/javascript');
  for(const m of code.matchAll(/(?:from|import)\s*['"](\.[^'"]+\.mjs)['"]/g))
    await allowModule(path.posix.normalize(path.posix.join(path.posix.dirname(rel),m[1])));
}
for(const p of [engine,renderer,'packages/aqua-avatar-runtime/src/pose_rotations.mjs'])await allowModule(p);
const weights='packages/motion-engine/weights.json';add(weights,await fs.readFile(path.join(root,weights)),'application/json');
for(const form of ['chibi','mature'])for(const version of ['waist-fit',candidate]){
  const rel=path.join(root,'.local/reviews/volume-graft',form,version,'Aqua.glb');
  const real=await fs.realpath(rel), within=path.relative(reviews,real);
  if(within.startsWith('..')||path.isAbsolute(within))throw Error('Candidate path escaped review root');
  add(form+'-'+version+'.glb',await fs.readFile(real),'model/gltf-binary');
}
let browser;
for(const p of [process.env.CHROME,path.join(process.env.ProgramFiles||'C:/Program Files','Google/Chrome/Application/chrome.exe'),path.join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Microsoft/Edge/Application/msedge.exe')].filter(Boolean)){
  try{await fs.access(p);browser=p;break;}catch{}
}
if(!browser)throw Error('No Chrome or Edge available.');
async function capture({createMotionEngine,parseGlbBrowser,createBrowserGlRenderer,evaluatePoseWorldMatrices,createCaudalFrameLimiter},yawDeg,candidate){
  const forms=['chibi','mature'],versions=['waist-fit',candidate],panels=[];
  const CW=960,CH=644,FW=1980,FH=1460,BG='#eaf0f4';
  const sheet=document.createElement('canvas');sheet.width=FW;sheet.height=FH;const ink=sheet.getContext('2d');
  if(!ink)throw Error('2D composition unavailable');
  function text(s,x,y,size=20,color='#18313e'){ink.fillStyle=color;ink.font=size+'px "Microsoft YaHei", "Segoe UI", sans-serif';ink.fillText(s,x,y);}
  for(const form of forms){
    const assets=[];
    for(const version of versions){
      const res=await fetch('./'+form+'-'+version+'.glb');if(!res.ok)throw Error('Cannot load '+form+' '+version);
      assets.push(parseGlbBrowser(await res.arrayBuffer()));
    }
    // This property sets render camera scale; vertex coordinates and rig are unchanged.
    const height=Math.max(...assets.map(a=>a.height))*1.12;
    for(const [idx,model] of assets.entries()){
      const measuredHeight=model.height;model.height=height;
      const canvas=document.createElement('canvas');canvas.width=CW;canvas.height=CH;
      const view=createBrowserGlRenderer(canvas);if(!view)throw Error('WebGL2 failed for '+form+' '+versions[idx]);
      const gl=canvas.getContext('webgl2');view.setAsset(model);
      await view.whenTexturesReady();
      const flukes=model.nodes.flatMap((n,i)=>/^(?:Q fluke|Aqua_fluke)\.[LR]$/i.test(n.name)?[i]:[]);
      if(flukes.length!==2)throw Error('Not the full bound character: '+form);
      panels.push({form,version:versions[idx],view,canvas,gl,model,flukes,measuredHeight,height,limit:createCaudalFrameLimiter(model),
        rgba:new Uint8Array(CW*CH*4),minMargin:Infinity,first:null,last:null,firstPoint:null,lastPoint:null,peakMm:0});
    }
  }
  const e=createMotionEngine({autoBlink:false});e.setIntent({prompt:'idle',mood:'calm',spatialTarget:[0,0,0]});
  let f;for(let i=0;i<180;i++){f=e.step(1/60);for(const p of panels)p.frame=p.limit.apply(f,1/60);}
  const yaw=yawDeg*Math.PI/180;let saved=0;
  const norm=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
  function bbox(p){
    const {rgba,gl}=p;gl.readPixels(0,0,CW,CH,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
    if(gl.getError()!==gl.NO_ERROR)throw Error('WebGL read failed '+p.form+' '+p.version);
    let l=CW,r=-1,t=CH,b=-1,ink=0;
    for(let q=3;q<rgba.length;q+=4)if(rgba[q]>24){
      const id=(q-3)/4,x=id%CW,y=CH-1-Math.floor(id/CW);
      l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);ink++;
    }
    if(ink<1000||r<=l||b<=t)throw Error('Empty full-body rendering '+p.form+' '+p.version);
    const margin=Math.min(l,CW-1-r,t,CH-1-b);
    return {pixels:ink,box:[l,t,r,b],margin};
  }
  try{
    // Exactly the same 193 tick trace as runtime_waist_poses.mjs; every second tick is a 30 Hz frame.
    for(let k=0;k<=192;k++){
      if(k===1)e.setTailIntent({lift:1,extension:1});
      if(k===97)e.setTailIntent(null);
      if(k){f=e.step(1/60);for(const p of panels)p.frame=p.limit.apply(f,1/60);}
      if(k%2)continue;
      ink.fillStyle=BG;ink.fillRect(0,0,FW,FH);
      text('Aqua 抬尾与回落：同机位连续动作对照',18,28,24);
      text('左：原腰部绑定　　右：孔外起弯与改后装配　　同一动作输入、同一光照 · 30 帧/秒',18,51,16);
      for(const [j,p] of panels.entries()){
        if(!p.view.render(p.frame,yaw,false))throw Error('Render failed '+p.form+' '+p.version);
        const bounds=bbox(p);p.minMargin=Math.min(p.minMargin,bounds.margin);
        if(bounds.margin<3)throw Error('Full character clipped at tick '+k+' '+p.form+' '+p.version+' '+JSON.stringify(bounds));
        const world=evaluatePoseWorldMatrices(p.model.nodes,p.frame);
        const point=[12,13,14].map(i=>(world[p.flukes[0]][i]+world[p.flukes[1]][i])*.5);
        p.firstPoint??=point;p.lastPoint=point;p.peakMm=Math.max(p.peakMm,norm(point,p.firstPoint)*1000);
        if(k===0)p.first=bounds;if(k===192)p.last=bounds;
        const x=20+(j%2)*976,y=64+Math.floor(j/2)*674;
        ink.fillStyle='#ffffff';ink.fillRect(x,y,CW,CH+26);
        text((p.form==='chibi'?'Chibi':'Mature')+'  |  '+(p.version==='waist-fit'?'原绑定':p.version==='lining-fit'?'改后绑定与后衬':'改后绑定'),x+10,y+22,16);
        // No yield between render, framebuffer read and actual canvas copy.
        ink.drawImage(p.canvas,x,y+26,CW,CH);
      }
      text('Motion time '+(k/60).toFixed(2)+' s / 3.20 s  ·  '+(k===0?'neutral':k<97?'lift':'release')+'  ·  yaw '+yawDeg+'°',20,FH-12,16);
      const blob=await new Promise(resolve=>sheet.toBlob(resolve,'image/png'));if(!blob)throw Error('PNG encode failed');
      const n=String(saved++).padStart(3,'0');
      const res=await fetch('./frame/'+n,{method:'POST',body:blob});
      if(!res.ok)throw Error('Frame write failed '+n+' '+res.status);
    }
    if(saved!==97||panels.some(p=>!p.first||!p.last||p.peakMm<20))throw Error('Incomplete or static action capture');
    return {width:FW,height:FH,fps:30,tickRate:60,ticks:193,frames:saved,firstTick:0,lastTick:192,yawDeg,
      lighting:'Same renderer shader and per-frame common solid composition background',
      panels:panels.map(p=>({form:p.form,version:p.version,subjectHeightM:p.measuredHeight,cameraHeightM:p.height,
        first:p.first,last:p.last,minMargin:p.minMargin,peakFlukeExcursionMm:+p.peakMm.toFixed(2),
        finalFlukeResidualMm:+(norm(p.firstPoint,p.lastPoint)*1000).toFixed(2)}))};
  }finally{for(const p of panels)p.view.dispose();}
}
const html=`<!doctype html><meta charset="utf-8"><script>addEventListener("error",e=>fetch("./done",{method:"POST",body:JSON.stringify({error:String(e.message||"module error")})}));addEventListener("unhandledrejection",e=>fetch("./done",{method:"POST",body:JSON.stringify({error:String(e.reason)})}));</script><script type="module">
import {createMotionEngine} from "./${engine}";
import {parseGlbBrowser,createBrowserGlRenderer} from "./${renderer}";
import {evaluatePoseWorldMatrices,createCaudalFrameLimiter} from "./packages/aqua-avatar-runtime/src/pose_rotations.mjs";
try {const result=await (${capture.toString()})({createMotionEngine,parseGlbBrowser,createBrowserGlRenderer,evaluatePoseWorldMatrices,createCaudalFrameLimiter},${JSON.stringify(yaw)},${JSON.stringify(candidate)});await fetch("./done",{method:"POST",body:JSON.stringify(result)});}catch(e){await fetch("./done",{method:"POST",body:JSON.stringify({error:String(e.stack||e)})});}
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
      const n=Number(hit[1]);if(n<0||n>=COUNT||written.has(n)){res.writeHead(409).end();return;}
      const b=await bytes(req,12_000_000);if(b.length<24||!b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||b.readUInt32BE(16)!==WIDTH||b.readUInt32BE(20)!==HEIGHT)throw Error('Invalid PNG frame dimensions');
      await fs.writeFile(path.join(frames,'frame-'+hit[1]+'.png'),b,{flag:'wx'});written.add(n);res.writeHead(200).end();return;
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
  if(written.size!==COUNT||report.frames!==COUNT)throw Error('Missing frames: '+written.size);
}finally{
  clearTimeout(timer);if(proc&&proc.exitCode===null)proc.kill();server.closeAllConnections();server.close();
  const resolved=await fs.realpath(profile).catch(()=>null);
  if(resolved&&path.dirname(resolved)===tmp&&path.basename(resolved).startsWith('aqua-motion-private-'))await fs.rm(resolved,{recursive:true,force:true,maxRetries:4,retryDelay:200}).catch(()=>{});
}
const video=path.join(out,'Aqua-motion.mp4');
const transcode=spawnSync(process.env.FFMPEG||'ffmpeg',['-hide_banner','-nostdin','-loglevel','error','-n','-framerate',String(FPS),'-start_number','0','-i',path.join(frames,'frame-%03d.png'),'-frames:v',String(COUNT),'-c:v','libx264','-crf','18','-preset','fast','-pix_fmt','yuv420p','-movflags','+faststart',video],{encoding:'utf8',windowsHide:true});
if(transcode.error||transcode.status!==0)throw Error('ffmpeg failed: '+(transcode.error||transcode.stderr));
const probe=spawnSync(process.env.FFPROBE||'ffprobe',['-v','error','-select_streams','v:0','-show_entries','stream=codec_name,width,height,r_frame_rate,nb_frames,duration','-of','json',video],{encoding:'utf8',windowsHide:true});
if(probe.error||probe.status!==0)throw Error('ffprobe failed: '+(probe.error||probe.stderr));
const info=JSON.parse(probe.stdout).streams[0];if(info.width!==WIDTH||info.height!==HEIGHT||info.r_frame_rate!=='30/1'||Number(info.nb_frames)!==COUNT)throw Error('Unexpected encoded output '+JSON.stringify(info));
report.encoded=info;
for(const [label,num] of [['first',0],['hold',48],['last',96]])await fs.copyFile(path.join(frames,'frame-'+String(num).padStart(3,'0')+'.png'),path.join(out,label+'.png'));
await fs.writeFile(path.join(out,'capture.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({video,...report},null,2));
