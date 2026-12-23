export const DT=1/60;
export const stages=[
 {name:'idle',n:240,enter:e=>{e.relocate([0,0,0]);e.setIntent({prompt:'idle',spatialTarget:[0,0,0],mood:'calm',urgency:.3});}},
 {name:'walk-forward',n:150,enter:e=>e.setIntent({prompt:'walk',spatialTarget:[1.25,0,.35],mood:'calm',urgency:.4})},
 {name:'walk-reversal',n:180,enter:e=>e.setIntent({prompt:'walk',spatialTarget:[-1.3,0,.1],mood:'calm',urgency:.4})},
 {name:'brake-and-settle',n:300,enter:e=>e.setIntent({prompt:'idle',spatialTarget:e.getState().frame.rootPosition.slice(),mood:'calm',urgency:.3})},
 {name:'read-settle',n:240,enter:e=>e.setIntent({prompt:'read',spatialTarget:e.getState().target.slice(),mood:'calm',urgency:.3})},
 {name:'read-gaze',n:90,enter:e=>{const [x,y,z]=e.getState().target;e.setGazeTarget([x+.8,y+.8,z+.8]);}},
 {name:'read-resume',n:180,enter:e=>e.setGazeTarget(null)},
];
const norm=x=>Math.hypot(...x);
const dist=(x,y)=>norm(x.map((a,i)=>a-y[i]));
export function check(cond,msg){if(!cond)throw Error(msg);}
export function validate(engine,frame,rig,contract,prev) {
 check(engine.metadata.arch==='phase_film_resmlp','body architecture');
 check(engine.metadata.navigation.source==='neural'&&frame.navigation?.source==='neural','neural navigation');
 check(rig.rigId==='aqua_chibi_v1','canonical Q rig');
 check(Object.keys(rig.boneQuats).length===41 && Object.keys(rig.blendShapes).length===56,'41 bones/56 shapes');
 for(const quat of Object.values(rig.boneQuats)) check(quat.length===4&&quat.every(Number.isFinite)&&Math.abs(norm(quat)-1)<1e-8,'finite unit bone quaternion');
 check(Object.values(rig.blendShapes).every(v=>Number.isFinite(v)&&v>=0&&v<=1),'bounded morph weights');
 check(frame.rootPosition.every(Number.isFinite)&&frame.rootVelocity.every(Number.isFinite),'finite locomotion');
 check(contract.rootPosition.every(Number.isFinite)&&contract.rootVelocity.every(Number.isFinite),'finite contract');
 if(prev&&frame.locomotion==='ground'){
  check(dist(frame.rootPosition,prev.rootPosition)<.025,'root discontinuity');
  for(const side of ['L','R']) if(prev.footContacts[side].planted&&frame.footContacts[side].planted) {
    const a=prev.footContacts[side],b=frame.footContacts[side];check(Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)<1e-10,'planted foot sliding');
  }
 }
}
export function snap(f,e) {
 return {root:f.rootPosition,velocity:f.rootVelocity,target:e.getState().target,yaw:f.rootYaw,headYaw:f.headYaw,
   gaze:f.gaze,activityPose:f.activityPose,tailAngles:f.tailAngles,locomotion:f.locomotion,
   feet:f.footContacts,navSource:f.navigation?.source};
}
export function outcomes(records) {
 const f=Object.fromEntries(records.map(r=>[r.name,r.last]));
 const before=f.idle, forward=f['walk-forward'], rev=f['walk-reversal'], stop=f['brake-and-settle'], reading=f['read-settle'], gaze=f['read-gaze'], resume=f['read-resume'];
 const values={
  idleDisplacementM:dist(before.root,[0,0,0]),forwardDisplacementM:forward.root[0]-before.root[0],
  reverseDisplacementM:rev.root[0]-forward.root[0],forwardEndSpeedMps:norm(forward.velocity),reverseEndSpeedMps:norm(rev.velocity),
  stopErrorM:dist(stop.root,stop.target),stopSpeedMps:norm(stop.velocity),readingBlend:reading.activityPose.read,
  gazeReadBlend:gaze.activityPose.read,gazeShiftRad:(gaze.headYaw+gaze.gaze.yaw)-(reading.headYaw+reading.gaze.yaw),
  resumedReadBlend:resume.activityPose.read,resumedGazePitchRad:resume.gaze.pitch,resumedHorizontalGazeRad:resume.headYaw+resume.gaze.yaw,
  readRootDriftM:dist(reading.root,resume.root)
 };
 for(const [key,ok] of Object.entries({
  quiet:values.idleDisplacementM<.01,forward:values.forwardDisplacementM>.25,reverse:values.reverseDisplacementM<-.20,
  movingBeforeStop:values.reverseEndSpeedMps>.02,halt:values.stopErrorM<.012&&values.stopSpeedMps<.02,
  read:values.readingBlend>.95&&values.gazeReadBlend>.95&&values.resumedReadBlend>.95,
  directLook:values.gazeShiftRad>.25,resume:values.resumedGazePitchRad>.15&&Math.abs(values.resumedHorizontalGazeRad)<.10&&values.readRootDriftM<.01
 })) check(ok,'behavior '+key+': '+JSON.stringify(values));
 return values;
}
