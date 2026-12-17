"""Build the local 07 comparison. Reads alpha bounds and references private PNGs in place."""

import json
from pathlib import Path

from PIL import Image

OUT = Path(__file__).resolve().parents[3] / ".local/reviews/tail-07"
VIEWS = ("front", "angle", "side", "back-angle", "rear")
# Ground line and the top of each drawn character, including the antenna.
# The five views are not equally spaced in either illustration.
SHEETS = {
    "mature": ((9, 649), ((102, 399), (395, 668), (668, 913), (895, 1140), (1140, 1418))),
    "chibi": ((18, 595), ((46, 362), (376, 681), (682, 950), (916, 1188), (1188, 1498))),
}


def bounds(path):
    with Image.open(path) as image:
        # Exclude the soft edges of contact shadows.
        box = image.getchannel("A").point(lambda a: 255 if a > 96 else 0).getbbox()
        if not box or min(box[:2]) < 1 or box[2] >= image.width or box[3] >= image.height:
            raise ValueError(f"Clipped or missing silhouette in {path.name}")
        x, y, end, foot = box
    return [x, y, end-x, foot-y]


def inspect_sheet(kind):
    (top, floor), slices = SHEETS[kind]
    result = []
    for view, (left, right) in zip(VIEWS, slices, strict=True):
        result.append([[left, top, right-left, floor-top], bounds(OUT / kind / f"{view}.png")])
    old = OUT.parent / "tail-06" / kind / "side.png"
    result.append(bounds(old) if old.exists() else None)
    result.append((old.parent / "root-side.png").exists())
    return result


def traces():
    turn = json.loads((OUT / "mature/check.json").read_text(encoding="utf8"))
    walk = json.loads((OUT / "chibi/geometry.json").read_text(encoding="utf8"))
    if turn["failed_samples"] or len(turn["drive"]) != 75 or len(walk) != 31:
        raise ValueError("Check the animated geometry before building the review")
    return {
        "turn": [[round(d["lag"][0]*1000, 1), d["sticking"], 0] for d in turn["drive"]],
        "walk": [[round(d["dy_m"]*1000, 1), d["sticking"], round(d["travel_m"]*d["px_per_m"], 3)]
                 for d in walk[:-1]],
    }


PAGE = """<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Aqua · 鲸尾 07</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#172e52;background:#f3f6fb;font:15px/1.55 "Segoe UI","Microsoft YaHei",sans-serif}
main{max-width:1280px;padding:24px;margin:auto}
header,.flex,nav,footer,.bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
header,footer{justify-content:space-between}h1,h2,p{margin:0}h1{font-size:26px;letter-spacing:1px}
small{font-size:12px;color:#3569aa;letter-spacing:2px;font-weight:650}h2{font-size:18px}
button,a{font:inherit;cursor:pointer;border:1px solid #d3dfef;border-radius:9px;color:#254675;background:white;padding:7px 14px;text-decoration:none}
button:hover,a:hover{border-color:#346bb8}button:focus-visible,a:focus-visible{outline:3px solid #69a6ff}
button[aria-pressed=true],#play,.try{background:#1e509a;color:white;border-color:#1e509a}
button:disabled{cursor:wait;opacity:.6}nav{padding:17px 0}
section{background:white;border:1px solid #d9e4f1;border-radius:15px;padding:18px}
section[hidden],button[hidden],.flex[hidden],.bar[hidden]{display:none}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
figure{min-width:0;margin:0}
figcaption{margin:0 0 9px;color:#436187;font-weight:600;font-size:15px}
canvas{display:block;width:100%;border-radius:8px;background:#f1f5fb}
#problem canvas{background:#1a1a1a}
#runs{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
#runs h2{grid-column:1/-1;font-size:16px;letter-spacing:.2px}
#runs h2:nth-of-type(2){margin-top:9px}
#runs figcaption{font-size:14px;margin-bottom:6px}#runs canvas{border:1px solid #e1e8f3}
#placement>.flex{justify-content:space-between;margin-top:12px}#placement p{margin:0}#placement #rootNote{margin-top:14px}
.bar{margin-top:14px;gap:12px}
input{flex:1;min-width:72px;cursor:pointer;accent-color:#1e509a}
output{font-variant-numeric:tabular-nums;min-width:60px;text-align:right;color:#36629f}
p{font-size:14px;color:#496182;margin-top:13px}
#plates{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:7px;margin-top:12px}
#plates h3{font-size:14px;text-align:center;margin:0 0 6px;color:#365481}
#plates canvas{border-radius:6px}
#deck .flex{justify-content:space-between}
#deck .flex b{font-size:14px;font-weight:500;color:#4c6281}
#motion canvas{max-height:62vh;object-fit:contain}
footer{margin-top:16px;font-size:14px;color:#47618a}
footer a{border:0;background:none;padding:0 4px}
@media(max-width:760px){main{padding:10px}section{padding:10px}button,a{font-size:14px;padding:6px 9px}
 .grid{grid-template-columns:1fr}#runs,#plates{grid-template-columns:repeat(2,minmax(0,1fr))}
 header{gap:10px}.bar{gap:7px}#motion .grid{grid-template-columns:1fr 1fr}}
</style>
<main>
<header>
<div><small>AQUA &nbsp; / &nbsp; BLENDER &nbsp; 07</small><h1>鲸尾的弧度与落点</h1></div>
<div class="flex"><a href="mature/mature.blend">Mature 工程 ↗</a><a href="chibi/chibi.blend">Chibi 工程 ↗</a><a class="try" href="play.html">推一下尾鳍 ↗</a></div>
</header>
<nav>
<button data-tab="placement">长度和落点</button><button data-tab="waist">尾根和腰后</button><button data-tab="fix">红框复核</button><button data-tab="mature">Mature 五视图</button>
<button data-tab="chibi">Chibi 五视图</button>
<button data-tab="turn">Mature 回望</button><button data-tab="walk">Chibi 步态</button>
</nav>
<section id="placement">
 <div id="runs"></div>
 <div class="flex"><p>同一角色按全身高度对齐。横线标出鞋底，留意尾叶贴地的长度和两端的弧度。</p>
 <button id="change">切到后斜侧</button></div>
 <p id="rootNote" hidden>Mature 在腰结下方增加了尾根厚度，两侧裙片向外让开。Chibi 的尾根贴合骨盆，腰封下缘沿着尾根收口。</p>
</section>
<section id="problem" hidden>
 <div class="grid">
  <figure><figcaption>反馈截图 · 鞋跟后方有突起</figcaption><canvas id="issue" width="1196" height="778"></canvas></figure>
  <figure><figcaption id="fixLabel">07 · 斜侧 45°</figcaption><canvas id="corrected" width="1196" height="778"></canvas></figure>
 </div>
 <div class="bar">
  <button id="home">回到 45°</button><input aria-label="Mature 旋转角度" type="range" min="0" max="180" step="5" value="45" id="azimuth"><output id="degree">45°</output>
 </div>
 <p>拖动角度看鞋跟后的内缘。沿浅色腹面往下，尾柄向身后转，顺势过渡到两片尾叶。共 37 个实渲机位，每格 5°。</p>
</section>
<section id="deck" hidden>
 <div class="flex"><h2 id="heading"></h2><b>上排 · 轮廓参考图　/　下排 · Blender 07</b><button id="full">看全身</button></div>
 <div id="plates"></div>
 <p id="notes"></p>
</section>
<section id="motion" hidden>
 <div class="grid">
  <figure><figcaption id="scene"></figcaption><canvas width="800" height="900" id="actor"></canvas></figure>
  <figure><figcaption id="lag"></figcaption><canvas width="800" height="900" id="close"></canvas></figure>
 </div>
 <div class="bar"><button id="play">播放</button><button id="slow" aria-pressed="false">半速</button>
 <input id="time" type="range" min="0" value="0" aria-label="动作帧号"><output id="num"></output></div>
 <p id="notice"></p>
</section>
<footer><span>透明离线试片 · 未替换桌宠</span><div class="flex">
 <a href="../../source-assets/tail-06/mature-placement.png">Mature 摆放</a>
 <a href="../../source-assets/tail-06/chibi-placement.png">Chibi 摆放</a>
 <a href="../../source-assets/tail-06/mature.png">Mature 五视图</a>
 <a href="../../source-assets/tail-06/chibi.png">Chibi 五视图</a>
 <a href="../tail-06/index.html">06 对照</a></div></footer>
</main>
<script>
const $=id=>document.getElementById(id)
const src='../../source-assets/tail-06/'
const crop=__CROP__
const response=__MOTION__
const views=['front','angle','side','back-angle','rear']
const pool=new Map()
function load(url){
 if(!pool.has(url)){
  const img=new Image();img.src=url
  pool.set(url,img.decode().then(()=>img))
 }
 return pool.get(url)
}
function draw(canvas,img,x,y,w,h,color){
 const c=canvas.getContext('2d')
 c.imageSmoothingQuality='high'
 c.fillStyle=color
 c.fillRect(0,0,canvas.width,canvas.height)
 c.drawImage(img,x,y,w,h)
}
let current,full=false,revision=0,angleID=0,frame=0,playing=0,slow=false,frames=[],start,offset
let reverse=false
async function placement(id){
 const grid=document.createDocumentFragment()
 const side=reverse?3:1,waist=current==='waist'
 $('placement').querySelector('.flex').hidden=waist
 $('rootNote').hidden=!waist
 for(const k of ['mature','chibi']){
  const isQ=k==='chibi'
  const title=document.createElement('h2')
  title.textContent=isQ?'Chibi　短厚尾柄，尾叶贴地展开':'Mature　尾根饱满，向后拖长，尾尖轻抬'
  grid.append(title)
  if(waist)title.textContent=isQ?'Chibi　骨盆跟随与腰封下缘':'Mature　后腰承托与裙口'
  const previous=crop[k][5]
  const old='../tail-06/'+k+'/'
  const paths=waist?
   [crop[k][6]?old+'root-side.png':k+'/side.png',...['side','angle','rear'].map(a=>k+'/root-'+a+'.png')]:
   [src+k+'-placement.png',previous?old+'side.png':k+'/rear.png',k+'/side.png',k+'/'+views[side]+'.png']
  const labels=waist?
   [crop[k][6]?'06 · 正侧':'全身 · 正侧','07 · 正侧','07 · 后斜侧','07 · 背面']:
   ['摆放参考',previous?'06 · 正侧':'07 · 背面','07 · 正侧',reverse?'07 · 后斜侧':'07 · 前斜侧']
  const images=await Promise.all(paths.map(load))
  if(id!==revision)return
  images.forEach((im,i)=>{
   const card=document.createElement('figure')
   const label=document.createElement('figcaption')
   label.textContent=labels[i]
   const cv=document.createElement('canvas');cv.width=720;cv.height=560
   if(waist){
    cv.height=540
    const s=Math.min(720/im.width,540/im.height)
    draw(cv,im,360-s*im.width/2,270-s*im.height/2,s*im.width,s*im.height,i?'#eaf2ff':'#f1f3f7')
   }else if(i===0){
    const scale=isQ?1.96:1.9
    const x=isQ?520:510,y=isQ?762:769
    draw(cv,im,360-scale*x,280-scale*y,im.width*scale,im.height*scale,'white')
   }else{
    const [x,y,w,h]=[null,previous||crop[k][4][1],crop[k][2][1],crop[k][side][1]][i]
    const height=Math.min(isQ?894:1070,...crop[k].slice(0,5).map(([,b])=>674*b[3]/b[2]),previous?674*previous[3]/previous[2]:Infinity)
    const scale=height/h
    draw(cv,im,360-scale*(x+w/2),535-scale*(y+h),im.width*scale,im.height*scale,i===1&&previous?'#f1f3f7':'#eaf2ff')
    const ctx=cv.getContext('2d')
    ctx.fillStyle='#93adc9';ctx.fillRect(0,536,720,2)
   }
   card.append(label,cv);grid.append(card)
  })
 }
 $('runs').replaceChildren(grid)
 $('change').textContent=reverse?'切到前斜侧':'切到后斜侧'
}
$('change').onclick=()=>{reverse=!reverse;return placement(++revision)}
async function angle(){
 const d=+$('azimuth').value,id=++angleID
 const img=await load(d===45?'mature/angle.png':'mature/sweep/'+String(d).padStart(3,'0')+'.png')
 if(id!==angleID)return
 $('degree').textContent=d+'°'
 $('fixLabel').textContent='07 · '+d+'°'
 const w=1196,h=w*img.height/img.width
 draw($('corrected'),img,598-w/2,700-.969*h,w,h,'#1a1a1a')
}
$('azimuth').oninput=angle
$('home').onclick=()=>{$('azimuth').value=45;return angle()}
async function plates(key,id){
 const original=await load(src+key+'.png')
 const models=await Promise.all(views.map(v=>load(key+'/'+v+'.png')))
 if(id!==revision)return
 const isQ=key==='chibi'
 $('heading').textContent=isQ?'Chibi · 短尾柄与圆拱叶':'Mature · 加厚的尾根与长弧'
 $('notes').textContent=isQ?'检查腰结下的饱满体积、两叶间的浅缺口、尾尖上抬幅度与外缘收口。':'检查膝后厚度、踝后走向、腹白边界、分叉净空和两片长叶的走向。'
 $('notes').textContent+=' 五视图用于比较比例与细节。尾柄走向以新给的摆放参考为准。'
 $('plates').replaceChildren()
 $('full').textContent=full?'看尾部':'看全身'
 const height=full?(isQ?646:756):(isQ?370:438)
 const span=Math.min(isQ?590:714,...crop[key].slice(0,5).map(([,b])=>458*b[3]/b[2]))
 models.forEach((model,i)=>{
  const box=document.createElement('div')
  const title=document.createElement('h3')
  title.textContent=['正面','前斜侧','正侧','后斜侧','背面'][i]
  box.append(title)
  const sheet=document.createElement('canvas')
  sheet.width=480;sheet.height=height*2+6
  box.append(sheet);$('plates').append(box)
  const ctx=sheet.getContext('2d')
  ctx.imageSmoothingQuality='high'
  ;[original,model].forEach((img,k)=>{
   const [x,y,w,h]=crop[key][i][k]
   const scale=span/h
   const top=k*(height+6)
   const shift=240-(x+w/2)*scale
   ctx.save()
   ctx.fillStyle=k?'#edf2fa':'#fffafa';ctx.fillRect(0,top,480,height)
   const left=k?0:Math.max(0,shift+x*scale)
   ctx.beginPath();ctx.rect(left,top,k?480:Math.min(w*scale,480),height);ctx.clip()
   const baseline=top+height-26
   if(k===0){
    // The tip of the third pose extends underneath the fourth pose's hand.
    // Split those two crops in the gap above the flukes.
    if(i===2||i===3){
     const border=isQ?917:895
     const split=isQ?490:504
     const lower=isQ?950:913
     const left=i===2?x:border,right=i===2?border:x+w
     const bottom=i===2?x:lower
     ctx.drawImage(img,left,y,right-left,split-y,shift+left*scale,baseline-span,(right-left)*scale,(split-y)*scale)
     ctx.drawImage(img,bottom,split,x+w-bottom,y+h-split,shift+bottom*scale,baseline-(y+h-split)*scale,(x+w-bottom)*scale,(y+h-split)*scale)
    }else ctx.drawImage(img,x,y,w,h,shift+x*scale,baseline-span,w*scale,span)
   }else ctx.drawImage(img,shift,baseline-(y+h)*scale,img.width*scale,img.height*scale)
   ctx.restore()
  })
 })
}
$('full').onclick=()=>{full=!full;return plates(current,++revision)}
function pause(){
 cancelAnimationFrame(playing);playing=0
 $('play').textContent=(frame===frames.length-1)?'重播':'播放'
}
function seek(i){
 frame=Math.min(frames.length-1,i)
 const img=frames[frame], isQ=current==='walk'
 const w=isQ?910:652,h=w*img.height/img.width
 draw($('actor'),img,(isQ?316:357)-w/2,450-h/2,w,h,'#eff3fa')
 const scale=isQ?1210:1020
 const hh=scale*img.height/img.width
 draw($('close'),img,isQ?-317:-178,810-hh*(isQ ? .94 : .89),scale,hh,'#eff3fa')
 const [lag,stuck,travel]=response[current][frame]
 $('lag').textContent=(stuck?'停驻':'滑动')+'　·　'+(isQ?'向后滞后 ':'横向偏差 ')+lag.toFixed(1)+' mm'
 if(isQ){
  const ctx=$('close').getContext('2d')
  const zoom=scale/img.width
  ctx.fillStyle='#91a9c8';ctx.fillRect(0,829,800,2)
  for(let n=-4;n<11;n++){
   const x=(n*38+travel)*zoom
   ctx.fillStyle=n%3?'#91a9c8':'#36629f'
   ctx.fillRect(x,829,n%3?2:4,n%3?13:25)
  }
 }
 $('time').value=frame;$('num').textContent=(frame+1)+' / '+frames.length
}
function tick(t){
 const f=offset+Math.floor(Math.max(0,t-start)*(slow ? .015 : .03))
 if(f!==frame)seek(f)
 if(frame===frames.length-1)pause()
 else playing=requestAnimationFrame(tick)
}
$('time').oninput=e=>{seek(+e.target.value);pause()}
$('slow').onclick=()=>{
 slow=!slow;offset=frame;start=performance.now()
 $('slow').setAttribute('aria-pressed',slow)
}
$('play').onclick=()=>{
 if(playing)return pause()
 if(frame===frames.length-1)seek(0)
 offset=frame;start=performance.now()
 $('play').textContent='暂停';playing=requestAnimationFrame(tick)
}
async function show(key){
 const id=++revision;current=key;pause()
 for(const b of document.querySelectorAll('[data-tab]'))b.setAttribute('aria-pressed',b.dataset.tab===key)
 const isQ=key==='walk',moving=key==='turn'||isQ
 const comparing=key==='waist'||key==='placement'
 $('placement').hidden=!comparing
 $('problem').hidden=key!=='fix'
 $('deck').hidden=comparing||key==='fix'||moving
 $('motion').hidden=!moving
 if(comparing)return placement(id)
 if(key==='fix'){
  const prior=await load(src+'shoulder.png')
  draw($('issue'),prior,0,0,1196,778,'#1a1a1a')
  return angle()
 }
 if(!moving)return plates(key,id)
 $('play').disabled=$('time').disabled=true
 $('play').textContent='预载'
 $('scene').textContent=isQ?'Chibi · 换脚和摆尾':'Mature · 闻声回望'
 $('notice').textContent=isQ?'30 帧步行，镜头跟随身体。刻度按地面相对位移移动。第 07–11 格，鞋跟会挡住一部分尾柄。':'75 帧回望。横向偏差是尾鳍相对主动摆尾目标的位移。慢放第 11–20 帧，观察尾鳍先停住，再贴地滑动。'
 const group=isQ?'chibi':'mature'
 const items=Array.from({length:isQ?30:75},(_,i)=>group+'/motion/'+String(i+(isQ?0:1)).padStart(2,'0')+'.png')
 try{
  const images=await Promise.all(items.map(load))
  if(id!==revision)return
  frames=images;$('time').max=frames.length-1;seek(0)
  $('play').disabled=$('time').disabled=false;pause()
 }catch(e){if(id===revision)$('notice').textContent='无法打开动作序列，请检查本机帧文件。'}
}
for(const b of document.querySelectorAll('[data-tab]'))b.onclick=()=>show(b.dataset.tab)
document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()})
const tab=location.hash.slice(1)
show(['waist','fix','mature','chibi','walk','turn'].includes(tab)?tab:'placement')
</script>"""


if __name__ == "__main__":
    data = {kind: inspect_sheet(kind) for kind in SHEETS}
    html = PAGE.replace("__CROP__", json.dumps(data)).replace("__MOTION__", json.dumps(traces()))
    (OUT / "index.html").write_text(html, encoding="utf8")
