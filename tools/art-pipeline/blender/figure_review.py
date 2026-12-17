"""Compile a local reference review. An evidence board alone never signs off a model."""

import argparse
from collections import Counter
from html import escape
import json
from pathlib import Path
import re

from PIL import Image, ImageDraw, ImageFont

from art_review import CHECKS, validate
from figure_lineup import build as lineup
from tail_review_06 import VIEWS

ROOT = Path(__file__).resolve().parents[3]
FORMS = ("mature", "chibi")
STATE = {"revise": "返工", "unseen": "待补证", "pass": "符合"}
SHOTS = dict(zip(VIEWS, ("正面", "前斜侧", "正侧", "后斜侧", "背面"), strict=True))
SHOTS.update({"root-rear": "腰后", "root-side": "尾根正侧", "root-angle": "尾根斜后",
              "hero": "斜后俯看", "motion": "动作序列"})
# Vertical slices of the *opaque character*, retaining width, on the original render.
# Insets are navigation only. Click through to the entire unmodified source.
REGIONS = {
    "face": (0, .26, .03, .46), "eyes": (.04, .25, .06, .46),
    "fringe": (0, .21, 0, .40), "hair": (0, .49, 0, .59),
    "headband": (0, .23, 0, .39), "ears": (.01, .29, .05, .49),
    "collar": (.16, .33, .32, .55), "bodice": (.19, .43, .34, .61),
    "sleeves": (.19, .50, .40, .71), "hands": (.33, .55, .49, .74),
    "apron": (.35, .60, .46, .75), "hem": (.48, .79, .59, .86),
    "legs": (.57, 1, .63, 1), "shoes": (.81, 1, .79, 1),
    "stem": (.32, 1, .47, 1), "belly": (.34, 1, .42, 1),
    "fork": (.55, 1, .52, 1), "tips": (.71, 1, .64, 1),
}
DEFAULT_ACTION = "补看原图与本版渲染，记录可观察到的差异"
INSETS = {"face": 0, "eyes": 0, "fringe": 0, "headband": 0, "ears": 1, "collar": 2,
          "apron": 3, "hem": 3, "shoes": 5, "bow": 4, "stem": 4}
# The main drawings are different to the inset plates. These are coordinates
# on the placement sheets, not the rejected lower-left image from aqua-flukes.
DETAILS = {
    "mature": ((1050, 36, 1370, 340), (1380, 145, 1522, 253),
               (1380, 252, 1522, 342), (1050, 347, 1244, 491),
               (740, 620, 995, 912), (1464, 347, 1667, 491)),
    "chibi": ((1050, 36, 1370, 362), (1380, 164, 1516, 258),
              (1380, 265, 1516, 362), (1050, 366, 1260, 503),
              (750, 630, 1018, 900), (1481, 369, 1668, 501)),
}


def evidence(form, folder, private):
    paths = json.loads((private / "references.json").read_text(encoding="utf8"))
    prefix = "q" if form == "chibi" else "mature"
    refs = {"立绘": private / ("source-assets/q/master.png" if form == "chibi"
                          else "rig-assets/mature/png/folded.png"),
            "原设": Path(paths[prefix+"-design-sheet"]),
            "结构": Path(paths[prefix+"-anatomy-sheet"]),
            "五视图": private / "source-assets/tail-06" / (form+".png"),
            "摆放": private / "source-assets/tail-06" / (form+"-placement.png")}
    if form == "mature":
        refs["红框反馈"] = private / "source-assets/tail-06/shoulder.png"
    shots = {shot: folder / (shot+".png") for shot in SHOTS if shot != "motion"}
    span = range(30) if form == "chibi" else range(1, 76)
    motion = [folder / "motion" / f"{i:02d}.png" for i in span]
    return refs, shots, motion


def load_record(path, form, revision):
    report = json.loads(path.read_text(encoding="utf8"))
    validate(report)
    if (report["form"], report["revision"]) != (form, revision):
        raise ValueError(f"{path.name} 的角色或版号不匹配")
    return report


def blockers(report, refs, shots, motion, record_time):
    issues = []
    try:
        validate(report, require_pass=True)
    except ValueError as err:
        issues.append(str(err))
    if any(r["decision"] == "pass" and (r["observation"].startswith("尚未核对")
                                        or r["action"] == DEFAULT_ACTION)
           for r in report["checks"].values()):
        issues.append("符合项仍有初始化文案")
    for name, file in {**refs, **shots}.items():
        if not file.is_file():
            issues.append("缺图 " + name)
        elif file.stat().st_mtime_ns > record_time:
            issues.append("记录早于图片 " + name)
    if not motion or any(not path.is_file() for path in motion):
        issues.append("动作帧不全")
    elif any(path.stat().st_mtime_ns > record_time for path in motion):
        issues.append("记录早于动作帧")
    return issues


def init_record(dest, form, rev):
    checks = {key: {"decision": "unseen", "observation": "尚未核对" + SHOTS[shot],
                    "action": DEFAULT_ACTION}
              for key, _, _, shot in CHECKS}
    dest.parent.mkdir(parents=True, exist_ok=True)
    with dest.open("x", encoding="utf8") as f:
        json.dump(dict(form=form, revision=rev, checks=checks), f, indent=2, ensure_ascii=False)
        f.write("\n")


def visible(path):
    with Image.open(path) as im:
        im = im.convert("RGBA")
        area = im.getchannel("A").point(lambda a: 255 if a > 96 else 0).getbbox()
        if not area:
            raise ValueError(f"空白证据图 {path.name}")
        return im.crop(area)


def band(image, form, key):
    if key not in REGIONS:
        return image
    a, b, c, d = REGIONS[key]
    start, end = (a, b) if form == "mature" else (c, d)
    width = round(image.width*.46) if key == "shoes" else image.width
    im = image.crop((0, round(start*image.height), width, round(end*image.height)))
    box = im.getchannel("A").point(lambda a: 255 if a > 96 else 0).getbbox()
    return im.crop(box) if box else im


def ref_inset(form, key, sources):
    if key in {"root", "opening", "belly", "fork", "tips"}:
        return sources["摆放"].crop((335, 625, 714, 909)), "摆放图 · 尾根至双叶"
    if key == "hem":
        box = (1262, 348, 1446, 488) if form == "mature" else (1275, 369, 1470, 501)
        return sources["摆放"].crop(box), "摆放图 · 裙缘"
    if key in INSETS:
        return sources["摆放"].crop(DETAILS[form][INSETS[key]]), "摆放图 · 局部"
    if key == "hair":
        return sources["五视图"].crop((1137, 2, 1424, 265) if form == "mature"
                                    else (1182, 9, 1500, 335)), "五视图 · 后发"
    return band(sources["立绘"], form, key), "确认立绘"


def plate(tiles, dest):
    width, height = 456, 368
    board = Image.new("RGB", (width*len(tiles), height), "#f3f6fc")
    paint = ImageDraw.Draw(board)
    font = ImageFont.truetype("msyhbd.ttc", 19)
    for i, (pic, label) in enumerate(tiles):
        x = i*width
        paint.text((x+18, 9), label, "#263e65", font)
        if i:
            paint.line((x, 10, x, height-10), "#c8d3e7", 2)
        if pic is None:
            paint.text((x+18, 160), "待补机位", "#a34c21", font)
            continue
        k = min((width-32)/pic.width, (height-63)/pic.height)
        fit = pic.resize((round(k*pic.width), round(k*pic.height)), Image.Resampling.LANCZOS)
        board.paste(fit, (x+(width-fit.width)//2, 40+(height-40-fit.height)//2), fit)
    board.save(dest)


STYLE = """
*{box-sizing:border-box}body{margin:0;background:#f2f5fb;color:#142947;font:15px/1.6 "Segoe UI","Microsoft YaHei",sans-serif}
main{width:min(1240px,96%);margin:auto;padding:25px 0}section{padding:16px 0}
a{color:#245494;text-underline-offset:3px}h1,h2,p{margin:0 0 10px}
header,nav,article,.box{background:white;border-radius:13px;border:1px solid #dae3ef;padding:15px 20px}
nav{display:flex;gap:14px;flex-wrap:wrap;position:sticky;top:0;z-index:2;margin:8px 0}
nav a{font-weight:600}article,.box{margin:12px 0;scroll-margin-top:105px}
small{color:#476184}article img,.box img{width:100%;height:auto;display:block;border-radius:6px}
article h2{font-size:18px}b{padding:4px 10px;border-radius:6px;font-size:14px;background:#e5effc}
.revise{color:#943826;background:#ffe6dc}.unseen{color:#815810;background:#fff2ce}.pass{color:#23654e;background:#dcf8ea}
.links{display:flex;gap:10px 13px;flex-wrap:wrap;margin:12px 0}.links a{text-decoration:none}
p{overflow-wrap:anywhere}.note{padding:12px 0 0}.refs{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:9px}
.refs img{height:145px;object-fit:contain}.refs a{text-align:center}.refs a:hover,.links a:hover{text-decoration:underline}
@media(max-width:620px){body{font-size:14px}header,article,.box,nav{padding:10px}nav{gap:7px}h1{font-size:21px}}
"""


def link(path, label):
    return f'<a href="{escape(path.resolve().as_uri())}">{label}</a>'


def picture(path, name):
    return link(path, f'<img src="{escape(path.resolve().as_uri())}" alt="{escape(name)}" loading="lazy">')


def tail_panel(folder, dest, revision):
    """One scale per row across ground-level views, including foreshortening."""
    board = Image.new("RGB", (1740, 882), "#ffffff")
    pen = ImageDraw.Draw(board)
    title = ImageFont.truetype("msyhbd.ttc", 32)
    name = ImageFont.truetype("msyhbd.ttc", 22)
    text = ImageFont.truetype("msyh.ttc", 19)
    pen.text((30, 21), f"AQUA   /   {revision}     鲸尾轮廓与遮挡", fill="#183457", font=title)
    pen.text((1710, 30), "同一站姿，行内等比。横线取鞋底位置。", anchor="ra", fill="#526985", font=text)
    for row, form in enumerate(FORMS):
        top = 78 + 397*row
        pen.text((30, top), form.capitalize(), fill="#185699", font=name)
        poses = [("angle", "前斜侧   45°"), ("side", "正侧   90°"),
                 ("back-angle", "后斜侧   135°"), ("rear", "背面   180°")]
        images = [visible(folder/form/(shot+".png")) for shot, _ in poses]
        ratio = min(391/im.width for im in images)
        for index, ((_, label), im) in enumerate(zip(poses, images, strict=True)):
            left = 30 + index*422
            pen.text((left+200, top+4), label, fill="#3a526e", font=text, anchor="ma")
            x, y = left + 202, top + 355
            pen.rounded_rectangle((left, top+42, left+404, y+20), 9, "#eef4fb")
            h = min(im.height, round(307/ratio))
            crop = im.crop((0, im.height-h, im.width, im.height))
            fit = crop.resize((round(ratio*im.width), round(ratio*h)), Image.Resampling.LANCZOS)
            board.paste(fit, (x-fit.width//2, y-fit.height), fit)
            pen.line((left+5, y+1, left+399, y+1), fill="#9db4d0", width=2)
    board.save(dest/"tails.png")


def page(form, report, dest, folder, refs, shots, motion, issues):
    rev = report["revision"]
    sources = {name: visible(path) for name, path in refs.items() if path.is_file()}
    if sources["摆放"].size != (1672, 941):
        raise ValueError("摆放图尺寸与标定不匹配")
    images = {shot: visible(path) for shot, path in shots.items() if path.is_file()}
    sheet = dest / f"{form}-lineup.png"
    lineup(form, folder, refs["五视图"], sheet)
    counts = Counter(r["decision"] for r in report["checks"].values())
    title = f"{form.capitalize()} · {rev}"
    state = "未通过" if issues else "记录齐全 · 逐项符合"
    heading = "　".join(f'<b class="{k}">{v} {counts[k]}</b>' for k,v in STATE.items())
    html = [f"""<!doctype html><html lang="zh-CN"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>{title} 逐图审查</title>
    <style>{STYLE}</style><main id="top"><header><small>AQUA　/　角色审查　{rev}</small>
    <h1>{title}　{state}</h1>{heading}<p class="note">先看整身和五视图。局部等框放大，只用来辨认细节。点击图片查看原尺寸。</p>
    <p>原设与确认立绘决定身份细节。尾根和落点按后给的摆放图及纠正核对。Mature 左下角过宽的旧尾柄不取样。</p></header>
    <nav><a href="mature.html">Mature</a><a href="chibi.html">Chibi</a><a href="#top">原图</a>
    <a href="#all">五视图</a><a href="#list">清单</a><a href="#tails">尾部四视图</a><a href="#root">尾根</a><a href="#fork">分叉</a>
    <a href="#motion">动作</a></nav><div class="box refs">"""]
    for name, path in refs.items():
        if name in sources:
            html.append(f'<div>{picture(path,name)}{link(path,name)}</div>')
    html.append('</div><div class="box" id="all">'+picture(sheet, title+" 五视图")+'</div>')
    html.append('<div class="box" id="tails">'+picture(dest/"tails.png", "四机位下缘与遮挡")+'</div>')
    html.append('<div class="box" id="list"><h2>逐项记录</h2><div class="links">')
    for key, label, _, _ in CHECKS:
        status = report["checks"][key]["decision"]
        html.append(f'<a href="#{key}"><b class="{status}">{label} · {STATE[status]}</b></a>')
    html.append('</div>')
    for msg in issues:
        if "尚未通过审查" not in msg:
            html.append(f"<p>{escape(msg)}</p>")
    html.append('</div>')
    for index, (key, label, criterion, shot) in enumerate(CHECKS, 1):
        row = report["checks"][key]
        status = row["decision"]
        html.append(f'<article id="{key}"><h2>{index:02}　{label}　<b class="{status}">{STATE[status]}</b></h2>'
                    f'<p>{criterion}</p>')
        if shot == "motion":
            present = [p for p in motion if p.is_file()]
            if present:
                html.append('<div class="links">'+"".join(link(p, p.stem) for p in present)+'</div>')
                ids = [0, 8, 21] if form == "chibi" else [10, 19, 43]
                tiles = [(visible(motion[i]) if motion[i].is_file() else None, "帧 "+motion[i].stem) for i in ids]
            else:
                tiles = []
                html.append("<p>本版没有动作帧，不能用旧版替代。</p>")
        else:
            alternate = {"root": "root-angle", "opening": "root-rear", "bow": "root-angle", "hair": "back-angle",
                         "stem": "side", "fork": "rear", "tips": "rear", "belly": "back-angle",
                         "finish": "front", "shoes": "back-angle", "ears": "angle"}.get(
                             key, "angle" if shot == "front" else "front")
            tiles = [ref_inset(form, key, sources)]
            if key in {"face", "eyes", "headband", "ears", "fringe", "apron", "hem", "collar", "shoes"}:
                tiles.insert(0, (band(sources["立绘"], form, key), "确认立绘"))
            for view in (shot, alternate):
                part = band(images[view], form, key) if view in images else None
                tiles.append((part, f"{rev} · {SHOTS[view]}"))
            html.append('<div class="links">'+''.join(link(shots[v], "全图 · "+SHOTS[v])
                        for v in (shot, alternate) if v in images)+'</div>')
        if tiles:
            path = dest / f"{form}-{key}.png"
            plate(tiles, path)
            html.append(picture(path, label))
        html.append('<p class="note"><b>观察</b>　'+escape(row["observation"])+'</p><p><b>处理</b>　'
                    +escape(row["action"])+'</p></article>')
    html.append("</main></html>")
    (dest / f"{form}.html").write_text("".join(html), encoding="utf8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("revision")
    parser.add_argument("--init", action="store_true", help="Create absent review records only")
    parser.add_argument("--accept", action="store_true", help="Fail if either character is incomplete")
    args = parser.parse_args()
    if not re.fullmatch("[0-9]{2}", args.revision) or args.revision == "00":
        parser.error("请输入两位版号")
    private = ROOT / ".local"
    folder = private / "reviews" / ("tail-"+args.revision)
    dest = folder / "audit"
    dest.mkdir(parents=True, exist_ok=True)
    gate = True
    for form in FORMS:
        record = ROOT / "evaluations/results" / ("figure-"+args.revision) / (form+".json")
        if args.init and not record.exists():
            init_record(record, form, args.revision)
        if not record.is_file():
            parser.error(f"{form} 还没有本版记录，请先使用 --init")
        report = load_record(record, form, args.revision)
        refs, shots, frames = evidence(form, folder / form, private)
        reasons = blockers(report, refs, shots, frames, record.stat().st_mtime_ns)
        if reasons:
            gate = False
            print(form, *reasons, sep="\n")
        page(form, report, dest, folder / form, refs, shots, frames, reasons)
    tail_panel(folder, dest, args.revision)
    (dest/"index.html").write_text((dest/"mature.html").read_text(encoding="utf8"), encoding="utf8")
    print(f"tail-{args.revision}/audit/index.html", "记录齐全" if gate else "未通过")
    if args.accept and not gate:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
