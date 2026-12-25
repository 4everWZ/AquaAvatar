// Shared vocabulary for an activity's *requested* presentation. The companion owns
// the activity and inventory; the body and renderer separately observe contact/draw.
const handObject = Object.freeze({read:'book',eat:'snack'});
export const ACTIVITY_SURFACES=Object.freeze(['idle','sit','nap','read','eat','walk']);
export const EMPTY_ACTIVITY=Object.freeze({revision:0,modelEpoch:0,activity:'idle',support:'feet',motor:'idle',object:null,readingPhase:null,provider:null,generation:0,status:'unavailable'});

export function activityContext(life,host){
  const revision=life?.revision, modelEpoch=host?.modelEpoch;
  if(!Number.isSafeInteger(revision)||revision<1||!Number.isSafeInteger(modelEpoch)||modelEpoch<0)return null;
  const activity=life.display_posture||life.posture;
  if(!ACTIVITY_SURFACES.includes(activity))return null;
  return Object.freeze({revision,modelEpoch,activity,book:life.book==='hand'?'hand':'unconfirmed',
    readingPhase:life.reading?.phase??null,blocked:!!host.blocked,route:!!life.motion,toy:!!life.toys,floor:host.floor===true});
}

export function safeActivity(ctx,status='unavailable'){
  return Object.freeze({...EMPTY_ACTIVITY,revision:ctx.revision,modelEpoch:ctx.modelEpoch,activity:ctx.activity,readingPhase:ctx.readingPhase,status});
}

// A strategy may simplify its own performance, never grant a new floor, object,
// movement or task. An actual hand/ground contact is not part of this decision.
export function admitActivityPlan(ctx,requested,provider,generation){
  if(!requested||typeof requested!=='object'||Array.isArray(requested))return null;
  const {support,motor,object}=requested;
  if(!['feet','floor'].includes(support)||!['idle','eat','read','walk'].includes(motor))return null;
  if(![null,'book','snack'].includes(object)||(object!==null&&object!==handObject[ctx.activity]))return null;
  if(motor!=='idle'&&motor!==ctx.activity)return null;
  if(support==='floor'&&(!ctx.floor||!['sit','nap'].includes(ctx.activity)||ctx.route||ctx.toy||motor!=='idle'))return null;
  if(object!==null&&(support!=='feet'||motor!==ctx.activity||ctx.route||ctx.toy))return null;
  return Object.freeze({revision:ctx.revision,modelEpoch:ctx.modelEpoch,activity:ctx.activity,support,motor,object,readingPhase:ctx.readingPhase,
    provider,generation,status:'selected'});
}

const NO_OBJECT=Object.freeze({read:0,eat:0});
export function presentedHandActivity(weights,plan){
  // Standalone art/rig viewers explicitly render their own authored pose; the
  // desktop renderer always sets a plan, including a closed initial/fallback plan.
  if(!plan)return weights??NO_OBJECT;
  if(plan.object==='book')return !weights||weights.eat>0?{read:weights?.read??0,eat:0}:weights;
  if(plan.object==='snack')return !weights||weights.read>0?{read:0,eat:weights?.eat??0}:weights;
  return NO_OBJECT;
}
