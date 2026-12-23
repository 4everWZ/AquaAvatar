// Hidden --verify-window-edge only. Runs in the actual pet WebView, using its loaded
// rig, motion engine, native Life store, privacy control and normal form-switch path.
import {evaluatePoseWorldMatrices} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
const ensure=(ok,msg)=>{if(!ok)throw Error(msg);};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function eq(a,b) {
  if(a===b)return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  const keys=Object.keys(a);return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&eq(a[k],b[k]));
}

export function observeFace(h){
  function pixels(p){
    const c=h.canvas(),gl=c.getContext('webgl2');h.draw(p);
    const a=new Uint8Array(c.width*c.height*4);
    gl.readPixels(0,0,c.width,c.height,gl.RGBA,gl.UNSIGNED_BYTE,a);
    ensure(gl.getError()===gl.NO_ERROR,'GL read error');return a;
  }
  function extent(){
    const c=h.canvas(),a=pixels(h.readPose());let l=c.width,r=-1,t=c.height,b=-1;
    for(let i=3;i<a.length;i+=4)if(a[i]>24){
      const j=(i-3)/4,x=j%c.width,y=Math.floor(j/c.width);
      l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);
    }
    ensure(r>l&&b>t,'no visible rendered silhouette');
    const css=c.getBoundingClientRect();
    return [Math.ceil((r-l+1)*css.width/c.width),Math.ceil((b-t+1)*css.height/c.height)];
  }
  const counts=(base,driven)=>{
    const a=pixels(base),b=pixels({...base,gaze:driven.gaze}),w=h.canvas().width;
    const changes=[];
    for(let j=0;j<a.length;j+=4){
      if(a[j+3]<220||b[j+3]<220)continue;
      const d=.2126*(a[j]-b[j])+.7152*(a[j+1]-b[j+1])+.0722*(a[j+2]-b[j+2]);
      if(Math.abs(d)<8)continue;
      const x=(j/4)%w,y=h.canvas().height-1-Math.floor((j/4)/w);changes.push([x,y,d]);
    }
    // Project Chibi's actual iris/glint geometry, not the pivots (which sit behind
    // the visible face) and never a box inferred from the changed pixels.
    const model=h.rig(),height=h.canvas().height,skin=model.skins[0];
    const zNorm=2.45/Math.hypot(2.45,.1),yNorm=.1/Math.hypot(2.45,.1),tan=Math.tan(17*Math.PI/180);
    const mv=(m,v)=>[0,1,2].map(k=>m[k]*v[0]+m[k+4]*v[1]+m[k+8]*v[2]+m[k+12]);
    const scope=new Map();
    for(const pose of [base,driven]){
      const world=evaluatePoseWorldMatrices(model.nodes,pose);
      for(const mesh of model.meshes)for(const p of mesh.primitives){
        if(!/EyeIris|EyeHighlight/i.test(model.materials[p.mat]?.name))continue;
        for(let i=0;i<p.pos.length/3;i++){
          const j=p.joints[i*4],joint=skin.joints[j],key=model.nodes[joint].name;
          ensure(p.weights[i*4]>.999&&/^J_Adj_[LR]_FaceEye$/.test(key),'unrecognised Chibi iris binding');
          const q=mv(world[joint],mv(skin.ibms[j],p.pos.subarray(3*i,3*i+3)));
          const y=q[1]-.58*model.height,z=q[2]-2.45*model.height,depth=-(y*yNorm+z*zNorm);
          const u=w/2+q[0]*height/(2*depth*tan),v=height/2-(y*zNorm-z*yNorm)*height/(2*depth*tan);
          const r=scope.get(key)||[Infinity,Infinity,-Infinity,-Infinity];
          r[0]=Math.min(r[0],u);r[1]=Math.min(r[1],v);r[2]=Math.max(r[2],u);r[3]=Math.max(r[3],v);scope.set(key,r);
        }
      }
    }
    const regions=[...scope.values()].map(([l,t,r,b])=>[Math.floor(l)-2,Math.floor(t)-2,Math.ceil(r)+2,Math.ceil(b)+2]).sort((a,b)=>a[0]-b[0]);
    ensure(regions.length===2&&regions[0][2]<regions[1][0],'cannot isolate the two visible iris surfaces');
    const inside=([l,t,r,b],x,y)=>x>=l&&x<=r&&y>=t&&y<=b;
    const outside=changes.filter(([x,y])=>!regions.some(r=>inside(r,x,y))).length;
    ensure(outside===0,'gaze changed '+outside+' pixels outside actual iris/glint geometry');
    const eyes=regions.map(region=>{
      let n=0,dl=0,dr=0,xl=0,xr=0;
      for(const [x,y,d] of changes)if(inside(region,x,y)){
        n++;if(d>0){dr+=d;xr+=x*d;}else{dl-=d;xl-=x*d;}
      }
      const dx=xr/dr-xl/dl;
      return {pixels:n,positive:dx>0,contrastShiftPx:Number.isFinite(dx)?+dx.toFixed(2):null};
    });
    return {eyes,cx:(regions[0][0]+regions[1][2])/2,cy:(regions[0][1]+regions[1][3])/2,width:(regions[1][2]-regions[0][0])*1.5};
  };
  function contactPoint(hit) {
    const c=h.canvas(),pose=h.readPose(),a=pixels(pose),box=c.getBoundingClientRect(),w=c.width,ht=c.height,model=h.rig();
    const world=evaluatePoseWorldMatrices(model.nodes,pose);
    const eyes=['L','R'].map(s=>model.nodes.findIndex(n=>n.name==='eye.'+s||n.name==='J_Adj_'+s+'_FaceEye'));
    ensure(eyes.every(i=>i>=0),'no eye anchors for actual face contact');
    const [X,Y,Z]=[12,13,14].map(k=>eyes.reduce((v,i)=>v+world[i][k]*.5,0));
    const y=Y-.58*model.height,z=Z-2.45*model.height,zn=2.45/Math.hypot(2.45,.1),yn=.1/Math.hypot(2.45,.1),depth=-(y*yn+z*zn);
    const scale=ht/(2*depth*Math.tan(17*Math.PI/180)),cx=Math.round(w/2+X*scale),cy=Math.round(ht/2-(y*zn-z*yn)*scale);
    const alpha=(x,y)=>a[4*((ht-1-y)*w+x)+3];
    for(const dy of [0,-2,2,-4,4]){
      const row=cy+dy,clear=[4,w-5,Math.floor(w/8),Math.floor(w*7/8)].find(x=>[-2,0,2].every(i=>alpha(x+i,row)===0));
      if(clear==null||![-2,0,2].every(i=>alpha(cx+i,row)>220))continue;
      const x=hit?cx:clear;return {c,clientX:box.left+(x+.5)*box.width/w,clientY:box.top+(row+.5)*box.height/ht};
    }
    throw Error('no visible eye-line contact and same-row empty margin in current portrait');
  }
  return {extent,counts,contactPoint};
}

export async function checkWindowHost(h){
  const s=h.source;let phase='start';
  const life=async()=>(await h.invoke('desktop_status')).chat.world_state.life;
  const step=n=>{let f;while(n-->0)f=h.step();return f;};
  const {extent,counts}=observeFace(h);
  const report={};
  const open=async mode=>{await s.open(mode,extent());await s.pull('sample');};
  async function settle(op,positive){
    let cue=await s.pull(op);const start=performance.now();
    while(performance.now()-start<620){
      const before=performance.now();cue=await s.pull()||cue;
      if(cue&&positive)break;
      if(!positive)ensure(!cue,'false encounter: '+op);
      ensure(performance.now()-before<250,'fixture sampling exceeded expiry');
    }
    ensure(!!cue===positive,'encounter result '+op+' expected '+positive);
    if(positive)ensure(cue.stableMs>=500,'native dwell was skipped');
    return cue;
  }
  const bookKey=reading=>({phase:reading?.phase,key:reading?.book?.key,mark:reading?.book?.bookmark});
  async function sheet(stats,poses){
    const c=h.canvas(), strip=document.createElement('canvas');strip.width=900;strip.height=225;
    const ctx=strip.getContext('2d');ctx.fillStyle='#edf3f6';ctx.fillRect(0,0,strip.width,strip.height);
    ['Reading','Edge glance','Reading restored'].forEach((label,i)=>{
      h.draw(poses[i]);const x=i*300;
      ctx.fillStyle='#152a3b';ctx.font='15px Segoe UI';ctx.fillText(label,x+10,20);
      const dw=145,dh=dw*c.height/c.width;
      ctx.drawImage(c,0,0,c.width,c.height,x+3,36+(150-dh)/2,dw,dh);
      const w=stats.width,hh=w*.62;
      ctx.drawImage(c,stats.cx-w/2,stats.cy-hh/2,w,hh,x+134,52,160,99);
    });
    const blob=await new Promise(resolve=>strip.toBlob(resolve,'image/png'));
    await h.invoke('desktop_pose_sheet',{png:Array.from(new Uint8Array(await blob.arrayBuffer()))});
    h.draw(poses.at(-1));
  }
  async function setDnd(dnd){
    return h.invoke('care_tick',{signal:{app_category:'other',continuous_typing_secs:0,dnd_active:dnd,fullscreen_active:false,privacy_paused:false}});
  }
  try{
    phase='reading ledger';
    let state=await h.posture('idle');
    if(state.reading&&state.reading.phase!=='shelved')state=await h.invoke('desktop_read',{revision:state.revision,action:{kind:'stop'}});
    for(const action of [{kind:'select',book:{id:'aqua-mountain-light',edition:'1'}},{kind:'take_book'},
      {kind:'seat'},{kind:'progress',unit:0,offset:2}]){
      state=await h.invoke('desktop_read',{revision:state.revision,action});
    }
    await h.adoptLife(state);const reading=bookKey(state.reading), initialBody=h.body();
    ensure(reading.phase==='reading'&&reading.mark.offset===2,'real bookmark was not established');
    const resting=step(185), size=extent();ensure(resting.activityPose.read>.95,'not a reading pose');
    report.renderedBodyDip=size;
    phase='causality';
    await open('open_near');await settle('sample',false);await s.close();
    await open('open_self');await settle('self_near',false);await s.close();
    await open('open_far');await s.pull('near');await s.pull('cover');await settle('sample',false);await s.close();
    await open('open_far');await s.pull('near');await s.pull('minimize');await settle('sample',false);await s.close();
    phase='visible reading glance';
    await open('open_far');const cue=await settle('near',true);
    // An offer alone must not move the eyes. The decision below mimics explicit
    // attention acceptance, not an automatic local or remote model decision.
    const unaccepted=step(3);ensure(Math.abs(unaccepted.gaze.yaw-resting.gaze.yaw)<.02,'unaccepted offer moved gaze');
    ensure(!s.accept(cue.id+1)&&s.accept(cue.id),'grant not bound to current encounter');
    // Evaluate an open-eyed frame of the granted glance, not a coincident natural blink.
    let during;
    for(let i=0;i<34;i++){
      if(i&&i%6===0)await s.pull();
      const f=h.step();if(i>=5 && f.gaze.yaw>.16 && f.blendShapes.blink<.03){during=f;break;}
    }
    ensure(during&&during.activityPose.read>.95,'no open-eyed directed reading pose');
    const eye=counts({...during,gaze:unaccepted.gaze},during);h.draw(during);
    ensure(eye.eyes.every(e=>e.pixels>=6&&e.positive),'no visible chibi iris movement '+JSON.stringify({eye,blink:during.blendShapes.blink,old:unaccepted.gaze,new:during.gaze,canvas:[h.canvas().width,h.canvas().height]}));
    await s.pull('cover');let back=step(115);
    for(let i=0;back.blendShapes.blink>=.03&&i<40;i++)back=h.step();
    ensure(back.blendShapes.blink<.03,'no naturally open eyes while verifying recovery');
    ensure(!s.offer()&&Math.abs(back.gaze.yaw-resting.gaze.yaw)<.018&&Math.abs(back.gaze.pitch-resting.gaze.pitch)<.018,'cover did not restore reading gaze');
    const restored=counts({...back,gaze:resting.gaze},back).eyes.map(e=>e.pixels);
    ensure(restored.every((n,i)=>n<=Math.max(3,eye.eyes[i].pixels*.06)),'eye pixels did not return to the reading direction '+JSON.stringify(restored));
    const stable=await life();
    ensure(eq(reading,bookKey(stable.reading))&&state.revision===stable.revision&&eq(initialBody,h.body()),'window glance changed reading owner, bookmark or body '+JSON.stringify({before:reading,after:bookKey(stable.reading),revisions:[state.revision,stable.revision],body:[initialBody,h.body()]}));
    await sheet(eye,[unaccepted,during,back]);
    report.reading={stableMs:cue.stableMs,eyes:eye.eyes,restoredPixels:restored,bookmark:reading.mark,weight:+during.activityPose.read.toFixed(4),revision:state.revision};
    phase='expiry and form';
    await s.pull('uncover');await s.pull('far');const second=await settle('near',true);
    ensure(second.id!==cue.id&&s.accept(second.id),'leave and re-entry did not mint fresh encounter');
    step(6);await sleep(340);const expired=step(100);
    ensure(!s.offer()&&Math.abs(expired.gaze.yaw-resting.gaze.yaw)<.018,'no-sample timeout left a gaze override');
    await s.pull('far');const third=await settle('near',true);ensure(s.accept(third.id),'form trial did not acquire');
    const old=s.current();await h.switchForm('mature');ensure(s.current()===null&&!s.accept(third.id),'form retained old grant');
    let rejected=false;try{await h.invoke('verify_edge_fixture',{op:'sample',token:old});}catch{rejected=true;}
    ensure(rejected,'native form scope remained readable');await h.switchForm('chibi');step(75);
    phase='privacy revocation';
    await open('open_far');const fourth=await settle('near',true);ensure(s.accept(fourth.id),'privacy trial did not acquire');
    const oldDnd=s.current();step(8);await setDnd(true);
    for(let tries=0;s.current()!==null&&tries<8;tries++)await sleep(20);
    ensure(s.current()===null&&!s.accept(fourth.id),'DND event failed to revoke');
    rejected=false;try{await h.invoke('verify_edge_fixture',{op:'sample',token:oldDnd});}catch{rejected=true;}
    ensure(rejected,'DND still returns native observations');
    rejected=false;try{await s.open('open_far',size);}catch{rejected=true;}
    ensure(rejected,'DND allowed another source');await setDnd(false);
    ensure(!s.offer(),'clearing DND replayed stale gaze');
    phase='unmodified route';
    await h.refreshLife(); // Restore the native presence subscription after privacy hold.
    state=await life();if(state.reading&&state.reading.phase!=='shelved'){
      state=await h.invoke('desktop_read',{revision:state.revision,action:{kind:'stop'}});await h.adoptLife(state);
    }
    await h.authorizeMotion();
    const route=await h.posture('stroll'), body=h.body(),prev=await h.invoke('window_location',{target:null});
    ensure(route?.motion&&body.moving&&body.stroll===route.revision,'no real committed route');
    await open('open_far');const next=await settle('near',true);ensure(s.accept(next.id),'route gaze grant failed');
    for(let i=0;i<18;i++){h.step();if(i%3===0)await h.follow();}
    await s.close();const after=await life(), here=await h.invoke('window_location',{target:null});
    ensure(eq(body,h.body())&&route.revision===after.revision&&eq(route.motion,after.motion)&&
      (route.recent_motion?.length??0)===(after.recent_motion?.length??0),'attention cancelled or rewrote route');
    ensure(Math.hypot(here[0]-prev[0],here[1]-prev[1])>.001,'owned pet window did not move on the same route');
    report.route={revision:route.revision,displacement:+Math.hypot(here[0]-prev[0],here[1]-prev[1]).toFixed(4)};
    report.cases='startup,self,occlusion,minimize,500ms,no automatic grant,expiry,form,DND,existing route';
    await h.posture('idle');
    return report;
  }catch(e){throw Error(phase+': '+String(e));}
}

// No manual call to accept in this verifier. Only a timely decision from the shared
// model may obtain the lease. This is the same real encounter, with different activities.
export async function checkWindowChoices(h,review,liveModel,timing,paired=false){
  const {source:s}=h,{extent,counts,contactPoint}=observeFace(h);
  if(paired)h.prepareContactFrame(); // Use the same viewport size as the real pointer's ink test, including its first render.
  const readLife=async()=>(await h.invoke('desktop_status')).chat.world_state.life;
  const step=(n=1)=>{let f;while(n-->0)f=h.step();return f;};
  async function setup(activity){
    let l=await readLife();
    if(l.reading&&l.reading.phase!=='shelved'){
      l=await h.invoke('desktop_read',{revision:l.revision,action:{kind:'stop'}});await h.adoptLife(l);
    }
    l=await h.posture('idle');
    if(activity==='reading')for(const action of [{kind:'select',book:{id:'aqua-mountain-light',edition:'1'}},
      {kind:'take_book'},{kind:'seat'},{kind:'progress',unit:0,offset:2}]){
      if(action.kind==='progress'&&l.reading?.book?.bookmark?.offset===2)continue;
      l=await h.invoke('desktop_read',{revision:l.revision,action});
    }
    await h.adoptLife(l);step(190);return l;
  }
  await setup('idle');await s.open('open_near',extent());
  let until=performance.now()+640;while(performance.now()<until)await s.pull();
  ensure(review.attempts()===0,'a pasted-on window generated a model request');await s.close();
  const rows=[];
  const cases=paired?[['reading','hit'],['reading','blank'],['reading','blank'],['reading','hit']]:timing?[['idle','timely'],['reading','ignore'],['reading','late'],['idle','dnd'],['reading','world']]:[['idle'],['reading'],['reading'],['idle']];
  const privacy=value=>h.invoke('care_tick',{signal:{app_category:'other',continuous_typing_secs:0,dnd_active:value,fullscreen_active:false,privacy_paused:false}});
  for(const [activity,control] of cases){
    let l=await setup(activity),body=h.body(),tapAt=null,nearestAt=null,receipt=null,gesture=null,priorReceipts=null;
    let rest=paired?null:step(3),minRead=paired?h.readPose().activityPose.read:0;const before=review.attempts();
    if(paired)await sleep(2250); // Same washout in both arms; accepted touches expire after 2s.
    await s.open('open_far',extent());await s.pull();
    if(paired) {
      const interactions=async()=>(await h.invoke('desktop_status')).chat.world_state.interactions;
      priorReceipts=await interactions();
      const hit=control==='hit',{c,clientX,clientY}=contactPoint(hit);
      tapAt=performance.now();
      gesture=await h.captureTap(()=>{
        for(const type of ['pointerdown','pointerup'])c.dispatchEvent(new PointerEvent(type,{bubbles:true,
          pointerType:'mouse',isPrimary:true,pointerId:21,button:0,buttons:type==='pointerdown'?1:0,clientX,clientY}));
      });
      const receiptDelay=(h.doubleClickMs??500)+40;
      await sleep(Math.max(0,receiptDelay+240-(performance.now()-tapAt)));
      ensure(hit?gesture.alpha.length===2&&gesture.alpha.every(n=>n>220)&&gesture.kind==='pet'
        :gesture.alpha.length===1&&gesture.alpha[0]===0&&gesture.kind===null,'renderer gesture mismatch '+JSON.stringify({trial:rows.length+1,control,gesture}));
      const touched=await readLife();
      ensure(touched.revision===l.revision&&eq(touched.reading,l.reading)&&eq(touched.motion,l.motion)
        &&touched.posture===l.posture&&!h.body().moving,'touch disturbed the ongoing book');
      step(48);rest=step(3);minRead=Math.min(minRead,rest.activityPose.read);
      ensure(eq(body,h.body()),'touch changed the navigation target or body owner: '+JSON.stringify({before:body,after:h.body()}));
      // The skin path samples the renderer twice; a miss samples it once. Move at the
      // same scheduled time in either arm. Refresh the still-far window just beforehand.
      const due=tapAt+receiptDelay+550;
      await sleep(Math.max(0,due-100-performance.now()));await s.pull();
      await sleep(Math.max(0,due-performance.now()));
    }
    nearestAt=performance.now();await s.pull('near');
    const original=s.current();let issued=null,r=null,visible=null,peak=0,intervened=false;const begin=performance.now();
    while(performance.now()-begin<6800){
      if(s.current()===null)await sleep(25);
      const cue=await s.pull();
      if(cue&&issued===null)issued=performance.now();
      if(issued!==null&&!intervened&&performance.now()-issued>95){
        if(control==='dnd'){intervened=true;await privacy(true);}
        if(control==='world'){intervened=true;l=await h.posture('sit');body=h.body();}
      }
      const f=step(3);if(paired)minRead=Math.min(minRead,f.activityPose.read);
      peak=Math.max(peak,Math.abs(f.gaze.yaw-rest.gaze.yaw));
      const result=review.latest();if(result?.token===original)r=result;
      if(r?.applied && !visible && f.blendShapes.blink<.03&&Math.abs(f.gaze.yaw-rest.gaze.yaw)>.10){
        const e=counts({...f,gaze:rest.gaze},f).eyes;
        if(e.every(q=>q.pixels>=6&&q.positive))visible={eyes:e.map(q=>q.pixels),sinceOfferMs:Math.round(performance.now()-issued)};
      }
      if(r&&(!r.applied||visible||!s.offer()))break;
    }
    ensure(issued!==null&&r&&review.attempts()===before+1,'no single completed semantic opportunity '+JSON.stringify({activity,control,issued,attempts:review.attempts()-before,result:r}));
    if(timing){
      if(control==='timely')ensure(r.disposition==='accepted'&&visible,'timely control did not reach both real eyes');
      if(control==='ignore')ensure(r.disposition==='ignored'&&!visible,'explicit ignore was misapplied');
      if(control==='late')ensure(r.decision==='glance'&&r.disposition==='expired'&&!visible,'late valid proposal took back attention');
      if(control==='world'||control==='dnd')ensure(intervened&&r.disposition==='superseded'&&!visible,'intervening owner failed to cancel '+control+': '+JSON.stringify(r));
    }
    else if(liveModel)ensure(r.status==='model'&&r.decision,'missing real valid model response: '+JSON.stringify(r));
    else ensure(r.status==='no_backend'&&r.decision===null&&!r.applied,'lack of backend became a choice');
    if(paired){
      const after=(await h.invoke('desktop_status')).chat.world_state.interactions,hit=control==='hit';
      ensure(eq(after,hit?[...priorReceipts,'pet'].slice(-3):priorReceipts)&&gesture.returned===hit,
        'native interaction mismatch '+JSON.stringify({trial:rows.length+1,gesture,priorReceipts,after,result:r}));
      ensure(hit?(Number.isFinite(r.touchAgeMs)&&r.touchAgeMs>=500&&r.touchAgeMs<2000):r.touchAgeMs===null,
        'touch was not current at review '+JSON.stringify({trial:rows.length+1,gesture,current:r}));
      ensure(minRead>.95,'rendered pose left its reading activity: '+minRead);
      ensure(nearestAt-tapAt>=((h.doubleClickMs??500)+40+545)&&nearestAt-tapAt<=((h.doubleClickMs??500)+40+590),'arm missed its scheduled contact-to-window interval: '+Math.round(nearestAt-tapAt));
      receipt=hit?after.at(-1):null;
    }
    const final=await readLife();
    ensure(l.revision===final.revision&&eq(l.reading,final.reading)&&eq(l.motion,final.motion)&&eq(body,h.body()),'attention modified current life');
    if(!r.applied)ensure(peak<.03,'an unaccepted choice moved the eyes');
    rows.push({activity,control,...(paired?{nativeTouch:receipt,gestureInk:gesture.alpha,nativeTouchAgeAtReviewMs:r.touchAgeMs,tapToNearMs:Math.round(nearestAt-tapAt),
      tapToOfferMs:Math.round(issued-tapAt),nearToOfferMs:Math.round(issued-nearestAt),posture:final.posture,minReadWeight:+minRead.toFixed(4)}:{}),choice:r.decision,status:r.status,disposition:r.disposition,modelMs:r.modelMs,replyMs:r.replyMs,
      firstVisibleMs:visible?.sinceOfferMs??null,irisPixels:visible?.eyes??null,revision:l.revision,bookmark:l.reading?.book?.bookmark??null});
    await s.close();if(control==='dnd')await privacy(false);
  }
  await h.posture('idle');
  return {provenance:timing?'scheduled test fixture':liveModel?'dedicated LFM backend':'no backend',manualAccept:false,scope:'owned windows only',order:paired?'ABBA rendered contact / transparent margin':timing?'timing controls':'ABBA',attempts:review.attempts(),rows};
}
