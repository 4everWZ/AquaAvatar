import test from 'node:test';
import assert from 'node:assert/strict';
import {connectStomach,resolveStomachDrop} from './stomach.mjs';

test('physical client coordinates work at 1.5 and 3 DPI independently of backing-store cap; prop, overlay, outside and disabled deny',()=>{
 const canvas={width:1280,height:1040,getBoundingClientRect:()=>({left:0,top:0,width:640,height:520})};
 const ordinary={closest:()=>null};
 const explicit={hidden:false,getAttribute:()=>null};
 const child={closest:s=>s==='[data-stomach-feed-target]'?explicit:null};
 const sample={enabled:true,width:640,height:520,canvas,elementAt:()=>canvas};
 for(const dpr of [1.5,3]){
  const pos={x:320*dpr,y:130*dpr};
  const hit=(u,v)=>{assert.equal(u,.5);assert.equal(v,.25);return {alpha:255,part:'head'};};
  assert.deepEqual(resolveStomachDrop(pos,{...sample,dpr,hit}),{kind:'body',owner:canvas});
  assert.equal(resolveStomachDrop(pos,{...sample,dpr,hit:()=>({part:'prop',alpha:255})}),null);
  assert.equal(resolveStomachDrop(pos,{...sample,dpr,hit:()=>({part:'body',alpha:0})}),null);
  assert.equal(resolveStomachDrop(pos,{...sample,dpr,hit,enabled:false}),null);
  assert.equal(resolveStomachDrop(pos,{...sample,dpr,hit,elementAt:()=>ordinary}),null);
  assert.deepEqual(resolveStomachDrop(pos,{...sample,dpr,elementAt:()=>child}),{kind:'target',owner:explicit});
  assert.equal(resolveStomachDrop({x:640*dpr,y:0},{...sample,dpr,hit}),null);
 }
});
test('native receipts own list; only final eligible fresh drop invokes, never hover or raw paths',async()=>{
 let event,drop,items,status,stops=0,owner={},allow=true;
 const calls=[],stored=[{item_id:'a',file_name:'one'}];
 const invoke=async(cmd,args)=>{
  calls.push({cmd,args});
  if(cmd==='stomach_items')return stored;
  if(cmd==='stomach_ingest'){
    assert.equal(items.length,1);assert.match(status,/等待/);
    assert.deepEqual(Object.keys(args).sort(),['dropId','position']);
    if(args.dropId===1)throw Error();
    stored.push({item_id:'b',file_name:'two'});return stored.slice(-1);
  }
  if(cmd==='stomach_spit_undo')return {fully_restored:false,restored_paths:['one'],conflict_count:1};
  if(cmd==='stomach_release'&&args.itemId==='a')return stored.shift();
  throw Error();
 };
 const webview={getCurrentWebview:()=>({
  async onDragDropEvent(cb){event=payload=>cb({payload});return()=>stops++;},
  async listen(name,cb){assert.equal(name,'aqua:stomach-drop');drop=payload=>cb({payload});return()=>stops++;}
 })};
 const client=connectStomach({core:{invoke},webview},v=>items=v,v=>status=v,
   pos=>allow&&pos.x===10?{kind:'body',owner}:null);
 await client.ready;await client.refresh();
 const count=()=>calls.filter(c=>c.cmd==='stomach_ingest').length;
 event({type:'enter',paths:['private'],position:{x:10,y:20}});
 event({type:'over',position:{x:10,y:20}});
 event({type:'drop',paths:['private'],position:{x:10,y:20}});
 assert.equal(count(),0); // raw framework event cannot start ingestion.
 await drop({dropId:9,position:{x:0,y:20}});assert.equal(count(),0);
 allow=false;await drop({dropId:9,position:{x:10,y:20}});assert.equal(count(),0);
 allow=true;
 const stale=drop({dropId:9,position:{x:10,y:20}});owner={};await stale;
 assert.equal(count(),0);
 await drop({dropId:1,position:{x:10,y:20}});assert.equal(count(),1);assert.match(status,/未确认/);
 await drop({dropId:2,position:{x:10,y:20}});assert.equal(count(),2);assert.equal(items.length,2);
 await client.undo();assert.match(status,/冲突/);
 await client.release('a');assert.deepEqual(items,[{id:'b',name:'two'}]);
 assert.deepEqual(calls.slice(-2).map(c=>c.cmd),['stomach_release','stomach_items']);
 await client.release('missing');assert.deepEqual(items,[{id:'b',name:'two'}]);
 client.dispose();await drop({dropId:3,position:{x:10,y:20}});assert.equal(count(),2);assert.equal(stops,2);
});
