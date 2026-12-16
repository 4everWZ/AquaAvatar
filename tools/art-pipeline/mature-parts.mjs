// Authoring coordinates are half-resolution pixels of the upright view.
// Each cut keeps its original canvas offset in the Layout, including on export.
export async function paintParts(resolve) {
  const load = async name => {
    const image = new Image();
    image.src = resolve(name);
    await image.decode();
    return image;
  };
  const [rear, clothing, ears, face, eyes, bangs, art] = await Promise.all(
    [...[1,2,3,4,5,6].map(n=>'layers-01/0'+n+'.png'),'views-01/01.png'].map(load));
  const canvas = { width:640, height:720 };
  const layers = [];
  function draw(id,[x,y,w,h],fn) {
    const element=document.createElement('canvas');
    element.width=w*2;
    element.height=h*2;
    const ctx=element.getContext('2d',{willReadFrequently:true});
    ctx.scale(2,2);
    ctx.translate(-x,-y);
    fn(ctx,img=>ctx.drawImage(img,1020,0,1020,1312,0,0,510,656));
    layers.push({id,rect:{left:x+65,top:y+40,width:w,height:h},
      image:{width:w*2,height:h*2,path:id+'.png'},rgba:element.toDataURL().split(',')[1]});
  }
  // The same fin passes behind the head. The rear section remains visible
  // through the moving silhouette after the temple covers the bow.
  draw('BehindWest',[7,224,138,150],(_,stamp)=>stamp(ears));
  draw('BehindEast',[365,224,138,150],(_,stamp)=>stamp(ears));
  draw('Cascade',[0,78,510,535],(ctx,stamp)=>{
    stamp(rear);
    ctx.globalCompositeOperation='destination-over';
    const strand=ctx.createLinearGradient(0,245,0,530);
    strand.addColorStop(0,'#192654');strand.addColorStop(.48,'#3253a4');strand.addColorStop(1,'#81d4ff');
    ctx.fillStyle=strand;
    ctx.fill(new Path2D('M135 208 C118 286 27 312 50 335 Q62 349 114 313 Q54 357 45 335 C26 310 110 279 135 208Z'));
    ctx.fill(new Path2D('M143 337 C91 407 91 436 19 448 Q74 445 95 408 Q126 364 143 337Z'));
    ctx.fill(new Path2D('M368 298 C398 344 469 357 432 415 Q426 423 437 412 C464 369 418 337 368 298Z'));
    // Cover the space revealed behind the jaw and shoulders on a turn.
    const light=ctx.createLinearGradient(110,0,390,0);
    for (const [loc,c] of [[0,'#415eaa'],[.22,'#29427d'],[.5,'#17275a'],[.78,'#29427d'],[1,'#415eaa']]) {
      light.addColorStop(loc,c);
    }
    ctx.fillStyle=light;
    ctx.beginPath();
    ctx.moveTo(255,100);
    ctx.bezierCurveTo(135,100,127,173,127,286);
    ctx.bezierCurveTo(122,421,41,479,44,593);
    ctx.quadraticCurveTo(244,642,466,593);
    ctx.bezierCurveTo(469,479,388,421,383,286);
    ctx.bezierCurveTo(383,173,376,100,255,100);
    ctx.fill();
  });
  draw('Shoulders',[36,332,440,310],(ctx,stamp)=>{
    ctx.save();
    ctx.clip(new Path2D('M0 411 L219 411 L221 403 Q255 433 289 403 L291 411 H510 V656 H0Z'));
    stamp(clothing);
    ctx.restore();
    ctx.globalCompositeOperation='destination-over';
    const shade=ctx.createLinearGradient(0,358,0,418);
    shade.addColorStop(0,'#9f5260'); shade.addColorStop(.7,'#d9837c');shade.addColorStop(1,'#f7b8a6');
    ctx.fillStyle=shade;
    ctx.strokeStyle='#653137';ctx.lineWidth=1.8;
    const neck=new Path2D('M212 340 Q222 385 221 418 L289 418 Q288 382 298 340Z');
    ctx.stroke(neck);ctx.fill(neck);
  });
  const sockets = [['R',203],['L',307]];
  const socket = new Path2D('M-46 1 Q-31 -22 -2 -23 Q30 -26 33 3 Q34 22 1 22 Q-28 22 -46 1Z');
  function eye(ctx, side, mid) {
    ctx.translate(mid,295);
    if(side==='L')ctx.scale(-1,1);
  }
  draw('Cheeks',[145,140,220,285],(ctx,stamp)=>{
    ctx.clip(new Path2D('M144 120 H366 V364 Q322 383 286 397 Q261 413 255 413.5 Q248 413 224 397 Q188 378 144 365Z'));
    stamp(face);
    for(const [side,mid] of sockets){
      ctx.save();
      eye(ctx,side,mid);
      const light=ctx.createLinearGradient(0,-28,0,24);
      light.addColorStop(0,'#ffecdf');light.addColorStop(.66,'#ffecde');light.addColorStop(1,'#ffdfcf');
      ctx.fillStyle=light;
      ctx.fill(socket);
      ctx.restore();
    }
  });
  for (const [side,mid] of sockets) {
    draw('White'+side,[mid-48,268,96,52],(ctx,stamp)=>{
      const local=ctx.getTransform();
      eye(ctx,side,mid);
      ctx.clip(socket);
      ctx.setTransform(local);
      stamp(face);
    });
  }
  draw('IrisR',[170,270,65,55],(_,stamp)=>stamp(eyes));
  draw('IrisL',[275,270,65,55],(_,stamp)=>stamp(eyes));
  for(const [side,mid] of sockets){
    draw('Lid'+side,[mid-47,260,94,64],(ctx)=>{
      eye(ctx,side,mid);
      ctx.fillStyle='#502538';
      ctx.fill(new Path2D('M-42 0 Q-33 4 -25 0 Q8 -10 28 8 Q9 -2 -22 5 Q-34 8 -42 0Z'));
      for (const x of [-31,-23,-15]) {
        ctx.fill(new Path2D('M'+x+' 4 q-6 -2 -6 -8 q3 4 11 5Z'));
      }
    });
  }
  draw('Mouth',[221,341,70,53],(ctx,stamp)=>{
    ctx.clip(new Path2D('M230 356 Q235 351 255 352 Q275 351 280 356 Q280 380 255 385 Q230 380 230 356Z'));
    stamp(art);
  });
  // The free end and the root intersect only over the white hairband.
  const loop = new Path2D('M78 10 H274 V80 L260 81 Q253 55 214 62 L125 111 V140 H78Z');
  draw('Fringe',[73,62,364,510],(ctx,stamp)=>{
    stamp(bangs);ctx.globalCompositeOperation='destination-out';ctx.translate(0,-4);ctx.fill(loop);
  });
  draw('Ahoge',[82,19,205,123],(ctx,stamp)=>{
    ctx.clip(loop);stamp(bangs);
  });
  draw('FinWest',[7,224,138,150],(_,stamp)=>stamp(ears));
  draw('FinEast',[365,224,138,150],(_,stamp)=>stamp(ears));
  return {canvas,layers};
}
