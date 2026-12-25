import {bindMatureCheek,MATURE_CHEEK_SHA} from '../../../packages/aqua-avatar-runtime/src/mature_cheek_contact.mjs';
import {matureFloorModelChart} from '../../../packages/aqua-avatar-runtime/src/mature_floor_rest.mjs';
import {prepareMatureFloorRestSidecar} from '../../../packages/aqua-avatar-runtime/src/mature_floor_rear.mjs';
import {roundedMatureBound,isMatureRoundedFamilyProfile} from './walking_profile.mjs';
import {hasRigFeature,matchedRig} from '../../../packages/aqua-avatar-runtime/src/rig_sources.mjs';
import {bindMatureFloorRest,createCaudalFrameLimiter} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {prepareQRearHairPaint} from '../../../packages/aqua-avatar-runtime/src/q_rear_hair_paint.mjs';
import {prepareDeskCandidate,deskModelSha,matureDeskModelSha,combinedDeskModelSha} from '../../../packages/aqua-avatar-runtime/src/desk_candidate.mjs';

// Only source preparation: no life owner, model epoch publication, floor
// activation or native permission. Each fixed chart read is provided by
// the caller already bound to its current model load generation.
export async function prepareOptionalModelArt({form,asset,raw,modelDigest,digestAvailable,deskEnabled,matureFloorStatus,rearHairStatus,readMatureChart,readRearHairChart,ordinaryProfile=null,witnessedProfile=null}){
  // The sole positive anatomical route belongs to these actual bytes and
  // joint/skin landmarks. A witness or permission to walk cannot create it.
  let cheekSides=[];
  // The old exact source keeps its existing admission. A different source needs
  // the exact new ordinary/witnessed pair in addition to its loaded digest.
  const selectedProfile=ordinaryProfile??witnessedProfile;
  const matureSourceAllowed=sha=>isMatureRoundedFamilyProfile(selectedProfile)?roundedMatureBound(form,sha,ordinaryProfile,witnessedProfile):sha===MATURE_CHEEK_SHA;
  if(form==='mature'&&digestAvailable){
    try{const sha=await modelDigest();if(matureSourceAllowed(sha)&&bindMatureCheek(asset,sha))cheekSides=['R'];}
    catch{ /* a missing optional anatomical chart leaves the ordinary reflex intact */ }
  }
  let matureRest=null;
  if(form==='mature'&&deskEnabled&&digestAvailable&&matureFloorStatus?.enabled===true&&matureSourceAllowed(await modelDigest())&&matureFloorModelChart(await modelDigest(),matureFloorStatus.chartSha256)){
    try{
      const bytes=await readMatureChart();
      const candidate=await prepareMatureFloorRestSidecar(asset,bytes,await modelDigest(),matureFloorStatus);
      if(candidate&&bindMatureFloorRest(asset.nodes,candidate.route))matureRest=candidate;
    }catch{ /* missing or stale exact private chart means old ordinary M rest */ }
  }
  // Pure color overlay is optional, but bound to this actual source and current native load generation.
  let qRearHairPaint=null,paintSource=null;
  if(rearHairStatus){
    paintSource=digestAvailable?await modelDigest():null;
    if(form==='chibi'&&deskEnabled&&rearHairStatus.enabled===true&&paintSource===combinedDeskModelSha){
      try{
        const bytes=await readRearHairChart();
        qRearHairPaint=await prepareQRearHairPaint(asset,raw,bytes);
      }catch{ /* unavailable/corrupt fixed optional chart => preserve original paint */ }
    }
  }
  return {matureRest,qRearHairPaint,paintSource,cheekSides};
}

export async function prepareDeskModelBinding({form,asset,modelDigest,digestAvailable,deskEnabled,matureDeskTrial,combined}){
  if(deskEnabled&&(form==='chibi'||(matureDeskTrial&&form==='mature'))&&digestAvailable){
    const digest=await modelDigest();
    const expected=form==='chibi'?(combined?combinedDeskModelSha:deskModelSha):matureDeskModelSha;
    if(digest===expected){
      const candidate=prepareDeskCandidate(asset,digest,{matureTrial:matureDeskTrial,combinedTrial:combined});
      const profile=form==='chibi'?(combined?'q_combined_dual_arm':'q_repaired_dual_arm'):'mature_single_arm';
      if(candidate?.profile===profile)return candidate;
    }
  }
  return null;
}

// Source geometry supplies authored capabilities, independent of UI, contact
// permissions and verification launch flags. Unqualified physics stays absent.
// Private experiments are explicit; a later qualified authored rig can carry
// these channels into the ordinary path without modifying the desktop shell.
export function modelDynamics(source,{swingSoleClearance=true,standingTail=false,privateCranial=false,privateCloth=false,privateElastic=false}={}){
  const elastic=hasRigFeature(source,'caudalElastic')||privateElastic;
  return Object.freeze({
    matureAuthoredRest:standingTail,
    cranial:hasRigFeature(source,'cranial')||privateCranial,
    cloth:hasRigFeature(source,'clothSecondary')||privateCloth||privateElastic,
    elastic,
    shaftTissue:elastic&&(hasRigFeature(source,'shaftTissue')||privateElastic),
    swingSoleClearance
  });
}
export function prepareModelDynamics({form,digest,walking,witnessedProfile=null,cranialTrial=false,dragWitness=false,clothTrial=false,materialTrial=false,swingSoleClearance=true}){
  const source=walking.binding(form,digest),witnessed=matchedRig(witnessedProfile,form,digest);
  return modelDynamics(source,{
    swingSoleClearance,
    standingTail:roundedMatureBound(form,digest,walking.profile,witnessedProfile),
    privateCranial:cranialTrial||(dragWitness&&hasRigFeature(witnessed,'cranial')),
    privateCloth:clothTrial,
    privateElastic:materialTrial
  });
}
export const createModelDeformer=(asset,dynamics)=>createCaudalFrameLimiter(asset,dynamics);
