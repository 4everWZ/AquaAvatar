/** Private native one-view witness: copies an already drawn WebGL canvas.
 * No render, external window, desktop capture or user content access.
 */
const slots=[
 ['center-before','1　靠近前：双臂自然垂下','edge'],
 ['center-held','2　靠稳后：两侧前臂都贴到窗沿','edge'],
 ['center-after','3　窗已关闭：先收回一侧前臂','absent'],
 ['center-settled','4　收手结束：恢复站姿','absent'],
 ['higher-before-close','5　较高窗沿：一只手刚刚伸出','edge'],
 ['higher-after-close','6　窗沿消失：中途收手','absent']
];
const same=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((x,i)=>Number.isFinite(x)&&x===b[i]);
const sameTicket=(a,b)=>a&&b&&a.id===b.id&&a.stamp===b.stamp&&a.meshEpoch===b.meshEpoch&&a.surfaceLayers===b.surfaceLayers;
export function edgeAnnotation(g){
 if(g?.physicalAbsent===true&&g.edge===null)return{kind:'absent'};
 const e=g?.edge,b=g?.body;
 if(!same(e,e)||e.length!==3||!same(b,b)||b.length!==4||b[2]<=0||b[3]<=0||e[2]<=0)return{kind:'unknown'};
 const x0=(e[0]-b[0])/b[2],x1=(e[0]+e[2]-b[0])/b[2],y=(e[1]-b[1])/b[3];
 if(x1<=0||x0>=1||y<0||y>1)return{kind:'unknown'};
 return{kind:'edge',x0:Math.max(0,x0),x1:Math.min(1,x1),y};
}
export function createBubbleForearmWitness({canvas,readDrawnSurface,invoke,makeCanvas=()=>document.createElement('canvas')}){
 const source=canvas(),frames=new Map(),buffers=new Map(),pending=new Map();
 for(const [key]of slots){const copy=makeCanvas();copy.width=source.width;copy.height=source.height;buffers.set(key,copy);}
 // Must execute synchronously in the same JS turn as the actual draw or the
 // visible restoration draw. WebGL default preserveDrawingBuffer=false.
 function take(key,{pose,ticket,geometry}){
  if(!buffers.has(key)||frames.has(key)||!sameTicket(ticket,readDrawnSurface(pose)))return null;
  const edge=edgeAnnotation(geometry),wanted=slots.find(x=>x[0]===key)[2];
  if(edge.kind!==wanted)return null;
  const copy=buffers.get(key),c=canvas();
  if(c!==source||copy.width!==c.width||copy.height!==c.height)return null;
  const ctx=copy.getContext('2d');ctx.clearRect(0,0,copy.width,copy.height);ctx.drawImage(c,0,0);
  if(!sameTicket(ticket,readDrawnSurface(pose)))return null;
  const token={key,ticket:{id:ticket.id,stamp:ticket.stamp,meshEpoch:ticket.meshEpoch,surfaceLayers:ticket.surfaceLayers},edge};
  pending.set(key,token);return token;
 }
 // Authorize the existing pixels only after the SAME visible receipt has
 // passed the caller's original geometry/kinematics/deadline gates.
 function commit(token,{ticket,geometry,proof,contact=false}){
  if(!token||pending.get(token.key)!==token||!sameTicket(token.ticket,ticket)||proof!==true)return false;
  const a=edgeAnnotation(geometry);
  if(JSON.stringify(a)!==JSON.stringify(token.edge)||token.key==='center-held'&&!contact||token.key!=='center-held'&&contact)return false;
  frames.set(token.key,{...token,contact});pending.delete(token.key);return true;
 }
 const missing=()=>slots.filter(([k])=>!frames.has(k)).map(([k])=>k);
 async function finish(){
  if(missing().length)throw Error('missing actual-frame witness: '+missing().join(', '));
  const sheet=makeCanvas();sheet.width=1100;sheet.height=1480;
  const ctx=sheet.getContext('2d');ctx.fillStyle='#eaf0f7';ctx.fillRect(0,0,sheet.width,sheet.height);
  ctx.fillStyle='#14314b';ctx.font='bold 26px Microsoft YaHei UI, sans-serif';ctx.fillText('Aqua Q｜靠上聊天窗的边，再收回双手',24,40);
  ctx.font='16px Microsoft YaHei UI, sans-serif';ctx.fillText('同轮实机桌宠画面。橙色虚线标出当时测得的聊天窗上缘；未截取聊天内容。',24,68);
  const W=520,H=448;
  for(let i=0;i<slots.length;i++){
   const [key,title]=slots[i],f=frames.get(key),img=buffers.get(key),x=20+(i%2)*(W+20),y=90+Math.floor(i/2)*(H+14);
   // Inspect copied pixels once, after the actual run. Empty means the
   // preserved framebuffer was not available, not a successful screenshot.
   const p=img.getContext('2d').getImageData(0,0,img.width,img.height).data;
   let ink=0;for(let j=3;j<p.length;j+=4)if(p[j]>32)ink++;
   if(ink<100)throw Error('empty actual canvas copy: '+key);
   ctx.fillStyle='#fff';ctx.fillRect(x,y,W,H);ctx.fillStyle='#14314b';ctx.font='bold 19px Microsoft YaHei UI, sans-serif';ctx.fillText(title,x+12,y+26);
   ctx.font='14px Microsoft YaHei UI, sans-serif';ctx.fillText('实机画布 #'+f.ticket.id+'  ·  '+(f.edge.kind==='edge'?'自有聊天窗可见':'自有聊天窗已关闭'),x+12,y+47);
   const factor=Math.min((W-24)/img.width,(H-78)/img.height),w=img.width*factor,h=img.height*factor,ix=x+(W-w)/2,iy=y+56+(H-78-h)/2;
   ctx.fillStyle='#dce8ed';ctx.fillRect(ix,iy,w,h);ctx.drawImage(img,ix,iy,w,h);
   if(f.edge.kind==='edge'){
    ctx.save();ctx.strokeStyle='#c63c12';ctx.lineWidth=2.5;ctx.setLineDash([7,5]);ctx.beginPath();
    ctx.moveTo(ix+f.edge.x0*w,iy+f.edge.y*h);ctx.lineTo(ix+f.edge.x1*w,iy+f.edge.y*h);ctx.stroke();ctx.restore();
   }
   ctx.fillStyle='#3c5971';ctx.font='13px Microsoft YaHei UI, sans-serif';ctx.fillText(f.contact?'双袖接触通过连续实帧测量':f.edge.kind==='absent'?'旧支点已释放':'本帧未建立双臂接触',x+12,y+H-9);
  }
  const png=await new Promise(resolve=>sheet.toBlob(resolve,'image/png'));
  if(!png||png.size>=8_000_000)throw Error('invalid witness PNG');
  await invoke('desktop_pose_sheet',{kind:'bubble_forearm',png:Array.from(new Uint8Array(await png.arrayBuffer()))});
  return{kind:'actual native WebGL canvas with annotated owned edge',panels:slots.map(([key])=>{const f=frames.get(key);return{key,frameId:f.ticket.id,stamp:f.ticket.stamp,edge:f.edge.kind,contact:f.contact};})};
 }
 return{take,commit,missing,finish};
}
