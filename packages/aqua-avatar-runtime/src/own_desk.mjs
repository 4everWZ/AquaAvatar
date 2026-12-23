/** Same finite model-space desk geometry for render and conservative certificates.
 * Rounded board lies INSIDE its original calibrated slab, with no changed outer dimensions.
 * Each straight leg is a solid box reaching the actual virtual ground y=0.
 */
export function ownDesk(table,design='rear-cantilever',scale=1,sledSpans=null){
 const {xMin,xMax,y,zMin,zMax,thickness}=table??{};
 // Equivalent local-space intervals can straddle a decimal minimum after translation. This metre tolerance is for dimension admission only; render and contact use the unmodified bounds.
 const dimensionRoundoff=1e-12;
 if(![xMin,xMax,y,zMin,zMax,thickness].every(Number.isFinite)||xMax-xMin<.20-dimensionRoundoff||zMax-zMin<.10-dimensionRoundoff||y<=thickness||thickness<=0)return null;
 if(!Number.isFinite(scale)||scale<=0)return null;const r=.006*scale,legHalf=.006*scale,footHalf=.009*scale,footH=.012*scale,inset=.013*scale;
 const box=(id,x0,x1,y0,y1,z0,z1,color)=>({id,shape:'box',bounds:{xMin:x0,xMax:x1,y:y1,zMin:z0,zMax:z1,thickness:y1-y0},color});
 const board={id:'board',shape:'rounded-box',radius:r,bounds:{xMin,xMax,y,zMin,zMax,thickness},color:[.15,.22,.47],rim:[1,.78,.4]};
 const pieces=[board];
 if(!['four-leg','rear-cantilever'].includes(design))return null;
 for(const [ix,x] of [[0,xMin+inset],[1,xMax-inset]])for(const [iz,z] of [[0,zMin+inset],[1,zMax-inset]]){
  if(design==='rear-cantilever'&&iz===0)continue;
  pieces.push(box('leg-'+ix+iz,x-legHalf,x+legHalf,footH,y-thickness,z-legHalf,z+legHalf,[.15,.22,.47]));
  if(design==='four-leg')pieces.push(box('foot-'+ix+iz,x-footHalf,x+footHalf,0,footH,z-footHalf,z+footHalf,[1,.78,.4]));
  else{
   const span=sledSpans?.[ix]??[zMin+inset-footHalf,z+footHalf];
   if(!Array.isArray(span)||span.length!==2||!span.every(Number.isFinite)||span[0]>=z-legHalf||span[1]<=z+legHalf)return null;
   pieces.push(box('sled-'+ix,x-footHalf,x+footHalf,0,footH,span[0],span[1],[1,.78,.4]));
  }
 }
 // The full rounded cap is contained in board.bounds (collision proof).
 // This center strip is wholly real material, including z-front/back. Independent support
 // measurement rules out a witness on its clipped round corners.
 const contactBounds={xMin:xMin+r,xMax:xMax-r,y,zMin,zMax,thickness};
 return {pieces,contactBounds,groundY:0};
}


/** Actual visible triangles, generated directly from the certified piece bounds.
 * Four rounded plan-view corners, flat top and bottom; upper surface is never beveled
 * below the calibrated support height. Outer AABB is the conservative collision cert.
 */
export function ownDeskMesh(geo){
 if(!geo?.pieces?.length)return null;
 const vertices=[],groups=[];
 function prism(bounds,color,radius=0){
  const {xMin:x0,xMax:x1,y:y1,zMin:z0,zMax:z1,thickness:t}=bounds,y0=y1-t,cx=(x0+x1)/2,cz=(z0+z1)/2;
  const ring=[];
  if(radius){
   for(const [x,z,a] of [[x1-radius,z1-radius,0],[x0+radius,z1-radius,Math.PI/2],[x0+radius,z0+radius,Math.PI],[x1-radius,z0+radius,Math.PI*1.5]])
    for(let i=0;i<=6;i++){const theta=a+i*Math.PI/12;ring.push([x+radius*Math.cos(theta),z+radius*Math.sin(theta)]);}
  }else ring.push([x1,z1],[x0,z1],[x0,z0],[x1,z0]);
  const start=vertices.length/6,pt=(p,y)=>[p[0],y,p[1]],tri=(a,b,c,n)=>{for(const v of [a,b,c])vertices.push(...v,...n);};
  for(let i=0;i<ring.length;i++){
   const a=ring[i],b=ring[(i+1)%ring.length],dx=b[0]-a[0],dz=b[1]-a[1],len=Math.hypot(dx,dz),n=[dz/len,0,-dx/len];
   tri([cx,y1,cz],pt(b,y1),pt(a,y1),[0,1,0]);
   tri([cx,y0,cz],pt(a,y0),pt(b,y0),[0,-1,0]);
   tri(pt(a,y0),pt(a,y1),pt(b,y1),n);tri(pt(a,y0),pt(b,y1),pt(b,y0),n);
  }
  groups.push({start,count:vertices.length/6-start,color});
 }
 for(const piece of geo.pieces){
  const b=piece.bounds;
  if(piece.shape==='rounded-box'){
   // Gold band integral to the same body, not a separate protrusion.
   const rim=Math.min(piece.radius/3,b.thickness/4);
   prism({...b,y:b.y-b.thickness+rim,thickness:rim},piece.rim,piece.radius);
   prism({...b,thickness:b.thickness-rim},piece.color,piece.radius);
  }else prism(b,piece.color);
 }
 return {vertices:new Float32Array(vertices),groups};
}
