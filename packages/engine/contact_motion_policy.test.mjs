import test from 'node:test';
import assert from 'node:assert/strict';
import {PluginHub,PluginRegistry} from './plugin_hub.mjs';
import {installContactMotionPolicy} from './contact_motion_policy.mjs';
import {regionalContact} from '../../plugins/motion/regional_contact.mjs';
import {createCheekPhrase} from '../motion-engine/cheek_phrase.mjs';
import {createQCourtesy} from '../motion-engine/q_courtesy.mjs';
import {createMotionEngine} from '../motion-engine/index.mjs';

const alternate=(id,choose)=>({meta:{id,name:id,domain:'motion_policy',capabilities:['contact:free_hand']},choose});
const quiet=()=>({locomotion:'ground',rootVelocity:[0,0,0],footContacts:{L:{planted:true},R:{planted:true}},activityPose:{}});
const actual=(p,n=1)=>{let f;for(let i=0;i<n;i++)f=p.apply(quiet(),1/60);return f;};
const tap=(p,side='R')=>p.offer({region:'face',side,gesture:'tap'},.8);
const rub=p=>p.offer({region:'face',side:'R',gesture:'rub',dwellMs:520},.5);

test('real calibrated engine only requests the registered free-arm decision on settled regional contact',()=>{
 const hub=new PluginHub(),policy=installContactMotionPolicy(hub,[regionalContact],regionalContact.meta.id);
 const engine=createMotionEngine({autoBlink:false,restYaw:0});engine.setIntent({prompt:'idle',spatialTarget:[0,0,0]});
 engine.setCheekPhraseEnabled(['R'],policy.acquire);for(let i=0;i<180;i++)engine.step(1/60);
 const input={region:'face',side:'R',gesture:'rub',dwellMs:512,attentionOnly:true};
 assert.ok(engine.noteTouch('pet',input));
 let f;for(let i=0;i<77;i++)f=engine.step(1/60);
 assert.equal(f.cheekPhrase.phase,'hold');assert.equal(f.cheekPhrase.policy,'regional_contact');
 assert.equal(f.cheekPhrase.policyGeneration,hub.getRegistry('motion_policy').generation('regional_contact'));
 // Revoking the strategy lets a raised hand leave smoothly. It cannot acquire another arm, or replay.
 hub.setEnabled('motion_policy','regional_contact',false);
 let release=engine.step(1/60);assert.equal(release.cheekPhrase.phase,'return');assert.ok(release.cheekPhrase.weight>.95);
 assert.ok(engine.noteTouch('pet',{...input,region:'torso',gesture:'tap'})); // separate local reflex stays alive
 for(let i=0;i<48;i++)f=engine.step(1/60);
 assert.equal(f.cheekPhrase,undefined);assert.ok(f.tactile);
 hub.setEnabled('motion_policy','regional_contact',true);
 for(let i=0;i<40;i++)assert.equal(engine.step(1/60).cheekPhrase,undefined);
});

test('three spaced actual cheek receipts are a bout even after global tactile arousal fades; a stale or other patch cannot count',()=>{
 const hub=new PluginHub(),port=installContactMotionPolicy(hub,[regionalContact],regionalContact.meta.id);
 const p=createCheekPhrase();p.enable(['R'],port.acquire);
 const given=(region='face')=>p.offer({region,side:'R',gesture:'tap'},0);
 given();actual(p,166);given();assert.equal(actual(p,166).cheekPhrase,undefined);
 given();assert.equal(actual(p).cheekPhrase.phase,'notice');
 for(const breakBout of [()=>actual(p,214),()=>given('hair')]){
   p.reset();given();actual(p,166);given();breakBout();given();assert.equal(actual(p).cheekPhrase,undefined);
 }
});

test('separate histories on select, config, replace or revoke; a partial bout cannot borrow an old grant',()=>{
 const hub=new PluginHub(),alt=alternate('second_response',regionalContact.choose);
 const port=installContactMotionPolicy(hub,[regionalContact,alt],regionalContact.meta.id),p=createCheekPhrase();p.enable(['R'],port.acquire);
 const domain=hub.getRegistry('motion_policy');
 for(const change of [()=>hub.setConfig('motion_policy','regional_contact',{on:'repeated_touch'}),()=>domain.register(regionalContact,{replace:true}),()=>{hub.setEnabled('motion_policy','regional_contact',false);hub.setEnabled('motion_policy','regional_contact',true);},
  ()=>{port.select('second_response');port.select('regional_contact');}]){
   p.reset();tap(p);tap(p);change();tap(p);assert.equal(actual(p).cheekPhrase,undefined);
   tap(p);tap(p);assert.equal(actual(p).cheekPhrase.phase,'notice');
 }
 p.reset();rub(p);hub.setConfig('motion_policy','regional_contact',{on:'deliberate_rub'});assert.equal(actual(p).cheekPhrase,undefined);
 for(let i=0;i<4;i++)tap(p);assert.equal(actual(p).cheekPhrase,undefined);
 rub(p);assert.equal(actual(p).cheekPhrase.phase,'notice');
 p.reset();tap(p);tap(p);hub.registerRegistry('motion_policy',new PluginRegistry('motion_policy',{trackGrants:true}));tap(p);assert.equal(actual(p).cheekPhrase,undefined);
});

test('failing policy, unsupported actions and a synchronous self-revocation do not acquire a hand; a sibling can still respond',()=>{
 const hub=new PluginHub();let observed=0;const p=createCheekPhrase();
 const bad=alternate('bad_contact',()=>{throw Error('optional response failed');});
 const wrong=alternate('wrong_action',()=>({system:'move_window'}));
 const stale=alternate('self_revoke',()=>{hub.setEnabled('motion_policy','self_revoke',false);return 'near_face';});
 const other=alternate('other',c=>{observed++;assert.deepEqual(Object.keys(c).sort(),['continued','count','dwellMs','gesture','guarded','region','side']);return 'near_face';});
 const port=installContactMotionPolicy(hub,[bad,wrong,stale,other],'bad_contact');p.enable(['R'],port.acquire);
 rub(p);assert.equal(actual(p).cheekPhrase,undefined);assert.equal(hub.listAllHealth('motion_policy').find(h=>h.plugin_id==='bad_contact').status,'degraded');
 assert.equal(port.select('does_not_exist'),false);
 for(const id of ['wrong_action','self_revoke']){port.select(id);rub(p);assert.equal(actual(p).cheekPhrase,undefined);}
 port.select('other');tap(p,'L');assert.equal(actual(p).cheekPhrase,undefined);assert.equal(observed,0);
 rub(p);assert.equal(actual(p).cheekPhrase.policy,'other');assert.equal(observed,1);
 p.enable([],port.acquire);rub(p);assert.equal(actual(p).cheekPhrase,undefined);assert.equal(observed,1);
});

test('Q grooming uses the selected independent regional decision and loses a current/pending lease on revoke or replacement',()=>{
 const hub=new PluginHub(),alt={meta:{id:'groom_off',name:'No grooming',domain:'motion_policy',capabilities:['contact:groom']},choose:()=>null};
 const port=installContactMotionPolicy(hub,[regionalContact,alt],regionalContact.meta.id);
 const engine=createMotionEngine({autoBlink:false,restYaw:0});engine.setIntent({prompt:'idle',spatialTarget:[0,0,0]});for(let i=0;i<180;i++)engine.step(1/60);
 const input={source:'passive-skin',posture:'idle',region:'hair',side:'L',gesture:'rub',dwellMs:585,tempo:.18,mood:'calm'};
 const tick=n=>{let f;for(let i=0;i<n;i++)f=engine.step(1/60);return f;};
 const reset=()=>{engine.clearTouch({hard:true});engine.setQAffectionEnabled(true,()=>port.acquire('contact:groom'));};
 // No bound model, no Q decision, but the old local touch still works.
 engine.passiveTouch(input);assert(!tick(12).qAffection);reset();
 engine.passiveTouch(input);const peak=tick(39).qAffection;
 assert(peak?.weight>.95&&peak.policy==='regional_contact');
 assert.equal(peak.policyGeneration,hub.getRegistry('motion_policy').generation('regional_contact'));
 hub.setEnabled('motion_policy','regional_contact',false);
 const ret=tick(1).qAffection;assert(ret?.phase==='return'&&ret.weight>.9);
 assert(!tick(42).qAffection);hub.setEnabled('motion_policy','regional_contact',true);
 assert(!tick(20).qAffection);
 // Invalidations between confirmed recognition and first actual physical tick.
 const domain=hub.getRegistry('motion_policy');
 for(const change of [()=>hub.setConfig('motion_policy','regional_contact',{groom:'off'}),
   ()=>domain.register(regionalContact,{replace:true}),()=>port.select('groom_off'),
   ()=>{hub.setEnabled('motion_policy','regional_contact',false);hub.setEnabled('motion_policy','regional_contact',true);}]){
   port.select('regional_contact');hub.setConfig('motion_policy','regional_contact',{groom:'gentle_lean'});reset();
   engine.passiveTouch(input);change();assert(!tick(1).qAffection);
 }
 // Replacing the selected strategy really changes behavior. Restoring an
 // enabled generation alone does not replay the old input.
 port.select('groom_off');reset();engine.passiveTouch(input);assert(!tick(30).qAffection);
 port.select('regional_contact');hub.setConfig('motion_policy','regional_contact',{groom:'gentle_lean'});assert(!tick(30).qAffection);
 reset();engine.passiveTouch(input);assert(tick(25).qAffection);
 engine.setQAffectionEnabled(false);assert(!tick(1).qAffection); // form hard retirement
});

test('optional confirmed social visit uses one revocable strategy without changing existing hover or contact',async()=>{
 const hub=new PluginHub(),port=installContactMotionPolicy(hub,[regionalContact],regionalContact.meta.id),e=createMotionEngine({autoBlink:false,restYaw:0});
 e.setIntent({prompt:'idle',spatialTarget:[0,0,0]});e.setQCourtesyEnabled(true,()=>port.acquire('social:acknowledge_visit'));for(let i=0;i<240;i++)e.step(1/60);
 const visit={kind:'visit',source:'passive-visit',gesture:'hover',serial:1,region:'shoulder',side:'L',dwellMs:1200,mood:'calm'};
 assert.equal(e.offerQCourtesy(visit,()=>true),false);assert.equal(e.qCourtesyActive(),false);
 hub.setConfig('motion_policy','regional_contact',{visit:'courtesy'});
 assert.equal(e.offerQCourtesy({...visit,serial:2,side:null},()=>true),false);assert.equal(e.offerQCourtesy({...visit,serial:2},()=>false),false);
 assert.ok(e.offerQCourtesy({...visit,serial:3},()=>true));assert(e.qCourtesyActive());
 assert.equal(e.noteFlukePop(),false);assert(e.qCourtesyActive()); // A concurrent toy contact is not a person interrupting.
 for(let i=0;i<84;i++){const f=e.step(1/60);assert.equal(f.qCourtesy.side,'L');assert.equal(f.tactile,undefined);}
 hub.setEnabled('motion_policy','regional_contact',false);assert.equal(e.step(1/60).qCourtesy.phase,'release');
 const returned=e.releaseQCourtesy();e.setIntent({prompt:'read',spatialTarget:[0,0,0]});
 for(let i=0;e.qCourtesyActive()&&i<35;i++)assert.equal(e.step(1/60).activityPose.read,0);
 assert.equal(await returned,true);assert(!e.qCourtesyActive());
 hub.setEnabled('motion_policy','regional_contact',true);for(let i=0;i<80;i++)e.step(1/60);assert(e.getState().frame.activityPose.read>.95);
 assert.equal(e.offerQCourtesy({...visit,serial:4},()=>true),false);
 e.setQCourtesyEnabled(false);assert.equal(e.getState().frame.qCourtesy,undefined);
});

test('new real no-button rub retains fast tactile response but cannot acquire a competing whole-body courtesy/groom phrase',()=>{
 const hub=new PluginHub(),port=installContactMotionPolicy(hub,[regionalContact],regionalContact.meta.id),e=createMotionEngine({restYaw:0,autoBlink:false});
 hub.setConfig('motion_policy','regional_contact',{visit:'courtesy'});
 e.setIntent({prompt:'idle',spatialTarget:[0,0,0]});e.setQCourtesyEnabled(true,()=>port.acquire('social:acknowledge_visit'));e.setQAffectionEnabled(true,()=>port.acquire('contact:groom'));for(let i=0;i<240;i++)e.step(1/60);
 assert(e.offerQCourtesy({kind:'visit',source:'passive-visit',gesture:'hover',serial:1,side:'L',region:'shoulder',dwellMs:1200,mood:'calm'},()=>true));
 for(let i=0;i<84;i++)e.step(1/60);
 assert(e.passiveTouch({region:'hair',side:'R',gesture:'rub',source:'passive-skin',posture:'idle',dwellMs:500,tempo:.25,mood:'calm'}));
 let f=e.step(1/60);assert.equal(f.qCourtesy.phase,'release');assert.equal(f.tactile.region,'hair');
 let amount=f.tactile.amount;for(let i=0;i<45;i++){f=e.step(1/60);assert.equal(f.qAffection,undefined);amount=Math.max(amount,f.tactile?.amount??0);}
 assert(amount>.2);assert(!e.qCourtesyActive());
});

test('a planted flag without a measured foot height does not start a visit', () => {
  const q = createQCourtesy();
  q.enable(true, () => { throw Error('unconfirmed support must not request a policy'); });
  const contact = {kind:'visit', source:'passive-visit', gesture:'hover', serial:1, region:'sleeve',
    side:'L', dwellMs:1200, mood:'calm'};
  assert.equal(q.offer(contact, quiet(), () => true), false);
  assert.equal(q.active(), false);
});
