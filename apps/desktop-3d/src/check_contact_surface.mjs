// Verification only. A second ordinary shaded render tags known export materials;
// it never receives the skin classifier or reads its contact IDs to choose a point.
import {createBrowserGlRenderer} from '../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
const need=(v,s)=>{if(!v)throw Error(s);};
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function reference(asset,canvas){
  const c=document.createElement('canvas');c.width=canvas.width;c.height=canvas.height;
  const view=createBrowserGlRenderer(c),gl=c.getContext('webgl2');
  const keep={tail:0,shoe:0,face:0};
  const materials=asset.materials.map(m=>{
    const key=/Sapphire whale tail|sapphire silk and sky fluke/i.test(m.name)?'tail':
      /Patent shoes|Shoes_01_CLOTH/i.test(m.name)?'shoe':/Material_head\.001|Face_00_SKIN/i.test(m.name)?'face':null;
    if(key)keep[key]++;
    const rgb=key==='tail'?[1,0,0]:key==='shoe'?[0,1,0]:key==='face'?[0,0,1]:[.025,.025,.025];
    return {...m,color:[...rgb,m.color[3]],tex:m.alphaMode==='OPAQUE'?null:m.tex};
  });
  need(Object.values(keep).every(Boolean),'unknown source materials: '+JSON.stringify(keep));
  view.setAsset({...asset,materials});
  function draw(pose,yaw,props=true){
    view.render(pose,yaw,false,'#10244a',props);
    const a=new Uint8Array(c.width*c.height*4);
    gl.readPixels(0,0,c.width,c.height,gl.RGBA,gl.UNSIGNED_BYTE,a);need(gl.getError()===gl.NO_ERROR,'reference GL');
    return a;
  }
  return {view,draw};
}
const offset=(p,w,h)=>4*((h-1-p[1])*w+p[0]);
const byte=(a,i)=>a[i];
function tag(a,i){
  if(a[i+3]<210)return a[i+3]===0?'clear':'edge';
  const [r,g,b]=[a[i],a[i+1],a[i+2]];
  return r>124&&g<65&&b<80?'tail':g>128&&r<65&&b<85?'shoe':b>129&&r<64&&g<72?'face':'other';
}
const safe=(p,fn)=>[[0,0],[-2,0],[2,0],[0,-2],[0,2]].every(([x,y])=>fn([p[0]+x,p[1]+y]));
function findPair(a,moved,w,h){
  for(let y=h-4;y>4;y-=2){const row={};
    for(let x=4;x<w-4;x+=2){const p=[x,y],type=tag(a,offset(p,w,h));
      if((type==='tail'||type==='shoe')&&!row[type]&&safe(p,q=>tag(a,offset(q,w,h))===type)&&
        (type!=='tail'||safe(p,q=>tag(moved,offset(q,w,h))==='clear')))row[type]=p;
      if(row.tail&&row.shoe)return row;
    }
  }
}
function find(w,h,fn){
  for(let y=4;y<h-4;y+=2)for(let x=4;x<w-4;x+=2){const p=[x,y];if(safe(p,fn))return p;}
}
function diff(a,b,i){return [0,1,2,3].reduce((n,k)=>n+Math.abs(byte(a,i+k)-byte(b,i+k)),0);}
function tap(c,p){
  const box=c.getBoundingClientRect(),x=box.left+(p[0]+.5)*box.width/c.width,y=box.top+(p[1]+.5)*box.height/c.height;
  for(const type of ['pointerdown','pointerup'])c.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerId:68,pointerType:'mouse',isPrimary:true,button:0,buttons:type==='pointerdown'?1:0,clientX:x,clientY:y}));
}
export async function checkContactSurface(h){
  const chat=async()=>(await h.invoke('desktop_status')).chat, start=await chat(), report={};
  const forms=['chibi','mature'];
  for(const form of forms){
    if(form!=='chibi')await h.switchForm(form);
    await h.posture('idle');for(let i=0;i<160;i++)h.step();
    const pose=h.readPose(), c=h.canvas(),w=c.width,ht=c.height,ref=reference(h.rig(),c);
    try{
      await ref.view.whenTexturesReady();let pair, yaw, colors;
      const moved=h.lift();
      for(const angle of [0,.55,1.05,-.65,-1.05,1.45]){
        colors=ref.draw(pose,angle);
        const changed=ref.draw(moved,angle);
        pair=findPair(colors,changed,w,ht);if(pair){yaw=angle;break;}
      }
      need(pair,form+': no shoe and movable caudal surface at the same scanline');
      const face=find(w,ht,p=>tag(colors,offset(p,w,ht))==='face');need(face,form+': no face material');
      async function checkedTap(p,expected,frame=pose,angle=yaw){
        h.draw(frame,angle);const gl=c.getContext('webgl2');
        const before=(await chat()).world_state.interactions;
        // Rendering buffers may be discarded across an await; redraw before both the ordinary and contact readback.
        h.draw(frame,angle);const rgba=new Uint8Array(4);
        gl.readPixels(p[0],ht-1-p[1],1,1,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
        const evidence=h.capture(()=>tap(c,p));
        for(let i=0;expected&&!evidence.returned&&i<120;i++)await sleep(15);
        const after=(await chat()).world_state.interactions;
        need(evidence.kind===expected,form+': wrong gesture '+JSON.stringify({p,expected,actual:evidence,rgba:[...rgba]}));
        need(expected?evidence.returned&&eq(after,[...before,expected].slice(-3)):eq(before,after),form+': native touch ledger mismatch: '+JSON.stringify({before,after,expected}));
        need(gl.getError()===gl.NO_ERROR,form+': contact GL error');
        return {xy:p,alpha:rgba[3],receipt:evidence.kind};
      }
      const row={yaw,tail:await checkedTap(pair.tail,'tail'),shoe:await checkedTap(pair.shoe,'poke'),head:await checkedTap(face,'pet')};
      need([row.tail,row.shoe,row.head].every(x=>x.alpha>200),'no actual visible surface under verified tap');
      // Same camera and the same screen point, after the tail has actually lifted.
      const reverse=await checkedTap(pair.tail,null,moved,yaw);
      need(reverse.alpha===0,form+': former tail point did not clear after the lift');
      await h.posture('read');for(let i=0;i<165;i++)h.step();
      const read=h.readPose();need(read.activityPose.read>.95,'no posed book');
      let blocked=null,was;
      for(const angle of [0,.6,-.6,1,-1]){
        const hidden=ref.draw(read,angle,false),shown=ref.draw(read,angle,true);
        for(const behind of ['tail','shoe','face','other']){
          const p=find(w,ht,q=>{const i=offset(q,w,ht);return tag(hidden,i)===behind&&shown[i+3]>220&&diff(hidden,shown,i)>100;});
          if(!p)continue;
          blocked=await checkedTap(p,null,read,angle);was=behind;break;
        }
        if(blocked)break;
      }
      need(blocked&&blocked.alpha>200,form+': no visible prop blocking otherwise visible skin');
      report[form]={...row,samePointAfterLift:reverse,occluded:{...blocked,underlying:was}};
    }finally{ref.view.dispose();}
  }
  const end=await chat();
  need(eq(start.messages,end.messages)&&eq(start.summary,end.summary)&&eq(start.memories,end.memories),'touch polluted permanent conversation');
  return {surface:report,chatTurnsAdded:end.messages.length-start.messages.length};
}
