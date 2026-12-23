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
  function read(u,v,w,h,draw) {
    if(!Number.isFinite(u)||!Number.isFinite(v)||u<0||u>=1||v<0||v>=1||!w||!h||!draw)return {part:null,alpha:0};
    const x=Math.floor(u*w),y=h-1-Math.floor(v*h);
    // The desktop renderer exclusively owns the visible canvas and full viewport.
    gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.viewport(-x,-y,w,h);
    try{
      gl.clearColor(0,0,0,0);gl.depthMask(true);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      draw();gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
    }finally{gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,w,h);}
    const [r,g,b,alpha]=rgba;
    return {part:alpha<=6?null:r&&g&&b?'prop':r?'head':b?'tail':g?'body':null,alpha};
  }
  return {read,dispose};
}
