// One product layout configuration, shared with native physical bounds.
// The base is a reference rendering aspect, not a fixed window or hit region.
import config from '../../../assets/desktop-layout.json' with {type:'json'};
export const base=Object.freeze({...config.base});
export const clampScale=percent=>Math.max(config.scale.min,Math.min(config.scale.max,percent));
export const validScale=percent=>Number.isFinite(percent)&&percent>=config.scale.min&&percent<=config.scale.max;
const forms=Object.fromEntries(Object.entries(config.forms).map(([id,value])=>[id,Object.freeze({...value})]));
export const displayForm=form=>{if(!Object.hasOwn(forms,form))throw Error('Unknown display form');return forms[form];};
