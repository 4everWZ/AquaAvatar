import {standingReadSupported} from './check_anatomical_touch.mjs';
// Private WebView2 native-host verification. Every hold enters via the live
// desktop DOM and desktop.mjs wire; only fixture timing/angle and synthetic
// DOM events are controlled. No SendInput, desktop switch, or real pointer move.
import {evaluatePoseWorldMatrices,getActivityAnchors} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {elasticGeometry} from '../../../packages/aqua-avatar-runtime/src/caudal_elastic.mjs';
import {materialHit} from '../../../packages/aqua-avatar-runtime/src/leaf_indentation.mjs';

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function assert(condition,msg){if(!condition)throw Error(msg);}
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const depth=f=>Math.max(0,...(f.caudalElastic?.state?.presses??[]).map(p=>p.depth));
const side=f=>(f.caudalElastic?.state?.presses??[]).find(p=>p.depth>.0001)?.side;

function surfacePoint(asset,geometry,world,triangle,pose){
  const primitive=asset.meshes[geometry.mesh].primitives[geometry.primitive],skin=asset.skins[0];
  const indices=Array.from(primitive.idx.subarray(triangle*3,triangle*3+3));
  const points=indices.map(i=>{
    const p=primitive.pos.subarray(3*i,3*i+3),v=[0,0,0];let sum=0;
    for(let k=4*i;k<4*i+4;k++){
      const w=primitive.weights[k],j=primitive.joints[k];if(!w)continue;sum+=w;
      const ib=skin.ibms[j],m=world[skin.joints[j]];
      const local=[0,1,2].map(a=>ib[a]*p[0]+ib[a+4]*p[1]+ib[a+8]*p[2]+ib[a+12]);
      for(let a=0;a<3;a++)v[a]+=w*(m[a]*local[0]+m[a+4]*local[1]+m[a+8]*local[2]+m[a+12]);
    }
    if(!(sum>0))throw Error('unweighted real leaf point');
    const weighted=v.map(q=>q/sum);
    return pose.caudalElastic?.warpVertex(geometry.mesh,geometry.primitive,i,weighted)??weighted;
  });
  return [0,1,2].map(k=>points.reduce((a,p)=>a+p[k]/3,0));
}

// Rank true mesh triangles in anatomical material coordinates, then require
// the real native view to hit a visible matching leaf at the projected pixel.
function candidates(h,yaw,wantedSide=-1){
  const asset=h.rig(),geom=elasticGeometry(asset),pose=h.readPose(),view=h.view();
  assert(geom?.indentation,'real QA geometry not initialized');
  const m=geom.indentation.material,p=asset.meshes[geom.mesh].primitives[geom.primitive],rank=[];
  for(let tri=0;tri<p.idx.length/3;tri++){
    if(geom.sideOfTriangle(tri)!==(wantedSide<0?'negative-x':'positive-x'))continue;
    const ids=Array.from(p.idx.subarray(tri*3,tri*3+3));
    const a=[0,1,2,3].map(k=>ids.reduce((s,i)=>s+m[4*i+k]/3,0));
    if(a[0]*wantedSide<.68||a[0]*wantedSide>.91||a[1]<.25||a[1]>.76||a[2]<.72||a[3]<.008)continue;
    rank.push({tri,score:((Math.abs(a[0])-.79)/.14)**2+((a[1]-.50)/.30)**2+((a[2]-.86)/.28)**2});
  }
  rank.sort((a,b)=>a.score-b.score);
  const world=evaluatePoseWorldMatrices(asset.nodes,pose),box=h.canvas().getBoundingClientRect(),out=[];
  for(const r of rank.slice(0,36)){
    const s=view.projectPoint(surfacePoint(asset,geom,world,r.tri,pose));if(!s)continue;
    // The actual same-side visible neighboring material can be more stable
    // under indentation than a grazing triangle's original pixel.
    for(const [dx,dy] of [[0,3],[0,5],[0,0],[-3,3],[3,3]]){
      const q=[s[0]*box.width+dx,s[1]*box.height+dy];
      if(q[0]<0||q[1]<0||q[0]>=box.width||q[1]>=box.height||out.some(e=>Math.hypot(e.point[0]-q[0],e.point[1]-q[1])<3))continue;
      if(document.elementFromPoint(q[0]+box.left,q[1]+box.top)!==h.canvas())continue;
      const hit=view.pickElasticLeaf(q[0]/box.width,q[1]/box.height),mat=materialHit(geom,hit,pose.rootYaw??0,1);
      if(hit?.surface?.region!=='leaf'||!['L','R'].includes(hit.surface.side)||mat?.side!==wantedSide||mat.s<.65||mat.s>.93||mat.d<.65)continue;
      out.push({point:q,skinSide:hit.surface.side,triangle:hit.triangle,material:{side:mat.side,s:mat.s,c:mat.c,d:mat.d}});
      if(out.length>=5)return out;
    }
  }
  return out;
}

export async function checkLeafHold(h){
  assert(!document.hidden,'private QA WebView document is hidden; show its own native main window');
  const rows=[],trace=h.trace,copy=()=>({...trace}),initial=await h.invoke('desktop_status'),delay=Math.max(420,Math.min(1000,h.doubleClickMs||500))+60;
  const sheet=document.createElement('canvas');sheet.width=1920;sheet.height=1100;const ink=sheet.getContext('2d');
  ink.fillStyle='#f2f5f7';ink.fillRect(0,0,sheet.width,sheet.height);
  function pointer(type,point,id=81){
    const c=h.canvas(),box=c.getBoundingClientRect(),x=box.left+point[0],y=box.top+point[1];
    c.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerType:'mouse',isPrimary:true,pointerId:id,clientX:x,clientY:y,screenX:x,screenY:y,button:0,buttons:type==='pointerdown'||type==='pointermove'?1:0}));
  }
  function tap(p){pointer('pointerdown',p);pointer('pointerup',p);}
  function double(p){const c=h.canvas(),box=c.getBoundingClientRect();c.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,clientX:box.left+p[0],clientY:box.top+p[1],detail:2,button:0}));}
  function noAccounting(before,msg){assert(trace.attempts===before.attempts&&trace.accepted===before.accepted&&trace.receipts===before.receipts&&trace.bubbleRequests===before.bubbleRequests,msg+' '+JSON.stringify(trace));}
  function captureImage(){const c=document.createElement('canvas');c.width=h.canvas().width;c.height=h.canvas().height;c.getContext('2d').drawImage(h.canvas(),0,0);return c;}
  function screenshot(row,column,label,c){ink.fillStyle='#203447';ink.font='18px Segoe UI';ink.fillText(label,column*640+10,row*550+20);ink.drawImage(c,column*640,row*550+26,640,520);}
  for(const [row,form] of ['chibi','mature'].entries()){
    await h.switchForm(form);await h.invoke('window_location',{target:[.5,1],stroll:null});await h.nav.sync();await h.posture('idle');h.advance(180,Math.PI);
    assert(!document.hidden,'private visible WebView hidden after switch');
    const geometry=elasticGeometry(h.rig());assert(geometry?.indentation,'allowlisted organic-Y asset missing measured leaf material');
    let chosen=null,attempted=[];
    for(const yaw of [Math.PI,135*Math.PI/180,225*Math.PI/180]){
      h.advance(0,yaw);
      for(const proposal of candidates(h,yaw)){
        h.advance(100,yaw);
        if(!h.view().pickElasticLeaf(proposal.point[0]/h.canvas().clientWidth,proposal.point[1]/h.canvas().clientHeight))continue;
        const before=copy(),beforeFrame=captureImage();
        pointer('pointerdown',proposal.point);
        await sleep(delay);h.advance(12,yaw);const ramp=depth(h.readPose()),tactile=h.readPose().tactile;
        const localHeld=tactile?.region==='leaf'&&tactile.side===proposal.skinSide&&tactile.gesture==='hold'&&tactile.amount>.001;
        await sleep(170);h.advance(24,yaw);const held=depth(h.readPose()),heldFrame=captureImage();
        const established=localHeld&&trace.leafHolds===before.leafHolds+1&&trace.leafReleases===before.leafReleases&&ramp>.0005&&held>.0005&&side(h.readPose())===proposal.material.side;
        // Always release this actual gesture, even if it lost its eligible surface.
        pointer('pointerup',proposal.point);h.advance(18,yaw);const release=depth(h.readPose());h.advance(110,yaw);const settled=depth(h.readPose()),releasedFrame=captureImage();
        await sleep(h.doubleClickMs+100);
        noAccounting(before,'long press issued native touch/chat');
        attempted.push({triangle:proposal.triangle,yaw,localHeld,skinSide:proposal.skinSide,rampMm:ramp*1000,heldMm:held*1000,releaseMm:release*1000,settledMm:settled*1000,established,holdCount:trace.leafHolds-before.leafHolds,releaseCount:trace.leafReleases-before.leafReleases});
        if(established&&trace.leafReleases===before.leafReleases+1&&release<held&&settled<.00002){
          screenshot(row,0,form+' / before',beforeFrame);screenshot(row,1,form+' / sustained '+(held*1000).toFixed(2)+' mm',heldFrame);screenshot(row,2,form+' / released + settled',releasedFrame);
          chosen={...proposal,yaw,depthMm:[ramp,held,release,settled].map(x=>x*1000)};break;
        }
      }
      if(chosen)break;
    }
    assert(chosen,form+' no stable actual native hold '+JSON.stringify({attempted,trace}));
    rows.push({form,case:'down / held / up',chosen,attempted,privateDocumentVisible:!document.hidden});
    const p=chosen.point,yaw=chosen.yaw;
    // A stationary pointer's native cursor sample leaving the live skin
    // expires the same long hold, even with no subsequent DOM move event.
    h.advance(0,yaw);let before=copy();pointer('pointerdown',p);await sleep(delay);h.advance(10,yaw);
    assert(trace.leafHolds===before.leafHolds+1&&depth(h.readPose())>.0005,'departure precondition did not establish');
    await h.probe([.001,.001]);assert(trace.leafReleases===before.leafReleases+1,'native cursor departure did not revoke');
    pointer('pointerup',p);h.advance(120,yaw);await sleep(h.doubleClickMs+100);noAccounting(before,'departed hold leaked touch');
    assert(depth(h.readPose())<.00002,'departed hold retained pressure');
    rows.push({form,case:'cursor departure',release:1,receipt:0});
    // Single short actual leaf click continues to the native ledger once.
    h.advance(0,yaw);await sleep(2100);before=copy();tap(p);await sleep(h.doubleClickMs+140);
    assert(trace.attempts===before.attempts+1&&trace.receipts===before.receipts+1&&trace.accepted===before.accepted+1&&trace.leafHolds===before.leafHolds,'quick leaf tap lost or duplicated');
    h.advance(120,yaw);rows.push({form,case:'quick leaf tap',receipt:1,hold:0});
    before=copy();tap(p);await sleep(80);tap(p);double(p);
    for(let i=0;i<120&&trace.bubbleReceipts===before.bubbleReceipts;i++)await sleep(30);
    await sleep(h.doubleClickMs+100);
    assert(trace.bubbleRequests===before.bubbleRequests+1&&trace.bubbleReceipts===before.bubbleReceipts+1&&trace.attempts===before.attempts&&trace.leafHolds===before.leafHolds,'double click incorrectly pressed/settled');
    await h.closeBubble();await sleep(150);rows.push({form,case:'double leaf tap',receipt:0,bubble:1,hold:0});
    // Same active press must be revoked by the actual form-switch path.
    h.advance(0,yaw);before=copy();pointer('pointerdown',p);await sleep(delay);h.advance(10,yaw);
    assert(trace.leafHolds===before.leafHolds+1&&depth(h.readPose())>.0005,'switch precondition did not establish');
    await h.switchForm(form==='chibi'?'mature':'chibi');h.advance(120,yaw);
    assert(trace.leafReleases===before.leafReleases+1&&depth(h.readPose())<.00002,'form change orphaned active leaf pressure');
    pointer('pointerup',p);await sleep(h.doubleClickMs+100);noAccounting(before,'form-change late pointerup');
    rows.push({form,case:'switch form',release:1,receipt:0});
  }
  // The extra two directions run only inside the already opt-in private leaf
  // verification. The orbit is fixed within each matched pair, not a root turn.
  if(h.prepareReadingPair){
    await h.switchForm('chibi');await h.invoke('window_location',{target:[.5,1],stroll:null});await h.nav.sync();
    for(const wanted of [-1,1]){
      await sleep(2100);await h.posture('read');const yaw=wanted*Math.PI/6,pair=await h.prepareReadingPair(yaw),asset=h.rig(),geom=elasticGeometry(asset),box=h.canvas().getBoundingClientRect();
      assert(standingReadSupported(h.readPose(),.95),'reading leaf fixture lacks standing held book');
      const center=[(wanted<0?204:435)*box.width/640,363*box.height/520],proposals=[center];
      for(let r=4;r<=28;r+=4)for(const dx of [-r,0,r])for(const dy of [-r,0,r])if(dx||dy)proposals.push([center[0]+dx,center[1]+dy]);
      proposals.push(...candidates(h,yaw,wanted).map(p=>p.point));
      let selected;
      for(const p of proposals){
        if((p[0]/box.width-.5)*wanted<=.02||document.elementFromPoint(p[0]+box.left,p[1]+box.top)!==h.canvas())continue;
        const uv=[p[0]/box.width,p[1]/box.height],hit=h.view().pickElasticLeaf(...uv),mat=materialHit(geom,hit,h.readPose().rootYaw??0,1),cue=hit&&h.cue(hit);
        if(mat?.side===wanted&&cue?.leaf&&cue.side===(wanted<0?'L':'R')){selected={p,triangle:hit.triangle,cue:cue.side,material:{s:mat.s,c:mat.c,d:mat.d}};break;}
      }
      assert(selected,'no actual visible readable leaf '+wanted);
      const before=copy(),chat=(await h.invoke('desktop_status')).chat,t0=performance.now();tap(selected.p);
      assert(trace.attentionPulses===before.attentionPulses+1&&trace.attempts===before.attempts&&trace.directedTouches===before.directedTouches&&h.previewActive(),'Q leaf did not preview before accounting '+JSON.stringify(trace));
      let head=0,hand=0,seat=0,root=0,last=0,at=null,received=null,recvAt=null,previous=t0;
      const mm=(a,b)=>1000*Math.hypot(...a.map((v,i)=>v-b[i]));
      for(let i=0;i<320&&performance.now()<(recvAt===null?t0+h.doubleClickMs+2700:recvAt+1750);i++){
        const now=performance.now(),dt=i?Math.max(.001,Math.min(.05,(now-previous)/1000)):1/60;previous=now;
        const {pose:a,quiet:b}=pair.step(dt),A=getActivityAnchors(asset.nodes,evaluatePoseWorldMatrices(asset.nodes,a),a),B=getActivityAnchors(asset.nodes,evaluatePoseWorldMatrices(asset.nodes,b),b);
        assert(A&&B&&standingReadSupported(a,.95)&&standingReadSupported(b,.95)&&eq(a.activityPose,b.activityPose)&&eq(a.footContacts,b.footContacts),'leaf touch replaced standing reading');
        hand=Math.max(hand,...A.hands.map((v,k)=>mm(v,B.hands[k])));seat=Math.max(seat,mm(A.seat,B.seat));root=Math.max(root,mm(a.rootPosition,b.rootPosition));
        const angle=(a.headYaw-b.headYaw)*wanted*180/Math.PI;last=Math.abs(angle);
        if(trace.attempts===before.attempts){head=Math.max(head,angle);if(at===null&&angle>.25)at=performance.now()-t0;}
        if(!received&&trace.receipts===before.receipts+1){received=copy();recvAt=performance.now();}
        await sleep(16);
      }
      const after=copy(),end=(await h.invoke('desktop_status')).chat;
      assert(received&&after.attempts===before.attempts+1&&after.receipts===before.receipts+1&&after.accepted===before.accepted+1&&after.attentionPulses===before.attentionPulses+1&&after.directedTouches===before.directedTouches+1&&after.bubbleRequests===before.bubbleRequests,'leaf preview/receipt not exactly once '+JSON.stringify({before,after}));
      assert(at!==null&&at<h.doubleClickMs&&head>2&&last<1.5&&hand<3&&seat<.02&&root<.02,'Q read leaf attention or retained book failed '+JSON.stringify({wanted,head,at,last,hand,seat,root}));
      assert(eq(chat.messages,end.messages)&&eq(chat.summary,end.summary)&&eq(chat.memories,end.memories),'leaf attention polluted conversation');
      rows.push({form:'chibi',case:'reading actual leaf quick tap',wanted,yaw,selected,preview:1,receipt:1,directedTouch:1,chatTurnsAdded:0,headDeg:head,preReceiptMs:at,endHeadDeg:last,handMm:hand,seatMm:seat,rootMm:root});
    }
  }
  const final=await h.invoke('desktop_status');
  assert(eq(initial.chat.messages,final.chat.messages)&&eq(initial.chat.summary,final.chat.summary)&&eq(initial.chat.memories,final.chat.memories),'hold polluted persistent conversation');
  const png=await new Promise(ok=>sheet.toBlob(ok,'image/png'));assert(png&&png.size<8_000_000,'invalid native screenshot');
  await h.invoke('desktop_pose_sheet',{kind:'leaf_hold',png:Array.from(new Uint8Array(await png.arrayBuffer()))});
  return {scope:'owned non-input Windows WebView2, synthetic DOM pointer events through actual desktop wire, actual candidate skin, native receipts, no OS input',rows,trace,chatTurnsAdded:0};
}
