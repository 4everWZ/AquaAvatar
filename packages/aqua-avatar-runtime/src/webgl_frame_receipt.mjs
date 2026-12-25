// Check one actual detached/default-framebuffer submission belonging to the
// current pose. Readback is optional only for explicit visual verification.
export function certifyWebGLFrame(gl,canvas,expected,submitted,{verify=false,disposed=false}={}){
  if(disposed||!expected||submitted!==expected||gl.isContextLost()||gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING)!==null||gl.getError()!==gl.NO_ERROR)return null;
  const width=canvas.width,height=canvas.height;
  let covered=null;
  if(verify){
    const pixels=new Uint8Array(width*height*4);
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    if(gl.getError()!==gl.NO_ERROR)return null;
    covered=0;for(let i=3;i<pixels.length;i+=4)if(pixels[i])covered++;
  }
  return Object.freeze({pose:expected,width,height,covered});
}
