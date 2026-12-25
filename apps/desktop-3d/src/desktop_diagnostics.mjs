// Opt-in host diagnostics. The main module owns the live body and all mutations.
// Getters/setters are intentional: a form switch replaces the renderer and frame.
import {editorInkSnapshot} from "./pet_gesture.mjs";
export async function checkBubble(host) {
  const {$,invoke,permit,posture,bubble,engine}=host;
  let resolve, reject;
  const done = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  const { emit, listen } = window.__TAURI__.event;
  let sentAsTray = false, body;
  const watchTray = await listen('aqua:tray', ({ payload }) => { if (payload === 'sent') sentAsTray = true; });
  const stop = await listen('aqua:bubble-check', async ({ payload }) => {
    try {
      if (payload === 'locked' && $('#lock').checked) return $('[data-action=lock]').click();
      if (payload === 'send-ready' && !$('#lock').checked) {
        await permit(true);
        const life = await posture('stroll');
        if (!life?.motion || host.stroll !== life.revision || !host.nav.moving()) throw Error('no committed stroll');
        body = { revision:host.stroll, grant:host.grant, generation:host.generation, target:[...engine.getState().target], receipts:life.recent_motion?.length ?? 0 };
        return await emit('aqua:bubble-submit-check', 'go');
      }
      if (payload !== 'done' || !body) throw Error('bubble ' + payload);
      const life = (await invoke('desktop_status')).chat.world_state.life;
      if (host.grant !== body.grant || host.generation !== body.generation || host.stroll !== body.revision
          || life.revision !== body.revision || !life.motion || (life.recent_motion?.length ?? 0) !== body.receipts
          || !host.nav.moving() || engine.getState().target.some((v,i) => v !== body.target[i]))
        throw Error('chat changed the body grant, goal, target or receipt');
      if (sentAsTray) throw Error('chat issued a tray command');
      const stopped = await posture('idle');
      if (stopped?.motion || host.nav.moving() || stopped?.recent_motion.at(-1)?.outcome !== 'cancelled')
        throw Error('explicit stop did not revoke the stroll');
      resolve();
    } catch (error) { reject(error); }
  });
  const timer = setTimeout(() => reject(Error('bubble unavailable')), 15000);
  try {
    // Drive the real input chain. (0, 0) is margin, not the avatar.
    const canvas = $('canvas'), box = canvas.getBoundingClientRect();
    const at = {bubbles:true, clientX:box.left + box.width*.5, clientY:box.top + box.height*.48};
    for (let i = 0; i < 2; i++) {
      canvas.dispatchEvent(new PointerEvent('pointerdown', {...at, pointerId:1, isPrimary:true, button:0, buttons:1}));
      canvas.dispatchEvent(new PointerEvent('pointerup', {...at, pointerId:1, isPrimary:true, button:0, buttons:0}));
    }
    canvas.dispatchEvent(new MouseEvent('dblclick', {...at, detail:2}));
    await done;
  } finally {
    clearTimeout(timer);
    stop();
    watchTray();
    await bubble('close');
  }
}

// Opt-in live review. Sample only Aqua's rendered pixels, never other
// windows. One strip per kind of intent, without replaying or directing it.
export function observeBodyMotion(host) {
  const {$,invoke,notice}=host;
  const seen = new Set();
  let strip, ctx, next, count, interval, tracking, capturedForm;
  let pending = Promise.resolve();
  const width = 256, height = 208;
  return {
    get recording() { return !!strip; },
    saved: () => pending,
    begin(life) {
      const intent = life.tail;
      const kind = intent ? (intent.pointer ? 'track' : 'free') : life.motion && 'travel';
      const key = host.form + '/' + kind;
      if (!kind || strip || seen.has(key)) return;
      tracking = intent?.pointer;
      capturedForm = host.form;
      seen.add(key);
      strip = document.createElement('canvas');
      strip.width = width * 4;
      strip.height = height * 2;
      ctx = strip.getContext('2d');
      ctx.fillStyle = '#e8eef8';
      ctx.fillRect(0, 0, strip.width, strip.height);
      next = count = 0;
      interval = intent ? Math.min(450, intent.seconds * 130) : 95;
    },
    frame(now) {
      if (!strip || now < next) return;
      if (capturedForm !== host.form) {
        strip = ctx = null;
        return;
      }
      const x = count % 4 * width, y = Math.floor(count / 4) * height;
      ctx.drawImage($('canvas'), x, y, width, height);
      if (tracking && this.point) {
        ctx.beginPath();
        ctx.arc(x + this.point[0] * width, y + this.point[1] * height, 3, 0, Math.PI * 2);
        ctx.strokeStyle = '#df3922';
        ctx.stroke();
      }
      next = now + interval;
      if (++count === 8) {
        pending = new Promise(resolve => strip.toBlob(resolve)).then(async blob => {
          await invoke('desktop_pose_sheet', { png: Array.from(new Uint8Array(await blob.arrayBuffer())) });
        }).catch(() => notice('动作采样未保存。'));
        strip = ctx = null;
      }
    },
  };
}

// The registered strategy owns only a semantic presentation. Turn it off in this
// private verifier while the last read pose still has its full hand weight. The
// production colour draw and contact mask must drop the book without changing Life.
// Sample real colour and depth-tested prop pixels at the visible book; a draw
// counter alone cannot show whether a stale second path still paints it.
function handPropPixels(view,canvas){
  const xs=Array.from({length:33},(_,i)=>.25+i/64),points=[];
  for(let y=.23;y<.87&&points.length<12;y+=.023){
    const hits=view.contactsOnRow(xs,y);
    for(let i=0;i<hits.length;i++)if(hits[i]?.part==='prop')points.push({x:xs[i],y});
  }
  if(points.length<2)throw Error('no visible hand-prop surface on the actual WebGL canvas');
  const selected=points.filter((_,i)=>i%Math.max(1,Math.floor(points.length/8))===0).slice(0,12);
  const read=()=>{const gl=canvas.getContext('webgl2'),rgba=new Uint8Array(4);
    return selected.map(({x,y})=>{gl.readPixels(Math.min(canvas.width-1,Math.floor(x*canvas.width)),canvas.height-1-Math.floor(y*canvas.height),1,1,gl.RGBA,gl.UNSIGNED_BYTE,rgba);return [...rgba];});};
  return {read,visibleRows:()=>selected.map(({x,y})=>view.contactAt(x,y).part==='prop')};
}
async function checkActivityAuthority(p,revision,view,canvas) {
  const held=p.drive(100);
  if(!held.ok||held.plan.provider!=='desktop_hand_activity'||held.plan.revision!==revision||
      held.shown?.plan!==held.plan||held.shown.object!=='book'||held.accepted?.object!=='book')throw Error('missing registered activity/book colour draw');
  const surface=handPropPixels(view,canvas),colour=surface.read();let disappeared=0;
  try{
    p.setHandEnabled(false);
    const off=p.drive(0);
    if(!off.ok||off.rawRead<.65||off.plan.object!==null||off.shown?.plan!==off.plan||off.shown.object!==null||off.accepted!==null)
      throw Error('revoked presentation still draws or acknowledges the old book');
    const offColours=surface.read(),offProps=surface.visibleRows();
    disappeared=colour.filter((v,i)=>!offProps[i]&&v.some((x,c)=>Math.abs(x-offColours[i][c])>12)).length;
    if(disappeared<2)throw Error('withdrawal left visible book pixels at the same body pose: '+disappeared);
    if(await p.refresh()!==revision)throw Error('visual policy changed canonical life revision');
  }finally{p.setHandEnabled(true);}
  const queued=p.drive(0);
  if(queued.shown?.object!==null)throw Error('reenabling reused a stale presentation');
  if(await p.refresh()!==revision)throw Error('unexpected life revision on policy restore');
  const next=p.drive(0);
  if(next.shown?.object!=='book'||next.accepted?.revision!==revision||next.plan.generation===held.plan.generation)
    throw Error('restored strategy failed to obtain a new rendered book receipt');
  if(surface.visibleRows().filter(Boolean).length<2)throw Error('reauthorized book did not return at its visible surface');
  return disappeared;
}

// Isolated visual review from the actual host. A captured sheet still needs inspection.
// Isolated host, real menu event, Life record, movement receipt and WebGL.
export async function checkActions(host) {
  const {$,invoke,wire,posture,permit,switchForm,engine,finishMovement}=host;
  let pending;const handWitness=[];
  wire(action => (pending = posture(action)));
  await permit(true);
  const sheet = document.createElement('canvas'), ctx = sheet.getContext('2d');
  const w = 330, h = 456;
  sheet.width = w*8;
  sheet.height = h*2+360;
  ctx.fillStyle = '#e5edf4';
  ctx.fillRect(0,0,sheet.width,sheet.height);
  ctx.fillStyle = '#113055';
  let index = 0;
  function sample(label, yaw=0) {
    const canvas = $('canvas');
    host.renderer.render(host.frame,yaw);
    const gl = canvas.getContext('webgl2');
    if (gl.getError() !== gl.NO_ERROR) throw Error('WebGL ' + label);
    const x = (index%8)*w, y = Math.floor(index/8)*h;
    const scale = (h-20)/canvas.height;
    const crop = w/scale;
    ctx.drawImage(canvas,(canvas.width-crop)/2,0,crop,canvas.height,x,y,w,h-20);
    ctx.fillText(host.form+' '+label,x+5,y+h-7);
    index++;
  }
  const display=host.activityPresentation;
  function step(n){display.advance(n);}
  for (const next of ['chibi','mature']) {
    if (host.form !== next) await switchForm(next);
    for (const action of ['sit','read','eat','nap','idle','stroll','invite']) {
      host.stage = host.form+' '+action;
      pending = null;const before=host.activitySupport();
      $('[data-action=actions]').click();
      if ($('#actions').hidden) throw Error('closed menu');
      $('[data-posture='+action+']').click();
      const available=before.floor;
      if(before.claimed){
        let done=false;Promise.resolve(pending).then(()=>{done=true;},()=>{done=true;});
        for(let i=0;!done&&i<160;i++){display.drive(2);await new Promise(r=>setTimeout(r,3));}
      }
      const life = await pending;
      if(action==='nap'&&!available){
        const after=host.activitySupport();
        if(life||after.floor||before.revision!==after.revision||before.posture!==after.posture||after.posture==='nap'||!$('#notice').textContent.includes('地面休息姿势'))throw Error('uncertified sleep request changed activity or did not explain its refusal');
        sample('nap unavailable: no floor');continue;
      }
      if (!life) throw Error('missing receipt');
      if(action==='read') handWitness.push(host.form+':'+await checkActivityAuthority(display,life.revision,host.renderer,$('canvas')));
      if (action === 'invite') continue;
      if (action === 'stroll') {
        if (host.stroll == null || !host.nav.moving()) throw Error('no goal');
        let shown = false;
        for (let i=0; i<900 && host.nav.moving(); i++) {
          step(1);
          if (i%6 === 0) await host.nav.follow(host.frame);
          if (i === 35) { sample('moving'); shown = true; }
        }
        if (!shown || !host.nav.arrived()) throw Error('no arrival');
        await finishMovement();
      } else if (life.display_posture !== action) throw Error('wrong posture '+life.display_posture);
      const seen=display.drive(180),a=host.frame.activityPose;
      if(!seen.ok)throw Error('missing actual activity draw: '+action);
      if(action==='sit'||action==='nap'){
        if(available){
          if(seen.plan.support!=='floor'||!seen.accepted?.floorHeld||a.seated<.95)throw Error('certified floor support not held: '+action);
          if(action==='nap'&&!((host.frame.certifiedFloorNap??0)>.9&&host.frame.blendShapes?.blink>.85))throw Error('nap did not close the eyes on a held floor');
        }else if(seen.plan.support!=='feet'||a.seated>.01||seen.shown?.object!==null)throw Error('unsupported sitting fabricated a surface or prop');
      }else if(action==='read'||action==='eat'){
        if(a[action]<.95||seen.accepted?.object!==(action==='read'?'book':'snack')||a.seated>.01)throw Error('hand activity/support did not reach the real renderer: '+action);
      }else if(action==='idle'&&(a.seated>.01||seen.shown?.object!==null))throw Error('idle did not return to empty standing');
      if (action === 'eat') for (let i=0; i<180 && host.frame.activityPose.bite < .997; i++) step(1);
      sample(action === 'stroll' ? 'arrived' : action);
      if (action === 'idle') {
        // Stress the actual eyelid aperture and the two different eye pivots.
        const canvas = $('canvas');
        const y = 2*h + (host.form === 'chibi' ? 0 : 180);
        const box = canvas.height*(host.form === 'chibi' ? .34 : .18);
        const cy = canvas.height*(host.form === 'chibi' ? .39 : .245);
        for (const [column,[yaw,pitch,blink]] of [
          [0,0,0],[-.55,0,0],[.55,0,0],[0,-.42,0],[0,.42,0],[.55,-.42,0],[.55,0,.55],[0,0,1],
        ].entries()) {
          host.renderer.render({...host.frame,gaze:{yaw,pitch},blendShapes:{...host.frame.blendShapes,blink}});
          ctx.drawImage(canvas,(canvas.width-box)/2,cy-box*.26,box,box*.52,column*w,y,w,172);
        }
      }
      if (action === 'sit') sample('support',Math.PI/2);
      if (Math.abs(host.frame.rootYaw) > .08) throw Error('sideways '+host.frame.rootYaw);
    }
  }
  const blob = await new Promise(resolve => sheet.toBlob(resolve));
  await invoke('desktop_pose_sheet', { png:Array.from(new Uint8Array(await blob.arrayBuffer())) });
  await invoke('desktop_verify', { passed:true, stage:'both forms, seven menu actions, movement and facing; same-pose book colour and visible contact withdrawn/restored '+handWitness.join(',') });
}

export async function capturePoses(host) {
  const {$,invoke,switchForm,engine,tailSpan}=host;
  const sheet = document.createElement('canvas');
  const w = 352, h = Math.round(w * innerHeight / innerWidth), rowHeight = h + 24;
  sheet.width = 6 * w;
  sheet.height = 6 * rowHeight;
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#e8eef8';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  ctx.fillStyle = '#234';
  ctx.font = '15px Segoe UI';
  for (const [row, shape] of ['chibi','mature'].entries()) {
    if (shape !== host.form) await switchForm(shape);
    const canvas = $('canvas');
    let column = 0;
    const draw = (label, pose, yaw = 0) => {
      host.renderer.render(pose, yaw);
      const gl = canvas.getContext('webgl2');
      const strip = new Uint8Array(canvas.height * 4);
      for (const edge of [0, canvas.width - 1]) {
        gl.readPixels(edge, 0, 1, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, strip);
        if (strip.some((value, i) => i % 4 === 3 && value > 6)) throw Error(shape + ' clipped at ' + label);
      }
      const x = (column % 6) * w, y = (row * 3 + Math.floor(column / 6)) * rowHeight;
      ctx.drawImage(canvas, x, y, w, h);
      ctx.fillText(shape + ' / ' + label, x + 16, y + h + 15);
      column++;
    };
    engine.reset();
    engine.relocate([0,0,0]);
    const sample = (prompt, spatialTarget, count) => {
      engine.setIntent({ prompt, spatialTarget, urgency: .8 });
      let pose;
      for (let i = 0; i < count; i++) pose = engine.step(1/60);
      return pose;
    };
    draw('idle', sample('idle', [0,0,0], 60));
    const bent = { legSwingL: .45, legSwingR: .45, kneeBendL: .75, kneeBendR: .75 };
    draw('flex', bent);
    draw('flex side', bent, 1.57);
    draw('walk', sample('walk', [.75,0,0], 64));
    draw('swim', sample('swim', [-.5,.65,0], 93));
    draw('land', sample('walk', [0,0,0], 350));
    const rear = (label, pose) => draw(label, pose, (pose.rootYaw ?? 0) + Math.PI);
    rear('rest', sample('idle', [0,0,0], 120));
    rear('start', sample('walk', [.9,0,0], 30));
    rear('turn', sample('walk', [-.9,0,0], 14));
    for (const count of [14, 20, 35]) {
      let pose;
      for (let i = 0; i < count; i++) pose = engine.step(1/60);
      rear('+' + count + 'f', pose);
    }
    engine.reset();
    let pose = sample('idle', [0,0,0], 100);
    const side = label => draw(label, pose, pose.rootYaw + Math.PI / 2);
    const advance = count => { for (let i = 0; i < count; i++) pose = engine.step(1/60); };
    side('arc');
    engine.setTailIntent({ extension: 1 });
    advance(150);
    side('straight');
    engine.setTailIntent({ lift: .9, extension: 1 });
    advance(120);
    side('raise');
    engine.setTailIntent({ lift: .5, curl: -.95 });
    advance(100);
    rear('curl', pose);
    host.renderer.render(pose);
    // Exercise a near target next to each rig's tail root.
    const point = shape === 'chibi' ? [.58, .59] : [.615, .48];
    const target = host.renderer.tailTarget(point, tailSpan(pose));
    if (!target?.every(Number.isFinite)) throw Error('tail projection unavailable');
    engine.setTailIntent({ target, wrapNormal: [0,0,1], curl: 1, lift: .3 });
    advance(140);
    draw('aim', pose);
    ctx.beginPath();
    ctx.arc((4 + point[0]) * w, (row * 3 + 2) * rowHeight + point[1] * h, 4, 0, Math.PI * 2);
    ctx.strokeStyle = '#e1423e';
    ctx.stroke();
    engine.setTailIntent(null);
    advance(90);
    side('release');
  }
  const blob = await new Promise(resolve => sheet.toBlob(resolve, 'image/png'));
  await invoke('desktop_pose_sheet', { png: Array.from(new Uint8Array(await blob.arrayBuffer())) });
  await invoke('desktop_verify', { passed:true, stage:'pose sheet captured for visual review' });
}

// Only called on the existing private non-input Win32 editor-routing desktop.
// Rejections/deferred samples exercise the same host routing path as normal
// cursor failures; verifyRoute measures actual HWND style and WindowFromPoint.
export async function checkCursorFailure({form,mode,point,probe,test,verifyRoute,busy}) {
  const name=step=>mode+'-cursor-'+step;
  await test(form,name('before'),point,false);
  if(await probe(Promise.reject(Error('fixture cursor rejected')))!==true)throw Error(name('rejected'));
  if(!busy())throw Error(name('unknown pointer was treated as quiet'));
  await verifyRoute(form,name('rejected'),point,true);
  await test(form,name('recover-rejected'),point,false);
  let resolve;
  const deferred=new Promise(r=>{resolve=r;});
  const started=performance.now();
  const timeout=await probe(deferred);
  if(timeout!==true||performance.now()-started<100||!busy())throw Error(name('timeout'));
  await verifyRoute(form,name('timeout'),point,true);
  if(await probe(point)!==undefined)throw Error(name('overlapping cursor request'));
  resolve(point);await new Promise(r=>setTimeout(r,60));
  await verifyRoute(form,name('late-result'),point,true);
  await test(form,name('recover-timeout'),point,false);
}

// Verify the real private editor routing and exact current support anchors.
export async function checkOwnDragGeometry(host,controls,drawCurrent){
 const {invoke,$}=host;
 const need=(ok,m)=>{if(!ok)throw Error('owner drag: '+m);};
 // This is an existing named non-input scratch test, not actual cursor
 // injection. Native reads real own-HWND position/size/work area and uses
 // the same bounded production geometry, with only the physical sample injected.
 const origin=await invoke('desktop_drag',{action:'begin',token:null,probePoint:[0,0]});
 const end=token=>invoke('desktop_drag',{action:'end',token,probePoint:null});
 await end(origin.token);
 const center=s=>[Math.round(s.position[0]+s.size[0]/2),Math.round(s.position[1]+s.size[1]/2)];
 const oldAnchor=center(origin),oldStart=await invoke('desktop_drag',{action:'begin',token:null,probePoint:oldAnchor});
 let realWork;
 try{realWork=(await invoke('desktop_drag',{action:'move',token:oldStart.token,probePoint:oldAnchor})).work;}finally{await end(oldStart.token);}
 // The existing real renderer and one current alpha raster supply the ordinary
 // content envelope. Only the established private native cursor sample differs.
 const c=$('canvas');drawCurrent(c);const g=c.getContext('webgl2'),rgba=new Uint8Array(c.width*c.height*4);
 g.readPixels(0,0,c.width,c.height,g.RGBA,g.UNSIGNED_BYTE,rgba);const ink=editorInkSnapshot(rgba,c.width,c.height);
 need(ink&&g.getError()===g.NO_ERROR,'no actual content envelope');
 const p=host.renderer.editorScaleAnchor()?.point,inside=p&&p[0]>=ink.left&&p[0]<=ink.right&&p[1]>=ink.top&&p[1]<=ink.bottom;
 const visual={low:[ink.left,ink.top],high:[ink.right,ink.bottom],anchor:inside?p:[(ink.left+ink.right)/2,(ink.top+ink.bottom)/2]};
 const percent=innerHeight*100/520;
 const content=await invoke('desktop_scale',{percent,visual,contentLayout:true});
 need(content&&Number.isFinite(content.percent),'content layout not applied');
 const q=await invoke('desktop_drag',{action:'begin',token:null,probePoint:oldAnchor});await end(q.token);
 const anchor=center(q),start=await invoke('desktop_drag',{action:'begin',token:null,probePoint:anchor}),token=start.token;
 need(start.resizable===false&&start.maximizable===false,'ordinary shell still resizable/maximizable');
 const rows=[];
 try{
   // First use the real center to read that monitor/continuous workspace.
   const first=await invoke('desktop_drag',{action:'move',token,probePoint:anchor}),w=first.work;
   need(w[1]===realWork[1]&&w[3]===realWork[3]&&w[2]>realWork[2],'actual content side range not available or changed vertical work area');
   const real=realWork;
   for(const point of [[real[0]+1,real[1]+1],[real[0]+real[2]-1,real[1]+1],[real[0]+real[2]-1,real[1]+real[3]-1],[real[0]+1,real[1]+real[3]-1]]){
     const r=await invoke('desktop_drag',{action:'move',token,probePoint:point});rows.push(r);
     need(r.size.every((x,i)=>x===start.size[i]),'native resized during move');
     need(r.position.every((x,i)=>x>=r.work[i]&&x+r.size[i]<=r.work[i]+r.work[i+2]),'native cropped at edge');
     await new Promise(ok=>setTimeout(ok,70));drawCurrent($('canvas'));
     const within=p=>p.every((n,i)=>{const v=r.position[i]+n*r.size[i];return v>=real[i]+2&&v<real[i]+real[i+2]-2;});
     const canvasAt=p=>document.elementFromPoint(p[0]*innerWidth,p[1]*innerHeight)===$('canvas');
     const empty=Array.from({length:15},(_,i)=>[(i+1)/16,.025]).find(p=>within(p)&&canvasAt(p)&&!host.renderer.contactAt(...p).part);
     const body=Array.from({length:15},(_,i)=>[.5,.18+i*.04]).find(p=>within(p)&&canvasAt(p)&&host.renderer.contactAt(...p).part);
     need(!!body&&!!empty,'no actual onscreen blank/body after native edge drag');
     for(const [p,transparent]of [[empty,true],[body,false]]){
       need(await controls.probe(p)===transparent,'own drag native route not admitted');
       await new Promise(ok=>setTimeout(ok,75));
       const route=await invoke('verify_editor_route',{point:p});
       need(route.destination===(transparent?'bottom':'aqua')&&route.transparent===transparent&&route.actualMouseDown===0&&route.physicalOrigin?.every((v,i)=>Math.abs(v-r.position[i])<=2),'edge drag transparent/visible actual HWND route');
       (r.routing??=[]).push({transparent,...route});
     }
   }
   await invoke('desktop_drag',{action:'move',token,probePoint:anchor});
 }finally{await end(token);await invoke('desktop_scale',{percent,visual});}
 let stale=false;try{await invoke('desktop_drag',{action:'move',token,probePoint:anchor});}catch{stale=true;}
 need(stale,'released ticket still moved');
 need(rows.some(r=>r.position[0]<realWork[0]||r.position[0]+r.size[0]>realWork[0]+realWork[2]),'no actual outer-side reposition');
 return {passed:true,physicalInput:false,scope:'actual shared content range, existing own native private drag samples',realWork,content,start,rows,stale};
}

export async function checkEditorRouting(host,{controls,stepBody,drawCurrent,pointerBusy,ownDragProbe=false}) {
  const {$,invoke,switchForm,posture,nav}=host;
  const rows=[];
  const drag=ownDragProbe?await checkOwnDragGeometry(host,controls,drawCurrent):null;await host.nav.sync();
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  const verifyRoute=async(form,name,p,ignore)=>{
    await wait(100);
    const trace=await invoke('verify_editor_route',{point:p});
    rows.push({form,name,ignore,...trace});
    if(trace.transparent!==ignore || trace.destination!==(ignore?'bottom':'aqua') ||
        (ignore ? trace.bottomNativeHitTests<1 : trace.bottomNativeHitTests!==0) ||
        trace.actualMouseDown!==0)throw Error(form+' '+name+' native routing '+JSON.stringify(trace));
  };
  const test=async(form,name,p,ignore)=>{if(await controls.probe(p)!==ignore)throw Error(form+' '+name+' JS policy wrong');await verifyRoute(form,name,p,ignore);};
  const failure=(form,mode,point)=>checkCursorFailure({form,mode,point,probe:p=>controls.probe(p),test,verifyRoute,busy:pointerBusy});
  const mid=e=>{const q=e.getBoundingClientRect();return [(q.left+q.width/2)/innerWidth,(q.top+q.height/2)/innerHeight];};
  for(const form of ['chibi','mature']){
    if(form==='mature')await switchForm(form);
    await controls.command('edit');
    if(!controls.editing())throw Error('editor missing');
    const c=$('canvas'),g=c.getContext('webgl2'),rgba=new Uint8Array(c.width*c.height*4);
    host.renderer.render(host.frame);g.readPixels(0,0,c.width,c.height,g.RGBA,g.UNSIGNED_BYTE,rgba);
    const snapshot=editorInkSnapshot(rgba,c.width,c.height);
    const box=$('.outline').getBoundingClientRect();
    let blanks=[],ink=null;
    for(let y=Math.ceil(box.top)+20;y<box.bottom-45;y+=5)for(let x=Math.ceil(box.left)+8;x<box.right-8;x+=5){
      const q=[x/innerWidth,y/innerHeight];
      if(document.elementFromPoint(x,y)!==c)continue;
      if(snapshot?.hit(q)){if(!ink)ink=q;}else if(blanks.length<3&&blanks.every(a=>Math.hypot((a[0]-q[0])*innerWidth,(a[1]-q[1])*innerHeight)>24))blanks.push(q);
    }
    if(!ink||blanks.length<2)throw Error(form+' editor fixture lacks real ink/interior blanks');
    await test(form,'opaque body',ink,false);
    for(const [i,p] of blanks.entries())await test(form,'inside-gap-'+i,p,true);
    for(const side of ['ne','nw','se','sw'])await test(form,'grip-'+side,mid($('.grip.'+side)),false);
    await test(form,'top-drawn-line',[(box.left+box.width/2)/innerWidth,box.top/innerHeight],false);
    await test(form,'outside-margin',[.01,.01],true);
    await test(form,'done-button',mid($('.done')),false);
    await failure(form,'edit',mid($('.grip.ne')));
    $('.done').click();await wait(50);
    if(controls.editing())throw Error('editor remained');
    await test(form,'exit-transparent',[.01,.01],true);
    host.renderer.render(host.frame);const body=[ink,...Array.from({length:12},(_,i)=>[.5,.25+i*.04])].find(p=>host.renderer.contactAt(...p).part&&document.elementFromPoint(p[0]*innerWidth,p[1]*innerHeight)===$('canvas'));
    if(!body)throw Error(form+' ordinary fixture lacks visible body');await failure(form,'ordinary',body);
    await test(form,'ordinary-transparent',[.01,.01],true);
    const s=await invoke('desktop_status');
    if(s.bubbleEdge?.session!=null)throw Error('unapproved window sensing session');
  }
  const anchors=[];
  const measure=async()=>{
    const c=$('canvas');drawCurrent(c);
    const support=host.renderer.editorScaleAnchor();
    if(!support?.point)throw Error('fixture support unavailable '+JSON.stringify({locomotion:host.frame.locomotion,feet:host.frame.footContacts,activity:host.frame.activityPose}));
    const native=await invoke('verify_editor_route',{point:[.5,.48]});
    if(!native.physicalOrigin)throw Error('private physical origin unavailable');
    return {kind:support.kind,point:support.point,size:native.physical,
      at:native.physicalOrigin.map((x,i)=>x+native.physical[i]*support.point[i])};
  };
  for(const form of ['chibi','mature']){
    await switchForm(form);
    // The old half-air "seat" was a synthetic stool, not a genuine
    // floor-rest owner. Keep its original native location as a regression:
    // even a sit request airborne must retain the visible sole anchor.
    for(const [action,fixture,position] of [['idle','upper',[.5,.25]],['idle','ground',[.5,1]],['sit','airborne-sit',[.5,.55]]]){
      await invoke('window_location',{target:position,stroll:null});await nav.sync();
      const life=await posture(action);
      if(life.display_posture!==action)throw Error(form+' '+action+' fixture posture did not settle');
      for(let i=0;i<180;i++)stepBody(1/60);
      drawCurrent($('canvas'));
      await controls.command('edit');if(!controls.editing())throw Error('scaling editor unavailable');
      const before=await measure();
      const airborne=fixture!=='ground',actual=host.frame;
      const expected=airborne
        ?before.kind==='visible soles'&&['L','R'].every(side=>actual.footContacts?.[side]?.planted===false)
        :before.kind==='both soles'||before.kind.startsWith('sole ');
      if(fixture==='airborne-sit'&&((actual.activityPose?.seated??1)>.01||actual.floorSquatReview||actual.matureFloorRest))throw Error(form+' unsupported airborne seat remained');
      if(!expected)throw Error(form+' '+fixture+' wrong actual support '+JSON.stringify({before,locomotion:host.frame.locomotion,feet:host.frame.footContacts}));
      for(const percent of [85,100]){
        await controls.scale(percent);await wait(200);
        const after=await measure(),drift=Math.hypot(...after.at.map((v,i)=>v-before.at[i]));
        anchors.push({form,action,fixture,percent,before,after,drift});
        if(after.kind!==before.kind||drift>2)throw Error('native support drift '+JSON.stringify(anchors.at(-1)));
      }
      $('.done').click();await wait(50);
    }
  }
  await invoke('desktop_verify',{passed:true,stage:JSON.stringify({scope:'own private main + bottom',input:'OS hit-test only, no physical click',rows,anchors,drag})});
}

// The private skinned-contact QA fixture owns synthetic trajectories only;
// body stepping, the toy controller and actual draw stay on the original host.
export async function checkNativeContact(host,{rig,stepBody,loadEngine,flukeBubble,bubbleLabel,doubleClickMs,bubbleFrame,getControls}) {
  const {$,invoke,posture,switchForm,engine,wire,permit}=host;
  const check={current:null};wire(posture,check);await permit(true);
  const controls=getControls();
  const {checkContactSurface}=await import('./check_contact_surface.mjs');
  const result=await checkContactSurface({invoke,posture,switchForm,canvas:()=>$('canvas'),rig,step:()=>stepBody(1/60),readPose:()=>host.frame,
    matchedReader:async()=>{
      const twin=await loadEngine();
      for(const e of [engine,twin]){e.reset();e.relocate([0,0,0]);e.setIntent({prompt:'read',mood:'calm',spatialTarget:[0,0,0]});}
      for(let i=0;i<170;i++){host.frame=engine.step(1/60);twin.step(1/60);}
      return ()=>[host.frame=stepBody(1/60),twin.step(1/60)];
    },
    lift:()=>{engine.setTailIntent({lift:1,extension:1});for(let i=0;i<155;i++)stepBody(1/60);const raised=host.frame;engine.setTailIntent(null);return raised;},
    bubblePhase:()=>flukeBubble.phase(),bubbleView:()=>flukeBubble.view(),bubbleSide:()=>flukeBubble.side(),
    // Isolated verification only: start a specified physical trajectory, using
    // the normal toy state and collision path. No UI/programmatic user entry.
    fixtureBubble:(landmark,side)=>{
      if(flukeBubble.phase()!=='idle')throw Error('fixture requires an idle bubble');
      if(flukeBubble.side()!==side){flukeBubble.release([0,0,0],rig().height);flukeBubble.clear();}
      if(!flukeBubble.release(landmark,rig().height))throw Error('invalid fixture landmark');
      bubbleLabel();
    },
    toyFrame:(p,yaw,dt)=>host.renderer.render(p,yaw,false,'#10244a',true,()=>bubbleFrame(dt)),
    project:p=>host.renderer.projectPoint(p),flukeHit:(p,r)=>host.renderer.flukeContact(p,r),flukeAt:(f,p,r)=>host.renderer.flukeContactAt(f,p,r),probe:p=>controls.probe(p),
    draw:(p,yaw,ball=null)=>host.renderer.render(p,yaw,false,'#10244a',true,ball),capture:async fn=>{const e={alpha:[],kind:null,returned:false};check.current=e;try{fn();await new Promise(r=>setTimeout(r,doubleClickMs+100));for(let i=0;e.kind&&!e.returned&&i<60;i++)await new Promise(r=>setTimeout(r,15));}finally{check.current=null;}return e;}});
  await invoke('desktop_verify',{passed:true,stage:JSON.stringify(result)});
}

// The source still belongs to the live host so every existing interruption
// and approval check sees the exact same owned-window session.
export async function checkOwnedEdge(host,{status,eyeHeight,doubleClickMs,rig,refreshLife,installSource,setTarget,revision,step,drawCurrent,adoptLife}) {
  const {$,invoke,wire,posture,permit,switchForm,engine,nav}=host;
  const {createScopedEdgeSession,createWindowEdgeReview}=await import('./window_encounter.mjs');
  const {checkWindowHost,checkWindowChoices}=await import('./check_window_host.mjs');
  let review;
  const edgeSource=createScopedEdgeSession({invoke:q=>invoke('verify_edge_fixture',q),
    setTarget,now:()=>performance.now(),eyeHeight,onOffer:cue=>review?.offer(cue)});
  installSource(edgeSource);
  if(status.edgeChoices)review=createWindowEdgeReview({source:edgeSource,revision,
    decide:q=>invoke('review_window_encounter',q),now:()=>performance.now()});
  const unsubscribe=await window.__TAURI__.event.listen('aqua:owned-edge-revoked',({payload})=>edgeSource.nativeRevoked(payload));
  try{
    const contactCheck=status.edgeContactPair?{current:null}:null;
    wire(posture,contactCheck);await permit(false);await refreshLife();
    const checkHost={doubleClickMs,captureTap:async fn=>{
      const evidence={alpha:[],kind:null,returned:false};contactCheck.current=evidence;
      try{fn();await new Promise(r=>setTimeout(r,doubleClickMs+100));for(let i=0;evidence.kind&&!evidence.returned&&i<60;i++)await new Promise(r=>setTimeout(r,15));}finally{contactCheck.current=null;}return evidence;
    },source:edgeSource,rig,invoke,posture,switchForm,refreshLife,authorizeMotion:()=>permit(true),
      prepareContactFrame:drawCurrent,readPose:()=>host.frame,step,canvas:()=>$('canvas'),draw:p=>host.renderer.render(p),
      body:()=>({grant:host.grant,generation:host.generation,stroll:host.stroll,target:[...engine.getState().target],moving:nav.moving()}),
      follow:()=>nav.follow(host.frame),adoptLife};
    const result=review?await checkWindowChoices(checkHost,review,status.edgeModel,status.edgeTiming,status.edgeContactPair):await checkWindowHost(checkHost);
    await invoke('desktop_verify',{passed:true,stage:JSON.stringify(result)});
  }finally{unsubscribe();await edgeSource.close();}
}

// Long live session: the observed device decisions and actual window arrival
// remain the authority; this routine does not substitute a local motion goal.
export async function checkRoam(host,{poll,interrupt,tickAttention,observer,drawCurrent}) {
  const {invoke,engine,nav,finishMovement,switchForm}=host;
  const start = performance.now();
  let nextPoll = start, last = start, waiting = false, failure, modelRevision;
  let previousPoint = await invoke('window_location', { target: null });
  const observed = { jetsonGoals: 0, completed: 0, frames: 0, forms: [], states: [], distances: [], peakSpeed: 0 };
  while (performance.now() - start < 125000 && observed.completed < 2) {
    if (failure) throw failure;
    const now = performance.now();
    if (!waiting && now >= nextPoll) {
      waiting = true;
      const previous = host.stroll;
      poll().then(life => {
        if (life?.motion_source === 'jetson' && host.stroll != null && previous !== host.stroll) {
          modelRevision = host.stroll;
          observed.jetsonGoals++;
        }
        if (life) {
          const state = [life.step, life.posture, life.last_decision?.source, life.last_decision?.action, life.reading?.phase].join('/');
          if (observed.states.at(-1)?.[1] !== state) observed.states.push([Math.round((performance.now() - start) / 1000), state]);
        }
        nextPoll = performance.now() + 1000;
      }).catch(error => { failure = error; }).finally(() => { waiting = false; });
    }
    if (host.stroll != null || observer()?.recording) {
      // The hidden WebView does not receive foreground animation callbacks.
      // Substep the same engine on actual elapsed time, without advancing the Life clock.
      tickAttention(now);
      let dt = Math.min((now - last) / 1000, 1);
      while (dt > 0.001) {
        host.frame = engine.step(Math.min(dt, 1 / 60));
        if (host.frame.navigation?.source !== 'neural') throw Error('neural policy unavailable');
        observed.peakSpeed = Math.max(observed.peakSpeed, Math.hypot(...host.frame.rootVelocity));
        dt -= 1 / 60;
      }
      drawCurrent();
      observer()?.frame(now);
    }
    if (host.stroll != null) {
      observed.frames++;
      await nav.follow(host.frame);
      if (!nav.moving() && !waiting) {
        const fromDevice = modelRevision === host.stroll;
        const receipt = await finishMovement();
        const record = receipt.recent_motion.at(-1);
        const point = await invoke('window_location', { target: null });
        if (record?.outcome !== 'arrived' || Math.hypot(point[0] - record.point[0], point[1] - record.point[1]) > .001)
          throw Error('unconfirmed position');
        if (fromDevice) {
          const distance = Math.hypot(point[0] - previousPoint[0], point[1] - previousPoint[1]);
          if (distance < .01) throw Error('no measured displacement');
          observed.distances.push(Number(distance.toFixed(3)));
          observed.completed++;
          observed.forms.push(host.form);
          if (observed.completed === 1) await switchForm('mature');
        }
        previousPoint = point;
      }
    }
    last = now;
    await new Promise(resolve => setTimeout(resolve, 16));
  }
  await interrupt();
  await observer()?.saved();
  await invoke('desktop_verify', { passed: observed.completed >= 2 && observed.jetsonGoals >= 2,
    stage: JSON.stringify({ ...observed, elapsed: Math.round((performance.now() - start) / 1000) }) });
}

// Existing broad desktop verifier, including actual gestures, the same
// conversation window, offline/live Life service and real navigation receipts.
export async function checkDesktop(host,{status,showChat,showShelf,poll,getControls,drawCurrent}) {
  const {$,invoke,wire,permit,engine,nav,switchForm,finishMovement}=host;
  const checks = [host.stage];
  host.stage = 'wire';
  wire();
  const controls=getControls();
  showChat(status.chat);
  if (!$('.pet-dock').hidden || !$('.editor').hidden || !$('#controls').hidden || $('header')) throw Error('unexpected idle UI');
  if (!await controls.probe([.01,.01])) throw Error('transparent margin blocked');
  if (await controls.probe([.5,.48])) throw Error('avatar not interactive');
  await new Promise(resolve => setTimeout(resolve, 280));
  if ($('.pet-dock').hidden) throw Error('hover unavailable');
  if (await controls.probe([.5,.88])) throw Error('toolbar unreachable');
  $('[data-action=actions]').click();
  if ($('#actions').hidden) throw Error('missing action menu');
  $('[data-action=lock]').click();
  if (!$('#lock').checked || !$('[data-posture=stroll]').disabled) throw Error('lock not shared');
  $('#lock').click();
  if ($('[data-action=lock]').textContent !== '移') throw Error('unlock not shared');
  await controls.probe(null);
  await new Promise(resolve => setTimeout(resolve, 420));
  if (!$('.pet-dock').hidden) throw Error('toolbar failed to close');
  await controls.probe([.5,.48]);
  $('canvas').dispatchEvent(new MouseEvent('contextmenu', { bubbles:true, cancelable:true,
    clientX:innerWidth*.5, clientY:innerHeight*.48, button:2 }));
  if (!controls.editing()) throw Error('edit unavailable');
  const editBox=$('.editor').getBoundingClientRect();
  if(!(editBox.width>0&&editBox.width<innerWidth-20&&editBox.height>0&&editBox.height<=innerHeight))throw Error('editor includes the whole transparent canvas');
  if(!await controls.probe([.01,.01]))throw Error('editor captured a blank margin');
  if(await controls.probe([.5,.48]))throw Error('visible body not reachable in edit');
  const interiorBlank=[(editBox.left+16)/innerWidth,(editBox.top+56)/innerHeight];
  if(!await controls.probe(interiorBlank))throw Error('editor captured interior transparent point');
  const outline=$('.outline').getBoundingClientRect();
  if(await controls.probe([(outline.left+outline.width/2)/innerWidth,outline.top/innerHeight]))throw Error('drawn editor border unreachable');
  const grip=$('.grip.ne').getBoundingClientRect();
  if(await controls.probe([(grip.left+grip.width/2)/innerWidth,(grip.top+grip.height/2)/innerHeight]))throw Error('editor corner unreachable');
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key:'Escape', bubbles:true }));
  if (controls.editing()) throw Error('edit remained');
  if(!await controls.probe([.01,.01]))throw Error('blank margin did not pass after edit exit');
  await controls.command('extras');
  if ($('#controls').hidden || $('#jetson').disabled === status.liveCheck) throw Error('offline controls');
  $('#panel').click();
  checks.push('alpha hit, hover/leave, actions, lock, edit, escape');
  if (!status.liveCheck) {
    host.stage = 'bubble';
    await checkBubble(host);
    checks.push('compact, expanded, memory, settings sync, bubble send kept the same stroll, explicit stop cancelled it');
  }
  const home = await invoke('window_location', { target: null });
  const away = await invoke('window_location', { target: [home[0] < 0.5 ? 0.7 : 0.3, 0.5] });
  if (Math.abs(away[0] - home[0]) < 0.1) throw Error('no displacement');
  await nav.sync();
  host.stage = 'follow movement';
  nav.move([home[0], 1], { prompt: 'walk' });
  for (let i = 0; i < 600 && nav.moving(); i++) {
    host.frame = engine.step(1 / 60);
    if (i % 12 === 0) await nav.follow(host.frame);
  }
  if (!nav.arrived()) throw Error('unconfirmed movement');
  const landed = await invoke('window_location', { target: null });
  if (Math.abs(landed[1] - 1) > 0.01 || Math.abs(landed[0] - home[0]) > 0.01) throw Error('missed ground');
  await invoke('window_location', { target: home });
  await nav.sync();
  host.frame = engine.getState().frame;
  await switchForm('mature');
  checks.push(host.stage);
  await switchForm('chibi');
  checks.push(host.stage);
  host.stage = 'shelf';
  await permit(false);
  const params = { generation: host.grant };
  const { life } = await invoke('desktop_life', params);
  const book = { key: { id: 'verify', edition: '1' }, title: '验收读物', units: ['甲', '乙'] };
  await invoke('desktop_read', { revision: life.revision, action: { kind: 'gift_book', book } });
  const { catalog } = await invoke('desktop_life', params);
  showShelf({ catalog, life });
  if (!catalog.some(entry => entry.key.id === 'verify' && entry.bookmark.through === 0)
     || !$('#shelf').textContent.includes(book.title)) throw Error('shelf');
  await invoke('stomach_items');
  await permit(true);
  host.stage = 'autonomous decision';
  const start = await invoke('window_location', { target: null });
  const attempts = [];
  for (let i = 0; i < 6 && !nav.moving(); i++) {
    const offered = await poll();
    attempts.push((offered.last_decision?.source ?? 'none') + '/' + (offered.last_decision?.action ?? 'none'));
    if (status.liveCheck && offered.last_decision?.source !== 'jetson') throw Error('no verified model decision');
  }
  if (!nav.moving() || host.stroll == null) throw Error(attempts.join(', '));
  host.stage = 'autonomous movement ' + attempts.join(',');
  let neuralSteps = 0, peakSpeed = 0, switched = false;
  for (let i = 0; i < 900 && nav.moving(); i++) {
    host.frame = engine.step(1 / 60);
    if (host.frame.navigation?.source === 'neural') neuralSteps++;
    peakSpeed = Math.max(peakSpeed, Math.hypot(...host.frame.rootVelocity));
    if (i === 8 && nav.moving()) {
      const revision = host.stroll;
      const pose = engine.getState();
      await switchForm('mature');
      if (host.stroll == null || host.stroll <= revision || engine.getState().stepCount !== pose.stepCount
          || engine.getState().target.some((n, j) => n !== pose.target[j])) throw Error('motion lost across form change');
      switched = true;
      host.stage = 'autonomous movement ' + attempts.join(',') + ' chibi→mature';
    }
    if (i % 4 === 0) {
      drawCurrent();
      await nav.follow(host.frame);
    }
  }
  if (!switched || !nav.arrived() || (status.liveCheck && !neuralSteps)) throw Error('goal not reached with requested policy');
  const receipt = await finishMovement();
  const record = receipt.recent_motion.at(-1);
  const end = await invoke('window_location', { target: null });
  if (record?.outcome !== 'arrived' || Math.hypot(end[0] - start[0], end[1] - start[1]) < 0.01
      || Math.hypot(end[0] - record.point[0], end[1] - record.point[1]) > 0.001) throw Error('receipt mismatch');
  checks.push(host.stage, 'neural steps ' + neuralSteps, 'peak m/s ' + peakSpeed.toFixed(3), 'arrived');
  await invoke('window_location', { target: home });
  await invoke('desktop_verify', { passed: true, stage: checks.join(', ') });
}
