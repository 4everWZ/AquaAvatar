// Private opt-in evidence only. Never use these records to authorize a toy action.
const finite=(x,n)=>Array.isArray(x)&&x.length===n&&x.every(Number.isFinite);
const positive=x=>Number.isSafeInteger(x)&&x>0;
const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const weighted=(v,w)=>[0,1,2].map(k=>w.reduce((s,x,i)=>s+x*v[i][k],0));
function projection(point,draw){
 const m=draw.vp,at=k=>m[k]*point[0]+m[k+4]*point[1]+m[k+8]*point[2]+m[k+12],w=at(3);
 if(!(w>0))return null;
 const uv=[.5+.5*at(0)/w,.5-.5*at(1)/w];
 return uv.every(Number.isFinite)?{uv,pixel:[uv[0]*draw.width,uv[1]*draw.height]}:null;
}
const sameKey=(a,b)=>a&&b&&a.lease===b.lease&&a.revision===b.revision&&a.side===b.side&&a.radius===b.radius&&distance(a.center,b.center)<1e-8&&a.draw.meshEpoch===b.draw.meshEpoch;
const drawEvidence=d=>({drawId:d.id,rendererMeshEpoch:d.meshEpoch,poseTimestampMs:d.poseTimestampMs,
 viewProjection:d.vp.slice(),canvasSize:[d.width,d.height]});
/** The owner identity is issued from the exact loaded asset, not inferred from a rig name. */
export function createAirMaterialRecorder(identity){
 if(!identity||!['chibi','mature'].includes(identity.form)||!positive(identity.modelOwnerEpoch)||!/^[0-9a-f]{64}$/.test(identity.modelSha256??''))return null;
 const owner={form:identity.form,modelOwnerEpoch:identity.modelOwnerEpoch,modelSha256:identity.modelSha256};
 let draw=null,outside=null,ordinal=0;
 const reset=()=>{draw=outside=null;};
 function commit({frame,meshEpoch,vp,width,height,ball,drawnPrimitives}){
  if(!frame||!positive(meshEpoch)||!finite(vp,16)||!positive(width)||!positive(height)||ball?.handToy!==true||!finite(ball.center,3)||!Number.isFinite(ball.radius)||!(ball.radius>0)||!(drawnPrimitives instanceof Set)){reset();return;}
  if(outside&&outside.draw.meshEpoch!==meshEpoch)outside=null;
  draw={id:++ordinal,frame,meshEpoch,poseTimestampMs:Number.isFinite(frame.timestampMs)?frame.timestampMs:null,drawnPrimitives,vp:vp.slice(),width,height,center:ball.center.slice(),radius:ball.radius};
 }
 function bind(frame,center,radius,side,context){
  if(!draw||draw.frame!==frame||!positive(context?.lease)||!positive(context?.revision)||context.side!==side||!['L','R'].includes(side)||!finite(center,3)||draw.radius!==radius||distance(draw.center,center)>=1e-8)return null;
  const binding={draw,lease:context.lease,revision:context.revision,side,center:center.slice(),radius};
  if(outside&&!sameKey(outside,binding))outside=null;
  return binding;
 }
 function remember(binding,vertices){
  if(!binding||binding.draw!==draw||!(vertices instanceof Map)||vertices.size===0)return;
  // The controller does not re-admit the same pose as a later outside frame.
  if(outside?.draw.frame===binding.draw.frame&&sameKey(outside,binding))return;
  outside={...binding,vertices};
 }
 function prior(binding,frame,id){
  return binding&&binding.draw===draw&&sameKey(outside,binding)&&outside.draw.frame===frame&&outside.draw.id===id&&outside.draw.id<draw.id?outside:null;
 }
 function finish(binding,hit,history,sample,visiblePixels){
  const m=hit?.material;
  if(!binding||binding.draw!==draw||!m||!finite(m.barycentric,3)||!m.barycentric.every(x=>x>=-1e-7&&x<=1+1e-7)||Math.abs(m.barycentric.reduce((a,b)=>a+b,0)-1)>1e-6||!finite(m.vertexIndices,3)||!m.vertexIndices.every(x=>Number.isSafeInteger(x)&&x>=0)||new Set(m.vertexIndices).size!==3||!m.currentVertices?.every(v=>finite(v,3))||m.currentVertices.length!==3||!finite(hit.point,3)||!finite(sample,3)||!positive(visiblePixels))return null;
  const point=weighted(m.currentVertices,m.barycentric),nowDistance=distance(point,binding.center),sampleResidual=distance(point,sample);
  if(distance(point,hit.point)>1e-7||nowDistance>binding.radius+1e-9||sampleResidual>binding.radius*.0090001)return null;
  const current={...drawEvidence(draw),point,triangleVertices:m.currentVertices,projection:projection(point,draw),distanceM:nowDistance,
    visibleFragmentPoint:sample.slice(),visibleFragmentProjection:projection(sample,draw),visibleFragmentCount:visiblePixels,
    visibleFragmentResidualM:sampleResidual,exactTriangleVisibility:null};
  let previous=null,previousStatus='outside-draw-not-bound';
  if(history&&history===outside&&sameKey(history,binding)&&m.previousVertices?.length===3&&m.previousVertices.every(v=>finite(v,3))){
   const p=weighted(m.previousVertices,m.barycentric),d=distance(p,binding.center);
   if(d>binding.radius){previous={...drawEvidence(history.draw),point:p,triangleVertices:m.previousVertices,projection:projection(p,history.draw),distanceM:d,exactTriangleVisibility:null};previousStatus='actual-outside-draw';}
   else previousStatus='same-material-witness-not-outside';
  }
  return {schema:'private-air-ball-material-v0',...owner,lease:binding.lease,offerRevision:binding.revision,side:binding.side,center:binding.center,radius:binding.radius,
   mesh:hit.mesh,primitive:hit.primitive,triangle:hit.triangle,vertexIndices:m.vertexIndices,barycentric:m.barycentric,current,previous,previousStatus,
   crossingObserved:previous!==null,trackingEligible:false};
 }
 return {startDraw:()=>{draw=null;},reset,commit,bind,remember,prior,finish};
}
