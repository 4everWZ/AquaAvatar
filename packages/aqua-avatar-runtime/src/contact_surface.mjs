import {regionForCode} from './contact_regions.mjs';

// Classify skinned triangles in rig space, independently of the current camera or pose.
// Names here are skeleton roots, not mesh/material labels: a ribbon tail is torso clothing.
export function skinContactLabels(nodes, skin) {
  const seen=new Map();
  const part=(i)=>{
    if(seen.has(i))return seen.get(i);
    const n=nodes[i];
    if(!n)return 0;
    seen.set(i,0);
    const value=/^(?:j_opt_c_foxtail\d|aqua_caudal_\d|ds_whale_tail_\d|tail_0\d|q fluke\.|aqua_fluke\.|tail_fluke_)/i.test(n.name) ? 2
      : /^(?:j_bip_c_head|head)$/i.test(n.name) ? 1 : part(n.parent);
    seen.set(i,value);return value;
  };
  return {joints:(skin?.joints??[]).map(part),node:part};
}

// Two normalized bytes per vertex. The shader interpolates head and tail influences
// on the rendered triangle; the remaining influence belongs to torso/limbs/garments.
export function contactWeights(p, owner, labels) {
  const n=p.pos.length/3, result=new Uint8Array(n*2);
  for(let v=0;v<n;v++){
    let head=0,tail=0,total=0;
    if(p.joints&&p.weights)for(let k=4*v;k<4*v+4;k++){
      const w=p.weights[k];if(!(w>0))continue;
      const group=labels.joints[p.joints[k]];
      total+=w;if(group===1)head+=w;else if(group===2)tail+=w;
    }
    if(!total){const g=labels.node(owner);head=+(g===1);tail=+(g===2);total=1;}
    result[2*v]=Math.round(255*head/total);result[2*v+1]=Math.round(255*tail/total);
  }
  return result;
}

// Use a 1x1 depth + color target. The translated viewport still covers the
// original camera frustum; we only rasterize the single requested sample.
// The floating toy needs the actual depth-winning hand/sphere intersection at a pixel
// centre. Its little framebuffer is allocated only on the first physical crossing;
// it never reads the desktop, main framebuffer or other windows.
export function createAirContactPatch(gl){
  const edge=17,fb=gl.createFramebuffer(),color=gl.createRenderbuffer(),depth=gl.createRenderbuffer();
  const data=new Uint8Array(edge*edge*4),before=gl.getParameter(gl.FRAMEBUFFER_BINDING);
  const dispose=()=>{gl.deleteFramebuffer(fb);gl.deleteRenderbuffer(color);gl.deleteRenderbuffer(depth);};
  try{
    gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.bindRenderbuffer(gl.RENDERBUFFER,color);
    gl.renderbufferStorage(gl.RENDERBUFFER,gl.RGBA8,edge,edge);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.RENDERBUFFER,color);
    gl.bindRenderbuffer(gl.RENDERBUFFER,depth);gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT24,edge,edge);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,depth);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('incomplete toy contact surface');
  }catch(e){dispose();throw e;}finally{gl.bindRenderbuffer(gl.RENDERBUFFER,null);gl.bindFramebuffer(gl.FRAMEBUFFER,before);}
  return {dispose,read(uv,w,h,draw,center,radius){
    if(!uv||uv.some(v=>!Number.isFinite(v)||v<0||v>=1)||w<edge||h<edge)return [];
    const x=Math.min(w-edge,Math.max(0,Math.floor(uv[0]*w)-8)),y=Math.min(h-edge,Math.max(0,h-1-Math.floor(uv[1]*h)-8));
    const dither=gl.isEnabled(gl.DITHER);gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
    try{gl.disable(gl.DITHER);gl.viewport(-x,-y,w,h);gl.depthMask(true);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      draw();gl.readPixels(0,0,edge,edge,gl.RGBA,gl.UNSIGNED_BYTE,data);
    }finally{if(dither)gl.enable(gl.DITHER);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,w,h);}
    const points=[];for(let i=0;i<data.length;i+=4)if(data[i+3]===255)points.push(center.map((v,k)=>v+radius*(data[i+k]/127.5-1)));
    return points;
  }};
}

// Same decoding for the native 1px/row hit and the one-shot visible layout mask.
export function contactPart(data,i=0){
  const r=data[i],g=data[i+1],b=data[i+2],alpha=data[i+3];
  return alpha<=6?null:r>=126&&r<=129&&g<=1&&b>=126&&b<=129?'hand-ball':r>240&&g>240&&b>240?'prop':r>240?'head':b>240?'tail':g>240?'body':null;
}
export function createContactReader(gl) {
  const fb=gl.createFramebuffer(),color=gl.createRenderbuffer(),depth=gl.createRenderbuffer(),rgba=new Uint8Array(4);
  const previous=gl.getParameter(gl.FRAMEBUFFER_BINDING);
  gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
  try {
    gl.bindRenderbuffer(gl.RENDERBUFFER,color);
    gl.renderbufferStorage(gl.RENDERBUFFER,gl.RGBA8,1,1);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.RENDERBUFFER,color);
    gl.bindRenderbuffer(gl.RENDERBUFFER,depth);
    gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT24,1,1);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,depth);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('incomplete contact surface');
  } catch(error){dispose();throw error;}
  finally{gl.bindRenderbuffer(gl.RENDERBUFFER,null);gl.bindFramebuffer(gl.FRAMEBUFFER,previous);}
  function dispose(){gl.deleteRenderbuffer(depth);gl.deleteRenderbuffer(color);gl.deleteFramebuffer(fb);}
  function decode(data,i=0){
    const r=data[i],g=data[i+1],b=data[i+2],alpha=data[i+3];
    const part=contactPart(data,i);
    const detail=regionForCode(part==='tail'?g:b,part);
    return detail?{part,alpha,detail}:{part,alpha};
  }
  function read(u,v,w,h,draw) {
    if(!Number.isFinite(u)||!Number.isFinite(v)||u<0||u>=1||v<0||v>=1||!w||!h||!draw)return {part:null,alpha:0};
    const x=Math.floor(u*w),y=h-1-Math.floor(v*h);
    // The desktop renderer exclusively owns the visible canvas and full viewport.
    gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.viewport(-x,-y,w,h);
    try{
      gl.clearColor(0,0,0,0);gl.depthMask(true);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      draw();gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
    }finally{gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,w,h);}
    return decode(rgba);
  }
  // Batch horizontal material samples at one Y into one geometry pass and one readback.
  // The normal pointer probe owns its separate 1px reader, so a stroked head never
  // enlarges the steady-state target. Keep a strip budget even on a very wide display.
  let capacity=1,strip=rgba;
  function row(xs,v,w,h,draw){
    const result=Array.from(xs,()=>({part:null,alpha:0}));
    if(!Number.isFinite(v)||v<0||v>=1||!w||!h||!draw)return result;
    const hits=xs.flatMap((u,i)=>Number.isFinite(u)&&u>=0&&u<1?[{i,x:Math.floor(u*w)}]:[]).sort((a,b)=>a.x-b.x);
    const y=h-1-Math.floor(v*h);
    try{
      for(let begin=0;begin<hits.length;){
        const x=hits[begin].x;let end=begin+1;
        while(end<hits.length&&hits[end].x-x<1024)end++;
        const width=hits[end-1].x-x+1;
        gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
        if(width>capacity){
          const next=2**Math.ceil(Math.log2(width));
          gl.bindRenderbuffer(gl.RENDERBUFFER,color);gl.renderbufferStorage(gl.RENDERBUFFER,gl.RGBA8,next,1);
          gl.bindRenderbuffer(gl.RENDERBUFFER,depth);gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT24,next,1);
          gl.bindRenderbuffer(gl.RENDERBUFFER,null);
          if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('incomplete contact strip');
          capacity=next;strip=new Uint8Array(next*4);
        }
        gl.viewport(-x,-y,w,h);gl.clearColor(0,0,0,0);gl.depthMask(true);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
        draw();gl.readPixels(0,0,width,1,gl.RGBA,gl.UNSIGNED_BYTE,strip);
        for(let k=begin;k<end;k++)result[hits[k].i]=decode(strip,(hits[k].x-x)*4);
        begin=end;
      }
    }finally{gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,w,h);}
    return result;
  }
  return {read,row,dispose};
}
