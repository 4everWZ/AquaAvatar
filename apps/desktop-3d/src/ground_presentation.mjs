// One proposed ground pose may wait for exactly one existing native write.
// The caller continues to render its last acknowledged pose. No queue, time
// source, native API, or independent root integration lives here.
export function createGroundPresentation(){
  let pending=null;
  function stage(pose,revision,receipt){
    if(pending)throw Error('ground presentation already owns a pending pose');
    const tx={pose,revision,ready:receipt===undefined,accepted:receipt===undefined};
    pending=tx;
    if(receipt!==undefined)Promise.resolve(receipt).then(value=>{
      if(pending!==tx)return;
      tx.ready=true;tx.accepted=value?.accepted===true&&value.stale!==true;
      tx.receipt=value;
    },()=>{if(pending===tx){tx.ready=true;tx.accepted=false;}});
  }
  function take(revision){
    if(!pending?.ready)return null;
    const tx=pending;pending=null;
    return tx.accepted&&tx.revision===revision?{accepted:true,pose:tx.pose,receipt:tx.receipt}: {accepted:false,receipt:tx.receipt};
  }
  return {stage,take,busy:()=>!!pending,reset:()=>{pending=null;}};
}
// Actual elapsed only; after a slow acknowledgement never replay a backlog.
// At most two solver substeps per RAF; no invented movement at small deltas.
export function groundPresentationDts(seconds,min=1/240){
  const dt=Math.min(1/30,seconds);
  if(!Number.isFinite(dt)||dt+1e-9<min)return [];
  const n=Math.ceil(dt/(1/60)-1e-9);
  return Array.from({length:n},()=>dt/n);
}
