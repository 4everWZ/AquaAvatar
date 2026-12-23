// Private measured candidate: only complete quiet frames use a paired 60Hz step / 30Hz draw.
const INTERVAL=1000/30,WAIT=2000,BOOST=800;
export function createIdleCadence(){
 let quietSince=null,last=null,next=null,boostUntil=-Infinity,reduced=false;
 let stats;const clearStats=()=>({largeGaps:0,notQuiet:0,expressiveFrames:0,boosted:0,wakes:0,paired:0,longestQuietMs:0,largestGapMs:0});stats=clearStats();
 function reset(){quietSince=last=next=null;boostUntil=-Infinity;reduced=false;stats=clearStats();}
 function wake(t){stats.wakes++;if(Number.isFinite(t))boostUntil=Math.max(boostUntil,t+BOOST);quietSince=next=null;reduced=false;}
 function tick(t,quiet,expressing=false){
  if(!Number.isFinite(t)){reset();return 'normal';}
  const delta=last===null?0:t-last;
  if(last!==null&&(delta<0||delta>INTERVAL+2)){stats.largeGaps++;stats.largestGapMs=Math.max(stats.largestGapMs,delta);quietSince=next=null;reduced=false;}
  last=t;
  if(!quiet||t<boostUntil){if(!quiet)stats.notQuiet++;if(t<boostUntil)stats.boosted++;quietSince=next=null;reduced=false;return 'normal';}
  quietSince??=t;stats.longestQuietMs=Math.max(stats.longestQuietMs,t-quietSince);
  // A natural blink or mouth movement draws at full speed. It does not reset the owner's inactivity clock.
  if(expressing){stats.expressiveFrames++;next=null;reduced=false;return 'normal';}
  if(t-quietSince<WAIT)return 'normal';
  if(!reduced){reduced=true;next=t+Math.max(0,INTERVAL-delta);return 'skip';}
  if(t+1e-6<next)return 'skip';
  // At most two simulation steps in an output. No catch-up burst after a stall.
  next+=INTERVAL;if(next<=t)next=t+INTERVAL;
  stats.paired++;return 'paired';
 }
 return {tick,wake,reset,diagnostics:()=>({...stats}),get reduced(){return reduced;}};
}
