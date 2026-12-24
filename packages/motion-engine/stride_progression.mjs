// Private, CPU-only trial. All distances are model metres unless labelled logical.
// The current ground planner still owns landings/walking permissions. This trial borrows
// their chronology, rolls an actual shoe surface, and couples stance to pelvis/root.
const sides=['L','R'],pi=Math.PI,clamp=(x,l,h)=>Math.max(l,Math.min(h,x)),sat=x=>clamp(x,0,1);
const smooth=x=>{x=sat(x);return x*x*(3-2*x);};
const lerp=(a,b,x)=>a+(b-a)*x,omega=(dt,tau)=>-Math.expm1(-dt/tau);
export function makeRockerProfile(points,ankle,toe){
  const xx=toe[0]-ankle[0],zz=toe[2]-ankle[2],nn=Math.hypot(xx,zz);
  if(!(nn>.005)||points.length<50)return null;
  const dir=[xx/nn,zz/nn],ps=points.map(p=>[p[1]-ankle[1],(p[0]-ankle[0])*dir[0]+(p[2]-ankle[2])*dir[1]]);
  const floor=Math.min(...ps.map(x=>x[0])),sole=ps.filter(p=>p[0]<=floor+.033);
  const lo=Math.min(...sole.map(x=>x[1])),hi=Math.max(...sole.map(x=>x[1]));
  if(sole.length<20||!(hi-lo>.045&&hi-lo<.40))return null;
  const at=theta=>{let low=Infinity,p0;const s=Math.sin(theta),c=Math.cos(theta);
    for(const p of ps){const h=p[0]*c-p[1]*s;if(h<low){low=h;p0=p;}}
    return {id:ps.indexOf(p0),floor:low,rollingSpeed:-c*p0[0]+s*p0[1]};};
  // Integrate around the active convex-hull segment, not a fixed guessed toe tip.
  // The lowest actual material point stays on the floor as the rigid outsole rolls.
  const rad=pi/360,from=-44,to=68,table=[],central=at(0);let cur=0;
  for(let i=0;i<=to;i++){
    if(i)cur+=at(rad*(i-.5)).rollingSpeed*rad;
    const p=at(rad*i);table[i-from]=[floor-p.floor,cur,p.id];}
  cur=0;for(let i=-1;i>=from;i--){cur-=at(rad*(i+.5)).rollingSpeed*rad;
    const p=at(rad*i);table[i-from]=[floor-p.floor,cur,p.id];}
  return {dir,length:hi-lo,lowest:floor,neutral:central.id,from,to,rad,table};
}
export function sampleRockerProfile(p,a){const t=clamp(a/p.rad,p.from,p.to)-p.from,i=Math.floor(t),j=Math.min(p.table.length-1,i+1);
  return {pitch:a,up:lerp(p.table[i][0],p.table[j][0],t-i),ahead:lerp(p.table[i][1],p.table[j][1],t-i),dir:p.dir,active:i};}
export function createStrideProgression(cal,profiles,{coupleRoot=false}={}){
  if(!cal?.legs||!profiles?.L||!profiles?.R)return null;
  const st={L:{a:0},R:{a:0}},state={height:0,side:0,lean:0,flow:1,charge:0,dt:1/60};
  let gain=0,prevSpeed=0;
  function fore(frame,i){const f=frame.footContacts[i],leg=cal.legs[i],a=leg.ankle,h=leg.hip,p=cal.pivot,
    r=frame.rootPosition,y=frame.rootYaw,c=Math.cos(y),s=Math.sin(y),
    hx=p[0]+c*(h[0]-p[0])+s*(h[2]-p[1]),hz=p[1]-s*(h[0]-p[0])+c*(h[2]-p[1]),
    fx=a[0]+(f.x-r[0]-(i==='L'?-cal.half:cal.half))*cal.scale,
    fz=a[2]+(f.z-r[2])*cal.scale;
    return {z:(fx-hx)*s+(fz-hz)*c,x:(fx-hx)*c-(fz-hz)*s};}
  function before(frame,d,nav,dt){
    if(!frame?.footContacts||!frame.rootVelocity||!Number.isFinite(dt)||dt<=0){gain=0;return;}
    state.dt=dt;
    const walk=!!nav&&d?.phase==='travel'&&d.distance>.025&&frame.locomotion==='ground'&&(!frame.tailSupport);
    const v=Math.hypot(frame.rootVelocity[0],frame.rootVelocity[2])*cal.scale;
    const wanted=walk?smooth(v/(.20*Math.sqrt(cal.legs.L.length/.60))):0;
    gain=lerp(gain,wanted,omega(dt,walk?.095:.085));
    const support=sides.find(i=>frame.footContacts[i].planted&&!frame.footContacts[i==='L'?'R':'L'].planted);
    let mult=1;
    if(walk&&support){
      const L=cal.legs[support].length,dx=fore(frame,support).z;
      // Midstance is the higher, slower portion of the vault. The depth/stride
      // is scaled to this leg's measured range; never invent command speed.
      const mid=1-smooth(Math.abs(dx)/(L*.20));
      const deltaH=.016*L*mid;
      mult=Math.sqrt(1-Math.min(.30,(2*9.81*deltaH)/(v*v+2*9.81*L*.047)));
    }
    state.flow=lerp(state.flow,mult,omega(dt,.050));
    if(walk&&coupleRoot){nav.rootVelX*=state.flow;nav.rootVelZ*=state.flow;}
  }
  function after(frame,dt){
    if(!(dt>0&&dt<.12)||!frame.footContacts||frame.locomotion!=='ground'||(frame.activityPose?.seated??0)>.01){
      gain=0;state.height=state.side=state.lean=0;st.L.a=st.R.a=0;return frame;}
    const f=frame.footContacts,support=sides.find(i=>f[i].planted&&!f[i==='L'?'R':'L'].planted);
    const goal={},vs=Math.hypot(frame.rootVelocity[0],frame.rootVelocity[2])*cal.scale;
    let dtgt=0,lat=0;const base=cal.legs.L.length;
    if(support){
      const leg=cal.legs[support].length,q=fore(frame,support),r=profiles[support].length;
      // Loading response after heel arrival, rise over support, lower towards
      // toe release. This height follows actual hip-to-stance displacement.
      const reference=Math.max(r*.58,leg*.14),abs=sat(Math.abs(q.z)/reference);
      const sag=leg-Math.sqrt(Math.max(.60*leg*leg,leg*leg-Math.min(Math.abs(q.z),.30*leg)**2));
      dtgt=-clamp(sag+(q.z>0?.018:.009)*leg*smooth(abs),0,.045*leg);
      const stanceCentre=(support==='L'?-1:1)*.33*cal.half*cal.scale;
      lat=stanceCentre*(1-.25*abs);
    }else if(gain>.03)dtgt=-.022*base;
    const accel=(vs-prevSpeed)/Math.max(.001,dt);prevSpeed=vs;
    const tau=dtgt<state.height?.045:.073;state.height=lerp(state.height,dtgt*gain,omega(dt,tau));
    state.side=lerp(state.side,lat*gain,omega(dt,.10));
    state.lean=lerp(state.lean,clamp(accel/9.81*1.6+.095*vs,-.14,.14)*gain,omega(dt,.105));
    for(const i of sides){
      const leg=cal.legs[i].length,shoe=profiles[i],q=fore(frame,i),foot=f[i];
      const s=st[i],r=Math.max(shoe.length,leg*.16),swingSpeed=s.prevY==null?0:(foot.y-s.prevY)/dt;
      s.prevY=foot.y;
      let angle;
      if(foot.planted){
        // A low front heel precedes a flat foot; the trailing heel rises over
        // the real forefoot. No rotating in place just because the clock advanced.
        const behind=smooth((-q.z-.01*leg)/(r*.78)),ahead=smooth((q.z-.009*leg)/(r*.83));
        angle=.47*behind-.19*ahead;
      }else{
        const targetFront=smooth((q.z/leg+.10)/.26);
        angle=lerp(.28,-.17,targetFront);
        if(swingSpeed<0&&targetFront>.35)angle=Math.min(angle,-.105);
      }
      s.a=lerp(s.a,angle*gain,omega(dt,foot.planted?.045:.062));goal[i]=sampleRockerProfile(shoe,s.a);
    }
    if(gain<.0002&&Math.max(Math.abs(st.L.a),Math.abs(st.R.a),Math.abs(state.height),Math.abs(state.lean))<.00025)return frame;
    return {...frame,spinePitch:frame.spinePitch+state.lean*.44,chestPitch:frame.chestPitch+state.lean*.46,
      headPitch:frame.headPitch-state.lean*.65,strideProgression:{feet:goal,pelvisY:state.height,lateral:state.side,flow:state.flow,support,gain}};
  }
  return {before,after};
}
