import test from 'node:test';
import assert from 'node:assert/strict';
import {createEmbodiedTouch} from './embodied_touch.mjs';
import {createTouchResponse} from './touch_response.mjs';
const sample=(touch,dt=.14,opt={},state={})=>{
  if(dt)touch.step(dt);
  return touch.apply({locomotion:'ground',footContacts:{L:{planted:true},R:{planted:true}},activityPose:{},...state},opt);
};
function first(region,side='L',other={}){
  const t=createEmbodiedTouch();assert.ok(t.offer({region,side,gesture:'tap',...other}));return sample(t);
}
test('opposite actual surface side mirrors facial response, while an exactly central face press still gives a short shake',()=>{
  assert.ok(first('face','L').headYaw*first('face','R').headYaw<0);
  const t=createEmbodiedTouch();t.offer({region:'face',side:null});const a=sample(t,.10),b=sample(t,.37);
  assert.ok(Math.abs(a.headYaw)>.08&&a.headYaw*b.headYaw<0);assert.equal(a.tactile.side,null);
  const quiet=sample(t,4);assert.equal(quiet.tactile,undefined);
});
test('finger contact over hand, foot, fin, and leaf yields distinct safe postural channels; held book keeps arm and pelvis owners',()=>{
  const hand=first('hand','L'),foot=first('foot','R'),fin=first('fin','R'),leaf=first('leaf','L');
  assert.ok(hand.armPitchL<-.15&&!hand.armPitchR);
  assert.ok(foot.headPitch>.07&&foot.tactile.lateral<-.006&&leaf.chestYaw<0);
  assert.ok(fin.headRoll<-.07&&Math.abs(fin.headRoll)>Math.abs(foot.headRoll));
  const t=createEmbodiedTouch();t.offer({region:'sleeve',side:'L'});
  const book=sample(t,.12,{}, {activityPose:{read:1,seated:1},armPitchL:.45,chestPitch:.15});
  assert.equal(book.armPitchL,.45);assert.equal(book.chestPitch,.15);assert.equal(book.tactile.lateral,0);
  const held=sample(t,.01,{hold:true},{armPitchL:.62});assert.equal(held.armPitchL,.62);
});
test('recent repeated contact produces a guarded response; release falls quiet and unrelated hover has no touch tolerance cost',()=>{
  const t=createEmbodiedTouch();assert.equal(t.offer({region:'camera'}),false);
  t.offer({region:'hair',side:'R',gesture:'rub'});assert.ok(sample(t,.13).headRoll>0);
  for(let i=0;i<8;i++){t.offer({region:'hair',side:'R',gesture:'rub'});sample(t,.22);}
  const guarded=sample(t,.01);assert.ok(guarded.tactile.guarded>.4);assert.ok(guarded.headRoll<0);
  sample(t,30);t.offer({region:'hair',side:'R',gesture:'rub'});assert.equal(sample(t,.15).tactile.guarded,0);
  const h=createEmbodiedTouch();for(let i=0;i<8;i++){h.offer({region:'hair',side:'R',gesture:'hover'});sample(h,.1);}
  h.offer({region:'fin',side:'R'});const after=sample(h,.2);assert.equal(after.tactile.guarded,0);
});
test('a local leaf press does not ask for the large caudal shaft reaction',()=>{
  const shaft=createTouchResponse(),leaf=createTouchResponse();
  assert.ok(shaft.accept('tail',{region:'shaft'}));assert.ok(leaf.accept('tail',{region:'leaf',side:'R'}));
  const x=shaft.step(.12),y=leaf.step(.12);assert.ok(y[0]>0&&y[0]<x[0]*.4);
});

test('a deliberate central stroke bends fore/aft; repeated real-bout spacing can produce and then release a guarded posture',()=>{
  const t=createEmbodiedTouch();
  t.offer({region:'hair',side:null,gesture:'rub',dwellMs:280,tempo:.5});
  const first=sample(t,.1);assert.ok(first.headPitch>.045&&Math.abs(first.headRoll??0)<1e-8);
  let guarded=0;
  for(const dt of [.8,.83]){
    sample(t,dt);t.offer({region:'hair',side:null,gesture:'rub',dwellMs:1650,tempo:.5,continuation:true});
    guarded=Math.max(guarded,sample(t,.12).tactile.guarded);
  }
  assert.ok(guarded>.14,'continuing to touch the same patch can elicit withdrawal');
  sample(t,25);t.offer({region:'hair',side:null,gesture:'tap'});assert.equal(sample(t,.15).tactile.guarded,0);
  const taps=createEmbodiedTouch();let later=0;
  for(let n=0;n<5;n++){taps.offer({region:'face',side:'R',gesture:'tap'});later=Math.max(later,sample(taps,.13).tactile.guarded);sample(taps,2.05);}
  assert.ok(later>.12,'accepted physical clicks 2.18s apart still matter');
});

test('a midline torso touch recruits free hands without inventing an anatomical side or borrowing a held prop',()=>{
  const t=createEmbodiedTouch();t.offer({region:'torso',side:null,gesture:'tap'});
  const idle=sample(t,.13);assert.equal(idle.tactile.side,null);assert.ok(idle.tactile.shelter>.4);assert.equal(idle.tactile.lateral,0);
  for(const state of [{activityPose:{read:1,seated:1}},{activityPose:{nap:1}},{toyReach:{side:'R'}},{ownedForearmSupport:{authorized:true}}]){
    assert.equal(sample(t,0,{},state).tactile.shelter,0);
  }
  const h=createEmbodiedTouch();h.offer({region:'torso',gesture:'hover'});assert.equal(sample(h,.1).tactile.shelter,0);
  assert.equal(sample(t,5).tactile,undefined);
});
