/* Grounded gait overlay: real existing contacts, no independent phase oscillator.
 * Units: lateral logical metres; compression fraction of actual rig leg length.
 * Only one owner calls update per body tick. Pure rig evaluation consumes state.
 */
const clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
const smooth=x=>{const t=clamp(x,0,1);return t*t*(3-2*t)};
const finite=x=>Number.isFinite(x)?x:0;
export function createGroundedGait(){
  let lateral=0,compression=0,twist=0,leftArm=0,rightArm=0;
  let prevSpeed=0,previous=null;
  const reset=()=>{lateral=compression=twist=leftArm=rightArm=prevSpeed=0;previous=null;};
  function step(pose,dt,context){
    const foot=pose.footContacts,root=pose.rootPosition,a=pose.activityPose;
    if(!context.grounded||pose.locomotion!=='ground'||!foot?.L||!foot?.R||!root||
      (a?.seated??0)>.001||(a?.read??0)>.001||(a?.eat??0)>.001||(a?.nap??0)>.001||
      pose.tailSupport||!(foot.L.planted||foot.R.planted)||dt>.10){reset();return pose;}
    const yaw=pose.rootYaw,c=Math.cos(yaw),s=Math.sin(yaw),v=pose.rootVelocity;
    const speed=Math.hypot(v[0],v[2]),requested=Math.max(0,finite(context.requestedSpeed));
    const local=side=>{const f=foot[side],dx=f.x-root[0],dz=f.z-root[2];return {x:c*dx-s*dz,z:s*dx+c*dz,y:f.y};};
    const L=local('L'),R=local('R');
    const walking=smooth(Math.max(speed,requested)/.25);
    let support=foot.L.planted&&!foot.R.planted?'L':foot.R.planted&&!foot.L.planted?'R':null;
    if(!support&&speed<.055&&requested>.065){
      // Predict the first release from measured current feet and short target
      // advance. The opposite planted foot receives the small anticipatory shift.
      const dx=finite(pose.navigation?.rootVelX)*.14,dz=finite(pose.navigation?.rootVelZ)*.14;
      const w=pose.footReferenceHalfWidth??.062;
      const dL=Math.hypot(foot.L.x-(root[0]+dx-w*c),foot.L.z-(root[2]+dz+w*s));
      const dR=Math.hypot(foot.R.x-(root[0]+dx+w*c),foot.R.z-(root[2]+dz-w*s));
      support=dL>dR?'R':'L';
    }
    // Load from stance/swing, measured swing height and actual knee flexion.
    // Double support fades to neutral; no cyclic force during standing.
    const transferred=support?(support==='L'?L:R):null;
    const swing=support?(support==='L'?R:L):null;
    const release=(support&&previous&&previous!==support)?1:0;
    const knee=support?Math.max(0,finite(pose['kneeBend'+support])):0;
    const decel=smooth(Math.max(0,prevSpeed-speed)/Math.max(dt,.001)/1.7);
    const lateralTarget=transferred?clamp(transferred.x*.22,-.018,.018)*walking:0;
    // Small vertical compression under load, maximum at contact transfer and
    // braking; restores near midstance. Leg IK still enforces actual reach.
    const contactCompression=support?clamp(.008+.016*knee+.005*release-.18*Math.max(0,swing.y),0,.028):.014;
    const compressionTarget=-(contactCompression+.008*decel)*walking*(1-.75*smooth(finite(context.turnRate)/.85));
    const foreAft=clamp((L.z-R.z)/.18,-1,1)*walking;
    // Counter-rotation proportional to measured opposed stride positions,
    // not a second sinusoidal phase. Preserve head world aiming approximately
    // by applying inverse yaw at neck/head.
    const twistTarget=-.062*foreAft;
    const leftTarget=clamp(.10*L.z/.12,-.09,.09)*walking;
    const rightTarget=clamp(.10*R.z/.12,-.09,.09)*walking;
    const approach=(old,x,t)=>old+(x-old)*-Math.expm1(-dt/t);
    lateral=approach(lateral,lateralTarget,.095);
    compression=approach(compression,compressionTarget,.075);
    twist=approach(twist,twistTarget,.105);
    leftArm=approach(leftArm,leftTarget,.12);
    rightArm=approach(rightArm,rightTarget,.12);
    prevSpeed=speed;previous=support;
    if(speed<.004&&requested<.004&&Math.max(Math.abs(lateral),Math.abs(compression),Math.abs(twist),Math.abs(leftArm),Math.abs(rightArm))<.0001){reset();return pose;}
    return {...pose,groundedGait:{lateral,compression,support,twist,leftArm,rightArm},
      chestYaw:pose.chestYaw+twist,headYaw:pose.headYaw-twist,
      armPitchL:pose.armPitchL+leftArm,armPitchR:pose.armPitchR+rightArm};
  }
  return {step,reset};
}
