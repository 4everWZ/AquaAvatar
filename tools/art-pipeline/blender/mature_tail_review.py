"""Build a local, self-contained review page next to the 04 Blender renders."""

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3] / ".local/reviews/mature-tail-04"
PAGE = """<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Aqua · 尾柄与尾叶 / 04</title>
<style>
*{box-sizing:border-box}
body{--text:#1e2e50;--paper:#f5f7fb;--panel:white;--line:#dce3ee;--sea:#255bb4;
     --quiet:#5a6b84;--stage:linear-gradient(175deg,#f5f8ff,#e7edf7);
     margin:0;background:var(--paper);color:var(--text);font:15px/1.6 "Segoe UI","Microsoft Yahei",sans-serif}
body.dark{--text:#f1f4fe;--paper:#0e1628;--panel:#192339;--line:#39465b;
          --quiet:#b4c4df;--sea:#83bfff;--stage:linear-gradient(145deg,#323f58,#1c2334)}
main{max-width:1180px;margin:auto;padding:24px}
header,.bar,nav,.player{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
header,.bar{justify-content:space-between}
h1,h2,p{margin:0}
h1{font-size:26px;font-weight:650;letter-spacing:1px}
h2{font-size:19px}
small,output{color:var(--quiet);font:600 13px/1.6 "Segoe UI",sans-serif;font-variant-numeric:tabular-nums}
small{letter-spacing:1.8px;color:var(--sea)}
button,a{cursor:pointer;padding:7px 13px;line-height:1.4;border-radius:8px;color:var(--text);
         font:inherit;background:var(--panel);border:1px solid var(--line);text-decoration:none}
button:disabled{opacity:.55;cursor:wait}
button[aria-pressed=true],button#play{color:white;background:#2756a3;border-color:#2756a3}
button:hover,a:hover{border-color:var(--sea)}
button:focus-visible,a:focus-visible{outline:3px solid var(--sea)}
#layout{display:grid;grid-template-columns:.87fr 1.18fr;gap:18px;margin:18px 0 14px}
article{background:var(--panel);border:1px solid var(--line);border-radius:18px;padding:18px;min-width:0}
p{color:var(--quiet);font-size:14px}
.stage,.crop,.zoom{background:var(--stage);border-radius:12px;overflow:hidden;position:relative}
.stage{height:clamp(480px,62vh,690px);margin:12px 0;display:grid;place-items:center}
.stage img{position:absolute;height:111%;max-width:112%;object-fit:contain}
.player{flex-wrap:nowrap;gap:8px}
input{width:100%;flex:1;min-width:45px;accent-color:var(--sea);cursor:pointer}
output{white-space:nowrap}
nav{gap:5px}
nav button{font-size:14px;padding:6px 10px}
.comparison{display:grid;grid-template-columns:1fr 1fr;gap:9px;margin:14px 0 10px}
.crop{aspect-ratio:1.16}
.crop img,.zoom img{position:absolute;max-width:none}
.crop img{width:166.667%;top:-176%;left:-33.333%}
.comparison.oblique img{left:-45%}
b{font-size:13px;font-weight:600;display:block;margin:0 0 6px;color:var(--quiet)}
b.new{color:var(--sea)}
hr{margin:19px 0 15px;border:0;border-top:1px solid var(--line)}
.zoom{margin-top:10px;aspect-ratio:2.38}
.zoom img{width:119%;left:-14%;top:-284%}
#phase{font-weight:600;color:var(--sea)}
footer{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap}
footer a{padding:3px 0;background:none;border:0;color:var(--sea);font-size:14px}
footer span{flex:1}
@media(max-width:900px){
 main{padding:12px}#layout{grid-template-columns:1fr}article{padding:13px}
 .player button{padding:7px 9px}header{gap:12px}.stage{height:clamp(380px,57vh,610px)}
 .zoom{aspect-ratio:2.32}.zoom img{top:-275%}
}
</style>
<main>
<header>
 <div><small>AQUA &nbsp; / &nbsp; MATURE &nbsp; 04</small><h1>闻声回望</h1></div>
 <nav><button id="dark" aria-pressed="false">深色底</button><a href="frames/Aqua-Mature-tail-04.blend">Blender 源文件 ↗</a></nav>
</header>
<section id="layout">
 <article>
  <div class="bar"><h2 id="phase">停留</h2><output id="counter">01 / 75</output></div>
  <div class="stage"><img id="full" src="frames/32-001.png" alt="Aqua 回头看向你，发梢和尾叶随后停稳"></div>
  <div class="player">
   <button id="play" disabled>播放</button>
   <button id="prev" aria-label="上一帧">‹</button>
   <input type="range" id="seek" min="1" value="1" max="75" aria-label="逐帧查看">
   <button id="next" aria-label="下一帧">›</button>
   <button id="speed" aria-pressed="false">半速</button>
  </div>
 </article>
 <article>
  <div class="bar"><h2>腿后的尾柄</h2>
    <nav id="angles" aria-label="静态对照角度">
     <button data-angle="0" aria-pressed="true">正面</button><button data-angle="32">斜侧</button>
     <button data-angle="90">侧面</button><button data-angle="180">背面</button>
    </nav>
  </div>
  <div class="comparison">
   <div><b>原模型</b><div class="crop"><img src="prior/0-001.png" id="prior" alt="原版腿部与尾巴"></div></div>
   <div><b class="new">04 · 收窄后</b><div class="crop"><img src="revised/0-001.png" id="revised" alt="新版腿部与尾巴"></div></div>
  </div>
  <p>两版采用同一正交机位和比例。正面看腿间留白，背面看尾柄如何过渡到两片尾叶。</p>
  <hr>
  <div class="bar"><h2>尾叶跟随</h2><output id="status" aria-live="polite">正在预载</output></div>
  <div class="zoom"><img id="detail" src="frames/32-001.png" alt="当前透视帧局部"></div>
 </article>
</section>
<footer><p>固定透视 · 30 帧/秒 · 2.5 秒 · 离线样片</p><span></span>
<a href="../tail-audit-04/index.html">多视图标注 ↗</a><a href="../chibi-tail-04/tapered/index.html">Chibi 步态 ↗</a></footer>
</main>
<script>
const $=id=>document.getElementById(id)
const frames=Array.from({length:75},(_,i)=>{
 const image=new Image()
 image.src='frames/32-'+String(i+1).padStart(3,'0')+'.png'
 return image
})
const pad=f=>String(f).padStart(2,'0')
let index=0, start, offset, slow=false, loop=0
function seek(i){
 index=Math.max(0,Math.min(74,i))
 $('full').src=$('detail').src=frames[index].src
 $('seek').value=index+1
 $('counter').textContent=pad(index+1)+' / 75'
 $('phase').textContent=index<6?'停留':index<23?'闻声回头':index<31?'看向你':index<47?'轻轻点头':'尾叶落稳'
}
function pause(){
 cancelAnimationFrame(loop)
 loop=0
 $('play').textContent=index===74?'重播':'播放'
}
function tick(now){
 const target=offset+Math.floor(Math.max(0,now-start)*(slow?15:30)/1000)
 if(target!==index)seek(target)
 if(index===74)pause()
 else loop=requestAnimationFrame(tick)
}
function play(){
 if(loop)return pause()
 if(index===74)seek(0)
 start=performance.now()
 offset=index
 $('play').textContent='暂停'
 loop=requestAnimationFrame(tick)
}
$('play').onclick=play
$('speed').onclick=()=>{
 slow=!slow
 $('speed').setAttribute('aria-pressed',slow)
 if(loop){start=performance.now();offset=index}
}
function go(i){seek(i);pause()}
$('seek').oninput=e=>go(+e.target.value-1)
$('prev').onclick=()=>go(index-1)
$('next').onclick=()=>go(index+1)
$('dark').onclick=()=> $('dark').setAttribute('aria-pressed',document.body.classList.toggle('dark'))
document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()})
const angles=document.querySelectorAll('[data-angle]')
for(const button of angles)button.onclick=()=>{
 document.querySelector('.comparison').classList.toggle('oblique',button.dataset.angle==='32')
 for(const b of angles)b.setAttribute('aria-pressed',b===button)
 for(const side of ['prior','revised'])$(side).src=side+'/'+button.dataset.angle+'-001.png'
}
Promise.all(frames.map(image=>image.decode())).then(()=>{
 $('play').disabled=false
 $('status').textContent='与全身同步'
}).catch(()=>{ $('status').textContent='有帧未载入，请检查文件' })
</script>"""


def main():
    files = [ROOT / side / f"{a}-001.png"
             for side in ("prior", "revised") for a in (0, 32, 90, 180)]
    files.extend(ROOT / "frames" / f"32-{i:03d}.png" for i in range(1, 76))
    files.append(ROOT / "frames/Aqua-Mature-tail-04.blend")
    for file in files:
        if not file.is_file():
            raise FileNotFoundError(file)
    data = json.loads((ROOT / "frames/32.json").read_text(encoding="utf8"))
    if [row["frame"] for row in data] != list(range(1, 76)):
        raise ValueError("Expected the full 75-frame take")
    (ROOT / "index.html").write_text(PAGE, encoding="utf8")


if __name__ == "__main__":
    main()
