// Opt-in host diagnostics. The main module owns the live body and all mutations.
// Getters/setters are intentional: a form switch replaces the renderer and frame.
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

// Isolated visual review from the actual host. A captured sheet still needs inspection.
// Isolated host, real menu event, Life record, movement receipt and WebGL.
export async function checkActions(host) {
  const {$,invoke,wire,posture,permit,switchForm,engine,finishMovement}=host;
  let pending;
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
  function step(n) { while (n-- > 0) host.frame = engine.step(1/60); }
  for (const next of ['chibi','mature']) {
    if (host.form !== next) await switchForm(next);
    for (const action of ['sit','read','eat','nap','idle','stroll','invite']) {
      host.stage = host.form+' '+action;
      pending = null;
      $('[data-action=actions]').click();
      if ($('#actions').hidden) throw Error('closed menu');
      $('[data-posture='+action+']').click();
      const life = await pending;
      if (!life) throw Error('missing receipt');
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
      step(180);
      const weight = host.frame.activityPose[{sit:'seated',read:'read',eat:'eat',nap:'nap'}[action]];
      if (weight < .95 || (action === 'idle' && host.frame.activityPose.seated > .01)) throw Error('pose weight');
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
  await invoke('desktop_verify', { passed:true, stage:'both forms, seven menu actions, movement and facing' });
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
