// One response to a verified sided face-contact bout. The motion engine owns
// this transient phrase; existing touch events, gaze and springs remain owners
// of their original signals. No input, chat, or independent render clock.
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const smooth=x=>{x=clamp(x,0,1);return x*x*(3-2*x);};
const standing=(f,h)=>!h&&f.locomotion==='ground'&&f.footContacts?.L?.planted&&f.footContacts?.R?.planted&&
  Math.hypot(...(f.rootVelocity??[Infinity]))<.008&&Math.abs(f.navigation?.yawRate??0)<.04&&
  !f.routeSupport?.active&&!f.tailSupport&&!f.toyReach&&!f.ownedForearmSupport&&!f.ownedForearmEgress&&
  !f.phaseMotion&&!f.strideProgression&&!f.floorSquatReview&&!f.tactile?.foot&&
  ['read','eat','nap','seated','bite'].every(k=>(f.activityPose?.[k]??0)<.001);
export function createCheekPhrase(){
 let sides=new Set(),acquire=null,epoch=null,active=null,pending=null,age=Infinity,spent=false,lastSide=null,confirmed=0;
 // The world owner already admits this broad touch at most once every 2 s.
 // Keep a continuous 3.4 s recall interval after an accepted event. OS events
 // and provisional/rejected taps never enter the episode. A different actual
 // contact breaks the sequence; holding one hand up cannot start a second one.
 const acceptedGap=3.4;
 function forget(){epoch=pending=lastSide=null;age=Infinity;spent=false;confirmed=0;}
 const reset=()=>{active=null;forget();};
 function enable(v,policy){sides=new Set(Array.isArray(v)?v.filter(x=>x==='L'||x==='R'):[]);acquire=typeof policy==='function'?policy:null;reset();}
 // Only a confirmed real non-provisional contact can call offer. A single
 // tap keeps the fast existing reflex. A continuing rub or accumulated
 // guarded taps may recruit one otherwise unowned near-side arm.
 function offer(e,fidget){
  if(!acquire||!sides.size||e.gesture==='hover')return;
  if(!sides.has(e.side)||e.region!=='face'||!['tap','rub'].includes(e.gesture)){
    forget();return;
  }
  const permit=acquire();
  if(!permit?.valid()){forget();return;}
  if(epoch!==permit){forget();epoch=permit;}
  const recurring=lastSide===e.side&&age<=acceptedGap;
  if(!recurring){confirmed=0;if(!active)spent=false;}
  lastSide=e.side;age=0;confirmed=Math.min(4,confirmed+1);
  if(active||spent)return;
  const contact=Object.freeze({region:'face',side:e.side,gesture:e.gesture,count:confirmed,
    guarded:fidget>.075,continued:e.continuation===true,dwellMs:clamp(Number(e.dwellMs)||0,0,1500)});
  if(permit.decide(contact)==='near_face'&&permit.valid())pending={side:e.side,permit};
 }
 function cancel(){pending=null;spent=true;if(active&&active.phase!=='return'){active={...active,phase:'return',t:0,from:active.weight,release:.66};}}
 function apply(f,dt,held=false,activityOwner=false,eyesOwned=false){
  if(!sides.size||!(dt>0&&Number.isFinite(dt)))return f;
  age+=dt;
  if(pending&&!pending.permit.valid())forget();
  if(active&&!active.permit.valid())cancel(); // withdraw the acquired arm smoothly; no new gesture
  if(pending){if(!activityOwner&&standing(f,held))active={...pending,phase:'notice',t:0,weight:0,from:0,release:.76};spent=true;pending=null;}
  if(!active)return f;
  if(!standing(f,held))cancel();
  const a=active,canStand=standing(f,held);a.t+=dt;
  switch(a.phase){
   case 'notice': if(a.t>=.20){a.phase='approach';a.t=0;} break;
   case 'approach':a.weight=smooth(a.t/.86);if(a.t>=.86){a.phase='hold';a.t=0;a.weight=1;}break;
   case 'hold':a.weight=1;if(a.t>=.36&&(age>.5||a.t>=.66)){a.phase='return';a.t=0;a.from=1;}break;
   case 'return':a.weight=a.from*(1-smooth(a.t/a.release));if(a.t>=a.release){active=null;return f;}break;
  }
  const s=a.side==='L'?-1:1, w=a.weight;
  // A small anticipatory load in the stationary support chart, followed by
  // chest and shoulder response. Head/eye attention keeps its original touch
  // target and spring ownership; no autonomous ear/hair oscillator.
  const notice=a.phase==='notice'?smooth(a.t/.20):a.phase==='approach'?1-w:0;
  if(canStand){f.chestYaw=clamp((f.chestYaw??0)-s*.06*w,-.52,.52);
    f.chestPitch=clamp((f.chestPitch??0)-.025*w,-.46,.46);
    f.headYaw=clamp((f.headYaw??0)+s*(.043*notice-.038*w),-.87,.87);
    f.headRoll=clamp((f.headRoll??0)+s*.048*w,-.42,.42);
    if(!eyesOwned&&f.gaze&&f.blendShapes){const yaw=clamp(f.gaze.yaw+s*(.13*notice+.055*w),-.55,.55);f.gaze={...f.gaze,yaw};f.blendShapes={...f.blendShapes,eyeYaw:yaw/.55};}}
  f.cheekPhrase={side:a.side,phase:a.phase,policy:a.permit.id,policyGeneration:a.permit.grant.generation,weight:w,lateral:canStand?-s*.006*(w+.25*notice):0};
  return f;
 }
 return {enable,reset,offer,cancel,apply,needsFrame:()=>!!(pending||active),blocksActivity:()=>!!active};
}
