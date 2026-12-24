import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {parseGlbBrowser} from './preview_gl.mjs';
import {skinContactLabels,contactWeights} from './contact_surface.mjs';
import {regionForCode,createRegionBinding,detailedContactAttribute} from './contact_regions.mjs';
test('region IDs retain original coarse weights and body owner for actual bind, rejected if coarse part disagrees',()=>{
 const nodes=[['hips',-1],['head',0],['J_Opt_L_CatEar1',1],['DS_hair_43_01',1],['foot.R',0],['Aqua_caudal_01',0],['Aqua_fluke.L',5],['hand.L',0],['Q05 pleated underskirt',0]].map(([name,parent],i)=>({name,parent,i}));
 const skin={joints:[2,3,4,5,6,7]},label=skinContactLabels(nodes,skin),binding=createRegionBinding(nodes,skin);
 const p={pos:new Float32Array(18),joints:[],weights:[]};for(let i=0;i<6;i++){p.joints.push(i,0,0,0);p.weights.push(1,0,0,0);}
 const d=detailedContactAttribute(p,0,label,binding),old=contactWeights(p,0,label);
 for(let i=0;i<6;i++)assert.deepEqual([...d.slice(3*i,3*i+2)],[...old.slice(2*i,2*i+2)]);
 const vals=Array.from({length:6},(_,i)=>{const group=i<=1?'head':i===2||i===5?'body':'tail';const rc=d[i*3+2];assert.equal(regionForCode(rc,'prop'),null);return regionForCode(rc,group);});
 assert.deepEqual(vals.map(z=>[z.region,z.side]),[['fin','L'],['hair',null],['foot','R'],['shaft',null],['leaf','L'],['hand','L']]);
 const cloth=detailedContactAttribute({pos:[0,0,0]},8,label,binding,nodes[8].name);
 assert.equal(regionForCode(cloth[2],'body').region,'skirt');assert.equal(regionForCode(0,'body'),null);
});
test('both actual source rigs contain mapped skin for each required region without modifying legacy coarse hit weights', {skip:!process.env.AQUA_CONTACT_MODELS},()=>{
 const folder=path.resolve(process.env.AQUA_CONTACT_MODELS);
 for(const form of ['chibi','mature']){
   const file=readFileSync(path.join(folder,form+'.glb')), a=parseGlbBrowser(file.buffer.slice(file.byteOffset,file.byteOffset+file.byteLength));
   const label=skinContactLabels(a.nodes,a.skins[0]),binding=createRegionBinding(a.nodes,a.skins[0]),seen=new Set(),regions=new Map(),owner=new Map();
   for(const n of a.nodes)if(n.mesh!=null&&!owner.has(n.mesh))owner.set(n.mesh,n.i);
   for(let mi=0;mi<a.meshes.length;mi++){const o=owner.get(mi)??0;
     for(const p of a.meshes[mi].primitives){
       const d=detailedContactAttribute(p,o,label,binding,a.nodes[o]?.name,a.materials[p.mat]?.name);
       const c=contactWeights(p,o,label);
       for(let j=0;j<c.length/2;j++){
         const h=d[3*j],t=d[3*j+1],v=d[3*j+2],body=255-h-t;
         if(c[j*2]!==h||c[j*2+1]!==t)assert.fail(form+' changed the tested original skin category at '+mi+'/'+j);
         const x=regionForCode(v,h>body&&h>=t?'head':t>body?'tail':'body');
         if(x){seen.add(x.region+':'+(x.side??''));regions.set(x.region,(regions.get(x.region)??0)+1);}
       }
     }
   }
   for(const k of ['face','fin','hair','torso','sleeve','hand','foot','skirt','shaft','leaf'])assert.ok(regions.get(k)>5,form+' missing '+k);
   for(const r of ['fin','leaf','hand','foot'])for(const s of ['L','R'])assert.ok(seen.has(r+':'+s),form+' missing '+r+s);
   console.log(form+': '+[...regions].map(([k,n])=>k+'='+n).join(' '));
 }
});
