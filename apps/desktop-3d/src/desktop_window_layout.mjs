// One ordinary host layout and independent form preferences. The form-specific
// body ratio comes from the existing fitted camera plus real requested height.
// No pose, activity, screen/pointer permission or game state is owned here.
import {clampScale,base,validScale as valid,displayForm} from './desktop_layout_config.mjs';
export const defaultFormScale=form=>displayForm(form).defaultScale;
export function formScalePreferences(storage) {
  const key=form=>'aqua.scale.'+form;
  const read=form=>Number(storage.getItem(key(form)));
  const last=storage.getItem('aqua.form')==='mature'?'mature':'chibi';
  // Carry the old single value to its last committed form only; never copy a
  // Q setting to Mature or vice versa when the owner switches for the first time.
  if(!valid(read('chibi'))&&!valid(read('mature'))){
    const legacy=Number(storage.getItem('aqua.scale'));
    if(valid(legacy)) storage.setItem(key(last),String(legacy));
  }
  return {
    desired(form){const value=read(form);return valid(value)?value:defaultFormScale(form);},
    remember(form,scale){if(valid(scale))storage.setItem(key(form),String(scale));},
  };
}
export function editorVisual(ink) {
  if(!ink?.anchor?.point||![ink.left,ink.top,ink.right,ink.bottom,...ink.anchor.point].every(Number.isFinite))return null;
  return {low:[ink.left,ink.top],high:[ink.right,ink.bottom],anchor:ink.anchor.point};
}
export function actualFormScale(height=innerHeight){return height*100/base.height;}
export function formToggleLabel(form){return form==='mature'?'常规版':'Q 版';}
export async function waitContentViewport(receipt,{viewport=()=>({width:innerWidth,height:innerHeight,dpr:devicePixelRatio}),turn=()=>new Promise(ok=>setTimeout(ok,16)),now=()=>performance.now()}={}){
  if(!(Number.isFinite(receipt?.percent)&&receipt.percent>0&&receipt.percent<=221)||!Array.isArray(receipt.size)||receipt.size.length!==2||!receipt.size.every(v=>Number.isInteger(v)&&v>0)||!(receipt.scaleFactor>0))throw Error('原生缩放未确认。');
  const until=now()+900;
  do {
    const {width,height,dpr}=viewport();
    if(Math.abs(dpr-receipt.scaleFactor)<.01&&Math.abs(width*dpr-receipt.size[0])<=Math.max(2,dpr)&&Math.abs(height*dpr-receipt.size[1])<=Math.max(2,dpr))return receipt.percent;
    await turn();
  } while(now()<until);
  throw Error('角色画布尚未同步尺寸。');
}
export function createFormWindowLayout({storage,invoke,measure,viewport}){
  const preferences=formScalePreferences(storage);
  let actual=null,busy=false,applied=0,nativeVisual=null;
  async function apply(form,value,visual,previousVisual,remember){
    if(!visual||busy)throw Error('真实角色布局暂不可用。');
    busy=true;try{
    const receipt=await invoke('desktop_scale',{percent:clampScale(value),visual,previousVisual,contentLayout:true});
    ++applied;nativeVisual=visual;
    const scale=await waitContentViewport(receipt,viewport);
    actual={form,scale};
    if(remember)preferences.remember(form,scale);
    return scale;
    }finally{busy=false;}
  }
  return {
    busy:()=>busy,
    actual:form=>actual?.form===form?actual.scale:actualFormScale(),
    measure:(...args)=>editorVisual(measure(...args)),
    resize:(form,value,visual)=>apply(form,value,visual,null,true),
    switchTo:(form,visual,previousVisual)=>apply(form,preferences.desired(form),visual,previousVisual,false),
    snapshot:(form,visual)=>({form,visual,scale:actual?.form===form?actual.scale:actualFormScale(),applied}),
    restore:(snapshot,visual)=>apply(snapshot.form,snapshot.scale,visual,applied===snapshot.applied?snapshot.visual:nativeVisual,false),
  };
}
