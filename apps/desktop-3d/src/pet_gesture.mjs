// Ported from desktop-v2 at 20f3123: geometry.ts and petGesture.ts.
// Only the reference canvas dimensions change for the WebGL host.
export const corners = ['ne', 'nw', 'sw', 'se']

import {base,clampScale} from './desktop_layout_config.mjs';
export {base,clampScale};

// WebGL readPixels is bottom-up. This samples only the owned character canvas,
// not the native window, other applications, room/stage layers or the toolbar.
export function visibleInkBounds(rgba, width, height, threshold=6, origin="bottom-left") {
  if (!width || !height || rgba?.length !== width*height*4 || !["top-left","bottom-left"].includes(origin)) return null;
  let left=width, right=-1, bottom=height, top=-1;
  for(let y=0, i=3;y<height;y++) for(let x=0;x<width;x++,i+=4){
    if(rgba[i]<=threshold) continue;
    left=Math.min(left,x);right=Math.max(right,x);bottom=Math.min(bottom,y);top=Math.max(top,y);
  }
  if(right<left || top<bottom) return null;
  return { left:left/width, top:origin==="top-left"?bottom/height:(height-1-top)/height, right:(right+1)/width, bottom:origin==="top-left"?(top+1)/height:(height-bottom)/height };
}

// One frozen pose gives a stable editor rect. Margin includes the old 11px
// outline inset and corner grips. Minimum width leaves room for the existing controls.
// A compact frozen own-canvas alpha mask, never a desktop screenshot. Sample
// once on edit entry / resize / form switch, then lookup in O(1).
export function editorInkSnapshot(rgba,width,height,threshold=6,origin="bottom-left") {
  const bounds=visibleInkBounds(rgba,width,height,threshold,origin);
  if(!bounds)return null;
  const mask=new Uint8Array(width*height);
  for(let i=0;i<mask.length;i++)mask[i]=rgba[i*4+3]>threshold?1:0;
  return {...bounds, hit(point){
    if(!point || !Number.isFinite(point[0]) || !Number.isFinite(point[1]) ||
      point[0]<0 || point[0]>=1 || point[1]<0 || point[1]>=1)return false;
    const row=Math.floor(point[1]*height);
    return mask[(origin==="top-left"?row:height-1-row)*width+Math.floor(point[0]*width)]===1;
  }};
}

// Only the drawn straight segments of the rounded outline are interactive.
// Corner controls get their actual DOM hit; outside and inside whitespace pass.
export function editorLine(point,box,width,height,radius=17,slop=3) {
  if(!point||!box||!width||!height)return false;
  const x=point[0]*width-box.left, y=point[1]*height-box.top;
  const w=box.width,h=box.height;
  return (x>=radius&&x<=w-radius&&(Math.abs(y)<=slop||Math.abs(y-h)<=slop))||
    (y>=radius&&y<=h-radius&&(Math.abs(x)<=slop||Math.abs(x-w)<=slop));
}

export function editorRectangle(ink, width, height) {
  if (!ink || !width || !height) return null;
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  const fit=(lo,hi,size,min) => {
    const extent=Math.min(size,Math.max(min,(hi-lo)*size+44));
    const start=clamp((lo+hi)*size/2-extent/2,0,size-extent);
    return [start/size,(start+extent)/size];
  };
  const [left,right]=fit(ink.left,ink.right,width,Math.min(width,170));
  const [top,bottom]=fit(ink.top,ink.bottom,height,Math.min(height,104));
  return {left,right,top,bottom};
}
export function inEditorRectangle(point,rect) {
  return Boolean(point && rect && point[0]>=rect.left && point[0]<rect.right && point[1]>=rect.top && point[1]<rect.bottom);
}

// Use the original screen coordinates throughout a drag. The native window
// itself moves during a resize, so client coordinates would feed back into it.
export function handleScale(percent, dx, dy, corner, size = base) {
  const side = corner.endsWith('e') ? 1 : -1
  const vertical = corner.startsWith('n') ? -1 : 1
  const x = size.width / 2
  const y = size.height
  return clampScale(percent + 100 * (dx * side * x + dy * vertical * y) / (x * x + y * y))
}

export function relativePoint(x, y, rect) {
  if (rect.width <= 0 || rect.height <= 0) return null
  return { x: (x - rect.left) / rect.width, y: (y - rect.top) / rect.height }
}

export function gesture() {
  let start
  let dragging = false
  return {
    begin(x, y, id) { start = {x, y, id}; dragging = false },
    move(x, y, id) {
      if (!start || start.id !== id || dragging || Math.hypot(x - start.x, y - start.y) <= 8) return false
      dragging = true
      return true
    },
    cancel() { start = undefined; dragging = false },
    finish(id) {
      if (start?.id !== id) return false
      const click = !dragging
      start = undefined
      return click
    },
  }
}

// Deferred single-click accounting. The WebView's actual dblclick event is
// authoritative; no guessed coordinate/duration match opens a conversation.
// The configured platform interval only determines when an unmatched click settles.
export function tapArbiter({doubleClickMs,settle,reflect,open,discard=()=>{},valid=()=>true,
    now=()=>performance.now(),later=(f,ms)=>setTimeout(f,ms),clear=id=>clearTimeout(id)}){
  const interval=Math.max(100,Math.min(5000,Number(doubleClickMs)||500));
  const margin=40;
  let pending=[], held=false, timer=null;
  const same=(a,b)=>a?.canvas===b?.canvas&&a?.part===b?.part&&
    contactIdentity(a?.point?.detail)===contactIdentity(b?.point?.detail);
  function stop(){if(timer!==null)clear(timer);timer=null;}
  function prune(){const kept=[];for(const entry of pending){if(valid(entry))kept.push(entry);else discard(entry);}pending=kept;}
  function arm(){
    stop();if(held||!pending.length)return;
    timer=later(()=>{
      timer=null;const t=now(),due=pending.filter(e=>e.deadline<=t);
      pending=pending.filter(e=>e.deadline>t);
      for(const entry of due){if(valid(entry))settle(entry);else discard(entry);}
      arm();
    },Math.max(0,Math.min(...pending.map(e=>e.deadline))-now()));
  }
  function hold(item){
    prune();const last=pending.at(-1);
    held=Boolean(last&&same(last,item)&&now()-last.at<=interval+margin);
    arm();return held;
  }
  function release(){held=false;arm();}
  function tap(item){
    prune();if(!valid(item)){discard(item);held=false;arm();return;}
    const t=now(),prior=pending.at(-1);
    const pair=prior&&same(prior,item)&&(held||t-prior.at<=interval+margin);
    held=false;
    if(!pair)reflect(item);
    if(pair)prior.deadline=Math.max(prior.deadline,t+margin);
    pending.push({...item,at:t,deadline:t+interval+margin});
    arm();
  }
  function double(item){
    prune();const first=pending.at(-2),second=pending.at(-1);
    if(!first||!second||!same(first,second)||!same(second,item)||!valid(first)||!valid(second))return false;
    for(const entry of pending.splice(-2,2))discard(entry);held=false;arm();open();return true;
  }
  return {hold,release,tap,double,busy:()=>held||pending.length>0,cancel(){for(const entry of pending)discard(entry);pending=[];held=false;stop();}};
}

// A head rub is a short path inside the visible head with a genuine reversal.
// A directed path instead becomes a drag before it has any touch accounting.
// Local thresholds are derived from the actual on-screen head chord (DIP),
// independent of transparent HWND width. Locked head strokes remain available.
export function petGesture(pointer) {
  let start,last,edit,held,locked,head,stroke=false;
  let travel=0,axis=null,reversal=0,emitted=-Infinity,headSpan=64;
  const length=(a,b)=>Math.hypot(a.screenX-b.screenX,a.screenY-b.screenY);
  const matches=e=>!!start&&e.pointerId===start.pointerId;
  const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
  function clear(){pointer.cancel();start=last=undefined;held=false;stroke=false;}
  return {
    begin(e,editing,_width,options={}){
      start=last=e;edit=editing;held=false;locked=Boolean(options.locked);head=options.part==='head';
      travel=0;axis=null;reversal=0;emitted=-Infinity;stroke=false;
      headSpan=clamp(Number(options.headSpan)||64,20,240);
      pointer.begin(e.screenX,e.screenY,e.pointerId);
    },
    move(e,{headInside=true,headSpan:observed}={}){
      if(!matches(e))return;
      const first=pointer.move(e.screenX,e.screenY,e.pointerId);
      const delta={x:e.screenX-start.screenX,y:e.screenY-start.screenY};
      const d=length(e,start);
      if(edit){
        if(first)held=true;
        return held?{action:first?'hold':'move',delta}:undefined;
      }
      if(held)return {action:'move',delta};
      if(Number.isFinite(observed))headSpan=clamp(observed,20,240);
      if(!head){
        if(!locked&&d>16){held=true;return {action:'hold',delta};}
        last=e;return;
      }
      const segment=[e.screenX-last.screenX,e.screenY-last.screenY],step=Math.hypot(...segment);
      if(e.timeStamp-last.timeStamp>300&&!stroke){travel=0;axis=null;reversal=0;}
      last=e;
      const rub=clamp(headSpan*.18,10,28),drag=clamp(headSpan*.42,22,55),reverse=clamp(headSpan*.07,4,10);
      if(!headInside){
        // A transparent boundary cannot contribute travel or reverse direction.
        travel=0;axis=null;reversal=0;
        if(!stroke&&!locked&&d>drag){held=true;return {action:'hold',delta};}
        return;
      }
      if(step<1)return;
      travel+=step;
      if(!axis&&d>=Math.min(8,rub*.5))axis=[delta.x/d,delta.y/d];
      if(axis){
        const projection=segment[0]*axis[0]+segment[1]*axis[1];
        if(projection<-.35*step)reversal+=-projection;
        else if(projection>.35*step)reversal=0;
      }
      // Sticky classification: once a visible rub starts, a later move cannot
      // silently become both a drag and a pet. A directed unlocked drag emits no stroke.
      if(!stroke&&!locked&&d>drag&&reversal<reverse){held=true;return {action:'hold',delta};}
      if(travel>=rub&&(locked||reversal>=reverse||stroke)&&e.timeStamp-emitted>=180){
        stroke=true;travel=0;emitted=e.timeStamp;
        return {action:'stroke',delta};
      }
    },
    finish(e){
      if(!matches(e))return;
      pointer.move(e.screenX,e.screenY,e.pointerId);
      const tap=pointer.finish(e.pointerId),drop=held,pet=stroke;
      clear();
      if(drop)return 'drop';
      if(pet&&!edit)return 'stroke';
      if(tap&&!edit)return 'tap';
    },
    matches,cancel:clear,
  };
}

// The 45 ms cursor probe proves present skin ownership; a trusted mouse move
// separately proves the person moved. A stationary pointer cannot acquire a
// new episode just because Aqua or its window moved beneath it.
export function contactIdentity(detail) {
  return detail && ['head','body','tail'].includes(detail.broadPart) &&
    typeof detail.region==='string' && detail.region.length>0
    ? JSON.stringify([detail.broadPart,detail.region,detail.side??null]) : null;
}

export function passiveRubThreshold(headSpan,region){
  const span=Math.max(20,Math.min(240,Number(headSpan)||64));
  const small=['fin','foot','hand','leaf'].includes(region);
  return Math.max(small?5:6,Math.min(small?12:24,span*(small?.095:.14)));
}
export function passivePetGesture({hoverMs=1200,hoverCooldown=45000,rubCooldown=8000,
    sampleGap=225,rubGap=450,rubWindow=1500,continueEvery=760}={}) {
  let owner=null,lastAt=null,hover=null,sweep=null,bout=null,lastHover=-Infinity,lastRub=-Infinity;
  const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
  const reset=()=>{owner=null;lastAt=null;hover=null;sweep=null;bout=null;};
  function sample({at,canvas,position,detail,moved=false,headSpan=64}) {
    const key=contactIdentity(detail);
    if(!canvas||!key||!Number.isFinite(at)||!Array.isArray(position)||
       position.length!==2||!position.every(Number.isFinite)){reset();return null;}
    if(owner!==canvas||lastAt===null||at<lastAt||at-lastAt>sampleGap)reset();
    owner=canvas;lastAt=at;
    const span=Math.max(20,Math.min(240,Number(headSpan)||64));
    const slop=Math.max(5,Math.min(12,span*.045));
    if(hover&&(hover.key!==key||distance(hover.anchor,position)>slop))hover=null;
    if(!hover&&moved)hover={key,anchor:position.slice(),start:at,fired:false};
    // Reversals have to stay on one visible anatomical region/side. A swipe
    // across several pieces of the model is not three strokes on any of them.
    if(bout&&(bout.key!==key||at-bout.lastMotion>rubGap||at-bout.lastTurn>rubGap)){bout=null;sweep=null;}
    if(sweep&&(sweep.key!==key||at-sweep.lastMotion>rubGap||!bout&&at-sweep.start>rubWindow))sweep=null;
    // The previously confirmed point on this same skin is an anchor for the
    // first stroke. It is not input by itself. Dropping that anchor makes the
    // first turn depend on whether a 45 ms probe last saw the 30 or 1000 Hz point.
    if(!sweep&&!moved)sweep={key,start:at,lastMotion:at,origin:position.slice(),axis:null,extreme:0,direction:0,turns:0,hasMotion:false};
    if(moved){
      if(bout)bout.lastMotion=at;
      const threshold=passiveRubThreshold(span,detail.region);
      if(!sweep)sweep={key,start:at,lastMotion:at,origin:position.slice(),axis:null,extreme:0,direction:0,turns:0,hasMotion:true};
      else{
        if(!sweep.hasMotion){sweep.hasMotion=true;sweep.start=at;}
        const x=position[0]-sweep.origin[0],y=position[1]-sweep.origin[1],travel=Math.hypot(x,y);
        sweep.lastMotion=at;
        if(!sweep.axis&&travel>=threshold){
          sweep.axis=[x/travel,y/travel];sweep.direction=1;sweep.extreme=travel;
        }else if(sweep.axis){
          const p=x*sweep.axis[0]+y*sweep.axis[1],d=(p-sweep.extreme)*sweep.direction;
          if(d>0)sweep.extreme=p;
          else if(d<=-threshold){sweep.direction*=-1;sweep.extreme=p;sweep.turns++;if(bout)bout.lastTurn=at;}
        }
        if((bout?sweep.turns>=1:sweep.turns>=2)&&at-sweep.start>=110){
          const elapsed=at-sweep.start,tempo=Math.min(1,threshold*3/(elapsed*.001*span*4));
          hover=null;
          if(!bout&&at-lastRub>=rubCooldown){
            lastRub=at;bout={key,start:at,lastMotion:at,lastTurn:at,lastSent:at,count:0};sweep.turns=0;sweep.start=at;
            return {kind:'rub',dwellMs:elapsed,tempo,continuation:false};
          }
          if(bout&&bout.count<2&&at-bout.lastSent>=continueEvery){
            bout.lastSent=at;bout.count++;sweep.turns=0;sweep.start=at;
            return {kind:'rub',dwellMs:Math.min(2400,at-bout.start),tempo,continuation:true};
          }
          return null;
        }
      }
    }
    if(hover&&!hover.fired&&at-hover.start>=hoverMs){
      hover.fired=true;
      if(!bout&&at-lastHover>=hoverCooldown){lastHover=at;return {kind:'hover',dwellMs:at-hover.start};}
    }
    return null;
  }
  return {sample,reset};
}
