import { panel,panels } from './face-guides.mjs';
import { headGuides } from './head-guides.mjs';
import { shoulderGuides } from './shoulder-guides.mjs';
import { register,constrain,checkWinding } from './landmark-warp.mjs';

export const rotationOrigin=[320,425];
export const axes={
  ParamAngleX:[-30,30,0], ParamAngleZ:[-25,25,0], ParamBodyAngleX:[-30,30,0],
  ParamEyeBallX:[-1,1,0], ParamEyeLOpen:[0,1,1],ParamEyeROpen:[0,1,1],
  ParamEyeSmile:[0,1,0], ParamMouthOpenY:[0,1,1],
  ParamHairFront:[-1,1,0],ParamHairBack:[-1,1,0],ParamAhoge:[-1,1,0],
};
const views=panels.map((_,i)=>panel(i));
const turn=views.map(v=>v.yaw);
const swing=[-1,0,1];
const mix=(u,v,t)=>u+(v-u)*t;
const smooth=(a,b,x)=>{
  const t=Math.min(1,Math.max(0,(x-a)/(b-a)));
  return t*t*(3-2*t);
};
const socket=(view,side)=>view.eyes.find(e=>e.side===side);
const lookup = (v,side) => {
  const e=socket(v,side);
  if(e)return e;
  // Disappearing far eye ends on the bangs at the nose bridge.
  const cx=v.nose[0]+(side==='R'?4:-4);
  return {cx,cy:281,min:269,max:294,lo:cx-7,hi:cx+7,travel:.3};
};

function landmarks(part,v) {
  const head=headGuides[v.id];
  if(part==='Locks')return [...head,[v.curl,69]];
  if(part==='Rear')return [10,11,28,36,44,48].map(i=>head[i]).concat([
    [250,105],[250,400],[250,575],[v.curl,92],
    [(head[10][0]+250)/2,125],[(head[11][0]+250)/2,125],
  ]);
  if(part==='Torso')return shoulderGuides[v.id];
  const [x,y,w,h]=v.mouth;
  const jaw=v.jaw.toSorted((a,b)=>a[0]-b[0]);
  const chin=jaw.reduce((a,b)=>a[1]>b[1]?a:b);
  return [
    [x+w/2,y+h/2],v.nose,chin,jaw[0],jaw.at(-1),
    ...['R','L'].flatMap(side=>{
      const e=lookup(v,side);
      return [[e.lo,e.cy],[e.hi,e.cy],[e.cx,e.min-15],[e.cx,e.max]];
    }),head[12],head[13],head[14],
  ];
}

const fields=new Map();
function shift(part,a,b,x,y){
  if(a===b)return [0,0];
  const key=part+a.id+b.id;
  if(!fields.has(key)){
    fields.set(key,register(landmarks(part,a),landmarks(part,b),
      {Skin:.08,Torso:.11,Locks:.19,Rear:1}[part]));
  }
  return fields.get(key)(x,y);
}

// Each drawing only covers its two neighbours. Transfer its geometry
// towards the adjacent drawing before revealing the newly painted surfaces.
function localKeys(i,id) {
  const yaw=turn[i];
  // Cubism adds range endpoints for sparse parameter tables. Bind these
  // explicitly so an off-axis plate cannot reappear on the opposite side.
  const values=new Set([yaw,-30,0,30]);
  for(const delta of [-10,10]){
    const next=yaw+delta;
    if(Math.abs(next)>30)continue;
    values.add(next);
    const entering=Math.abs(yaw)>Math.abs(next);
    const mid=id.startsWith('Skin')?.52:id.startsWith('Eye')?.54:id.startsWith('Torso')?.49:.58;
    const width=id.startsWith('Rear')?.32:.19;
    if(entering){
      values.add(yaw+(1-mid+width)*delta);
      values.add(yaw+(1-mid-width)*delta);
    }else if(id.startsWith('Eye')&&!socket(views[i+delta/10],id[3])){
      values.add(yaw+.27*delta);
      values.add(yaw+.56*delta);
    }else values.add(yaw+mid*delta);
  }
  return [...values].sort((a,b)=>a-b);
}

function specs(id) {
  if(id==='Ahoge3')return {ParamAngleX:turn,ParamAhoge:swing};
  if(id.startsWith('Lid'))return {ParamAngleX:turn,['ParamEye'+id[3]+'Open']:[0,.2,1]};
  const local=localKeys(+id.at(-1),id);
  const yaw={ParamAngleX:local};
  if(id.startsWith('Eye'))return {...yaw,['ParamEye'+id[3]+'Open']:[0,.2,1],ParamEyeBallX:swing};
  if(id.startsWith('Mouth'))return {...yaw,ParamMouthOpenY:[0,1],ParamEyeSmile:[0,1]};
  if(id.startsWith('Locks'))return {...yaw,ParamHairFront:swing};
  if(id.startsWith('Rear'))return {...yaw,ParamHairBack:swing,ParamAngleZ:[-25,0,25]};
  if(id.startsWith('Torso'))return {ParamBodyAngleX:local};
  return yaw;
}

export function opacity(id,key) {
  if(id==='Ahoge3')return 1;
  if(id.startsWith('Lid')){
    const visible=socket(views[Math.round(key.ParamAngleX/10)+3],id[3]);
    return visible&&key['ParamEye'+id[3]+'Open']===0?1:0;
  }
  const i=+id.at(-1);
  const yaw=key.ParamAngleX??key.ParamBodyAngleX;
  const distance=Math.abs(yaw-turn[i]);
  if(distance>9.9)return 0;
  if(id.startsWith('Eye')&&key['ParamEye'+id[3]+'Open']===0)return 0;
  if(id.startsWith('Eye')&&Math.abs(yaw)>25&&!socket(views[yaw<0?0:6],id[3]))return 0;
  if(distance===0)return 1;
  return Math.abs(yaw)>Math.abs(turn[i])||distance<5?1:0;
}

export function warp(id,key,X,Y) {
  const angle=key.ParamAngleX??key.ParamBodyAngleX;
  const global=id==='Ahoge3'||id.startsWith('Lid');
  const i=global?3:+id.at(-1);
  const a=views[i];
  const distance=angle-a.yaw;
  if(!global && Math.abs(distance)>10)return [X,Y];
  const b=views[global?Math.round(angle/10)+3:i+Math.sign(distance)];
  const t=global?1:Math.abs(distance)/10;
  const x=X-70,y=Y-a.top;
  const top=mix(a.top,b.top,t);
  const part=id.slice(0,-1);
  if(part==='Ahoge'){
    const free=smooth(18,134,Math.hypot(x-a.curl,y-71));
    const squeeze=1-.19*Math.abs(angle/30);
    return [70+b.curl+(x-a.curl)*squeeze+key.ParamAhoge*free*40,
      top+y+free*(5*Math.abs(angle/30)+key.ParamAhoge*26)];
  }
  if(id.startsWith('Eye')||id.startsWith('Lid')){
    const side=id[3],from=lookup(a,side),to=lookup(b,side);
    const cx=mix(from.cx,to.cx,t),cy=mix(from.cy,to.cy,t);
    const open=key['ParamEye'+side+'Open'];
    const lx=x-from.cx;
    const width=e=>lx>0?e.hi-e.cx:e.cx-e.lo;
    const ratio=mix(1,width(to)/width(from),t);
    const pupil=1-.94*smooth(.32,1,Math.abs(lx)/width(from));
    const gaze=(key.ParamEyeBallX||0)*mix(from.travel,to.travel,t)*pupil*(.38+.62*open);
    const height=mix(1,(to.max-to.min)/(from.max-from.min),t);
    const span=id.startsWith('Lid')?1:.12+open*.88;
    return [70+cx+lx*ratio+gaze,top+cy+(y-from.cy)*height*span+2*(1-open)];
  }
  if(part==='Mouth'){
    const [x1,y1,w,h]=a.mouth;
    const [tx,ty,tw,th]=b.mouth;
    const u=(x-x1)/w-.5,v=(y-y1)/h-.32;
    const open=key.ParamMouthOpenY,smile=key.ParamEyeSmile;
    return [70+mix(x1+w/2,tx+tw/2,t)+mix(w,tw,t)*u*(.8+.2*open+.055*smile),
      top+mix(y1+h*.32,ty+th*.32,t)+v*mix(h,th,t)*(.105+.895*open)*(1+.12*smile)-smile*(1.5+6*u*u)];
  }
  const [dx,dy]=shift(part,a,b,x,y);
  let u=x+t*dx,v=y+t*dy;
  if(part==='Rear'){
    const tip=smooth(258,564,y);
    // From crown to nape the hair follows the very same neck pivot as the
    // face. Blend out this rotation down the lengths, preserving the hem.
    const angle=-key.ParamAngleZ*Math.PI/180*(1-smooth(237,510,y));
    const dx=u+70-rotationOrigin[0],dy=v+top-rotationOrigin[1];
    u+=dx*(Math.cos(angle)-1)-dy*Math.sin(angle);
    v+=dy*(Math.cos(angle)-1)+dx*Math.sin(angle);
    u+=key.ParamHairBack*tip*26;
    v+=key.ParamHairBack*tip*(x-250)*.038;
  }
  if(part==='Locks'){
    const tip=smooth(325,530,y);
    const fringe=smooth(164,292,y)*(1-smooth(35,125,Math.abs(x-headGuides[a.id][12][0])));
    const drift=1+.28*Math.sin((y-310)/78+Math.tanh((x-250)/65));
    u+=key.ParamHairFront*27*Math.max(tip,fringe*.23)*drift;
    v+=key.ParamHairFront*tip*(x-250)*.04;
  }
  return [u+70,v+top];
}

function combinations(axes) {
  return Object.entries(axes).reduce((keys,[id,values])=>
    keys.flatMap(k=>values.map(v=>({...k,[id]:v}))),[{}]);
}

export function compile(meshes) {
  const poses={};
  for(const [id,{points,triangles}] of Object.entries(meshes)){
    const keys=specs(id);
    poses[id]=combinations(keys).map(key=>{
      const posed=points.map(([index,x,y])=>[index,...warp(id,key,x,y)]);
      constrain(points,triangles,posed);
      const positions=points.map(([index,x,y])=>[index,posed[index][1]-x,posed[index][2]-y]);
      return {key,opacity:opacity(id,key),positions};
    });
    checkWinding(id,points,triangles,poses[id]);
  }
  const head=Object.keys(meshes).filter(id=>!id.startsWith('Torso')&&!id.startsWith('Rear'));
  return {axes,rotationOrigin,poses,head};
}
