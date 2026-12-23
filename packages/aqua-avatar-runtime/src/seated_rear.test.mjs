import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareSeatedRear,seatedRearPalette,seatedRearWeight} from './seated_rear.mjs';

const I=()=>Float32Array.of(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1);
function fixture(){
  const gold='Trim | drawn warm gold cord';
  const spec=[
    ['Pleated navy overskirt • rear caudal opening','Skirt | deep indigo wool satin'],
    ['Continuous hem border','Binding | indigo silk'],['Continuous hem border.001',gold],['Continuous hem border.002',gold],
    ['Rounded ruffle piping 1','Pale lilac cloth turn 1'],['Rounded ruffle piping 2','Pale lilac cloth turn 2'],
    ['Ruffled gathered petticoat tier 1','Petticoat | warm ivory.001'],['Ruffled gathered petticoat tier 2','Petticoat | shadow lavender'],
  ];
  for(const g of ['Fine linking arch','Gold petal embroidery'])for(const z of ['00','00.001','01','10.001','11','11.001'])spec.push([g+' '+z,gold]);
  for(const g of ['Crossed gold stems','Tiny gold cross'])for(const z of ['00','11'])spec.push([g+' '+z,gold]);
  const nodes=[{i:0,name:'J_Bip_C_Hips',mesh:null}],joints=[];
  for(const s of ['L','R'])for(const n of [1,2])for(let k=1;k<=4;k++){
    const name='J_Sec_'+s+'_SkirtBack'+n+'_0'+k;
    nodes.push({name,i:nodes.length,mesh:null});const rel=I();rel[13]=.2;
    joints.push({name,hipLocal:[...rel]});
  }
  const skinJ=nodes.map(v=>v.i);
  for(const s of ['L','R']){
    const thigh=nodes.length;nodes.push({i:thigh,name:'J_Bip_'+s+'_UpperLeg',parent:0,mesh:null});
    for(let k=1;k<=4;k++){
      const first=nodes.find(v=>v.name==='J_Sec_'+s+'_SkirtBack1_0'+k);
      first.parent=thigh;nodes.find(v=>v.name==='J_Sec_'+s+'_SkirtBack2_0'+k).parent=first.i;
    }
  }
  nodes.push({i:nodes.length,name:'Aqua Q reference caudal skin',mesh:null});
  const materials=[],meshes=[],surfaces=[];
  for(const [name,mat] of [...spec,['excluded top cloth',gold]]){
    const idx=materials.length;materials.push({name:mat});meshes.push({primitives:[{mat:idx,joints:new Uint16Array(4),weights:Float32Array.of(1,0,0,0)}]});
    nodes.push({i:nodes.length,name,mesh:meshes.length-1,skin:0});if(name!=='excluded top cloth')surfaces.push({node:name,material:mat});
  }
  return {asset:{nodes,skins:[{joints:skinJ,ibms:skinJ.map(I)}],materials,meshes},meta:{version:1,hip:'J_Bip_C_Hips',reference:'captured-standing-hips-local',joints,surfaces}};
}

test('exact dress and gold primitives only; a partial dress, body, or degenerate calibration stays on original skin',()=>{
  const {asset,meta}=fixture();const b=prepareSeatedRear(asset,meta);
  assert.equal(b.surfaces.size,24);assert.equal(b.entries.length,16);assert.ok(!b.surfaces.has(asset.meshes.at(-1).primitives[0]));
  assert.equal(prepareSeatedRear(asset,{...meta,surfaces:meta.surfaces.slice(0,8)}),null);
  assert.equal(prepareSeatedRear(asset,{...meta,surfaces:meta.surfaces.slice(0,-1)}),null);
  assert.equal(prepareSeatedRear(asset,{...meta,surfaces:[...meta.surfaces.slice(1),{node:'excluded top cloth',material:'Trim | drawn warm gold cord'}]}),null);
  const broken=structuredClone(meta);broken.joints[0].hipLocal[0]=0;
  assert.equal(prepareSeatedRear(asset,broken),null);assert.equal(prepareSeatedRear(asset,undefined),null);
  const altered=fixture();altered.asset.nodes.find(v=>v.name==='J_Sec_R_SkirtBack2_04').parent=0;
  assert.equal(prepareSeatedRear(altered.asset,altered.meta),null);
});
test('pelvic translation is composed in model space only while seated on the desktop; other raw joint entries do not change',()=>{
  const {asset,meta}=fixture(),binding=prepareSeatedRear(asset,meta);
  const world=asset.nodes.map(I);world[0][12]=3;
  const normal=new Float32Array(16*17);for(let i=0;i<17;i++)normal.set(I(),i*16);
  const original=normal.slice(),out=normal.slice(),scratch=I(),pose=seated=>({activityPose:{seated},locomotion:'ground'});
  assert.equal(seatedRearWeight(pose(.02)),0);assert.equal(seatedRearWeight(pose(.14)),1);
  for(const [p,space] of [[pose(0),false],[{...pose(1),locomotion:'swim'},false],[pose(1),true],[pose(NaN),false]]){
    assert.equal(seatedRearPalette(binding,world,normal,p,out,scratch,space),null);
  }
  assert.equal(seatedRearPalette(binding,world,normal,pose(.08),out,scratch),out);
  assert.ok(Math.abs(out[16+12]-1.5)<1e-6);assert.ok(Math.abs(out[16+13]-.1)<1e-6);
  assert.deepEqual(out.subarray(0,16),original.subarray(0,16));assert.deepEqual(normal,original);
  assert.equal(seatedRearPalette(binding,world,normal,pose(.8),out,scratch),out);assert.ok(Math.abs(out[16+13]-.2)<1e-6);
});
