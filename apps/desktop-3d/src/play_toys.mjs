// This layer paints two procedural toys in the pet's own transparent viewport.
// They stay in native workspace coordinates; a moving window reveals a different crop.
export function toyViewport(point, measured, span, size){
  if(![point,measured,span,size].every(a=>a?.length===2&&a.every(Number.isFinite))||size.some(v=>v<=0)||span.some(v=>v<0))return null;
  return [(.58+(point[0]-measured[0])*span[0])*size[0],(.78+(point[1]-measured[1])*span[1])*size[1]];
}
// One bounded look per native visit. Polling the same prop does not re-arm it;
// a receipt never owns the body, and a missed/expired observation cannot return.
export function createToyGlance({set,project,now=()=>performance.now()}) {
  let visit=null, until=0, held=false, spent=false;
  const release=()=>{if(held){held=false;set(null);}};
  const cancel=()=>{release();spent=true;};
  function update(key) {
    if(key===visit)return;
    release();visit=key;spent=false;until=key==null?0:now()+2200;
  }
  function advance(uv, root) {
    if(visit==null || spent)return;
    if(now()>=until || !uv || uv.some(x=>!Number.isFinite(x)||x<0||x>1)){cancel();return;}
    if(!held){
      const target=project(uv,root);
      if(!target){cancel();return;}
      held=true;set(target);
    }
  }
  return {update,advance,cancel,active:()=>held};
}

export function createToyLayer({invoke,measured,request,report}){
  const stage=document.createElement('div'),canvas=document.createElement('canvas');
  stage.className='toy-stage';stage.hidden=true;canvas.setAttribute('aria-hidden','true');canvas.width=canvas.height=1;stage.append(canvas);document.querySelector('canvas').after(stage);
  const menu=document.querySelector('[data-action=toys]'), buttons=new Map(),ctx=canvas.getContext('2d',{willReadFrequently:true});
  let round=null,rev=null,span=null,ticket=0,cache='';
  async function resize(){
    const token=++ticket;if(!round)return;
    try{const fresh=await invoke('toy_scale');if(token!==ticket||!round)return;span=fresh;cache='';paint();}
    catch(error){if(token===ticket){span=null;stage.hidden=true;report(error);}}
  }
  function clear(){
    if(!round)return;
    round=null;rev=null;span=null;ticket++;cache='';stage.hidden=true;canvas.width=canvas.height=1;
    window.removeEventListener('resize',resize);menu.textContent='放两颗玩具珠';
    for(const b of buttons.values())b.remove();buttons.clear();
  }
  function button(id){
    if(buttons.has(id))return buttons.get(id);
    const b=document.createElement('button');b.type='button';b.className='toy-bead';b.dataset.toy=id;
    b.setAttribute('aria-label',id==='pearl'?'拨一下珍珠':'拨一下珊瑚珠');b.title=b.getAttribute('aria-label');
    let down=null;b.onpointerdown=()=>{down=rev;};b.onpointercancel=()=>{down=null;};
    b.onclick=()=>{const seen=down??rev;down=null;if(seen===rev)request({kind:'nudge',id},seen).catch(report);};
    buttons.set(id,b);stage.append(b);return b;
  }
  function paint(){
    const origin=measured();if(!round||!span||!origin)return;
    const w=innerWidth,h=innerHeight,d=Math.min(2,devicePixelRatio||1);
    const placed=round.beads.map(b=>({id:b.id,xy:toyViewport(b.point,origin,span,[w,h])}));
    if(placed.some(b=>!b.xy))return;
    const key=[w,h,d,rev,...placed.flatMap(b=>b.xy.map(Math.round))].join('/');
    if(key===cache)return;cache=key;
    if(canvas.width!==Math.round(w*d)||canvas.height!==Math.round(h*d)){canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);}
    ctx.setTransform(d,0,0,d,0,0);ctx.clearRect(0,0,w,h);stage.hidden=false;
    for(const {id,xy:[x,y]} of placed){
      const b=button(id);b.style.left=x+'px';b.style.top=y+'px';
      b.hidden=x<0||y<0||x>w||y>h; if(b.hidden)continue;
      ctx.save();ctx.translate(x,y);if(id==='coral')ctx.rotate(-.35);
      const rx=id==='pearl'?8:10,ry=id==='pearl'?8:7;
      const fill=ctx.createRadialGradient(-3,-3,.7,0,0,12);
      fill.addColorStop(0,'#ffffff');fill.addColorStop(.4,id==='pearl'?'#b1f4fc':'#ffbf91');fill.addColorStop(1,id==='pearl'?'#2a86ad':'#d5655b');
      ctx.fillStyle=fill;ctx.beginPath();ctx.ellipse(0,0,rx,ry,0,0,Math.PI*2);ctx.fill();
      ctx.strokeStyle='#243b55';ctx.lineWidth=1;ctx.stroke();ctx.restore();
    }
  }
  function update(life){
    if(!life?.toys){clear();return;}
    const opening=!round;round=life.toys;rev=life.revision;menu.textContent='收起玩具';
    if(opening){window.addEventListener('resize',resize);resize();}else paint();
  }
  function target(){
    if(round?.phase!=='beside'||!span)return null;
    const bead=round.beads.find(b=>b.id===round.target),origin=measured();
    return bead&&origin?toyViewport(bead.point,origin,span,[1,1]):null;
  }
  return {update,clear,paint,target,active:()=>!!round};
}
