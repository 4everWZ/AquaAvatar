// A separate, bounded read-only exit witness. Never a new lean target or a collision result.
export function createOwnedBubbleClearance({invoke,now=()=>performance.now()}){
  let current=null,pending=null;
  const unknown=()=>({state:'unknown',validUntil:0});
  function start(lease){
    if(current||!Number.isSafeInteger(lease?.attempt)||lease.attempt<1||!Number.isSafeInteger(lease.session)||lease.session<1)return false;
    current={attempt:lease.attempt,session:lease.session};return true;
  }
  async function sample(){
    const token=current;if(!token||pending)return unknown();const sent=now();pending=token;
    try{
      const result=await invoke('bubble_edge_control',{req:{op:'sample_clearance',attempt:token.attempt}}),v=result?.clearance;
      if(current!==token||v?.attempt!==token.attempt||v?.session!==token.session||!Number.isFinite(v.validForMs)||v.validForMs<=0||v.validForMs>250||now()>=sent+v.validForMs)return unknown();
      const freshness={attempt:token.attempt,session:token.session,stamp:sent,validForMs:v.validForMs,validUntil:sent+v.validForMs};
      if(v.state==='absent')return {state:'absent',...freshness};
      if(v.state!=='present'||!Array.isArray(v.topDip)||v.topDip.length!==3||!v.topDip.every(Number.isFinite)||v.topDip[1]<=v.topDip[0]||!Array.isArray(v.ownerDip)||v.ownerDip.length!==2||!v.ownerDip.every(x=>Number.isFinite(x)&&x>0)||!Number.isFinite(v.dpi)||v.dpi<=0)return unknown();
      return {state:'present',topDip:[...v.topDip],ownerDip:[...v.ownerDip],dpi:v.dpi,...freshness};
    }catch{return unknown();}finally{if(pending===token)pending=null;}
  }
  async function end(){const token=current;current=null;if(token){try{await invoke('bubble_edge_control',{req:{op:'end_clearance',attempt:token.attempt}});}catch{}}}
  return {start,sample,end};
}
