// Existing exact package-walk lane, after movement capture. No extra IPC or host authority.
const b64=bytes=>{let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s);};
async function raster(canvas){
 const copy=new OffscreenCanvas(canvas.width,canvas.height);copy.getContext('2d').drawImage(canvas,0,0);
 const b=await copy.convertToBlob({type:'image/png'});if(!b||b.size<33||b.size>350_000)throw Error('native skin PNG bound');
 return{encoding:'png/base64',width:canvas.width,height:canvas.height,data:b64(new Uint8Array(await b.arrayBuffer()))};
}
const same=(a,b)=>a?.length===b?.length&&Array.from(a).every((x,i)=>x===b[i]);
const equalSurface=(a,b)=>a&&b&&a.meshEpoch===b.meshEpoch&&a.surfaceLayers===b.surfaceLayers&&same(a.matrices,b.matrices)&&a.morphs.length===b.morphs.length&&a.morphs.every((m,i)=>m.mi===b.morphs[i].mi&&m.pi===b.morphs[i].pi&&same(m.weights,b.morphs[i].weights));
function picks(view){
 const test=(part,xs,ys)=>{for(const y of ys)for(const x of xs){const q=view.contactAt(x,y);if(q.part===part)return{x,y,part,alpha:q.alpha};}throw Error('missing actual skin pick '+part);};
 const xs=[.5,.43,.57,.37,.63];
 return{head:test('head',xs,[.18,.26,.34,.42,.10]),body:test('body',xs,[.58,.66,.74,.50,.82]),blank:test(null,[.02,.98],[.02,.98])};
}
export async function checkNativeMatureSkin(h,captured){
 const view=h.renderer(),canvas=h.canvas(),live=h.frame(),effect=view.figureEffectInfo?.();
 if(h.form()!=='mature'||view.figureFinish!=='skin-only'||!effect||effect.floorProgram!==false||effect.skinMaterialNames?.length!==2)throw Error('actual exact M skin-only selected path unavailable');
 if(!captured||captured.pose?.locomotion!=='ground')throw Error('missing actual walking pose');
 const cases=[...([0,45,135,180].map(angle=>({label:'settled-'+angle,angle,pose:live,source:'settled'}))),...([45,135].map(angle=>({label:'walk-'+angle,angle,pose:captured.pose,source:'recorded-walk',routeDraw:captured.sourceDraw})))],panels=[];
 try{
  for(const c of cases){
   const yaw=(Number.isFinite(c.pose.rootYaw)?c.pose.rootYaw:0)+c.angle*Math.PI/180;
   if(view.render(c.pose,yaw,false,'#10244a',false)!==true)throw Error('skin-only actual draw failed');
   const vp=view.viewProjection(),surface=view.readDrawnSurface(c.pose);
   if(!vp||!surface||vp.frameId!==surface.id)throw Error('actual skin surface unavailable');
   const p=await raster(canvas),hit=picks(view);
   if(view.viewProjection()?.frameId!==vp.frameId||h.renderer()!==view||h.frame()!==live)throw Error('actual skin draw replaced');
   if(view.diagnosticClassicMatureSkin(c.pose,yaw,false,'#10244a',false)!==true)throw Error('same-pose original skin draw failed');
   const cv=view.viewProjection(),cs=view.readDrawnSurface(c.pose);
   const q=await raster(canvas),classicPicks=picks(view);
   if(!cv||!equalSurface(surface,cs)||!same(vp.vp,cv.vp)||vp.width!==cv.width||vp.height!==cv.height||JSON.stringify(hit)!==JSON.stringify(classicPicks)||view.viewProjection()?.frameId!==cv.frameId||h.frame()!==live||h.renderer()!==view)throw Error('same-pose control changed geometry/alpha picking/draw');
   panels.push({label:c.label,angle:c.angle,source:c.source,routeDraw:c.routeDraw??null,meshEpoch:surface.meshEpoch,sourceDraw:surface.id,controlDraw:cs.id,vp:vp.vp,paletteCount:surface.matrices.length/16,morphParents:surface.morphs.length,sameOriginalSurface:true,picks:hit,classicPicks,paint:p,classic:q});
  }
  return{effect,panels,scope:'Actual ordinary exact M WebView canvas. Settled and one frozen pose actually captured during the same native walk, each with same vertex/morph matrices/camera, color-only uniform on/off. No floor pass, no OS screenshot, no re-simulated walk timing.'};
 }finally{h.drawCurrent();}
}
