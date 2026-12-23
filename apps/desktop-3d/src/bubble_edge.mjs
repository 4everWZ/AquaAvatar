// Session-only geometry of this Aqua bubble. Idle has no sampling timer or window listener.
export function bubbleEdgeControl({button,note,quickStop,lean,leanRow,leanNote,invoke,refresh}){
  let state=null,timer=null,sampling=false,changing=false,fault=false;
  const request=req=>invoke('bubble_edge_control',{req});
  const cancel=()=>{clearTimeout(timer);timer=null;};
  function draw(){
    const on=state?.session!=null;
    button.disabled=!state||changing||(!on&&!state.permitted);
    button.setAttribute('aria-pressed',String(on));quickStop.hidden=!on;quickStop.disabled=changing;
    button.textContent=on?'停止感知':state&&!state.permitted?'当前不可用':'允许 5 分钟';
    if(lean&&leanRow){leanRow.hidden=state?.leanCheck!==true;lean.disabled=changing||!on||state?.phase!=='still';}
    note.dataset.phase=state?.phase??'off';
    note.textContent=on?(fault?'读取中断，可随时停止':({still:'已开启 · 窗框已停稳',moving:'已开启 · 窗框移动中',waiting:'已开启 · 正在确认窗框'})[state.phase]):
      '只感知这个 Aqua 对话窗的位置和大小。';
  }
  function apply(v){
    if(!v||typeof v.version!=='number'||v.version<(state?.version??-1))return;
    state=v;if(v.session==null){cancel();fault=false;}
    draw();schedule();
  }
  function schedule(){
    if(timer!==null||sampling||changing||state?.session==null||fault)return;
    timer=setTimeout(async()=>{
      timer=null;const id=state.session;sampling=true;
      try{apply(await request({op:'sample',session:id}));}
      catch{if(state?.session===id){fault=true;draw();void refresh();}}
      finally{sampling=false;schedule();}
    },110);
  }
  button.addEventListener('click',async()=>{
    if(!state||changing||button.disabled)return;
    const req=state.session==null?{op:'allow',version:state.version}:{op:'stop',session:state.session};
    changing=true;cancel();draw();
    try{fault=false;apply(await request(req));}
    catch{fault=true;void refresh();}
    finally{changing=false;draw();schedule();}
  });
  lean?.addEventListener('click',async()=>{
    if(lean.disabled||state?.leanCheck!==true||state.session==null)return;
    changing=true;cancel();draw();
    try{const v=await request({op:'lean',session:state.session,version:state.version});apply(v);leanNote.textContent=v.leanPending?'已提出窗沿请求':'当前窗沿不可用';leanNote.dataset.result=v.leanPending?'armed':'unavailable';}
    catch{leanNote.textContent='当前窗沿不可用';leanNote.dataset.result='unavailable';}
    finally{changing=false;draw();schedule();}
  });
  quickStop.addEventListener('click',()=>{if(state?.session!=null)button.click();});
  window.addEventListener('pagehide',()=>{cancel();if(state?.session!=null)void request({op:'stop',session:state.session}).catch(()=>{});},{once:true});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&state?.session!=null)void request({op:'stop',session:state.session}).then(v=>apply(v)).catch(()=>{});});
  draw();return {apply};
}
