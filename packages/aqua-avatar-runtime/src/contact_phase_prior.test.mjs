import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createMotionEngine} from '../../motion-engine/index.mjs';
import {makeRockerProfile} from '../../motion-engine/stride_progression.mjs';
import {bindSoleRocker} from './sole_rocker_binding.mjs';
import {parseGlbBrowser} from './preview_gl.mjs';
import {evaluatePoseWorldMatrices as fk} from './pose_rotations.mjs';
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
});
