// Bounded, material-attached localized indentation. Geometry is measured once
// from the actual leaf; event state is per rig and never advances in rendering.
const clamp=(x,a,b)=>Math.max(a,Math.min(b,Number.isFinite(x)?x:0));
const ease=x=>{x=clamp(x,0,1);return x*x*x*(10+x*(-15+6*x));};
const mix=(a,b,t)=>a+(b-a)*t;
const quant=(v,p)=>{v.sort((a,b)=>a-b);return v[Math.floor(p*(v.length-1))];};
export function prepareLeafIndentation(p,section,axis,mid,span){
  if(!section?.material||!section.stations||section.material.length!==axis.length)return null;
  const NS=18,NC=12,grid=Array.from({length:2},()=>Array.from({length:NS*NC},()=>[]));
  for(let i=0;i<axis.length;i++){
    const x=p.pos[3*i],side=x<mid?0:1,s=clamp(Math.abs(x-mid)/span[side],0,1),c=clamp(section.material[i],0,1);
    if(s<.17||axis[i]<.64)continue;
    const a=Math.round(s*(NS-1)),b=Math.round(c*(NC-1));
    grid[side][a*NC+b].push(p.pos[3*i+1]);
  }
  const ranges=grid.map(cells=>{
    const v=cells.map(ys=>ys.length>=6?[quant(ys,.04),quant(ys,.96)]:null);
    const valid=v.flatMap((q,i)=>q&&q[1]>=q[0]?[i]:[]);
    if(valid.length<12)return null;
    return v.map((q,i)=>{
      if(q&&q[1]>=q[0])return q;
      const a=Math.floor(i/NC),b=i%NC,j=valid.reduce((best,k)=>{const d=k=>(Math.floor(k/NC)-a)**2+(k%NC-b)**2;return d(k)<d(best)?k:best;});
      return v[j];
    });
  });
  if(ranges.some(x=>!x))return null;
  function sectionAt(side,s,c){
    const a=clamp(s,0,1)*(NS-1),b=clamp(c,0,1)*(NC-1),i=Math.min(NS-2,Math.floor(a)),j=Math.min(NC-2,Math.floor(b)),u=a-i,v=b-j,r=ranges[side];
    return [0,1].map(k=>mix(mix(r[i*NC+j][k],r[(i+1)*NC+j][k],u),mix(r[i*NC+j+1][k],r[(i+1)*NC+j+1][k],u),v));
  }
  const material=new Float32Array(axis.length*4);
  for(let i=0;i<axis.length;i++){
    const x=p.pos[3*i],y=p.pos[3*i+1],side=x<mid?0:1,s=clamp(Math.abs(x-mid)/span[side],0,1),c=clamp(section.material[i],0,1),[lo,hi]=sectionAt(side,s,c),thickness=Math.max(.0002,hi-lo);
    material.set([(side?1:-1)*s,c,clamp((y-lo)/thickness,0,1),Math.min(thickness,.15)],i*4);
  }
  const stations=section.stations;
  return {material,at(side,s,c){return sectionAt(side,s,c)},width(side,s){const h=clamp(s,0,1)*(stations[side].length-1),i=Math.min(stations[side].length-2,Math.floor(h)),u=h-i;return mix(stations[side][i][1]-stations[side][i][0],stations[side][i+1][1]-stations[side][i+1][0],u);}};
}
export function materialHit(geometry,hit,yaw,strength=1){
  if(!geometry?.indentation||!hit||!Array.isArray(hit.barycentric)||hit.barycentric.length!==3||!Array.isArray(hit.indices)||hit.indices.length!==3||!Array.isArray(hit.normal)||hit.normal.length!==3)return null;
  const side=geometry.sideOfTriangle(hit.triangle);if(!side)return null;
  const m=geometry.indentation.material,b=hit.barycentric,ids=hit.indices;
  if(!geometry.indices||ids.some((id,k)=>geometry.indices[3*hit.triangle+k]!==id))return null;
  if(!b.every(x=>Number.isFinite(x)&&x>=-1e-5&&x<=1+1e-5)||Math.abs(b.reduce((a,x)=>a+x,0)-1)>1e-4||!ids.every(i=>Number.isSafeInteger(i)&&i>=0&&4*i+3<m.length))return null;
  const v=[0,1,2,3].map(k=>ids.reduce((a,i,j)=>a+b[j]*m[4*i+k],0)),sign=side==='negative-x'?-1:1;
  if(v[0]*sign<.17||v[3]<.003)return null;
  const s=Math.abs(v[0]),c=clamp(v[1],0,1),d=clamp(v[2],0,1),cs=Math.cos(yaw),sn=Math.sin(yaw),normal=hit.normal;
  // A clear dorsal/ventral material point presses into its own thickness;
  // a wall touch follows the actual inward surface normal, rotated to rig frame.
  const n=[normal[0]*cs-normal[2]*sn,normal[1],normal[0]*sn+normal[2]*cs],mag=Math.hypot(...n);
  if(!(mag>.5))return null;
  const dir=d>=.65?[0,-1,0]:d<=.35?[0,1,0]:n.map(x=>-x/mag);
  const l=sign<0?0:1,spanRadius=clamp(.066/geometry.span[l],.13,.24),chordRadius=clamp(.048/Math.max(.035,geometry.indentation.width(l,s)),.20,.36);
  return {side:sign,s,c,d,thickness:v[3],spanRadius,chordRadius,dir,strength:clamp(strength,0,1)};
}
export function createLeafPresses(length){
  let events=[];
  const valid=event=>event&&Number.isFinite(event.thickness)&&event.dir?.every(Number.isFinite)&&event.strength;
  const near=event=>events.find(e=>e.side===event.side&&Math.hypot((e.s-event.s)/e.spanRadius,(e.c-event.c)/e.chordRadius)<.35&&Math.abs(e.d-event.d)<.25);
  function reserve(event){if(events.length>=4){const i=events.findIndex(e=>!e.hold&&Math.abs(e.x)<.00005&&e.drive<.01);if(i<0)return null;events.splice(i,1);}const e={...event,drive:event.strength,x:0,v:0};events.push(e);return e;}
  return {hit(event){
    if(!valid(event))return false;
    const e=near(event);if(e){if(e.hold)return false;e.drive=Math.max(e.drive,event.strength);return true;}
    return !!reserve(event);
  },hold(event){
    if(!valid(event)||events.some(e=>e.hold))return null;
    const e=near(event)??reserve(event);if(!e)return null;
    const token=Object.freeze({});Object.assign(e,event,{hold:token,heldTime:0,drive:event.strength});return token;
  },release(token){
    if(!token)return false;const e=events.find(v=>v.hold===token);if(!e)return false;e.hold=null;e.drive=0;return true;
  },held(token){return !!token&&events.some(e=>e.hold===token);
  },step(dt){dt=clamp(dt,0,.05);const n=Math.max(1,Math.ceil(dt*240)),h=dt/n,f=2*Math.PI*(length<.55?3.4:2.5),z=.82;
    for(const e of events)for(let k=0;k<n;k++){
      if(e.hold){e.heldTime+=h;if(e.heldTime>=3){e.hold=null;e.drive=0;}}else e.drive*=Math.exp(-h/.18);
      const max=Math.min(.012,e.thickness*.16),target=max*e.drive;
      e.v+=(f*f*(target-e.x)-2*z*f*e.v)*h;e.x+=e.v*h;e.x=clamp(e.x,-max*.04,max);
    }
    events=events.filter(e=>e.hold||e.drive>.001||Math.abs(e.x)>.00001||Math.abs(e.v)>.0001);
    return events.map(e=>({side:e.side,s:e.s,c:e.c,d:e.d,spanRadius:e.spanRadius,chordRadius:e.chordRadius,depth:Math.round(e.x*1e5)/1e5,dir:e.dir}));
  },reset(){events=[];}};
}
export function indentationOffset(presses,m,axis){
  let x=0,y=0,z=0;if(!m||axis<.65)return [x,y,z];
  const [s,c,d,t]=m,side=s<0?-1:1,gate=ease((axis-.65)/.2)*ease((Math.abs(s)-.16)/.09);
  for(const e of presses??[]){
    if(e.side!==side)continue;
    const r=Math.hypot((Math.abs(s)-e.s)/e.spanRadius,(c-e.c)/e.chordRadius);
    const center=1-ease(r),ring=.12*ease((r-.65)/.27)*(1-ease((r-.95)/.40));
    const face=1-ease(Math.abs(d-e.d)/.62);
    const v=clamp(e.depth,-t*.04,t*.16)*(center-ring)*face*gate;
    x+=e.dir[0]*v;y+=e.dir[1]*v;z+=e.dir[2]*v;
  }
  return [x,y,z];
}
