// Verification only. A second ordinary shaded render tags known export materials;
// it never receives the skin classifier or reads its contact IDs to choose a point.
import {evaluatePoseWorldMatrices} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {createBrowserGlRenderer} from '../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
import {checkFastFluke} from './check_fast_fluke.mjs';
const need=(v,s)=>{if(!v)throw Error(s);};
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export function reference(asset,canvas,form){
  const c=document.createElement('canvas');c.width=canvas.width;c.height=canvas.height;
  const view=createBrowserGlRenderer(c,{desktopFramingScale:form==='mature'?1.12:1}),gl=c.getContext('webgl2');
  const keep={tail:0,shoe:0,face:0};
  const materials=asset.materials.map(m=>{
    const key=/Sapphire whale tail|sapphire silk and sky fluke/i.test(m.name)?'tail':
      /Patent shoes|Shoes_01_CLOTH/i.test(m.name)?'shoe':/Material_head\.001|Face_00_SKIN/i.test(m.name)?'face':null;
    if(key)keep[key]++;
    const rgb=key==='tail'?[1,0,0]:key==='shoe'?[0,1,0]:key==='face'?[0,0,1]:[.025,.025,.025];
    return {...m,color:[...rgb,m.color[3]],tex:m.alphaMode==='OPAQUE'?null:m.tex};
  });
  need(Object.values(keep).every(Boolean),'unknown source materials: '+JSON.stringify(keep));
  view.setAsset({...asset,materials});
  function draw(pose,yaw,props=true){
    view.render(pose,yaw,false,'#10244a',props);
    const a=new Uint8Array(c.width*c.height*4);
    gl.readPixels(0,0,c.width,c.height,gl.RGBA,gl.UNSIGNED_BYTE,a);need(gl.getError()===gl.NO_ERROR,'reference GL');
    return a;
  }
  return {view,draw};
}
const offset=(p,w,h)=>4*((h-1-p[1])*w+p[0]);
const byte=(a,i)=>a[i];
function tag(a,i){
  if(a[i+3]<210)return a[i+3]===0?'clear':'edge';
  const [r,g,b]=[a[i],a[i+1],a[i+2]];
  return r>124&&g<65&&b<80?'tail':g>128&&r<65&&b<85?'shoe':b>129&&r<64&&g<72?'face':'other';
}
const safe=(p,fn)=>[[0,0],[-2,0],[2,0],[0,-2],[0,2]].every(([x,y])=>fn([p[0]+x,p[1]+y]));
function findPair(a,moved,w,h){
  for(let y=h-4;y>4;y-=2){const row={};
    for(let x=4;x<w-4;x+=2){const p=[x,y],type=tag(a,offset(p,w,h));
      if((type==='tail'||type==='shoe')&&!row[type]&&safe(p,q=>tag(a,offset(q,w,h))===type)&&
        (type!=='tail'||safe(p,q=>tag(moved,offset(q,w,h))==='clear')))row[type]=p;
      if(row.tail&&row.shoe)return row;
    }
  }
}
function find(w,h,fn){
  for(let y=4;y<h-4;y+=2)for(let x=4;x<w-4;x+=2){const p=[x,y];if(safe(p,fn))return p;}
}
function diff(a,b,i){return [0,1,2,3].reduce((n,k)=>n+Math.abs(byte(a,i+k)-byte(b,i+k)),0);}
function tap(c,p){
  const box=c.getBoundingClientRect(),x=box.left+(p[0]+.5)*box.width/c.width,y=box.top+(p[1]+.5)*box.height/c.height;
  for(const type of ['pointerdown','pointerup'])c.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerId:68,pointerType:'mouse',isPrimary:true,button:0,buttons:type==='pointerdown'?1:0,clientX:x,clientY:y}));
}
async function checkFlukeBubble(h,form,initial,lifted,angle,sheet){
  const c=h.canvas(),w=c.width,ht=c.height,gl=c.getContext('webgl2'),button=document.querySelector('[data-action=fluke-bubble]');
  const accessible=b=>{const r=b.getBoundingClientRect();return r.width>0&&r.height>0&&document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===b;};
  const click=async()=>{h.draw(initial,angle);const mask=capture(),p=find(w,ht,q=>q[1]>ht*.26&&q[1]<ht*.64&&mask[offset(q,w,ht)+3]>245);need(p,form+': no solid hover target in current view');
    const anchor=[(p[0]+.5)/w,(p[1]+.5)/ht];await h.probe(anchor);for(let i=0;i<35&&document.querySelector('.pet-dock').hidden;i++)await sleep(12);
    const trigger=document.querySelector('[data-action=actions]');need(accessible(trigger),form+': action menu not physically reachable');trigger.click();
    need(accessible(button),form+': bubble button covered or outside the actual viewport');button.click();};
  const capture=()=>{const a=new Uint8Array(w*ht*4);gl.readPixels(0,0,w,ht,gl.RGBA,gl.UNSIGNED_BYTE,a);return a;};
  const changed=(a,b)=>{let count=0;for(let i=0;i<a.length;i+=4)if(diff(a,b,i)>24)count++;return count;};
  h.draw(initial,angle);const side=h.bubbleSide();
  await click();need(h.bubblePhase()==='floating'&&button.textContent==='收起泡泡',form+': normal menu did not release bubble');
  const start=Array.from(h.bubbleView().center);
  // Choose the review angle by actual visibility; the pair will retain the same camera.
  let painted=-1,best=angle;
  for(const a of [angle,-angle,0,1.58,-1.58]){
    h.draw(initial,a);const bg=capture();h.toyFrame(initial,a,0);const ink=changed(bg,capture());
    if(ink>painted){best=a;painted=ink;}
  }
  angle=best;h.toyFrame(initial,angle,0);
  const uv0=h.project(start),crop=Math.min(w,ht,.23*ht),left=Math.min(w-crop,Math.max(0,uv0[0]*w-.5*crop)),top=Math.min(ht-crop,Math.max(0,uv0[1]*ht-.52*crop));
  const out=sheet.getContext('2d'),y=form==='chibi'?75:318;
  function snap(column){const x=15+column*276,ball=h.bubbleView(),uv=ball&&h.project(ball.center);
    out.fillStyle='#dce5eb';out.fillRect(x,y,249,204);out.drawImage(c,left,top,crop,crop,x+23,y,204,204);
    if(uv){const px=x+23+(uv[0]*w-left)*204/crop,py=y+(uv[1]*ht-top)*204/crop;
      out.strokeStyle='#318aad';out.lineWidth=1.5;out.beginPath();out.moveTo(px+12,py-8);out.lineTo(px+20,py-17);out.lineTo(px+31,py-17);out.stroke();}}
  snap(0);
  need(painted>12,form+': transparent sphere missing from normal WebGL color '+painted);
  need(!h.flukeHit(start,h.bubbleView().radius),'bubble intersected a fluke at release');
  let hitCenter=null,time=0,r;
  for(let i=0;i<35;i++){h.toyFrame(initial,angle,.1);
    if(h.bubblePhase()==='burst'){hitCenter=Array.from(h.bubbleView().center);r=h.bubbleView().radius;time=(i+1)/10;snap(1);break;}}
  need(hitCenter,form+': released bubble missed the resting fluke in the positive control');
  const camera=[Math.sin(angle)*2.45*h.rig().height,.58*h.rig().height,Math.cos(angle)*2.45*h.rig().height];
  const dir=hitCenter.map((v,i)=>v-camera[i]),length=Math.hypot(...dir),uv=h.project(hitCenter);
  for(const sign of [-1,1]){
    const other=hitCenter.map((v,i)=>v+sign*.7*h.rig().height*dir[i]/length),p=h.project(other);
    need(uv&&p&&Math.hypot(p[0]-uv[0],p[1]-uv[1])<1e-5,'unmatched projection');
    need(!h.flukeHit(other,r),form+': different depth falsely acknowledged as a touch');
  }
  h.toyFrame(initial,angle,.1);h.toyFrame(initial,angle,.1);
  need(h.bubblePhase()==='idle'&&button.textContent==='吹个泡泡','bubble did not settle');
  // Cancel one throw to repeat with identical initial side, origin, velocity and camera.
  h.draw(initial,angle);await click();await click();need(h.bubblePhase()==='idle'&&h.bubbleSide()===side,'dismissed throw not cleared');
  h.draw(initial,angle);await click();need(Math.hypot(...h.bubbleView().center.map((v,i)=>v-start[i]))<1e-8,'unmatched throw');
  let originalRaisedHitS=null;
  for(let i=0;i<35;i++){
    h.toyFrame(lifted,angle,.1);
    if(h.bubblePhase()==='burst'&&originalRaisedHitS===null){
      originalRaisedHitS=(i+1)/10;
      need(h.flukeHit(h.bubbleView().center,r),form+': recorded raised hit has no physical surface');
    }
  }
  need(h.bubblePhase()==='idle',form+': original trajectory did not retire');
  // The moderated heavy-tail lift can still meet the old launch farther inside
  // its lobe. Keep that observed physical result. Move only the launch landmark
  // forward by one *actual sphere radius*, then match the complete new throw.
  const landmark=[start[0]-side*r*3.5,start[1]-r*.1,start[2]+r];
  h.draw(initial,angle);h.fixtureBubble(landmark,side);
  const shiftedStart=Array.from(h.bubbleView().center);
  need(Math.hypot(...shiftedStart.map((v,i)=>v-start[i]-(i===2?r:0)))<1e-8,'unmatched translated trajectory');
  need(!h.flukeHit(shiftedStart,r),form+': translated throw begins inside the tail');
  let shiftedHit=null,shiftedHitS=null;
  for(let i=0;i<35;i++){
    h.toyFrame(initial,angle,.1);
    if(h.bubblePhase()==='burst'&&shiftedHitS===null){
      shiftedHit=Array.from(h.bubbleView().center);shiftedHitS=(i+1)/10;snap(1);
      need(h.flukeHit(shiftedHit,r),form+': translated hit lacks physical surface');
    }
  }
  need(shiftedHit&&h.bubblePhase()==='idle',form+': translated resting trajectory did not positively hit and retire');
  h.draw(initial,angle);
  const ray=shiftedHit.map((v,i)=>v-camera[i]),rayLen=Math.hypot(...ray),projection=h.project(shiftedHit);
  for(const sign of [-1,1]){
    const other=shiftedHit.map((v,i)=>v+sign*.7*h.rig().height*ray[i]/rayLen),p=h.project(other);
    need(projection&&p&&Math.hypot(p[0]-projection[0],p[1]-projection[1])<1e-5,'unmatched translated projection');
    need(!h.flukeHit(other,r),form+': translated hit incorrectly accepted at a different depth');
  }
  h.fixtureBubble(landmark,side);
  need(Math.hypot(...h.bubbleView().center.map((v,i)=>v-shiftedStart[i]))<1e-8,'unmatched translated repeat');
  let shiftedRaisedHit=null;
  for(let i=0;i<35;i++){
    h.toyFrame(lifted,angle,.1);
    if(i===Math.round(shiftedHitS*10)-1)snap(2);
    if(h.bubblePhase()==='burst'&&shiftedRaisedHit===null)shiftedRaisedHit=(i+1)/10;
  }
  need(shiftedRaisedHit===null&&h.bubblePhase()==='idle',form+': the same translated throw also hit the raised tail '+shiftedRaisedHit);
  out.fillStyle='#193342';out.font='15px Segoe UI';
  out.fillText((form==='chibi'?'Chibi':'Mature')+'　|　菜单 '+time.toFixed(1)+'s；前移一个半径 '+shiftedHitS.toFixed(1)+'s，抬尾错过。',16,y+224);
  return {cameraYaw:angle,paintedPixels:painted,originalRestingHitS:time,originalRaisedHitS,
    translatedDepthMm:r*1000,restingHitS:shiftedHitS,raisedHit:false,sameRayWrongDepthHits:0,sameRayWrongDepthControls:4};
}

export async function checkContactSurface(h){
  const chat=async()=>(await h.invoke('desktop_status')).chat, start=await chat(), report={};
  const forms=['chibi','mature'], sheet=document.createElement('canvas');sheet.width=1024;sheet.height=594;
  const bubbleSheet=document.createElement('canvas');bubbleSheet.width=830;bubbleSheet.height=557;
  const bctx=bubbleSheet.getContext('2d');bctx.fillStyle='#ecf0f3';bctx.fillRect(0,0,830,557);bctx.fillStyle='#193342';bctx.font='22px Segoe UI';bctx.fillText('Aqua / 三维泡泡与尾叶',15,28);
  bctx.font='15px Segoe UI';['菜单释放（原轨迹）','前移一个半径 · 静息命中','相同新轨迹 · 抬尾错过'].forEach((s,i)=>bctx.fillText(s,15+i*276,57));
  const out=sheet.getContext('2d');out.fillStyle='#ecf0f3';out.fillRect(0,0,1024,594);
  const label=(s,x,y,size=16)=>{out.fillStyle='#193342';out.font=size+'px Segoe UI';out.fillText(s,x,y);};
  label('Aqua / 触碰与回弹',18,29,23);label('r18 工程绑定 · 同一时刻、姿态和相机',310,28);
  ['同一行：尾巴和鞋','读书 · 对照','读书 · 碰尾后'].forEach((v,i)=>label(v,[18,362,690][i],57));
  for(const form of forms){
    if(form!=='chibi')await h.switchForm(form);
    await h.posture('idle');for(let i=0;i<160;i++)h.step();
    const pose=h.readPose(), c=h.canvas(),w=c.width,ht=c.height,ref=reference(h.rig(),c,form);
    try{
      await ref.view.whenTexturesReady();let pair, yaw, colors;
      const moved=h.lift();
      for(const angle of [0,.55,1.05,-.65,-1.05,1.45]){
        colors=ref.draw(pose,angle);
        const changed=ref.draw(moved,angle);
        pair=findPair(colors,changed,w,ht);if(pair){yaw=angle;break;}
      }
      need(pair,form+': no shoe and movable caudal surface at the same scanline');
      const face=find(w,ht,p=>tag(colors,offset(p,w,ht))==='face');need(face,form+': no face material');
      async function checkedTap(p,expected,frame=pose,angle=yaw){
        h.draw(frame,angle);const gl=c.getContext('webgl2');
        const before=(await chat()).world_state.interactions;
        // Rendering buffers may be discarded across an await; redraw before both the ordinary and contact readback.
        h.draw(frame,angle);const rgba=new Uint8Array(4);
        gl.readPixels(p[0],ht-1-p[1],1,1,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
        const evidence=await h.capture(()=>tap(c,p));
        for(let i=0;expected&&!evidence.returned&&i<120;i++)await sleep(15);
        const after=(await chat()).world_state.interactions;
        need(evidence.kind===expected,form+': wrong gesture '+JSON.stringify({p,expected,actual:evidence,rgba:[...rgba]}));
        need(expected?evidence.returned&&evidence.accepted&&eq(after,[...before,expected].slice(-3)):eq(before,after),form+': native touch ledger mismatch: '+JSON.stringify({before,after,expected}));
        need(gl.getError()===gl.NO_ERROR,form+': contact GL error');
        return {xy:p,alpha:rgba[3],receipt:evidence.kind};
      }
      const row={yaw,tail:await checkedTap(pair.tail,'tail'),shoe:await checkedTap(pair.shoe,'poke'),head:await checkedTap(face,'pet')};
      need([row.tail,row.shoe,row.head].every(x=>x.alpha>200),'no actual visible surface under verified tap');
      // Same camera and the same screen point, after the tail has actually lifted.
      const reverse=await checkedTap(pair.tail,null,moved,yaw);
      need(reverse.alpha===0,form+': former tail point did not clear after the lift');
      await h.posture('read');for(let i=0;i<165;i++)h.step();
      const read=h.readPose();need(read.activityPose.read>.95,'no posed book');
      let blocked=null,was;
      for(const angle of [0,.6,-.6,1,-1]){
        const hidden=ref.draw(read,angle,false),shown=ref.draw(read,angle,true);
        for(const behind of ['tail','shoe','face','other']){
          const p=find(w,ht,q=>{const i=offset(q,w,ht);return tag(hidden,i)===behind&&shown[i+3]>220&&diff(hidden,shown,i)>100;});
          if(!p)continue;
          blocked=await checkedTap(p,null,read,angle);was=behind;break;
        }
        if(blocked)break;
      }
      need(blocked&&blocked.alpha>200,form+': no visible prop blocking otherwise visible skin');
      // The ordinary host remains the driven engine. A second instance starts with identical
      // weights, pose, phase, target and held task and receives no input. One real tail tap
      // enters the native affect ledger, then the ordinary handler drives only the local reflex.
      const runPair=await h.matchedReader(),startPose=h.readPose(),lifeBefore=(await chat()).world_state.life;
      await sleep(2100); // same-kind cooldown is part of the host contract
      let visible,side;for(const a of (form==='mature'?[1.05,-1.05,0]:[0,1.05,-1.05])){
        const rgb=ref.draw(startPose,a);visible=find(w,ht,p=>tag(rgb,offset(p,w,ht))==='tail');
        if(visible){side=a;break;}
      }
      need(visible,form+': no exposed reading-tail surface');await checkedTap(visible,'tail',startPose,side);
      h.draw(startPose,side);const again=await h.capture(()=>tap(c,visible));
      for(let i=0;i<100&&!again.returned;i++)await sleep(10);
      need(again.returned&&again.kind==='tail'&&again.accepted===false,'repeat tail tap was accepted');
      const rig=h.rig(),ids=patterns=>patterns.map(re=>{const i=rig.nodes.findIndex(n=>re.test(n.name));need(i>=0,'missing expected joint '+re);return i;});
      const flukes=ids([/^(?:Q fluke|Aqua_fluke)\.L$/i,/^(?:Q fluke|Aqua_fluke)\.R$/i]);
      const hands=ids([/^(?:J_Bip_L_Hand|hand\.L)$/i,/^(?:J_Bip_R_Hand|hand\.R)$/i]);
      const displacement=(a,b,list)=>Math.max(...list.map(i=>Math.hypot(...[12,13,14].map(k=>a[i][k]-b[i][k]))));
      let peak=0,hand=0,end=0,maxFrame,baseline;
      for(let i=0;i<220;i++){
        const [a,b]=runPair();need(eq(a.rootPosition,b.rootPosition)&&eq(a.activityPose,b.activityPose)&&eq(a.gaze,b.gaze),'changed locomotion or held reading action');
        const wa=evaluatePoseWorldMatrices(rig.nodes,a),wb=evaluatePoseWorldMatrices(rig.nodes,b);
        end=displacement(wa,wb,flukes);hand=Math.max(hand,displacement(wa,wb,hands));
        if(end>peak){peak=end;maxFrame=a;baseline=b;}
      }
      need(peak>.001&&end<.001&&hand<.002,form+': unbounded or whole-body response '+JSON.stringify({peak,end,hand}));
      const actual=p=>{h.draw(p,side);const a=new Uint8Array(w*ht*4),gl=c.getContext('webgl2');gl.readPixels(0,0,w,ht,gl.RGBA,gl.UNSIGNED_BYTE,a);return a;};
      const aa=actual(maxFrame),bb=actual(baseline),mm=ref.draw(maxFrame,side),mn=ref.draw(baseline,side);let changed=0;
      for(let i=0;i<aa.length;i+=4)if((tag(mm,i)==='tail'||tag(mn,i)==='tail')&&diff(aa,bb,i)>20)changed++;
      const lifeAfter=(await chat()).world_state.life;
      need(changed>10&&lifeAfter.revision===lifeBefore.revision&&eq(lifeBefore.reading,lifeAfter.reading),'visible tail response or reading continuity failed: '+changed);
      const mmValue=x=>+(x*1000).toFixed(3);
      // Retain ordinary color, not the ID buffer. The two reading crops use one
      // shared rectangle around the independently identified visible tail pixels.
      let loX=w,loY=ht,hiX=0,hiY=0;for(let i=0;i<mm.length;i+=4)if(tag(mm,i)==='tail'||tag(mn,i)==='tail'){
        const px=(i/4)%w,py=ht-1-Math.floor(i/(4*w));loX=Math.min(loX,px);hiX=Math.max(hiX,px);loY=Math.min(loY,py);hiY=Math.max(hiY,py);}
      const rect=[Math.max(0,loX-32),Math.max(0,loY-36),Math.min(w,hiX+33)-Math.max(0,loX-32),Math.min(ht,hiY+37)-Math.max(0,loY-36)];
      const rowY=form==='chibi'?68:329;
      function image(pose,rot,box,left,width){
        h.draw(pose,rot);const factor=Math.min(width/box[2],178/box[3]),widthPx=box[2]*factor,heightPx=box[3]*factor;
        const xx=left+(width-widthPx)/2,yy=rowY+(178-heightPx)/2;
        out.fillStyle='#dce5eb';out.fillRect(left,rowY,width,178);out.drawImage(c,...box,xx,yy,widthPx,heightPx);
        return (p,color)=>{out.beginPath();out.strokeStyle=color;out.lineWidth=2.1;
          out.arc(xx+(p[0]-box[0])*factor,yy+(p[1]-box[1])*factor,4.5,0,Math.PI*2);out.stroke();};
      }
      const mark=image(pose,yaw,[0,0,w,ht],14,318);mark(pair.shoe,'#d9831b');mark(pair.tail,'#147bbb');
      image(baseline,side,rect,348,322);image(maxFrame,side,rect,684,322);
      label(form==='chibi'?'Chibi':'Mature',20,rowY+199,18);label('蓝圈：鲸尾　橙圈：鞋',105,rowY+198,15);
      label('尾叶关节峰值位移 '+mmValue(peak)+' mm　|　手掌位移 '+mmValue(hand)+' mm　|　冷却内再次触碰：忽略',350,rowY+199,15);
      await h.posture('idle');
      const physicalBubble=await checkFlukeBubble(h,form,pose,moved,form==='chibi'?.55:1.05,bubbleSheet);
      const rapid=checkFastFluke(h.rig(),h.flukeAt,(p,ball)=>{
        const gl=c.getContext('webgl2'),buf=()=>{const a=new Uint8Array(c.width*c.height*4);gl.readPixels(0,0,c.width,c.height,gl.RGBA,gl.UNSIGNED_BYTE,a);return a;};
        let best=0;
        for(const yaw of [0,.8,-.8,1.58,-1.58]){
          h.draw(p,yaw);const off=buf();h.draw(p,yaw,ball);const on=buf();let count=0;
          for(let i=0;i<off.length;i+=4)if(Math.max(...[0,1,2,3].map(k=>Math.abs(on[i+k]-off[i+k])))>12)count++;
          best=Math.max(best,count);
        }
        need(best>=12,form+': rapid physical contact was not visible in any tested view');
        return best;
      });
      report[form]={...row,physicalBubble,rapid,samePointAfterLift:reverse,occluded:{...blocked,underlying:was},
        whileReading:{tailPixels:changed,peakFlukeMm:mmValue(peak),residualFlukeMm:mmValue(end),maxPalmMm:mmValue(hand),duplicateAccepted:again.accepted,readingKept:true}};
    }finally{ref.view.dispose();}
  }
  const blob=await new Promise(resolve=>sheet.toBlob(resolve,'image/png'));
  await h.invoke('desktop_pose_sheet',{png:Array.from(new Uint8Array(await blob.arrayBuffer()))});
  const bblob=await new Promise(resolve=>bubbleSheet.toBlob(resolve,'image/png'));
  await h.invoke('desktop_pose_sheet',{kind:'physical_bubble',png:Array.from(new Uint8Array(await bblob.arrayBuffer()))});
  const end=await chat();
  need(eq(start.messages,end.messages)&&eq(start.summary,end.summary)&&eq(start.memories,end.memories),'touch polluted permanent conversation');
  return {surface:report,chatTurnsAdded:end.messages.length-start.messages.length};
}
// Actual native WebView on its private non-input desktop: DOM PointerEvent
// fixtures reach the production gesture handlers and real native ledger.
// Native drag is intercepted only at its OS call boundary; no input injection.
export async function checkPointerGestures(h){
  const wait=ms=>new Promise(r=>setTimeout(r,ms)),rows=[],delay=h.doubleClickMs+100;
  const counters=()=>({...h.trace});
  const state=async()=>(await h.invoke('desktop_status')).chat;
  const fail=(cond,text)=>{if(!cond)throw Error(text+' '+JSON.stringify(h.trace));};
  function pointer(type,p,id=81){
    const c=h.canvas(),box=c.getBoundingClientRect();
    const x=box.left+p[0],y=box.top+p[1];
    c.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerType:'mouse',isPrimary:true,pointerId:id,
      clientX:x,clientY:y,screenX:x,screenY:y,button:0,buttons:type==='pointerdown'||type==='pointermove'?1:0}));
  }
  function tap(p,id=81){pointer('pointerdown',p,id);pointer('pointerup',p,id);}
  function dbl(p){const c=h.canvas(),box=c.getBoundingClientRect();c.dispatchEvent(new MouseEvent('dblclick',{
      bubbles:true,clientX:box.left+p[0],clientY:box.top+p[1],detail:2,button:0}));}
  function headChord(){
    const c=h.canvas(),w=c.clientWidth,ht=c.clientHeight;
    let best=[];
    for(const y of [.20,.24,.28,.32,.36]){
      const yy=Math.round(y*ht),xs=[];
      // Start at the center and bracket the actual same-row visible head.
      const mid=Math.round(w/2);
      const coordinates=Array.from({length:2*Math.floor((w/2-1)/5)+1},(_,i)=>mid+5*(i-Math.floor((w/2-1)/5)));
      const parts=h.hitRow(coordinates.map(x=>x/w),yy/ht),center=coordinates.indexOf(mid);
      if(parts[center]!=='head')continue;
      let left=center,right=center;
      while(left>0&&parts[left-1]==='head')left--;
      while(right+1<parts.length&&parts[right+1]==='head')right++;
      for(const j of new Set([0,Math.max(0,left-1),left,center,right,Math.min(right+1,parts.length-1),parts.length-1])){
        fail(parts[j]===h.hit(coordinates[j]/w,yy/ht),'batched material read disagrees with a single true ray ('+coordinates[j]+','+yy+')');
      }
      const lo=coordinates[left],hi=coordinates[right];
      xs.push(lo,hi,yy);if(!best.length||hi-lo>best[1]-best[0])best=xs;
    }
    fail(best.length&&best[1]-best[0]>=30,'no real head chord');
    return {p:[(best[0]+best[1])/2,best[2]],span:best[1]-best[0],w,ht};
  }
  const unchanged=(a,b)=>['attempts','receipts','accepted','dragRequests','bubbleRequests','bubbleReceipts'].every(k=>a[k]===b[k]);
  for(const form of ['chibi','mature']){
    await h.switchForm(form);await h.invoke('window_location',{target:[.5,1],stroll:null});await h.nav.sync();
    await h.posture('idle');h.settle();
    let {p,span}=headChord(),step=Math.max(10,Math.min(18,Math.floor(span/3)));
    const transcript=(await state()).messages.length;
    const {listen,emit}=window.__TAURI__.event;
    let page=null,last=null,readyCount=0;
    const stopReady=await listen('aqua:gesture-bubble-ready',({payload})=>{page=payload;readyCount++;});
    const stopState=await listen('aqua:gesture-bubble-state',({payload})=>{last=payload;});
    async function untilPage(which,condition){for(let i=0;i<150;i++){if(condition())return;await wait(30);}throw Error(which+' bubble state unavailable');}
    async function probePage(mode){last=null;await emit('aqua:gesture-bubble-probe',mode);await untilPage('probe',()=>last!==null);return last;}
    function samePage(a,b){return a.instance===b.instance&&a.mode===b.mode&&a.draft===b.draft&&
      a.reply===b.reply&&Math.abs(a.draftTop-b.draftTop)<=1&&Math.abs(a.speechTop-b.speechTop)<=1&&Math.abs(a.historyTop-b.historyTop)<=1;}
    // First local glance is immediate; only after native interval does the single touch settle.
    await wait(2100);let before=counters();const ledger=(await state()).world_state.interactions;
    tap(p);let instant=counters();
    fail(instant.reflections===before.reflections+1&&unchanged(before,instant),'single micro reflection was not isolated');
    await wait(delay);let after=counters(),native=(await state()).world_state.interactions;
    fail(after.attempts===before.attempts+1&&after.receipts===before.receipts+1&&after.accepted===before.accepted+1,'single receipt not exactly once');
    fail(JSON.stringify(native)===JSON.stringify([...ledger,'pet'].slice(-3)),'single native ledger mismatch');
    rows.push({form,case:'单点',span,immediate:instant.reflections-before.reflections,receipt:after.accepted-before.accepted});
    before=counters();tap(p);await wait(75);tap(p);const openAt=performance.now();dbl(p);dbl(p);await wait(delay);
    // A first native WebView can still be constructing after the OS double-click interval. Wait for its actual receipt, while keeping the single-touch rejection window above.
    await untilPage('native chat-open receipt',()=>counters().bubbleReceipts>before.bubbleReceipts);
    after=counters();
    fail(after.attempts===before.attempts&&after.accepted===before.accepted&&after.bubbleRequests===before.bubbleRequests+1&&after.bubbleReceipts===before.bubbleReceipts+1,'double did not open exactly once without receipt');
    fail(after.reflections===before.reflections+1,'double micro reflection repeated');
    rows.push({form,case:'双击',receipt:0,bubble:1,reflection:1,observedOpenMs:Math.round(performance.now()-openAt)});
    await untilPage('ready',()=>page!==null);
    const compact=await probePage('compact');
    fail(compact.instance===page.instance&&compact.draft.endsWith('末尾编辑标记')&&compact.reply.endsWith('回复完整结束标记')&&compact.speechTop>0&&compact.draftTop>0,'native compact fixture missing scrollable text');
    for(const mode of ['compact','expanded']){
      if(mode==='expanded')await h.invoke('desktop_bubble',{action:'details'});
      const old=await probePage(mode),count=counters();
      if(mode==='expanded')fail(old.mode==='expanded'&&old.historyTop>0,'expanded fixture not actually scrolled');
      tap(p);await wait(70);tap(p);dbl(p);await wait(delay);
      const actual=await probePage('unchanged'),total=counters();
      fail(readyCount===1&&samePage(old,actual)&&total.bubbleRequests===count.bubbleRequests+1&&
        total.bubbleReceipts===count.bubbleReceipts+1&&total.attempts===count.attempts,'open bubble was recreated, changed, or double-accounted');
      rows.push({form,case:'既开重复双击',mode,receipt:0,bubble:1,samePage:true,draftLength:actual.draft.length,
        scroll:[actual.draftTop,actual.speechTop,actual.historyTop],viewport:actual.viewport});
    }
    for(const tab of ['settings','memory']){
      const prior=await probePage('unchanged'),offChat=await probePage('select-'+tab),count=counters();
      fail(offChat.tab===tab&&offChat.mode==='expanded'&&offChat.instance===prior.instance,'could not enter other panel');
      tap(p);await wait(70);tap(p);dbl(p);await wait(delay);
      await untilPage('re-activate chat',()=>counters().bubbleReceipts===count.bubbleReceipts+1);
      const restored=await probePage('unchanged'),total=counters();
      fail(readyCount===1&&restored.tab==='chat'&&restored.focus&&samePage(prior,restored)&&total.attempts===count.attempts,'could not return to intact draft from '+tab);
      rows.push({form,case:'从其他页回到同一对话',tab,instancePreserved:true,draftLength:restored.draft.length,historyTop:restored.historyTop});
    }
    stopReady();stopState();await h.closeBubble();await wait(100);
    // Actual head reversals, no gesture receipt during hold, one on release.
    await wait(2100);({p,span}=headChord());step=Math.max(10,Math.min(18,Math.floor(span/3)));
    before=counters();pointer('pointerdown',p);pointer('pointermove',[p[0]+step,p[1]]);
    await wait(40);pointer('pointermove',[p[0]-step,p[1]]);await wait(200);
    pointer('pointermove',[p[0]+step,p[1]]);fail(counters().attempts===before.attempts,'rub accounted while held');
    pointer('pointerup',p);await wait(150);after=counters();
    fail(after.attempts===before.attempts+1&&after.receipts===before.receipts+1&&after.accepted===before.accepted+1&&after.dragRequests===before.dragRequests,'rub did not settle exactly once');
    rows.push({form,case:'往复摸头',receipt:1,drag:0});
    before=counters();pointer('pointerdown',p);pointer('pointermove',[p[0]+80,p[1]]);pointer('pointerup',[p[0]+80,p[1]]);await wait(delay);
    after=counters();fail(after.dragRequests===before.dragRequests+1&&after.attempts===before.attempts,'directed drag selected touch');
    rows.push({form,case:'单向拖',request:1,receipt:0});
    before=counters();pointer('pointerdown',p);pointer('pointermove',[p[0]+step,p[1]]);pointer('pointercancel',p);pointer('pointerup',p);await wait(delay);
    fail(unchanged(before,counters()),'cancelled press produced receipt or chat');rows.push({form,case:'取消',receipt:0});
    before=counters();tap([1,1]);dbl([1,1]);await wait(delay);fail(unchanged(before,counters()),'transparent margin captured touch');rows.push({form,case:'透明边',receipt:0});
    await wait(2100);before=counters();tap(p);window.dispatchEvent(new Event('blur'));await wait(delay);
    after=counters();fail(after.accepted===before.accepted+1&&after.attempts===before.attempts+1,'completed tap was lost or duplicated after blur');
    rows.push({form,case:'点完失焦',receipt:1});
    // Native prefs lock still permits a real head contact, but no movement.
    await wait(2100);h.lock(true);const location=await h.invoke('window_location',{target:null,stroll:null});
    before=counters();pointer('pointerdown',p);pointer('pointermove',[p[0]+step,p[1]]);
    pointer('pointermove',[p[0]-step,p[1]]);pointer('pointerup',p);await wait(150);
    after=counters();fail(after.accepted===before.accepted+1&&after.dragRequests===before.dragRequests,'lock suppressed touch or requested movement');
    fail(JSON.stringify(location)===JSON.stringify(await h.invoke('window_location',{target:null,stroll:null})),'locked rub moved native window');
    h.lock(false);rows.push({form,case:'锁定摸头',receipt:1,moved:false});
    // A pending real single tap cannot land in the next model.
    before=counters();tap(p);
    await h.switchForm(form==='chibi'?'mature':'chibi');await wait(delay);
    after=counters();fail(after.attempts===before.attempts&&after.bubbleRequests===before.bubbleRequests,'form switch leaked pending tap');
    rows.push({form,case:'换形',receipt:0});
    fail((await state()).messages.length===transcript,'gestures created a conversation turn');
  }
  return {scope:'private real WebView2; DOM pointer events and native receipts, drag route only, no OS pointer injection',doubleClickMs:h.doubleClickMs,rows,trace:h.trace};
}
// Isolated synthetic native drag receipts + actual current rendered WebView targets.
// The only filesystem item is the fixture's disposable text file.
export async function checkStomachDrop(h){
  const sleep=ms=>new Promise(r=>setTimeout(r,ms)),rows=[];
  const native=(action,position=null)=>h.invoke('verify_stomach_drop',{action,position});
  const physical=(clientX,clientY)=>[clientX*devicePixelRatio,clientY*devicePixelRatio];
  const targetPoint=el=>{const q=el.getBoundingClientRect();return physical(q.left+q.width/2,q.top+q.height/2);};
  const point=(u,v)=>{const q=h.canvas().getBoundingClientRect();return physical(q.left+u*q.width,q.top+v*q.height);};
  const inspect=()=>native('inspect');
  const assert=(yes,message)=>{if(!yes)throw Error(message);};
  async function receipt(label,position,expected){
    const before=await inspect();await native('drop',position);
    await sleep(220);
    let after=await inspect();
    if(expected)for(let i=0;i<80&&after.items.length===before.items.length;i++){await sleep(25);after=await inspect();}
    assert(after.attempts===before.attempts+Number(expected)&&after.items.length===before.items.length+Number(expected),
      label+' unexpected ingest '+JSON.stringify({before:before.attempts,after:after.attempts,items:after.items.length}));
    assert(after.unchanged,'fixture original changed');
    if(expected){
      const item=after.items.at(-1);
      assert(item.file_name==='aqua-drop-probe.txt'&&item.byte_len>0&&item.preview_hash.length>0,label+' missing native hash/metadata');
      await h.files.release(item.item_id);
      const released=await inspect();assert(released.items.length===before.items.length&&released.unchanged,'release changed file');
    }
    rows.push({case:label,request:expected?1:0,receipt:expected?'metadata+hash':'none',originalUnchanged:true});
  }
  for(const form of ['chibi','mature']){
    await h.switchForm(form);await h.invoke('window_location',{target:[.5,1],stroll:null});await h.nav.sync();await h.posture('idle');h.settle();
    let body=null;
    for(const v of [.20,.25,.30,.35,.40,.45,.50])for(const u of [.5,.48,.52]){
      const sample=h.hit(u,v);
      if(!body&&sample.alpha>6&&['head','body','tail'].includes(sample.part))body=point(u,v);
    }
    assert(body,form+' no actual visible body sample');
    await receipt(form+' 可见身体',body,true);
    await receipt(form+' 透明空白',[1,1],false);
    // Enter on a visible character but release off the body: no ingest.
    await native('enter',body);await sleep(100);
    await receipt(form+' 身上进入、空白松手',[1,1],false);
    h.unready(true);try{await receipt(form+' 未就绪',body,false);}finally{h.unready(false);}
  }
  // Independent material render selects a real body pixel hidden by an
  // activity prop. The production classifier must see the prop, never the
  // covered skin. The reference uses the same per-form render camera.
  const form='mature';await h.posture('read');h.settle();
  const c=h.canvas(),w=c.width,ht=c.height,pose=h.readPose(),ref=reference(h.rig(),c,form);
  await ref.view.whenTexturesReady();
  let covered=null;
  try{
    for(const angle of [0,.6,-.6,1,-1]){
      const hidden=ref.draw(pose,angle,false),shown=ref.draw(pose,angle,true);
      h.draw(pose,angle);
      for(const behind of ['tail','shoe','face','other']){
        const p=find(w,ht,q=>{const i=offset(q,w,ht);return tag(hidden,i)===behind&&shown[i+3]>220&&diff(hidden,shown,i)>100;});
        if(!p)continue;
        const part=h.hit((p[0]+.5)/w,(p[1]+.5)/ht);
        if(part.part==='prop'){covered={p,behind};break;}
      }
      if(covered)break;
    }
    assert(covered,'no actual masked character point behind an ordinary activity prop');
    await receipt('普通道具遮住身体',point((covered.p[0]+.5)/w,(covered.p[1]+.5)/ht),false);
  }finally{ref.view.dispose();}
  h.panel(true);
  try{
    const target=document.querySelector('[data-stomach-feed-target]'),undo=document.querySelector('#undo');
    target.scrollIntoView({block:'center'});await sleep(100);
    assert(document.elementFromPoint(...targetPoint(target).map(n=>n/devicePixelRatio))?.closest('[data-stomach-feed-target]')===target,'explicit target not actually visible');
    await receipt('专用投喂区',targetPoint(target),true);
    undo.scrollIntoView({block:'center'});await sleep(50);
    await receipt('普通撤销按钮',targetPoint(undo),false);
  }finally{h.panel(false);}
  // A forged invocation, even with correct-looking coordinates, cannot read a path.
  const before=await inspect();let rejected=false;
  try{await h.invoke('stomach_ingest',{dropId:999999,position:[1,1]});}catch{rejected=true;}
  const after=await inspect();assert(rejected&&after.attempts===before.attempts+1&&after.items.length===before.items.length,'native receipt bypass accepted');
  await native('finish');
  return {scope:'private native fixture -> real WebView release gate -> real native file metadata/hash; synthetic event, no OS OLE',dpr:devicePixelRatio,rows,forgedDirectRejected:true,remainingItems:after.items.length,originalUnchanged:after.unchanged};
}
