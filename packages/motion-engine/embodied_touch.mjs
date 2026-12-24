// Event-driven physical touch. A visible, confirmed local surface supplies the
// region and anatomical side; no mouse pressure, camera contents or chat facts
// are inferred. World/actor services remain the only life and permission owners.
const regions=new Set(['crown','face','fin','hair','torso','shoulder','sleeve','hand','skirt','leg','foot','shaft','leaf']);
const clamp=(x,l,h)=>Math.max(l,Math.min(h,x));
const smooth=(x)=>{x=clamp(x,0,1);return x*x*(3-2*x);};
const inert=Object.freeze({});
export function createEmbodiedTouch(){
  const events=[];let stimulation=0,centerFaceTurn=1;
  function clear(){events.length=0;stimulation=0;centerFaceTurn=1;}
  function offer(options={}){
    const {region,side=null,gesture='tap'}=options;
    if(!regions.has(region)||!['tap','rub','hold','hover'].includes(gesture)||![null,'L','R'].includes(side))return false;
    // A glance spends no tactile tolerance. Close repeated presses/rubs elicit a
    // guarded withdrawal, then natural recovery; no penalty or persistent score.
    const gazeOnly=gesture==='hover';
    const duration=clamp(Number(options.dwellMs)||0,0,1500)/1500;
    const fidget=gazeOnly?0:Math.max(options.mood==='pouty'?.42:0,smooth((stimulation-.45)/.65));
    if(!gazeOnly)stimulation=Math.min(5,stimulation+({rub:.72,hold:.77,tap:.62}[gesture]??0)+duration*.17);
    // A continuing stroke carries a lower sustained impulse than first contact;
    // tempo describes screen motion only. Prolonged contact may be refused for
    // this bout without magnifying the whole body or starting another greeting.
    const continuing=gesture==='rub'&&options.continuation===true;
    const tempo=clamp(Number.isFinite(options.tempo)?options.tempo:.5,0,1);
    const intensity=gazeOnly?.32:gesture==='rub'?(continuing?.62:.79)+.15*duration+.09*tempo:gesture==='hold'?.61+.14*duration:.95;
    const existing=events.find(e=>e.region===region&&e.side===side);
    if(existing){
      // Preserve current displacement even when a second tap arrives during
      // recovery: add a bounded impulse, never restart at a neutral keyframe.
      existing.drive=Math.min(1.25,existing.drive*.52+intensity);existing.age=0;existing.fidget=fidget;
      existing.gesture=gesture;
    }else{
      if(events.length===4)events.splice(events.reduce((j,e,i)=>e.amount+e.drive<events[j].amount+events[j].drive?i:j,0),1);
      if(region==='face'&&side===null)centerFaceTurn*=-1;
      events.push({region,side,gesture,amount:0,drive:intensity,age:0,fidget,centerTurn:centerFaceTurn});
    }
    return true;
  }
  function step(dt){
    if(!(dt>0&&Number.isFinite(dt)))return;
    stimulation*=Math.exp(-dt/4.6);
    const a=Math.exp(-dt/.29),b=Math.exp(-dt/.062);
    for(let i=events.length-1;i>=0;i--){
      const e=events[i];e.age+=dt;e.amount=e.amount*b+e.drive*(a-b)/(1-.062/.29);e.drive*=a;
      if(e.amount<.00065&&e.drive<.00065)events.splice(i,1);
    }
  }
  function apply(frame,opts={}){
    if(!events.length)return frame;
    const act=frame.activityPose??inert, carried=Math.max(act.read??0,act.eat??0),seated=act.seated??0,nap=act.nap??0;
    const held=opts.hold===true||!!frame.ownedForearmSupport||!!frame.ownedForearmEgress||!!frame.toyReach;
    const handsFree=held?0:1-smooth(carried),trunk=held?0:handsFree*(1-.70*seated), awake=1-.77*nap;
    const plantedBoth=frame.locomotion==='ground'&&frame.footContacts?.L?.planted&&frame.footContacts?.R?.planted;
    const add=(name,v,max)=>{frame[name]=clamp((frame[name]??0)+v,-max,max);};
    let active=null,guard=0,lateral=0;
    for(const e of events){
      const {region,side,gesture,age,fidget}=e;
      const s=side==='L'?-1:side==='R'?1:0;
      const val=clamp(e.amount*awake,0,1), away=1-2*fidget;
      if(val<.0002)continue;
      if(!active||e.amount>active.amount)active=e;
      // Texture or button hover is attention only, never a pretend impulse.
      if(gesture==='hover'){
        if(!opts.hasGaze){add('headYaw',s*val*.19,.87);add('headPitch',-val*.032,.58);}
        continue;
      }
      let head=0,tilt=0,nod=0,chest=0,tuck=0,arm=0,sway=0;
      switch(region){
        case 'face':
          // One move away and one shorter counterturn beyond neutral, then settle.
          head=-(s||e.centerTurn)*(.24+.23*fidget)*(1-1.7*smooth((age-.12)/.30));nod=-.032;tilt=-s*.077;tuck=-.043;break;
        case 'fin': head=-s*(.095+.14*fidget);tilt=-s*(.16+.075*fidget);chest=s*.046;tuck=-.018;break;
        case 'crown':case 'hair':
          head=s*(.08*away-.17*fidget);tilt=s*(gesture==='rub'?.21:.135)*away;
          // A centred contact with the top/back of the hair has no invented
          // left or right roll. Lower the crown slightly and let its locks lag.
          nod=s?.03*away:(region==='hair'?.125:.085)*away;tuck=.026;break;
        case 'hand':case 'sleeve':case 'shoulder':
          head=s*(region==='hand'?.22:.15);chest=-s*.13;tuck=-.052;
          arm=region==='hand'?-.40:region==='sleeve'?-.30:-.19;sway=-s*.010;break;
        case 'foot':case 'leg':
          head=s*.18;nod=.16;chest=s*.11;tuck=.053;arm=.075;sway=-s*(region==='foot'?.025:.014);break;
        case 'shaft':case 'leaf':
          head=s*(.21+.14*fidget);tilt=s*.042;chest=s*.19;tuck=-.047;
          arm=.065;sway=-s*.008;break;
        case 'skirt':case 'torso':
          head=s*.15;tilt=-s*.06;chest=-s*(.115+.09*fidget);tuck=-.091;arm=-.10;sway=-s*.009;break;
      }
      const holdGaze=opts.hasGaze===true && region!=='face'&&region!=='fin';
      add('headYaw',(holdGaze?.16:1)*head*val,.87);
      add('headPitch',(holdGaze?.25:1)*nod*val,.56);
      add('headRoll',tilt*val,.42);add('chestYaw',chest*val*trunk,.52);
      add('chestPitch',tuck*val*trunk,.46);
      if(side&&handsFree>0){
        add('armPitch'+side,arm*val*handsFree,1.2);
        add('shoulderYaw'+side,-s*arm*.59*val*handsFree,.55);
      }
      if(plantedBoth&&!held&&seated<.01)lateral+=sway*val;
      guard=Math.max(guard,fidget*val);
    }
    if(active){
      const e=active;frame.tactile={region:e.region,side:e.side,amount:e.amount*awake,gesture:e.gesture,guarded:guard,lateral:clamp(lateral,-.025,.025)};
    }
    return frame;
  }
  return {clear,offer,step,apply};
}
