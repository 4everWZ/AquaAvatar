import { panel, panels } from './face-guides.mjs';

// Input is a 500-unit-wide RGBA panel cropped back out of the 640×720
// runtime canvas. Ignore the free end of the ahoge above the hair band.
export function rearContour(reference, actual, direction) {
  const width=500;
  const errors=[];
  const edge=(pixels,y)=>{
    for(let i=0;i<width/2;i++) {
      const x=direction>0?i:width-1-i;
      if(pixels[(y*width+x)*4+3]>=128)return x;
    }
  };
  for(let y=140;y<304;y++){
    const a=edge(reference,y),b=edge(actual,y);
    if(a==null || b==null)throw new Error('Missing rear hair at row '+y);
    errors.push(Math.abs(a-b));
  }
  return { rows:errors.length, mean:errors.reduce((a,b)=>a+b,0)/errors.length, max:Math.max(...errors) };
}

// Keep this independent of the authoring tool. The caller supplies a
// production-player capture at zero tilt, no secondary motion and 1:1 yaw.
export async function comparePanels(resolve, capture) {
  const ctx=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
  ctx.canvas.width=500;
  ctx.canvas.height=670;
  function raster(image,sx,sy,w,h){
    ctx.clearRect(0,0,500,670);
    ctx.drawImage(image,sx,sy,w,h,0,0,500,500*h/w);
    return ctx.getImageData(0,0,500,670).data;
  }
  const report=[];
  for(const [i] of panels.entries()){
    const {id,yaw,sheet,index,top}=panel(i);
    const ref=new Image();
    ref.src=resolve(sheet+'-01/01.png');
    await ref.decode();
    const w=ref.width/(sheet==='views'?3:2);
    const original=raster(ref,index*w,0,w,ref.height);
    const {canvas,scale}=await capture(yaw);
    const pixels=raster(canvas,canvas.width/2-250*scale,canvas.height/2+(top-360)*scale,500*scale,670*scale);
    for(const direction of yaw?[Math.sign(yaw)]:[-1,1]){
      report.push({id,direction,...rearContour(original,pixels,direction)});
    }
  }
  return report;
}
