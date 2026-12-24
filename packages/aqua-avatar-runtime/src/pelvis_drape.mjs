// The original Q author snapshots DirectThigh→Skirt root transforms before
// foot IK and restores them afterwards. This module expresses the same
// hanging reference in current pelvis space; never alters the leg/hip root.
import {bindRotation,quatInverse,quatMul,rotateVector,subtract,positionOf,transformPoint,matrixTRS,matrixMultiply,dot,unit} from './pose_math.mjs';
export function bindPelvisDrape(nodes,world,hips,neutralPlan=null,entries=null){
 const roots=new Map();if(hips<0||!neutralPlan||!entries)return roots;
 const expected=new Set(['L','R'].flatMap(side=>[
   ...['01','02','03','04'].map(id=>`J_Sec_${side}_SkirtBack1_${id}`),
   ...['01','02','04'].map(id=>`J_Sec_${side}_SkirtFront1_${id}`),
 ]));const H=new Float32Array(world[hips]);if(neutralPlan)H[13]+=neutralPlan.pelvisOffset;const hip=bindRotation(H),p=positionOf(H);
 for(let i=0;i<nodes.length;i++){
   const n=nodes[i],parent=nodes[n.parent];if(!/^J_Sec_[LR]_Skirt(?:Front|Back|Side)1_\d+$/.test(n.name)||!/^J_Bip_[LR]_UpperLeg$/.test(parent?.name??''))continue;
   if(!expected.delete(n.name)||!neutralPlan.orientations.has(n.parent))return new Map();
   let W=world[i];
   if(neutralPlan?.orientations.has(n.parent)&&entries){
     const P=new Float32Array(16),T=positionOf(world[n.parent]);T[1]+=neutralPlan.pelvisOffset;
     matrixTRS(P,T,neutralPlan.orientations.get(n.parent),bindRotation(world[n.parent]).scales);
     W=new Float32Array(16);matrixMultiply(W,P,entries[i].rest);
   }
   const b=bindRotation(W),local=rotateVector(quatInverse(hip.q),subtract(positionOf(W),p)).map((v,k)=>v/(hip.scales[k]||1));
   roots.set(i,{local,q:quatMul(quatInverse(hip.q),b.q),scale:b.scales.map((v,k)=>v/(hip.scales[k]||1)),side:n.name.match(/^J_Sec_([LR])/)[1],part:n.name.includes('Front')?'front':n.name.includes('Back')?'back':'side'});
 }
 return expected.size===0?roots:new Map();
}
function target(hips,root){
 const h=bindRotation(hips);
 return {p:transformPoint(hips,root.local),q:unit(quatMul(h.q,root.q)),s:root.scale.map((v,k)=>v*h.scales[k])};
}
export function restorePelvisDrape(result,hips,root){
 const x=target(hips,root);matrixTRS(result,x.p,x.q,x.s);
}
// Witness a SINGLE common release, not independently faded roots. Actual old
// FK is supplied by the caller; it cannot be replaced by neutral target data.
export function measurePelvisDrape(roots,world,hipIndex){
 if(!roots?.size||!world?.[hipIndex])return {ready:false,rootCount:0,maxTranslationM:null,maxRotationRad:null};
 let translation=0,rotation=0,scale=0;
 for(const [i,r]of roots){
   if(!world[i]?.every(Number.isFinite))return {ready:false,rootCount:roots.size,maxTranslationM:null,maxRotationRad:null};
   const wanted=target(world[hipIndex],r),observed=bindRotation(world[i]);
   translation=Math.max(translation,Math.hypot(...subtract(positionOf(world[i]),wanted.p)));
   rotation=Math.max(rotation,2*Math.acos(Math.min(1,Math.abs(dot(observed.q,wanted.q)))));
   scale=Math.max(scale,Math.hypot(...subtract(observed.scales,wanted.s)));
 }
 return {ready:translation<=.00005&&rotation<=.0005&&scale<=.00001,rootCount:roots.size,maxTranslationM:translation,maxRotationRad:rotation,maxScaleDifference:scale};
}
