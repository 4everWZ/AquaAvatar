/** Runs only inside the private offline browser created by render_daily_motion_review. */
export async function captureGarmentAB({parseGlbBrowser,createBrowserGlRenderer},options){
  const get=async(key,kind)=>{const r=await fetch('./'+key);if(!r.ok)throw Error('Missing capture input '+key);return r[kind]();};
  const meta=await get('garment-capture.json','json'),world=new Float32Array(await get('garment-sweep.bin','arrayBuffer'));
  const {ticks,yaw,order}=options, {nodes,frames,tickRate}=meta.sweep;
  if(tickRate!==60||world.length!==frames*nodes*16||meta.nodeNames.length!==nodes||meta.poseFrames.length!==frames)throw Error('Invalid 60Hz capture');
  const canvases=[],views=[],sheet=document.createElement('canvas');sheet.width=1280;sheet.height=520;
  const ctx=sheet.getContext('2d');let count=0;
  try{
    for(const key of ['garment-source.glb','garment-candidate.glb']){
      const model=parseGlbBrowser(await get(key,'arrayBuffer'));
      if(model.nodes.length!==nodes||model.nodes.some((n,i)=>n.name!==meta.nodeNames[i]))throw Error('Capture/model node identities differ');
      const c=document.createElement('canvas');c.width=640;c.height=520;
      const v=createBrowserGlRenderer(c);if(!v)throw Error('WebGL renderer unavailable');
      v.setAsset(model);await v.whenTexturesReady();canvases.push(c);views.push(v);
    }
    for(const t of ticks){
      const f=meta.poseFrames[t], contact=meta.contacts[t],start=t*nodes*16;
      if(!f?.activity||!Number.isFinite(f.activity.seated)||f.activity.seated!==contact.seat)throw Error('Captured activity mismatch at '+t);
      const qaCapturedWorld=Array.from({length:nodes},(_,i)=>world.subarray(start+i*16,start+(i+1)*16));
      if(qaCapturedWorld.some(m=>!m.every(Number.isFinite)))throw Error('Nonfinite captured world at '+t);
      const pose={blendShapes:f.blendShapes,activityPose:f.activity,rootYaw:f.rootYaw,locomotion:'ground',qaCapturedWorld};
      ctx.fillStyle='#e8f0f6';ctx.fillRect(0,0,sheet.width,sheet.height);
      for(const [side,i] of order.entries()){
        if(!views[i].render(pose,yaw*Math.PI/180,false))throw Error('Render failed '+t);
        ctx.drawImage(canvases[i],side*640,0);
      }
      const blob=await new Promise(ok=>sheet.toBlob(ok,'image/png'));if(!blob)throw Error('Missing frame');
      const r=await fetch('./frame/'+String(count++).padStart(3,'0'),{method:'POST',body:blob});if(!r.ok)throw Error('Frame write failed');
    }
    return {frames:count,firstTick:ticks[0],lastTick:ticks.at(-1),sampledTicks:ticks,yaw,sourceRate:60,method:'same stored real engine pose/world, actual independent asset renderers, blind left/right, software WebGL2'};
  }finally{for(const v of views)v.dispose();}
}
