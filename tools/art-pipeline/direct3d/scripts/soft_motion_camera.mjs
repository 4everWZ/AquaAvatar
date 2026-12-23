// A matched, local-only diagnostic stimulus. The same callback drives both Git revisions.
// One form per 60 fps take: front-oblique whole body, side + rear-oblique waist-to-ground.
export async function captureSoftMotion(api, opts) {
  const {createMotionEngine,parseGlbBrowser,createBrowserGlRenderer,evaluatePoseWorldMatrices,createCaudalFrameLimiter}=api;
  const {form,candidate,source}=opts,local=opts.stimulus==='local-press',WIDTH=864,HEIGHT=1152,TICKS=local?210:461,HZ=60;
  const canvas=document.createElement('canvas');canvas.width=WIDTH;canvas.height=HEIGHT;
  const ctx=canvas.getContext('2d'),resource=await fetch('./'+form+'-'+candidate+'.glb');
  if(!resource.ok)throw Error('Cannot open '+form+' '+candidate);
  const model=parseGlbBrowser(await resource.arrayBuffer()),height=model.height;
  const engine=createMotionEngine({autoBlink:false,restYaw:0}),limiter=createCaudalFrameLimiter(model,{elastic:true,cloth:true,shaftTissue:true});
  engine.relocate([0,0,0]);engine.setIntent({prompt:'idle',mood:'calm',urgency:.18,spatialTarget:[0,0,0]});
  let pose=limiter.apply(engine.getState().frame,0);
  for(let j=0;j<180;j++)pose=limiter.apply(engine.step(1/HZ),1/HZ);
  const kneeNames=form==='chibi'?['J_Bip_C_Hips','J_Bip_L_Foot','J_Bip_R_Foot']:['hips','foot.L','foot.R'];
  const names=model.nodes.map(x=>x.name),ids=kneeNames.map(n=>names.indexOf(n)),flukes=names.flatMap((name,i)=>/^(?:Q fluke|Aqua_fluke)\.[LR]$/i.test(name)?[i]:[]);
  if(ids.some(x=>x<0)||flukes.length!==2)throw Error('Missing original body anchors in '+form);
  const C=800,H=800,spec=[['全身 · 前侧',32,54,394],['侧面 · 腰身至落点',91,455,328],[local?'正后 · 同叶两处触点':'后侧 · 裙褶与双叶',local?180:145,790,328]];
  const views=[];
  for(const [label,yaw,y,h] of spec){
    const c=document.createElement('canvas');c.width=C;c.height=H;
    const v=createBrowserGlRenderer(c);if(!v)throw Error('Missing WebGL2');
    v.setAsset(model);await v.whenTexturesReady();views.push({label,yaw:yaw*Math.PI/180,y,h,c,v,roi:null});
  }
  // Keep the crop constant over the whole take. The reference floor is drawn in the exact camera projection.
  function fixCrop(v,world,whole){
    const px=q=>[q[0]*C,q[1]*H],proj=q=>{const t=v.v.projectPoint(q);if(!t)throw Error('Cannot project body anchor.');return px(t);};
    let cx,top,bot;
    if(whole){
      const gl=v.c.getContext('webgl2'),b=new Uint8Array(C*H*4);gl.readPixels(0,0,C,H,gl.RGBA,gl.UNSIGNED_BYTE,b);
      let l=C,r=0,t=H,d=0,count=0;for(let i=3;i<b.length;i+=4)if(b[i]>32){const u=(i-3)/4,x=u%C,y=H-1-Math.floor(u/C);l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);d=Math.max(d,y);count++;}
      if(count<1600)throw Error('Empty body coverage');cx=(l+r)*.5;top=t-(d-t)*.10;bot=d+(d-t)*.11;
    }else{
      const hip=world[ids[0]],feet=ids.slice(1).map(i=>[world[i][12],world[i][13],world[i][14]]);
      const joint=flukes.map(i=>[world[i][12],world[i][13],world[i][14]]);
      const points=[proj([hip[12],hip[13]+height*.105,hip[14]]),...feet.map(proj),...joint.map(proj)];
      const centre=points.map(p=>p[0]);cx=(Math.min(...centre)+Math.max(...centre))*.5;
      const ground=feet.concat(joint).map(p=>proj([p[0],0,p[2]])[1]);top=Math.min(...points.map(p=>p[1]))-12;bot=Math.max(...ground)+H*.044;
    }
    const h=bot-top,w=h*WIDTH/v.h;
    if(![cx,top,w,h].every(Number.isFinite)||h<=0)throw Error('Invalid fixed crop.');
    v.roi=[cx-w/2,top,w,h];
  }
  function paint(v,world,index){
    const {v:camera,roi:y0}=v;if(!camera.render(pose,v.yaw,false))throw Error('Render failed '+v.label);
    if(!y0)fixCrop(v,world,index===0);const [l,t,w,h]=v.roi;
    ctx.save();ctx.beginPath();ctx.rect(0,v.y,WIDTH,v.h);ctx.clip();ctx.fillStyle='#f5f4ee';ctx.fillRect(0,v.y,WIDTH,v.h);
    ctx.strokeStyle='#dcded5';ctx.lineWidth=.8;
    const project=q=>{const p=camera.projectPoint(q);return p?[(p[0]*C-l)*WIDTH/w,v.y+(p[1]*H-t)*v.h/h]:null;};
    for(let j=-5;j<=5;j++){
      const f=j*height*.16;
      for(const endpoints of [[[f,0,-height*.86],[f,0,height*.86]],[[-height*.86,0,f],[height*.86,0,f]]]){
        const a=project(endpoints[0]),b=project(endpoints[1]);if(!a||!b)continue;
        ctx.beginPath();ctx.moveTo(...a);ctx.lineTo(...b);ctx.stroke();
      }
    }
    ctx.drawImage(v.c,(0-l)*WIDTH/w,v.y+(0-t)*v.h/h,C*WIDTH/w,H*v.h/h);
    ctx.fillStyle='#27373a';ctx.font='17px "Microsoft YaHei", sans-serif';ctx.fillText(v.label,12,v.y+22);
    if(local&&reticle.world&&activeTick<=reticle.expires){const q=project(reticle.world);if(q){ctx.strokeStyle='#973314';ctx.lineWidth=1.3;ctx.beginPath();ctx.arc(q[0],q[1],7,0,2*Math.PI);ctx.stroke();}}
    ctx.restore();
  }
  const markerPrims=[];for(const [mi,m] of model.meshes.entries())for(const [ri,p] of m.primitives.entries())if(model.materials[p.mat]?.name?.includes('caudal cobalt'))markerPrims.push({mi,ri,p});
  if(local&&markerPrims.length!==1)throw Error('A local contact audit requires a single known tail surface');
  const markers=form==='chibi'?[17014,854]:[40964,25300];
  function sourceCenter(tri,world){
    const p=markerPrims[0].p,skin=model.skins[0],out=[0,0,0];
    if(p.idx.length/3!==(form==='chibi'?97034:61548))throw Error('Unknown tail topology: calibrate new witnesses before a material audit');
    for(const i of p.idx.subarray(tri*3,tri*3+3)){const pos=p.pos.subarray(i*3,i*3+3);let sum=0;for(let j=i*4;j<i*4+4;j++)sum+=p.weights[j];
      for(let j=i*4;j<i*4+4;j++){const w=p.weights[j]/sum;if(!w)continue;const n=p.joints[j],m=skin.ibms[n],a=world[skin.joints[n]],v=[0,1,2].map(k=>m[k]*pos[0]+m[k+4]*pos[1]+m[k+8]*pos[2]+m[k+12]);
        for(let k=0;k<3;k++)out[k]+=w*(a[k]*v[0]+a[k+4]*v[1]+a[k+8]*v[2]+a[k+12])/3;}
    }return out;
  }
  const reticle={world:null,expires:-1};let activeTick=0;
  const nn=names.length,worldBuffer=new Float32Array(TICKS*nn*16),contact=[],hitWitnesses=[],keyPoses={},blendFrames=[],events=[];
  const stage=k=>local?(k<36?'安静站定':k<76?'同一侧尾叶：靠近叶根':k<121?'松开后回落':k<165?'同一侧尾叶：靠近外缘':'松开后停稳'):k<30?'安静站定':k<78?'低幅抬尾':k<252?'尾部落下，接触后停稳':k<290?'触碰一次':k<356?'转步':k<392?'刹住后松开':'落座';
  const now=()=>[...engine.getState().frame.rootPosition];
  const record=(k,action)=>events.push({tick:k,action});
  try{
    for(let k=0;k<TICKS;k++){
      activeTick=k;
      if(local){
        const m=k>=117?1:0,fire=m?133:48;
        if(k===fire-12||k===fire){
          const target=sourceCenter(markers[m],evaluatePoseWorldMatrices(model.nodes,pose)),v=views[2].v;
          // Confirm an actually visible material point. A hand cannot pass through the other leaf, shaft or a garment.
          let xy,hit,inputYaw;
          for(const degrees of [180,150,210,135,225]){
            if(!v.render(pose,degrees*Math.PI/180,false))throw Error('Cannot refresh the camera at the input event');
            const q=v.projectPoint(target);if(!q)continue;
            for(const [dx,dy] of [[0,0],[0,-1.5],[0,1.5],[1.5,0],[-1.5,0]]){
              xy=[q[0]+dx/C,q[1]+dy/H];if(xy.some(x=>x<0||x>=1))continue;
              const h=v.pickElasticLeaf(...xy);if(h&&Math.hypot(...h.point.map((a,i)=>a-target[i]))<=height*.013){hit=h;inputYaw=degrees;break;}
            }
            if(hit)break;
          }
          if(!hit)throw Error('Named material site is hidden in all checked input views: '+m+' '+JSON.stringify(target));
          reticle.world=hit.point;reticle.expires=fire+3;
          if(k===fire){
            if(opts.response!=='off'&&!limiter.noteElasticHit(hit,1,pose.rootYaw??0))throw Error('Exact local point was rejected');
            // The quiet-body counterfactual isolates the local surface; full desktop taps retain their behavioral reflex.
            hitWitnesses.push({tick:k,inputYaw,site:m?'outer-leaf':'near-root',triangle:hit.triangle,materialTriangle:markers[m],barycentric:hit.barycentric,point:hit.point,screen:xy});
            record(k,'press '+(m?'outer leaf':'same leaf near its root'));
          }
        }
      }else{
      if(k===30){engine.setTailIntent({lift:.42,extension:.12,curl:.12});record(k,'ask small lift');}
      if(k===78){engine.setTailIntent(null);engine.setTailSupport(true);record(k,'release + ask to rest on the floor');}
      if(k===252){
        const loc=views[0].v.flukeLaunch(-1);
        const hit=loc&&views[0].v.flukeContactAt(pose,loc.point,Math.min(.002,loc.height*.0015));
        if(!hit)throw Error('Single touch missed the rendered fluke surface.');
        if(limiter.noteElasticHit&&!limiter.noteElasticHit(hit,.55))throw Error('Single touch did not bind to a unique anatomical leaf');
        if(!limiter.noteElasticHit)limiter.noteElasticTouch?.({side:'negative-x',strength:.55});
        hitWitnesses.push({tick:k,mesh:hit.mesh,primitive:hit.primitive,triangle:hit.triangle,point:hit.point});
        engine.noteTouch('tail');record(k,'one tail touch');
      }
      if(k===290){engine.setIntent({prompt:'walk',mood:'calm',urgency:.2,spatialTarget:[.19,0,.065]});record(k,'turn and step');}
      if(k===356){engine.setIntent({prompt:'idle',mood:'calm',spatialTarget:now()});record(k,'brake');}
      if(k===392){engine.setIntent({prompt:'sit',mood:'calm',spatialTarget:now()});record(k,'sit');}
      }
      if(k)pose=limiter.apply(engine.step(1/HZ),1/HZ);
      const world=evaluatePoseWorldMatrices(model.nodes,pose);world.forEach((m,i)=>worldBuffer.set(m,(k*nn+i)*16));
      const brace=limiter.support(pose,world);
      contact.push({tick:k,established:brace.established,minima:brace.minima??null,rootPosition:[...pose.rootPosition],rootVelocity:[...pose.rootVelocity],seat:pose.activityPose?.seated??0});
      // Portable render-path state for pose-space corrections. Plain JSON values preserve negative weights.
      blendFrames.push({blendShapes:pose.blendShapes??{},surface:pose.caudalElastic?{state:pose.caudalElastic.state,params:pose.caudalElastic.params}:null});
      if((local?[0,47,56,95,132,142,180,209]:[0,77,160,251,275,330,380,460]).includes(k))keyPoses[String(k)]={world:world.map(m=>Array.from(m)),support:null};
      if(opts.stills&&!opts.stills.includes(k))continue;
      ctx.fillStyle='#e6ece9';ctx.fillRect(0,0,WIDTH,HEIGHT);ctx.fillStyle='#243a3c';ctx.font='bold 20px "Microsoft YaHei", sans-serif';
      ctx.fillText(form==='chibi'?'Aqua · Chibi':'Aqua · Mature',12,23);
      ctx.font='15px "Microsoft YaHei", sans-serif';ctx.fillText(stage(k)+'   '+(k/HZ).toFixed(2)+' s',12,44);
      views.forEach((v,i)=>paint(v,world,i));
      ctx.font='14px "Microsoft YaHei", sans-serif';ctx.fillText('本机 3D · 固定机位 · 同一输入 · 60 Hz',12,1140);
      const blob=await new Promise(done=>canvas.toBlob(done,'image/png'));if(!blob)throw Error('PNG encode failed');
      const n=String(k).padStart(3,'0'),res=await fetch('./frame/'+n,{method:'POST',body:blob});if(!res.ok)throw Error('Frame write '+n);
    }
    const file='daily-review-poses-sweep.bin';
    const meta={form,version:candidate,source,stimulus:opts.stimulus??'daily',response:opts.response??'on',nodeNames:names,poses:keyPoses,sweep:{bin:file,frames:TICKS,nodes:nn,tickRate:HZ},contacts:contact,events,hitWitnesses,blendFrames,surfaceEvaluation:blendFrames.some(x=>x.surface)?'post-skin':'linear-blend'};
    for(const [name,data] of [[file,worldBuffer.buffer],['daily-review-poses.json',JSON.stringify(meta)]]){const a=await fetch('./motion/'+form+'/'+name,{method:'POST',body:data});if(!a.ok)throw Error('Failed to preserve benchmark pose trace');}
    return {mode:local?'matched-material-only-press':'matched-deformation',form,candidate,source,width:WIDTH,height:HEIGHT,fps:HZ,frames:opts.stills?.length??TICKS,ticks:TICKS,events,establishedTicks:contact.filter(q=>q.established).length,cameras:views.map(v=>({label:v.label,yaw:v.yaw,crop:v.roi}))};
  }finally{for(const v of views)v.v.dispose();}
}
