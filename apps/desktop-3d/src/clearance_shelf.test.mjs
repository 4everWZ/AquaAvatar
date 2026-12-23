import {test} from 'node:test';
import assert from 'node:assert/strict';
import {clearanceShelf} from './clearance_shelf.mjs';
// Pitched FIXED front camera, perspective, 400x500DIP. Synthetic known projection only.
const vp=[1.9,0,0,0, 0,2.5,0,-.04, 0,-.1,0,-1, 0,-.9,0,2.3];
const project=p=>{const r=i=>vp[i]*p[0]+vp[i+4]*p[1]+vp[i+8]*p[2]+vp[i+12];return [.5+.5*r(0)/r(3),.5-.5*r(1)/r(3)];};
const h=.496635,z=.14909,base={sample:{generation:7,validForMs:250,dpi:144,ownerDip:[400,500],topDip:[80,300,project([0,h,z])[1]*500]},now:20,stamp:0,expectedGeneration:7,authorized:true,scale:1.5,dpr:1.5,viewport:[400,500],canvas:[0,0,400,500],depth:{zMin:z,zMax:.28038,thickness:.025},bounds:{xMin:-1.3,xMax:1.3,yMin:0,yMax:1},vp,project};
const run=(s={})=>clearanceShelf({...base,...s});
const at=(l,r)=>run({sample:{...base.sample,topDip:[l,r,base.sample.topDip[2]]}});
test('full finite perspective envelope covers both ends and every depth/thickness sample',()=>{
 const a=run();assert.equal(a.status,'bounded');const t=a.table;assert.ok(Math.abs(t.y-h)<1e-10);
 for(let i=0;i<=20;i++)for(let j=0;j<=20;j++)for(const px of [80-1/1.5,300+1/1.5]){
  const z0=t.zMin+(t.zMax-t.zMin)*i/20,y=t.y-t.thickness*j/20,u=2*px/400-1,x=u*(2.3-.04*y-z0)/1.9;
  assert.ok(x>=t.xMin-1e-12&&x<=t.xMax+1e-12);
 }
});
test('17 physical px moves current only, both negative and positive side and full unclipped interval',()=>{
 const a=run().table,b=at(80+17/1.5,300+17/1.5).table,c=at(80-17/1.5,300-17/1.5).table;
 assert.ok(b.xMin>a.xMin&&b.xMax>a.xMax&&c.xMin<a.xMin&&c.xMax<a.xMax);
 const wide=at(-10,410);assert.equal(wide.status,'bounded');assert.ok(wide.table.xMin< a.xMin&&wide.table.xMax>a.xMax);
 assert.equal(at(-1000,300).status,'unknown');
});
test('stale and unsupported geometry never imply empty table',()=>{
 for(const opts of [{authorized:false},{expectedGeneration:8},{now:250},{dpr:2},{vp:[...vp.slice(0,1),.1,...vp.slice(2)]},{project:()=>[.5,.5]},{sample:{...base.sample,topDip:[80,300,0]}},{bounds:{...base.bounds,xMin:-.1,xMax:.1}}]){
  const a=run(opts);assert.equal(a.status,'unknown');assert.equal(a.table,null);
 }
});
