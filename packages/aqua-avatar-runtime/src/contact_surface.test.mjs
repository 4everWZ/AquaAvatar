import test from 'node:test';
import assert from 'node:assert/strict';
import {skinContactLabels,contactWeights,createContactReader} from './contact_surface.mjs';
const nodes=[['hips',-1],['head',0],['DS_hair_43',1],['Aqua_caudal_01',0],['Aqua_fluke.L',3],['DS_ribbon_tail_L_03',0],['foot.L',0]].map(([name,parent])=>({name,parent}));
test('a horizontal strip keeps exact single-ray labels, source order, occlusion and the viewport',()=>{
  let origin=0,draws=0;const reads=[],viewports=[];
  const gl={FRAMEBUFFER:1,RENDERBUFFER:2,FRAMEBUFFER_COMPLETE:3,FRAMEBUFFER_BINDING:4,
    COLOR_ATTACHMENT0:5,DEPTH_ATTACHMENT:6,RGBA8:7,DEPTH_COMPONENT24:8,RGBA:9,UNSIGNED_BYTE:10,
    COLOR_BUFFER_BIT:1,DEPTH_BUFFER_BIT:2,
    createFramebuffer:()=>({}),createRenderbuffer:()=>({}),getParameter:()=>null,
    bindFramebuffer(){},bindRenderbuffer(){},renderbufferStorage(){},framebufferRenderbuffer(){},
    checkFramebufferStatus:()=>3,clearColor(){},depthMask(){},clear(){},deleteRenderbuffer(){},deleteFramebuffer(){},
    viewport(x,y,w,h){origin=-x;viewports.push([x,y,w,h]);},
    readPixels(x,y,w,h,format,type,out){reads.push(w);for(let i=0;i<w;i++){
      const color=origin+i===2110?[128,0,127,255]:origin+i===2111?[128,0,127,6]:[[0,0,0,0],[255,0,0,255],[0,255,0,224],[0,0,255,255],[255,255,255,255],[255,0,0,6]][(origin+i)%6];out.set(color,4*i);
    }}};
  const probe=createContactReader(gl),W=2200,H=15,us=[.5/ W,1.5/W,2.5/W,3.5/W,4.5/W,5.5/W,1.5/W,2100.5/W,-.1,1,NaN];
  const draw=()=>{draws++;},expected=us.map(u=>probe.read(u,.4,W,H,draw));
  assert.equal(probe.read(2110.5/W,.4,W,H,draw).part,'hand-ball');
  assert.equal(probe.read(2111.5/W,.4,W,H,draw).part,null);
  reads.length=0;draws=0;
  assert.deepEqual(probe.row(us,.4,W,H,draw),expected);assert.deepEqual(reads,[6,1]);assert.equal(draws,2);
  assert.deepEqual(probe.row(us.slice(0,7),.4,W,H,draw).map(q=>q.part),[null,'head','body','tail','prop',null,'head']);
  assert.equal(draws,3);assert.deepEqual(viewports.at(-1),[0,0,W,H]);
  assert.equal(probe.row([.5],1,W,H,draw)[0].part,null);assert.equal(draws,3);probe.dispose();
});

test('skin labels follow ancestry through hair and flukes, not garment names or joint slot order',()=>{
  const labels=skinContactLabels(nodes,{joints:[6,5,4,3,2,1,0]});
  assert.deepEqual(labels.joints,[0,0,2,2,1,1,0]);assert.equal(labels.node(-1),0);
  const p={pos:new Float32Array(9),joints:[4,0,0,0,3,0,0,0,1,0,0,0],weights:[.75,.25,0,0,.3,.1,0,0,1,0,0,0]};
  assert.deepEqual([...contactWeights(p,0,labels)],[191,0,0,191,0,0]);
  assert.deepEqual([...contactWeights({pos:[0,0,0]},2,labels)],[255,0]);
});
test('Chibi fox-tail rig and ear under the head are semantic, ribbon remains body',()=>{
  const root=[['root',-1],['J_Bip_C_Head',0],['J_Opt_L_CatEar1_02',1],['J_Opt_C_FoxTail1_01',0],['Q fluke.R',3],['Q ribbon tip.L',0]].map(([name,parent])=>({name,parent}));
  assert.deepEqual(skinContactLabels(root,{joints:[1,2,3,4,5]}).joints,[1,1,2,2,0]);
});
