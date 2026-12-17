"""Build a local, no-service comparison of 03 and the 04 tail study at equal scale."""
from __future__ import annotations

import argparse
import base64
import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from q_contour import finish_sprite

BASE = Path(__file__).resolve().parents[3] / ".local"
OUT = BASE / "reviews/chibi-tail-04"
WALK = BASE / "sprite-build-03/q/raw_frames/clips/walk"


def prepare(name, folder):
    src = folder / "stage" / name
    dst = folder / "frames" / name
    if not dst.exists() or dst.stat().st_mtime_ns < src.stat().st_mtime_ns:
        with Image.open(src) as original:
            if original.size != (1536, 1536) or original.mode != "RGBA":
                raise ValueError(f"Expected 1536 × 1536 RGBA in {name}")
            finish_sprite(original).save(dst)
    return dst


def paired(images, index, folder):
    board = Image.new("RGB", (1024, 668), "#edf2fa")
    font = ImageFont.truetype("msyhbd.ttc", 19)
    for column, path in enumerate(images):
        x = column * 512
        with Image.open(path) as image:
            if image.size != (512, 512) or image.mode != "RGBA":
                raise ValueError(f"Expected a transparent design frame in {path.name}")
            board.paste(image, (x, 0), image)
            crop = image.crop((220, 407, 476, 484)).resize((512, 154), Image.Resampling.BICUBIC)
            board.paste(crop, (x, 514), crop)
        heading = "03   原步态 · 水平正交" if not column else "04   尾部承重试片 · 长焦透视"
        ImageDraw.Draw(board).text((x + 256, 43), heading + f"     /     {index+1:02d}", fill="#22406b",
                                   font=font, anchor="mm")
    board.save(folder / f"pose-{index + 1:02d}.png")


PAGE = """<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Aqua · 尾部着地与透视</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f5f8fd;color:#162c50;font:15px/1.55 "Microsoft YaHei UI",sans-serif}
main{max-width:1088px;padding:20px 18px;margin:auto}header,.row,nav{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
header{justify-content:space-between}h1{font-size:24px;margin:0 0 14px}small{color:#466381;font-size:14px}
article{border-radius:14px;border:1px solid #d6e1ee;background:white;overflow:hidden}
section{display:grid;grid-template-columns:1fr 1fr;background:#eaf0fa}section.dark{background:#1c2b46;color:white}
figure{margin:0;text-align:center;position:relative;min-width:0}figure+figure{border-left:1px solid #849fc83b}
figcaption{position:absolute;left:2px;right:2px;top:18px;font-weight:bold}canvas{width:min(100%,512px);display:block;margin:auto}
.compact .body{width:min(100%,320px)}.detail{border-top:1px solid #788ab532}.hide .detail{display:none}
button{background:white;color:#17365f;font:inherit;border:1px solid #c6d4e9;border-radius:7px;padding:6px 12px;cursor:pointer}
button:hover,button:focus-visible{background:#deebff}#play,[aria-pressed=true]{background:#2157c9;color:white}
nav{padding:14px}.row{padding:0 14px 14px}input{width:100%;accent-color:#2157c9}
output{margin-left:auto;font-size:14px;font-variant-numeric:tabular-nums}
p{margin:12px 0;color:#47617e}strong{color:#1b3865}
@media(max-width:670px){figcaption{font-size:11px;top:6px}main{padding:10px}button{font-size:13px;padding:5px 9px}}
</style>
<main><header><h1>Aqua  ·  尾部着地与透视</h1><small>步行试片　/　30 个姿势　/　1 秒</small></header>
<article>
<section id="show">
<figure><figcaption>03　水平正交</figcaption><canvas class="body" width="512" height="512"></canvas>
<canvas class="detail" width="512" height="154"></canvas></figure>
<figure><figcaption>04　长焦透视与尾部拖行</figcaption><canvas class="body" width="512" height="512"></canvas>
<canvas class="detail" width="512" height="154"></canvas></figure>
</section>
<nav><button id="play">播放</button><button id="prev">上一帧</button><button id="next">下一帧</button>
<button id="slow" aria-pressed="false">半速</button><button id="size" aria-pressed="false">桌面尺寸</button>
<button id="detail" aria-pressed="true">局部放大</button><button id="dark" aria-pressed="false">深色底</button>
<output id="status">准备中</output></nav>
<div class="row"><input id="seek" aria-label="逐帧查看" type="range" min="1" max="30" value="8"></div>
</article>
<p><strong>先看第 8 和第 23 帧换脚。</strong>两组使用同一套步态、52° 水平方向与 512 像素画布。右侧把镜头抬高 3.2°，让尾巴沿地面滑行。下排按同一范围放大两倍。</p>
<p>这里原地播放，方便看脚跟与尾叶如何互相遮挡。透视镜头还要重新标定桌面走位和脸层。当前交付包未切换。</p></main>
<script type="module">
const $=id=>document.getElementById(id)
const frames=PAIRS_HERE.map(row=>row.map(uri=>{const im=new Image();im.src='data:image/png;base64,'+uri;return im}))
const bodies=[...document.querySelectorAll('.body')],details=[...document.querySelectorAll('.detail')]
let n=7,playing=false,slow=false,origin=0,start=0
function draw(k){
 n=(k+frames.length)%frames.length
 for(let j=0;j<2;j++){
   const full=bodies[j].getContext('2d'),detail=details[j].getContext('2d')
   full.clearRect(0,0,512,512);full.drawImage(frames[n][j],0,0)
   detail.clearRect(0,0,512,154);detail.imageSmoothingQuality='high'
   detail.drawImage(frames[n][j],220,407,256,77,0,0,512,154)
 }
 $('seek').value=n+1
 $('status').textContent=(n+1)+' / 30 帧　'+(n===7||n===22?'双脚换重':n>7&&n<22?'左脚支撑':'右脚支撑')
}
function toggle(id,fn){
 $(id).onclick=()=>{const on=$(id).getAttribute('aria-pressed')!=='true';$(id).setAttribute('aria-pressed',on);fn(on)}
}
function play(on){playing=on;origin=performance.now();start=n;$('play').textContent=on?'暂停':'播放'}
function stop(k){play(false);draw(k)}
function tick(now){
 if(playing&&!document.hidden){
  const k=(start+Math.floor(Math.max(0,now-origin)*(slow?15:30)/1000))%30
  if(k!==n)draw(k)
 }
 requestAnimationFrame(tick)
}
await Promise.all(frames.flat().map(i=>i.decode()))
$('play').onclick=()=>play(!playing);$('prev').onclick=()=>stop(n-1);$('next').onclick=()=>stop(n+1)
$('seek').oninput=()=>stop(Number($('seek').value)-1)
toggle('slow',on=>{slow=on;play(playing)})
toggle('size',on=>$('show').classList.toggle('compact',on))
toggle('detail',on=>$('show').classList.toggle('hide',!on))
toggle('dark',on=>$('show').classList.toggle('dark',on))
document.onvisibilitychange=()=>{if(document.hidden)play(false)}
draw(7);requestAnimationFrame(tick)
</script></html>"""


def reference_plate(folder):
    # Only the local browser review includes art. Do not ship these references in a sprite pack.
    refs = json.loads((BASE / "references.json").read_text(encoding="utf-8-sig"))
    canvas = Image.new("RGB", (1496, 1260), "#f0f4fb")
    draw = ImageDraw.Draw(canvas)
    heading = ImageFont.truetype("msyhbd.ttc", 26)
    label = ImageFont.truetype("msyhbd.ttc", 18)
    ink = "#193965"

    def image_at(path, box, aspect=None, trim=False):
        x, y, w, h = box
        with Image.open(path) as src:
            frame = src.convert("RGBA")
        if aspect:
            a, b, c, d = aspect
            frame = frame.crop((round(frame.width*a), round(frame.height*b),
                                round(frame.width*c), round(frame.height*d)))
        if trim:
            frame = frame.crop(frame.getbbox())
        frame.thumbnail((w, h), Image.Resampling.LANCZOS)
        canvas.paste(frame, (x + (w-frame.width)//2, y + (h-frame.height)//2), frame)

    draw.text((32, 22), "Q 版原设与立绘参考", fill=ink, font=heading)
    samples = [
        ("Q 版正设 · 侧后与背面", refs["q-design-sheet"], (0.232, 0.686, 0.604, 0.948)),
        ("Q 版设定 · 背面与腹面", refs["q-anatomy-sheet"], (0.006, 0.617, 0.238, 0.737)),
        ("立绘站姿 · 末端与鞋", BASE / "rig-assets/mature/png/folded.png", (0.10, 0.72, 0.998, 0.997)),
        ("立绘尾鳍 · 右下背视", BASE / "source-assets/mature/atlas/aqua-flukes-01.png",
         (0.687, 0.62, 0.934, 0.968)),
    ]
    for i, (caption, path, region) in enumerate(samples):
        x = 18+368*i
        draw.rectangle((x, 80, x+354, 322), fill="white")
        image_at(path, (x+3, 83, 348, 236), region)
        draw.text((x+177, 342), caption, font=label, fill=ink, anchor="mm")
    draw.text((32, 395), "04 · 同一尾部网格的四个方向", fill=ink, font=heading)
    for i, (key, caption) in enumerate((("rear", "从尾端看向尾根"), ("side", "侧面与叶缘厚度"),
                                        ("dorsal", "俯视 · 深色背面"), ("ventral", "仰视 · 浅色腹面"))):
        x = 18+368*i
        image_at(folder / "views" / (key + ".png"), (x+3, 448, 348, 300), trim=True)
        draw.text((x+177, 780), caption, font=label, fill=ink, anchor="mm")
    draw.text((32, 829), "04 · 原画布换脚瞬间", fill=ink, font=heading)
    for i, frame in enumerate((7, 22)):
        x = 27 + i*733
        image_at(folder / "stage" / f"walk_{frame:03d}.png", (x, 890, 715, 293), (0.43, 0.72, 0.93, 0.93))
        draw.text((x+358, 1210), f"第 {frame + 1} 帧", font=label, fill=ink, anchor="mm")
    canvas.save(folder / "references.png")


def projection_drift(records):
    """Maximum apparent slip if an old horizontal window track drives this new camera."""
    frames = records[:-1]
    start = frames[0]["projected_foot"]
    anchor = next(iter(start))
    travel = start[anchor][0] - records[-1]["projected_foot"][anchor][0]
    supports = {side for row in frames for side in row["projected_foot"]}
    drift = {}
    for side in sorted(supports):
        # Start on the actual contact and carry a stance across the loop seam.
        index = next(i for i, row in enumerate(frames)
                     if side in row["projected_foot"] and side not in frames[i - 1]["projected_foot"])
        points = []
        for i in range(index, index + len(frames)):
            foot = frames[i % len(frames)]["projected_foot"].get(side)
            if foot is None:
                break
            points.append((foot[0] - travel * (i // len(frames)), foot[1]))
        drift[side] = tuple(max(axis) - min(axis) for axis in zip(*points))
    return drift


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--tip", action="store_true")
    parser.add_argument("--reference", action="store_true", help="Include a local reference plate using --turnaround shots.")
    opts = parser.parse_args()
    tip = opts.tip
    if opts.reference and not tip:
        parser.error("--reference expects --tip")
    folder = OUT / "tapered" if tip else OUT
    records = json.loads((folder / "geometry.json").read_text(encoding="utf-8"))
    if [row["index"] for row in records] != list(range(31)):
        raise ValueError("Missing walk frames or seam test")
    (folder / "frames").mkdir(exist_ok=True)
    pairs = []
    for i in range(30):
        name = f"walk_{i:03d}.png"
        images = WALK / name, prepare(name, folder)
        if i in (0, 7, 22):
            paired(images, i, folder)
        pairs.append([base64.b64encode(p.read_bytes()).decode("ascii") for p in images])
    page = PAGE.replace("04　长焦透视与尾部拖行", "04　收尖尾叶与柔化分叉") if tip else PAGE
    (folder / "index.html").write_text(page.replace("PAIRS_HERE", json.dumps(pairs)), encoding="utf-8")
    if opts.reference:
        reference_plate(folder)
    for side, (dx, dy) in projection_drift(records).items():
        print(f"03 window residual {side}: x={dx:.3f} y={dy:.3f} px")
    spans = [abs(r["ground_px"][0][1] - r["ground_px"][1][1]) for r in records]
    print(f"Leaf contacts in screen y: {min(spans):.2f}..{max(spans):.2f} px")
    for key in ("original_outer_height_mm", "outer_height_mm"):
        if key in records[0]:
            heights = [v for r in records for v in r[key]]
            print(key, f"{min(heights):.2f}..{max(heights):.2f}")
    for key in ("tip_depth_px", "old_tip_depth_px", "contact_mm", "dorsal_min_z", "normal_dot",
                "ventral_max_z", "ventral_dot"):
        if key not in records[0]:
            continue
        values = [row[key] for row in records]
        print(key, f"{min(values):.4f}..{max(values):.4f}")


if __name__ == "__main__":
    main()
