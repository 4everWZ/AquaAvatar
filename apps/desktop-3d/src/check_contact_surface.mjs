// Verification only. A second ordinary shaded render tags known export materials;
// it never receives the skin classifier or reads its contact IDs to choose a point.
import {evaluatePoseWorldMatrices} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {createBrowserGlRenderer} from '../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
const need=(v,s)=>{if(!v)throw Error(s);};
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function reference(asset,canvas){
  const c=document.createElement('canvas');c.width=canvas.width;c.height=canvas.height;
  const view=createBrowserGlRenderer(c),gl=c.getContext('webgl2');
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
export async function checkContactSurface(h){
  const chat=async()=>(await h.invoke('desktop_status')).chat, start=await chat(), report={};
  const forms=['chibi','mature'], sheet=document.createElement('canvas');sheet.width=1024;sheet.height=594;
  const out=sheet.getContext('2d');out.fillStyle='#ecf0f3';out.fillRect(0,0,1024,594);
  const label=(s,x,y,size=16)=>{out.fillStyle='#193342';out.font=size+'px Segoe UI';out.fillText(s,x,y);};
  label('Aqua / 触碰与回弹',18,29,23);label('r18 工程绑定 · 同一时刻、姿态和相机',310,28);
  ['同一行：尾巴和鞋','读书 · 对照','读书 · 碰尾后'].forEach((v,i)=>label(v,[18,362,690][i],57));
  for(const form of forms){
    if(form!=='chibi')await h.switchForm(form);
    await h.posture('idle');for(let i=0;i<160;i++)h.step();
    const pose=h.readPose(), c=h.canvas(),w=c.width,ht=c.height,ref=reference(h.rig(),c);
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
        const evidence=h.capture(()=>tap(c,p));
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
      h.draw(startPose,side);const again=h.capture(()=>tap(c,visible));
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
      report[form]={...row,samePointAfterLift:reverse,occluded:{...blocked,underlying:was},
        whileReading:{tailPixels:changed,peakFlukeMm:mmValue(peak),residualFlukeMm:mmValue(end),maxPalmMm:mmValue(hand),duplicateAccepted:again.accepted,readingKept:true}};
    }finally{ref.view.dispose();}
  }
  const blob=await new Promise(resolve=>sheet.toBlob(resolve,'image/png'));
  await h.invoke('desktop_pose_sheet',{png:Array.from(new Uint8Array(await blob.arrayBuffer()))});
  const end=await chat();
  need(eq(start.messages,end.messages)&&eq(start.summary,end.summary)&&eq(start.memories,end.memories),'touch polluted permanent conversation');
  return {surface:report,chatTurnsAdded:end.messages.length-start.messages.length};
}
