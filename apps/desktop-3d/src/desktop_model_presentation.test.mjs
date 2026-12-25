import test from 'node:test';
import assert from 'node:assert/strict';
import {drawFormCandidate,createFormSwitch} from './desktop_model_presentation.mjs';
import {readEditorInk} from './desktop_touch_presenter.mjs';
import {certifyWebGLFrame,readWebGLBodyFrame} from '../../../packages/aqua-avatar-runtime/src/webgl_frame_receipt.mjs';

test('detached candidate requires real backend receipt, no old prop and actual raster',()=>{
 const draws=[],desk=[],pose={};
 let reads=0,last=null,error=0;
 const gl={NO_ERROR:0,isContextLost:()=>false,DRAW_FRAMEBUFFER_BINDING:1,getParameter:()=>null,getError:()=>error,
   RGBA:0x1908,UNSIGNED_BYTE:0x1401,readPixels:(_x,_y,w,h,_format,_type,p)=>{++reads;assert.deepEqual([w,h],[40,30]);for(let i=3;i<120*4;i+=4)p[i]=255;}};
 const canvas={width:0,height:0,getContext:()=>{throw Error('host must not access concrete backend');}};
 const view={setOwnDesk:(x)=>desk.push(x),render:(...args)=>{draws.push(args);last=args[0];return true;},
   certifyFrame:(p,options)=>certifyWebGLFrame(gl,canvas,p,last,options)};
 assert.equal(drawFormCandidate(view,canvas,pose,{width:20,height:15,dpr:2.5,verify:true}),120);
 assert.equal(reads,1); assert.deepEqual(desk,[null]); assert.deepEqual(draws,[[pose,0,false,'#10244a',false]]);
 assert.deepEqual([canvas.width,canvas.height],[40,30]);
 assert.equal(drawFormCandidate(view,canvas,pose,{width:20,height:15,dpr:2,verify:false}),null);
 assert.equal(reads,1,'normal candidate does not read pixels');
 assert.equal(certifyWebGLFrame(gl,canvas,{},last,{verify:false}),null,'stale submission');
 error=1;assert.throws(()=>drawFormCandidate(view,canvas,pose,{width:20,height:15,dpr:2}),/回执无效/);
 view.render=()=>false;assert.throws(()=>drawFormCandidate(view,canvas,pose,{width:20,height:15,dpr:1}),/未完成绘制/);
});

test('form transition restores previous actual form once and does not return an old grant',async()=>{
 const old={form:'chibi',view:{}},calls=[],recovered=[];
 let current=old,epoch=1;
 const sw=createFormSwitch({available:()=>true,inspect:()=>current,isCurrent:v=>current===v,
   attempt:async(next,context)=>{calls.push([next,context.recovering,++epoch,context.old]);if(next==='mature')throw Error('asset');current={form:next,view:{},epoch};},recovered:e=>recovered.push(e.message)});
 await sw('mature');
 assert.deepEqual(calls.map(x=>x.slice(0,3)),[['mature',false,2],['chibi',true,3]]);
 assert.equal(calls[1][3],old);assert.equal(current.epoch,3);assert.notEqual(current.view,old.view);assert.deepEqual(recovered,['asset']);
});
test('form transition single pending owner; never retries startup or second failure',async()=>{
 let calls=[],release,current={form:'chibi'};
 const first=new Promise(ok=>release=ok);
 const sw=createFormSwitch({available:()=>true,inspect:()=>current,isCurrent:v=>current===v,
   attempt:async(next,{recovering})=>{calls.push([next,recovering]);if(!recovering)await first;throw Error('missing');},recovered:()=>assert.fail('failed recovery reported')});
 const start=sw('mature');await sw('mature');release();await assert.rejects(start,/missing/);
 assert.deepEqual(calls,[['mature',false],['chibi',true]]);
 current=null;calls=[];await assert.rejects(sw('mature'),/missing/);assert.deepEqual(calls,[['mature',false]]);
});

test('a late post-commit error does not resurrect the previous view',async()=>{
 const old={form:'chibi'},calls=[];let current=old;
 const sw=createFormSwitch({available:()=>true,inspect:()=>current,isCurrent:v=>current===v,
   attempt:async(next)=>{calls.push(next);current={form:next};throw Error('after commit');},recovered:()=>assert.fail('must not restore after publication')});
 await assert.rejects(sw('mature'),/after commit/);assert.deepEqual(calls,['mature']);
});

test('editor reads the actual current backend pixels with explicit origin; no concrete context',()=>{
 const frame={},canvas={width:0,height:0,getContext:()=>{throw Error('host must not read backend context');}};
 const rgba=new Uint8Array(4*3*4);rgba[(1*4+2)*4+3]=255;rgba[(0*4+2)*4+3]=255;
 let selected=null,reads=0;
 const backend={render:pose=>{selected=pose;return true;},readBodyFrame:pose=>{++reads;return {pose:selected,width:4,height:3,rgba,origin:'top-left',scope:'body-layout'};},readFramePixels:()=>assert.fail('normal color must not define layout'),editorScaleAnchor:()=>({kind:'sole',point:[.625,.9]})};
 const ink=readEditorInk({renderer:backend,frame,canvas,width:4,height:3,dpr:1});
 assert.deepEqual([ink.left,ink.top,ink.right,ink.bottom],[.5,0,.75,2/3]);assert.equal(ink.hit([.625,.1]),true);assert.equal(ink.hit([.625,.9]),false);assert.deepEqual(ink.anchor,{kind:'sole',point:[.625,.9]});
 assert.equal(reads,1);
 backend.editorScaleAnchor=()=>({kind:'sole',point:[.625,1.01]});
 assert.deepEqual(readEditorInk({renderer:backend,frame,canvas,width:4,height:3,dpr:1}).anchor,{kind:'body',point:[.625,1/3]});
 backend.readBodyFrame=()=>({pose:{},width:4,height:3,rgba,origin:'top-left',scope:'body-layout'});
 assert.equal(readEditorInk({renderer:backend,frame,canvas,width:4,height:3,dpr:1}),null);
});

test('explicit layout backend uses same contact depth IDs and frees scratch; current color pixels stay untouched',()=>{
 const pose={},canvas={width:3,height:2};
 // Depth-winning IDs from the shared contact pass: head, white book, tail
 // with low but accepted alpha, transparent shadow, hand-ball, body.
 const ids=[255,0,40,255,255,255,255,255,0,35,255,9,0,0,0,0,128,0,128,255,0,255,22,200], deleted=[],calls=[];
 let bound=null,rb=null,allocated=0,draws=0,read=0,complete=true;
 const gl={NO_ERROR:0,FRAMEBUFFER:1,RENDERBUFFER:2,DRAW_FRAMEBUFFER_BINDING:3,READ_FRAMEBUFFER_BINDING:4,MAX_RENDERBUFFER_SIZE:5,VIEWPORT:6,COLOR_CLEAR_VALUE:7,DEPTH_WRITEMASK:8,RENDERBUFFER_BINDING:9,RGBA8:10,DEPTH_COMPONENT24:11,COLOR_ATTACHMENT0:12,DEPTH_ATTACHMENT:13,FRAMEBUFFER_COMPLETE:14,COLOR_BUFFER_BIT:16,DEPTH_BUFFER_BIT:32,RGBA:17,UNSIGNED_BYTE:18,
  isContextLost:()=>false,getError:()=>0,getParameter(k){switch(k){case 3:case 4:return bound;case 5:return 1024;case 6:return [0,0,3,2];case 7:return [0,0,0,0];case 8:return true;case 9:return rb;default:throw Error('unexpected');}},
  createFramebuffer:()=>({fb:++allocated}),createRenderbuffer:()=>({rb:++allocated}),bindFramebuffer:(_,v)=>{bound=v;calls.push(['bind',!!v]);},bindRenderbuffer:(_,v)=>{rb=v;},
  renderbufferStorage:(_,fmt,w,h)=>assert.deepEqual([w,h],[3,2]),framebufferRenderbuffer:()=>{},checkFramebufferStatus:()=>complete?14:0,viewport:()=>{},clearColor:()=>{},depthMask:()=>{},
  clear:()=>assert.ok(bound,'never clear visible default'),readPixels:(_x,_y,w,h,_fmt,_type,p)=>{assert.ok(bound);assert.deepEqual([w,h],[3,2]);p.set(ids);read++;},
  deleteFramebuffer:p=>deleted.push(p),deleteRenderbuffer:p=>deleted.push(p)};
 const v=readWebGLBodyFrame(gl,canvas,pose,pose,()=>{assert.ok(bound);draws++;});
 assert.equal(v.scope,'body-layout');assert.equal(v.pose,pose);assert.deepEqual(Array.from(v.rgba).filter((_,i)=>i%4===3),[255,0,9,0,0,200]);assert.equal(bound,null);assert.equal(rb,null);
 assert.equal(read,1);assert.equal(draws,1);assert.equal(deleted.length,3);
 assert.equal(readWebGLBodyFrame(gl,canvas,{},pose,()=>assert.fail('stale draw')),null);
 assert.equal(allocated,3,'stale source must not allocate');
 complete=false;assert.equal(readWebGLBodyFrame(gl,canvas,pose,pose,()=>assert.fail('incomplete FBO')),null);assert.equal(bound,null);assert.equal(deleted.length,6);
});
