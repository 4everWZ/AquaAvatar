// Limit the existing swing pitch against the actual, skinned shoe. Ankle
// position, planned footfall, yaw, knees and planted feet stay with the gait.
import {packFloorSamples} from './caudal_kinematics.mjs';
import {soften} from './pose_math.mjs';

const shoeMaterial = /patent shoes|Shoes_01_CLOTH/i;
const SIDES = ['L','R'];
const axisOf = (nodes,root) => {
  const child = new Uint8Array(nodes.length);
  for (let i=0;i<nodes.length;i++) {
    let j=i;
    while (j>=0) { if(j===root){child[i]=1;break;} j=nodes[j].parent; }
  }
  return child;
};

// Some clothing primitives include the shoe, rolled sock and bands. Keep
// mixed shin/ankle weights so rotating one bone cannot move the other share.
export function calibrateSwingSoles(asset,legs) {
  const skin=asset.skins?.[0], ib=skin?.ibms??skin?.inverseBindMatrices, nodes=asset.nodes;
  if (asset.skins?.length!==1 || !ib || !Array.isArray(asset.meshes) || !legs?.L || !legs?.R) return null;
  const data={}, terms={L:[],R:[]}, keys={L:new Set(),R:new Set()};
  for(const side of SIDES){
    const ankle=legs[side].indexes[2], mask=axisOf(nodes,ankle);
    data[side]={ankle, mask, children:Array.from(mask.keys()).filter(i=>mask[i])};
  }
  for(const mesh of asset.meshes) for(const p of mesh.primitives) {
    if(!shoeMaterial.test(asset.materials?.[p.mat]?.name??''))continue;
    const pos=p.pos??p.positions, idx=p.idx??p.indices;
    if(!pos || !p.joints || !p.weights) return null;
    // An unaccounted position morph can invalidate the clearance estimate.
    if(p.targets?.some(t=>(t.posDelta??t.positionDeltas)?.some(v=>v!==0)))return null;
    const ids=idx?new Set(idx):Array.from({length:pos.length/3},(_,i)=>i);
    for(const i of ids){
      const x=pos[i*3],y=pos[i*3+1],z=pos[i*3+2], n=i*4;
      const sum=p.weights[n]+p.weights[n+1]+p.weights[n+2]+p.weights[n+3];
      if(!Number.isFinite(sum)||sum<=0)return null;
      const t=[], influenced={L:false,R:false};
      for(let k=0;k<4;k++){
        const w=p.weights[n+k]/sum, j=p.joints[n+k]; if(!w)continue;
        const bone=skin.joints[j],m=ib[j]; if(!m||!Number.isInteger(bone))return null;
        t.push([bone,(m[0]*x+m[4]*y+m[8]*z+m[12])*w,(m[1]*x+m[5]*y+m[9]*z+m[13])*w,
          (m[2]*x+m[6]*y+m[10]*z+m[14])*w,w]);
        for(const side of SIDES) if(data[side].mask[bone]) influenced[side]=true;
      }
      // Such a shoe would need a coupled two-ankle correction.
      if(influenced.L && influenced.R)return null;
      const side=influenced.L?'L':influenced.R?'R':null;
      if(!side)continue; // A zero ankle influence is exactly unchanged by this operation.
      const id=t.map(row=>row.join(',')).sort().join(';');
      if(!keys[side].has(id)){keys[side].add(id);terms[side].push(t);}
    }
  }
  if(SIDES.some(side=>!terms[side].length))return null;
  for(const side of SIDES){
    const packed=packFloorSamples(terms[side]);
    Object.assign(data[side],packed);
    data[side].coeff=new Float64Array(packed.length*3);
  }
  return {sides:data,ankleSpan:Math.abs(legs.R.positions[2][0]-legs.L.positions[2][0])};
}

function sourceLow(s,world){
  let low=Infinity;
  for(let i=0;i<s.length;i++){
    let y=0;
    for(let j=s.offsets[i];j<s.offsets[i+1];j++){
      const m=world[s.indices[j]], k=j*4, v=s.values;
      y+=m[1]*v[k]+m[5]*v[k+1]+m[9]*v[k+2]+m[13]*v[k+3];
    }
    low=Math.min(low,y);
  }
  return low;
}

// For a horizontal-axis rotation through angle a, each vertex has exact
// height A + B*cos(a) + C*sin(a). A retains the unrotated shin contribution.
function prepareHeights(s,world,ax,az){
  const pivot=world[s.ankle], px=pivot[12],py=pivot[13],pz=pivot[14];
  for(let i=0;i<s.length;i++){
    let A=0,B=0,C=0;
    for(let j=s.offsets[i];j<s.offsets[i+1];j++){
      const bone=s.indices[j],m=world[bone],k=j*4,v=s.values;
      const x=v[k], y=v[k+1], z=v[k+2],w=v[k+3];
      const Y=m[1]*x+m[5]*y+m[9]*z+m[13]*w;
      if(!s.mask[bone]){A+=Y;continue;}
      const X=m[0]*x+m[4]*y+m[8]*z+(m[12]-px)*w;
      const Z=m[2]*x+m[6]*y+m[10]*z+(m[14]-pz)*w;
      A+=py*w; B+=Y-py*w; C+=az*X-ax*Z;
    }
    s.coeff[i*3]=A;s.coeff[i*3+1]=B;s.coeff[i*3+2]=C;
  }
}
function safeHeight(coeff,angle,minimum){
  const c=Math.cos(angle),s=Math.sin(angle);
  for(let i=0;i<coeff.length;i+=3)
    if(!(coeff[i]+c*coeff[i+1]+s*coeff[i+2]>=minimum))return false;
  return true;
}
function rotatedAboutAnkle(m,pivot,ax,az,angle){
  const out=new Float32Array(m),c=Math.cos(angle),s=Math.sin(angle),d=1-c;
  for(let j=0;j<4;j++){
    const k=j*4,t=j===3, x=m[k]-(t?pivot[12]:0), y=m[k+1]-(t?pivot[13]:0), z=m[k+2]-(t?pivot[14]:0);
    const along=d*(ax*x+az*z);
    out[k]=c*x-s*az*y+ax*along+(t?pivot[12]:0);
    out[k+1]=c*y+s*(az*x-ax*z)+(t?pivot[13]:0);
    out[k+2]=c*z+s*ax*y+az*along+(t?pivot[14]:0);
  }
  return out;
}

export function limitSwingSolePitch(calibration,world,pose){
  const root=pose.rootPosition, feet=pose.footContacts;
  if(!calibration || pose.locomotion!=='ground' || !root || root.length!==3 ||
    !Number.isFinite(root[0]) || !Number.isFinite(root[1]) || !Number.isFinite(root[2]) || !Number.isFinite(pose.rootYaw) ||
    !feet || pose.tailSupport || pose.ownedForearmEgress || pose.ownedForearmSupport ||
    ['seated','read','eat','nap'].some(k=>(pose.activityPose?.[k]??0)>.001))return world;
  if(!SIDES.every(side=>{const f=feet[side];return f && typeof f.planted==='boolean' && Number.isFinite(f.x) && Number.isFinite(f.y) && Number.isFinite(f.z);}) || feet.L.planted===feet.R.planted)return world;
  const half=Number.isFinite(pose.footReferenceHalfWidth)&&pose.footReferenceHalfWidth>0?pose.footReferenceHalfWidth:.062;
  const scale=calibration.ankleSpan/(2*half);
  if(!(scale>0 && Number.isFinite(scale)))return world;
  const floor=-Math.max(0,root[1])*scale, tolerance=.00001*scale;
  const ax=Math.cos(pose.rootYaw),az=-Math.sin(pose.rootYaw);
  let result=world;
  for(const side of SIDES){
    const foot=feet[side],s=calibration.sides[side];
    if(foot.planted)continue;
    const swing=soften(pose['legSwing'+side]*.16,.12);
    if(Math.abs(swing)<1e-10 || !(sourceLow(s,world)<floor))continue;
    prepareHeights(s,world,ax,az);
    // If neutral pitch cannot clear the floor, this is not a pitch-only fix.
    if(!safeHeight(s.coeff,-swing,floor))continue;
    let good=0,bad=1;
    for(let n=0;n<15;n++){
      const k=(good+bad)*.5;
      if(safeHeight(s.coeff,(k-1)*swing,floor+tolerance))good=k;else bad=k;
    }
    if(result===world) result=world.slice();
    const pivot=world[s.ankle],angle=(good-1)*swing;
    for(const i of s.children)result[i]=rotatedAboutAnkle(world[i],pivot,ax,az,angle);
  }
  return result;
}
