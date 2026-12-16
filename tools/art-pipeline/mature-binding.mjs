// Authored on the 510 x 656 portrait. The other six drawings supply targets
// for the cheek, iris, fringe and ear trajectories, never alternate frames.
const clamp=x=>Math.max(0,Math.min(1,x));
const smooth=(lo,hi,v)=>{const t=clamp((v-lo)/(hi-lo));return t*t*(3-2*t)};
const mix=(a,b,t)=>a+(b-a)*t;
export const rotationOrigin=[320,414];
export const axes={
  ParamAngleX:[-30,30,0], ParamAngleZ:[-25,25,0], ParamBodyAngleX:[-30,30,0],
  ParamEyeBallX:[-1,1,0], ParamEyeLOpen:[0,1,1],ParamEyeROpen:[0,1,1],
  ParamEyeSmile:[0,1,0], ParamMouthOpenY:[0,1,1],
  ParamHairFront:[-1,1,0],ParamHairBack:[-1,1,0],ParamAhoge:[-1,1,0],
};
const turn=[-30,-20,-10,0,10,20,30];
const yaw={ParamAngleX:turn}, swing=[-1,0,1];
export const shapes={
  Cascade:{ParamAngleX:[-30,0,30],ParamHairBack:swing,ParamAngleZ:[-25,0,25]},
  Shoulders:{ParamBodyAngleX:[-30,-15,0,15,30]},
  FinWest:yaw, FinEast:yaw, BehindWest:yaw, BehindEast:yaw,
  Cheeks:{...yaw,ParamEyeSmile:[0,1]},
  ...Object.fromEntries(['R','L'].flatMap(side=>{
    const eye={...yaw,['ParamEye'+side+'Open']:[0,.19,1],ParamEyeSmile:[0,1]};
    return [['White'+side,eye],['Lid'+side,eye],['Iris'+side,{...eye,ParamEyeBallX:swing}]];
  })),
  Mouth:{...yaw,ParamMouthOpenY:[0,.18,1],ParamEyeSmile:[0,1]},
  Fringe:{...yaw,ParamHairFront:swing},
  Ahoge:{...yaw,ParamAhoge:swing},
};

function project(x,y,yaw) {
  const t=Math.abs(yaw), dir=Math.sign(yaw);
  const radial=(x-255)*dir;
  const far=smooth(-22,136,radial);
  const jaw=smooth(365,413,y);
  const depth=smooth(177,286,y)*(1-.32*jaw);
  const travel=(79+depth*28)*t - (56*far+7+21*smooth(25,101,-radial))*t*t;
  const muzzle=8*smooth(300,331,y)*(1-smooth(333,367,y))*t*t;
  return [x+dir*(travel+muzzle-12*jaw*t), y-(7+6*depth)*t*t + (x-255)*yaw*.025];
}

function local(id,x,y,p) {
  const yaw=(p.ParamAngleX||0)/30, mag=Math.abs(yaw);
  if(id==='Shoulders') {
    const b=p.ParamBodyAngleX/30;
    // Collar follows the sternum, outside shoulder wraps away in perspective.
    const wrap=smooth(42,210,Math.abs(x-255));
    const weight=smooth(365,510,y);
    return [x+b*mix(15,42,weight)*(1-.67*wrap) - (x-255)*b*b*.072,
      y+(x-255)*b*.04*weight-2*b*b];
  }
  if(id==='Cascade') {
    const tip=smooth(224,596,y);
    const z=-p.ParamAngleZ*Math.PI/180*(1-smooth(180,482,y));
    return [255+(x-255)*Math.cos(z)-(y-374)*Math.sin(z) + yaw*14*(1-tip)+p.ParamHairBack*tip*23,
      374+(y-374)*Math.cos(z)+(x-255)*Math.sin(z)-mag*mag*6+(x-255)*.027*tip*p.ParamHairBack];
  }
  if(id.startsWith('Fin') || id.startsWith('Behind')) {
    const side=id.endsWith('East')?1:-1;
    const far=(side*yaw>0)?mag:0;
    const dx=side*125;
    const anchor=255+dx;
    return [anchor+yaw*(73-16*far)-dx*.14*mag*mag+(x-anchor)*(1-.53*far),
      y-12*mag*mag-side*(x-anchor)*far*.17];
  }
  if(id==='Ahoge'){
    const w=smooth(25,141,Math.hypot(x-267,y-81));
    return [x+yaw*69+(x-267)*(-.19*mag*mag)*w+w*p.ParamAhoge*37,
      y-4*mag*mag+w*p.ParamAhoge*25];
  }
  if(id==='Fringe') {
    const free=smooth(328,554,y);
    const crown=smooth(100,285,y);
    const edge=smooth(30,165,Math.abs(x-255));
    const far=smooth(10,164,Math.sign(yaw)*(x-255));
    const travel=mix(69,99,crown)*(1-edge*.26)-far*mag*43*crown;
    const weight=Math.max(free, .34*crown*(1-edge));
    const drift=1+.25*Math.sin((y-310)/78+Math.tanh((x-255)/65));
    return [x+yaw*travel*(1-.52*free)+p.ParamHairFront*29*weight*drift,
      y-(4+8*crown)*mag*mag + free*(x-255)*p.ParamHairFront*.032];
  }
  if(id==='Mouth') {
    const open=p.ParamMouthOpenY, smile=p.ParamEyeSmile;
    const cx=255+(x-255)*(.8+.2*open+.09*smile)*(1-.065*mag*mag);
    const cy=361+(y-361)*(.11+.89*open)*(1+.19*smile-.125*mag*mag)
      -2.5*smile*((x-255)/24)**2-2*smile;
    return project(cx,cy,yaw);
  }
  if(id.startsWith('Iris')) {
    const center=id==='IrisR'?205:306;
    const travel=1-.87*smooth(7,26,Math.abs(x-center));
    x+=p.ParamEyeBallX*6.75*travel;
  }
  if(/^(White|Iris|Lid)/.test(id)) {
    const open=p['ParamEye'+id.at(-1)+'Open'];
    const side=id.endsWith('R')?-1:1;
    const localX=(x-255)*side-51;
    y=298+(y-295)*(id.startsWith('Lid')?1:.11+.89*open)-3*open
      -p.ParamEyeSmile*(1.8+.069*localX);
    // Preserve the round iris on the near side as the cheek comes forward.
    const [u,v]=project(x,y,yaw);
    const near=Math.max(0,-side*yaw);
    return [u-.12*side*localX*near*near,v];
  }
  if(id==='Cheeks') {
    x+=p.ParamEyeSmile*3.6*Math.tanh((x-255)/25)*smooth(312,370,y);
  }
  return project(x,y,yaw);
}

const defaults=Object.fromEntries(Object.entries(axes).map(([id,range])=>[id,range[2]]));
export function point(id,x,y,key){
  const [u,v]=local(id,x-65,y-40,{...defaults,...key});
  return [u+65,v+40];
}

export function opacity(id,key) {
  if(id.startsWith('Fin'))return 1-smooth(0,16,key.ParamAngleX*(id==='FinEast'?1:-1));
  if(/^(White|Iris|Lid)/.test(id)) {
    const visible=key['ParamEye'+id.at(-1)+'Open']===0?0:1;
    return id.startsWith('Lid')?1-visible:visible;
  }
  return 1;
}

export function combinations(entries) {
  return Object.entries(entries).reduce((keys,[id,values])=>
    keys.flatMap(k=>values.map(v=>({...k,[id]:v}))),[{}]);
}

export function compile(meshes) {
  const poses={};
  if(Object.keys(shapes).some(id=>!meshes[id])) throw new Error('Missing registered art mesh');
  for(const [id,{points,triangles}] of Object.entries(meshes)) {
    poses[id]=combinations(shapes[id]).map(key=>({
      key, opacity:opacity(id,key),
      positions:points.map(([index,x,y])=>{
        const [u,v]=point(id,x,y,key);
        return [index,u-x,v-y];
      }),
    }));
    checkWinding(id,points,triangles,poses[id]);
  }
  return {axes,rotationOrigin,poses};
}

// Long thin hair triangles can invert even if all neighbouring tips
// travel in the intended direction. Reject those keys before authoring.
export function checkWinding(id,points,triangles,frames) {
  const area=([,a,b,c],p)=>
    (p[b][1]-p[a][1])*(p[c][2]-p[a][2])-(p[c][1]-p[a][1])*(p[b][2]-p[a][2]);
  const rest=triangles.map(t=>area(t,points));
  for(const {key,positions} of frames) {
    const posed=points.map(([i,x,y])=>[i,x+positions[i][1],y+positions[i][2]]);
    for(const [index,t] of triangles.entries()) {
      if(!(area(t,posed)*rest[index]>0)) {
        throw new Error(`Fold in ${id} triangle ${index} at ${JSON.stringify(key)}`);
      }
    }
  }
}
