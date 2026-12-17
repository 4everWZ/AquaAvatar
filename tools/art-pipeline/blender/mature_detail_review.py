"""Compare the two offline Blender models and the separate illustration references."""

import json
from pathlib import Path

from PIL import Image

OUT = Path(__file__).resolve().parents[3] / ".local/reviews/mature-detail-05"

HTML = """<!doctype html>
<html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Aqua · 立绘与 Blender 对照</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#f5f7fb;color:#1d3052;font:15px/1.55 "Segoe UI","Microsoft YaHei",sans-serif}
main{max-width:1280px;margin:auto;padding:22px 24px}
header,nav,footer,.controls{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
header,footer{justify-content:space-between}
h1,p{margin:0}
h1{font-size:24px;letter-spacing:.04em}
small{font-size:12px;letter-spacing:.16em;color:#4065a5;font-weight:700}
button,a{color:#1d417b;background:white;border:1px solid #d7e0ef;padding:7px 13px;
 border-radius:9px;font:inherit;text-decoration:none;cursor:pointer}
button:hover,a:hover{border-color:#4974b7}
button[aria-pressed=true],#play{background:#245399;border-color:#245399;color:white}
button:disabled{opacity:.5;cursor:wait}
nav{margin:18px 0 16px}
.right{margin-left:auto}
article{background:#fff;border:1px solid #dde6f0;border-radius:16px;overflow:hidden;min-width:0}
h2{margin:0;padding:12px 16px;font-size:16px;font-weight:600}
article:last-child h2{color:#184e9b}
#row{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
.tile{position:relative;overflow:hidden;height:clamp(380px,65vh,736px);background:linear-gradient(#f6f9ff,#e4ebf6)}
.dark .tile{background:#273653}
#row.close .tile{height:clamp(320px,47vh,500px)}
.tile img{position:absolute}
footer{margin-top:14px;color:#52637c;font-size:14px}
footer a{padding:3px 0;background:none;border:none}
.controls{margin-top:12px}
.controls[hidden]{display:none}
input{accent-color:#245399;flex:1;min-width:60px}
output{font-variant-numeric:tabular-nums}
@media(max-width:760px){
 main{padding:12px}#row{gap:6px;grid-template-columns:1fr 1fr}article:first-child{grid-column:1/-1}
 button,a{padding:6px 8px}h2{font-size:13px;padding:8px}
 .tile{height:46vh}#row.close .tile{height:28vh}
}
</style>
<main>
<header><div><small>AQUA &nbsp; / &nbsp; MODEL STUDY &nbsp; 05</small><h1>立绘与模型对照</h1></div>
<div><button id="dark" aria-pressed="false">深色底</button> <a id="blend" href="study/Aqua-Mature-05.blend">Blender 工程 ↗</a></div></header>
<nav>
 <button data-key="front">Mature 正面</button><button data-key="angle">斜侧</button>
 <button data-key="rear">背面</button><button data-key="portrait">脸与发饰</button>
 <button data-key="cuffs">手与袖口</button><button data-key="steps">鞋扣</button>
 <button data-key="turn">回望动作</button>
 <button data-key="q" class="right">Chibi 正面</button><button data-key="walk">Chibi 斜侧</button>
 <button data-key="cycle">步态</button>
</nav>
<div id="row">
 <article><h2></h2><div class="tile"><img alt="立绘参考"></div></article>
 <article><h2></h2><div class="tile"><img alt="修整前"></div></article>
 <article><h2></h2><div class="tile"><img alt="修整后"></div></article>
</div>
<div class="controls" hidden>
 <button id="play" disabled>播放</button><button id="slow" aria-pressed="false">半速</button>
 <input type="range" min="1" max="75" value="1" aria-label="动作帧号"><output>01 / 75</output>
</div>
<footer><p></p><a href="../mature-tail-04/index.html">尾柄与尾叶 ↗</a><a href="../chibi-detail-05/detail.png">Chibi 局部 ↗</a>
<a href="../chibi-tail-04/tapered/index.html">Chibi 04 步态 ↗</a></footer>
</main>
<script>
const $=s=>document.querySelector(s), tiles=[...document.querySelectorAll('article')]
const art='../../source-assets/mature/', a=art+'reading-5b/aqua-neutral-a.png'
const folded='../../rig-assets/mature/png/folded.png', q='../../source-assets/q/master.png'
const q5='../chibi-detail-05/'
const refs={
 front:[folded, '交叠手立绘', null, .91],
 angle:[folded,'交叠手立绘',null,.91],
 rear:[a,'正头 A · 背面',[656,8,332,960],.94],
 portrait:[a,'正头 A · 近景',[993,0,543,559]],
 cuffs:[a,'正头 A · 双手',[1250,775,285,248]],
 steps:[art+'atlas/aqua-outfit-01.png','服饰设定 · 鞋扣',[1320,706,216,226]],
 turn:[folded,'交叠手立绘',null,.83],
 q:[q,'Chibi 立绘母版'],
 walk:[q,'Chibi 立绘母版'],
 cycle:[q,'Chibi 立绘母版',null,.78]
}
const bounds=__VISIBLE__
const clips=__CLIPS__
for(const take of Object.values(clips))take.length=take.sources.length
let current, index=0, start, offset, handle=0, speed=1, clip
function fit(img){
 if(!img.naturalWidth)return
 const wrap=img.parentElement, w=wrap.clientWidth,h=wrap.clientHeight
 const [x,y,bw,bh]=img.fitBox||img.crop||[0,0,img.naturalWidth,img.naturalHeight]
 const aspect=['front','angle'].includes(current) ? .54 : .86
 const scale=img.fitBox?Math.min(w/aspect,h)*.91/bh:Math.min(w/bw,h/bh)*(img.ratio||1)
 Object.assign(img.style,{width:img.naturalWidth*scale+'px',height:img.naturalHeight*scale+'px',
  top:(h-bh*scale)/2-y*scale+'px',left:(w-bw*scale)/2-x*scale+'px',
  clipPath:img.fitBox?'none':'inset('+[y,img.naturalWidth-bw-x,img.naturalHeight-bh-y,x].map(v=>v*scale+'px').join(' ')+')'})
}
function set(i,src,title,crop,ratio){
 const tile=tiles[i],img=tile.querySelector('img')
 tile.querySelector('h2').textContent=title
 img.fitBox=['front','angle','q','walk'].includes(current)?bounds[src]:null
 img.crop=crop; img.ratio=ratio; img.onload=()=>fit(img); img.src=src
 if(img.complete)fit(img)
}
function seek(i){
 index=Math.min(i,clip.length-1)
 $('input').value=index+1
 $('output').textContent=String(index+1).padStart(2,'0')+' / '+clip.length
 clip.sources[index].forEach((src,n)=>set(n+1,src,clip.title[n]))
}
function pause(){
 cancelAnimationFrame(handle);handle=0
 $('#play').textContent=clip&&index===clip.length-1?'重播':'播放'
}
function tick(now){
 const next=offset+Math.floor(Math.max(0,now-start)*.03*speed)
 if(next!==index)seek(next)
 if(index===clip.length-1)pause()
 else handle=requestAnimationFrame(tick)
}
async function show(key){
 pause();current=key;clip=clips[key]
 const isQ=key==='q'||key==='walk'||key==='cycle'
 for(const b of document.querySelectorAll('[data-key]'))b.setAttribute('aria-pressed',b.dataset.key===key)
 $('#blend').href=isQ?q5+'aqua-q05-study.blend':'study/Aqua-Mature-05.blend'
 $('#row').classList.toggle('close',isQ||['portrait','steps','cuffs'].includes(key))
 $('.controls').hidden=!clip
 set(0,...refs[key])
 if(clip){
  $('input').max=clip.length
  seek(0)
  $('#play').disabled=true
  $('#play').textContent='预载'
  $('p').textContent=isQ?'30 帧原地步态，机位和模型同时改变。请在斜侧页单独比较模型。'
    :'固定透视 · 30 帧/秒 · 两版同步对照，嘴形预先设定。'
  if(!clip.frames){
   clip.frames=clip.sources.flat().map(src=>{
    const img=new Image();img.src=src;return img
   })
  }
  try{
   await Promise.all(clip.frames.map(img=>img.decode()))
   if(current===key){$('#play').disabled=false;pause()}
  }catch{if(current===key)$('#play').textContent='缺帧'}
 }else if(isQ){
  const img=key==='walk'?'angle':'front'
  set(1,q5+'before/'+img+'-512.png','04 尾形 · 同机位')
  set(2,q5+'after/'+img+'-512.png','05 · 细节试片')
  $('p').textContent='两版取同一走路姿势。正面检查比例，斜侧检查手、裙边和远侧尾叶。'
 }else{
  set(1,'prior/'+key+'.png','04 · 调整前')
  set(2,'study/'+key+'.png','05 · 调整后')
  $('p').textContent='两版模型使用同一机位与姿势时点。左侧立绘供核对设计，站姿和取景可能有差异。'
 }
}
for(const b of document.querySelectorAll('[data-key]'))b.onclick=()=>show(b.dataset.key)
$('#dark').onclick=()=>$('#dark').setAttribute('aria-pressed',document.body.classList.toggle('dark'))
$('#slow').onclick=()=>{
 speed=speed===1 ? .5 : 1
 $('#slow').setAttribute('aria-pressed',speed<1)
 offset=index; start=performance.now()
}
$('#play').onclick=()=>{
 if(handle)return pause()
 if(index===clip.length-1)seek(0)
 offset=index; start=performance.now(); handle=requestAnimationFrame(tick)
 $('#play').textContent='暂停'
}
$('input').oninput=e=>{seek(+e.target.value-1);pause()}
document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()})
window.addEventListener('resize',()=>document.querySelectorAll('img').forEach(fit))
show(Object.hasOwn(refs,location.hash.slice(1))?location.hash.slice(1):'front')
</script>"""


def visible(path):
    # Exclude the contact shadow from the height comparison. The renderer
    # keeps the entire original image, including the transparent ground.
    with Image.open(OUT / path) as image:
        box = image.getchannel("A").point(lambda a: 255 if a >= 128 else 0).getbbox()
    if not box:
        raise ValueError(f"Empty character in {path}")
    x, y, right, bottom = box
    return [x, y, right-x, bottom-y]


def main():
    clips = {
        "turn": dict(title=["04 · 透视", "05 · 透视"],
                     sources=[[f"../mature-tail-04/frames/32-{i:03d}.png", f"study/turn-{i:02d}.png"]
                              for i in range(1, 76)]),
        "cycle": dict(title=["04 · 长焦透视", "05 · 正交俯视"],
                      sources=[[f"../chibi-tail-04/tapered/frames/walk_{i:03d}.png",
                                f"../chibi-detail-05/walk/{i:02d}.png"] for i in range(30)]),
    }
    for take in clips.values():
        for pair in take["sources"]:
            for path in pair:
                if not (OUT / path).is_file():
                    raise FileNotFoundError(OUT / path)
    sizes = {}
    for ref, older, newer, suffix in (
        ("../../source-assets/q/master.png", "../chibi-detail-05/before", "../chibi-detail-05/after", "-512"),
        ("../../rig-assets/mature/png/folded.png", "prior", "study", ""),
    ):
        sizes[ref] = visible(ref)
        for view in ("front", "angle"):
            paths = [f"{side}/{view}{suffix}.png" for side in (older, newer)]
            # Preserve any real difference between the models by sharing
            # one framing box. Both versions already use the same camera.
            left, top, width, height = visible(paths[1])
            for path in paths:
                sizes[path] = [left, top, width, height]
    page = HTML.replace("__VISIBLE__", json.dumps(sizes)).replace("__CLIPS__", json.dumps(clips))
    (OUT / "index.html").write_text(page, encoding="utf8")


if __name__ == "__main__":
    main()
