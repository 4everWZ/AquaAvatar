import assert from 'node:assert/strict';import test from 'node:test';
import {makeRockerProfile,createStrideProgression} from './stride_progression.mjs';
const pts=[];for(let i=0;i<=64;i++){const z=-.06+.18*i/64;for(const x of [-.022,.022])pts.push([x,-.058+.014*Math.pow(Math.abs((z-.03)/.09),3),z]);}
test('a matching material profile preserves the shoe base plane and rolls from heel to forefoot',()=>{
 const p=makeRockerProfile(pts,[0,0,0],[0,-.05,.13]);assert.ok(p);let last=-100;for(let i=-23;i<43;i++){
 const a=p.rad*i,[up,ahead,k]=p.table[i-p.from],t=pts[k],project=(a,y,z)=>[y*Math.cos(a)-z*Math.sin(a),y*Math.sin(a)+z*Math.cos(a)];
 const low=Math.min(...pts.map(t=>project(a,t[1],t[2])[0]+up));assert.ok(Math.abs(low-p.lowest)<1e-8);
 assert.ok(t[2]>=last-1e-8);last=t[2];
 const b=p.rad*(i+1),[up2,ahead2,k2]=p.table[i+1-p.from];if(k2===k){
 const s=project(a,t[1],t[2]),u=project(b,t[1],t[2]);assert.ok(Math.abs((s[1]+ahead)-(u[1]+ahead2))<2e-6);
 }}});test('degenerate/absent geometry does not invent a rocker profile',()=>{assert.equal(makeRockerProfile([], [0,0,0],[0,0,0]),null);assert.equal(createStrideProgression(null,{}),null);});
