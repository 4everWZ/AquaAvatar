import { paintExpression } from './expression.mjs';

function surface(width, height) {
  const el = document.createElement('canvas');
  el.width = width;
  el.height = height;
  return el.getContext('2d');
}

export async function readAtlas(resolve, name) {
  const img = new Image();
  img.src = resolve(name);
  await img.decode();
  return img;
}

// The two right profiles were painted with a reversed outer arc. Detach the
// free end at the hairband and tuck it behind the crown. Never mirror the face.
function orientCurl(bg, fg, curl) {
  const {axis, split, tip} = curl;
  const w = bg.canvas.width, s = w/500;
  const part = surface(w, Math.ceil(164*s));
  const stem = Math.round((axis-21)*s), cut = Math.round(split*s);
  for (const ctx of [bg,fg]) {
    part.drawImage(ctx.canvas,0,0);
    ctx.clearRect(stem,0,w,cut);
    ctx.clearRect(Math.round(tip*s),0,w,part.canvas.height);
  }
  part.clearRect(0,0,stem,part.canvas.height);
  part.clearRect(0,cut,Math.round(tip*s),part.canvas.height);
  fg.save();
  fg.globalCompositeOperation = 'destination-over';
  fg.translate(Math.round(2*axis*s),0);
  fg.scale(-1,1);
  fg.drawImage(part.canvas,0,0);
  fg.restore();
}

function splitNeck(bg, torso, fg, {line,neck}, backHair, outfit) {
  const s = bg.canvas.width / 500;
  // The generated front-hair mask sometimes covers exposed neck. Leave
  // warm skin to the underlying plate when detaching the locks.
  const y = Math.round(362*s), h = Math.round(130*s);
  const strip = fg.getImageData(0,y,fg.canvas.width,h);
  const pixels = strip.data;
  for (let i=0;i<pixels.length;i+=4) {
    if (pixels[i]>pixels[i+2]+8) pixels[i+3] = 0;
  }
  fg.putImageData(strip,0,y);
  const cut = new Path2D();
  cut.moveTo(line[0][0]*s,0);
  for (const [x,y] of line) cut.lineTo(x*s,y*s);
  cut.lineTo(line.at(-1)[0]*s,0);
  cut.closePath();
  torso.drawImage(bg.canvas,0,0);
  torso.globalCompositeOperation = 'destination-out';
  torso.fill(cut);
  const [left,right] = neck;
  torso.save();
  torso.beginPath();
  torso.rect((left-30)*s,308*s,(right-left+60)*s,106*s);
  torso.clip();
  torso.lineWidth = 3*s;
  torso.stroke(cut);
  torso.restore();
  torso.globalCompositeOperation = 'destination-over';
  // Extend the occluded throat and the painted hair beneath the jaw.
  const shade = torso.createLinearGradient(0,366*s,0,403*s);
  shade.addColorStop(0,'#9e5962');
  shade.addColorStop(1,'#e19d96');
  torso.fillStyle = shade;
  torso.beginPath();
  torso.ellipse((left+right)*s/2,366*s,(right-left)*s*.57+6*s,52*s,0,0,Math.PI*2);
  torso.fill();
  torso.save();
  torso.beginPath();
  torso.rect(0,410*s,torso.canvas.width,torso.canvas.height);
  torso.clip();
  outfit(torso);
  torso.restore();
  // Keep the coloured edge of the old chin on the *occluded* side of the
  // new seam. The rear-hair plate carries a faint duplicate of this edge.
  const undercoat = torso.createLinearGradient(left*s,320*s,right*s,395*s);
  undercoat.addColorStop(0,'#27386b');
  undercoat.addColorStop(1,'#4964a9');
  torso.fillStyle = undercoat;
  torso.beginPath();
  const extent = right-left;
  const chin = line.reduce((a,b)=>a[1]>b[1]?a:b);
  const from = extent<30 ? left-15 : Math.min(chin[0]-28,left-15);
  const to = extent<30 ? right+15 : Math.max(chin[0]+28,right+15);
  torso.roundRect(from*s,310*s,(to-from)*s,108*s,14*s);
  torso.fill();
  backHair(torso);
  torso.clearRect(0,0,torso.canvas.width,272*s);
  const head = new Path2D(cut);
  head.rect(0,302*s,bg.canvas.width,-302*s);
  bg.globalCompositeOperation = 'destination-in';
  bg.fill(head);
  bg.globalCompositeOperation = 'source-over';
}

// Keep the original pigments. Use the separated artwork for coverage and
// hidden regions only, so the independently generated layers cannot repaint
// visible eyes, skin, jewellery or line art.
export function bindKey(key, atlas, plates, spec) {
  const width = atlas.width / key.count;
  const height = atlas.height;
  const x = key.index * width;
  const w = 800;
  const h = Math.round(height * w / width);
  const scale = w/width;
  const bg = surface(w,h), fg = surface(w,h), torso = surface(w,h);
  const stamp = (ctx, image) => ctx.drawImage(image, -key.index*w,0,w*key.count,h);
  stamp(bg, atlas);
  if (plates) {
    const [hair, garment, ears, skin, fringe] = plates;
    for (const image of [fringe, ears]) stamp(fg,image);
    // Remove the complete antialiased ear silhouette before copying its
    // colour. Subtracting the final alpha alone leaves a second fine outline.
    const matte = surface(w,h);
    for (let i=0;i<7;i++) matte.drawImage(fg.canvas,0,0);
    fg.globalCompositeOperation = 'source-in';
    stamp(fg,atlas);
    bg.globalCompositeOperation = 'destination-out';
    bg.drawImage(matte.canvas,0,0);
    const fill = surface(w,h);
    for (const image of [hair,garment]) stamp(fill,image);
    fill.save();
    fill.beginPath();
    fill.rect(0,0,w,365*w/500);
    fill.clip();
    stamp(fill,skin);
    fill.restore();
    fill.globalCompositeOperation = 'destination-in';
    fill.drawImage(matte.canvas,0,0);
    bg.globalCompositeOperation = 'destination-over';
    bg.drawImage(fill.canvas,0,0);
    bg.globalCompositeOperation = 'source-over';
    splitNeck(bg,torso,fg,key.jaw,ctx=>stamp(ctx,hair),ctx=>stamp(ctx,garment));
    if (key.curl) orientCurl(bg,fg,key.curl);
  }
  // Only upload the changing facial rectangle, in its original coordinate
  // system. Keep a clean copy to undo a blink without smearing the next frame.
  const left = Math.floor((Math.min(spec.mouth[0], ...spec.eyes.map(e=>e.columns[0][0]))-x)*scale)-30;
  const right = Math.ceil((Math.max(spec.mouth[0]+spec.mouth[2],...spec.eyes.map(e=>e.columns.at(-1)[0]))-x)*scale)+30;
  const top = Math.floor(h*.365);
  const clean = surface(right-left, Math.ceil(h*.625)-top);
  clean.drawImage(bg.canvas,-left,-top);
  const patch = surface(clean.canvas.width, clean.canvas.height);
  let last = '';
  const layer = { canvas:bg.canvas, patch:patch.canvas, left, top };
  function express(pose) {
    const names = ['blink','speech','smile','gazeX','gazeY'];
    const values = names.map(k=>Math.round(pose[k]*60)/60);
    const signature = values.join(',');
    if (signature === last) return;
    patch.clearRect(0,0,patch.canvas.width,patch.canvas.height);
    patch.drawImage(clean.canvas,0,0);
    patch.save();
    patch.setTransform(scale,0,0,scale,-x*scale-left,-top);
    paintExpression(patch, atlas, spec, Object.fromEntries(names.map((k,i)=>[k,values[i]])));
    patch.restore();
    // The foreground lock occludes the far eyelid at three-quarter angles.
    bg.clearRect(left,top,patch.canvas.width,patch.canvas.height);
    bg.drawImage(patch.canvas,left,top);
    layer.changed = true;
    last = signature;
  }
  return { ...key, height:height/width*500, express, base:layer, torso:{canvas:torso.canvas}, fringe:{canvas:fg.canvas},
    thumbnail(canvas) {
      const ctx = canvas.getContext('2d');
      const size = Math.min(canvas.width/width,canvas.height/height);
      ctx.clearRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(atlas,x,0,width,height,(canvas.width-width*size)/2,(canvas.height-height*size)/2,
        width*size,height*size);
    },
  };
}
