// Isolated Tauri verifier: all pointer targets and readbacks below belong to our
// hidden webview. No OS click injection, external window inspection or model call.
import {observeFace} from './check_window_host.mjs';
import {evaluatePoseWorldMatrices} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
const assert=(v,s)=>{if(!v)throw Error(s);};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const wait=async(fn,what)=>{for(let i=0;i<90;i++){const v=await fn();if(v)return v;await sleep(20);}throw Error('timeout: '+what);};
export async function checkPlayToys(h){
  const [spanX]=await h.invoke('toy_scale'), face=observeFace(h);
  const status=async()=>(await h.invoke('desktop_status')).chat;
  const life=async()=>(await status()).world_state.life;
  const actual=()=>h.invoke('window_location',{target:null,stroll:null});
  const start=async at=>{
    await h.posture('idle');await h.invoke('window_location',{target:at,stroll:null});await h.nav.sync();await h.refresh();
    const p=await actual();assert(dist(p,at)<.012,'owned window could not establish initial location '+JSON.stringify({at,p}));return p;
  };
  function skin(){
    h.render();const canvas=document.querySelector('canvas'),gl=canvas.getContext('webgl2'),a=new Uint8Array(canvas.width*canvas.height*4),w=canvas.width,ht=canvas.height;
    gl.readPixels(0,0,w,ht,gl.RGBA,gl.UNSIGNED_BYTE,a);let ink=0,inside=null;
    for(let y=8;y<ht-8;y+=3)for(let x=8;x<w-8;x+=3){const alpha=a[4*((ht-1-y)*w+x)+3];if(alpha>200){ink++;if(!inside&&y/ht>.33&&y/ht<.6)inside=[(x+.5)/w,(y+.5)/ht];}}
    assert(inside&&ink>100,'no rendered character');return {ink,inside};
  }
  async function offer(){
    const {ink,inside}=skin();await h.probe(inside);await wait(()=>!document.querySelector('.pet-dock').hidden,'visible action dock');
    document.querySelector('[data-action=actions]').click();
    assert(!document.querySelector('#actions').hidden,'action menu closed');
    const b=document.querySelector('[data-action=toys]');b.click();
    const l=await wait(async()=>{const v=await life();return v.toys?.phase==='approaching'&&h.nav.moving()&&v;},'offer route');
    await wait(()=>{h.paint();return !document.querySelector('.toy-stage').hidden;},'visible toy paint');
    return {l,ink};
  }
  function pixels(id){
    h.paint();
    const c=document.querySelector('.toy-stage canvas'),b=document.querySelector('[data-toy="'+id+'"]'),r=b.getBoundingClientRect(),
      x=(r.left+r.right)/2,y=(r.top+r.bottom)/2,center=[Math.floor(x*c.width/innerWidth),Math.floor(y*c.height/innerHeight)];
    assert(!b.hidden&&document.elementFromPoint(x,y)===b,'toy is not visibly hit-testable: '+id);
    const rgba=[...c.getContext('2d').getImageData(...center,1,1).data];
    assert(rgba[3]>220&&(id==='pearl'?rgba[2]>rgba[0]:rgba[0]>rgba[2]),'missing visible correct-color prop '+id+' '+rgba);
    return {rgba,xy:[x,y],b};
  }
  // Independently read the native origin and painted overlay, not the docking formula.
  async function pinned(id){
    const p=pixels(id),at=await actual();
    return {xy:p.xy,deskX:at[0]*spanX*innerWidth+p.xy[0]};
  }
  function headForward(pose){
    const model=h.rig(),i=model.nodes.findIndex(n=>n.name==='J_Bip_C_Head'||n.name==='head');
    assert(i>=0,'missing actual head');const b=evaluatePoseWorldMatrices(model.nodes,{})[i],q=evaluatePoseWorldMatrices(model.nodes,pose)[i];
    const col=(m,k)=>{const a=[m[k],m[k+1],m[k+2]],l=Math.hypot(...a);return a.map(x=>x/l);};
    const axes=[0,4,8].map(k=>col(q,k)),restZ=[0,4,8].map(k=>col(b,k)[2]);
    return [0,1,2].map(k=>restZ.reduce((s,x,j)=>s+x*axes[j][k],0));
  }
  async function study(visit,side,signal=true){
    const at=await actual(),fixed=await pinned(visit.beside);let f;
    for(let n=0;n<100;n++){
      f=h.step();if(n>=64 && f.blendShapes.blink<.025 && Math.abs(f.rootYaw)<.10)break;
      if(n%12===0)h.render();
    }
    assert(h.glancing()&&!h.nav.moving()&&dist(await actual(),at)<.001,'lost bounded attention or moved to manufacture gaze');
    const head=headForward(f), px=fixed.xy[0]-innerWidth/2;
    assert(px*side>5,'bead is not on correct rendered side: '+JSON.stringify({side,px}));
    assert(head[0]*side>.035 && head[1]<-.04 && Math.abs(f.rootYaw)<.13,'actual skinned head not oriented down/toward the prop: '+JSON.stringify({side,px,head,root:f.rootYaw,gaze:f.gaze}));
    const rec={side,beadOffsetPx:+px.toFixed(1),deskX:+fixed.deskX.toFixed(2),headForward:head.map(n=>+n.toFixed(3)),rootYaw:+f.rootYaw.toFixed(3)};
    if(signal){
      // Hold the actual head, lids and vertical gaze fixed. Only the iris yaw is removed.
      const count=face.counts({...f,gaze:{...f.gaze,yaw:0}},f);
      assert(count.eyes.every(e=>e.pixels>=6&&e.contrastShiftPx*side>0),'no correctly directed iris pixels '+JSON.stringify({side,head,gaze:f.gaze,eyes:count.eyes}));
      rec.eyes=count.eyes;
    }else{
      // Mature's distributed GLB has a usable head binding; do not attribute
      // head motion to independent eyes. Both draws use the same body, camera and lids.
      const c=h.canvas(),gl=c.getContext('webgl2');
      const read=p=>{h.draw(p);const a=new Uint8Array(c.width*c.height*4);gl.readPixels(0,0,c.width,c.height,gl.RGBA,gl.UNSIGNED_BYTE,a);return a;};
      const a=read({...f,headYaw:0,headPitch:0}),b=read(f);let changed=0;
      for(let i=0;i<a.length;i+=4)if((a[i+3]>180||b[i+3]>180)&&Math.max(...[0,1,2,3].map(j=>Math.abs(a[i+j]-b[i+j])))>16)changed++;
      assert(changed>128,'Mature head transform did not affect the rendered surface '+changed);
      rec.headPixels=changed;
    }
    h.draw(f);return rec;
  }
  async function notAccepted(fn){try{await fn();return false;}catch{return true;}}
  async function arrive(l){
    let draws=0,steps=0,lastInk=0;
    for(; steps<550&&h.nav.moving();steps++){
      const f=h.step();await h.nav.follow(f);
      if(steps%8===0){h.paint();lastInk=skin().ink;draws++;}
    }
    assert(h.nav.arrived()&&!h.nav.moving(),'navigation did not arrive: '+JSON.stringify({steps,at:await actual(),goal:l.motion.point}));
    await h.finish();
    const result=await life(),seen=await actual(),last=result.recent_motion.at(-1);
    assert(result.toys?.phase==='beside'&&result.toys.target===l.toys.target&&result.motion==null&&result.posture==='idle'&&last.outcome==='arrived'&&
      eq(last.target,l.motion.point)&&dist(last.point,seen)<.005&&dist(seen,last.target)<=.02,'native outcome disagrees with visible goal '+JSON.stringify({last,seen,result}));
    await h.refresh();return {at:seen,target:l.motion.point,beside:result.toys.target,error:+dist(seen,last.target).toFixed(5),draws,steps,skinSamples:lastInk,beadRGBA:pixels(result.toys.target).rgba};
  }
  const sheet=document.createElement('canvas'),cellW=494,cellH=372,top=78;
  sheet.width=2*cellW;sheet.height=top+(h.autonomous?2:5)*cellH;
  const art=sheet.getContext('2d');art.fillStyle='#122635';art.fillRect(0,0,sheet.width,sheet.height);
  art.fillStyle='#f6fbfa';art.font='bold 24px "Microsoft YaHei", sans-serif';art.fillText(h.autonomous?'Aqua ｜这回是她自己想玩':'Aqua ｜两颗玩具，一套走法',19,35);
  art.fillStyle='#b7d2dc';art.font='14px "Microsoft YaHei", sans-serif';art.fillText((h.autonomous?'Chibi':'Chibi + Mature')+' · 隔离 WebView 实际画面 ｜ x、y 为自身窗口在工作区的原生位置',20,60);
  let sceneIndex=0;
  function sample(label,sub,at){
    h.render();h.paint();const character=document.querySelector('canvas'),layer=document.querySelector('.toy-stage');
    const ox=sceneIndex%2*cellW,oy=top+Math.floor(sceneIndex++/2)*cellH;
    art.fillStyle='#122635';art.fillRect(ox,oy,cellW,cellH);art.fillStyle='#e7f1f3';art.fillRect(ox+3,oy+2,cellW-6,cellH-76);
    const raster=layer.querySelector('canvas'),maxW=cellW-10,maxH=cellH-84,ratio=Math.min(maxW/innerWidth,maxH/innerHeight),
      dw=innerWidth*ratio,dh=innerHeight*ratio,x=ox+(cellW-dw)/2,y=oy+6+(maxH-dh)/2;
    art.drawImage(character,x,y,dw,dh);if(!layer.hidden)art.drawImage(raster,x,y,dw,dh);
    if(h.autonomous&&sceneIndex===3){
      // Enlarge the same part of each actual scene, including the interrupted control.
      const uv=h.flukeTip(),zoomW=104,zoomH=78,sw=Math.min(character.width,character.height)*.26,sh=sw*zoomH/zoomW;
      if(uv){
        const x=Math.max(0,Math.min(character.width-sw,uv[0]*character.width-sw*.43)),y=Math.max(0,Math.min(character.height-sh,uv[1]*character.height-sh*.5));
        const zx=ox+cellW-zoomW-13,zy=oy+11;
        art.fillStyle='#e7f1f3';art.fillRect(zx,zy,zoomW,zoomH);
        art.drawImage(character,x,y,sw,sh,zx,zy,zoomW,zoomH);art.strokeStyle='#80a0a3';art.strokeRect(zx,zy,zoomW,zoomH);
        art.fillStyle='#385266';art.font='12px "Microsoft YaHei", sans-serif';art.fillText('尾叶局部',zx+3,zy+zoomH-3);
      }
    }
    art.fillStyle='#f5fbfb';art.font='bold 18px "Microsoft YaHei", sans-serif';art.fillText(label,ox+14,oy+cellH-47);
    art.fillStyle='#bad5dd';art.font='14px "Microsoft YaHei", sans-serif';
    art.fillText(sub+' ｜ HWND ('+at.map(n=>n.toFixed(3)).join(', ')+')',ox+14,oy+cellH-20);
  }
  async function saveSheet(){
    const blob=await new Promise(resolve=>sheet.toBlob(resolve,'image/png'));
    await h.invoke('desktop_pose_sheet',{png:Array.from(new Uint8Array(await blob.arrayBuffer()))});
  }
  const transcripts=await status();
  if(h.autonomous){
    const initial=await start([.59,.72]);const nap=await h.posture('nap');
    assert(nap.posture==='nap'&&!nap.toys&&!nap.motion,'not actually napping');
    for(let s=0;s<75;s++)h.step();sample('01　先小憩','没有玩具或待执行路线',initial);
    const clock=performance.now(),due=nap.next_at-nap.changed_at;let polls=0,chosen;
    assert(due>=120&&due<=240,'unexpected ordinary nap duration '+due);
    while((performance.now()-clock)/1000<due+8){
      const l=await h.poll();polls++;
      if(l.toys){chosen=l;break;}
      assert(l.posture==='nap'&&!l.motion,'natural wake chose no toy: '+JSON.stringify({posture:l.posture,energy:l.energy,history:l.recent_motion,events:l.recent_events,polls,due}));
      await sleep(950);
    }
    const slept=Math.round((performance.now()-clock)/100)/10;
    assert(chosen?.toys?.initiator==='aqua'&&chosen.toys.phase==='approaching'&&chosen.recent_events.includes('睡醒了')&&slept>=due-1.2,'no never-forced natural-wake round '+JSON.stringify({slept,due,polls}));
    await wait(()=>{h.paint();return !document.querySelector('.toy-stage').hidden;},'autonomous toys became visible');
    const initialRGBA=[pixels('pearl').rgba,pixels('coral').rgba];
    for(let n=0;n<18&&h.nav.moving();n++)await h.nav.follow(h.step());
    sample('02　自己睡醒、出发','实际等了 '+slept+' 秒，自动选中珍珠',await actual());
    const visited=await arrive(chosen),t=performance.now(),initialTouches=(await status()).world_state.interactions;
    assert(h.bubblePhase()==='idle'&&chosen.energy>=70,'bubble preceded confirmed arrival or expected rested fixture');
    async function touchHead(){
      const {c,clientX,clientY}=face.contactPoint(true);
      for(const type of ['pointerdown','pointerup'])c.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerType:'mouse',isPrimary:true,pointerId:24,button:0,buttons:type==='pointerdown'?1:0,clientX,clientY}));
      await wait(async()=>eq((await status()).world_state.interactions,[...initialTouches,'pet'].slice(-3)),'accepted touch on the pet');
    }
    if(h.interrupt==='arrival'){
      await touchHead();sample('03　被主人摸了摸','继续陪在玩具旁，不再吹泡泡',visited.at);
    }
    let ended=null,launches=0,elapsed=null,ink=0,settled=false;
    while((performance.now()-t)<30000){
      const l=await h.poll();if(!l.toys){ended=l;break;}assert(l.toys.phase==='beside'&&!l.motion,'interrupted instead of dwelling');
      if(h.bubblePhase()!=='idle'){
        launches++;assert(h.interrupt!=='arrival'&&launches===1,'unexpected autonomous repeat or post-touch bubble');
        elapsed=+((performance.now()-t)/1000).toFixed(3);
        const c=h.canvas(),gl=c.getContext('webgl2'),buf=()=>{const a=new Uint8Array(c.width*c.height*4);gl.readPixels(0,0,c.width,c.height,gl.RGBA,gl.UNSIGNED_BYTE,a);return a;};
        h.draw(h.readPose());const off=buf();h.bubbleFrame(0);const on=buf();
        for(let k=0;k<on.length;k+=4)if(Math.max(...[0,1,2,3].map(i=>Math.abs(on[k+i]-off[k+i])))>12)ink++;
        assert(ink>=10,'free bubble was hidden at the normal camera angle: '+ink);
        if(h.interrupt==='flight'){
          await touchHead();assert(h.bubblePhase()==='idle','actual touch left the autonomous bubble floating');
          sample('03　泡泡玩到一半','摸她一次，她收回注意力',visited.at);
        }else{
          sample('03　自己吹了个泡泡','先看珍珠，再玩一会；没有点菜单',visited.at);
          for(let i=0;i<38&&h.bubblePhase()!=='idle';i++){h.step();h.bubbleFrame(.1);}
        }
        settled=h.bubblePhase()==='idle';assert(settled,'sphere or pop retained after its finite flight');
      }
      await sleep(850);
    }
    const dwell=Math.round((performance.now()-t)/100)/10,after=await status();
    assert(launches===(h.interrupt==='arrival'?0:1),'expected a single optional bubble after arrival, got '+launches);
    assert(eq(after.world_state.interactions,h.interrupt?[...initialTouches,'pet'].slice(-3):initialTouches),'private play wrote a user touch');
    assert(ended?.posture==='idle'&&!ended.motion&&!h.nav.moving()&&document.querySelector('.toy-stage').hidden&&dwell>=22.5,'round did not end at rest after its actual dwell '+JSON.stringify({dwell,ended}));
    assert(eq(transcripts.messages,after.messages)&&eq(transcripts.memories,after.memories)&&eq(transcripts.summary,after.summary),'automatic play wrote chat');
    sample('04　自己收起，回到空闲','实际停留 '+dwell+' 秒，没有新路线',await actual());
    await saveSheet();return {source:chosen.toys.initiator,menuOffers:0,actualNapSeconds:slept,scheduledNapSeconds:due,napPolls:polls,stateEvents:chosen.recent_events,atStart:initial,bodyEnergy:chosen.energy,
      selected:chosen.toys.target,beadRGBA:initialRGBA,visit:visited,bubble:{launches,elapsed,visiblePixels:ink,settled,interrupted:h.interrupt},actualDwellSeconds:dwell,endedPosture:ended.posture,chatTurnsAdded:after.messages.length-transcripts.messages.length};
  }
  const center=x=>x+.08/spanX;
  const startA=await start([center(.305)+.045,.65]);const {l:a,ink}=await offer();
  assert(a.toys.target==='pearl','wrong first candidate');const initial={pearl:pixels('pearl').rgba,coral:pixels('coral').rgba};
  sample('01　放下两颗珠子','她先选了较近的珍珠',startA);
  for(let k=0;k<12&&dist(await actual(),startA)<.003;k++)await h.nav.follow(h.step());
  const mid=await actual();assert(!h.glancing(),'look triggered before an arrival');assert(h.nav.moving()&&dist(mid,startA)>.001,'not genuinely mid-route');
  // Owner physically taps the visible first bead once; target selection is not in the input.
  const pearl=pixels('pearl');await h.probe(pearl.xy.map((x,i)=>x/(i?innerHeight:innerWidth)));
  pearl.b.click();
  const b=await wait(async()=>{const l=await life();return l.revision>a.revision&&l.toys?.target==='coral'&&l;},'different toy after tap');
  assert(!eq(a.toys.beads[0].point,b.toys.beads[0].point)&&eq(a.toys.beads[1],b.toys.beads[1]),'wrong object moved');
  sample('02　中途拨开珍珠','珍珠移远，改向珊瑚珠',mid);
  assert(await notAccepted(()=>h.invoke('motion_receipt',{revision:a.revision,outcome:'arrived'})),'accepted old movement');
  assert(await notAccepted(()=>h.invoke('desktop_toys',{revision:a.revision,action:{kind:'nudge',id:'coral'}})),'accepted stale toy touch');
  const first=await arrive(b);const firstLook=await study(first,+1);
  sample('03　停在珊瑚珠左侧','头和双眼短暂看向右下',first.at);
  await start([center(.555)+.052,.78]);assert(!h.glancing(),'new posture kept the previous coral look');const {l:c}=await offer();assert(c.toys.target==='pearl','held-out other patch did not select pearl');
  const static1=await pinned('pearl'),second=await arrive(c),leftLook=await study(second,-1);
  assert(Math.abs(static1.deskX-leftLook.deskX)<1.5,'pearl moved on leftward approach');
  sample('04　珍珠位于她的左侧','同一实体，身体在右侧停靠',second.at);
  await start([center(.555)-.052,.78]);const {l:mirror}=await offer();
  assert(mirror.toys.target==='pearl'&&eq(mirror.toys.beads,c.toys.beads),'not the same two physical targets');
  const static2=await pinned('pearl'),third=await arrive(mirror),rightLook=await study(third,+1);
  assert(Math.abs(static2.deskX-rightLook.deskX)<1.5&&Math.abs(static1.deskX-static2.deskX)<1.5,'mirrored pearl jumped in workspace');
  sample('05　同一颗珍珠在她右侧','珠没动，角色改从左侧停靠',third.at);
  // Real monotonic lease expires while Life deliberately keeps both props for 24 s.
  await sleep(2250);for(let i=0;i<100;i++)h.step();
  await h.refresh();h.step();
  assert(!h.glancing()&&!h.nav.moving()&&(await life()).toys?.phase==='beside'&&dist(await actual(),third.at)<.001,'same visit rearmed or disturbed body after the glance');
  const relaxed=headForward(h.readPose());
  assert(Math.abs(relaxed[0])<Math.abs(rightLook.headForward[0])*.55,'the real head stayed trained on the bead '+JSON.stringify(relaxed));
  sample('06　短看后自然抬头','两颗珠仍在，身体未走动',third.at);
  await h.probe(skin().inside);await wait(()=>!document.querySelector('.pet-dock').hidden,'reopen actions');
  document.querySelector('[data-action=actions]').click();const put=document.querySelector('[data-action=toys]');assert(put.textContent==='收起玩具','no put away action');put.click();
  await wait(async()=>!(await life()).toys&&document.querySelector('.toy-stage').hidden,'put both toys away');
  assert(!h.glancing(),'withdrawn look survived putting both objects away');
  const startC=await start([center(.445)-.035,.55]);const {l:d}=await offer();assert(d.toys.target==='coral','same patch from opposite side did not select coral');
  for(let k=0;k<12&&dist(await actual(),startC)<.003;k++)await h.nav.follow(h.step());
  const midC=await actual();assert(h.nav.moving()&&dist(midC,startC)>.001,'DND must interrupt real movement');
  sample('07　从另一边出发','正在靠近珊瑚珠',midC);
  const signal=value=>h.invoke('care_tick',{signal:{app_category:'other',continuous_typing_secs:0,dnd_active:value,fullscreen_active:false,privacy_paused:false}});
  await signal(true);await h.refresh();const stopped=await life();
  assert(!stopped.toys&&!stopped.motion&&!h.nav.moving()&&document.querySelector('.toy-stage').hidden,'DND did not retire live props/route');
  assert(await notAccepted(()=>h.invoke('motion_receipt',{revision:d.revision,outcome:'arrived'})),'cancelled visit was confirmed');
  await signal(false);await h.refresh();assert(!(await life()).toys&&!h.nav.moving(),'old visit resumed after DND');
  const stoppedAt=await actual();assert(dist(midC,stoppedAt)<.005,'revoked visit displaced the host');sample('08　开启免打扰，再解除','两颗珠子已收起，原路线没有恢复',stoppedAt);
  await h.switchForm('mature');const matureLooks=[];
  for(const side of [-1,1]){
    await start([center(.555)-side*.052,.78]);assert(!h.glancing(),'old look survived a different visit');
    const {l}=await offer();assert(l.toys.target==='pearl','Mature did not choose the same pearl');const pin=await pinned('pearl');
    const v=await arrive(l),look=await study(v,side,false);
    assert(Math.abs(look.deskX-pin.deskX)<1.5&&Math.abs(look.deskX-static1.deskX)<1.5,'form switch moved the pearl');
    sample(side<0?'09　Mature 看向左下':'10　Mature 看向右下','相同坐标的珍珠，实测头部渲染',v.at);
    matureLooks.push(look);
    if(side<0){
      const before=await life(),old=(await status()).world_state.interactions,{c,clientX,clientY}=face.contactPoint(true);
      for(const type of ['pointerdown','pointerup'])c.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerType:'mouse',isPrimary:true,pointerId:27,button:0,buttons:type==='pointerdown'?1:0,clientX,clientY}));
      const received=await wait(async()=>{const a=(await status()).world_state.interactions;return eq(a,[...old,'pet'].slice(-3))&&a;},'actual pet touch receipt');
      const seen=await life();assert(!h.glancing()&&seen.revision===before.revision&&eq(seen.toys,before.toys)&&!h.nav.moving()&&eq(await actual(),v.at),'touch did not yield just the look to the owner');
      look.interruptedBy=received.at(-1);
    }
  }
  await signal(true);await h.refresh();assert(!h.glancing()&&!(await life()).toys&&!h.nav.moving(),'DND did not immediately release an active look');
  await signal(false);await h.refresh();h.step();assert(!h.glancing(),'DND release replayed a finished look');
  const after=await status();assert(eq(transcripts.messages,after.messages)&&eq(transcripts.memories,after.memories)&&eq(transcripts.summary,after.summary),'play polluted chat');
  await saveSheet();
  return {source:'local reachable-object choice',initialBodyInk:ink,initialBeadRGBA:initial,first:{from:startA,first:a.toys.target,mid,shifted:a.toys.beads[0].point,next:b.toys.beads[0].point,...first},second,
    sight:{first:firstLook,left:leftLook,right:rightLook,nativeAtRight:third.at,relaxed:relaxed.map(n=>+n.toFixed(3)),noRepeatedLook:!h.glancing(),mature:matureLooks},
    cancelled:d.toys.target,interruptedAt:midC,stoppedAt,putAway:true,staleInputsRejected:3,chatTurnsAdded:after.messages.length-transcripts.messages.length};
}
