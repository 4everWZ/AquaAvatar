// Screen-space contact protocol. Inputs are in the same physical-pixel coordinate system.
// The adapter owns authorization; the local lease discards stale/revoked/moving geometry.
export function createSoleSupport(){
  let lease=null,rect=null,last=null,quietSince=null,touchSince=null,held=null,blockedGrant=null;
  const clear=()=>{lease=rect=last=quietSince=touchSince=held=null;};
  function sample({now,stamp,grant,edge,feet,scale=1,interrupted=false}){
    const result=(phase,values={})=>({phase,...values});
    if(interrupted||!grant){blockedGrant=grant??lease??blockedGrant;clear();return result('released');}
    if(grant===blockedGrant){clear();return result('released');}
    if(!Array.isArray(edge)||edge.length!==3||!edge.every(Number.isFinite)||edge[2]<=0||!Number.isFinite(now)||!Number.isFinite(stamp)||stamp>now||now-stamp>250||!Number.isFinite(scale)||scale<=0){clear();return result('released');}
    if(!feet||!['L','R'].every(s=>feet[s]?.length===2 && feet[s].every(Number.isFinite))){clear();return result('released');}
    // Duplicate timestamps cannot advance contact or stationary dwell. A sampling gap ends the lease's pose evidence.
    if(grant!==lease||last===null||stamp<last||stamp-last>250||!rect||edge.some((v,i)=>v!==rect[i])){
      clear();lease=grant;rect=[...edge];last=quietSince=stamp;return result('settling');
    }
    last=stamp;
    if(stamp-quietSince<500)return result('settling');
    const [left,top,width]=edge;
    const valid=Object.entries(feet).filter(([,p])=>p[0]>=left+5*scale&&p[0]<=left+width-5*scale)
      .sort((a,b)=>b[1][1]-a[1][1]); // lowest visible sole with horizontal support
    if(!valid.length){held=touchSince=null;return result('unsupported');}
    const [side,pt]=valid[0],gap=(top-pt[1])/scale;
    if(gap<-.8||gap>10 || held!==null&&side!==held){held=touchSince=null;return result('unsupported');}
    if(gap>.8){
      held=touchSince=null;
      return result('lower',{by:Math.max(1,Math.min(Math.floor(4*scale),Math.round(gap*scale))),side,gap});
    }
    if(held!==side){touchSince=stamp;held=side;}
    if(stamp-touchSince<120)return result('contact-pending',{side,gap});
    return result('standing',{side,gap});
  }
  return {sample,release:clear};
}
