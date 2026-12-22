import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createMotionEngine } from '../../motion-engine/index.mjs';
import { parseGlbBrowser } from './preview_gl.mjs';
import { evaluatePoseWorldMatrices, prepareTailFloorSamples, getActivityAnchors, faceWeights } from './pose_rotations.mjs';

const local = new URL('../../../.local/models/', import.meta.url);
const distance = (a, b) => Math.hypot(...a.map((v,i)=>v-b[i]));
const pos = (world,i) => Array.from(world[i].slice(12,15));
const modelFiles = ['chibi','mature'].map(form=>({
  form, path: new URL(`${form}_milestones/r18_flow/aqua_${form}_r18_flow.glb`,local),
})).filter(model=>fs.existsSync(model.path));

test('one eyelid closure per rig, with independent wink overrides preserved', () => {
  for (const name of ['Fcl_EYE_Close','EA_blink']) {
    const targets = [{name},{name:'eyeBlinkLeft'},{name:'EA_blink_L'}];
    const bs = faceWeights(targets,{blink:1,Eye_Peek_Curious:.5});
    assert.equal(bs[name],1);
    assert.equal(bs.blink,0);
    assert.equal(bs.Eye_Peek_Curious,0);
    const wink = {eyeBlinkLeft:.4,blink:.1};
    assert.equal(faceWeights(targets,wink),wink);
  }
});

test('actual imported eye joints obey their own closure, not the opposite lid or duplicate blink weight', {
  skip: !modelFiles.length && 'requires local r18 model(s)',
}, () => {
  for (const {form,path} of modelFiles) {
    const {nodes} = parseGlbBrowser(fs.readFileSync(path)), ids = ['L','R'].map(side => nodes.findIndex(n =>
      ['eye.' + side, 'Eye_' + side, 'J_Adj_' + side + '_FaceEye'].includes(n.name)));
    assert.ok(ids.every(i=>i>=0), form);
    const gaze = {yaw:.4,pitch:-.23};
    const solve = (g,blendShapes) => evaluatePoseWorldMatrices(nodes, {gaze:g,blendShapes});
    const delta = (a,b,id) => Math.max(...a[id].map((v,j)=>Math.abs(v-b[id][j])));
    const neutral = solve({yaw:0,pitch:0},{}), open = solve(gaze,{});
    for (const [side,i] of [['L',0],['R',1]]) {
      for(const channel of ['EA_blink_'+side,i===0?'eyeBlinkLeft':'eyeBlinkRight']) {
        const wink=solve(gaze,{[channel]:1});
        assert.ok(delta(wink,neutral,ids[i])<1e-6,form+' occluded eye keeps rest direction: '+channel);
        assert.ok(delta(wink,open,ids[1-i])<1e-6,form+' open eye retains gaze: '+channel);
      }
      const single=solve(gaze,{blink:.5}), same=solve(gaze,{blink:.5,eyeBlinkLeft:.5,eyeBlinkRight:.5});
      assert.ok(delta(single,same,ids[i])<1e-6,form+' bilateral closure is not applied twice');
      assert.ok(delta(open,neutral,ids[i])>1e-3,form+' positive control: open eye really turns');
    }
  }
});

test('activity requests continuously enter, interrupt and leave support pose', () => {
  const motion = createMotionEngine();
  const target = [0,0,0];
  motion.setIntent({prompt:'sit',spatialTarget:target});
  let previous = 0;
  for (let tick=0;tick<40;tick++) {
    const f = motion.step(1/60);
    assert.ok(f.activityPose.seated >= previous && f.activityPose.seated-previous<.10);
    previous = f.activityPose.seated;
  }
  motion.setIntent({prompt:'idle',spatialTarget:target});
  const before=motion.getState().frame.activityPose.seated;
  const first=motion.step(1/60).activityPose.seated;
  assert.ok(Math.abs(first-before)<.10);
  for(let i=0;i<180;i++) motion.step(1/60);
  assert.ok(motion.getState().frame.activityPose.seated<.001);
});

test('both real rigs sit, hold reading pose, eat, nap and stand using continuous FK', {
  skip: !modelFiles.length && 'requires local r18 models',
}, () => {
  const weightsPath=new URL('navigation-policy.json',local);
  const navigationWeights=fs.existsSync(weightsPath)?JSON.parse(fs.readFileSync(weightsPath,'utf8')):undefined;
  const motion=createMotionEngine({navigationWeights});
  const rigs=modelFiles.map(({form,path})=>{
    const asset=parseGlbBrowser(fs.readFileSync(path));
    prepareTailFloorSamples(asset);
    const names=form==='chibi'?['J_Bip_C_Hips','J_Bip_L_UpperLeg','J_Bip_L_LowerLeg','J_Bip_L_Foot','J_Bip_R_UpperLeg','J_Bip_R_LowerLeg','J_Bip_R_Foot']
      :['hips','upper_leg.L','lower_leg.L','foot.L','upper_leg.R','lower_leg.R','foot.R'];
    const ids=names.map(name=>asset.nodes.findIndex(node=>node.name===name));
    assert.ok(ids.every(i=>i>=0));
    const rest=evaluatePoseWorldMatrices(asset.nodes,{});
    return {form,asset,ids,rest,previous:undefined,bites:[],handGap:0};
  });
  for (const action of ['sit','read','eat','nap','idle']) {
    motion.setIntent({prompt:action,spatialTarget:[0,0,0],mood:'calm'});
    let frame;
    for (let tick=0;tick<240;tick++) {
      frame=motion.step(1/60);
      assert.ok(distance(frame.rootPosition,[0,0,0])<.01);
      for (const rig of rigs) {
        const world=evaluatePoseWorldMatrices(rig.asset.nodes,frame);
        assert.ok(world.every(matrix=>matrix.every(Number.isFinite)));
        const pelvis=pos(world,rig.ids[0]);
        if(rig.previous)assert.ok(distance(pelvis,rig.previous)<.035,'pelvis jumped');
        rig.previous=pelvis;
        const anchors=getActivityAnchors(rig.asset.nodes,world,frame);
        assert.ok(anchors && anchors.hands.flat().every(Number.isFinite));
        if(action==='eat'&&tick>90)rig.bites.push(distance(anchors.hands[1],anchors.mouth));
        if(tick!==239)continue;
        if(action==='idle') {
          assert.ok(Math.abs(pelvis[1]-pos(rig.rest,rig.ids[0])[1])<.01);
        } else {
          assert.ok(pos(rig.rest,rig.ids[0])[1]-pelvis[1]>.09,'pelvis did not lower');
          for(const i of [1,4]) {
            const hip=pos(world,rig.ids[i]),knee=pos(world,rig.ids[i+1]);
            assert.ok(knee[2]-hip[2]>.88*distance(hip,knee),'thigh never became seated');
            assert.ok(Math.abs(pos(world,rig.ids[i+2])[1]-pos(rig.rest,rig.ids[i+2])[1])<.002);
          }
          assert.ok(anchors.seat[1]<pelvis[1]&&anchors.seat[1]>0);
        }
        if(action==='read') {
          rig.handGap=distance(...anchors.hands);
          assert.ok(rig.handGap>.05&&rig.handGap<.30,'book grasp missing');
          assert.ok(frame.gaze.pitch>.12);
        }
        if(action==='sit') {
          const chestIndex=rig.asset.nodes.findIndex(n=>['J_Bip_C_Chest','chest'].includes(n.name));
          const chestAt = breath => pos(evaluatePoseWorldMatrices(rig.asset.nodes,
            {...frame,secondary:{...frame.secondary,breath}}),chestIndex);
          const rise=chestAt(1)[1]-chestAt(0)[1];
          assert.ok(rise>.002 && rise<.007, 'breathing should lift the chest a few millimeters');
        }
        if(action==='eat') {
          const peak=Math.max(...rig.bites),near=Math.min(...rig.bites);
          assert.ok(peak-near>.10,'hand did not move to mouth');
          assert.ok(near<.08,'snack failed to approach mouth');
        }
        if(action!=='idle')assert.ok(Math.abs(frame.headPitch+frame.chestPitch+frame.spinePitch)<.01);
        if(action==='nap')assert.ok(frame.blendShapes.blink>.90);
      }
    }
  }
});
