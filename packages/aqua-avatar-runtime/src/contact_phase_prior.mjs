// Contact-phase body prior fitted from observed anatomical directions.
// Only calibrated controller intent/contacts advance its phase. No source
// frame index or second world position writer is retained.
import{createPriorRoot}from'../../motion-engine/source_phase_root.mjs';
import{evaluatePoseWorldMatrices as fk}from'./pose_rotations.mjs';
import{quatMul,quatEuler,quatAxisAngle,bindRotation,rotateVector,subtract,rotationBetween,unit}from'./pose_math.mjs';
const clip=(x,l,h)=>Math.max(l,Math.min(h,x)),mix=(a,b,t)=>a+(b-a)*t,smooth=x=>x*x*(3-2*x),angle=(a,b)=>Math.atan2(Math.sin(a-b),Math.cos(a-b)),sides=['L','R'];
export const sourceBasis=p=>[1,Math.sin(p),Math.cos(p),Math.sin(2*p),Math.cos(2*p)];
export const evalCoeff=(coef,b)=>coef[0].map((_,i)=>b.reduce((n,v,j)=>n+v*coef[j][i],0));
const qvec=v=>Math.hypot(...v)>1e-8?quatAxisAngle(unit(v),Math.hypot(...v)):[0,0,0,1];
export function phaseArc(u,coeff){
 u=clip(u,0,1);const t=2*u-1,p=c=>c[0]+c[1]*t+c[2]*t*t;
 return {advance:clip(smooth(u)+(u*(1-u))**2*p(coeff.horizontal),0,1),lift:Math.max(0,Math.sin(Math.PI*u)*p(coeff.vertical)),pitch:Math.sin(Math.PI*u)*p(coeff.pitch)};
}
export function createPhasePrior(asset,cal,profiles,prior,{form='chibi',freeArms=false,onStep}={}){
 const mature=form==='mature';
 const root=createPriorRoot(cal,{form,soleLength:profiles.L.length,prior,onStep});
 if(!root)throw Error('no physical stride calibration');
 const L=Math.min(cal.legs.L.length,cal.legs.R.length),scale=cal.scale;
 const restPose={rootPosition:[0,0,0],rootYaw:0,footContacts:{L:{planted:true,x:-cal.half,y:0,z:0},R:{planted:true,x:cal.half,y:0,z:0}},activityPose:{seated:0},locomotion:'ground'};
 const W0=fk(asset.nodes,restPose),byName=new Map(asset.nodes.map(n=>[n.name,n.i])),pos=n=>Array.from(W0[byName.get(n)].slice(12,15)),restQ=n=>bindRotation(W0[byName.get(n)]).q;
 const cols=prior.targetColumns;
 // M has a different source skeleton and printed .L/.R are reversed in
 // model X. Determine logical side from actual authored shoulder positions;
 // validate the entire arm chain. Do not use Q bone names as M node names.
 const targetArm={};
 for(const side of sides){
   const sign=side==='L'?-1:1;
   if(!mature){for(const k of ['Shoulder','UpperArm','LowerArm','Hand'])targetArm['J_Bip_'+side+'_'+k]='J_Bip_'+side+'_'+k;continue;}
   const rootNode=asset.nodes.filter(n=>/^shoulder\.[LR]$/.test(n.name)).find(n=>sign*(pos(n.name)[0]-cal.pivot[0])>0);
   if(!rootNode)throw Error('missing actual Mature shoulder side '+side);
   const suffix=rootNode.name.at(-1),chain=['shoulder','upper_arm','lower_arm','hand'].map(k=>k+'.'+suffix);
   for(let j=1;j<chain.length;j++)if(asset.nodes[byName.get(chain[j])]?.parent!==byName.get(chain[j-1]))throw Error('unexpected Mature arm chain '+chain[j]);
   ['Shoulder','UpperArm','LowerArm','Hand'].forEach((k,j)=>targetArm['J_Bip_'+side+'_'+k]=chain[j]);
 }
 const torsoNames=mature?['hips','spine','chest','neck']:cols.torsoRotvecs;
 if(mature){
   if(cal.drapeRoots!==0||!cal.legs||!torsoNames.every(n=>byName.has(n)))throw Error('expected actual Mature torso and legs');
   for(let j=1;j<torsoNames.length;j++)if(asset.nodes[byName.get(torsoNames[j])].parent!==byName.get(torsoNames[j-1]))throw Error('unexpected Mature torso chain');
 }
 const fractions=[0];for(let j=1;j<torsoNames.length;j++)fractions.push(fractions.at(-1)+Math.hypot(...subtract(pos(torsoNames[j]),pos(torsoNames[j-1]))));
 const normalizedTrunk=fractions.map(x=>x/fractions.at(-1));
 // Source subject 82_11 first real skeletal chart, measured normalized
 // Hips→LowerBack→Spine→Spine1→Neck1 arc. Hips/LowerBack are collocated:
 // hips keeps its own orientation; target spine/chest sample the torso.
 const sourceFractions=[0,.36759706,.73575849,1];
 const qs=Object.fromEntries([...torsoNames,...Object.values(targetArm)].map(n=>[n,restQ(n)]));
 const axes={};
 for(const s of sides)for(const [k,j]of [['Shoulder','UpperArm'],['UpperArm','LowerArm'],['LowerArm','Hand']]){
  const n='J_Bip_'+s+'_'+k,o='J_Bip_'+s+'_'+j;
  axes[n]=unit(subtract(pos(targetArm[o]),pos(targetArm[n])));
 }
 function floorUp(side,pitch){const r=profiles[side],x=clip(pitch/r.rad,r.from,r.to)-r.from,i=Math.floor(x),j=Math.min(r.table.length-1,i+1);return Math.max(0,mix(r.table[i][0],r.table[j][0],x-i));}
 let signal=null,lastPhase=0,lastWeight=0,turn=null,releaseElapsed=0,releaseWeight=0,hadOwner=false,turnAllowed=false,armLayout=0;
 function reset(){root.reset();signal=null;lastPhase=0;lastWeight=0;turn=null;releaseElapsed=0;releaseWeight=0;hadOwner=false;turnAllowed=false;armLayout=0;}
 function before(f,d,nav,dt,g){
   // Preload belongs to an active requested route, not ordinary idle facing.
   turnAllowed=!!d&&g&&Math.hypot(g[0]-f.rootPosition[0],g[2]-f.rootPosition[2])>.018;
   root.before(f,d,nav,dt,g);
 }
 function mirror(v){
   // Proper rotations are axial vectors under a left/right reflection.
   const a=v.slice(),tr=cols.torsoRotvecs.length*3;
   for(let i=0;i<tr;i+=3){a[i+1]=-a[i+1];a[i+2]=-a[i+2];}
   for(let k=0;k<3;k++){
     const i=tr+3*k,j=tr+3*(k+3);
     a.splice(i,3,-v[j],v[j+1],v[j+2]);a.splice(j,3,-v[i],v[i+1],v[i+2]);
   }
   const k=tr+cols.armDirections.length*3;
   a.splice(k,6,-v[k+3],v[k+4],v[k+5],-v[k],v[k+1],v[k+2]);a[a.length-1]*=-1;return a;
 }
 function after(raw,dt){
   const f=root.after(raw,dt),D=f.routeSupport,phase=D?.phase,F=f.footContacts;
   if(f.locomotion!=='ground'||f.activityPose?.seated>.01||f.tailSupport||f.activityPose?.read>.01||f.activityPose?.eat>.01||f.activityPose?.nap>.01){reset();return f;}
   let predicted=null,wanted=0,mode='release',swing=null,u=null;
   const p=D?.plannedSwing;
   if(D?.active&&phase==='travel'&&p?.phaseArc&&Number.isFinite(p.footPathProgress)){
     swing=p.side;u=clip(p.footPathProgress,0,1);
     // Hold the boundary until a real swing resumes; no phase oscillates
     // based on wall-clock, including a held or interrupted foot.
     lastPhase=(swing==='L'?0:Math.PI)+Math.PI*u;
     predicted=evalCoeff(prior.coef,sourceBasis(lastPhase));
     const normalized=Math.hypot(f.rootVelocity[0],f.rootVelocity[2])*scale/L/prior.steadyRootSpeedMedianLPerSec;
     const reach=p.phaseArc.stepLength*scale/L/prior.stepStrideMedianL;
     wanted=clip(Math.sqrt(Math.max(normalized,reach)),.36,1);mode='swing';turn=null;
   }else if(D?.active&&turnAllowed&&['load','turn'].includes(phase)&&Number.isFinite(D.heading)){
     const a=angle(D.heading,f.rootYaw);
     if(!turn||Math.abs(angle(D.heading,turn.heading))>.15)turn={heading:D.heading,sign:a<0?-1:1,start:Math.max(.12,Math.abs(a))};
     const progress=clip(1-Math.abs(a)/turn.start,0,1);
     predicted=evalCoeff(prior.turnCoef,[1,progress,progress**2,progress**3]);
     if(turn.sign<0)predicted=mirror(predicted);
     wanted=.86;mode='turn';
   }else if(D?.active&&phase==='travel'&&signal&&F.L.planted&&F.R.planted){
     predicted=signal;wanted=lastWeight;mode='load';
   }
   if(predicted){
     releaseElapsed=0;hadOwner=true;
     const alpha=-Math.expm1(-dt/(prior.steadySwingSecondsMedian*.10));
     signal=signal?signal.map((x,i)=>mix(x,predicted[i],alpha)):predicted.slice();
     lastWeight=mix(lastWeight,wanted,alpha);releaseWeight=lastWeight;
   }else{
     if(!hadOwner)return freeArms&&!mature?{...f,emptyHandLayout:1}:f;
     releaseElapsed+=dt;
     // Fixed finite release is derived from a true terminal capture.
     // Keep the last observed phase, taper its residual, never restart work.
     lastWeight=releaseWeight*(1-smooth(clip(releaseElapsed/(prior.stopTauSec*1.35),0,1)));
     if(lastWeight<1e-5){hadOwner=false;signal=null;lastWeight=0;armLayout=0;turn=null;return freeArms&&!mature?{...f,emptyHandLayout:1}:f;}
   }
   if(mature)armLayout=mode==='release'?Math.min(armLayout,1-smooth(clip(releaseElapsed/(prior.stopTauSec*1.35),0,1))):Math.min(1,armLayout+dt/.42);
   const w=lastWeight, qYaw=quatEuler(0,f.rootYaw,0),rs={},rotVec={},orientations={},kn={},foot={};
   let j=0;
   for(const n of cols.torsoRotvecs){
     rotVec[n]=signal.slice(j,j+3);rs[n]=qvec(rotVec[n]);j+=3;
   }
   if(mature){
     orientations.hips=quatMul(quatMul(qYaw,rs.J_Bip_C_Hips),qs.hips);
     // Interpolate real actor anatomical residuals at the *target* measured
     // trunk arc; no fictitious upperChest bone or fixed Q chest ratio.
     const sv=cols.torsoRotvecs.slice(1).map(n=>rotVec[n]);
     for(let t=1;t<torsoNames.length;t++){
       const u=normalizedTrunk[t],z=sourceFractions.findIndex(x=>x>=u);
       const n=torsoNames[t];
       const v=z<=0?sv[0]:sv[z-1].map((x,k)=>mix(x,sv[z][k],(u-sourceFractions[z-1])/(sourceFractions[z]-sourceFractions[z-1])));
       orientations[n]=quatMul(quatMul(qYaw,qvec(v)),qs[n]);
     }
   }else for(const n of cols.torsoRotvecs)orientations[n]=quatMul(quatMul(qYaw,rs[n]),qs[n]);
   const torso=quatMul(qYaw,rs.J_Bip_C_UpperChest),armSignal={},armReach={};
   for(const n of cols.armDirections){
     const direction=unit(signal.slice(j,j+3));const d=rotationBetween(unit(prior.neutralArmDirections[n]),direction);j+=3;
     if(mature){const side=n.includes('_L_')?'L':'R';if(n.endsWith('UpperArm'))(armReach[side]??={}).upper=direction;if(n.endsWith('LowerArm'))(armReach[side]??={}).lower=direction;}
     const actual=targetArm[n];
     orientations[actual]=quatMul(directInWorld(torso,d,axes[n]),quatMul(torso,qs[actual]));
     if(n.endsWith('LowerArm')){const hand=targetArm[n.replace('LowerArm','Hand')];orientations[hand]=quatMul(directInWorld(torso,d,axes[n]),quatMul(torso,qs[hand]));}
     if(n.endsWith('UpperArm')){
       const side=n.includes('_L_')?'L':'R';const a=axes[n],b=rotateVector(d,a);
       // Existing wrist IK gets source excursion if explicit optional
       // free-arm layout owns the hands. Shoulder remains actual source Q.
       // M retains folded/prop-aware actual wrist IK: measured arm
       // direction is a residual input to that solver, not an override of
       // the authored clasp or hand attachments. Existing solver owns limits.
       const pitch=Math.atan2(b[2],-b[1])-Math.atan2(a[2],-a[1]),ya=Math.atan2(b[0],-b[1])-Math.atan2(a[0],-a[1]);
       // At zero arm layout the exact underlying owner must already be
       // visible. In particular a pending read has begun to set its ordinary
       // clasp channels while the real feet are still finishing the route.
       // The source may not suppress those channels to zero until retirement.
       const armWeight=mature?smooth(armLayout):1;
       const pk='armPitch'+side,yk='shoulderYaw'+side;
       const sourcePitch=(mature?pitch:clip(pitch,-.34,.34))*w;
       const sourceYaw=(mature?ya:clip(ya,-.17,.17))*w;
       armSignal[pk]=mature?mix(f[pk],sourcePitch,armWeight):sourcePitch;
       armSignal[yk]=mature?mix(f[yk],sourceYaw,armWeight):sourceYaw;
     }
   }
   for(const s of sides){kn[s]=rotateVector(qYaw,unit(signal.slice(j,j+3)));j+=3;}
   for(const s of sides){
     const active=mode==='swing'&&s===swing&&!F[s].planted;
     let pitch=active?(mature?phaseArc(u,p.phaseArc).pitch:clip(phaseArc(u,p.phaseArc).pitch,-.24,.27))*w:0;
     // The source subject has a slender shoe. This authored Q has a broad
     // rounded toe box. Limit imported pitch by actual shoe displacement
     // and planned clearance, not by a fixed standing heel rocker.
     if(active){
       const h=Math.max(0,F[s].y*scale),clear=.45*h;
       if(mature){
         // Physical angular excursion limited by this shoe's actual
         // measured length and clearance, including the lifting heel.
         const r=profiles[s],limit=Math.asin(clip(.55*h/Math.max(.001,r.length),0,.98));
         pitch=clip(pitch,Math.max(r.from*r.rad,-limit),Math.min(r.to*r.rad,limit));
       }else pitch*=clip(h/Math.max(.001,.35*p.phaseArc.lift*scale),0,1);
       let lo=0,hi=1;
       if(floorUp(s,pitch)>clear){for(let k=0;k<12;k++){const z=(lo+hi)/2;if(floorUp(s,pitch*z)<=clear)lo=z;else hi=z;}pitch*=lo;}
     }
     foot[s]={pitch,up:active?floorUp(s,pitch):0,admitted:active};
   }
   // Captured lateral residual follows the actual support side, in meters;
   // never double-apply the support-root's local lateral or move the window.
   const lateralLimit=mature?.85*cal.half*scale:L*.12;
   const learnedLat=clip(signal[j+1]*L,mature?-lateralLimit:-L*.10,mature?lateralLimit:L*.10);
   const liveLat=clip((f.stanceTransfer??f.groundedGait?.lateral??0)*scale,-lateralLimit,lateralLimit);
   // Use actual support transfer as center, add only a centered learned
   // oscillation. No replayed source root translation.
   const lateral=clip(liveLat+.55*(learnedLat-prior.coef[0].at(-1)*L)*w,-lateralLimit,lateralLimit);
   const payload={form,weight:w,mode,phase:lastPhase,side:swing,u,orientations,...(mature?{armReach,armLayout}:{}),hipResidual:rs.J_Bip_C_Hips,hipDelta:quatMul(qYaw,qvec(signal.slice(0,3).map(v=>v*w))),pelvisY:clip(signal[j]*L,-L*.16,L*.032),lateral,knees:kn,feet:foot};
   if(freeArms||mature){
     for(const n of cols.armDirections)if(n.endsWith('UpperArm')||n.endsWith('LowerArm'))delete orientations[targetArm[n]];
     for(const side of sides)delete orientations[targetArm['J_Bip_'+side+'_Hand']];
     return {...f,...(mature?{}:{emptyHandLayout:1}),...armSignal,phaseMotion:payload};
   }
   return {...f,phaseMotion:payload};
 }
 function directInWorld(t,d,a){return rotationBetween(rotateVector(t,a),rotateVector(t,rotateVector(d,a)));}
 return {before,after,reset,binding:{form,torsoNames,normalizedTrunk,targetArm,calibratedLegs:cal.legs}};
}
