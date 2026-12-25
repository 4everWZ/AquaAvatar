// The reviewed release catalog is data, shared with the native loader and package builder.
// A source digest authenticates bytes/landmarks; capabilities describe the authored rig.
import catalog from '../../../assets/rig-profiles.json' with {type:'json'};
for(const s of Object.values(catalog.sources)){Object.freeze(s.features);Object.freeze(s);}
for(const p of catalog.profiles){Object.freeze(p.models);Object.freeze(p);}
const source=id=>Object.hasOwn(catalog.sources,id)?catalog.sources[id]:null;
const byId=new Map(catalog.profiles.map(p=>[p.id,p]));
export const rigProfile=id=>byId.get(id)??null;
export const rigSource=id=>source(id);
export function profileRig(profile,form){
 const p=rigProfile(profile);
 if(!p||!Object.hasOwn(p.models,form))return null;
 const s=source(p.models[form]);return s?.form===form?s:null;
}
export const hasRigFeature=(s,feature)=>s?.features?.includes(feature)===true;
export function matchedRig(profile,form,digest){
 const s=profileRig(profile,form);return s&&s.sha256===digest?s:null;
}
export const MATURE_ROUNDED_RIG_SHA=source('mature-rounded').sha256;
export const MATURE_HEEL_SUPPORT_RIG_SHA=source('mature-heel-support').sha256;
export const isMatureRoundedRig=digest=>Object.values(catalog.sources).some(s=>s.form==='mature'&&s.sha256===digest&&hasRigFeature(s,'authoredTail'));
