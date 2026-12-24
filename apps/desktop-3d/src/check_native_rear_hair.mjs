// Private existing ordinary package walk diagnostic only. No new host IPC, model, pointer permission or worker authority.
import {originalQSurfaceEncoder} from './forearm_surface_packet.mjs';
import {deskTable,combinedDeskModelSha} from '../../../packages/aqua-avatar-runtime/src/desk_candidate.mjs';
const b64=bytes=>{let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s);};
async function png(canvas){
 // Copy synchronously before browser composition can invalidate a non-preserved WebGL draw.
 const copy=new OffscreenCanvas(canvas.width,canvas.height);copy.getContext('2d').drawImage(canvas,0,0);
 const b=await copy.convertToBlob({type:'image/png'});if(!b||b.size<33||b.size>1_000_000)throw Error('private rear hair PNG bounds');
 return {encoding:'png/base64',width:canvas.width,height:canvas.height,data:b64(new Uint8Array(await b.arrayBuffer()))};
}
function sourcePicks(view){
 // Same actual color draw and real WebGL depth-winning pick pass, not a guessed bounding box.
 const choose=(part,xs,ys)=>{
  for(const y of ys)for(const x of xs){const result=view.contactAt(x,y);if(result.part===part)return{x,y,part,alpha:result.alpha};}
  throw Error('missing actual rear-hair '+part+' pick witness');
 };
 const xs=[.5,.43,.57,.37,.63];
 return {
  head:choose('head',xs,[.18,.26,.34,.42,.10]),
  body:choose('body',xs,[.58,.66,.74,.50,.82]),
  blank:choose(null,[.02,.98],[.02,.98]),
 };
}
export async function checkNativeRearHair(h){
 const view=h.renderer(),canvas=h.canvas(),frame=h.frame(),owner=h.rearHairReceipt();
 if(!owner||owner.form!=='chibi'||owner.sourceSha256!==combinedDeskModelSha||owner.stale||!owner.available)throw Error('actual original Q rear paint receipt unavailable');
 const encode=originalQSurfaceEncoder(h.asset()),yaw=Number.isFinite(frame.rootYaw)?frame.rootYaw:0,panels=[];
 let packet=null;
 try{
  for(const [kind,angle]of [['front',yaw],['back',yaw+Math.PI]]){
   if(view.render(frame,angle,false,'#10244a',false)!==true)throw Error('rear hair diagnostic visible draw failed');
   const vp=view.viewProjection(),surface=view.readDrawnSurface(frame);
   if(!vp||!surface||surface.id!==vp.frameId||surface.meshEpoch!==vp.meshEpoch||surface.morphs.length!==33||surface.matrices.length!==329*16||surface.surfaceLayers!==3)throw Error('rear hair actual original AQF3 draw missing');
   const picture=await png(canvas);const picks=sourcePicks(view);const after=view.viewProjection(),same=h.rearHairReceipt();
   if(h.renderer()!==view||h.frame()!==frame||after?.frameId!==vp.frameId||after?.meshEpoch!==vp.meshEpoch||same.stale||same.modelEpoch!==owner.modelEpoch||same.ready!==owner.ready)throw Error('rear hair diagnostic draw or owner replaced');
   const panel={kind,angle,vp:vp.vp,sourceDraw:surface.id,meshEpoch:surface.meshEpoch,picks,picture};
   panels.push(panel);
   if(kind==='back'){
    const bytes=encode(surface,deskTable,surface.id);
    if(bytes.byteLength!==58768)throw Error('wrong original AQF3 packet');
    packet={requestId:surface.id,assetEpoch:surface.meshEpoch,poseFrameId:surface.id,weightFrameId:surface.id,sourceSha256:owner.sourceSha256,wireBytes:bytes.byteLength,encoding:'AQF3/base64',data:b64(bytes)};
   }
   if(owner.ready){
    if(view.diagnosticClassicRearPaint(frame,angle,false,'#10244a',false)!==true)throw Error('missing real same pose classic paint control');
    const cp=view.viewProjection(),cs=view.readDrawnSurface(frame);
    const sameArray=(a,b)=>a?.length===b?.length&&Array.from(a).every((x,i)=>x===b[i]);
    const sameSurface=cs?.surfaceLayers===surface.surfaceLayers&&sameArray(cs.matrices,surface.matrices)&&cs.morphs.length===surface.morphs.length&&cs.morphs.every((m,i)=>m.mi===surface.morphs[i].mi&&m.pi===surface.morphs[i].pi&&sameArray(m.weights,surface.morphs[i].weights));
    if(!cp||!sameArray(vp.vp,cp.vp)||cp.width!==vp.width||cp.height!==vp.height||!sameSurface)throw Error('same pose classic paint control changed physical draw');
    const classicPicture=await png(canvas),classicPicks=sourcePicks(view);
    if(view.viewProjection()?.frameId!==cp.frameId||h.renderer()!==view||h.frame()!==frame||JSON.stringify(classicPicks)!==JSON.stringify(picks))throw Error('same pose classic paint control changed actual picking/draw');
    panel.sameDrawClassic={picture:classicPicture,picks:classicPicks,vp:cp.vp,sameOriginalSurface:true,sourceDraw:cs.id};
   }
  }
  return {owner,panels,packet,scope:'Actual same-pose ordinary packaged visible color, real source picking and exact original AQF3 encode. Worker receipt is separate.'};
 }finally{h.drawCurrent();}
}
