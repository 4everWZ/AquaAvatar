"""Lay out the local five-view drawing and matching orthographic renders."""

from pathlib import Path
import re

from PIL import Image, ImageDraw, ImageFont

from tail_review_06 import VIEWS


# Manual landmarks on the two 1536 x 1024 drawings. Neighbouring hands and
# flukes overlap in X, so the upper and lower parts need different gutters.
# Each drawing stays at its original aspect ratio across the join.
# Upper cuts, lower cuts, head centres, crowns, soles, front dark skirt hem.
_LANDMARKS = {
    "mature": (
        (102, 396, 659, 886, 1127, 1420),
        (102, 396, 681, 929, 1150, 1420),
        (250, 513, 770, 1001, 1273),
        (39, 40, 41, 38, 39),
        (650, 650, 649, 650, 649),
        395,
    ),
    "chibi": (
        (42, 367, 667, 915, 1179, 1498),
        (42, 367, 703, 962, 1206, 1498),
        (204, 504, 789, 1042, 1337),
        (84, 84, 75, 83, 85),
        (596, 596, 595, 596, 596),
        438,
    ),
}
# The hair crown is visible in profile just behind the headband. For each
# form the 07 cameras orbit the same pose. Use the proportion of the opaque
# bounding box so that changes in image size or camera padding do not matter.
_CROWN_INSET = {"mature": (98-44)/1299, "chibi": (385-281)/1147}
_BACKGROUND = {"mature": "#fdf8f8", "chibi": "#fdf6f7"}
# The front three-quarter varies (42° in the harness, 45° in earlier studies).
# Its filename alone does not encode the angle.
VIEW_LABELS = dict(zip(VIEWS, ("正面   0°", "前斜侧", "正侧   90°", "后斜侧   135°", "背面   180°"), strict=True))
_HEIGHT = 610


def _scale(image, axis, crown, sole):
    factor = _HEIGHT / (sole - crown)
    size = tuple(round(dimension * factor) for dimension in image.size)
    return image.resize(size, Image.Resampling.LANCZOS), round(axis*factor), round(sole*factor)


def _drawing(form, sheet, index):
    upper, lower, axis, crown, sole, _ = _LANDMARKS[form]
    left = min(upper[index], lower[index])
    right = max(upper[index+1], lower[index+1])
    bottom = sole[index] + 5
    image = Image.new("RGB", (right-left, bottom), _BACKGROUND[form])
    for cuts, y, end in ((upper, 0, 500), (lower, 500, bottom)):
        x = cuts[index]
        image.paste(sheet.crop((x, y, cuts[index+1], end)), (x-left, y))
    return _scale(image, axis[index]-left, crown[index], sole[index])


def _model(form, path, *, full_extent=False):
    with Image.open(path) as image:
        alpha = image.getchannel("A")
        solid = alpha.point(lambda a: 255 if a > 96 else 0)
        box = solid.getbbox()
        if not box or min(box[:2]) < 1 or box[2] >= image.width or box[3] >= image.height:
            raise ValueError(f"{path.name} 缺少完整的透明边距或人物轮廓")
        _, top, _, sole = box
        crown = top if full_extent else top + round(_CROWN_INSET[form]*(sole-top))
        # Align heads, not the centre of the rectangle enclosing a long tail.
        band = solid.crop((0, crown+1, image.width, crown+round(.05*(sole-crown)))).getbbox()
        if not band:
            raise ValueError(f"{path.name} 无法定位头部")
        axis = (band[0]+band[2])/2
        # Keep the soft antialiased outline around the measured silhouette.
        left, y, right, bottom = alpha.getbbox()
        return _scale(image.crop((left, y, right, bottom)), axis-left, crown-y, sole-y)


def build(form, folder, reference, dest, *, registered_dir=None):
    """Write one annotated comparison plate from local images, without Blender."""
    if form not in _LANDMARKS:
        raise ValueError("未知形态，请选 mature 或 chibi")
    folder, reference, dest = Path(folder), Path(reference), Path(dest)
    views = [folder / f"{view}.png" for view in VIEWS]
    if dest.resolve() in {p.resolve() for p in [reference, *views]}:
        raise ValueError("图版输出不能覆盖输入原图")
    if registered_dir is not None:
        # Registered drawings are already isolated by sheet, form, pose, panel and common scale.
        import sys
        h = str(Path(__file__).resolve().parents[1] / "harness")
        if h not in sys.path:
            sys.path.insert(0,h)
        from art_sources import check_current_book
        check_current_book(registered_dir,form+"-fullbody","front-left-back")
        names=("front","front_three_quarter","left","rear_three_quarter","back")
        drawing_paths = [Path(registered_dir)/(name+".png") for name in names]
        if dest.resolve() in {p.resolve() for p in drawing_paths}:
            raise ValueError("图版输出不能覆盖原画面板")
        drawings = [_model(form,p,full_extent=True) for p in drawing_paths]
    else:
        with Image.open(reference) as sheet:
            if sheet.size != (1536, 1024):
                raise ValueError("旧图重放需要对应 1536 × 1024 标定")
            drawings = [_drawing(form,sheet,i) for i in range(len(VIEWS))]
    renders = [_model(form,path,full_extent=registered_dir is not None) for path in views]
    columns = []
    gutter, sidebar = 24, 162
    width = sidebar
    for pair in zip(drawings, renders, strict=True):
        axis = max(x for _, x, _ in pair)
        extent = max(image.width-x for image, x, _ in pair)
        columns.append((width, width+gutter+axis, width+axis+extent+2*gutter))
        width = columns[-1][2]
    width += 24
    pad_top = max(_HEIGHT+78, max(b for _, _, b in drawings+renders) + 19)
    row_height = pad_top + 27
    header = 140
    height = header+2*row_height+86
    plate = Image.new("RGB", (width, height), "white")
    draw = ImageDraw.Draw(plate)
    navy, blue, quiet = "#172e52", "#285595", "#4d6683"
    bold = ImageFont.truetype("msyhbd.ttc", 26)
    small = ImageFont.truetype("msyh.ttc", 21)
    title = ImageFont.truetype("msyhbd.ttc", 37)
    draw.text((32, 43), f"{form.capitalize()}    /    五视图等高对照", navy, title, anchor="lm")
    desc = "可见上下缘等高，保留呆毛、鞋与尾尖。角度为模型机位。" if registered_dir is not None else "鞋底至估算头顶等高，保留发饰与呆毛。角度为模型机位。"
    draw.text((width-30,43),desc,quiet,small,anchor="rm")
    draw.rectangle((0, 83, width, header), fill="#eaf0fa")
    for i, (start, _, end) in enumerate(columns):
        label = VIEW_LABELS[VIEWS[i]]
        draw.text(((start+end)//2, 111), label, blue, bold, anchor="mm")

    version = re.fullmatch(r"tail-([0-9]+)", folder.parent.name)
    model_label = "模型 " + version[1] if version else "模型"
    _, _, _, crowns, soles, hem = _LANDMARKS[form]
    hem_lift = round(_HEIGHT*(soles[0]-hem)/(soles[0]-crowns[0]))
    for row, (label, figures, color) in enumerate((
        ("原画", drawings, _BACKGROUND[form]),
        (model_label, renders, "#f6f9fe"),
    )):
        y = header + row*row_height
        baseline = y + pad_top
        draw.rectangle((0, y, width, y+row_height-1), fill=color)
        for (start, axis, _), (image, x, b) in zip(columns, figures, strict=True):
            plate.paste(image, (axis-x, baseline-b), image if image.mode == "RGBA" else None)
            draw.line((start, y+12, start, y+row_height-12), fill="#dce3ef", width=1)
        draw.text((sidebar//2, y+39), label, navy, bold, anchor="mm")
        guides = (
            (baseline-_HEIGHT, "估算头顶", "#477db0"),
            (baseline-hem_lift, "原画前裙缘", "#ae6753"),
            (baseline, "鞋底", "#316493"),
        )
        if registered_dir is not None:
            guides = ((baseline-_HEIGHT,"可见上缘","#477db0"),(baseline,"可见下缘","#316493"))
        overlay = ImageDraw.Draw(plate, "RGBA")
        for line, text, ink in guides:
            draw.text((sidebar-18, line), text, ink, small, anchor="rm")
            for start, _, end in columns:
                if line == baseline:
                    draw.line((start+6, line+1, end-6, line+1), fill=ink, width=2)
                else:
                    for x in range(start+6, end-6, 18):
                        overlay.line((x, line, min(x+9, end-6), line), ink+"83", width=2)
    note = "橙线取原画正面深蓝外裙的下缘。头顶为目测位置，精确头身比需在模型上复核头顶、下颌和鞋底。"
    if registered_dir is not None:
        note = "原画取当前 4K 正、前斜、侧、后斜和后面板。上下缘归一仅用于观察轮廓，不代表骨架尺度。"
    draw.text((32, height-43), note, quiet, small, anchor="lm")
    dest.parent.mkdir(parents=True, exist_ok=True)
    plate.save(dest, format="PNG")
