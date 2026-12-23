// Ported from desktop-v2 at 20f3123: geometry.ts and petGesture.ts.
// Only the reference canvas dimensions change for the WebGL host.
export const corners = ['ne', 'nw', 'sw', 'se']

export const base = { width: 640, height: 520 }
export const clampScale = (percent) => Math.max(40, Math.min(220, percent))

// WebGL readPixels is bottom-up. This samples only the owned character canvas,
// not the native window, other applications, room/stage layers or the toolbar.
export function visibleInkBounds(rgba, width, height, threshold=6) {
  if (!width || !height || rgba?.length !== width*height*4) return null;
  let left=width, right=-1, bottom=height, top=-1;
  for(let y=0, i=3;y<height;y++) for(let x=0;x<width;x++,i+=4){
    if(rgba[i]<=threshold) continue;
    left=Math.min(left,x);right=Math.max(right,x);bottom=Math.min(bottom,y);top=Math.max(top,y);
  }
  if(right<left || top<bottom) return null;
  return { left:left/width, top:(height-1-top)/height, right:(right+1)/width, bottom:(height-bottom)/height };
}

// One frozen pose gives a stable editor rect. Margin includes the old 11px
// outline inset and corner grips. Minimum width leaves room for the existing controls.
// A compact frozen own-canvas alpha mask, never a desktop screenshot. Sample
// once on edit entry / resize / form switch, then lookup in O(1).
export function editorInkSnapshot(rgba,width,height,threshold=6) {
  const bounds=visibleInkBounds(rgba,width,height,threshold);
  if(!bounds)return null;
  const mask=new Uint8Array(width*height);
  for(let i=0;i<mask.length;i++)mask[i]=rgba[i*4+3]>threshold?1:0;
  return {...bounds, hit(point){
    if(!point || !Number.isFinite(point[0]) || !Number.isFinite(point[1]) ||
      point[0]<0 || point[0]>=1 || point[1]<0 || point[1]>=1)return false;
    return mask[(height-1-Math.floor(point[1]*height))*width+Math.floor(point[0]*width)]===1;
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

// Screen positions stay stable across native moves and changes of scale.
// A visible body or tail drags after >16px; hair/head can be stroked
// on short swipes and drags after >40px when unlocked.
export function petGesture(pointer) {
  let start
  let last
  let moving = false
  let edit = false
  let held = false
  let locked = false
  let head = false
  let travel = 0
  let minTravel = 0
  let emitted = -Infinity
  const displacement = (a, b) => Math.hypot(a.screenX - b.screenX, a.screenY - b.screenY)
  const matches = (e) => !!start && start.pointerId === e.pointerId

  function clear() {
    pointer.cancel()
    start = last = undefined
    moving = false
    held = false
  }

  return {
    begin(e, editing, width, options = {}) {
      start = last = e
      edit = editing
      moving = false
      held = false
      locked = Boolean(options.locked)
      head = options.part==='head'
      travel = 0
      minTravel = Math.max(12, width * .065)
      emitted = -Infinity
      pointer.begin(e.screenX, e.screenY, e.pointerId)
    },
    move(e) {
      if (!matches(e) || !start || !last) return
      const first = pointer.move(e.screenX, e.screenY, e.pointerId)
      moving ||= first
      const delta = { x: e.screenX - start.screenX, y: e.screenY - start.screenY }
      if (edit) return moving ? { action: first ? 'hold' : 'move', delta } : undefined

      if (held) return { action: 'move', delta }
      const distFromStart = displacement(e, start)
      const holdThreshold = head ? 40 : 16
      if (!locked && distFromStart > holdThreshold) {
        held = true
        return { action: 'hold', delta }
      }
      if (!head) {
        last = e
        return
      }
      if (e.timeStamp - last.timeStamp > 300) travel = 0
      travel += displacement(e, last)
      last = e
      if (!moving || travel < minTravel || e.timeStamp - emitted < 75) return
      travel = 0
      emitted = e.timeStamp
      return { action: 'stroke', delta }
    },
    finish(e) {
      if (!matches(e)) return
      pointer.move(e.screenX, e.screenY, e.pointerId)
      const tap = pointer.finish(e.pointerId)
      const drop = (edit && moving) || held
      clear()
      if (drop) return 'drop'
      if (tap && !edit) return 'tap'
    },
    matches, cancel: clear,
  }
}
