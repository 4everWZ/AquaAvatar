// A single quiet-Q response to an admitted no-button skin rub. The existing
// recognizer owns continuity/cooldown, native permission owns admission,
// embodied touch owns stimulation. No synthetic contact/relationship receipt.
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const smooth=v=>{v=clamp(v,0,1);return v*v*(3-2*v);};
const friendly=new Set(['calm','curious','cheerful','playful','happy','satisfied']);
const ground=f=>f.locomotion==='ground'&&!f.tactile?.foot&&!f.tailSupport&&!f.routeSupport?.active&&!f.phaseMotion&&!f.strideProgression&&!f.floorSquatReview&&!f.matureFloorRest&&!f.toyReach&&!f.ownedForearmSupport&&!f.ownedForearmEgress&&
  f.footContacts?.L?.planted&&f.footContacts?.R?.planted&&Math.hypot(...(f.rootVelocity??[Infinity]))<.008&&Math.abs(f.navigation?.yawRate??0)<.04;
const available=f=>ground(f)&&['read','eat','nap','seated','bite'].every(k=>(f.activityPose?.[k]??0)<.001);
export function createQAffection(){
 let pending=null,active=null,acquire=null;
 const reset=()=>{pending=active=null;};
 function enable(enabled,policy){reset();acquire=enabled===true&&typeof policy==='function'?policy:null;}
 function cancel(){
   pending=null;
   if(active&&active.phase!=='return'){active={...active,phase:'return',t:0,from:active.weight,returnSeconds:.48};}
 }
 function offer(e,fidget){
   const valid=e.source==='passive-skin'&&e.posture==='idle'&&['crown','hair'].includes(e.region)&&[null,'L','R'].includes(e.side)&&e.gesture==='rub';
   if(active&&(!valid||e.region!==active.region||e.side!==active.side||fidget>.35||!friendly.has(e.mood)||e.tempo>.72))cancel();
   if(pending&&(!valid||e.region!==pending.region||e.side!==pending.side))pending=null;
   if(active||pending||!valid||!acquire||e.continuation===true)return;
   const permit=acquire();
   if(!permit?.valid())return;
   const contact=Object.freeze({region:e.region,side:e.side,gesture:e.gesture,continued:e.continuation===true,
     dwellMs:clamp(Number(e.dwellMs)||0,0,1500),tempo:Number.isFinite(e.tempo)?clamp(e.tempo,0,1):null,
     mood:friendly.has(e.mood)?e.mood:null,guarded:fidget>.20});
   if(permit.decide(contact)==='lean_in'&&permit.valid())pending={side:e.side,region:e.region,permit};
 }
 function apply(f,dt,held=false,activityOwner=false,eyesOwned=false){
   if(!(dt>0&&Number.isFinite(dt)))return f;
   if(pending){if(pending.permit.valid()&&!held&&!activityOwner&&!eyesOwned&&available(f))active={...pending,phase:'lean',t:0,weight:0,from:0,returnSeconds:.67};pending=null;}
   if(!active)return f;
   const stand=!held&&!activityOwner&&!eyesOwned&&available(f);
   if(!stand||!active.permit.valid())cancel();
   const b=active;b.t+=dt;
   if(b.phase==='lean'){
     b.weight=smooth(b.t/.62);
     if(b.t>=.62){b.phase='rest';b.t=0;b.weight=1;}
   }else if(b.phase==='rest'){
     b.weight=1;
     if(b.t>=.24){b.phase='return';b.t=0;b.from=1;}
   }else{
     b.weight=b.from*(1-smooth(b.t/b.returnSeconds));
     if(b.t>=b.returnSeconds){active=null;return f;}
   }
   const side=b.side==='L'?-1:b.side==='R'?1:0,w=b.weight;
   // The source observation is a lean towards a known side and a softer
   // closed-eye pause, not a replayed centre translation. For a centred
   // crown touch no direction is fabricated. Foot contacts don't change;
   // the existing stance chart accepts this small pelvis load only while safe.
   const add=(k,d,l)=>{f[k]=clamp((f[k]??0)+d,-l,l);};
   if(ground(f)&&!held&&!eyesOwned&&(f.activityPose?.nap??0)<.01){
     // On a new reading intent, return the head locally without lending
     // the trunk or pelvis. The held-object owner never waits on this phrase.
     add('headRoll',-side*.20*w,.42);
     add('headYaw',side*.065*w,.87);
     add('headPitch',(side?.085:.145)*w,.56);
     if(!activityOwner&&available(f)&&f.blendShapes){
       f.blendShapes={...f.blendShapes,blink:Math.max(f.blendShapes.blink??0,.68*w),Eye_Happy_Arc:Math.max(f.blendShapes.Eye_Happy_Arc??0,.25*w)};
     }
   }
   if(stand){add('chestYaw',side*.065*w,.52);add('chestPitch',.055*w,.46);}
   f.qAffection={side:b.side,region:b.region,phase:b.phase,policy:b.permit.id,policyGeneration:b.permit.grant.generation,weight:w,lateral:stand?side*.006*w:0};
   return f;
 }
 return {offer,apply,reset,cancel,enable,needsFrame:()=>!!(pending||active)};
}
