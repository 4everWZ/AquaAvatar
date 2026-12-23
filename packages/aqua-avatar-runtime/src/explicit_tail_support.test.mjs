import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {parseGlbBrowser} from './preview_gl.mjs';
import {evaluatePoseWorldMatrices,createCaudalFrameLimiter} from './pose_rotations.mjs';
import {createMotionEngine} from '../../motion-engine/index.mjs';

for(const form of ['chibi','mature']){
  const file=new URL('../../../.local/reviews/volume-graft/'+form+'/water-silk/Aqua.glb',import.meta.url);
  test(form+' explicit tail support has real surface contact and releases for competing actions',{skip:!fs.existsSync(file)},()=>{
    const asset=parseGlbBrowser(fs.readFileSync(file));
    const n=name=>asset.nodes.findIndex(x=>x.name===name);
    const stationary=(form==='chibi'?['J_Bip_C_Hips','J_Opt_C_FoxTail1_01','J_Bip_L_Foot','J_Bip_R_Foot']:['hips','Aqua_caudal_01','foot.L','foot.R']).map(n);
    assert.ok(stationary.every(i=>i>=0));
    for(const trigger of ['release','touch','walk','sit','intent']){
      const e=createMotionEngine({autoBlink:false}),limiter=createCaudalFrameLimiter(asset);
      e.setIntent({prompt:'idle',mood:'calm',spatialTarget:[0,0,0]});
      let raw,f;
      for(let t=0;t<240;t++){raw=e.step(1/60);f=limiter.apply(raw,1/60);}
      const baseline=evaluatePoseWorldMatrices(asset.nodes,f);
      assert.equal(limiter.support(f,baseline).established,false);
      assert.equal(e.setTailSupport(true),true);
      let first=-1,held=0;
      for(let tick=0;tick<=275;tick++){
        if(tick===185){
          if(trigger==='release')e.setTailSupport(false);
          if(trigger==='touch')e.noteTouch('tail');
          if(trigger==='walk')e.setTarget([.8,0,.4]);
          if(trigger==='sit')e.setIntent({prompt:'sit',spatialTarget:[0,0,0]});
          if(trigger==='intent')e.setTailIntent({lift:1,extension:1});
        }
        raw=e.step(1/60);f=limiter.apply(raw,1/60);
        const world=evaluatePoseWorldMatrices(asset.nodes,f),contact=limiter.support(f,world);
        assert.equal(limiter.apply(raw,1/60),f);
        assert.deepEqual(limiter.support(f,world),contact);
        if(tick>=185)assert.equal(contact.established,false);
        else if(contact.established){
          if(first<0)first=tick/60;
          held++;
          assert.ok(contact.minima.every(y=>y>=0&&y<=.003));
          assert.ok(contact.speed<=.015);
          for(const i of stationary)for(let k=12;k<15;k++)assert.ok(Math.abs(world[i][k]-baseline[i][k])<.00001);
        }
      }
      assert.ok(first>=1&&first<=2.9,trigger+' '+first);
      assert.ok(held>=10);
      assert.equal(f.caudalKinematic.supportWeight,0);
    }
  });
}
