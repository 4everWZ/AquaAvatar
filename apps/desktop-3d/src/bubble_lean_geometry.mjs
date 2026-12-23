/** Convert ONLY an authorized native owner-relative DIP interval to the
 * existing forearm locator's relative physical pixel coordinates.
 * No window discovery, lease creation, movement, or contact inference.
 */
export function bubbleLeanGeometry({topDip,ownerDip,scale,viewport,canvas,dpr}){
 const ok=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(Number.isFinite);
 if(!ok(topDip,3)||!ok(ownerDip,2)||!ok(viewport,2)||!ok(canvas,4)||
    !Number.isFinite(scale)||scale<=0||!Number.isFinite(dpr)||Math.abs(dpr-scale)>1e-6)return null;
 const [w,h]=ownerDip,[vw,vh]=viewport,[x,y,cw,ch]=canvas,[lo,hi,top]=topDip;
 // Win32 client dimensions and WebView layout must describe the same space.
 // At most one physical pixel of rounding, never compensate with a guessed zoom.
 if(w<=0||h<=0||Math.abs(w-vw)*scale>1||Math.abs(h-vh)*scale>1||
    cw<=0||ch<=0||x<0||y<0||(x+cw-w)*scale>1||(y+ch-h)*scale>1||
    lo<0||hi>w||hi-lo<16||top<0||top>=h)return null;
 // The actual drawing canvas can be a smaller rectangle than the owner.
 const l=Math.max(lo,x),r=Math.min(hi,x+cw);
 if(r-l<16||top<y||top>=y+ch)return null;
 return{edge:[l*scale,top*scale,(r-l)*scale],body:[x*scale,y*scale,cw*scale,ch*scale],scale};
}
export function readBubbleLeanCanvas(topDip,ownerDip,scale,canvas){
 if(!canvas||typeof canvas.getBoundingClientRect!=='function')return null;
 const b=canvas.getBoundingClientRect();
 return bubbleLeanGeometry({topDip,ownerDip,scale,viewport:[innerWidth,innerHeight],
   canvas:[b.left,b.top,b.width,b.height],dpr:devicePixelRatio});
}
