import {bindMatureCheek,MATURE_CHEEK_SHA} from '../../../packages/aqua-avatar-runtime/src/mature_cheek_contact.mjs';
import {MATURE_FLOOR_MODEL_SHA} from '../../../packages/aqua-avatar-runtime/src/mature_floor_rest.mjs';
import {prepareMatureFloorRestSidecar} from '../../../packages/aqua-avatar-runtime/src/mature_floor_rear.mjs';
import {bindMatureFloorRest} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {prepareQRearHairPaint} from '../../../packages/aqua-avatar-runtime/src/q_rear_hair_paint.mjs';
import {prepareDeskCandidate,deskModelSha,matureDeskModelSha,combinedDeskModelSha} from '../../../packages/aqua-avatar-runtime/src/desk_candidate.mjs';

// Only source preparation: no life owner, model epoch publication, floor
// activation or native permission. Each fixed chart read is provided by
// the caller already bound to its current model load generation.
export async function prepareOptionalModelArt({form,asset,raw,modelDigest,digestAvailable,deskEnabled,matureFloorStatus,rearHairStatus,readMatureChart,readRearHairChart}){
  // The sole positive anatomical route belongs to these actual bytes and
  // joint/skin landmarks. A witness or permission to walk cannot create it.
  let cheekSides=[];
  if(form==='mature'&&digestAvailable){
    try{const sha=await modelDigest();if(sha===MATURE_CHEEK_SHA&&bindMatureCheek(asset,sha))cheekSides=['R'];}
    catch{ /* a missing optional anatomical chart leaves the ordinary reflex intact */ }
  }
  let matureRest=null;
  if(form==='mature'&&deskEnabled&&digestAvailable&&matureFloorStatus?.enabled===true&&await modelDigest()===MATURE_FLOOR_MODEL_SHA){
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
