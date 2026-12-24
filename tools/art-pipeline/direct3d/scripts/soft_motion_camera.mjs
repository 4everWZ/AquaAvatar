export function rankLeafSites(g,p,site){
  const root=site==='near-root',target=root?.40:.79,lo=root?.28:.70,hi=root?.53:.91,m=g.indentation.material,out=[];
  for(let triangle=0;triangle<p.idx.length/3;triangle++){
    if(g.sideOfTriangle(triangle)!=='negative-x')continue;
    const indices=Array.from(p.idx.subarray(3*triangle,3*triangle+3)),v=[0,1,2,3].map(k=>indices.reduce((a,i)=>a+m[4*i+k]/3,0)),s=-v[0],c=v[1],d=v[2];
    if(!(s>=lo&&s<=hi&&c>=.22&&c<=.78&&d>=.62&&v[3]>=.008))continue;
    const q=indices.map(i=>p.pos.subarray(3*i,3*i+3)),a=Array.from(q[1],(x,k)=>x-q[0][k]),b=Array.from(q[2],(x,k)=>x-q[0][k]);
    const area=.5*Math.hypot(a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]);
    if(area<1e-9)continue;
    out.push({triangle,indices,score:((s-target)/.14)**2+((c-.50)/.28)**2+((d-.85)/.32)**2+.0000003/area});
  }
  return out.sort((a,b)=>a.score-b.score||a.triangle-b.triangle);
}
// A matched, local-only diagnostic stimulus. The same callback drives both Git revisions.
// One form per 60 fps take: front-oblique whole body, side + rear-oblique waist-to-ground.
export async function captureSoftMotion(api, opts) {
  const {createMotionEngine,parseGlbBrowser,createBrowserGlRenderer,evaluatePoseWorldMatrices,createCaudalFrameLimiter,elasticGeometry,materialHit,rankLeafSites,observeDrawnMaterial}=api;
  const {form,candidate,source}=opts,local=opts.stimulus==='local-press',track=opts.materialObservations===true,WIDTH=864,HEIGHT=1152,TICKS=local?210:461,HZ=60;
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
  const tracked=[];
  function paint(v,world,index,observation=null){
    // Two fixed control cameras; the third does a known rear→oblique→rear orbit.
    // Its motion is camera evidence, never recorded as rig movement.
    const orbit=observation&&index===2?-(1-Math.cos(2*Math.PI*observation.tick/205))*Math.PI/3:0;
    const yaw=v.yaw+orbit, {v:camera,roi:y0}=v;if(!camera.render(pose,yaw,false))throw Error('Render failed '+v.label);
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
    ctx.fillStyle='#27373a';ctx.font='17px "Microsoft YaHei", sans-serif';ctx.fillText(observation&&index===2?'环绕相机 · 同叶两处材料点':v.label,12,v.y+22);
    if(local&&!track&&reticle.world&&activeTick<=reticle.expires){const q=project(reticle.world);if(q){ctx.strokeStyle='#973314';ctx.lineWidth=1.3;ctx.beginPath();ctx.arc(q[0],q[1],7,0,2*Math.PI);ctx.stroke();}}
    ctx.restore();
    if(observation){
      const gl=v.c.getContext('webgl2'),program=gl.getParameter(gl.CURRENT_PROGRAM),slot=program&&gl.getUniformLocation(program,'uVP');
      if(slot==null)throw Error('No actual camera uniform on the drawn frame');
      const vp=Array.from(gl.getUniform(program,slot));
      if(vp.length!==16||!vp.every(Number.isFinite))throw Error('Invalid drawn view-projection');
      const dims={size:C,crop:v.roi,cropWidth:WIDTH,panelTop:v.y,panelHeight:v.h,modelHeight:height,vp};
      observation.views.push({yawRadians:yaw,viewProjection:vp,sites:plans.map((p,i)=>observeDrawnMaterial(camera,p,observation.modelPoints[i],dims))});
    }
  }
  const geometry=local?elasticGeometry(model):null,primitive=geometry&&model.meshes[geometry.mesh].primitives[geometry.primitive],plans=[];
  if(local&&(!geometry?.indentation||!limiter.supportsLeafPressure||!primitive))throw Error('Missing genuine pressure-capable leaf geometry');
  const semantic=(m,site)=>m&&m.side===-1&&m.s>=(site==='near-root'?.28:.70)&&m.s<=(site==='near-root'?.53:.91)&&m.c>=.22&&m.c<=.78&&m.d>=.62&&m.thickness>=.008;
  function materialPoint(witness,world){
    const {indices,barycentric}=witness,skin=model.skins[0];
    const vertices=indices.map(i=>{
      const pos=primitive.pos.subarray(i*3,i*3+3),out=[0,0,0];let total=0;
      for(let j=i*4;j<i*4+4;j++)total+=primitive.weights[j];
      if(!(total>0))throw Error('Unweighted material witness');
      for(let j=i*4;j<i*4+4;j++){
        const w=primitive.weights[j]/total;if(!w)continue;
        const k=primitive.joints[j],m=skin.ibms[k],a=world[skin.joints[k]],v=[0,1,2].map(q=>m[q]*pos[0]+m[q+4]*pos[1]+m[q+8]*pos[2]+m[q+12]);
        for(let q=0;q<3;q++)out[q]+=w*(a[q]*v[0]+a[q+4]*v[1]+a[q+8]*v[2]+a[q+12]);
      }
      return pose.caudalElastic?.warpVertex(geometry.mesh,geometry.primitive,i,out)??out;
    });
    const a=vertices[1].map((x,k)=>x-vertices[0][k]),b=vertices[2].map((x,k)=>x-vertices[0][k]),n=[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],len=Math.hypot(...n);
    if(!(len>1e-12))throw Error('Degenerate pressure triangle');
    return {mesh:geometry.mesh,primitive:geometry.primitive,triangle:witness.triangle,indices,vertices,barycentric,normal:n.map(x=>x/len),point:[0,1,2].map(k=>vertices.reduce((a,v,i)=>a+barycentric[i]*v[k],0))};
  }
  function visibleAt(v,target,accept){
    const q=v.projectPoint(target);if(!q)return null;
    for(const [dx,dy] of [[0,0],[0,-1],[0,1],[-1,0],[1,0],[1,1],[-1,-1],[1,-1],[-1,1]]){
      const screen=[q[0]+dx/C,q[1]+dy/H];if(screen.some(x=>x<0||x>=1))continue;
      const hit=v.pickElasticLeaf(...screen);
      if(hit&&hit.mesh===geometry.mesh&&hit.primitive===geometry.primitive&&Math.hypot(...hit.point.map((a,i)=>a-target[i]))<=height*.007&&accept(hit))return {hit,screen};
    }
    return null;
  }
  if(local){
    // Both sites are selected before any response on the same deterministic calm frame.
    const v=views[2].v,world=evaluatePoseWorldMatrices(model.nodes,pose);
    for(const site of ['near-root','outer-leaf']){
      const ranked=rankLeafSites(geometry,primitive,site).slice(0,160);let plan=null;
      for(const inputYaw of [180,150,210,135,225]){
        if(!v.render(pose,inputYaw*Math.PI/180,false))throw Error('Cannot refresh selection camera');
        for(const trial of ranked){
          const target=materialPoint({...trial,barycentric:[1/3,1/3,1/3]},world).point;
          const seen=visibleAt(v,target,h=>h.barycentric.every(x=>x>=.06)&&semantic(materialHit(geometry,h,pose.rootYaw??0,1),site));
          if(!seen)continue;
          const h=seen.hit,m=materialHit(geometry,h,pose.rootYaw??0,1);
          plan={site,inputYaw,mesh:h.mesh,primitive:h.primitive,triangle:h.triangle,indices:h.indices,barycentric:h.barycentric,material:{side:m.side,s:m.s,c:m.c,d:m.d,thickness:m.thickness},initialPoint:h.point,initialScreen:seen.screen};break;
        }
        if(plan)break;
      }
      if(!plan)throw Error('No visible anatomical material point: '+site);plans.push(plan);
    }
    if(plans[0].triangle===plans[1].triangle||plans[1].material.s-plans[0].material.s<.17)throw Error('Material witnesses must be independent');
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
          const plan=plans[m],v=views[2].v,hit=materialPoint(plan,evaluatePoseWorldMatrices(model.nodes,pose));
          if(!v.render(pose,plan.inputYaw*Math.PI/180,false))throw Error('Cannot refresh planned input camera');
          // Verify that the exact stored material triangle is still hit by the visible surface ray.
          const seen=visibleAt(v,hit.point,h=>h.triangle===plan.triangle&&semantic(materialHit(geometry,h,pose.rootYaw??0,1),plan.site));
          if(!seen||!semantic(materialHit(geometry,hit,pose.rootYaw??0,1),plan.site))throw Error('Planned pressure site is occluded or invalid: '+plan.site);
          reticle.world=hit.point;reticle.expires=fire+3;
          if(k===fire){
            const applied=opts.response!=='off';if(applied&&!limiter.noteElasticHit(hit,1,pose.rootYaw??0))throw Error('Exact local point rejected');
            hitWitnesses.push({...plan,tick:k,point:hit.point,screen:seen.screen,visibleTriangle:seen.hit.triangle,visibleBarycentric:seen.hit.barycentric,visiblePoint:seen.hit.point,applied,strength:1});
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
      if((track&&k%5)||(opts.stills&&!opts.stills.includes(k)))continue;
      ctx.fillStyle='#e6ece9';ctx.fillRect(0,0,WIDTH,HEIGHT);ctx.fillStyle='#243a3c';ctx.font='bold 20px "Microsoft YaHei", sans-serif';
      ctx.fillText(form==='chibi'?'Aqua · Chibi':'Aqua · Mature',12,23);
      ctx.font='15px "Microsoft YaHei", sans-serif';ctx.fillText(stage(k)+'   '+(k/HZ).toFixed(2)+' s',12,44);
      const observation=track?{frame:k/5,tick:k,timeSeconds:k/HZ,
        modelPoints:plans.map(p=>materialPoint(p,world).point),views:[]}:null;
      views.forEach((v,i)=>paint(v,world,i,observation));if(observation)tracked.push(observation);
      ctx.font='14px "Microsoft YaHei", sans-serif';ctx.fillText(track?'本机 3D · 两固定机位 + 一环绕 · 60 Hz 求解 / 12 Hz 取样':'本机 3D · 固定机位 · 同一输入 · 60 Hz',12,1140);
      const blob=await new Promise(done=>canvas.toBlob(done,'image/png'));if(!blob)throw Error('PNG encode failed');
      const n=String(track?k/5:k).padStart(3,'0'),res=await fetch('./frame/'+n,{method:'POST',body:blob});if(!res.ok)throw Error('Frame write '+n);
    }
    if(track){
      if(!local||tracked.length!==42)throw Error('Invalid material observation schedule');
      const sites=plans.map(({site,mesh,primitive,triangle,indices,barycentric,material})=>({site,mesh,primitive,triangle,indices,barycentric,material}));
      const cameras=views.map(v=>({baseYawRadians:v.yaw,size:[C,H],crop:v.roi,panel:[0,v.y,WIDTH,v.h]}));
      const doc={schema:'aqua-rendered-material-tracks-1',source,identity:opts.identity,form,candidate,response:opts.response,
        modelHeight:height,outputSize:[WIDTH,HEIGHT],sourceTickRate:HZ,frameRate:HZ/5,ticks:TICKS,
        clock:'post-step render; source ticks 0,5,...205; fixed material barycentrics',sites,cameras,frames:tracked};
      const file='material-observations.json';
      const saved=await fetch('./motion/'+form+'/'+file,{method:'POST',body:JSON.stringify(doc)});
      if(!saved.ok)throw Error('Could not write surface observations');
      const counts={};for(const f of tracked)for(const v of f.views)for(const p of v.sites)counts[p.kind]=(counts[p.kind]??0)+1;
      return {mode:'visible-material-tracks',source,form,candidate,identity:opts.identity,width:WIDTH,height:HEIGHT,
        fps:HZ/5,tickRate:HZ,frames:tracked.length,ticks:TICKS,points:sites.length,views:cameras.length,counts,
        observations:form+'/'+file,events,recording:'marker-free; two fixed views, one calibrated camera orbit; no desktop/runtime change'};
    }
    const file='daily-review-poses-sweep.bin';
    const meta={form,version:candidate,source,stimulus:opts.stimulus??'daily',response:opts.response??'on',...(local?{contactProtocol:2,identity:opts.identity,plan:plans,initialization:{warmupTicks:180,autoBlink:false,restYaw:0,seed:null,clock:'deterministic fixed-step'}}:{}),nodeNames:names,poses:keyPoses,sweep:{bin:file,frames:TICKS,nodes:nn,tickRate:HZ},contacts:contact,events,hitWitnesses,blendFrames,cameras:views.map(v=>({label:v.label,yaw:v.yaw,crop:v.roi})),surfaceEvaluation:blendFrames.some(x=>x.surface)?'post-skin':'linear-blend'};
    for(const [name,data] of [[file,worldBuffer.buffer],['daily-review-poses.json',JSON.stringify(meta)]]){const a=await fetch('./motion/'+form+'/'+name,{method:'POST',body:data});if(!a.ok)throw Error('Failed to preserve benchmark pose trace');}
    return {mode:local?'matched-material-only-press':'matched-deformation',form,candidate,source,width:WIDTH,height:HEIGHT,fps:HZ,frames:opts.stills?.length??TICKS,ticks:TICKS,events,...(local?{contactProtocol:2,response:opts.response??'on',identity:opts.identity,hitWitnesses,plan:plans}:{}),establishedTicks:contact.filter(q=>q.established).length,cameras:views.map(v=>({label:v.label,yaw:v.yaw,crop:v.roi}))};
  }finally{for(const v of views)v.v.dispose();}
}
