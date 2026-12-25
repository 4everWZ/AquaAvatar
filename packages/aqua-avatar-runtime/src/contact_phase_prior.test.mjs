import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createMotionEngine} from '../../motion-engine/index.mjs';
import {makeRockerProfile} from '../../motion-engine/stride_progression.mjs';
import {bindSoleRocker} from './sole_rocker_binding.mjs';
import {parseGlbBrowser} from './preview_gl.mjs';
import {evaluatePoseWorldMatrices as fk,getGroundSupportFootNodes} from './pose_rotations.mjs';
import {footSkinSamples,projectSupportAnchor} from './sole_probe.mjs';
import {contactPhaseCoefficients as coefficients} from './contact_phase_coefficients.mjs';
import {phaseArc,sourceBasis,evalCoeff,createPhasePrior} from './contact_phase_prior.mjs';

test('fitted turn and foot path share a continuous cycle with real landing boundaries',()=>{
  const arc={horizontal:coefficients.swingHorizontalResidual,vertical:coefficients.swingVerticalPolynomial,pitch:coefficients.swingPitchPolynomial};
  let previous=-1;
  for(let i=0;i<=120;i++){
    const u=i/120,p=phaseArc(u,arc);
    assert(p.advance>=previous-1e-9);previous=p.advance;
    assert(Number.isFinite(p.pitch));
    if(i>0&&i<120)assert(p.lift>0);else{assert(Math.abs(p.lift)<1e-8);assert.equal(p.advance,u);}
  }
  for(let start of [0,Math.PI/3,Math.PI]){
    const a=evalCoeff(coefficients.coef,sourceBasis(start)),b=evalCoeff(coefficients.coef,sourceBasis(start+2*Math.PI));
    assert(a.every((v,i)=>Math.abs(v-b[i])<1e-8));
  }
});

const folder=process.env.AQUA_REVIEW_MODELS;
for(const form of ['chibi','mature'])test(form+' uses its own torso/legs, one root and retires its airborne step on a retarget or interruption',
  {skip:!folder&&'requires the two ordinary rigs and navigation policy'},()=>{
  const asset=parseGlbBrowser(readFileSync(join(folder,form+'.glb')));
  const {calibration:cal,profiles}=bindSoleRocker(asset,makeRockerProfile);
  const nav=JSON.parse(readFileSync(join(folder,'navigation-policy.json'),'utf8')),dt=1/60,sc=cal.scale;
  const footNames=form==='chibi'?['J_Bip_L_Foot','J_Bip_R_Foot']:['foot.L','foot.R'];
  const feet=footNames.map(name=>asset.nodes.find(n=>n.name===name).i);
  const supportFeet=getGroundSupportFootNodes(asset.nodes),rest=fk(asset.nodes,{});
  for(const side of ['L','R'])assert.equal(rest[supportFeet[side]][12],cal.legs[side].ankle[0]);
  const supportSamples=footSkinSamples(asset,supportFeet,m=>/Patent shoes|Shoes_01_CLOTH/i.test(m?.name??''));
  const anchorChecks=new Set();
  for(const condition of ['retarget','interrupt']){
    const engine=createMotionEngine({navigationWeights:nav,routeSupportEnabled:true,requireRouteCalibration:true,restYaw:0,horizontalNavigationLimit:64});
    assert(engine.setRouteSupportFeet(cal,undefined,form==='mature',()=>createPhasePrior(asset,cal,profiles,coefficients,{form,freeArms:form==='chibi'})));
    const start=[0,0,-.5/sc];let target=[0,0,.5/sc];engine.relocate(start);engine.setIntent({prompt:'idle',spatialTarget:start});
    for(let i=0;i<27;i++)engine.step(dt);
    const go=()=>engine.setIntent({prompt:'慢慢走去看看',urgency:.33,mood:'curious',spatialTarget:target,gazeTarget:[target[0],.49,target[2]]});go();
    let changed=false,owned=0,settled=0,prevFeet,body=0,maxRootMismatch=0,maxShoeDelta=0;
    const wrists=['hand.L','hand.R'].map(n=>asset.nodes.find(node=>node.name===n)?.i);
    const wristRange=[0,0];let observedOwner=0;
    for(let i=0;i<850&&settled<39;i++){
      const f=engine.step(dt),r=f.rootPosition,c=f.footContacts,m=f.phaseMotion,o=f.routeSupport?.supportRoot;
      assert(c.L.planted||c.R.planted,'at least one contact throughout this ground route');
      if(o){owned++;maxRootMismatch=Math.max(maxRootMismatch,sc*Math.hypot(o.x-r[0],o.z-r[2]));}
      if(m){
        assert.equal(m.form,form);body++;
        assert(Object.hasOwn(m.orientations,form==='mature'?'chest':'J_Bip_C_Chest'));
        assert(!Object.keys(m.orientations).some(n=>/_(UpperArm|LowerArm|Hand)$|^(upper_arm|lower_arm|hand)\./.test(n)),'hands stay with their own solver');
        if(form==='mature')assert.notEqual(f.emptyHandLayout,1,'no Q wrist layout on Mature');
      }
      const w=fk(asset.nodes,f),now=feet.map(k=>[w[k][12]+r[0]*sc,w[k][13],w[k][14]+r[2]*sc]);
      if(m?.mode==='swing'&&m.u>.4&&m.u<.60){
        const side=['L','R'].find(s=>c[s].planted),swing=['L','R'].find(s=>!c[s].planted);
        if(side&&swing&&!anchorChecks.has(side)){
          // Orthographic diagnostic in physical model units: a suspended shoe
          // must not become the editor anchor when the other really supports.
          const anchor=projectSupportAnchor(supportSamples,w,p=>[p[0],-p[1]],c);
          assert.equal(anchor.kind,'sole '+side);
          assert(Math.abs(anchor.point[1])<.0035,`actual ${form} ${side} ground anchor ${anchor.point[1]}`);
          anchorChecks.add(side);
        }
      }
      if(form==='mature'&&m?.armLayout>.45){
        for(const side of ['L','R'])for(const dir of ['upper','lower'])assert(Math.abs(Math.hypot(...m.armReach[side][dir])-1)<1e-6);
        // Same pose, body root, contacts and phase. Removing only the arm
        // target must change the actual hanging wrists, never the two shoes.
        if(observedOwner++%8===0){
          const off=fk(asset.nodes,{...f,phaseMotion:{...m,armReach:undefined}});
          for(const k of feet)assert.deepEqual(w[k],off[k]);
          wrists.forEach((k,i)=>{wristRange[i]=Math.max(wristRange[i],Math.hypot(w[k][12]-off[k][12],w[k][13]-off[k][13],w[k][14]-off[k][14]));});
        }
      }
      if(prevFeet)for(let s=0;s<2;s++)maxShoeDelta=Math.max(maxShoeDelta,Math.hypot(...now[s].map((x,j)=>x-prevFeet[s][j])));
      prevFeet=now;
      if(!changed&&r[2]-start[2]>.18/sc&&m?.mode==='swing'&&m.u>.32&&m.u<.67){
        changed=true;target=[r[0]+(condition==='retarget'?.35/sc:0),0,r[2]];
        if(condition==='retarget')go();else assert(engine.interruptGroundRoute(target));
      }
      const close=sc*Math.hypot(r[0]-target[0],r[2]-target[2])<.004;
      if(changed&&c.L.planted&&c.R.planted&&close&&!m)settled++;else settled=0;
    }
    assert(changed&&owned>0&&body>0,condition);
    if(form==='mature')assert(wristRange.every(v=>v>.045),condition+' must release both actual walking wrists: '+wristRange);
    assert.equal(settled,39,condition+' kept a settled contact rather than replaying the old step');
    assert(maxRootMismatch<.00001,'skin host and common root are not integrated twice');
    assert(maxShoeDelta<.045,'no one-frame shoe jump at the observed retarget / cancel: '+maxShoeDelta);
  }
  assert.equal(anchorChecks.size,2,'both actual single-support sides reach the editor anchor');
});


test('Mature real folded wrist release hands the underlying read-intent channels back continuously',
  {skip:!folder&&'requires the actual Mature rig and navigation policy'},()=>{
  const asset=parseGlbBrowser(readFileSync(join(folder,'mature.glb')));
  const {calibration:cal,profiles}=bindSoleRocker(asset,makeRockerProfile);
  const nav=JSON.parse(readFileSync(join(folder,'navigation-policy.json'),'utf8')),dt=.0061;
  const wrists=['hand.R','hand.L'].map(name=>asset.nodes.find(n=>n.name===name).i),hip=asset.nodes.find(n=>n.name==='hips').i;
  const local=(w,k,y)=>{const x=w[k][12]-w[hip][12],z=w[k][14]-w[hip][14];return [Math.cos(y)*x-Math.sin(y)*z,w[k][13]-w[hip][13],Math.sin(y)*x+Math.cos(y)*z];};
  for(const sign of [-1,1]){
    const engine=createMotionEngine({navigationWeights:nav,routeSupportEnabled:true,requireRouteCalibration:true,restYaw:0,horizontalNavigationLimit:64,autoBlink:false});
    assert(engine.setRouteSupportFeet(cal,undefined,true,()=>createPhasePrior(asset,cal,profiles,coefficients,{form:'mature'})));
    let target=[0,0,0];engine.relocate(target);engine.setIntent({prompt:'idle',spatialTarget:target});
    for(let i=0;i<100;i++)engine.step(dt);
    // Same chart and roughly the actual 30% owner-menu interruption of the
    // native witness; not a forced clock or a fabricated phase payload.
    target=[sign*.641609,0,0];engine.setIntent({prompt:'慢慢走去看看',spatialTarget:target,urgency:.33,mood:'curious'});
    let requested=false,released=0,prev=null,previous=null,held=false,peak=0,rest=false;
    for(let i=0;i<1000;i++){
      const f=engine.step(dt),m=f.phaseMotion;
      const w=fk(asset.nodes,f),now=wrists.map(k=>local(w,k,f.rootYaw));
      if(previous?.phaseMotion&&!m){
        const step=Math.max(...now.map((v,j)=>Math.hypot(...v.map((x,k)=>x-prev[j][k]))));
        assert(step<.020,'actual wrist jumped at source release: '+step);
        released++;
      }
      if(prev&&requested&&!held)peak=Math.max(peak,...now.map((v,j)=>Math.hypot(...v.map((x,k)=>x-prev[j][k]))));
      if(!requested&&Math.abs(f.rootPosition[0]/target[0])>=.30&&m?.mode==='swing'&&m.armLayout>.5){
        requested=true;target=[f.rootPosition[0],0,f.rootPosition[2]];
        assert(engine.interruptGroundRoute(target));engine.setIntent({prompt:'read',spatialTarget:target});
      }
      if(requested&&!held&&f.activityPose.read>.95){
        assert(!m&&!f.routeSupport.active&&f.footContacts.L.planted&&f.footContacts.R.planted);
        held=true;engine.setIntent({prompt:'idle',spatialTarget:target});
      }
      if(held&&f.activityPose.read<.001&&!m){rest=true;break;}
      prev=now;previous=f;
    }
    assert(requested&&released===1&&held&&rest,'source, reading, and original rest all observed');
    assert(peak<.035,'abrupt hand preparation during interrupted route: '+peak);
  }
});
