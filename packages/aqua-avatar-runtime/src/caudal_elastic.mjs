import {prepareLeafIndentation,materialHit,createLeafPresses,indentationOffset} from './leaf_indentation.mjs';
import {measureLeafSections,surfaceScalarGradient} from './leaf_material.mjs';
import {createShaftTissue,shaftWeight} from './shaft_tissue.mjs';
// Bounded secondary deformation field. Lengths are real model-space meters.
// The state is owned by one rig and advances only on body ticks.
const clamp=(x,a,b)=>Math.max(a,Math.min(b,Number.isFinite(x)?x:0));
const ease=x=>{x=clamp(x,0,1);return x*x*x*(10+x*(-15+6*x));};
const mix=(a,b,t)=>a+(b-a)*t;
const spring=(state,target,w,z,dt,cap)=>{
  const n=Math.max(1,Math.ceil(dt*240)),h=dt/n;
  for(let i=0;i<n;i++){
    state.v+=(w*w*(target-state.x)-2*z*w*state.v)*h;
    state.x+=state.v*h;
    if(Math.abs(state.x)>cap){state.x=clamp(state.x,-cap,cap);state.v=0;}
  }
  return state.x;
};
export function createCaudalElasticity({length,thickness,span,segments,shaftTissue=false}){
  if(![length,thickness,...span].every(x=>Number.isFinite(x)&&x>0)||segments<4)throw Error('invalid measured rig');
  const averageSpan=(span[0]+span[1])*.5;
  const compact=length<.55,frequency=compact?2.6:1.75,passiveCompression=compact?.055:.07,maxCompression=compact?.15:.16;
  const tissue=shaftTissue?createShaftTissue({length,thickness,segments}):null;
  const shaft=Array.from({length:segments},()=>({x:0,v:0}));
  const leaf=Array.from({length:2},()=>({c:{x:0,v:0},span:{x:0,v:0},chord:{x:0,v:0}}));
  let last=null,velocity=null,acceleration=null,clock=0,touch=[0,0],restFree=null;
  return {touch(side,strength=1){const i=side==="negative-x"?0:side==="positive-x"?1:-1;if(i<0||!Number.isFinite(strength))return false;touch[i]=Math.max(touch[i],clamp(strength,0,1));return true;},step({dt,shaftCenters,leafCenters,contactY,grounded,contactVerified}){
    dt=clamp(dt,0,.05);if(!Array.isArray(shaftCenters)||shaftCenters.length!==segments||leafCenters?.length!==2)throw Error('wrong rig samples');
    const centers=[...shaftCenters,...leafCenters];
    if(!centers.every(p=>p.length===3&&p.every(Number.isFinite)))throw Error('nonfinite rig samples');
    if(dt>0&&last){
      const v=centers.map((p,i)=>p.map((x,k)=>(x-last[i][k])/dt));
      const raw=velocity?v.map((p,i)=>p.map((x,k)=>clamp((x-velocity[i][k])/dt,-8,8))):v.map(()=>[0,0,0]);
      acceleration=raw.map((p,i)=>p.map((x,k)=>mix(acceleration?.[i]?.[k]??0,x,1-Math.exp(-dt/.085))));
      velocity=v;
    }
    last=centers.map(p=>[...p]);clock+=dt;touch=touch.map(x=>x*Math.exp(-dt/.15));
    const observed=contactVerified&&contactY?.length===2&&contactY.every(Number.isFinite);
    const floorMix=leaf.map((_,l)=>grounded&&observed?1-ease((contactY[l]-.003)/(thickness*.18)):0);
    const free=floorMix.map(v=>1-v);
    if(observed&&!restFree)restFree=free.slice();
    const wanted=leaf.map((_,l)=>{
      const load=observed&&grounded?clamp((.006-contactY[l])/.005,0,1):0;
      return Math.min(maxCompression,load*passiveCompression+touch[l]*(.075+.13*floorMix[l]));
    });
    for(let i=0;i<segments;i++){
      const u=i/(segments-1),a=acceleration?.[i]?.[1]??0;
      const gate=ease((u-.20)/.60);
      // Root and seam remain fixed; distal inertia propagates from an adjacent,
      // already-filtered segment. Very small floor reaction near distal shaft.
      const target=gate*clamp(-(a-(acceleration?.[i-1]?.[1]??a))*.0008+.30*(shaft[i-1]?.x??0)+thickness*.20*(wanted[0]+wanted[1])*u*u,-thickness*.045,thickness*.045);
      spring(shaft[i],target,2*Math.PI*frequency*(1.35-.35*u),.84,dt,thickness*.045);
    }
    for(let l=0;l<2;l++){
      const a=acceleration?.[segments+l]??[0,0,0],f=2*Math.PI*frequency*Math.sqrt(averageSpan/span[l]);
      // Separate per-leaf contact observations and inertial states. No oscillator
      // forcing while settled except contact load. Recovery is a damped response.
      spring(leaf[l].c,wanted[l],f,.84,dt,maxCompression*1.08);
      // A stout cantilever acquires mild sag as ground support disappears. The two leaves have independent measured spans.
      // With a quadratic edge shape, this limit bounds tip slope to eight degrees without lifting the whole tail.
      const spanCap=.5*Math.tan(8*Math.PI/180)*span[l];
      const hang=span[l]*clamp(.021+.006*(span[l]/thickness-2),.019,.05);
      const change=observed&&restFree?free[l]-restFree[l]:0;
      const target=-hang*change-a[1]*.0036+span[l]*.11*leaf[l].c.x-span[l]*.16*touch[l];
      spring(leaf[l].span,clamp(target,-spanCap,spanCap),f*.82,.82,dt,spanCap);
      // Contact rounds the load-bearing leaf; a dorsal press bends its middle toward the floor.
      // The cap applies to material camber, not a large excursion of the entire tail.
      const cap=Math.min(thickness*.09,span[l]*.029);
      spring(leaf[l].chord,clamp(-a[2]*.00155+thickness*.43*leaf[l].c.x-thickness*.125*touch[l],-cap,cap),f*.94,.83,dt,cap);
    }
    return {clock,floorMix,bow:tissue?.step({dt,shaftCenters,leafCenters,acceleration,floorMix,contactVerified:observed}),shaft:shaft.map(s=>s.x),leaves:leaf.map(s=>({compression:Math.max(0,s.c.x),span:s.span.x,chord:s.chord.x}))};
  },reset(){last=velocity=acceleration=null;clock=0;touch=[0,0];restFree=null;tissue?.reset();for(const s of [...shaft,...leaf.flatMap(l=>[l.c,l.span,l.chord])])s.x=s.v=0;}};
}
// Leaf deformation in a real horizontal form frame, behind the waistband.
// For compression alone, det(J)=1 in the continuous mapping: transverse
// derivative and chord each scale 1/sqrt(1-c), thickness scales 1-c.
export function makeCaudalWarp(state,{center,yaw,span,chord,grounded,measuredChord=false,floorMix=null,bowRange=null}){
  const cs=Math.cos(yaw),sn=Math.sin(yaw),table=state.leaves.map((leaf,l)=>{
    const n=128,values=new Float64Array(n+1),step=span[l]/n;
    const cAt=x=>leaf.compression*ease((x/span[l]-.19)/.72);
    for(let i=1;i<=n;i++)values[i]=values[i-1]+step/Math.sqrt(1-cAt((i-.5)*step));
    return {values,n,step,cAt,leaf};
  });
  const sampleShaft=u=>{const a=clamp(u,0,1)*(state.shaft.length-1),i=Math.floor(a);return mix(state.shaft[i],state.shaft[Math.min(i+1,state.shaft.length-1)],a-i);};
  const warp=(p,shaftU,materialArc,material)=>{
    const x=(p[0]-center[0])*cs-(p[2]-center[2])*sn,z=(p[0]-center[0])*sn+(p[2]-center[2])*cs;
    const side=x<0?0:1,sign=x<0?-1:1,abs=Math.abs(x),t=table[side],u=abs/span[side],gate=ease((u-.19)/.72);
    const idx=Math.min(t.n-1,Math.floor(abs/t.step)),r=clamp(abs/t.step-idx,0,1),dist=mix(t.values[idx],t.values[idx+1],r)+Math.max(0,abs-span[side])/Math.sqrt(1-t.cAt(span[side]));
    const region=ease((shaftU-.68)/.25),c=t.cAt(abs)*region,scale=1/Math.sqrt(1-c),ch=measuredChord&&Number.isFinite(materialArc)?materialArc:clamp(z/chord,-1,1);
    let vertical=(1-gate*region)*sampleShaft(shaftU)*ease((shaftU-.22)/.20)+gate*region*(t.leaf.span*clamp(u,0,1)**2+t.leaf.chord*ch);
    // Ground compression is anchored to the plane, not a translating object.
    // Nonpenetration acts only on already-legal points; never hides baseline
    // penetrating geometry. Smooth limit negative vertical offset above floor.
    let y=p[1];
    if(floorMix){const anchor=center[1]*(1-floorMix[side]);if(!grounded||y>=0)y=anchor+(y-anchor)*(1-c);if(grounded&&y>=0&&vertical<0)vertical=y>1e-8?y*Math.tanh(vertical/y):0;}
    else if(grounded&&y>=0){y*=1-c;if(vertical<0)vertical=y>1e-8?y*Math.tanh(vertical/y):0;}
    else if(!grounded){y=center[1]+(y-center[1])*(1-c);}
    y+=vertical;
    const xx=sign*mix(abs,dist,region),zz=z*scale;
    const b=bowRange&&state.bow?shaftWeight(shaftU,bowRange):0;
    let [px,dy,pz]=state.presses?.length?indentationOffset(state.presses,material,shaftU):[0,0,0];
    if(grounded&&y>=0&&dy<0)dy=y>1e-8?y*Math.tanh(dy/y):0;
    return [center[0]+(xx+px)*cs+(zz+pz)*sn+b*(state.bow?.[0]??0),y+dy,center[2]-(xx+px)*sn+(zz+pz)*cs+b*(state.bow?.[1]??0)];
  };
  // Scalar equivalent for the infrequent exact floor witness scan. Avoid
  // constructing a point, interpolating an x table, or returning an array.
  function warpY(px,py,pz,shaftU,materialArc,material){
    const x=(px-center[0])*cs-(pz-center[2])*sn,z=(px-center[0])*sn+(pz-center[2])*cs;
    const side=x<0?0:1,abs=Math.abs(x),t=table[side],u=abs/span[side],gate=ease((u-.19)/.72),region=ease((shaftU-.68)/.25);
    const c=t.cAt(abs)*region,ch=measuredChord&&Number.isFinite(materialArc)?materialArc:clamp(z/chord,-1,1);
    let vertical=(1-gate*region)*sampleShaft(shaftU)*ease((shaftU-.22)/.20)+gate*region*(t.leaf.span*clamp(u,0,1)**2+t.leaf.chord*ch);
    let y=py;
    if(floorMix){const anchor=center[1]*(1-floorMix[side]);if(!grounded||y>=0)y=anchor+(y-anchor)*(1-c);if(grounded&&y>=0&&vertical<0)vertical=y>1e-8?y*Math.tanh(vertical/y):0;}
    else if(grounded&&y>=0){y*=1-c;if(vertical<0)vertical=y>1e-8?y*Math.tanh(vertical/y):0;}
    else if(!grounded)y=center[1]+(y-center[1])*(1-c);
    y+=vertical;let dy=state.presses?.length?indentationOffset(state.presses,material,shaftU)[1]:0;
    if(grounded&&y>=0&&dy<0)dy=y>1e-8?y*Math.tanh(dy/y):0;return y+dy;
  }
  return Object.assign(warp,{tables:table.map(t=>t.values),warpY});
}



// Shared, model-owned field. The tail mesh is a known single-skin, no-morph
// primitive; unrelated assets keep the original rendering path.
const geometries=new WeakMap(),profileOwners=new WeakMap(),worldCache=new WeakMap();
const point=(m,p)=>[0,1,2].map(k=>m[k]*p[0]+m[k+4]*p[1]+m[k+8]*p[2]+m[k+12]);
const position=(world,i)=>Array.from(world[i].slice(12,15));
const rounded=x=>Math.round(x*1e5)/1e5;
export function prepareElasticGeometry(asset,world){
  if(geometries.has(asset))return geometries.get(asset);
  const nodes=asset.nodes,skin=asset.skins[0],tail=nodes.find(n=>n.name==='Aqua Q reference caudal skin'||n.name==='Aqua Mature | Pelvis-to-flukes');
  const leaf=nodes.map((n,i)=>/^(Q fluke\.[LR]|Aqua_fluke\.[LR])$/.test(n.name)?i:-1).filter(i=>i>=0).sort((a,b)=>world[a][12]-world[b][12]);
  const shaft=nodes.map((n,i)=>/^(Aqua_caudal_0[1-7]|J_Opt_C_FoxTail[1-5]_01|J_Opt_C_FoxTail5_end_01)$/.test(n.name)?i:-1).filter(i=>i>=0);
  const order=n=>n.name.includes('_end_')?6:Number(n.name.match(/[1-7](?=_01$|$)/)?.[0]??0);
  shaft.sort((a,b)=>order(nodes[a])-order(nodes[b]));
  const p=tail&&asset.meshes[tail.mesh]?.primitives?.[0];
  if(asset.skins.length!==1||leaf.length!==2||shaft.length<6||shaft.length>7||!p?.weights||p.targets?.length||asset.meshes[tail.mesh].primitives.length!==1){geometries.set(asset,null);return null;}
  const mid=(world[leaf[0]][12]+world[leaf[1]][12])/2,span=[0,0],ext=[Infinity,-Infinity],rootY=world[shaft[0]][13],cells=[new Map(),new Map()];let floor=Infinity;
  for(let i=0;i<p.pos.length/3;i++){
    const x=p.pos[3*i],y=p.pos[3*i+1],z=p.pos[3*i+2];floor=Math.min(floor,y);
    let total=0,w=[0,0];
    for(let k=4*i;k<4*i+4;k++){const q=p.weights[k],j=skin.joints[p.joints[k]];total+=q;for(let l=0;l<2;l++)if(j===leaf[l])w[l]+=q;}
    for(let l=0;l<2;l++)if(total>0&&w[l]/total>=.5){
      span[l]=Math.max(span[l],Math.abs(x-mid));ext[0]=Math.min(ext[0],y);ext[1]=Math.max(ext[1],y);
      const key=Math.floor(x/.018)+','+Math.floor(z/.018),old=cells[l].get(key);
      if(old==null||p.pos[3*old+1]>y)cells[l].set(key,i);
    }
  }
  const length=shaft.slice(1).reduce((a,i,k)=>a+Math.hypot(...position(world,i).map((x,j)=>x-position(world,shaft[k])[j])),0);
  const thickness=ext[1]-ext[0];
  if(![...span,thickness,length].every(x=>Number.isFinite(x)&&x>.02)||rootY<=floor){geometries.set(asset,null);return null;}
  const axis=new Float32Array(p.pos.length/3);
  for(let i=0;i<axis.length;i++){
    const x=p.pos[3*i],y=p.pos[3*i+1],h=clamp((rootY-y)/(rootY-floor),0,1),s=span[x<mid?0:1],w=ease((Math.abs(x-mid)/s-.1)/.5)*ease((h-.45)/.25);
    axis[i]=1-(1-h)*(1-w);
  }
  const section=measureLeafSections(p,skin,leaf,axis,mid,span);
  if(section){
    section.axisGradient=surfaceScalarGradient(p.pos,p.idx,axis);
    section.arcGradient=surfaceScalarGradient(p.pos,p.idx,section.basis);
  }
  const witness=cells.map(c=>[...c.values()].map(i=>{
    const xyz=p.pos.subarray(3*i,3*i+3),a=[];let total=0;
    for(let k=4*i;k<4*i+4;k++){const q=p.weights[k],j=p.joints[k];if(q&&skin.ibms[j]){a.push([skin.joints[j],point(skin.ibms[j],xyz),q]);total+=q;}}
    return a.map(([j,v,q])=>[j,v,q/total]);
  }));
  const leafSide=i=>{
    let total=0,edge=[0,0];for(let k=4*i;k<4*i+4;k++){const q=p.weights[k],node=skin.joints[p.joints[k]];total+=q;for(let l=0;l<2;l++)if(node===leaf[l])edge[l]+=q;}
    if(!total)return -1;return edge[0]/total>=.5?0:edge[1]/total>=.5?1:-1;
  };
  const sideOfTriangle=tri=>{
    if(!Number.isSafeInteger(tri)||tri<0||tri*3+2>=p.idx.length)return null;
    const s=leafSide(p.idx[tri*3]);return s>=0&&s===leafSide(p.idx[tri*3+1])&&s===leafSide(p.idx[tri*3+2])?(s?'positive-x':'negative-x'):null;
  };
  // Archived material frames without a section version used the original weight-clipped measurements.
  let legacy;const sectionForCapture=params=>{if(!params?.measuredChord)return null;if((params.sectionVersion??1)===2)return section;
    if((params.sectionVersion??1)!==1)throw Error('Unknown recorded leaf section version');
    return legacy??=measureLeafSections(p,skin,leaf,axis,mid,span,{version:1});
  };
  const indentation=prepareLeafIndentation(p,section,axis,mid,span);
  if(indentation)indentation.gradients=[0,1,2].map(k=>surfaceScalarGradient(p.pos,p.idx,Float32Array.from({length:axis.length},(_,i)=>indentation.material[4*i+k])));
  const geometry={mesh:tail.mesh,primitive:0,sideOfTriangle,indices:p.idx,axis,section,sectionForCapture,indentation,leaf,shaft,span,thickness,length,witness,range:asset.height+length};
  geometries.set(asset,geometry);return geometry;
}
export function elasticGeometry(asset){return geometries.get(asset)??null;}
export function elasticProfile(asset,pose){const q=pose?.caudalElastic;return q&&profileOwners.get(q)===asset?q:null;}
export function cacheElasticWorld(nodes,pose,world){worldCache.set(pose,{nodes,world});}
export function readElasticWorld(nodes,pose){const v=worldCache.get(pose);return v?.nodes===nodes?v.world:null;}
// Inputs are picked on the currently drawn, posed mesh. The geometry identifies
// the anatomical leaf, while the stored contact token owns exactly one hold.
export function bindLeafContact(soft,geometry,current){
 const valid=(hit,yaw)=>soft&&current()&&hit?.mesh===geometry.mesh&&hit?.primitive===geometry.primitive&&Array.isArray(hit.point)&&hit.point.length===3&&hit.point.every(Number.isFinite)&&Number.isFinite(yaw);
 return {
  supportsLeafPressure:Boolean(soft&&geometry?.indentation),noteElasticTouch:event=>soft?.touch(event)??false,
  noteElasticHit(hit,strength=1,yaw=current()?.rootYaw??0){return valid(hit,yaw)?soft.hit(hit,yaw,strength):false;},
  beginElasticHold(hit,strength=.65,yaw=current()?.rootYaw??0){return valid(hit,yaw)?soft.hold(hit,yaw,strength):null;},
  refreshElasticHold(entry,hit,yaw=current()?.rootYaw??0){return !!(valid(hit,yaw)&&soft.refreshHold(entry,hit,yaw));},
  releaseElasticHold:entry=>soft?.releaseHold(entry)??false,
 };
}

export function createElasticProfileController(asset,geometry,{shaftTissue=false}={}){
  const ctrl=createCaudalElasticity({...geometry,segments:geometry.shaft.length,shaftTissue}),presses=createLeafPresses(geometry.length);
  return {touch:e=>ctrl.touch(e?.side,e?.strength),hit:(hit,yaw,strength)=>presses.hit(materialHit(geometry,hit,yaw,strength)),
    hold(hit,yaw,strength){const anchor=materialHit(geometry,hit,yaw,strength);const token=presses.hold(anchor);return token?{token,anchor}:null;},
    refreshHold(entry,hit,yaw){const a=entry?.anchor,b=materialHit(geometry,hit,yaw,1);return !!(a&&b&&presses.held(entry.token)&&a.side===b.side&&Math.abs(a.d-b.d)<.20&&Math.hypot((a.s-b.s)/a.spanRadius,(a.c-b.c)/a.chordRadius)<.45);},
    releaseHold:entry=>entry?presses.release(entry.token):false,reset(){ctrl.reset();presses.reset();},step(pose,world,dt){
    const shaftCenters=geometry.shaft.map(i=>position(world,i)),leafCenters=geometry.leaf.map(i=>position(world,i));
    const contactY=geometry.witness.map(g=>g.reduce((min,terms)=>{
      let y=0;for(const [j,v,q] of terms)y+=point(world[j],v)[1]*q;
      return Math.min(min,y);
    },Infinity));
    const grounded=['ground','run','landing'].includes(pose.locomotion);
    const raw=ctrl.step({dt,shaftCenters,leafCenters,contactY,grounded,contactVerified:contactY.every(Number.isFinite)});
    const state={shaft:raw.shaft.map(rounded),leaves:raw.leaves.map(l=>({compression:rounded(l.compression),span:rounded(l.span),chord:rounded(l.chord)})),presses:presses.step(dt)};
    if(raw.bow)state.bow=raw.bow.offset.map(rounded);
    // Sustained, explicit support constrains vertical passive camber near its
    // settled load configuration. The pressure events and volume-preserving
    // compression remain active. Ramp with the same support clock, so the
    // requested lift/release does not switch the material field abruptly.
    const supportWeight=clamp(pose.caudalKinematic?.supportWeight??0,0,1);
    const supportCamber=1-.67*supportWeight;
    if(supportWeight){
      state.shaft=state.shaft.map(v=>rounded(v*supportCamber));
      state.leaves=state.leaves.map(l=>({...l,span:rounded(l.span*supportCamber),chord:rounded(l.chord*supportCamber)}));
    }

    if(!state.bow?.some(x=>x)&&state.shaft.every(x=>!x)&&state.leaves.every(l=>!l.compression&&!l.span&&!l.chord)&&state.presses.every(e=>!e.depth))return null;
    const center=leafCenters[0].map((x,k)=>rounded((x+leafCenters[1][k])*.5)),yaw=rounded(pose.rootYaw??0),chord=geometry.thickness*2;
    const params={center,yaw,span:geometry.span,chord,grounded,bowRange:raw.bow?.range,floorMix:raw.floorMix.map(rounded),measuredChord:!!geometry.section,sectionVersion:2},warp=makeCaudalWarp(state,params);
    const magnitude=Math.hypot(...(state.bow??[0,0]))+Math.max(...state.leaves.map(l=>l.compression))*4*geometry.range+Math.max(...state.shaft.map(Math.abs))+Math.max(...state.leaves.map(l=>Math.abs(l.span)+Math.abs(l.chord)))+state.presses.reduce((a,e)=>a+Math.abs(e.depth)*1.2,0);
    const profile={state,params,warp,geometry,magnitude,hash:JSON.stringify([state,params]),warpVertex(mi,pi,i,p){return mi===geometry.mesh&&pi===geometry.primitive?warp(p,geometry.axis[i],geometry.section?.basis[i],geometry.indentation?.material.subarray(4*i,4*i+4)):p;}};
    profileOwners.set(profile,asset);return profile;
  }};
}

// Conservative variation of warpY for a settled, unpressed grounded field.
// Each affine vertex moves by at most D. For y>=0 the floor limiter
// y + y*tanh(v/y), v<0, is 1-Lipschitz separately in y and v. A positive
// raw-min margin certifies that the branch cannot cross y=0 between scans.
export function groundedVerticalBound(current,measured,D,snapshot){
  if(!current||!measured||!Number.isFinite(D)||!snapshot||!(snapshot.rawMin>D+1e-7))return Infinity;
  const a=current.params,b=measured.params,x=current.state,y=measured.state;
  if(!a.grounded||!b.grounded||!a.measuredChord||!b.measuredChord||
      a.sectionVersion!==b.sectionVersion||a.floorMix?.some(v=>v!==1)||b.floorMix?.some(v=>v!==1)||
      a.floorMix?.length!==2||b.floorMix?.length!==2||x.presses?.length||y.presses?.length||a.span.some((v,i)=>v!==b.span[i]))return Infinity;
  const span=Math.min(...a.span);if(!(span>0))return Infinity;
  const centerXZ=Math.hypot(a.center[0]-b.center[0],a.center[2]-b.center[2]);
  const dx=D+centerXZ+2*Math.abs(Math.sin((a.yaw-b.yaw)/2))*snapshot.maxRadius;
  const du=dx/span,dgate=Math.min(1,1.875*du/.72);
  const maxDiff=(u,v)=>Math.max(...u.map((n,i)=>Math.abs(n-v[i])));
  const peak=u=>Math.max(...u.map(Math.abs));
  const sx=x.leaves,sy=y.leaves,stack=name=>[...sx.map(v=>v[name]),...sy.map(v=>v[name])],diff=name=>maxDiff(sx.map(v=>v[name]),sy.map(v=>v[name]));
  const shaft=Math.max(peak(x.shaft),peak(y.shaft)),spanPeak=peak(stack('span')),chordPeak=peak(stack('chord'));
  // 4*c*(1-c)*(1+.24*(c-.5))*min(1.15,...) <= 1.288.
  // A side transition at the midline has gate zero; two terms conservatively
  // bound the piecewise difference across that interface.
  const compressionDelta=diff('compression')+2*peak(stack('compression'))*dgate;
  const scaledY=D+(snapshot.maxY+D)*compressionDelta;
  const vertical=maxDiff(x.shaft,y.shaft)+diff('span')+1.3*diff('chord')+
    2*(shaft+spanPeak+1.3*chordPeak)*dgate+2*spanPeak*du;
  return scaledY+vertical+1e-7;
}


// Safe early-out for the exact minima sweep: when the entire grounded field
// is floor-anchored and unpressed, its most negative vertical term is bounded
// by the convex combination of shaft and leaf camber. Never skip a candidate
// that might reduce any group's actual minimum.
export function groundedSkinLowerBound(profile){
  if(!profile||!profile.params.grounded||!profile.params.measuredChord||
     profile.params.floorMix?.length!==2||profile.params.floorMix.some(v=>v!==1)||profile.state.presses?.length)return null;
  const s=profile.state,peak=v=>Math.max(...v.map(Math.abs));
  const c=peak(s.leaves.map(l=>l.compression)),v=Math.max(peak(s.shaft),peak(s.leaves.map(l=>l.span))+1.3*peak(s.leaves.map(l=>l.chord)));
  return y=>y>=0?y*(1-c)-v: -Infinity;
}
