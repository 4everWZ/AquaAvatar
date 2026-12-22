// Read one visibly chosen, completed assistant reply. This is Windows speech, not Omni output.
// There is no synthesis on a chat/state event and no chat/memory write on any playback path.
import {speaker, monitor} from './chat_voice.mjs';
export function systemReadback({$,invoke,view,isCheck,report}){
  const latest=$('#read-last'), pane=$('#messages');let name=null,probed=false,probing=false,active=null,serial=0,tests=0;
  const data=latest.dataset;let closing=Promise.resolve();
  const eligible=(s,i)=>s.readable_replies?.includes(i) && s.messages[i]?.role==='assistant';
  function caption(b,t){b.dataset.caption=t;b.setAttribute('aria-label',t);b.title=t;}
  function draw(){const {chat,tab,expanded,voiceBusy,permitted}=view(),last=chat.messages.length-1;
    if(chat.readable_replies?.length && !probed && !probing){
      probing=true;invoke('readback_voice').then(v=>{name=v;}).catch(()=>{}).finally(()=>{probed=true;probing=false;draw();});
    }
    latest.hidden=tab!=='chat'||(!active&&(expanded||!eligible(chat,last)));
    latest.disabled=!active&&(!name||chat.busy||voiceBusy||!permitted);
    latest.setAttribute('aria-pressed',String(!!active));
    caption(latest,active?'停止朗读':'系统朗读');
    const tip=!permitted?'当前桌宠已暂停、隐藏或处于免打扰状态':name?'使用本机普通话系统音色：'+name:'未探测到本机普通话系统音色';
    latest.title=active?'停止本次朗读':tip;
    for(const b of pane.querySelectorAll('button[data-read-index]')){
      const reading=active?.index===Number(b.dataset.readIndex);
      b.disabled=!reading&&(!!active||!name||chat.busy||voiceBusy||!permitted);
      b.setAttribute('aria-pressed',String(reading));caption(b,reading?'停止朗读':'系统朗读');b.title=reading?'停止本次朗读':tip;
    }
  }
  function addButton(note,index){const b=document.createElement('button');b.type='button';b.className='read-inline';b.dataset.readIndex=String(index);
    caption(b,'系统朗读');note.append(b);}
  function visible(node,container){
    if(!node||!container)return false;const a=node.getBoundingClientRect(),b=container.getBoundingClientRect();
    return a.width>0&&a.height>0&&b.width>0&&b.height>0&&a.bottom>b.top&&a.top<b.bottom&&a.right>b.left&&a.left<b.right;
  }
  function receipt(p){data.generated=String(p.generated);data.presented=String(p.delivered);}
  async function stop(){
    ++serial;const p=active;if(!p)return;
    active=null;const n=p.sink.stop();if(p.playing)p.delivered=p.before+n;
    receipt(p);data.phase='stopped';draw();
    if(p.token!==null)closing=invoke('readback_stop',{token:p.token}).catch(()=>{});
    else if(p.opening)closing=p.opening.then(([token])=>invoke('readback_stop',{token})).catch(()=>{});
    await closing;
  }
  async function click(e){
    const b=e.target.closest?.('#read-last,button[data-read-index]');if(!b||b.disabled||(!e.isTrusted&&!isCheck()))return;
    if(active){await stop();return;}
    const {chat,expanded,tab,voiceBusy}=view();if(!name||tab!=='chat'||chat.busy||voiceBusy||document.hidden&&!isCheck())return;
    const i=b===latest?chat.messages.length-1:Number(b.dataset.readIndex);
    const node=b===latest?$('#speech'):b.parentElement,container=b===latest?node:pane;
    if((b===latest&&expanded)||!eligible(chat,i)||!visible(node,container)||!visible(b,b===latest?b:container))return;
    const expected=chat.messages[i].text;
    if(node.textContent!==expected)return;
    const ticket=++serial;
    let sink;try{sink=isCheck()?monitor(++tests>1):speaker();}catch{report('没有可用的播放设备。');return;}
    const p={index:i,sink,token:null,generated:0,delivered:0,before:0,playing:false};
    active=p;data.phase='preparing';receipt(p);draw();report('');
    try{
      await closing;if(ticket!==serial)return;
      p.opening=invoke('readback_open',{index:i,expected});
      const [token,count]=await p.opening;if(ticket!==serial)return;p.token=token;
      for(let k=0;k<count;k++){
        const raw=await invoke('readback_part',{token,index:k});if(ticket!==serial)return;
        const bytes=new Uint8Array(raw),samples=bytes.length/2;p.before=p.delivered;p.generated+=samples;p.playing=true;
        data.phase='playing';receipt(p);
        const n=await sink.play({bytes,rate:24000,samples},n=>{if(ticket===serial){p.delivered=p.before+n;receipt(p);}});
        if(ticket!==serial)return;p.playing=false;p.delivered=p.before+n;receipt(p);
        if(n!==samples)throw Error('播放未完成。');
      }
      sink.stop();closing=invoke('readback_stop',{token}).catch(()=>{});await closing;
      if(ticket===serial){active=null;data.phase='completed';draw();}
    }catch(e){if(ticket===serial){await stop();report(String(e?.message??e));}}
  }
  document.addEventListener('click',e=>void click(e));
  window.addEventListener('pagehide',()=>void stop());
  window.addEventListener('blur',()=>{if(!isCheck())void stop();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&!isCheck())void stop();});
  return {draw,stop,addButton};
}
