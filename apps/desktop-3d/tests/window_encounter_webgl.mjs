// Opt-in local QA. Private tab/profile; serves only the imported project modules, two
// chosen local rig assets and the owned-window trace. Captures Aqua's own WebGL only.
import http from 'node:http';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';

import {probeMatureIris} from './mature_iris_probe.mjs';

const root=fileURLToPath(new URL('../../../',import.meta.url));

// This function runs inside the isolated headless browser, with the actual pose engine and renderer.
async function browserCheck(trace,{createMotionEngine,EYE_HEIGHT,createWindowEncounter,createWindowEdgeAttention,parseGlbBrowser,createBrowserGlRenderer,evaluatePoseWorldMatrices,irisProbe}) {
  const canvas=document.createElement('canvas');canvas.width=640;canvas.height=768;
  const view=createBrowserGlRenderer(canvas), gl=canvas.getContext('webgl2');
  const sheet=document.createElement('canvas');sheet.width=960;sheet.height=452;
  const ink=sheet.getContext('2d');ink.fillStyle='#eef3f7';ink.fillRect(0,0,sheet.width,sheet.height);
  const detector=createWindowEncounter();let cue;
  for(const s of trace)cue=detector.observe(s)??cue;
  if(!cue)throw Error('native encounter missing');
  const now=trace.at(-1).at;
  const run=grant=>{
    const e=createMotionEngine(), lease=createWindowEdgeAttention(point=>e.setGazeTarget(point));
    e.relocate([0,0,0]);e.setIntent({prompt:'read',spatialTarget:[0,0,0]});
    let f;for(let i=0;i<180;i++)f=e.step(1/60);
    const before=f;
    for(let i=0;i<10;i++){
      lease.apply(cue,grant?{id:cue.id,until:cue.expiresAt}:null,f.rootPosition,now+i*12,EYE_HEIGHT);
      f=e.step(1/60);
    }
    const during=f;
    lease.apply(null,null,f.rootPosition,cue.expiresAt,EYE_HEIGHT);
    for(let i=0;i<100;i++)f=e.step(1/60);
    return {before,during,after:f};
  };
  const yes=run(true), no=run(false);
  const report={};
  for(const [row,form] of ['chibi','mature'].entries()){
    const response=await fetch('./'+form+'.glb');
    if(!response.ok)throw Error('missing asset '+form);
    const model=parseGlbBrowser(await response.arrayBuffer());view.setAsset(model);await view.whenTexturesReady();
    function pixels(p){
      if(!view.render(p))throw Error('no render');
      const rgb=new Uint8Array(canvas.width*canvas.height*4);
      gl.readPixels(0,0,canvas.width,canvas.height,gl.RGBA,gl.UNSIGNED_BYTE,rgb);
      if(gl.getError()!==gl.NO_ERROR)throw Error('WebGL '+form);
      return rgb;
    }
    const fixed=no.during;
    const plain=pixels(fixed), glancing=pixels({...fixed,gaze:yes.during.gaze});
    const changes=[];let changed=0;
    let darkW=0,lightW=0,darkX=0,lightX=0;
    for(let j=0;j<plain.length;j+=4){
      if(plain[j+3]<220||glancing[j+3]<220)continue;
      const lum=.2126*(plain[j]-glancing[j])+.7152*(plain[j+1]-glancing[j+1])+.0722*(plain[j+2]-glancing[j+2]);
      if(Math.abs(lum)<8)continue;
      const x=(j/4)%canvas.width;
      changes.push([x,lum]);changed++;
      if(lum>0){darkW+=lum;darkX+=x*lum;}else{lightW-=lum;lightX-=x*lum;}
    }
    const dx=darkX/darkW-lightX/lightW;
    // Only gaze was swapped in a pixel-identical body. Check both displacement and its direction.
    let eyeGate=changed>=12&&Number.isFinite(dx)&&dx>0;
    const regain=pixels(no.after), restored=pixels({...no.after,gaze:yes.after.gaze});
    let remaining=0;for(let j=0;j<regain.length;j+=4){
      if(Math.max(...[0,1,2].map(c=>Math.abs(regain[j+c]-restored[j+c])))>=8)remaining++;
    }
    const restoreGate=remaining<=changed*.06;
    const eyes=model.nodes.filter(n=>/^(eye\.[LR]|Eye_[LR]|J_Adj_[LR]_FaceEye)$/.test(n.name));
    if(eyes.length!==2)throw Error('missing eye anchor: '+form);
    // Project the actual two eye pivots using the desktop preview's default camera.
    const h=model.height,zNorm=2.45/Math.hypot(2.45,.1),yNorm=.1/Math.hypot(2.45,.1),tan=Math.tan(17*Math.PI/180);
    function eyeCrop(pose){
      const world=evaluatePoseWorldMatrices(model.nodes,pose),centers=eyes.map(n=>{
        const m=world[n.i],y=m[13]-.58*h,z=m[14]-2.45*h,depth=-(y*yNorm+z*zNorm);
        return [canvas.width/2+m[12]*canvas.height/(2*depth*tan),canvas.height/2-(y*zNorm-z*yNorm)*canvas.height/(2*depth*tan)];
      });
      const span=Math.max(140,4.6*Math.abs(centers[0][0]-centers[1][0]));
      return {span,ch:span*.64,cx:(centers[0][0]+centers[1][0])/2,cy:(centers[0][1]+centers[1][1])/2};
    }
    const {span,ch,cx,cy}=eyeCrop(fixed);
    const perEye=[true,false].map(left=>{
      let dw=0,lw=0,dx=0,lx=0,n=0;
      for(const [x,lum] of changes)if((x<cx)===left){
        n++;if(lum>0){dw+=lum;dx+=lum*x;}else{lw-=lum;lx-=lum*x;}
      }
      const shift=dx/dw-lx/lw;
      return {changed:n,darkRightOfLightPx:Number.isFinite(shift)?+shift.toFixed(3):null};
    });
    eyeGate=eyeGate&&perEye.every(e=>e.changed>=6&&e.darkRightOfLightPx>0);
    const actual=pixels(yes.during);let combinedFacePixels=0;
    for(let y=Math.max(0,Math.floor(cy-ch/2));y<Math.min(canvas.height,cy+ch/2);y++)
      for(let x=Math.max(0,Math.floor(cx-span/2));x<Math.min(canvas.width,cx+span/2);x++){
        const j=((canvas.height-1-y)*canvas.width+x)*4;
        if(plain[j+3]>180&&actual[j+3]>180&&Math.max(...[0,1,2].map(c=>Math.abs(plain[j+c]-actual[j+c])))>=8)combinedFacePixels++;
      }
    report[form]={eyeGate,restoreGate,changed,perEye,darkRightOfLightPx:Number.isFinite(dx)?+dx.toFixed(3):null,remaining,combinedFacePixels};
    for(const [col,[label,pose]] of [
      ['Reading',yes.before],['Window approaches',yes.during],['Reading restored',yes.after],
    ].entries()){
      view.render(pose);const x=col*320,y=row*226;
      ink.fillStyle='#162638';ink.font='15px Segoe UI';ink.fillText(form+'  /  '+label,x+10,y+23);
      ink.drawImage(canvas,0,0,canvas.width,canvas.height,x+5,y+32,145,174);
      const c=eyeCrop(pose);ink.drawImage(canvas,c.cx-c.span/2,c.cy-c.ch/2,c.span,c.ch,x+139,y+58,173,111);
    }
    if(form==='mature'&&irisProbe){
      report.mature.fixedBody=await irisProbe({model,view,canvas,pixels,fixed,windowGaze:yes.during.gaze,parseGlbBrowser,evaluatePoseWorldMatrices});
    }
  }
  view.dispose();return {report,sheet:sheet.toDataURL('image/png').split(',')[1]};
}

export async function verifyWindowGaze(trace) {
  const candidates=[process.env.CHROME,
    path.join(process.env.ProgramFiles||'C:/Program Files','Google/Chrome/Application/chrome.exe'),
    path.join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Microsoft/Edge/Application/msedge.exe')].filter(Boolean);
  let browser;for(const p of candidates){try{await fs.access(p);browser=p;break;}catch{}}
  if(!browser)throw Error('Edge or Chrome not available');
  const milestone=(await fs.readFile(path.join(root,'apps/desktop-3d/model-milestone.txt'),'utf8')).trim();
  if(!/^[A-Za-z0-9_-]+$/.test(milestone))throw Error('invalid model milestone');
  const inputs=new Map(), mimes=new Map();
  async function allowModule(rel){
    if(inputs.has(rel))return;
    if(!/^(packages\/(?:aqua-avatar-runtime\/src|motion-engine|contracts)\/|apps\/desktop-3d\/src\/window_encounter\.mjs$)/.test(rel)||!rel.endsWith('.mjs'))throw Error('unexpected import '+rel);
    const f=path.join(root,rel), code=await fs.readFile(f,'utf8');
    inputs.set(rel,Buffer.from(code));mimes.set(rel,'text/javascript');
    for(const m of code.matchAll(/(?:from|import)\s*['"](\.[^'"]+\.mjs)['"]/g))await allowModule(path.posix.normalize(path.posix.join(path.posix.dirname(rel),m[1])));
  }
  const engine='packages/motion-engine/index.mjs',constraints='packages/motion-engine/constraints.mjs',
        encounter='apps/desktop-3d/src/window_encounter.mjs',renderer='packages/aqua-avatar-runtime/src/preview_gl.mjs';
  for(const rel of [engine,constraints,encounter,renderer])await allowModule(rel);
  const weights='packages/motion-engine/weights.json';inputs.set(weights,await fs.readFile(path.join(root,weights)));mimes.set(weights,'application/json');
  for(const f of ['chibi','mature']){
    inputs.set(f+'.glb',await fs.readFile(path.join(root,'.local/models',f+'_milestones',milestone,'aqua_'+f+'_'+milestone+'.glb')));
    mimes.set(f+'.glb','model/gltf-binary');
  }
  const reviewMode=process.env.AQUA_VERIFY_MATURE_IRIS_CANDIDATE==='1';
  if(reviewMode){
    if(milestone!=='r18_flow')throw Error('Private iris replay is for r18_flow only');
    inputs.set('mature-original.glb',inputs.get('mature.glb'));mimes.set('mature-original.glb','model/gltf-binary');
    inputs.set('mature.glb',await fs.readFile(path.join(root,'.local/reviews/mature-eye-rig/mature-iris-private.glb')));
  }
  const html='<script>addEventListener("error",e=>fetch("./done",{method:"POST",body:JSON.stringify({error:String(e.message||"module load failed")})}));addEventListener("unhandledrejection",e=>fetch("./done",{method:"POST",body:JSON.stringify({error:String(e.reason)})}));</script><script type="module">'+
    'import {createMotionEngine} from "./'+engine+'";import {EYE_HEIGHT} from "./'+constraints+'";'+
    'import {createWindowEncounter,createWindowEdgeAttention} from "./'+encounter+'";'+
    'import {parseGlbBrowser,createBrowserGlRenderer} from "./'+renderer+'";import {evaluatePoseWorldMatrices} from "./packages/aqua-avatar-runtime/src/pose_rotations.mjs";'+
    'try{const result=await ('+browserCheck.toString()+')('+JSON.stringify(trace.scenarios.moved)+',{createMotionEngine,EYE_HEIGHT,createWindowEncounter,createWindowEdgeAttention,parseGlbBrowser,createBrowserGlRenderer,evaluatePoseWorldMatrices,irisProbe:'+(reviewMode?probeMatureIris.toString():'null')+'});await fetch("./done",{method:"POST",body:JSON.stringify(result)});}catch(e){await fetch("./done",{method:"POST",body:JSON.stringify({error:String(e)})});}</script>';
  inputs.set('test.html',Buffer.from(html));mimes.set('test.html','text/html');
  let finish,timer,proc;const requests=[];let browserLog='';
  const prefix='/'+randomUUID()+'/', done=new Promise(resolve=>{finish=resolve;});
  const server=http.createServer((req,res)=>{
    if(!req.url.startsWith(prefix)){res.writeHead(404).end();return;}
    const name=req.url.slice(prefix.length); requests.push((inputs.has(name)||name==='done'?'':'missing:')+name);
    if(name==='done'&&req.method==='POST'){
      let n=0;const chunks=[];req.on('data',c=>{n+=c.length;if(n<5_000_000)chunks.push(c);else req.destroy();});
      req.on('end',()=>{res.writeHead(200).end();try{finish(JSON.parse(Buffer.concat(chunks)));}catch{finish({error:'invalid report'});}});return;
    }
    if(req.method==='GET'&&inputs.has(name)){res.writeHead(200,{'Content-Type':mimes.get(name),'Cache-Control':'no-store'}).end(inputs.get(name));return;}
    res.writeHead(404).end();
  });
  const temp=path.resolve(os.tmpdir()),profile=await fs.mkdtemp(path.join(temp,'aqua-owned-gaze-'));
  try{
    await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
    proc=spawn(browser,['--headless=new','--user-data-dir='+profile,'--no-first-run','--no-default-browser-check','--disable-extensions','--disable-sync','--disable-background-networking','--enable-webgl','--ignore-gpu-blocklist','http://127.0.0.1:'+server.address().port+prefix+'test.html'],{stdio:['ignore','ignore','pipe'],windowsHide:true});
    proc.stderr.on('data',d=>{browserLog=(browserLog+d.toString()).slice(-750);});
    proc.once('exit',(code,signal)=>finish({error:'browser exited: '+(code??signal)+'; '+browserLog}));
    proc.on('error',e=>finish({error:String(e)}));
    timer=setTimeout(()=>finish({error:'renderer timed out after '+requests.length+' requests: '+requests.slice(-7).join(',')+'; '+browserLog}),40000);
    const r=await done;if(r.error)throw Error(r.error);
    if(!r.report.chibi||!r.report.mature||!r.sheet)throw Error('incomplete visual check');
    const rel=reviewMode?'.local/reviews/mature-eye-rig/window-encounter-on-read.png':'.local/reviews/window-encounter-on-read.png';
    const dest=path.join(root,rel);
    await fs.mkdir(path.dirname(dest),{recursive:true});await fs.writeFile(dest,Buffer.from(r.sheet,'base64'));
    const output={milestone,assets:reviewMode?'private Mature iris candidate':'selected models',...r.report,sheet:rel};
    if(reviewMode)await fs.writeFile(path.join(path.dirname(dest),'window-encounter.json'),JSON.stringify(output,null,2));
    if(Object.values(r.report).some(m=>!m.eyeGate||!m.restoreGate)||(reviewMode&&!r.report.mature.fixedBody?.pass))throw Error('Independent iris/restore gate failed: '+JSON.stringify(output));
    return output;
  }finally{
    clearTimeout(timer);proc?.kill();server.closeAllConnections();server.close();
    if(path.dirname(path.resolve(profile))===temp&&path.basename(profile).startsWith('aqua-owned-gaze-')){
      await fs.rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200}).catch(()=>{});
    }
  }
}
