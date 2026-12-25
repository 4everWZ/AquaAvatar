// A bounded tactile input to the existing continuous ear/tail controllers.
// Attacks and releases smooth independently of the render rate. No body action,
// animation clip, timer, speech turn or model request is scheduled here.
export function createTouchResponse(){
  const drive=[0,0],position=[0,0];let side=null,personOwned=false;
  function clear(){drive.fill(0);position.fill(0);side=null;personOwned=false;}
  function accept(kind,options={}){
    if(!['pet','tail','poke'].includes(kind))return false;
    const attention=options?.attentionOnly===true;if(attention&&options.side!=null&&!['L','R'].includes(options.side))return false;side=attention||options?.region?(options.side??null):null;
    personOwned=true;
    const region=options.region;
    const tail=!attention&&kind==='tail'?(region==='leaf'?.24:1):0;
    const ear=region==='fin'?-.96:region==='face'?-.38:region==='foot'||region==='leg'?-.08:
      kind==='pet'?.80:kind==='tail'?-.45:-.32;
    // The most recent ear stimulus may change sign while current deflection is continuous.
    if(tail)drive[0]=tail;
    drive[1]=ear;
    return true;
  }
  function step(dt){
    for(let i=0;i<2;i++){
      const a=Math.exp(-dt/.30),b=Math.exp(-dt/.075),d=drive[i];
      position[i]=position[i]*b+d*(a-b)/(.075*(1/.075-1/.30));
      drive[i]*=a;
      if(Math.abs(position[i])<.0005&&Math.abs(drive[i])<.0005)position[i]=drive[i]=0;
    }
    return position;
  }
  // A toy may recruit the old physical pulse, but cannot replace a human stimulus.
  function playPop(){
    if(personOwned&&(drive.some(Boolean)||position.some(Boolean)))return false;
    personOwned=false;side=null;drive[0]=1;drive[1]=-.45;
    return true;
  }
  return {clear,accept,playPop,step,side:()=>side};
}
