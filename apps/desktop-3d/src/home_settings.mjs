/** Explicit private workbench handoff. No connection or browser on load. */
export function homeSettings({input,save,open,clear,note,invoke}) {
  let base=null,ready=false,busy=false;
  const draw=()=>{
    const dirty=input.value.trim()!==(base??'');
    input.disabled=busy||!ready;
    save.disabled=busy||!ready||!input.value.trim()||!dirty;
    open.disabled=busy||!ready||!base||dirty;
    clear.disabled=busy||!ready||!base;
  };
  const apply=view=>{base=view.base??null;input.value=base??'';ready=true;};
  const perform=async action=>{
    if(busy)return;
    busy=true;draw();
    try{
      const data=action==='save'?{action,base:input.value.trim()}:{action};
      const view=await invoke('desktop_home',data);
      if(action!=='open')apply(view);
      note.textContent=action==='open'?'已请求系统浏览器打开。关闭页面即可返回；若离线，请稍后重试。':
        action==='clear'?'已撤销家园地址。':base?'私人家园已配置，打开时才访问。':'未配置私人家园。';
      note.dataset.phase=action==='open'?'opened':base?'saved':'empty';
    }catch(e){
      note.textContent=String(e);note.dataset.phase='error';
    }finally{busy=false;draw();}
  };
  input.addEventListener('input',()=>{
    const dirty=input.value.trim()!==(base??'');
    note.textContent=dirty?'保存将授权该私人地址；未保存不会打开旧地址。':base?'私人家园已配置，打开时才访问。':'未配置私人家园。';
    note.dataset.phase=dirty?'edited':base?'saved':'empty';
    draw();
  });
  save.addEventListener('click',()=>{if(!save.disabled)void perform('save');});
  clear.addEventListener('click',()=>{if(!clear.disabled)void perform('clear');});
  open.addEventListener('click',()=>{if(!open.disabled)void perform('open');});
  draw();
  void perform('read');
}
