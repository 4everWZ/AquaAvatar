import test from 'node:test';
import assert from 'node:assert/strict';
import {formScalePreferences,defaultFormScale,formToggleLabel,createFormWindowLayout,waitContentViewport} from './desktop_window_layout.mjs';
const store=values=>({getItem:k=>values[k]??null,setItem:(k,v)=>values[k]=v});
test('legacy scale migrates only to last actual form and independent edits survive switching',()=>{
 const values={'aqua.form':'chibi','aqua.scale':'111'}, s=formScalePreferences(store(values));
 assert.equal(s.desired('chibi'),111);assert.equal(s.desired('mature'),118);
 s.remember('mature',132);values['aqua.form']='mature';
 const next=formScalePreferences(store(values));
 assert.equal(next.desired('chibi'),111);assert.equal(next.desired('mature'),132);
 assert.equal(defaultFormScale('chibi'),100);assert.equal(formToggleLabel('chibi'),'Q 版');
 assert.equal(formToggleLabel('mature'),'常规版');
});
test('actual viewport must match native client, current visual and prior anchor are separate',async()=>{
 let clock=0,seen=[],v={width:640,height:520,dpr:1.5};
 const previous={low:[.32,.15],high:[.68,.84],anchor:[.5,.84]},next={...previous,anchor:[.5,.91]};
 const layout=createFormWindowLayout({storage:store({}),measure:()=>null,invoke:async(cmd,args)=>{seen.push([cmd,args]);return {percent:118,size:[1133,920],scaleFactor:1.5};},viewport:{viewport:()=>v,now:()=>clock,turn:async()=>{clock+=10;v={width:755,height:613,dpr:1.5};}}});
 assert.equal(await layout.switchTo('mature',next,previous),118);
 assert.equal(seen[0][1].previousVisual,previous);assert.equal(seen[0][1].visual,next);
 assert.equal(layout.actual('mature'),118);
 await assert.rejects(waitContentViewport({percent:118,size:[1133,920],scaleFactor:1.5},{viewport:()=>({width:640,height:520,dpr:1.5}),now:()=>clock,turn:async()=>clock+=100}),/画布/);
});

test('recovery uses the last actual native visual and original scale, never another form preference',async()=>{
 const old={low:[.3,.15],high:[.7,.85],anchor:[.5,.85]},next={...old,anchor:[.5,.91]},restored={...old,anchor:[.5,.86]};
 const values={'aqua.scale.chibi':'110','aqua.scale.mature':'130'};
 let clock=0,v={width:704,height:572,dpr:1},seen=[];
 const layout=createFormWindowLayout({storage:store(values),measure:()=>null,
   invoke:async(cmd,args)=>{seen.push(args);const isRestore=seen.length===3; const size=isRestore?[704,572]:seen.length===1?[704,572]:[832,676]; if(seen.length!==2)v={width:size[0],height:size[1],dpr:1};return {size,percent:args.percent,scaleFactor:1};},
   viewport:{viewport:()=>v,now:()=>clock,turn:async()=>{clock+=100;}}});
 await layout.resize('chibi',110,old);
 const snapshot=layout.snapshot('chibi',old);
 await assert.rejects(layout.switchTo('mature',next,old),/画布/);
 assert.equal(await layout.restore(snapshot,restored),110);
 assert.equal(seen[2].previousVisual,next,'native size was already applied before viewport acknowledgement failed');
 assert.equal(seen[2].visual,restored);
 assert.equal(values['aqua.scale.mature'],'130');assert.equal(values['aqua.scale.chibi'],'110');
});
