export const WALKING_PROFILE='r18-flow-ground-walk';
export const CONTACT_PHASE_PROFILE='r18-contact-phase';
export const ROUNDED_CONTACT_PHASE_PROFILE='r18-contact-phase-mature-rounded';
export const HEEL_CONTACT_PHASE_PROFILE='r18-contact-phase-mature-heel-support';
import {MATURE_ROUNDED_RIG_SHA,MATURE_HEEL_SUPPORT_RIG_SHA} from '../../../packages/aqua-avatar-runtime/src/rig_sources.mjs';
export const MATURE_ROUNDED_SHA=MATURE_ROUNDED_RIG_SHA;
export const MATURE_HEEL_SUPPORT_SHA=MATURE_HEEL_SUPPORT_RIG_SHA;
const profileKnown=p=>[WALKING_PROFILE,CONTACT_PHASE_PROFILE,ROUNDED_CONTACT_PHASE_PROFILE,HEEL_CONTACT_PHASE_PROFILE].includes(p);
export const isMatureRoundedFamilyProfile=p=>p===ROUNDED_CONTACT_PHASE_PROFILE||p===HEEL_CONTACT_PHASE_PROFILE;
export const WALKING_MODELS=Object.freeze({
  chibi:'27d450cebe5c0d399921c35d11c827c9ca99e7f0ab0eda021432a49102d2422d',
  mature:'95eed157dba64980959f5e1b1e56ecf6ae7fa4384cf66d8d99a61cba2378c8fe'
});
export function walkingModelDigest(profile,form){
  if(!profileKnown(profile)||!Object.hasOwn(WALKING_MODELS,form))return null;
  if(form==='mature'&&isMatureRoundedFamilyProfile(profile))return profile===HEEL_CONTACT_PHASE_PROFILE?MATURE_HEEL_SUPPORT_SHA:MATURE_ROUNDED_SHA;
  return WALKING_MODELS[form];
}
export function selectWalking(status){
  const review=status?.groundWalkCheck;
  // The observer can never select a motion variant. Only the ordinary,
  // already certified package capability selects support/footfall per form.
  const profile=status?.walkingProfile;
  const ordinary=profileKnown(profile)&&(!review||review.mode==='package');
  const trial=review?.mode==='package'?null:review;
  const qCruiseMode=trial?.form==='chibi'&&['qslow','qstride'].includes(trial.mode)?trial.mode:undefined;
  const support=ordinary||trial?.mode==='support'||(trial?.mode==='footfall'&&trial.form==='mature')||qCruiseMode!==undefined;
  // Native sets ordinaryBodyPackage only inside the admitted package/profile, with zero flags.
  const ordinaryVisits=ordinary&&!review&&isMatureRoundedFamilyProfile(profile)&&
    status?.ordinaryBodyPackage===true&&status?.ownDeskCandidate===true&&status?.verifying===false;
  return Object.freeze({ordinary,ordinaryVisits,support,qCruiseMode,body:trial?.mode==='body',profile:ordinary?profile:null,
    modelDigest:form=>ordinary?walkingModelDigest(profile,form):null,
    contactPhase:form=>ordinary&&(profile===CONTACT_PHASE_PROFILE||isMatureRoundedFamilyProfile(profile))&&walkingModelDigest(profile,form)!==null,
    footfall:form=>form==='mature'&&(ordinary||trial?.mode==='footfall'&&trial.form==='mature')});
}

// A calibrated standing-tail shape belongs to the loaded body, not to the
// reading or reaching hand. Private witnesses can only inspect the native
// package's registered pair; they cannot turn on walking or a model variant.
export function roundedMatureBound(form,digest,ordinaryProfile,witnessedProfile=null){
  const profile=ordinaryProfile??witnessedProfile;
  return form==='mature'&&isMatureRoundedFamilyProfile(profile)&&walkingModelDigest(profile,form)===digest;
}
export const standingTailBound=roundedMatureBound;

// The admissions below refer to the shelves of the two *actual* source rigs.
// The ordinary signed package and named native witnesses share the same actor code.
export function selectRestProfile(form, digest, {ordinary=false, profile=undefined, verifyFloor=false, verifyRead=false, verifyReadProfile=null, verifyEmptyArms=false}={}) {
  // A native anatomical witness may read the same seated grip as its exact
  // packaged pair. This read-only evidence cannot grant the floor, arms or gait.
  const expected=ordinary&&profile!==undefined?walkingModelDigest(profile,form):Object.hasOwn(WALKING_MODELS,form)?WALKING_MODELS[form]:null;
  const known=expected!==null&&expected===digest;
  const readDigest=!ordinary&&verifyRead&&verifyReadProfile!==null?walkingModelDigest(verifyReadProfile,form):expected;
  return {floor:known&&form==='chibi'&&(ordinary||verifyFloor), reading:readDigest!==null&&readDigest===digest&&(ordinary||verifyRead), emptyArms:known&&form==='chibi'&&(ordinary||verifyEmptyArms)};
}

// A model reload may restore its own previously allowed walking session only.
// An independent pause/lock/hide/revocation during loading supersedes it.
export function canResumeWalkingForm(saved,current){
  return saved.granted===true&&saved.epoch===current.epoch&&current.revoked===true
    &&current.committed===true&&current.live===true&&current.locked===false;
}
