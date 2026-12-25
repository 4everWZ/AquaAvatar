import test from 'node:test';
import assert from 'node:assert/strict';
import {drawFormCandidate,createFormSwitch} from './desktop_model_presentation.mjs';
import {certifyWebGLFrame} from '../../../packages/aqua-avatar-runtime/src/webgl_frame_receipt.mjs';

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
