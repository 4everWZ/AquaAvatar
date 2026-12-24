import {getAirBallArmBindings} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {freshPointerEvent,matureTailRestWitness} from './check_anatomical_touch.mjs';
import {ROUNDED_CONTACT_PHASE_PROFILE} from './walking_profile.mjs';
import {EYE_HEIGHT} from '../../../packages/motion-engine/constraints.mjs';
const subtract=(a,b)=>a.map((x,i)=>x-b[i]),dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const distance=(a,b)=>Math.hypot(...subtract(a,b)),unit=a=>{const l=Math.hypot(...a);return l>1e-8?a.map(x=>x/l):null;};
const angle=(a,b)=>Math.acos(Math.max(-1,Math.min(1,dot(a,b))));
const local=(basis,v)=>basis.map(x=>dot(x,v)),world=(basis,v)=>unit([0,1,2].map(i=>basis.reduce((s,a,j)=>s+a[i]*v[j],0)));
export function createHandBallLookObserver(h){
 let baseline=null,session=null;const pictures=new Map();
 // A deliberately narrow private read of the exact previously submitted pose.
 // The facing direction is a body-relative HEAD proxy calibrated from the
 // actual neutral draw, not a claim about the optical axis of either iris.
 function read(){
  const pose=h.frame(),asset=h.asset(),draw=h.drawn(pose),owner=h.lookState();
  assert(draw&&asset&&owner&&Number.isSafeInteger(owner.modelEpoch),'missing actual hand-ball pose draw');
  assert(draw.id>0&&draw.matrices.length===asset.nodes.length*16,'wrong actual hand-ball rig');
  const ids=names=>asset.nodes.findIndex(n=>names.includes(n.name));
  const head=ids(['J_Bip_C_Head','head']),chest=ids(['J_Bip_C_Chest','chest']),eyes=[ids(['J_Adj_L_FaceEye','eye.L']),ids(['J_Adj_R_FaceEye','eye.R'])],feet=[ids(['J_Bip_L_Foot','foot.L']),ids(['J_Bip_R_Foot','foot.R'])],arms=getAirBallArmBindings(asset.nodes);
  assert([head,chest,...eyes,...feet].every(i=>i>=0)&&arms,'actual hand-ball head/feet identities unavailable');
  const p=i=>Array.from(draw.matrices.slice(16*i+12,16*i+15));
  const basis=i=>[0,4,8].map(k=>unit(Array.from(draw.matrices.slice(i*16+k,i*16+k+3))));
  const eye=p(eyes[0]).map((x,i)=>(x+p(eyes[1])[i])/2),hb=basis(head),cb=basis(chest);
  assert(hb.every(Boolean)&&cb.every(Boolean)&&asset.height>0,'invalid actual head/torso axes');
  const ball=draw.handBall,root=[...pose.rootPosition],target=owner.target;
  const expected=ball&&ball.center.map((v,i)=>(v-eye[i])/asset.height+root[i]+(i===1?EYE_HEIGHT:0));
  const uv=ball&&h.project(ball.center);
  let tail=null;
  if(h.form()==='mature'&&h.restProfile===ROUNDED_CONTACT_PHASE_PROFILE){
   const x=matureTailRestWitness(asset,draw,h.camera(),pose);
   if(x)tail={authored:x.authoredRest,ok:x.ok,vertices:['L','R'].map(k=>x.leaves[k].points.map(p=>p.vertex)),low:['L','R'].map(k=>x.leaves[k].minMm)};
  }
  return {at:performance.now(),tail,form:h.form(),modelEpoch:owner.modelEpoch,meshEpoch:draw.meshEpoch,drawId:draw.id,height:asset.height,root,rootYaw:pose.rootYaw,loc:pose.locomotion,
   head:p(head),eye,hb,cb,headYaw:pose.headYaw,headPitch:pose.headPitch,gaze:{...pose.gaze},feet:feet.map(p),planted:['L','R'].map(side=>pose.footContacts?.[side]?.planted===true),
   wrists:{L:p(arms.L[2]),R:p(arms.R[2])},reach:pose.toyReach?.weight??0,side:pose.toyReach?.side??null,ball:ball?{...ball,uv}:null,
   target:target?[...target]:null,targetError:target&&expected?distance(target,expected):null};
 }
 function seed(s,source){
  const f=[Math.sin(s.rootYaw),0,Math.cos(s.rootYaw)],headLocal=local(s.hb,f),torsoLocal=local(s.cb,f);
  return {s,headLocal,torsoLocal,source};
 }
 function photo(){
  const canvas=document.querySelector('canvas'),copy=document.createElement('canvas');copy.width=canvas.width;copy.height=canvas.height;copy.getContext('2d').drawImage(canvas,0,0);
  const tiny=document.createElement('canvas');tiny.width=tiny.height=16;const cx=tiny.getContext('2d');cx.drawImage(copy,0,0,16,16);
  assert(cx.getImageData(0,0,16,16).data.some((v,i)=>i%4===3&&v>0),'empty actual hand-ball attention capture');return copy;
 }
 function withGeometry(s){
  const b=session.base;if(!b)return s;
  assert(s.modelEpoch===b.s.modelEpoch&&s.meshEpoch===b.s.meshEpoch&&s.form===b.s.form,'hand-ball look crossed rig epoch');
  const headForward=world(s.hb,b.headLocal),restForward=world(s.cb,b.torsoLocal);
  const targetDir=s.ball&&unit(subtract(s.ball.center,s.eye));assert(headForward&&restForward,'invalid head direction');
  return {...s,headForward,restForward,headTravel:angle(headForward,restForward),directionGain:targetDir?angle(restForward,targetDir)-angle(headForward,targetDir):null,
   wristDistance:s.ball?{L:distance(s.wrists.L,s.ball.center),R:distance(s.wrists.R,s.ball.center)}:null,
   footTravelMm:feetDelta(s,session.offer??s),rootTravel:distance(s.root,(session.offer??s).root)};
 }
 function matched(s,life){
  if(!s.ball||!life||life.lease!==session.lease||Math.abs(s.ball.radius-life.radius)>1e-8)return false;
  if(!s.ball.uv?.every(x=>Number.isFinite(x)&&x>=0&&x<=1))return false;
  if(!life.spent)return life.revision===1&&distance(s.ball.center,life.center)<1e-7;
  if(life.revision!==2||!life.from)return false;
  const path=subtract(life.center,life.from),len=dot(path,path),t=len>0?dot(subtract(s.ball.center,life.from),path)/len:-1;
  return t>=-1e-6&&t<=1+1e-6&&distance(s.ball.center,life.from.map((v,i)=>v+path[i]*t))<1e-6;
 }
 const actualTarget=s=>s.targetError!==null&&s.targetError<1e-6;
 const feetDelta=(a,b)=>1000*Math.max(...a.feet.map((v,i)=>distance(v,b.feet[i])));
 const contactBits=s=>s?.planted.reduce((m,x,i)=>m+(x?1<<i:0),0)??null;
 const mm=x=>Number.isFinite(x)?Math.round(x*1000)/1000:null;
 return {
  baseline(optional=false){
   if(h.active())return;
   const s=read();if(!optional)assert(!s.ball&&!s.target,'old ball/gaze survived ready or form switch');
   if(!s.ball&&!s.target&&s.loc==='ground')baseline=seed(s,'actual prior no-ball draw');
  },
  begin(offer,picture,afterWalk=false){
   const p=h.frame(),owner=h.lookState();
   const b=baseline?.s.form===h.form()&&baseline.s.modelEpoch===owner.modelEpoch&&distance(p.rootPosition,baseline.s.root)<.02&&Math.abs(p.rootYaw-baseline.s.rootYaw)<.1?baseline:null;
   session={lease:offer.lease,base:b,picture,afterWalk,images:{},early:[],samples:[],offer:null,firstReach:null,approach:null,contact:null,follow:null,followAttempts:0,nextFollowAt:0};baseline=null;
  },
  draw(){
   const a=session,life=h.state();if(!a||!life||life.lease!==a.lease)return;
   const weight=h.frame().toyReach?.weight??0;
   const want=!a.offer||(!life.spent&&!a.contact&&((weight<=.001&&a.early.length<4)||(weight>.001&&!a.firstReach)||(weight>=.08&&!a.approach)))||(life.spent&&!a.follow&&a.followAttempts<8&&performance.now()>=a.nextFollowAt);
   if(!want)return;
   if(life.spent){a.followAttempts++;a.nextFollowAt=performance.now()+35;}
   const raw=read();if(!matched(raw,life)||a.samples.at(-1)?.drawId===raw.drawId)return;
   if(!a.base)a.base=seed(raw,'first actual ball draw (no earlier stable baseline)');
   const s=withGeometry(raw);a.samples.push(s);
   if(!a.offer&&!life.spent){
    // Tiny immediate canvas witness at projected sphere center, not a
    // sphere-only mask (other material could also contribute here).
    const canvas=document.querySelector('canvas'),gl=canvas.getContext('webgl2'),[u,v]=s.ball.uv;
    const x=Math.max(0,Math.min(canvas.width-3,Math.floor(u*canvas.width)-1)),y=Math.max(0,Math.min(canvas.height-3,Math.floor((1-v)*canvas.height)-1)),pixels=new Uint8Array(36);
    gl.readPixels(x,y,3,3,gl.RGBA,gl.UNSIGNED_BYTE,pixels);s.ballNeighborhoodAlphaSamples=pixels.filter((x,i)=>i%4===3&&x>0).length;
    a.offer=s;if(a.picture)a.images.offer=photo();
   }
   if(!life.spent&&!a.contact){
    if(weight<=.001&&a.early.length<4)a.early.push(s);
    if(weight>.001&&!a.firstReach)a.firstReach=s;
    if(weight>=.08&&!a.approach&&actualTarget(s)){a.approach=s;if(a.picture)a.images.reach=photo();}
   }
   if(life.spent&&distance(s.ball.center,life.from)>.003&&actualTarget(s)){a.follow=s;if(a.picture)a.images.follow=photo();}
  },
  contact(request,canvas){
   const a=session,life=h.state();if(!a||request.lease!==a.lease||request.revision!==1)return;
   const raw=read();if(!matched(raw,life))return;
   if(!a.base)a.base=seed(raw,'first contact draw (earlier stable baseline missing)');
   const s=withGeometry(raw);a.contact={sample:s,request:{...request}};
   if(a.samples.at(-1)?.drawId!==s.drawId)a.samples.push(s);
  },
  async finish(receipt,hit){
   const a=session;assert(a&&receipt.lease===a.lease,'missing same-offer attention observation');
   const end=performance.now()+1600;let rest=null;
   // Use the existing body's fixed fixture timestep and original lease clocks.
   // No synthetic renderer, invented look target or forced pose/retirement.
   while(performance.now()<end){
    h.step();h.render();this.draw();
    if(!h.active()&&!h.lookState().target&&a.base&&Math.abs(h.frame().headYaw-a.base.s.headYaw)<.12&&Math.abs(h.frame().headPitch-a.base.s.headPitch)<.12){const s=withGeometry(read());if(!s.ball&&s.headTravel<.12){rest=s;if(a.picture)a.images.recover=photo();break;}}
    await sleep(16);
   }
   const c=a.contact,contactBound=!!(c&&receipt.revision===2&&receipt.spent&&c.request.lease===receipt.lease&&c.request.mesh===hit.mesh&&c.request.primitive===hit.primitive&&c.request.triangle===hit.triangle&&hit.visiblePixels>0);
   const directionObserved=!!(a.offer?.ballNeighborhoodAlphaSamples>0&&actualTarget(a.offer)&&a.approach&&c&&actualTarget(a.approach)&&actualTarget(c.sample)&&Math.max(a.approach.directionGain??-1,c.sample.directionGain??-1)>.035);
   const followObserved=!!(a.follow&&a.follow.directionGain>.025&&actualTarget(a.follow)&&a.follow.drawId>(c?.sample.drawId??0));
   const samples=[...a.samples,...(rest?[rest]:[])],pre=a.base?.s,offer=a.offer;
   // Arrival can leave both ankles changing at the same root position. Check
   // the last submitted no-toy pose against the first offer AND check the
   // entire sampled reach/follow/recovery against that offer, separately.
   const before=pre&&!pre.ball&&offer&&pre.drawId<offer.drawId?pre:null;
   const preAnkle=before?feetDelta(offer,before):null,preRoot=before?distance(offer.root,before.root):null;
   const supportKept=!!(before&&before.planted.every(Boolean)&&preAnkle<8&&preRoot<.02&&samples.length&&samples.every(s=>s.loc==='ground'&&s.planted.every(Boolean)&&s.footTravelMm<8&&s.rootTravel<.02));
   const earlyHead=a.early.find(s=>s.drawId>offer?.drawId&&s.directionGain-(offer?.directionGain??0)>.005&&actualTarget(s)&&s.reach<=.001);
   const phases=[offer,a.firstReach,a.approach,c?.sample,a.follow,rest];
   const report={lease:a.lease,modelEpoch:a.base?.s.modelEpoch,baseline:a.base?.source,contactBound,directionObserved,followObserved,recovered:!!rest,supportKept,firstHeadBeforeReach:!!(earlyHead&&a.firstReach&&earlyHead.drawId<a.firstReach.drawId),
    // Keep the IPC receipt small. Full hand/triangle data lives in the same row;
    // the image keeps the actual character, not repeated matrices or point clouds.
    phaseDraws:[a.offer,earlyHead,a.firstReach,a.approach,c?.sample,a.follow,rest].map(s=>s?.drawId??null),
    preOffer:before?{draw:before.drawId,elapsedMs:Math.round(offer.at-before.at),ankleMm:mm(preAnkle),rootMm:mm(preRoot*1000),planted:contactBits(before)}:null,
    ankleMm:phases.map(s=>mm(s?.footTravelMm)),planted:phases.map(contactBits),
    phaseHeadDeg:[a.approach,c?.sample,a.follow,rest].map(s=>s?Math.round(s.headTravel*18000/Math.PI)/100:null),
    towardBallDeg:[a.approach,c?.sample,a.follow].map(s=>s?.directionGain==null?null:Math.round(s.directionGain*18000/Math.PI)/100),
    movedBallMm:a.follow?Math.round(distance(a.follow.ball.center,receipt.from)*100000)/100:null,
    maxFootMm:samples.length?Math.round(Math.max(...samples.map(s=>s.footTravelMm))*1000)/1000:null,
    maxRootMm:samples.length?Math.round(Math.max(...samples.map(s=>s.rootTravel))*100000)/100:null};
   if(h.form()==='mature'&&h.restProfile===ROUNDED_CONTACT_PHASE_PROFILE){
    // Keeping the established standing curve throughout a hand-only action is
    // distinct from recovering it naturally after the locomotion owner retires.
    const rows=[before,...phases].map(s=>s?.tail);
    const sampled=rows.every(t=>t&&t.low.every(y=>Number.isFinite(y)&&y>=0)&&JSON.stringify(t.vertices)===JSON.stringify(rows[0]?.vertices));
    const recoveredTail=rest?.tail?.ok===true;
    const held=rows.every(t=>t?.ok===true);
    const handoff=!!(a.afterWalk&&sampled&&before&&!before.tail?.ok&&recoveredTail&&rows.slice(1).every(t=>Math.max(...t.low)<=Math.max(...before.tail.low)+8));
    report.tailRest={ok:sampled&&recoveredTail&&(held||handoff),held,handoff,vertices:rows[0]?.vertices,
     draws:[before,...phases].map(s=>s?.drawId??null),owned:rows.map(t=>t?.authored??null),clearanceMm:rows.map(t=>t?.low.map(mm)??null)};
   }
   if(a.picture&&a.images.offer&&a.images.reach&&a.images.follow&&a.images.recover)pictures.set(h.form(),{images:a.images,report});
   session=null;return report;
  },
  cleared(){return !h.active()&&h.lookState().target===null;},
  async saveSheet(){
   assert(pictures.size===2,'no actual complete attention sequence for both forms');
   const keys=['offer','reach','follow','recover'],panels=[...pictures.values()].flatMap(p=>keys.map(k=>p.images[k]));
   const width=Math.max(...panels.map(c=>c.width)),height=Math.max(...panels.map(c=>c.height));
   const c=document.createElement('canvas');c.width=4*width;c.height=2*(height+28);const cx=c.getContext('2d');cx.fillStyle='#eaf0f7';cx.fillRect(0,0,c.width,c.height);cx.font='14px sans-serif';cx.fillStyle='#21354d';
   for(const [i,form] of ['chibi','mature'].entries()){const p=pictures.get(form);for(const [j,key]of keys.entries()){
     const im=p.images[key],label=['First actual ball','Reach toward ball','Follow the moved ball','Retired / recovered'][j],y=i*(height+28);
     cx.fillText(form+' / '+label,j*width+8,y+19);cx.drawImage(im,j*width+(width-im.width)/2,y+28);
   }}
   const png=await new Promise(ok=>c.toBlob(ok,'image/png'));assert(png&&png.size<8_000_000,'invalid actual attention sheet');
   await h.invoke('desktop_pose_sheet',{kind:'air_ball_attention',png:Array.from(new Uint8Array(await png.arrayBuffer()))});
  },
 };
}

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const assert=(c,m)=>{if(!c)throw Error(m);};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export async function checkAirBall(h){
 const rows=[];
 const attention=h.ownJourney&&h.lookState?createHandBallLookObserver(h):null;
 let journeyContact=null;
 if(h.ownJourney)h.captureContact?.((request,canvas,uv)=>{attention?.contact(request,canvas);journeyContact?.(request,canvas,uv);});
 const adapter=()=>{const gl=document.querySelector('canvas').getContext('webgl2'),s=gl.getExtension('WEBGL_debug_renderer_info');return gl.getParameter(s?.UNMASKED_RENDERER_WEBGL??gl.RENDERER);};
 const accessible=b=>{if(!b)return false;const r=b.getBoundingClientRect();return r.width>0&&r.height>0&&b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));};
 async function waitFor(f,label){const end=performance.now()+2400;while(!f()&&performance.now()<end)await sleep(12);assert(f(),label);}
 async function clickAction(name){
  const c=document.querySelector('canvas'),gl=c.getContext('webgl2'),w=c.width,ht=c.height,rgba=new Uint8Array(w*ht*4);
  h.render();gl.readPixels(0,0,w,ht,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
  let point;for(let y=Math.floor(ht*.28);y<ht*.55&&!point;y+=8){for(let x=Math.floor(w*.24);x<w*.76;x+=6){if(rgba[4*((ht-1-y)*w+x)+3]>245){point=[(x+.5)/w,(y+.5)/ht];break;}}}
  assert(point,'no visible original canvas point for toolbar hover');await h.controls.probe(point);
  const trigger=document.querySelector('[data-action=actions]'),button=document.querySelector('[data-action='+name+']');
  await waitFor(()=>accessible(trigger),'action toolbar not physically reachable');
  if(name==='air-ball'){trigger.click();assert(accessible(button),'bubble action clipped or covered in native WebView');const label=h.active()?(h.state()?.spent?'收起浮泡':'把浮泡拨开'):'放个浮泡';assert(button.textContent===label,'stale visible action label');}
  else assert(accessible(button),'chat button clipped or covered in native WebView');
  button.click();
 }
 const sheet=document.createElement('canvas');sheet.width=1020;sheet.height=790;
 const ctx=sheet.getContext('2d');ctx.fillStyle='#eaf0f7';ctx.fillRect(0,0,sheet.width,sheet.height);
 const journeySheet=h.ownJourney?document.createElement('canvas'):null;
 const jc=journeySheet?.getContext('2d');
 if(journeySheet){
  journeySheet.width=1260;journeySheet.height=1000;
  jc.fillStyle='#eaf0f7';jc.fillRect(0,0,1260,1000);
  jc.fillStyle='#152b45';jc.font='bold 29px sans-serif';jc.fillText('Aqua · A real autonomous hand-play journey',18,36);
  jc.font='15px sans-serif';jc.fillText('Private daylight verification · actual elapsed waiting, native HWND arrival and visible hand receipt',18,61);
 }
 function cloneVisible(c){
  const copy=document.createElement('canvas');copy.width=c.width;copy.height=c.height;
  copy.getContext('2d').drawImage(c,0,0);
  // An empty/compositor-cleared canvas is not evidence. This tiny read is
  // solely a check on the recorded pixels, not a synthetic render.
  const sample=document.createElement('canvas');sample.width=32;sample.height=26;
  const sc=sample.getContext('2d');sc.drawImage(copy,0,0,32,26);
  assert(sc.getImageData(0,0,32,26).data.some((v,i)=>i%4===3&&v>0),'empty private canvas capture');
  return copy;
 }
 function journeyPicture(form,walk,placed,contact,recorded,start,at,hit,elapsed){
  assert(jc&&walk?.canvas&&placed&&contact?.canvas&&contact.uv,'missing real journey image');
  const y=form==='chibi'?79:537,cardW=404,cardH=330,xs=[18,428,838];
  jc.fillStyle='#152b45';jc.font='bold 21px sans-serif';jc.fillText(form==='chibi'?'Chibi':'Mature',18,y+23);
  const labels=['01 / Walking','02 / Own bubble offered','03 / Visible hand contact'];
  for(let i=0;i<3;i++){
   const x=xs[i],im=[walk.canvas,placed,contact.canvas][i];
   jc.fillStyle='#f8fafc';jc.fillRect(x,y+35,cardW,cardH);
   jc.fillStyle='#263f59';jc.font='bold 17px sans-serif';jc.fillText(labels[i],x+10,y+57);
   const scale=Math.min(cardW/im.width,(cardH-28)/im.height),w=im.width*scale,ht=im.height*scale;
   jc.drawImage(im,x+(cardW-w)/2,y+65,w,ht);
  }
  // Inset is an explicitly labelled crop of the exact submitted frame, never
  // a second pose or a repeat of a requested motion.
  const im=contact.canvas,uv=contact.uv,cw=im.width*.26,ch=im.height*.23;
  const sx=Math.max(0,Math.min(im.width-cw,uv[0]*im.width-cw/2));
  const sy=Math.max(0,Math.min(im.height-ch,uv[1]*im.height-ch/2));
  const iz=uv[0]>.5?xs[2]+7:xs[2]+cardW-152,iy=y+273;
  jc.fillStyle='#d9e4f1';jc.fillRect(iz,iy,145,87);
  jc.drawImage(im,sx,sy,cw,ch,iz+3,iy+3,139,64);
  jc.fillStyle='#263f59';jc.font='12px sans-serif';jc.fillText('Same frame, detail crop',iz+5,iy+81);
  const fmt=n=>Number(n).toFixed(3);
  jc.fillStyle='#263f59';jc.font='14px sans-serif';
  jc.fillText('Measured HWND x (normalized workspace)',18,y+389);
  const left=18,width=760,lineY=y+414;
  jc.strokeStyle='#8a9daf';jc.lineWidth=1;jc.beginPath();jc.moveTo(left,lineY);jc.lineTo(left+width,lineY);jc.stroke();
  jc.strokeStyle='#277b9a';jc.lineWidth=3;jc.beginPath();jc.moveTo(left+start[0]*width,lineY);jc.lineTo(left+at[0]*width,lineY);jc.stroke();
  for(const [p,col] of [[start,'#50667e'],[walk.anchor,'#ee9e3c'],[at,'#277b9a']]){
   jc.fillStyle=col;jc.beginPath();jc.arc(left+p[0]*width,lineY,5,0,2*Math.PI);jc.fill();
  }
  jc.fillStyle='#263f59';jc.font='13px sans-serif';
  jc.fillText(`Start ${fmt(start[0])} → walking ${fmt(walk.anchor[0])} → arrived ${fmt(at[0])}   |   Δx ${fmt(Math.abs(at[0]-start[0]))}`,18,y+438);
  jc.fillText(`Actual y: ${fmt(recorded.point[1])} · elapsed ${elapsed.toFixed(1)} s`,18,y+454);
  jc.fillStyle='#263f59';jc.font='bold 15px sans-serif';
  jc.fillText(`Native receipt r2 · ${Math.round(hit.ms)} ms after offer`,838,y+389);
  jc.font='14px sans-serif';jc.fillText(`${hit.visiblePixels} visible contact samples · hand ${hit.side}`,838,y+413);
  jc.fillText('No extra chat turns',838,y+438);
 }
 function picture(form,col,caption,point){
  h.render();const c=document.querySelector('canvas'),uv=h.project(point),x=340*col,y=form==='chibi'?0:395;assert(uv,'floating toy not projectable');
  const px=Math.max(0,Math.min(c.width*.7,uv[0]*c.width-c.width*.15)),py=Math.max(0,Math.min(c.height*.77,uv[1]*c.height-c.height*.115));
  ctx.fillStyle='#1e3248';ctx.font='bold 15px sans-serif';ctx.fillText((form==='chibi'?'Chibi':'Mature')+'  /  '+caption,x+9,y+22);
  ctx.drawImage(c,x+3,y+28,334,271);
  for(const [left,color] of [[x+3,'#f1f5fb'],[x+171,'#25374c']]){ctx.fillStyle=color;ctx.fillRect(left,y+300,166,88);ctx.drawImage(c,px,py,c.width*.30,c.height*.23,left+8,y+300,148,88);}
 }
 async function ready(form){
  if(h.form?.()!==form)await h.switchForm(form);
  await h.invoke('window_location',{target:[.5,1],stroll:null});await h.nav.sync();
  await h.posture('idle');await h.poll();
  for(let i=0;i<180;i++)h.step();h.render();
  assert(!h.active(),'previous lease still active');
  assert(h.frame().locomotion==='ground'&&Math.hypot(...h.frame().rootVelocity)<.03,form+' did not settle into a real grounded idle '+JSON.stringify({actual:h.nav.measured(),root:h.frame().rootPosition,locomotion:h.frame().locomotion,velocity:h.frame().rootVelocity}));
  attention?.baseline();
 }
 async function offer(scenario){
  await clickAction('air-ball');
  try {await waitFor(()=>h.active(),'no proposal/lease');}
  catch(error){
   const status=await h.invoke('desktop_status'),life=status.chat?.world_state?.life,n=document.querySelector('#notice')?.textContent;
   throw Error(h.form()+' '+scenario+': '+String(error)+'; '+JSON.stringify({notice:n,local:h.offerStatus(),life:{posture:life?.posture,revision:life?.revision,energy:life?.energy}}));
  }
  const start=h.state();assert(start.revision===1&&!start.spent,'native offer invalid');
  if(scenario==='first hand'||scenario==='second hand')attention?.begin(start,scenario==='first hand');
  h.render();attention?.draw();return start;
 }
 async function playUntilSpent(){
  const start=performance.now(),until=start+1900,ticks=[];
  while(performance.now()<until){const begin=performance.now();h.step();h.render();attention?.draw();const drawn=performance.now();await sleep(16);const end=performance.now();ticks.push([Math.round(begin-start),Math.round(drawn-begin),Math.round(end-drawn)]);const r=h.state();if(r?.spent)return r;}
  const events=h.trace(),compact=events.length>12?[events[0],events[Math.floor(events.length/3)],events[Math.floor(events.length*2/3)],...events.slice(-6)]:events;throw Error('visible hand contact did not produce one native receipt '+JSON.stringify({samples:events.length,compact,state:h.state(),hidden:document.hidden,adapter:adapter(),notice:document.querySelector('#notice')?.textContent,cadence:ticks.slice(-5)}));
 }
 async function ownJourney(form,ownerLease,before){
  // Daylight, the selector's random epoch and the pointer sample are registered.
  // Time, ordinary offline policy, real HWND arrival and hand contact run normally.
  const started=performance.now(),limit=started+128000,t0=await h.invoke('window_location',{target:null});
  const counter=before.messages.length;let motion=null,arrival=null,latest=null,offered=null,lastPoll=0,lastFrame=started,demonstrationFaded=false;const opportunities=[];
  let walkImage=null,placedImage=null,contactImage=null;
  journeyContact=(request,canvas,uv)=>{
   // Executed at the verified winner frame, before native Contact is awaited.
   // Accept it later only if this exact lease and triangle receive the receipt.
   contactImage={canvas:cloneVisible(canvas),uv:uv&&[...uv],request:{...request}};
  };
  assert(t0?.[1]>=.998,'native starting location is not on the floor: '+JSON.stringify(t0));
  const initialRoute = await h.controls.probe(null); // known pointer outside Aqua
  assert(initialRoute===true && h.privatePointerOutside(),'no confirmed outside-pointer pass-through before private outing');
  h.trace();
  while(performance.now()<limit&&!offered){
   const time=performance.now();let dt=Math.min(.1,(time-lastFrame)/1000);lastFrame=time;
   while(dt>.0001){const d=Math.min(dt,1/60);h.step(d);dt-=d;}
   // Driving the actual controller/host matters here: never feed its target back as arrival.
   h.render();
   // Read the preceding accepted position from the real navigation adapter (its
   // last native HWND response). Copy this canvas synchronously, before the next
   // host move/compositor task can clear the visible WebGL drawing buffer.
   if(motion&&h.nav.moving()){
    const actual=h.nav.measured(),f=h.frame(),span=motion.to[0]-motion.from[0];
    const progress=actual&&Math.abs(span)>.04?(actual[0]-motion.from[0])/span:-1;
    const swing=Math.abs(f.legSwingL-f.legSwingR),speed=Math.hypot(...f.rootVelocity);
    if(actual&&progress>.16&&progress<.84&&Math.abs(actual[0]-motion.from[0])>.012
       &&f.locomotion==='ground'&&speed>.025&&(!walkImage||swing>walkImage.swing+.04)){
     walkImage={canvas:cloneVisible(document.querySelector('canvas')),anchor:[...actual],swing,speed,legSwingL:f.legSwingL,legSwingR:f.legSwingR,progress};
    }
   }
   const ended=await h.followTravel();if(ended)arrival=ended;
   if(!h.active())demonstrationFaded=true;
   if(time-lastPoll>900){lastPoll=time;
    // This native poll can issue the next offer. The preceding *actual* draw
    // is its control even when the final settling step kept root/yaw fixed.
    if(!h.active()&&!h.nav.moving()&&h.frame().locomotion==='ground')attention?.baseline(true);
    const life=await h.poll();if(life){latest=life;
    if(life.motion){assert(life.toys==null&&life.motion_source==='offline','owner/pearl/model route was substituted for an autonomous offline stroll');if(!motion){motion={from:t0,to:life.motion.point,revision:life.revision};assert(motion.to[1]===1,'registered outing chose an unsupported destination '+JSON.stringify({form,t0,initialRoute,motion}));}else{assert(same(life.motion.point,motion.to),'the verified outing changed destination before earning a toy');}}
   }}
   opportunities.push(...h.trace().filter(e=>e.stage==='private opportunity'));
   const miss=opportunities.find(e=>e.result!=='placed');
   if(miss)throw Error('valid invitation had no grounded visible hand reach '+JSON.stringify({form,from:t0,motion,arrivalRevision:arrival?.revision,miss}));
   const b=h.state();
   if(b&&b.lease!==ownerLease){assert(demonstrationFaded&&motion&&arrival,'hand toy placed without a prior real walk and arrival');offered=b;
    attention?.begin(b,false,true);h.render();attention?.draw();placedImage=cloneVisible(document.querySelector('canvas'));break;}
   await sleep(motion?16:40);
  }
  if(!offered)throw Error('self-play did not produce a fresh local hand toy '+JSON.stringify({form,t0,initialRoute:initialRoute??null,demonstrationFaded,motion,arrival,life:latest&&{posture:latest.posture,energy:latest.energy,revision:latest.revision,decision:latest.last_decision,recent:latest.recent_motion.slice(-1)},opportunities,events:h.trace().slice(-6)}));
  const recorded=arrival.recent_motion.at(-1),at=await h.invoke('window_location',{target:null}),delta=Math.hypot(at[0]-t0[0],at[1]-t0[1]);
  assert(recorded?.outcome==='arrived'&&same(recorded.target,motion.to)&&recorded.point?.[1]>=.998&&delta>.04&&Math.hypot(at[0]-recorded.point[0],at[1]-recorded.point[1])<=.002,'no independently measured HWND arrival');
  const spent=await playUntilSpent(),ev=h.trace(),hit=ev.find(e=>e.stage==='contact');
  journeyContact=null;
  assert(opportunities.some(e=>e.result==='placed')&&hit&&spent.revision===2&&spent.lease===offered.lease,'own return did not use the same visible hand pipeline');
  assert(walkImage&&placedImage&&contactImage&&contactImage.request.lease===spent.lease&&contactImage.request.revision===1
      &&contactImage.request.mesh===hit.mesh&&contactImage.request.primitive===hit.primitive&&contactImage.request.triangle===hit.triangle
      &&hit.visiblePixels>0&&walkImage.swing>.015,'missing matched real mid-walk or accepted contact capture');
  const elapsed=Math.round((performance.now()-started)/100)/10;
  journeyPicture(form,walkImage,placedImage,contactImage,recorded,t0,at,hit,elapsed);
  const after=(await h.invoke('desktop_status')).chat;assert(after.messages.length===counter,'autonomous play wrote into the conversation');
  const look=await attention?.finish(spent,hit);
  rows.push({form,case:'spontaneous hand play after real walk',attention:look,input:'cursor leaves own isolated window after an explicit, visibly completed demonstration',source:'offline',durationSec:elapsed,ownerLease,ownLease:spent.lease,actualWindowTravel:delta,arrival:recorded,contact:hit,chatTurnsAdded:after.messages.length-counter,
   journeyPictures:{from:t0,walking:walkImage.anchor,duringLocomotion:'ground',legSwing:[walkImage.legSwingL,walkImage.legSwingR],speed:walkImage.speed,progress:walkImage.progress,offeredAt:at,receiptLease:contactImage.request.lease,receiptTriangle:contactImage.request.triangle,receiptProjected:contactImage.uv}});
 }
 // Separate short owned-child input replay; normal hand/initiative matrix is unchanged.
 async function directOwnedPointer(form,blankControl){
  await ready(form);h.trace();
  const before=(await h.invoke('desktop_status')).chat,c=document.querySelector('canvas'),box=c.getBoundingClientRect(),events=[];
  const viewport=p=>[(box.left+p[0]*box.width)/innerWidth,(box.top+p[1]*box.height)/innerHeight];
  const onCanvas=p=>document.elementFromPoint(box.left+p[0]*box.width,box.top+p[1]*box.height)===c;
  let seq=0,run=true,timer=null,last=performance.now(),fault=null;
  const listen=e=>{
   const p=[(e.clientX-box.left)/box.width,(e.clientY-box.top)/box.height];
   events.push({seq:++seq,type:e.type,trusted:e.isTrusted,canvas:e.target===c,p,buttons:e.buttons,part:e.target===c?h.hit(...p).part:null,at:performance.now()});
  };
  async function send(type,p,buttons){
   const n=seq,at=performance.now(),action=type==='pointerdown'?'down':'up';
   const posted=await h.invoke('verify_anatomical_mouse',{action,point:viewport(p)});
   assert(posted.posted&&posted.class==='Chrome_RenderWidgetHostHWND','not owned child input');
   const find=()=>freshPointerEvent(events,n,type,p,[box.width,box.height],true,buttons);
   while(!find()&&performance.now()-at<380)await sleep(5);
   assert(find(),'no fresh trusted child '+type);
   return {...find(),posted:posted.posted};
  }
  function tick(){
   if(!run)return;
   try{const now=performance.now();h.step(Math.max(0,(now-last)/1000));last=now;h.render();}
   catch(e){fault=String(e);run=false;return;}
   timer=setTimeout(tick,16);
  }
  for(const t of ['pointerdown','pointerup'])document.addEventListener(t,listen,true);
  let downAttempt=null;
  try{
   // Same normal rendered offer, then continuously run elapsed-time fixture
   // stepping while messages/acknowledgements cross the owned WebView.
   const old=await offer('direct owner pointer');const started=performance.now(),center=h.project(old.center);
   assert(center,'actual ball is not projected');last=performance.now();timer=setTimeout(tick,16);
   const samples=[center,...[2,4].flatMap(r=>[[r,0],[-r,0],[0,r],[0,-r]].map(([x,y])=>[center[0]+x/box.width,center[1]+y/box.height]))];
   const point=samples.find(p=>p.every(v=>v>=0&&v<1)&&onCanvas(p)&&h.hit(...p).part==='hand-ball');
   assert(point,'no exposed actual sphere pixel before hand arrival');
   assert(await h.controls.probe(viewport(point))===false,'native route did not accept visible ball pixel');
   assert(h.state()?.revision===old.revision&&!h.state()?.spent,'hand beat the user before press');
   downAttempt=point;const down=await send('pointerdown',point,1),up=await send('pointerup',point,0);downAttempt=null;
   assert(down.part==='hand-ball'&&up.part==='hand-ball','not two actual current sphere hits');
   await waitFor(()=>h.state()?.spent,'no native direct nudge');
   const spent=h.state();assert(spent.lease===old.lease&&spent.revision===old.revision+1&&same(spent.from,old.center),'wrong direct nudge receipt');
   const bounds=[0,1,2].flatMap(axis=>[-1,1].map(sign=>h.project(old.center.map((v,i)=>v+(i===axis?sign*old.radius:0))))).filter(Boolean);
   const projectedSpan=axis=>(Math.max(...bounds.map(p=>p[axis]))-Math.min(...bounds.map(p=>p[axis])))*(axis===0?box.width:box.height);
   const report={form,point,projectedSphereDip:[projectedSpan(0),projectedSpan(1)],lease:old.lease,revision:spent.revision,elapsedMs:Math.round(performance.now()-started),down,up,route:false};
   // Natural retirement, while the same actual simulation continues, never
   // forcing a freeze or extending lease just to fit the client messages.
   await waitFor(()=>!h.active(),'direct nudge did not naturally retire');
   let negative=null;
   if(blankControl){
    const blank=[point,[.02,.02],[.98,.02],[.02,.98],[.98,.98]].find(p=>onCanvas(p)&&h.hit(...p).part===null);
    assert(blank,'no actual blank control');
    assert(await h.controls.probe(viewport(blank))===true,'blank must remain click-through');
    // Child message intentionally bypasses the ordinary OS hit route to test
    // that an old/transparent pixel itself cannot restart a nudge.
    downAttempt=blank;const badDown=await send('pointerdown',blank,1),badUp=await send('pointerup',blank,0);downAttempt=null;
    assert(badDown.part===null&&badUp.part===null,'blank acquired a solid hit');
    negative={point:blank,route:true,down:badDown,up:badUp,oldPoint:same(blank,point)};
   }
   await sleep(Math.max(100,Math.min(5000,h.doubleClickMs??500))+100);
   const after=(await h.invoke('desktop_status')).chat,trace=h.trace(),nudges=trace.filter(e=>e.stage==='direct nudge');
   assert(!fault&&!h.active()&&nudges.length===1&&nudges[0].lease===old.lease&&!trace.some(e=>e.stage==='contact'),'contact won or duplicate nudge');
   assert(Object.values(h.direct).every(n=>n===0)&&same(before.world_state.interactions,after.world_state.interactions)&&before.messages.length===after.messages.length,'unexpected body/drag/relationship/chat side effect');
   return {...report,receipt:spent,nudges:nudges.length,nativeNudgeMs:nudges[0].ms,body:{...h.direct},chatTurnsAdded:after.messages.length-before.messages.length,negative};
  }finally{
   run=false;clearTimeout(timer);if(downAttempt)try{await h.invoke('verify_anatomical_mouse',{action:'up',point:viewport(downAttempt)});}catch{}
   for(const t of ['pointerdown','pointerup'])document.removeEventListener(t,listen,true);
  }
 }
 if(h.direct){
  // One process and form reload. Two trusted messages per offered toy; use
  // the remaining two for the retired-pixel negative, leaving the native cap at six.
  const chibi=await directOwnedPointer('chibi',false),mature=await directOwnedPointer('mature',true);
  return {scope:'owned child trusted pointer messages, elapsed fixture body/render clock; no global input or synthetic DOM pointer',direct:[chibi,mature]};
 }
 for(const form of ['chibi','mature']){
  await ready(form);const freeArmAtOffer=h.frame()?.emptyHandLayout===1;h.trace();const start=await offer('first hand'),before=(await h.invoke('desktop_status')).chat;picture(form,0,'Offered',start.center);
  const receipt=await playUntilSpent();assert(receipt.revision===2&&receipt.spent&&!same(receipt.center,start.center)&&same(receipt.from,start.center),'invalid physical receipt');
  picture(form,1,'Hand contact',start.center);await h.poll();assert(h.state()?.revision===2,'native poll did not retain the receipt');
  assert((await h.invoke('desktop_status')).chat.messages.length===before.messages.length,'unexpected chat turn');
  const evidence=h.trace().find(e=>e.stage==='contact');assert(evidence,'receipt has no matching live rendered triangle');
  for(let j=0;j<15;j++){h.step();h.render();attention?.draw();await sleep(16);}picture(form,2,'After contact',receipt.center);
  const firstLook=await attention?.finish(receipt,evidence);
  rows.push({form,case:'actual rendered touch',freeArmAtOffer,start,receipt,evidence,attention:firstLook});
  h.cancel();await sleep(50);await h.poll();await ready(form);h.trace();
  const alternate=await offer('second hand'),other=await playUntilSpent(),otherHit=h.trace().find(e=>e.stage==='contact');
  assert(otherHit&&otherHit.side!==evidence.side&&other.revision===2,'opposite reachable hand not used by repeated play');
  const otherLook=await attention?.finish(other,otherHit);
  rows.push({form,case:'opposite visible hand',start:alternate,receipt:other,evidence:otherHit,attention:otherLook});
  if(h.ownJourney)await ownJourney(form,other.lease,before);
  h.cancel();await sleep(50);await h.poll();await ready(form);
  const old=await offer('owner nudge');await clickAction('air-ball');await waitFor(()=>h.state()?.spent,'native owner nudge timed out');const nudged=h.state();assert(nudged?.revision===2&&nudged.spent,'owner nudge missing');
  for(let i=0;i<24;i++){h.step();h.render();await sleep(16);}
  assert(h.state()?.revision===2&&same(h.state().center,nudged.center),'stale reach after user nudge');
  h.cancel();if(attention){h.step();h.render();}rows.push({form,case:'owner nudge',old,nudged,attentionCleared:attention?.cleared()});await sleep(50);await h.poll();
  await ready(form);await offer('open chat');const beforeLock=h.offerStatus().locked;await clickAction('chat');await waitFor(()=>!h.active(),'chat did not revoke local interaction');await h.close();await h.poll();assert(h.offerStatus().locked===beforeLock,'opening the conversation changed the owner lock');
  h.step();h.render();rows.push({form,case:'chat cancellation',active:h.active(),attentionCleared:attention?.cleared()});
  await ready(form);const delayed=await offer('late frame');await sleep(2050);h.step();h.render();await h.poll();assert(!h.active(),'late presentation revived an expired reach');
  assert(!(h.trace().some(e=>e.stage==='contact')),'delayed frame invented a surface receipt');rows.push({form,case:'expired display frame',lease:delayed.lease,active:false,attentionCleared:attention?.cleared()});
 }
 if(h.saveSheet){const png=await new Promise(ok=>(journeySheet??sheet).toBlob(ok,'image/png'));assert(png&&png.size<8_000_000,'invalid private witness sheet');await h.invoke('desktop_pose_sheet',{kind:'air_ball',png:Array.from(new Uint8Array(await png.arrayBuffer()))});}
 if(attention&&h.saveSheet)await attention.saveSheet();
 h.captureContact?.(null);
 return {adapter:adapter(),attentionScope:attention?'actual native lease + submitted 3D sphere/pose, timed existing manual fixture body ticks; head-facing proxy, not optical iris gaze or RAF latency':undefined,scope:'real private WebView2 visible action buttons, main native Life lease and rendered hand witness; no OS pointer injection',rows};
}
