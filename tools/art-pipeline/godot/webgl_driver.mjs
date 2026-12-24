import {parseGlbBrowser,createBrowserGlRenderer} from './runtime/packages/aqua-avatar-runtime/src/preview_gl_review.mjs';
const cfg=await fetch('config.json').then(r=>r.json()),form=cfg.form;
const raw=async name=>fetch(name).then(r=>r.arrayBuffer());
const post=async(name,v)=>{const r=await fetch(name,{method:'POST',body:v instanceof Blob?v:JSON.stringify(v)});if(!r.ok)throw Error('post '+name);};
const need=(ok,msg)=>{if(!ok)throw Error(msg)};
const start=performance.now();let view;
try{
 const c=document.querySelector('canvas');c.width=c.height=400;
 const gl=c.getContext('webgl2',{alpha:true,antialias:true}),debug=gl.getExtension('WEBGL_debug_renderer_info'),adapter=debug&&gl.getParameter(debug.UNMASKED_RENDERER_WEBGL);
 need(adapter&&/NVIDIA.*Direct3D11|NVIDIA.*D3D11/i.test(adapter),'unmatched adapter '+adapter);
 const ext=gl.getExtension('EXT_disjoint_timer_query_webgl2');
 const meta=await fetch('meta.json').then(r=>r.json()),world=new Float32Array(await raw('mat.f32')),asset=parseGlbBrowser(await raw('model.glb'));
 view=createBrowserGlRenderer(c,{desktopFramingScale:form==='mature'?1.12:1,texturePolicy:'sampled',traceSurface:true,figureFinish:'painted'});
 const beginImport=performance.now();view.setAsset(asset);await view.whenTexturesReady();const importMs=performance.now()-beginImport;
 const dt=1000/30,rows=[],pending=[],p=Array.from({length:meta.nodes.length},()=>new Float32Array(16));
 function draw(i){
  let r=meta.frames[i],offset=i*16*meta.nodes.length;
  for(let j=0;j<p.length;j++)p[j].set(world.subarray(offset+16*j,offset+16*(j+1)));
  need(view.render(r.pose,meta.cameraYaw*Math.PI/180,false,'#10244a',false,null,null,p),'draw failed');
 }
 const sleep=ms=>new Promise(r=>setTimeout(r,Math.max(0,ms)));
 for(let i=0;i<45;i++){draw(0);await sleep(dt);}
 const readyMs=performance.now()-start;
 function readQueries(force=false){
  for(let k=pending.length-1;k>=0;k--){
   const {q,row}=pending[k];
   if(gl.getQueryParameter(q,gl.QUERY_RESULT_AVAILABLE)){
    if(!gl.getParameter(ext.GPU_DISJOINT_EXT))row.gpuDrawMs=gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6;
    gl.deleteQuery(q);pending.splice(k,1);
   }
  }
 }
 await post('phase.json',{phase:'measured'});
 let next=performance.now(),last=next;
 for(let i=0;i<meta.frames.length;i++){
  await sleep(next-performance.now());const now=performance.now(),row={i,phase:meta.frames[i].phase,intervalMs:now-last,gpuDrawMs:null};last=now;next+=dt;
  if(ext){const q=gl.createQuery();gl.beginQuery(ext.TIME_ELAPSED_EXT,q);const t=performance.now();draw(i);row.cpuSubmitMs=performance.now()-t;gl.endQuery(ext.TIME_ELAPSED_EXT);pending.push({q,row});}
  else {const t=performance.now();draw(i);row.cpuSubmitMs=performance.now()-t;}
  rows.push(row);if(ext)readQueries();
 }
 if(ext){for(let j=0;j<10&&pending.length;j++){await sleep(30);readQueries();}for(const {q}of pending)gl.deleteQuery(q);}
 await post('phase.json',{phase:'visual'});
 for(const i of [24,89,132,178]){
  draw(i);const f=view.readDrawnSurface(meta.frames[i].pose),q=view.viewProjection();
  need(f&&q,'read drawn');const off=i*16*meta.nodes.length;
  need(f.matrices.every((x,j)=>x===world[off+j]),'source pose parity');
  let out=new OffscreenCanvas(400,400);let g=out.getContext('2d');g.fillStyle='#eff2f7';g.fillRect(0,0,400,400);g.drawImage(c,0,0);await post('webgl-'+i+'.png',await out.convertToBlob({type:'image/png'}));
 }
 await post('report.json',{adapter,form,viewport:[400,400],readyMs,importMs,extGpuTime:!!ext,glError:gl.getError(),rows,renderer:'actual original 679fb89 WebGL2 shader/GLB, private frozen world matrices from same actual motion engine; classic raw body paint both sides; Edge separate drawing harness, not Tauri host',textureInfo:view.textureUploadInfo()});
}catch(e){await post('error.json',{message:String(e),stack:e.stack})}finally{view?.dispose()}
