import test from 'node:test';
import assert from 'node:assert/strict';
import {courtesyDwell,courtesyBodyGate} from './check_passive_live.mjs';
const move=(seq,t,x)=>({seq,t,client:[x,30],trusted:true,primary:true,pointerType:'mouse',canvas:true,buttons:0,alpha:255,identity:'sleeve:L',probeRoute:false,probeAt:t+10,receipt:{action:'browser-move',class:'CoreWebView2.local',completed:true}});
const moves=[move(1,0,30),move(2,90,42)],probes=Array.from({length:28},(_,i)=>({eventSeq:2,at:100+i*45,route:false}));
const native=[{kind:'passiveRecognized',at:1315,gesture:'hover',dwellMs:1215,region:'sleeve',side:'L'},{kind:'passivePermission',at:1320,allowed:true},{kind:'socialVisitActuator',at:1321,side:'L',region:'sleeve',serial:4},{kind:'passiveActuator',at:1322,gesture:'hover',side:'L',region:'sleeve'}];
const dwell=courtesyDwell(moves,probes,native);
test('one independently paired trusted same-skin movement, real stationary interval and native permission precede visit',()=>{
 assert.equal(dwell.passed,true);
 for(const n of [
  native.filter(x=>x.kind!=='socialVisitActuator'),
  [...native,native[2]],
  native.map(x=>x.kind==='passivePermission'?{...x,allowed:false}:x),
  native.map(x=>x.kind==='passiveRecognized'?{...x,dwellMs:1199}:x),
 ])assert.equal(courtesyDwell(moves,probes,n).passed,false);
 assert.equal(courtesyDwell([moves[0],{...moves[1],trusted:false}],probes,native).passed,false);
 assert.equal(courtesyDwell([moves[0],{...moves[1],alpha:99}],probes,native).passed,false);
 assert.equal(courtesyDwell([moves[0],{...moves[1],receipt:null}],probes,native).passed,false);
 assert.equal(courtesyDwell(moves,probes.filter((_,i)=>i<3||i>13),native).passed,false);
 assert.equal(courtesyDwell(moves,probes.map((p,i)=>i===8?{...p,route:true}:p),native).passed,false);
});
const I=(x=0,y=0,z=0,ang=0)=>{const c=Math.cos(ang),s=Math.sin(ang);return [c,0,-s,0,0,1,0,0,s,0,c,0,x,y,z,1];};
function frame(id,t,marker=null,read=false,amount=0){
 const v=marker?.bow??0,u=marker?.turn??0;
 return {id,meshEpoch:2,stamp:t,t,marker,amount,other:false,root:[0,0,0],ground:true,soles:{valid:true},feet:{L:{planted:true,y:0},R:{planted:true,y:0}},read:read?1:0,plan:{status:'selected',activity:read?'read':'idle',support:'feet',object:read?'book':null,modelEpoch:3,revision:read?2:1},drawn:{book:read?11:0,seat:0},bones:{
  hip:I(.016*u,-.013*v),waist:I(.015*u,-.015*v),chest:I(0,-.015*v,0,.2*u),head:I(0,-.025*v,0,.4*u),
  wristL:I(.07*u),wristR:I(-.03*u),footL:I(),footR:I()},desk:false};
}
const marker=(turn,bow,phase='phrase')=>({turn,bow,side:'L',serial:4,phase,policy:'regional_contact',policyGeneration:1});
const base=frame(1,1100),first=frame(2,1330,marker(.06,.01)),turn=frame(3,1730,marker(.5,.1)),peak=frame(4,2440,marker(1,.92)),release=frame(5,2465,marker(.99,.9,'release')),returned=frame(6,2950),read=frame(7,4100,null,true);
const good={base,turn,peak,returned,frames:[first,turn,peak,release,returned,read],read,readRequestedAt:2450,dwell,overlap:false};
test('same draw owned full-body movement and support; real release precedes actual book acquisition',()=>{
 assert.equal(courtesyBodyGate(good).passed,true);
 assert.equal(courtesyBodyGate({...good,overlap:true}).passed,false);
 assert.equal(courtesyBodyGate({...good,frames:[...good.frames,frame(8,4200,marker(.5,.5))]}).passed,false);
 assert.equal(courtesyBodyGate({...good,frames:good.frames.map(f=>f===peak?{...f,meshEpoch:3}:f)}).passed,false);
 assert.equal(courtesyBodyGate({...good,frames:good.frames.map(f=>f===peak?{...f,bones:{...f.bones,footL:I(.01)}}:f)}).passed,false);
 assert.equal(courtesyBodyGate({...good,returned:{...returned,bones:{...returned.bones,hip:I(.02)}}}).passed,false);
 assert.equal(courtesyBodyGate({...good,read:{...read,drawn:{seat:0,book:0}}}).passed,false);
 assert.equal(courtesyBodyGate({...good,readRequestedAt:2500}).passed,false);
});
