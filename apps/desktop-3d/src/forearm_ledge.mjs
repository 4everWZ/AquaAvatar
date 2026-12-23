/** Private owned-window physical-target adapter. Never reads HWNDs or external data.
 * Caller must provide trusted owned geometry, explicit lease, virtual depth/calibration,
 * and an independently measured skin witness. 2D screen edge cannot identify depth.
 */
export function targetFromOwnedEdge({edge,body,scale,project,depth,modelHeight}) {
 if(!Array.isArray(edge)||edge.length!==3||!edge.every(Number.isFinite)||edge[2]<=0||
    !Array.isArray(body)||body.length!==4||!body.every(Number.isFinite)||body[2]<=0||body[3]<=0||
    !Number.isFinite(scale)||scale<=0||!Number.isFinite(modelHeight)||modelHeight<=0||
    !depth||!['zMin','zMax','xMin','xMax','thickness'].every(k=>Number.isFinite(depth[k]))||
    depth.zMax<=depth.zMin||depth.xMax<=depth.xMin||depth.thickness<=0||typeof project!=='function')return null;
 const uv=(x,y,z)=>{try{return project([x,y,z]);}catch{return null;}},toScreen=p=>p?.length===2&&typeof p.every==='function'&&p.every(Number.isFinite)?[body[0]+p[0]*body[2],body[1]+p[1]*body[3]]:null;
 const x=(depth.xMin+depth.xMax)/2;
 // Explicit finite virtual near plane, not guessed from the HWND.
 const a=toScreen(uv(x,0,depth.zMin)),b=toScreen(uv(x,modelHeight,depth.zMin));
 if(!a||!b||Math.abs(a[1]-b[1])<1||edge[1]>Math.max(a[1],b[1])||edge[1]<Math.min(a[1],b[1]))return null;
 let low=0,high=modelHeight;
 for(let i=0;i<32;i++){const y=(low+high)/2,p=toScreen(uv(x,y,depth.zMin));if(!p)return null;if((p[1]>edge[1])===(a[1]>b[1]))low=y;else high=y;}
 const y=(low+high)/2,l=toScreen(uv(depth.xMin,y,depth.zMin)),r=toScreen(uv(depth.xMax,y,depth.zMin));
 if(!l||!r||Math.max(Math.abs(l[1]-edge[1]),Math.abs(r[1]-edge[1]))>1*scale||
    Math.min(l[0],r[0])<edge[0]+5*scale||Math.max(l[0],r[0])>edge[0]+edge[2]-5*scale)return null;
 return {...depth,y,projectionErrorDip:Math.max(Math.abs(l[1]-edge[1]),Math.abs(r[1]-edge[1]))/scale};
}
function broadForearmBand(v){
 // t is projection on actual skinned elbow-wrist axis (0 elbow, 1 wrist), from table-near skin vertices only.
 if(!Array.isArray(v)||v.length<4)return false;
 let lo=Infinity,hi=-Infinity,pLo=Infinity,pHi=-Infinity,dLo=Infinity,dHi=-Infinity;
 for(const t of v){
   if(!Number.isFinite(t)||t<.04||t>.85)return false;
   lo=Math.min(lo,t);hi=Math.max(hi,t);
   if(t<=.35){pLo=Math.min(pLo,t);pHi=Math.max(pHi,t);}
   if(t>=.5){dLo=Math.min(dLo,t);dHi=Math.max(dHi,t);}
 }
 return hi-lo>=1/3&&pHi-pLo>=.025&&dHi-dLo>=.025;
}
// The palette includes skinned and parented source geometry. Vertex offsets outside it need independent coverage.
export const forearmSurfaceLayers=Object.freeze({jointSkin:1,morphTargets:2,vertexOffsets:4});
const supportedLayerMask=n=>Number.isSafeInteger(n)&&n>=1&&n<=7&&(n&forearmSurfaceLayers.jointSkin)!==0;
export function createOwnedForearmLedge({project,modelHeight,depth}) {
 let activeGrant=null,rect=null,bodyRect=null,geometryScale=null,quiet=null,last=null,target=null,serial=0,blockedRevision=-1,latestRevision=-1,latestId=null,contactSince=null,lastSkin=null,lastFrame=null,frameStamp=null;
 const clear=()=>{activeGrant=rect=bodyRect=geometryScale=quiet=last=target=contactSince=lastSkin=lastFrame=frameStamp=null;};
 const drop=(revision,reason)=>{const old=target?.id??null;blockedRevision=Math.max(blockedRevision,revision??latestRevision);clear();return{phase:'released',contact:false,reason,egressTargetId:old};};
 function observe({now,stamp,grant,owned=false,edge,body,scale=1,interrupted=false,witness=null,pose=null}){
  // Revisions are trusted, issuer-monotonic capabilities for this adapter lifetime. Neither id reuse nor delayed packets can restore old permissions.
  if(grant&&(!Number.isSafeInteger(grant.revision)||grant.revision<0||typeof grant.id!=='string'||!grant.id))return drop(latestRevision,'invalid grant');
  if(grant&&grant.revision<latestRevision){contactSince=lastSkin=null;return{phase:'ignored',contact:false,reason:'obsolete grant'};}
  if(grant&&grant.revision===latestRevision&&grant.id!==latestId)return drop(latestRevision,'grant identity conflict');
  if(grant&&grant.revision>latestRevision){clear();latestRevision=grant.revision;latestId=grant.id;}
  if(!owned||!grant||!Number.isFinite(grant.expires)||now>=grant.expires||interrupted)return drop(latestRevision,'revoked/interrupted');
  if(grant.revision<=blockedRevision)return{phase:'released',contact:false,reason:'needs new grant'};
  if(!Number.isFinite(now)||!Number.isFinite(stamp)||stamp>now||now-stamp>250||!Array.isArray(edge)||edge.length!==3||!edge.every(Number.isFinite)||edge[2]<=0||!Array.isArray(body)||body.length!==4||!body.every(Number.isFinite)||body[2]<=0||body[3]<=0||!Number.isFinite(scale)||scale<=0)return drop(grant.revision,'stale/missing geometry');
  if(activeGrant!==grant.revision){clear();activeGrant=grant.revision;rect=[...edge];bodyRect=[...body];geometryScale=scale;quiet=last=stamp;return{phase:'settling',contact:false};}
  if(scale!==geometryScale||stamp<last||stamp-last>250||edge.some((v,i)=>v!==rect[i])||body.some((v,i)=>v!==bodyRect[i]))return drop(grant.revision,'geometry moved or stale');
  last=stamp;
  if(stamp-quiet<500)return{phase:'settling',contact:false};
  if(!target){const t=targetFromOwnedEdge({edge,body,scale,project,depth,modelHeight});if(!t)return drop(grant.revision,'unprojectable own edge');target=Object.freeze({id:++serial,table:Object.freeze(t)});return{phase:'ready-to-plan',contact:false,target};}
  // Match the immutable capture stamp and frame ticket, not the time an IPC reply arrived.
  const id=pose?.id,capturedAt=pose?.stamp;
  const validFrame=Number.isSafeInteger(id)&&id>=0&&Number.isFinite(capturedAt)&&capturedAt<=now&&now-capturedAt<=50&&
    (lastFrame===null||id>lastFrame&&capturedAt>=frameStamp||id===lastFrame&&capturedAt===frameStamp);
  if(validFrame){lastFrame=id;frameStamp=capturedAt;}
  const sameSurface=witness&&Number.isSafeInteger(pose?.meshEpoch)&&pose.meshEpoch>=0&&witness.meshEpoch===pose.meshEpoch&&
    supportedLayerMask(pose.surfaceLayers)&&supportedLayerMask(witness.surfaceLayers)&&(witness.surfaceLayers&pose.surfaceLayers)===pose.surfaceLayers;
  const good=validFrame&&sameSurface&&witness.frameId===id&&witness.stamp===capturedAt&&witness.targetId===target.id&&witness.triangleIntersections===0&&witness.verifiedInsideVertices===0&&witness.footSupported===true&&['L','R'].every(s=>{const side=witness.sides?.[s];return side&&['near','span','minGap','tilt'].every(k=>Number.isFinite(side[k]))&&side.near>=4&&side.span>=1/3&&broadForearmBand(side.longitudinal)&&side.minGap>=-.3&&side.minGap<=3.5&&Math.abs(side.tilt)<=8;});
  if(!good||lastSkin!==null&&witness.stamp<lastSkin){contactSince=lastSkin=null;return{phase:'approach/unknown',contact:false,target};}
  // Dwell belongs to a series of real skin measurements, not the geometry polling clock.
  // A suspended renderer or several copies of one good pose cannot create contact time.
  if(lastSkin===null||witness.stamp-lastSkin>50)contactSince=witness.stamp;
  lastSkin=witness.stamp;
  const held=lastSkin-contactSince>=120;
  return{phase:held?'supported-contact':'contact-pending',contact:held,target};
 }
 return{observe,release:()=>drop(activeGrant,'manual release')};
}
