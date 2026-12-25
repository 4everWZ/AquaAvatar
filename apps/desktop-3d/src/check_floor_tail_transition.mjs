import {standingReadSoles,readPelvis} from './check_anatomical_touch.mjs';

const known=[12651,12631,12632,12650,14586,15909,15714,15907,15327,15744,15937,15359];
const round=v=>Math.round(v*1000)/1000;
const mm=v=>v.map(x=>round(x*1000));
const need=(ok,msg)=>{if(!ok)throw Error('mature floor continuity: '+msg);};
const distance=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));
import {isMatureRoundedRig} from '../../../packages/aqua-avatar-runtime/src/rig_sources.mjs';

// Bound to the actual indexed tail skin used by the signed b90 floor model.
// No proxy shaft, morph reconstruction or arbitrary unrendered mesh.
export function registerFloorTailSkin(asset){
 const owners=asset.nodes.filter(n=>n.name==='Aqua Mature | Pelvis-to-flukes'),owner=owners[0],skin=asset.skins[owner?.skin],mesh=asset.meshes[owner?.mesh],p=mesh?.primitives[0];
 need(owners.length===1&&owner.i===246&&owner.mesh===0&&owner.skin===0&&mesh.primitives.length===1&&p.pos.length===18914*3&&p.idx.length===111168&&
  asset.materials[p.mat]?.name==='Aqua Mature v2 | Sapphire whale tail'&&!p.targets?.length&&p.joints&&p.weights&&skin.joints.length<=256&&!asset.seatedRear?.surfaces?.has(p),'wrong b90 indexed tail or unsupported deformation');
 const ids=Array.from(new Set(p.idx)).sort((a,b)=>a-b),weights=new Float32Array(ids.length*4),joints=new Uint16Array(ids.length*4),fixed=new Map(known.map(i=>[i,'known failure/minimum/leaf']));
 const dominant=new Map(),slot=new Map(ids.map((i,k)=>[i,k]));
 for(let k=0;k<ids.length;k++){
  const i=ids[k],sum=p.weights[4*i]+p.weights[4*i+1]+p.weights[4*i+2]+p.weights[4*i+3];
  need(i>=0&&i<18914&&sum>.0001&&Number.isFinite(sum),'invalid rendered index/weight');
  let best=-1,amount=0;
  for(let q=0;q<4;q++){
   const j=p.joints[4*i+q],w=p.weights[4*i+q]/sum;
   need(j<skin.joints.length&&Number.isFinite(w)&&w>=0,'invalid tail joint');
   const m=skin.ibms[j];need(m?.length===16&&m.every(Number.isFinite),'invalid inverse bind matrix');
   weights[4*k+q]=w;joints[4*k+q]=j;
   if(w>amount){best=j;amount=w;}
  }
  const bone=asset.nodes[skin.joints[best]].name,y=p.pos[i*3+1];
  if(/^Aqua_caudal_0[1-7]$/.test(bone)&&(!dominant.has(bone)||y<dominant.get(bone).y))dominant.set(bone,{i,y});
 }
 for(const [bone,{i}] of dominant)fixed.set(i,bone+' abdomen');
 need(known.every(i=>slot.has(i))&&dominant.size===7,'fixed actual shaft/fork/leaf witnesses absent');
 // Only fixed material points on the actual draw; compact used-joint palette
 // is retained for the independent complete-tail audit after native exit.
 const used=[...new Set(Array.from(joints).filter((j,i)=>weights[i]>0))].sort((a,b)=>a-b);
 const paletteSlot=new Map(used.map((v,i)=>[v,i]));
 const fixedIds=[...fixed.keys()];
 function skinFrame(draw,pose){
  need(draw&&draw.matrices.length===asset.nodes.length*16&&!(pose.caudalElastic)&&Array.isArray(draw.morphs)&&!draw.morphs.some(m=>m.mi===0&&m.pi===0),'actual draw absent or unsupported post-skin tail');
  const world=draw.matrices,palette=new Float32Array(used.length*16);
  for(const [k,j] of used.entries()){
   const a=world.subarray(skin.joints[j]*16,skin.joints[j]*16+16),b=skin.ibms[j];
   for(let c=0;c<4;c++)for(let r=0;r<4;r++)palette[k*16+c*4+r]=a[r]*b[c*4]+a[r+4]*b[c*4+1]+a[r+8]*b[c*4+2]+a[r+12]*b[c*4+3];
  }
  const points=new Float32Array(fixedIds.length*3);
  let minimum=Infinity,minVertex=-1;
  for(const [n,i] of fixedIds.entries()){
   const k=slot.get(i),x=p.pos[3*i],y=p.pos[3*i+1],z=p.pos[3*i+2];
   let X=0,Y=0,Z=0;
   for(let q=0;q<4;q++){
    const w=weights[4*k+q];if(!w)continue;const j=16*paletteSlot.get(joints[k*4+q]);
    X+=w*(palette[j]*x+palette[j+4]*y+palette[j+8]*z+palette[j+12]);
    Y+=w*(palette[j+1]*x+palette[j+5]*y+palette[j+9]*z+palette[j+13]);
    Z+=w*(palette[j+2]*x+palette[j+6]*y+palette[j+10]*z+palette[j+14]);
   }
   points.set([X,Y,Z],3*n);if(Y<minimum){minimum=Y;minVertex=i;}
  }
  need(Number.isFinite(minimum)&&minVertex>=0,'nonfinite fixed tail skin');
  return {points,minimum,minVertex,palette};
 }
 function witnesses(points){return fixedIds.map((i,k)=>({vertex:i,region:fixed.get(i),worldMm:mm(Array.from(points.subarray(3*k,3*k+3)))}));}
 function step(a,b){
  let d2=0,j=0;
  for(let k=0;k<a.length;k+=3){const x=b[k]-a[k],y=b[k+1]-a[k+1],z=b[k+2]-a[k+2],m=x*x+y*y+z*z;if(m>d2){d2=m;j=k/3;}}
  return {mm:Math.sqrt(d2)*1000,vertex:fixedIds[j]};
 }
 return {owner:owner.i,mesh:owner.mesh,primitive:0,vertices:ids.length,indices:p.idx.length,used,skinFrame,witnesses,step};
}
function encodePalettes(frames){
 const packed=new Float32Array(frames.length*frames[0].length);frames.forEach((f,i)=>packed.set(f,i*f.length));
 const bytes=new Uint8Array(packed.buffer),chunks=[];
 for(let i=0;i<bytes.length;i+=16384)chunks.push(String.fromCharCode(...bytes.subarray(i,i+16384)));
 return btoa(chunks.join(''));
}
function picture(canvas,existing=null){
 const c=existing??document.createElement('canvas');if(c.width!==canvas.width||c.height!==canvas.height){c.width=canvas.width;c.height=canvas.height;}const ctx=c.getContext('2d');ctx.globalCompositeOperation='copy';ctx.drawImage(canvas,0,0);
 const t=document.createElement('canvas');t.width=16;t.height=16;const x=t.getContext('2d');x.drawImage(c,0,0,16,16);
 need(x.getImageData(0,0,16,16).data.some((v,i)=>i%4===3&&v>0),'empty actual visible canvas');return c;
}

export function createFloorTailTransitionObserver(h){
 const MODEL=h.matureFloorSourceSha;need(isMatureRoundedRig(MODEL),'exact expected audited floor source unavailable');
 let binding=null,asset=null,prior=null,preImage=null,trial=null,error=null,jRest=null,jWindow=[],jStart=null,jAttempt=null;
 const reports=[],pictures=[];
 function read(p,view,canvas){
  const a=h.rigAsset(),draw=view.readDrawnSurface(p);need(draw&&Number.isFinite(draw.stamp)&&Number.isFinite(p.timestampMs)&&Number.isSafeInteger(draw.id),'actual draw receipt missing');
  if(a!==asset){
   need(!trial&&view.matureFloorRestInfo()?.modelSha256===MODEL,'actual floor model not the exact requested source');
   binding=registerFloorTailSkin(a);asset=a;
  }
  const world=a.nodes.map((_,i)=>draw.matrices.subarray(i*16,i*16+16)),hip=readPelvis(a,world),soles=standingReadSoles(a,world),surface=binding.skinFrame(draw,p),owner=h.floorSitState();
  need(hip?.every(Number.isFinite)&&soles&&Number.isFinite(soles.L)&&Number.isFinite(soles.R)&&draw.activityDraws,'missing actual hip/sole/prop data');
  return {surface,row:{draw:draw.id,meshEpoch:draw.meshEpoch,wall:draw.stamp,body:p.timestampMs,ticks:h.counts().bodySteps,
    marked:!!p.matureFloorRest,held:!!owner.held,leaving:!!owner.leaving,time:owner.time??null,hip:mm(hip),soles:[round(soles.L),round(soles.R)],
    fixedMinMm:round(surface.minimum*1000),fixedMinVertex:surface.minVertex,relativeFixedMinMm:round(surface.minimum*1000-Math.min(soles.L,soles.R)),
    book:draw.activityDraws.book,seat:draw.activityDraws.seat,nap:round(p.certifiedFloorNap??0),seated:round(p.activityPose?.seated??0)}};
 }
 const pointSample=s=>({...s.row,fixed:binding.witnesses(s.surface.points)});
 function prime(p,view,canvas,kind){
  if(error||trial)return;
  try{
   if(kind==='entry'){
    const clock=performance.now(),k=p.caudalKinematic;
    jAttempt??=clock;
    if(!jRest)need(clock-jAttempt<12000,'actual authored J never settled in 12s');
    const eligible=k?.authoredRest===true&&k.segments?.length===7&&k.segments.every(s=>s.length===3&&s.every(Number.isFinite))&&
      p.locomotion==='ground'&&Math.hypot(...(p.rootVelocity??[Infinity]))<.015&&['L','R'].every(side=>p.footContacts?.[side]?.planted&&Math.abs(p.footContacts[side].y)<.001);
    if(!eligible){need(!jRest,'qualified J lost before entry');jStart=null;jWindow=[];return;}
    jStart??={wall:clock,body:p.timestampMs,segments:k.segments.map(s=>[...s])};
    // Do not read phases for the entire settling period. After six seconds of
    // both real time and body time, require a continuous final actual window.
    if(clock-jStart.wall<6000||p.timestampMs-jStart.body<6000)return;
    const s=read(p,view,canvas);s.segments=k.segments.map(x=>[...x]);
    const fixed=binding.witnesses(s.surface.points),ground=Math.min(...s.row.soles),low=ids=>Math.min(...fixed.filter(x=>ids.includes(x.vertex)).map(x=>x.worldMm[1]-ground));
    s.leaf=[low([15714,15907,15327]),low([15744,15937,15359])];
    if(!s.row.soles.every(y=>Number.isFinite(y)&&y>=-5&&y<=8)||!s.leaf.every(y=>y>=0&&y<=30)){need(!jRest,'qualified J surface lost before entry');jWindow=[];return;}
    if(jRest){prior=s;preImage={draw:s.row.draw,canvas:picture(canvas,preImage?.canvas)};return;}
    if(jWindow.at(-1)?.row.draw===s.row.draw)return;
    jWindow.push(s);while(jWindow.length>2&&s.row.body-jWindow[1].row.body>=250)jWindow.shift();
    const first=jWindow[0],span=s.row.body-first.row.body;
    if(span<250)return;
    const maxAngle=Math.max(...jWindow.map(x=>Math.max(...x.segments.map((v,i)=>distance(v,first.segments[i])))));
    const maxTravel=Math.max(...jWindow.map(x=>binding.step(first.surface.points,x.surface.points).mm));
    const gap=jWindow.slice(1).some((x,i)=>x.row.body-jWindow[i].row.body>45||x.row.wall-jWindow[i].row.wall>100||x.row.ticks-jWindow[i].row.ticks>1);
    if(gap||maxAngle>.015||maxTravel>5)return;
    jRest={authoredRest:true,segments:s.segments,initialSegments:jStart.segments,elapsedMs:round(clock-jStart.wall),elapsedBodyMs:round(s.row.body-jStart.body),
     stableSpanMs:round(span),stableDraws:jWindow.length,firstDraw:first.row.draw,lastDraw:s.row.draw,maxSegmentRad:round(maxAngle),maxFixedMm:round(maxTravel),leafMinMm:s.leaf.map(round),soles:s.row.soles};
    prior=s;preImage={draw:s.row.draw,canvas:picture(canvas)};jWindow=[];return;
   }
   prior=read(p,view,canvas);
   preImage={draw:prior.row.draw,canvas:picture(canvas,preImage?.canvas)};
  }catch(e){error=String(e);}
 }
 function arm(kind){
  need(!error,error??'observer failed');need(!trial&&prior,'no actual precondition');
  need(kind==='entry'?!!jRest&&!prior.row.marked&&prior.row.seated<.01:prior.row.marked&&prior.row.held&&prior.row.nap>.9,'wrong actual transition start');
  trial={kind,jRest:kind==='entry'?jRest:null,pre:pointSample(prior),shots:{before:preImage},rows:[],frames:[],palettes:[],selected:[],start:null,worst:null,earlyWorst:null,hiddenGap:false,started:performance.now(),count:0,minMm:prior.row.fixedMinMm,last:prior};
 }
 function onDraw(p,view,canvas){
  if(error||!trial)return;
  try{
   const t=trial,next=read(p,view,canvas),prev=prior;
   if(next.row.draw===prev.row.draw)return;
   need(next.row.meshEpoch===prev.row.meshEpoch&&next.row.draw>prev.row.draw&&next.row.wall>=prev.row.wall&&next.row.body>=prev.row.body&&next.row.ticks>=prev.row.ticks,'stale/rebased draw');
   const delta=binding.step(prev.surface.points,next.surface.points),bodyDt=next.row.body-prev.row.body,wallDt=next.row.wall-prev.row.wall,tickDelta=next.row.ticks-prev.row.ticks;
   const row={...next.row,bodyDt:round(bodyDt),wallDt:round(wallDt),tickDelta,stepMm:round(delta.mm),stepVertex:delta.vertex,hipStepMm:round(distance(next.row.hip,prev.row.hip))};
   // Entry starts at the exact marker boundary, exit at the first leaving/held
   // change, using the last actual previous submission, not the menu time.
   const beginning=!t.start&&(t.kind==='entry'?row.marked:row.leaving||!row.held||!row.marked);
   // Retain only the immediately preceding actual submitted frame before
   // the first marker, including frames during the native menu/tap wait.
   if(!t.start&&!beginning)t.shots.before={draw:row.draw,canvas:picture(canvas,t.shots.before?.canvas)};
   if(beginning){need(t.shots.before?.draw===prev.row.draw,'before image did not track prior actual draw');t.start={from:pointSample(prev),at:pointSample(next)};t.frames.push(prev.row);t.palettes.push(prev.surface.palette);t.shots.first={draw:row.draw,canvas:picture(canvas)};}
   if(t.start){
    const elapsed=row.body-t.start.at.body;
    t.count++;t.minMm=Math.min(t.minMm,row.fixedMinMm);t.frames.push(row);t.palettes.push(next.surface.palette);
    const first200=elapsed<=200.001;
    if(first200){
     t.rows.push(row);
     if(!t.earlyWorst||row.stepMm>t.earlyWorst.stepMm)t.earlyWorst=row;
     if(!t.shots.early&&elapsed>=50){t.shots.early={draw:row.draw,canvas:picture(canvas)};t.selected.push(pointSample(next));}
    }
    if(!t.worst||row.stepMm>t.worst.stepMm)t.worst=row;
    if(!t.rateWorst||row.stepMm/(Math.max(bodyDt,1))>t.rateWorst.rate)t.rateWorst={...row,rate:row.stepMm/Math.max(bodyDt,1)};
    if(bodyDt>45||wallDt>100||tickDelta>1||tickDelta===0&&row.stepMm>.05)t.hiddenGap=true;
    if((t.kind==='entry'?row.marked&&row.held&&row.seated>.95:!row.marked&&row.seated<.01&&!row.held&&!row.leaving)){
     t.end=pointSample(next);t.shots.end={draw:row.draw,canvas:picture(canvas)};
     const elapsedTotal=row.body-t.start.at.body;
     const covered=t.rows.length>=4&&t.rows.some(v=>v.body-t.start.at.body>=100)&&elapsedTotal>=200;
     // Regression guard for the former 233 mm first/one-tick jump. Actual
     // continuous scan is limited by submitted frames; it is not a swept-volume certificate.
     const passed=covered&&!t.hiddenGap&&t.minMm>=-1&&t.start.at.ticks-t.start.from.ticks===1&&t.start.at.body>t.start.from.body&&t.start.at.body-t.start.from.body<=45&&t.frames.slice(1).every(x=>x.stepMm<=25+x.hipStepMm+.01)&&t.rows.every(x=>x.seat===0&&x.book===0)&&t.end.book===0&&t.end.seat===0;
     reports.push({kind:t.kind,jRest:t.jRest,beforeDraw:t.shots.before.draw,passed,covered,hiddenGap:t.hiddenGap,scope:'actual consecutive submitted poses; fixed real material points online, compact palette for offline complete indexed skin, not swept geometry',count:t.count,fixedMinMm:t.minMm,frames:t.frames,paletteF32LE:encodePalettes(t.palettes),pre:t.pre,start:t.start,end:t.end,first200:t.rows,selected:t.selected,worst:t.worst,rateWorst:t.rateWorst,earlyWorst:t.earlyWorst});
     pictures.push({kind:t.kind,shots:t.shots});trial=null;preImage=null;
    }
   }
   prior=next;
   need(!trial||performance.now()-t.started<10000&&t.count<1000,'bounded actual transition timed out');
  }catch(e){error=String(e);}
 }
 return {
  prime,arm,onDraw,active:()=>!!trial&&!error,wantsPrime:kind=>!trial&&!error&&!reports.some(r=>r.kind===kind),hasPrior:()=>!!prior&&!error,resetPrime(){prior=null;preImage=null;},
  done(kind){return reports.some(p=>p.kind===kind)||!!error;},
  result(){return {passed:!error&&reports.length===2&&reports.every(r=>r.passed),error,model:MODEL,owner:binding?.owner,mesh:binding?.mesh,primitive:binding?.primitive,vertices:binding?.vertices,indices:binding?.indices,paletteJoints:binding?.used,jRest,transitions:reports};},
  async save(){
   if(!pictures.length)return false;
   const keys=['before','first','early','end'],all=pictures.flatMap(p=>keys.map(k=>p.shots[k]));
   need(all.every(Boolean),'missing selected actual frame');
   const w=400,ht=Math.round(w*all[0].canvas.height/all[0].canvas.width),s=document.createElement('canvas');s.width=w*4;s.height=(ht+26)*pictures.length;
   const x=s.getContext('2d');x.fillStyle='#edf2f7';x.fillRect(0,0,s.width,s.height);x.font='14px Segoe UI';x.fillStyle='#163343';
   pictures.forEach((p,r)=>keys.forEach((k,j)=>{const im=p.shots[k],y=r*(ht+26);x.drawImage(im.canvas,j*w,y+26,w,ht);x.fillText(p.kind+' '+k+' · actual draw '+im.draw,j*w+4,y+18);}));
   const blob=await new Promise(ok=>s.toBlob(ok,'image/png'));need(blob&&blob.size<8_000_000,'invalid private front sheet');
   await h.invoke('desktop_pose_sheet',{kind:'mature_floor_tail',png:Array.from(new Uint8Array(await blob.arrayBuffer()))});
   return true;
  }
 };
}
