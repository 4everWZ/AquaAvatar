/**
 * Isolated synthetic DOM gesture fixture over actual WebGL2 character geometry.
 * Usage:
 * node check_leaf_hold.mjs --root <AquaAvatar> --model chibi=<Aqua.glb> --model mature=<Aqua.glb> --poses chibi=<daily-review-poses.json> --poses mature=<daily-review-poses.json> --out <new-directory> [--browser <Chromium.exe>]
 *
 * Uses the existing archived visible material sites as deterministic seeds.
 * Normal production JS source is served from root; only Tauri invoke/events and
 * production desktop wiring are fixture equivalents. No OS input is injected.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const singleton={},map={model:{},poses:{}};
const argv=process.argv.slice(2),formNames=['chibi','mature'];
for(let i=0;i<argv.length;i+=2){
  const k=argv[i]?.slice(2),v=argv[i+1];
  if(!argv[i]?.startsWith('--')||!v)throw Error('expected named argument pair');
  if(k in map){const p=v.indexOf('=');const form=v.slice(0,p);if(!formNames.includes(form)||map[k][form]||p<1)throw Error('expected '+k+' form=path');map[k][form]=path.resolve(v.slice(p+1));}
  else if(['root','out','browser'].includes(k)&&!singleton[k])singleton[k]=path.resolve(v);
  else throw Error('unexpected argument '+k);
}
if(!singleton.root||!singleton.out||formNames.some(q=>!map.model[q]||!map.poses[q]))throw Error('supply root, model and poses for both forms, and new output directory');
const root=await fs.realpath(singleton.root),out=singleton.out,fixtureDir=path.dirname(fileURLToPath(import.meta.url)),inputs=new Map();
await fs.mkdir(out); // exclusive new directory; cannot overwrite review or assets
async function mod(rel){
  if(inputs.has(rel))return;
  if(!/^(?:packages\/(?:aqua-avatar-runtime\/src|motion-engine|contracts)|apps\/desktop-3d\/src)\/[\w./-]+\.mjs$/.test(rel)||rel.includes('..'))throw Error('unexpected module '+rel);
  const source=await fs.readFile(path.join(root,rel),'utf8');inputs.set(rel,[source,'text/javascript']);
  for(const m of source.matchAll(/(?:from|import)\s*['"](\.[^'"]+\.mjs)['"]/g))await mod(path.posix.normalize(path.posix.join(path.posix.dirname(rel),m[1])));
}
const base='packages/aqua-avatar-runtime/src/';
for(const rel of [base+'preview_gl.mjs',base+'pose_rotations.mjs','packages/motion-engine/index.mjs','apps/desktop-3d/src/pet_controls.mjs'])await mod(rel);
inputs.set('packages/motion-engine/weights.json',[await fs.readFile(path.join(root,'packages/motion-engine/weights.json')),'application/json']);
for(const form of formNames){
  inputs.set(form+'.glb',[await fs.readFile(map.model[form]),'model/gltf-binary']);
  inputs.set(form+'-on.json',[await fs.readFile(map.poses[form]),'application/json']);
}
inputs.set('test.html',[await fs.readFile(path.join(fixtureDir,'leaf_hold_fixture.html')),'text/html']);
inputs.set('page.mjs',[await fs.readFile(path.join(fixtureDir,'leaf_hold_fixture.mjs')),'text/javascript']);
const prefix='/'+randomUUID()+'/';let finish;
const done=new Promise(ok=>finish=ok);
async function body(req,limit){
 let n=0,parts=[];for await(const c of req){n+=c.length;if(n>limit)throw Error('request size');parts.push(c);}return Buffer.concat(parts);
}
const server=http.createServer(async(req,res)=>{
  try{
    if(!req.url.startsWith(prefix)){res.writeHead(404).end();return;}
    const p=req.url.slice(prefix.length);
    if(p==='done'&&req.method==='POST'){const report=JSON.parse(await body(req,100000));res.end();finish(report);return;}
    if(/^image-(chibi|mature)-0-00[0-4]$/.test(p)&&req.method==='POST'){
      const b=await body(req,3_000_000);if(!b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||b.readUInt32BE(16)!==800||b.readUInt32BE(20)!==800)throw Error('invalid 800px screenshot');
      await fs.writeFile(path.join(out,p+'.png'),b,{flag:'wx'});res.end();return;
    }
    const entry=inputs.get(p);
    if(req.method!=='GET'||!entry){res.writeHead(404).end();return;}
    res.writeHead(200,{'Content-Type':entry[1],'Cache-Control':'no-store'}).end(entry[0]);
  }catch(e){res.writeHead(500).end();finish({error:String(e)});}
});
let browser;
for(const p of [singleton.browser,process.env.CHROME,
 path.join(process.env['ProgramFiles(x86)']??'C:/Program Files (x86)','Microsoft/Edge/Application/msedge.exe'),
 path.join(process.env.ProgramFiles??'C:/Program Files','Google/Chrome/Application/chrome.exe'),
 '/usr/bin/chromium','/usr/bin/google-chrome','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].filter(Boolean)){
 try{await fs.access(p);browser=p;break;}catch{}
}
if(!browser)throw Error('supply --browser');
const profile=await fs.mkdtemp(path.join(out,'browser-'));let child,timer,log='';
try{
 await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
 child=spawn(browser,['--headless=new','--window-size=1000,1000','--user-data-dir='+profile,'--disable-background-networking','--no-first-run','--no-default-browser-check','--disable-sync','--disable-extensions','--enable-webgl','--use-angle=swiftshader','--enable-unsafe-swiftshader','http://127.0.0.1:'+server.address().port+prefix+'test.html'],{stdio:['ignore','ignore','pipe'],windowsHide:true});
 child.stderr.on('data',b=>log=(log+b).slice(-1500));child.once('exit',c=>finish({error:'browser exit '+c+' '+log}));child.once('error',e=>finish({error:String(e)}));
 timer=setTimeout(()=>finish({error:'timeout '+log}),300000);
 const report=await done;await fs.writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify(report));if(report.error)process.exitCode=1;
}finally{
 clearTimeout(timer);if(child&&child.exitCode===null)child.kill();server.closeAllConnections();server.close();
 const real=await fs.realpath(profile).catch(()=>null),parent=await fs.realpath(out);
 if(real&&path.dirname(real)===parent&&path.basename(real).startsWith('browser-'))await fs.rm(real,{recursive:true,force:true,maxRetries:4,retryDelay:200}).catch(()=>{});
}
