// Isolated Tauri verifier: all pointer targets and readbacks below belong to our
// hidden webview. No OS click injection, external window inspection or model call.
const assert=(v,s)=>{if(!v)throw Error(s);};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const wait=async(fn,what)=>{for(let i=0;i<90;i++){const v=await fn();if(v)return v;await sleep(20);}throw Error('timeout: '+what);};
export async function checkPlayToys(h){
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
  sheet.width=2*cellW;sheet.height=top+(h.autonomous?2:3)*cellH;
  const art=sheet.getContext('2d');art.fillStyle='#122635';art.fillRect(0,0,sheet.width,sheet.height);
  art.fillStyle='#f6fbfa';art.font='bold 24px "Microsoft YaHei", sans-serif';art.fillText(h.autonomous?'Aqua ｜这回是她自己想玩':'Aqua ｜两颗玩具，一套走法',19,35);
  art.fillStyle='#b7d2dc';art.font='14px "Microsoft YaHei", sans-serif';art.fillText('Chibi · 实际隔离 WebView 的角色与玩具画层 ｜ x、y 为自身窗口在工作区的原生位置',20,60);
  let sceneIndex=0;
  function sample(label,sub,at){
    h.render();h.paint();const character=document.querySelector('canvas'),layer=document.querySelector('.toy-stage');
    const ox=sceneIndex%2*cellW,oy=top+Math.floor(sceneIndex++/2)*cellH;
    art.fillStyle='#122635';art.fillRect(ox,oy,cellW,cellH);art.fillStyle='#e7f1f3';art.fillRect(ox+3,oy+2,cellW-6,cellH-76);
    const raster=layer.querySelector('canvas'),maxW=cellW-10,maxH=cellH-84,ratio=Math.min(maxW/innerWidth,maxH/innerHeight),
      dw=innerWidth*ratio,dh=innerHeight*ratio,x=ox+(cellW-dw)/2,y=oy+6+(maxH-dh)/2;
    art.drawImage(character,x,y,dw,dh);if(!layer.hidden)art.drawImage(raster,x,y,dw,dh);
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
    const visited=await arrive(chosen);sample('03　在玩具旁停下','角色到位，原生窗口已回读',visited.at);
    const t=performance.now();let ended=null;
    while((performance.now()-t)<30000){
      const l=await h.poll();if(!l.toys){ended=l;break;}assert(l.toys.phase==='beside'&&!l.motion,'interrupted instead of dwelling');await sleep(950);
    }
    const dwell=Math.round((performance.now()-t)/100)/10,after=await status();
    assert(ended?.posture==='idle'&&!ended.motion&&!h.nav.moving()&&document.querySelector('.toy-stage').hidden&&dwell>=22.5,'round did not end at rest after its actual dwell '+JSON.stringify({dwell,ended}));
    assert(eq(transcripts.messages,after.messages)&&eq(transcripts.memories,after.memories)&&eq(transcripts.summary,after.summary),'automatic play wrote chat');
    sample('04　自己收起，回到空闲','实际停留 '+dwell+' 秒，没有新路线',await actual());
    await saveSheet();return {source:chosen.toys.initiator,menuOffers:0,actualNapSeconds:slept,scheduledNapSeconds:due,napPolls:polls,stateEvents:chosen.recent_events,atStart:initial,bodyEnergy:chosen.energy,
      selected:chosen.toys.target,beadRGBA:initialRGBA,visit:visited,actualDwellSeconds:dwell,endedPosture:ended.posture,chatTurnsAdded:after.messages.length-transcripts.messages.length};
  }
  const startA=await start([.34,.65]);const {l:a,ink}=await offer();
  assert(a.toys.target==='pearl','wrong first candidate');const initial={pearl:pixels('pearl').rgba,coral:pixels('coral').rgba};
  sample('01　放下两颗珠子','她先选了较近的珍珠',startA);
  for(let k=0;k<12&&dist(await actual(),startA)<.003;k++)await h.nav.follow(h.step());
  const mid=await actual();assert(h.nav.moving()&&dist(mid,startA)>.001,'not genuinely mid-route');
  // Owner physically taps the visible first bead once; target selection is not in the input.
  const pearl=pixels('pearl');await h.probe(pearl.xy.map((x,i)=>x/(i?innerHeight:innerWidth)));
  pearl.b.click();
  const b=await wait(async()=>{const l=await life();return l.revision>a.revision&&l.toys?.target==='coral'&&l;},'different toy after tap');
  assert(!eq(a.toys.beads[0].point,b.toys.beads[0].point)&&eq(a.toys.beads[1],b.toys.beads[1]),'wrong object moved');
  sample('02　中途拨开珍珠','珍珠移远，改向珊瑚珠',mid);
  assert(await notAccepted(()=>h.invoke('motion_receipt',{revision:a.revision,outcome:'arrived'})),'accepted old movement');
  assert(await notAccepted(()=>h.invoke('desktop_toys',{revision:a.revision,action:{kind:'nudge',id:'coral'}})),'accepted stale toy touch');
  const first=await arrive(b);sample('03　到珊瑚珠旁停下','原生到位回执',first.at);
  await start([.59,.78]);const {l:c}=await offer();assert(c.toys.target==='pearl','held-out other patch did not select pearl');
  const second=await arrive(c);sample('04　换一个起点与高度','同一策略停在珍珠旁',second.at);
  await h.probe(skin().inside);await wait(()=>!document.querySelector('.pet-dock').hidden,'reopen actions');
  document.querySelector('[data-action=actions]').click();const put=document.querySelector('[data-action=toys]');assert(put.textContent==='收起玩具','no put away action');put.click();
  await wait(async()=>!(await life()).toys&&document.querySelector('.toy-stage').hidden,'put both toys away');
  const startC=await start([.409,.55]);const {l:d}=await offer();assert(d.toys.target==='coral','same patch from opposite side did not select coral');
  for(let k=0;k<12&&dist(await actual(),startC)<.003;k++)await h.nav.follow(h.step());
  const midC=await actual();assert(h.nav.moving()&&dist(midC,startC)>.001,'DND must interrupt real movement');
  sample('05　从另一边出发','正在靠近珊瑚珠',midC);
  const signal=value=>h.invoke('care_tick',{signal:{app_category:'other',continuous_typing_secs:0,dnd_active:value,fullscreen_active:false,privacy_paused:false}});
  await signal(true);await h.refresh();const stopped=await life();
  assert(!stopped.toys&&!stopped.motion&&!h.nav.moving()&&document.querySelector('.toy-stage').hidden,'DND did not retire live props/route');
  assert(await notAccepted(()=>h.invoke('motion_receipt',{revision:d.revision,outcome:'arrived'})),'cancelled visit was confirmed');
  await signal(false);await h.refresh();assert(!(await life()).toys&&!h.nav.moving(),'old visit resumed after DND');
  const stoppedAt=await actual();assert(dist(midC,stoppedAt)<.005,'revoked visit displaced the host');sample('06　开启免打扰，再解除','两颗珠子已收起，原路线没有恢复',stoppedAt);
  const after=await status();assert(eq(transcripts.messages,after.messages)&&eq(transcripts.memories,after.memories)&&eq(transcripts.summary,after.summary),'play polluted chat');
  await saveSheet();
  return {source:'local reachable-object choice',initialBodyInk:ink,initialBeadRGBA:initial,first:{from:startA,first:a.toys.target,mid,shifted:a.toys.beads[0].point,next:b.toys.beads[0].point,...first},second,
    cancelled:d.toys.target,interruptedAt:midC,stoppedAt,putAway:true,staleInputsRejected:3,chatTurnsAdded:after.messages.length-transcripts.messages.length};
}
