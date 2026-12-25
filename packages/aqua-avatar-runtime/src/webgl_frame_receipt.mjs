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
