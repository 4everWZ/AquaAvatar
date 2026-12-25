import {evaluatePoseWorldMatrices} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {skinSoleWitness} from '../../../packages/aqua-avatar-runtime/src/sole_probe.mjs';

// Exact, private material registration. The indices are references into two
// audited GLB sources, not new meshes or a runtime rig/profile admission.
const SOURCES=new Set(['b90dc1ef9df760d7d6dc3fb7e25bb3bd0e3c02f4898e267ec44fdfdf8025339b','04f11ccaf8fe4854c0d49b5b66dd02ff32092c44c5aea5303d83ac9f335fb809']);
const NODE=255,MESH=15,PRIM=4,COUNT=1118;
const REG=Object.freeze({
 'foot.L':{foot:234,toe:232,lower:235,sign:1,cap:[687,688,689,690,691,692,693,694,695,696,697,698,699,700,701,702,703,704,706,707,708,709,710,711,712,713,714,715,716,717,718,719,722,723,724,725,726,727,728,729,735],forefoot:[466,467,468,469,470,471,472,473,474,475,476,477,478,479,480,481,482,484,485,486,506,509]},
 'foot.R':{foot:239,toe:237,lower:240,sign:-1,cap:[298,299,300,301,302,304,306,307,309,310,311,312,313,315,316,317,318,319,320,321,322,323,326,327],forefoot:[19,20,21,22,23,24,25,26,28,29,30,31,32,35,40]}
});
const sides=Object.keys(REG),require=(ok,message)=>{if(!ok)throw Error('Mature shoe material witness: '+message);};
const equal=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
const finite=x=>Number.isFinite(x);
const roundEven=x=>{const k=Math.floor(x),d=x-k;return d===.5?k+(k%2!==0?1:0):Math.round(x);};

// Reproduce the author's actual welded cap graph on *this* indexed source,
// with the same 10um position weld, rear/low seed and connected low-ring rule.
function weldedCap(p,ids,sign){
 const v=p.pos,key=i=>[0,1,2].map(k=>roundEven(v[3*i+k]/1e-5)).join(',');
 const keys=Array.from({length:COUNT},(_,i)=>key(i)),allowed=new Set(),cap=new Set();
 for(const i of ids)if(sign*v[3*i]>0&&v[3*i+1]<.02){allowed.add(keys[i]);if(v[3*i+2]<-.04)cap.add(keys[i]);}
 let prior=-1;
 while(prior!==cap.size){
  prior=cap.size;
  for(let i=0;i<p.idx.length;i+=3){
   const tri=[keys[p.idx[i]],keys[p.idx[i+1]],keys[p.idx[i+2]]];
   if(tri.some(k=>cap.has(k)))for(const k of tri)if(allowed.has(k))cap.add(k);
  }
 }
 require(cap.size===24,'author heel ring weld count changed');
 return ids.filter(i=>cap.has(keys[i]));
}
function register(asset,binding){
 require(binding?.asset===asset&&binding.form==='mature'&&SOURCES.has(binding.sourceSha256)&&Number.isSafeInteger(binding.modelEpoch)&&binding.modelEpoch>0&&binding.renderer,'exact loaded owner unavailable');
 const node=asset.nodes[NODE],p=asset.meshes[MESH]?.primitives[PRIM],skin=asset.skins[0];
 require(node?.name==='Body'&&node.mesh===MESH&&node.skin===0&&asset.nodes.filter(n=>n.mesh===MESH).length===1&&asset.materials[p?.mat]?.name==='Aqua Mature v1 | Patent shoes','patent shoe owner/domain mismatch');
 require(p?.pos.length===3*COUNT&&p.joints?.length===4*COUNT&&p.weights?.length===4*COUNT&&p.idx?.length>0&&p.idx.length%3===0&&!(p.targets?.length>0),'unsupported indexed shoe or POSITION morph');
 for(const [s,r] of Object.entries(REG))require(asset.nodes[r.foot]?.name===s&&asset.nodes[r.toe]?.name==='toes.'+s.at(-1)&&asset.nodes[r.lower]?.name==='lower_leg.'+s.at(-1)&&asset.nodes[r.foot].parent===r.lower&&asset.nodes[r.toe].parent===r.foot,'anatomical shoe owner changed');
 const ids=[...new Set(p.idx)].sort((a,b)=>a-b),tracked=new Set();
 require(ids.length===COUNT&&ids.every(i=>Number.isInteger(i)&&i>=0&&i<COUNT),'complete actual shoe index set missing or out of range');
 for(const s of sides){
  const r=REG[s];
  require(equal(weldedCap(p,ids,r.sign),r.cap),'actual heel cap index set changed');
  require(r.forefoot.every(i=>ids.includes(i)&&!r.cap.includes(i)),'forefoot registration changed');
  for(const i of [...r.cap,...r.forefoot])tracked.add(i);
 }
 // Historical engine contact keys are sorted by the same source-bind x order
 // as the existing ground-walk harness, never by posed foot positions.
 const bind=evaluatePoseWorldMatrices(asset.nodes,{}),sorted=[...sides].sort((a,b)=>bind[REG[a].foot][12]-bind[REG[b].foot][12]);
 require(sorted[0]==='foot.R'&&sorted[1]==='foot.L','legacy sorted contact mapping unavailable');
 const legacy={ [sorted[0]]:'L',[sorted[1]]:'R' };
 const descendant=(node,root)=>{for(let i=node,hops=0;i>=0&&hops<asset.nodes.length;i=asset.nodes[i]?.parent??-1,hops++)if(i===root)return true;return false;};
 const points=ids.map(i=>{
  const sum=Array.from(p.weights.subarray(i*4,i*4+4)).reduce((a,b)=>a+b,0);
  require(finite(sum)&&sum>.0001,'missing actual shoe skin weights');
  const [x,y,z]=p.pos.subarray(i*3,i*3+3),terms=[];
  for(let k=0;k<4;k++){
   const weight=p.weights[i*4+k]/sum,j=p.joints[i*4+k],bone=skin.joints[j],m=skin.ibms[j];
   require(finite(weight)&&weight>=0&&Number.isInteger(bone)&&m?.length===16,'invalid shoe influence');
   if(weight===0)continue;
   terms.push([bone,(m[0]*x+m[4]*y+m[8]*z+m[12])*weight,(m[1]*x+m[5]*y+m[9]*z+m[13])*weight,(m[2]*x+m[6]*y+m[10]*z+m[14])*weight,weight]);
  }
  // All positive weights (including lower-leg and toe) must belong to
  // the same anatomical chain; the source side sign must agree.
  const match=sides.filter(s=>REG[s].sign*x>0&&terms.every(t=>descendant(t[0],REG[s].lower)));
  return {id:i,terms,owner:match.length===1?match[0]:null};
 });
 const byId=new Map(points.map(x=>[x.id,x]));
 for(const s of sides)require([...REG[s].cap,...REG[s].forefoot].every(i=>byId.get(i)?.owner===s),'mixed/ambiguous registered cap or sole owner');
 const description={schema:'mature-full-shoe-material-v1',sourceSha256:binding.sourceSha256,modelEpoch:binding.modelEpoch,node:NODE,mesh:MESH,primitive:PRIM,material:'Aqua Mature v1 | Patent shoes',indexedSourceCount:points.length,positionCount:COUNT,weldM:1e-5,nearFloorBandM:.003,quantizationM:1e-7,legacySorted:legacy,
   cap:Object.fromEntries(sides.map(s=>[s,REG[s].cap])),forefoot:Object.fromEntries(sides.map(s=>[s,REG[s].forefoot])),
   capWeldedPositions:Object.fromEntries(sides.map(s=>[s,24])),
   sourceOwnerByIndex:points.map(x=>[x.id,x.owner]),
   registeredInfluences:points.filter(x=>tracked.has(x.id)).map(x=>[x.id,x.terms.map(t=>[t[0],t[4]])]),
   rows:'[sourceIndex,worldX,worldY,worldZ] in metres; cap/fixed forefoot plus all complete material vertices within 3mm of floor or below plane. Logical planted is not physical contact; no outline vertices.'};
 return {points,tracked,legacy,description};
}
// The view frame ID, physical submission receipt ID and model epoch are
// separate counters. Read both around one synchronous expected-pose receipt.
export function assertSubmittedShoeSurface(draw,projection,after,nodeCount,last={view:0,surface:0,epoch:null}){
 require(draw&&projection&&after&&Number.isSafeInteger(projection.frameId)&&projection.frameId===after.frameId&&projection.frameId>last.view&&draw.meshEpoch===projection.meshEpoch&&projection.meshEpoch===after.meshEpoch&&Number.isSafeInteger(draw.id)&&draw.id>last.surface&&Number.isSafeInteger(draw.meshEpoch)&&draw.meshEpoch>0&&(last.epoch===null||last.epoch===draw.meshEpoch)&&finite(draw.stamp),'missing/mixed/stale actual draw receipt');
 const affected=x=>x?.mi===MESH&&x?.pi===PRIM;
 require(Array.isArray(draw.positionOverrides)&&draw.positionOverrides.every(x=>Number.isInteger(x.mi)&&Number.isInteger(x.pi)&&['elastic','seated-palette','rear-position'].includes(x.kind))&&!draw.positionOverrides.some(affected),'shoe-specific alternate position/palette unavailable or active');
 require(Array.isArray(draw.morphs)&&draw.morphs.every(x=>Number.isInteger(x.mi)&&Number.isInteger(x.pi))&&!draw.morphs.some(affected),'unexpected actual shoe POSITION morph/upload');
 require(!(draw.matureFloorRear?.mesh===MESH&&draw.matureFloorRear?.primitive===PRIM),'unexpected actual alternate shoe POSITION');
 require((draw.bodySurfaceLayers&1)!==0&&draw.matrices?.length===nodeCount*16&&draw.matrices.every(finite)&&projection.vp?.length===16&&projection.vp.every(finite)&&after.vp?.length===16&&equal(projection.vp,after.vp)&&Number.isInteger(projection.width)&&projection.width>0&&Number.isInteger(projection.height)&&projection.height>0&&projection.width===after.width&&projection.height===after.height,'actual world/projection/raster missing or changed');
}
export function assertShoeMaterialOwner(binding,current,state,view,asset){
 require(current===binding&&current.asset===asset&&current.renderer===view&&current.form==='mature'&&SOURCES.has(current.sourceSha256)&&state?.form==='mature'&&state.modelEpoch===current.modelEpoch&&state.ready===true&&!state.loading,'loaded shoe owner replaced or not ready');
}
export function createMatureShoeMaterialWitness(asset,binding){
 const r=register(asset,binding);let last={view:0,surface:0,epoch:null};
 const owner=(current,state,view)=>assertShoeMaterialOwner(binding,current,state,view,asset);
 function capture({current,state,view,pose,projection}){
  owner(current,state,view);
  const draw=view.readDrawnSurface(pose),after=view.viewProjection();
  assertSubmittedShoeSurface(draw,projection,after,asset.nodes.length,last);
  const W=Array.from({length:asset.nodes.length},(_,i)=>draw.matrices.subarray?draw.matrices.subarray(i*16,i*16+16):draw.matrices.slice(i*16,i*16+16));
  const pts=new Map(),minima={all:null,byOwner:{}},logical={};
  for(const s of sides){const f=pose?.footContacts?.[r.legacy[s]];logical[s]=pose?.locomotion==='ground'&&typeof f?.planted==='boolean'?f.planted:null;minima.byOwner[s]={all:null,cap:null,forefoot:null};}
  const point=(id,w)=>({sourceIndex:id,worldM:w});
  const setMin=(target,name,id,w)=>{if(!target[name]||w[1]<target[name].worldM[1])target[name]=point(id,w);};
  const nearFloorIds=[],belowPlaneIds=[],below3mmIds=[],rows=[];
  const q=x=>Math.round(x*1e7)/1e7;
  for(const x of r.points){
   const w=skinSoleWitness(x.terms,W);require(w.every(finite),'nonfinite actual skinned shoe point');pts.set(x.id,w);
   setMin(minima,'all',x.id,w);
   if(x.owner)setMin(minima.byOwner[x.owner],'all',x.id,w);
   const near=Math.abs(w[1])<=.003,below=w[1]<0;
   if(near)nearFloorIds.push(x.id);if(below)belowPlaneIds.push(x.id);if(w[1]<-.003)below3mmIds.push(x.id);
   if(near||below||r.tracked.has(x.id))rows.push([x.id,...w.map(q)]);
  }
  for(const s of sides){
   for(const id of REG[s].cap)setMin(minima.byOwner[s],'cap',id,pts.get(id));
   for(const id of REG[s].forefoot)setMin(minima.byOwner[s],'forefoot',id,pts.get(id));
  }
  last={view:projection.frameId,surface:draw.id,epoch:draw.meshEpoch};
  return {sourceSha256:r.description.sourceSha256,modelEpoch:r.description.modelEpoch,meshEpoch:draw.meshEpoch,sourceDraw:projection.frameId,surfaceDraw:draw.id,submittedAt:draw.stamp,raster:[projection.width,projection.height],locomotion:pose.locomotion,vp:Array.from(projection.vp),logicalPlanted:logical,minima,nearFloorIds,belowPlaneIds,below3mmIds,rows};
 }
 return {registration:r.description,capture,assertOwner:owner};
}
