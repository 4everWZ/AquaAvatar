// Deterministic secondary skirt-bone dynamics: existing measured rig chains only.
// This is a limited procedural secondary motion layer, not full cloth simulation.
const finite=x=>Number.isFinite(x)?x:0;
const clamp=(x,l,h)=>Math.max(l,Math.min(h,finite(x)));
const owners=new WeakMap();
const wrap=x=>Math.atan2(Math.sin(x),Math.cos(x));
const smooth=(v,x,t,dt)=>v+(x-v)*(-Math.expm1(-dt/t));
const vec=(m,i)=>[m[i][12],m[i][13],m[i][14]];
function descriptor(name){
  let m=/^J_Sec_([LR])_Skirt(Front|Back|Side)([12])_\d+$/.exec(name);
  if(m)return {form:'short',group:m[1]+m[2]+m[3],stage:Number(m[3]),section:m[2]};
  m=/^DS_skirt_(\d+)_0([1-4])$/.exec(name);
  if(m)return {form:'layered',group:'sector'+m[1]+':'+m[2],stage:Number(m[2])};
  m=/^DS_skirtFold_([LRC])_(Upper|Lower)[LR]?$/.exec(name);
  if(m)return {form:'layered',group:'fold'+m[1]+':'+m[2],stage:m[2]==='Upper'?1:3,section:'Front'};
  return null;
}
export function ownedClothProfile(profile,nodes){return profile&&owners.get(profile)===nodes?profile:null;}
export function createClothDynamics(nodes,rest,hips,bindQuaternions,samplePelvis){
  if(hips<0||!rest[hips])return {apply:p=>p,reset(){}};
  const hip=vec(rest,hips),groups=new Map();
  nodes.forEach((n,i)=>{
    const d=descriptor(n.name);
    // Pin the first segment at the waist; existing pose-driven front correction remains.
    if(!d||d.stage===1||n.parent<0)return;
    const p=vec(rest,i),parent=vec(rest,n.parent),x=p[0]-hip[0],z=p[2]-hip[2],radius=Math.hypot(x,z);
    if(radius<.015)return;
    const span=Math.max(.035,Math.hypot(...p.map((v,k)=>v-parent[k])));
    const lengthProxy=Math.max(span,Math.abs(p[1]-hip[1])*.45);
    const cap=Math.min(d.form==='short'?.075:.055,Math.atan2(d.form==='short'?.009:.014,span));
    // Empirical stiffness: length-scaled pendulum time, deliberately damped and low amplitude.
    const tau=1.4*Math.sqrt(lengthProxy/9.81)*(1+.14*(d.stage-2));
    let g=groups.get(d.group);
    if(!g){g={...d,rx:x/radius,rz:z/radius,radius,span,cap,omega:1/Math.max(.05,tau),members:[],p:[0,0],v:[0,0]};groups.set(d.group,g);}
    g.members.push({i,bind:bindQuaternions[i]});
  });
  let previous=null,cache=new WeakMap(),acc=[0,0,0],alpha=0;
  function reset(){previous=null;cache=new WeakMap();acc=[0,0,0];alpha=0;for(const g of groups.values()){g.p.fill(0);g.v.fill(0);}}
  return {reset,apply(pose,dt){
    if(cache.has(pose))return cache.get(pose);
    const now=samplePelvis(pose),yaw=finite(pose.rootYaw),seated=clamp(pose.activityPose?.seated,0,1);
    const tick=clamp(dt,0,.05);
    if(!now?.every(Number.isFinite)){reset();return pose;}
    if(!previous||!tick){previous={now:[...now],yaw,vel:[0,0,0],yawV:0};}
    else {
      const disp=now.map((v,k)=>v-previous.now[k]),yawDelta=wrap(yaw-previous.yaw);
      if(Math.hypot(...disp)>.16||Math.abs(yawDelta)>.30){reset();previous={now:[...now],yaw,vel:[0,0,0],yawV:0};}
      else {
        const vel=disp.map(v=>v/tick),yawV=yawDelta/tick;
        for(let k=0;k<3;k++)acc[k]=smooth(acc[k],clamp((vel[k]-previous.vel[k])/tick,-5,5),.075,tick);
        alpha=smooth(alpha,clamp((yawV-previous.yawV)/tick,-12,12),.085,tick);
        previous={now:[...now],yaw,vel,yawV};
      }
    }
    const c=Math.cos(yaw),s=Math.sin(yaw),ax=c*acc[0]-s*acc[2],az=s*acc[0]+c*acc[2];
    const speed=Math.hypot(...previous.vel.filter((_,k)=>k!==1));
    const profile=Object.create(null); const u=clamp((seated-.50)/.35,0,1),seatContactFade=1-u*u*(3-2*u);
    for(const g of groups.values()){
      const [rx,rz]=[g.rx,g.rz],motion=1-seated*.92;
      // Model-space radial/tangential directions from actual bind positions.
      const left=rx<0;
      const foot=pose.footContacts?.[left?'L':'R'];
      const step=foot&&!foot.planted&&speed>.035?Math.min(.5,Math.max(0,finite(pose['legSwing'+(left?'L':'R')]))):0;
      const radialAcceleration=-(ax*rx+az*rz)+Math.min(2,previous.yawV**2*g.radius);
      const tangentialAcceleration=-(ax*rz-az*rx)-alpha*g.radius;
      // Outward opening only: do not pull the open skirt toward the pelvis/caudal hole.
      // Existing front pose correction remains responsible for seat/leg clearance.
      const radial=clamp((radialAcceleration/9.81*.20+step*.045+Math.abs(acc[1])*.007)*motion,0,g.cap);
      const lateral=clamp(tangentialAcceleration/9.81*.12*motion,-g.cap*.45,g.cap*.45);
      const target=[radial,lateral],w=g.omega,zeta=.92;
      for(let i=0;i<2;i++){
        const vel=(g.v[i]+tick*w*w*(target[i]-g.p[i]))/(1+tick*2*zeta*w+tick*tick*w*w);
        g.v[i]=clamp(vel,-.8,.8);
        g.p[i]=clamp(g.p[i]+tick*g.v[i],i===0?0:-g.cap*.45,i===0?g.cap:g.cap*.45);
        if(Math.abs(g.p[i])<1e-5&&Math.abs(g.v[i])<1e-5&&Math.abs(target[i])<1e-5){g.p[i]=0;g.v[i]=0;}
      }
      // Group duplicates with coincident roots (Q embroidered hem and petticoat) share exact offsets.
      for(const m of g.members)profile[m.i]={radialAxis:[-rz,0,rx],tangentAxis:[rx,0,rz],angles:g.p.map(x=>x*seatContactFade),bind:m.bind};
    }
    owners.set(profile,nodes);
    const frame={...pose,clothKinematic:profile};cache.set(pose,frame);return frame;
  }};
}
