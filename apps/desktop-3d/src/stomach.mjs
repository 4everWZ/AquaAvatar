// Native event positions are physical pixels relative to this WebView's top-left.
// CSS hit testing uses CSS/logical pixels, independent of a WebGL backing-store cap.
export function resolveStomachDrop(position,{enabled=false,dpr,width,height,elementAt,canvas,hit}={}){
  const x=position?.x,y=position?.y;
  if(!enabled||![x,y,dpr,width,height].every(Number.isFinite)||dpr<=0||width<=0||height<=0)return null;
  const cx=x/dpr,cy=y/dpr;
  if(cx<0||cy<0||cx>=width||cy>=height)return null;
  const element=elementAt?.(cx,cy);
  if(!element)return null;
  const explicit=element.closest?.('[data-stomach-feed-target]');
  if(explicit&&!explicit.hidden&&explicit.getAttribute('aria-disabled')!=='true')return {kind:'target',owner:explicit};
  if(element!==canvas||!canvas||typeof hit!=='function')return null;
  const rect=canvas.getBoundingClientRect();
  if(rect.width<=0||rect.height<=0)return null;
  const u=(cx-rect.left)/rect.width,v=(cy-rect.top)/rect.height;
  if(u<0||v<0||u>=1||v>=1)return null;
  const result=hit(u,v);
  if(result?.alpha>6&&['head','body','tail'].includes(result.part))return {kind:'body',owner:canvas};
  return null;
}

// Only the native host creates an ingestable one-shot drop receipt. The UI uses
// its position to check the actually visible target. Hover never reads files.
export function connectStomach(tauri,onItems,onStatus,resolveDrop=()=>null){
  const invoke=tauri?.core?.invoke;
  let active=true,hover=false,pending=0;
  const subscriptions=[],registrations=[];
  let queue=Promise.resolve();
  let lastHoverAt=-Infinity;
  function schedule(action){
    pending++;
    queue=queue.then(async()=>{
      if(!active||!invoke)return;
      let result;
      try{if(action){onStatus('正在等待文件操作回执…');result=await action();}}
      catch{result='操作未确认，请检查文件状态。';}
      try{
        const items=await invoke('stomach_items');
        if(active)onItems(items.map(({item_id,file_name})=>({id:item_id,name:file_name})));
      }catch{result=(result??'')+' 暂存列表未同步。';}
      if(active&&result)onStatus(result);
    }).finally(()=>pending--);
    return queue;
  }
  const webview=tauri?.webview?.getCurrentWebview();
  function safeTarget(position){
    if(!active||pending)return null;
    try{return resolveDrop(position);}catch{return null;}
  }
  function showHover(valid){
    if(hover===valid)return;
    hover=valid;
    if(active)onStatus(valid?'松开投喂文件（原件不移动）。':'');
  }
  function track(payload){
    if(payload?.type==='leave'||payload?.type==='drop'){showHover(false);return;}
    if(!['enter','over'].includes(payload?.type))return;
    const now=performance.now();
    // No need to redraw the 1-pixel picking buffer for every high-rate OS motion.
    if(payload.type==='over'&&now-lastHoverAt<80)return;
    lastHoverAt=now;showHover(Boolean(safeTarget(payload.position)));
  }
  function drop(payload){
    showHover(false);
    if(!active||!invoke||!Number.isSafeInteger(payload?.dropId)||payload.dropId<=0)return;
    const target=safeTarget(payload.position);
    if(!target){onStatus('未投喂：请把文件放在 Aqua 的可见身体或投喂区。');return;}
    const position={x:payload.position.x,y:payload.position.y};
    // No stored path from hover/enter, nor queued stale permission. The callback
    // is the genuine main-window native receipt and this is its release point.
    return schedule(async()=>{
      let current;
      try{current=resolveDrop(position);}catch{current=null;}
      if(!current||current.owner!==target.owner||current.kind!==target.kind)
        return '未投喂：目标已离开或不可用。';
      const added=await invoke('stomach_ingest',{dropId:payload.dropId,position:[position.x,position.y]});
      return '已暂存 '+added.length+' 项，原文件未移动。';
    });
  }
  function subscribe(result){
    registrations.push(Promise.resolve(result).then(stop=>{if(active)subscriptions.push(stop);else stop();})
      .catch(()=>{if(active)onStatus('系统拖放不可用。');}));
  }
  if(webview&&invoke){
    subscribe(webview.onDragDropEvent(({payload})=>track(payload)));
    subscribe(webview.listen('aqua:stomach-drop',({payload})=>drop(payload)));
  }
  return {
    ready:Promise.all(registrations),
    refresh:()=>schedule(),
    release:itemId=>schedule(async()=>{
      const item=await invoke('stomach_release',{itemId});
      return '已退回「'+item.file_name+'」，原文件未移动。';
    }),
    undo:()=>schedule(async()=>{
      const report=await invoke('stomach_spit_undo',{batchId:null});
      const count=report.restored_paths.length;
      return report.fully_restored?'已恢复 '+count+' 个文件。':'已恢复 '+count+' 个文件，剩余 '+report.conflict_count+' 处冲突。';
    }),
    dispose(){active=false;for(const stop of subscriptions.splice(0))stop();}
  };
}
