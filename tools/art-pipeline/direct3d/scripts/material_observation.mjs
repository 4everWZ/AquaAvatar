// Offline only. A projected joint or a same-color pixel cannot certify a material point.
// This uses the renderer's actual front-contact buffer and deformed tail ray for this draw.
export function observeDrawnMaterial(renderer, plan, point, view) {
  const uv=renderer.projectPoint(point);
  const {size,crop,cropWidth,panelTop,panelHeight,modelHeight}=view;
  const offsets=[[0,0],[-1,0],[1,0],[0,-1],[0,1]];
  const inside=(p,max)=>p>=0&&p<max;
  const sheet=p=>[(p[0]*size-crop[0])*cropWidth/crop[2],panelTop+(p[1]*size-crop[1])*panelHeight/crop[3]];
  const pixel=uv&&sheet(uv);
  if(uv&&view.vp){
    const a=i=>point[0]*view.vp[i]+point[1]*view.vp[i+4]+point[2]*view.vp[i+8]+view.vp[i+12],w=a(3);
    if(w<=0||Math.hypot(.5+.5*a(0)/w-uv[0],.5-.5*a(1)/w-uv[1])>1e-5)
      throw Error('Visible camera projection and actual shader uniform disagree');
  }
  if(!uv||!uv.every(p=>inside(p,1))||!inside(pixel[0],cropWidth)||!inside(pixel[1]-panelTop,panelHeight))
    return {visible:false,kind:'out-of-view',projected:pixel,xy:null};
  const sampled=[];
  for(const [dx,dy] of offsets){
    const x=(Math.floor(uv[0]*size)+.5+dx)/size,y=(Math.floor(uv[1]*size)+.5+dy)/size;
    if(!inside(x,1)||!inside(y,1))continue;
    const hit=renderer.pickElasticLeaf(x,y);
    if(hit?.mesh===plan.mesh&&hit.primitive===plan.primitive&&hit.triangle===plan.triangle){
      const delta=Math.hypot(...hit.point.map((v,i)=>v-point[i]));
      if(delta<modelHeight*.007){
        return {visible:dx||dy?null:true,kind:dx||dy?'surface-neighbor':'surface-pixel',projected:pixel,xy:dx||dy?null:pixel,
          witnessPixel:sheet([x,y]),winningTriangle:hit.triangle,winningBarycentric:Array.from(hit.barycentric),
          materialDistanceMm:1000*delta};
      }
    }
    // Record occlusion only for a solid foreground region spanning the pixel
    // and its neighbors. Adjacent triangles on the tail alone are ambiguous.
    sampled.push(hit?'tail':renderer.contactAt(x,y)?.part??null);
  }
  const solid=sampled.length===5&&sampled.every(p=>p===sampled[0])&&['head','body','prop'].includes(sampled[0]);
  return {visible:solid?false:null,kind:solid?'foreground-region':'unresolved-pixel',
    ...(solid?{foreground:sampled[0]}:{}),projected:pixel,xy:null};
}
