import {contactPart} from './contact_surface.mjs';
// Readback belongs to the rendering backend and to a known, successful
// default-framebuffer submission, not to the host's window or screen.
function current(gl,expected,submitted,disposed){
  return !disposed&&!!expected&&submitted===expected&&!gl.isContextLost()&&gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING)===null&&gl.getError()===gl.NO_ERROR;
}
export function readWebGLFramePixels(gl,canvas,expected,submitted,{disposed=false}={}){
  if(!current(gl,expected,submitted,disposed))return null;
  const width=canvas.width,height=canvas.height,rgba=new Uint8Array(width*height*4);
  gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
  if(gl.getError()!==gl.NO_ERROR)return null;
  return {pose:expected,width,height,rgba,origin:'bottom-left'};
}
export function certifyWebGLFrame(gl,canvas,expected,submitted,{verify=false,disposed=false}={}){
  if(!verify)return current(gl,expected,submitted,disposed)?Object.freeze({pose:expected,width:canvas.width,height:canvas.height,covered:null}):null;
  const frame=readWebGLFramePixels(gl,canvas,expected,submitted,{disposed});
  if(!frame)return null;
  let covered=0;for(let i=3;i<frame.rgba.length;i+=4)if(frame.rgba[i])covered++;
  return Object.freeze({pose:expected,width:frame.width,height:frame.height,covered});
}

// A layout receipt is the visible, contact-capable body, not the ordinary
// composed color image. Keep the real prop depth even where its final alpha
// is removed from the mask. Full-size scratch only during explicit layout;
// the normal antialiased framebuffer is never overwritten.
export function readWebGLBodyFrame(gl,canvas,expected,submitted,draw,{disposed=false}={}){
  if(!current(gl,expected,submitted,disposed)||typeof draw!=='function'||gl.getParameter(gl.READ_FRAMEBUFFER_BINDING)!==null)return null;
  const width=canvas.width,height=canvas.height,max=gl.getParameter(gl.MAX_RENDERBUFFER_SIZE);
  if(![width,height,max].every(Number.isSafeInteger)||width<1||height<1||width>max||height>max)return null;
  const viewport=gl.getParameter(gl.VIEWPORT),clear=gl.getParameter(gl.COLOR_CLEAR_VALUE),depthMask=gl.getParameter(gl.DEPTH_WRITEMASK),renderbuffer=gl.getParameter(gl.RENDERBUFFER_BINDING);
  let fb=null,color=null,depth=null;
  try{
    fb=gl.createFramebuffer();color=gl.createRenderbuffer();depth=gl.createRenderbuffer();
    if(!fb||!color||!depth)return null;
    gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
    gl.bindRenderbuffer(gl.RENDERBUFFER,color);
    gl.renderbufferStorage(gl.RENDERBUFFER,gl.RGBA8,width,height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.RENDERBUFFER,color);
    gl.bindRenderbuffer(gl.RENDERBUFFER,depth);
    gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT24,width,height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,depth);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE||gl.getError()!==gl.NO_ERROR)return null;
    gl.viewport(0,0,width,height);gl.clearColor(0,0,0,0);gl.depthMask(true);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    draw();
    const rgba=new Uint8Array(width*height*4);
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
    if(gl.getError()!==gl.NO_ERROR)return null;
    for(let i=0;i<rgba.length;i+=4){const part=contactPart(rgba,i);if(part!=='head'&&part!=='body'&&part!=='tail')rgba.fill(0,i,i+4);}
    return {pose:expected,width,height,rgba,origin:'bottom-left',scope:'body-layout'};
  }catch{return null;}
  finally{
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.bindRenderbuffer(gl.RENDERBUFFER,renderbuffer);
    gl.viewport(...viewport);gl.clearColor(...clear);gl.depthMask(depthMask);
    if(fb)gl.deleteFramebuffer(fb);if(color)gl.deleteRenderbuffer(color);if(depth)gl.deleteRenderbuffer(depth);
  }
}
