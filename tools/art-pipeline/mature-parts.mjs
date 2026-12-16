import { panels, panel } from './face-guides.mjs';

function path(points) {
  const p=new Path2D();
  for(const [x,y] of points) p.lineTo(x,y);
  p.closePath();
  return p;
}

const density=1.6;
function surface(w,h) {
  const el=document.createElement('canvas');
  el.width=w;el.height=h;
  return el.getContext('2d',{willReadFrequently:true});
}

function collect(ctx,id,top) {
  const {width,height}=ctx.canvas;
  const pixels=ctx.getImageData(0,0,width,height);
  const raw=pixels.data;
  // Isolated matte specks otherwise generate disconnected, needle-like meshes.
  const seen=new Uint8Array(width*height),queue=new Int32Array(seen.length);
  for(let p=0;p<seen.length;p++){
    if(seen[p]||raw[4*p+3]<8)continue;
    let size=1;queue[0]=p;seen[p]=1;
    for(let n=0;n<size;n++) {
      const k=queue[n];
      for(const q of [k-width,k+width,k-1,k+1])if(!seen[q]&&raw[q*4+3]>=8){
        queue[size++]=q;seen[q]=1;
      }
    }
    if(size<130)for(let n=0;n<size;n++)raw[queue[n]*4+3]=0;
  }
  for(let k=3;k<raw.length;k+=4)if(raw[k]<8)raw[k]=0;
  ctx.putImageData(pixels,0,0);
  let l=width,r=0,t=height,b=0;
  for(let i=3;i<raw.length;i+=4) {
    if(raw[i]<4)continue;
    const x=(i>>2)%width,y=Math.floor((i>>2)/width);
    if(x<l)l=x;if(x>r)r=x;if(y<t)t=y;if(y>b)b=y;
  }
  if(l>=r || t>=b)throw new Error('Empty plate '+id);
  const part=surface(r-l+5,b-t+5);
  part.drawImage(ctx.canvas,2-l,2-t);
  const w=part.canvas.width,h=part.canvas.height;
  return {id,rect:{left:70+(l-2)/density,top:top+(t-2)/density,width:w/density,height:h/density},
    image:{width:w,height:h,path:id+'.png'},rgba:part.canvas.toDataURL().split(',')[1]};
}

export async function paintParts(resolve) {
  const layers=[];
  const canvas={width:640,height:720};
  for (const sheet of ['views','mid','profile']) {
    const dir=sheet==='views'?'layers':sheet+'-layers';
    const sources=await Promise.all([sheet+'-01/01.png',...[1,2,3,4,6].map(n=>dir+'-01/0'+n+'.png')].map(async name=>{
      const img=new Image();img.src=resolve(name);await img.decode();return img;
    }));
    const [art,hair,clothes,fins,skin,bangs]=sources;
    const count=sheet==='views'?3:2;
    for(const [i] of panels.entries()){
      const view=panel(i);
      if(view.sheet!==sheet)continue;
      const {index,top,jaw,neck:[neckX,neckW],eyes,mouth:[mx,my,mw,mh]}=view;
      const draw=(name,order,fn)=>{
        const ctx=surface(500*density,Math.ceil(668*density));
        ctx.scale(density,density);
        const stamp=img=>ctx.drawImage(img,img.width/count*index,0,img.width/count,img.height,
          0,0,500,500*count*img.height/img.width);
        fn(ctx,stamp);
        layers.push({...collect(ctx,name+i,top),order});
      };
      const faceCut=path([[jaw[0][0],0],...jaw,[jaw.at(-1)[0],0]]);
      draw('Rear',0,(ctx,stamp)=>{
        stamp(hair);
        ctx.globalCompositeOperation='destination-over';
        const dark=ctx.createLinearGradient(80,0,420,0);
        dark.addColorStop(0,'#3c5796');dark.addColorStop(.5,'#142757');dark.addColorStop(1,'#345193');
        ctx.fillStyle=dark;
        // The concealed mass is narrow on the profile side, otherwise it
        // would fill the negative space behind the nose and chin.
        const a=[225,165,135,137,135,138,138][i],b=[362,362,365,363,365,335,275][i];
        ctx.beginPath();ctx.roundRect(a,163,b-a,330,62);ctx.fill();
      });
      draw('Torso',1,(ctx,stamp)=>{
        stamp(clothes);
        ctx.globalCompositeOperation='destination-out';
        ctx.fill(faceCut);ctx.lineWidth=3;ctx.stroke(faceCut);
        ctx.clearRect(0,0,500,354);
        ctx.globalCompositeOperation='destination-over';
        const shade=ctx.createLinearGradient(0,359,0,414);
        shade.addColorStop(0,'#a15b62');shade.addColorStop(1,'#e8a090');
        ctx.fillStyle=shade;
        ctx.beginPath();ctx.ellipse(neckX,382,neckW*.6,44,0,0,Math.PI*2);ctx.fill();
      });
      draw('Skin',2,(ctx,stamp)=>{
        stamp(skin);
        ctx.globalCompositeOperation='destination-in';
        const mask=path([[0,0],[0,303],...jaw.toSorted((a,b)=>a[0]-b[0]),[500,303],[500,0]]);
        ctx.fill(mask);
        ctx.globalCompositeOperation='source-atop';
        for(const eye of eyes) {
          const {cols,min,max}=eye;
          const patch=path([...cols.map(c=>[c[0],c[1]-1]),...cols.toReversed().map(c=>[c[0],c[4]+1])]);
          const shade=ctx.createLinearGradient(0,min,0,max);
          shade.addColorStop(0,'#ffecdf');shade.addColorStop(1,'#ffe1d0');
          ctx.strokeStyle=ctx.fillStyle=shade;ctx.lineWidth=2;ctx.fill(patch);ctx.stroke(patch);
        }
      });
      for(const {cols,side} of eyes) {
        draw('Eye'+side,3,(ctx,stamp)=>{
          const patch=path([...cols.map(c=>[c[0],c[1]-1]),...cols.toReversed().map(c=>[c[0],c[4]+1])]);
          ctx.clip(patch);stamp(art);
        });
      }
      draw('Mouth',3,(ctx,stamp)=>{
        ctx.beginPath();ctx.roundRect(mx-2,my-2,mw+4,mh+4,5);ctx.clip();stamp(art);
      });
      draw('Locks',5,(ctx,stamp)=>{
        stamp(bangs);stamp(fins);
        // Keep painted highlights and linework wherever the plate covers
        // the master, including the side braid and the obscured far eye.
        ctx.globalCompositeOperation='source-in';stamp(art);
        ctx.globalCompositeOperation='source-over';
        const mirror=i>=5;
        if(mirror){ctx.translate(500,0);ctx.scale(-1,1)}
        const x=mirror?500-view.curl:view.curl;
        ctx.clearRect(0,0,500,66);
        ctx.globalCompositeOperation='destination-out';
        ctx.fill(path([[0,65],[x-30,65],[x-83,100],[x-119,146],[0,146]]));
      });
      if(i===3)draw('Ahoge',6,(ctx,stamp)=>{
        ctx.clip(new Path2D('M45 8 H269 V76 L256 76 L251 65 L183 64 L122 120 V144 H45Z'));
        stamp(bangs);
      });
    }
  }
  for(const side of ['L','R']){
    const eye=panel(3).eyes.find(e=>e.side===side);
    const ctx=surface(500*density,668*density);
    ctx.scale(density,density);ctx.translate(eye.cx,eye.cy);
    if(side==='L')ctx.scale(-1,1);
    ctx.fillStyle='#502538';
    ctx.fill(new Path2D('M-42 0 Q-33 4 -25 0 Q8 -10 28 8 Q9 -2 -22 5 Q-34 8 -42 0Z'));
    for(const x of [-31,-23,-15])ctx.fill(new Path2D('M'+x+' 4 q-6 -2 -6 -8 q3 4 11 5Z'));
    layers.push({...collect(ctx,'Lid'+side,38),order:4});
  }
  layers.sort((a,b)=>a.order-b.order||Math.abs(a.id.at(-1)-3)-Math.abs(b.id.at(-1)-3));
  return {canvas,layers:layers.map(({order,...layer})=>layer)};
}
