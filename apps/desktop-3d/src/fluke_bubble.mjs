import {MIN_DT} from '../../../packages/motion-engine/index.mjs';

// The desktop already owns one last-integrated RAF timestamp. Small callbacks
// can still draw/hit-test; only consume elapsed after the solver's minimum.
export function bodyStepElapsed(lastTime,time){
  const dt=(time-(lastTime??time-16))/1000;
  return Number.isFinite(dt)&&dt+1e-9>=MIN_DT?dt:0;
}

// One bubble in Aqua's local 3-D scene. Its trajectory is set
// once at release. Skin motion may catch it or miss it; screen overlap has no vote.
export function createFlukeBubble(){
  let phase='idle',ball=null,origin=null,travel=0,lived=0,burst=0,side=1;
  function clear(){phase='idle';ball=origin=null;travel=lived=burst=0;}
  function release(landmark,height){
    clear();
    if(landmark?.length!==3||!landmark.every(Number.isFinite)||!(height>0&&Number.isFinite(height)))return false;
    const radius=height*.02, center=[landmark[0]+side*radius*3.5,landmark[1]+radius*.1,landmark[2]];
    // A gentle throw toward the waterline: it does not keep aiming if the fluke moves.
    origin={center,velocity:[-side*radius*3.2,radius*.18,0],radius};ball={center:[...center],radius};side*=-1;
    phase='floating';return true;
  }
  function tick(dt,contact){
    if(phase==='idle'||!(dt>0&&Number.isFinite(dt)))return false;
    // Do not replay a throw after the window slept or was stalled.
    if(dt>.15){clear();return false;}
    if(phase==='burst'){
      burst+=dt;
      if(burst>=.19)clear();else ball={center:ball.center,radius:origin.radius*(1-burst/.19)**.65};
      return false;
    }
    lived+=dt;
    if(lived>=3.2){clear();return false;}
    // Limit distance between samples to < 1/4 radius at nominal velocity.
    const n=Math.max(1,Math.ceil(dt/.035));for(let i=0;i<n;i++){
      travel+=dt/n;const t=travel;
      const c=origin.center.map((v,k)=>v+origin.velocity[k]*t+(k===1?origin.radius*.08*t*t:0));ball={center:c,radius:origin.radius};
      if(contact(c,origin.radius)){phase='burst';return true;}
    }
    return false;
  }
  return {release,clear,tick,side:()=>side,view:()=>ball,phase:()=>phase};
}

// Simulate free play on the body's clock. Slow display frames get intermediate
// articulated poses, not a sphere sampled repeatedly against the final frozen mesh.
export function advanceFlukeScene(seconds,stepBody,bubble,contact,onHit=()=>{}){
  if(!(seconds>0&&Number.isFinite(seconds)))return;
  const phase=bubble.phase();
  if(phase==='idle')return stepBody(Math.min(.05,seconds));
  if(seconds>.15){bubble.clear();return stepBody(Math.min(.05,seconds));}
  if(phase==='burst'){const frame=stepBody(Math.min(.05,seconds));bubble.tick(seconds,()=>false);return frame;}
  const samples=Math.max(1,Math.min(18,Math.ceil(seconds*120-1e-9))),dt=seconds/samples;
  let frame;
  for(let i=0;i<samples;i++){
    frame=stepBody(dt);
    if(bubble.tick(dt,(center,radius)=>contact(frame,center,radius)))onHit(frame);
  }
  return frame;
}
