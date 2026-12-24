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
export function createPhasePrior(asset,cal,profiles,prior,{freeArms=false,onStep}={}){
 const root=createPriorRoot(cal,{form:'chibi',soleLength:profiles.L.length,prior,onStep});
 if(!root)throw Error('no physical stride calibration');
 const L=Math.min(cal.legs.L.length,cal.legs.R.length),scale=cal.scale;
 const restPose={rootPosition:[0,0,0],rootYaw:0,footContacts:{L:{planted:true,x:-cal.half,y:0,z:0},R:{planted:true,x:cal.half,y:0,z:0}},activityPose:{seated:0},locomotion:'ground'};
 const W0=fk(asset.nodes,restPose),byName=new Map(asset.nodes.map(n=>[n.name,n.i])),pos=n=>Array.from(W0[byName.get(n)].slice(12,15)),restQ=n=>bindRotation(W0[byName.get(n)]).q;
 const qs=Object.fromEntries([...prior.targetColumns.torsoRotvecs,...prior.targetColumns.armDirections,...sides.map(s=>'J_Bip_'+s+'_Hand')].map(n=>[n,restQ(n)]));
 const axes={};for(const s of sides)for(const [k,j]of [['Shoulder','UpperArm'],['UpperArm','LowerArm'],['LowerArm','Hand']]){
  const n='J_Bip_'+s+'_'+k,o='J_Bip_'+s+'_'+j;axes[n]=unit(subtract(pos(o),pos(n)));
 }
 function floorUp(side,pitch){const r=profiles[side],x=clip(pitch/r.rad,r.from,r.to)-r.from,i=Math.floor(x),j=Math.min(r.table.length-1,i+1);return Math.max(0,mix(r.table[i][0],r.table[j][0],x-i));}
 const cols=prior.targetColumns;
 let signal=null,lastPhase=0,lastWeight=0,turn=null,releaseElapsed=0,releaseWeight=0,hadOwner=false,turnAllowed=false;
 function reset(){root.reset();signal=null;lastPhase=0;lastWeight=0;turn=null;releaseElapsed=0;releaseWeight=0;hadOwner=false;turnAllowed=false;}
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
     if(!hadOwner)return freeArms?{...f,emptyHandLayout:1}:f;
     releaseElapsed+=dt;
     // Fixed finite release is derived from a true terminal capture.
     // Keep the last observed phase, taper its residual, never restart work.
     lastWeight=releaseWeight*(1-smooth(clip(releaseElapsed/(prior.stopTauSec*1.35),0,1)));
     if(lastWeight<1e-5){hadOwner=false;signal=null;lastWeight=0;turn=null;return freeArms?{...f,emptyHandLayout:1}:f;}
   }
   const w=lastWeight, qYaw=quatEuler(0,f.rootYaw,0),rs={},orientations={},kn={},foot={};
   let j=0;
   for(const n of cols.torsoRotvecs){
     rs[n]=qvec(signal.slice(j,j+3));j+=3;orientations[n]=quatMul(quatMul(qYaw,rs[n]),qs[n]);
   }
   const torso=quatMul(qYaw,rs.J_Bip_C_UpperChest),armSignal={};
   for(const n of cols.armDirections){
     const d=rotationBetween(unit(prior.neutralArmDirections[n]),unit(signal.slice(j,j+3)));j+=3;
     orientations[n]=quatMul(directInWorld(torso,d,axes[n]),quatMul(torso,qs[n]));
     if(n.endsWith('LowerArm')){const hand=n.replace('LowerArm','Hand');orientations[hand]=quatMul(directInWorld(torso,d,axes[n]),quatMul(torso,qs[hand]));}
     if(n.endsWith('UpperArm')){
       const side=n.includes('_L_')?'L':'R';const a=axes[n],b=rotateVector(d,a);
       // Existing wrist IK gets source excursion if explicit optional
       // free-arm layout owns the hands. Shoulder remains actual source Q.
       armSignal['armPitch'+side]=clip(Math.atan2(b[2],-b[1])-Math.atan2(a[2],-a[1]),-.34,.34)*w;
       armSignal['shoulderYaw'+side]=clip(Math.atan2(b[0],-b[1])-Math.atan2(a[0],-a[1]),-.17,.17)*w;
     }
   }
   for(const s of sides){kn[s]=rotateVector(qYaw,unit(signal.slice(j,j+3)));j+=3;}
   for(const s of sides){
     const active=mode==='swing'&&s===swing&&!F[s].planted;
     let pitch=active?clip(phaseArc(u,p.phaseArc).pitch,-.24,.27)*w:0;
     // The source subject has a slender shoe. This authored Q has a broad
     // rounded toe box. Limit imported pitch by actual shoe displacement
     // and planned clearance, not by a fixed standing heel rocker.
     if(active){
       const h=Math.max(0,F[s].y*scale),clear=.45*h;
       pitch*=clip(h/Math.max(.001,.35*p.phaseArc.lift*scale),0,1);
       let lo=0,hi=1;
       if(floorUp(s,pitch)>clear){for(let k=0;k<12;k++){const z=(lo+hi)/2;if(floorUp(s,pitch*z)<=clear)lo=z;else hi=z;}pitch*=lo;}
     }
     foot[s]={pitch,up:active?floorUp(s,pitch):0,admitted:active};
   }
   // Captured lateral residual follows the actual support side, in meters;
   // never double-apply the support-root's local lateral or move the window.
   const learnedLat=clip(signal[j+1]*L,-L*.10,L*.10);
   const liveLat=clip((f.stanceTransfer??f.groundedGait?.lateral??0)*scale,-L*.12,L*.12);
   // Use actual support transfer as center, add only a centered learned
   // oscillation. No replayed source root translation.
   const lateral=clip(liveLat+.55*(learnedLat-prior.coef[0].at(-1)*L)*w,-L*.12,L*.12);
   const payload={form:'chibi',weight:w,mode,phase:lastPhase,side:swing,u,orientations,hipResidual:rs.J_Bip_C_Hips,hipDelta:quatMul(qYaw,qvec(signal.slice(0,3).map(v=>v*w))),pelvisY:clip(signal[j]*L,-L*.16,L*.032),lateral,knees:kn,feet:foot};
   if(freeArms){
     for(const n of Object.keys(orientations))if(/_(UpperArm|LowerArm|Hand)$/.test(n))delete orientations[n];
     return {...f,emptyHandLayout:1,...armSignal,phaseMotion:payload};
   }
   return {...f,phaseMotion:payload};
 }
 function directInWorld(t,d,a){return rotationBetween(rotateVector(t,a),rotateVector(t,rotateVector(d,a)));}
 return {before,after,reset};
}
