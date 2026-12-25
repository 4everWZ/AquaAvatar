export const WALKING_PROFILE='r18-flow-ground-walk';
export const CONTACT_PHASE_PROFILE='r18-contact-phase';
export const ROUNDED_CONTACT_PHASE_PROFILE='r18-contact-phase-mature-rounded';
export const HEEL_CONTACT_PHASE_PROFILE='r18-contact-phase-mature-heel-support';
import {MATURE_ROUNDED_RIG_SHA,MATURE_HEEL_SUPPORT_RIG_SHA,rigProfile,profileRig,matchedRig,hasRigFeature} from '../../../packages/aqua-avatar-runtime/src/rig_sources.mjs';
export const MATURE_ROUNDED_SHA=MATURE_ROUNDED_RIG_SHA;
export const MATURE_HEEL_SUPPORT_SHA=MATURE_HEEL_SUPPORT_RIG_SHA;
const profileKnown=p=>rigProfile(p)!==null;
export const isMatureRoundedFamilyProfile=p=>hasRigFeature(profileRig(p,'mature'),'authoredTail');
export const WALKING_MODELS=Object.freeze(Object.fromEntries(['chibi','mature'].map(f=>[f,profileRig(WALKING_PROFILE,f).sha256])));
export function walkingModelDigest(profile,form){return profileRig(profile,form)?.sha256??null;}
export function selectWalking(status){
  const review=status?.groundWalkCheck;
  // The observer can never select a motion variant. Only the ordinary,
  // already certified package capability selects support/footfall per form.
  const profile=status?.walkingProfile,descriptor=rigProfile(profile);
  const ordinary=profileKnown(profile)&&(!review||review.mode==='package');
  const trial=review?.mode==='package'?null:review;
  const qCruiseMode=trial?.form==='chibi'&&['qslow','qstride'].includes(trial.mode)?trial.mode:undefined;
  const support=ordinary||trial?.mode==='support'||(trial?.mode==='footfall'&&trial.form==='mature')||qCruiseMode!==undefined;
  // Native sets ordinaryBodyPackage only inside the admitted package/profile and its exact normal quality/rate arguments.
  const ordinaryVisits=ordinary&&!review&&descriptor?.visits===true&&
    status?.ordinaryBodyPackage===true&&status?.ownDeskCandidate===true&&status?.verifying===false;
  return Object.freeze({ordinary,ordinaryVisits,support,qCruiseMode,body:trial?.mode==='body',profile:ordinary?profile:null,
    modelDigest:form=>ordinary?walkingModelDigest(profile,form):null,
    contactPhase:form=>ordinary&&descriptor.step==='contact-phase'&&hasRigFeature(profileRig(profile,form),'ground'),
    footfall:form=>ordinary?hasRigFeature(profileRig(profile,form),'footfall'):trial?.mode==='footfall'&&trial.form===form&&form==='mature',
    binding:(form,digest)=>ordinary?matchedRig(profile,form,digest):null});
}

// A calibrated standing-tail shape belongs to the loaded body, not to the
// reading or reaching hand. Private witnesses can only inspect the native
// package's registered pair; they cannot turn on walking or a model variant.
export function roundedMatureBound(form,digest,ordinaryProfile,witnessedProfile=null){
  const profile=ordinaryProfile??witnessedProfile;
  return form==='mature'&&hasRigFeature(matchedRig(profile,form,digest),'authoredTail');
}
export const standingTailBound=roundedMatureBound;

// The admissions below refer to the shelves of the two *actual* source rigs.
// The ordinary signed package and named native witnesses share the same actor code.
export function selectRestProfile(form, digest, {ordinary=false, profile=undefined, verifyFloor=false, verifyRead=false, verifyReadProfile=null, verifyEmptyArms=false}={}) {
  // A native anatomical witness may read the same seated grip as its exact
  // packaged pair. This read-only evidence cannot grant the floor, arms or gait.
  const s=matchedRig(ordinary&&profile!==undefined?profile:WALKING_PROFILE,form,digest);
  const read=!ordinary&&verifyRead&&verifyReadProfile!==null?matchedRig(verifyReadProfile,form,digest):s;
  return {floor:hasRigFeature(s,'floor')&&(ordinary||verifyFloor),reading:hasRigFeature(read,'reading')&&(ordinary||verifyRead),emptyArms:hasRigFeature(s,'emptyArms')&&(ordinary||verifyEmptyArms)};
}

// A model reload may restore its own previously allowed walking session only.
// An independent pause/lock/hide/revocation during loading supersedes it.
export function canResumeWalkingForm(saved,current){
  return saved.granted===true&&saved.epoch===current.epoch&&current.revoked===true
    &&current.committed===true&&current.live===true&&current.locked===false;
}
