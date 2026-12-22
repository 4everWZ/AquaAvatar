"""Shared art checklist and validation for one form at one revision.

Shot names identify the primary view. A valid record describes the review,
including any missing evidence. Only require_pass=True gates acceptance.
"""

import re


# Keep the order used for side-by-side review, from the overall silhouette
# down to the grounded tips, then the final framing and motion.
CHECKS = (
    ("proportions", "全身比例", "对照该形态当前 4K 原画，按鞋底、头顶与下颌量身高和头身比，排除发饰、呆毛及尾尖。记录视角与可见标志点。", "front"),
    ("silhouette", "姿态与重心", "对齐地面，看头颈、肩胯和支撑脚。Mature 肩颈舒展，Chibi 身形紧凑、站稳。", "angle"),
    ("face", "脸型与表情", "对照脸颊、下颌、鼻口位置和笑意。Mature 下颌柔和，Chibi 圆脸短下巴。", "front"),
    ("eyes", "眉眼与虹膜", "核对眉弧、上睫线、蓝色虹膜和高光。近远眼透视一致，视线落在同一点。", "angle"),
    ("fringe", "刘海与呆毛", "核对分束、脸侧碎发与头顶弧线。刘海投影保留眉眼，呆毛不穿发箍。", "front"),
    ("hair", "后发与发梢", "核对蓝至青的层次与卷梢。Mature 编发绕至后结，Chibi 发束交叠并向外卷。", "rear"),
    ("headband", "发箍与发结", "白色褶边沿头顶弧线贴合，蓝色蝴蝶结固定在两侧鳍耳上方。", "angle"),
    ("ears", "鳍耳与白边", "对照鳍耳根部、外伸角度、深蓝外鳍和白色扇形内褶，检查与鬓发的遮挡。", "side"),
    ("collar", "领结与宝石", "深蓝领结有折面和金边，蓝宝石嵌在金框中，领带花纹与前襟纽扣分明。", "front"),
    ("bodice", "上衣与束腰", "核对白色前襟褶线、深蓝束腰宽度和两列金扣，侧缝顺着腰身收拢。", "angle"),
    ("sleeves", "肩臂与袖口", "肩肘放松，蓬袖有体积。前臂长度符合形态，腕口白褶连贯、松紧自然。", "angle"),
    ("hands", "手腕与手指", "Mature 双手轻叠，指节微弯有遮挡。Chibi 小手露出袖口。检查腕部折角和手指穿插。", "front"),
    ("apron", "围裙与鲸徽", "核对白围裙外形、垂褶和饰边。蓝鲸、腹白与水花清楚，受手部遮挡时换角度复核。", "front"),
    ("hem", "裙摆与金绣", "沿裙褶追看金色绣纹和小结。外裙、白花边与浅紫内衬分层，转折处没有断纹。", "angle"),
    ("legs", "膝腿与脚踝", "核对双腿长度、膝踝位置与尾柄遮挡。Mature 小腿自然收细，Chibi 短腿和袜褶分明。", "front"),
    ("shoes", "鞋带与鞋跟", "核对漆皮圆鞋头、搭带和金扣。Mature 高粗跟，Chibi 厚底矮跟，鞋底和鞋跟贴地。", "side"),
    ("bow", "腰结与飘带", "腰结居中贴合腰带，双环蓬起，飘带沿尾根两侧垂下，与头发和裙褶分开。", "root-rear"),
    ("root", "尾根与骨盆", "从骨盆后方追到尾根，侧面有前后厚度和承托，起点连续，没有空隙、扁片或突起。", "root-side"),
    ("opening", "裙口与内衬", "核对外裙后开缝、南瓜裤的独立带布边尾孔、尾根穿孔和最外层蝴蝶结/裙摆。看中立与抬尾时布边、皮肤、飘带的前后遮挡和穿插。", "root-angle"),
    ("stem", "尾柄与收颈", "沿光滑背中线检查尾柄宽度和收颈。Mature 长而渐收，Chibi 短厚饱满，背面无背鳍。", "rear"),
    ("belly", "腹面与下垂", "在中立侧/后视量本形态的尾柄垂度和尾叶抵地位置；另用抬尾结构图查浅腹。Chibi 低位后斜需保留蓝至青、外缘变浅的渐变。", "side"),
    ("fork", "尾叶与分叉", "沿背腹分色追到浅缺口，双叶宽厚相连。近远叶有透视缩短和遮挡，分叉不得翻面。", "back-angle"),
    ("tips", "叶尖与贴地", "对照叶缘起伏与下垂的外尖，两叶底部各有一段贴地。换背视确认没有悬空或穿地。", "side"),
    ("finish", "色彩与材质", "对照原图和桌面尺寸下的蓝青渐变、肤色与明暗，区分布料、宝石、漆皮和尾叶反光。", "hero"),
    ("motion", "动作与受力", "逐帧检查表情、发梢、裙边与支撑脚。尾根随髋、尾柄弯曲、双叶滞后滑行，收势不跳动或翻面。", "motion"),
)

_CHECK_KEYS = frozenset(key for key, _, _, _ in CHECKS)
_HAN = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\U00020000-\U000323af]")


def _fields(record, name, expected):
    if not isinstance(record, dict):
        raise ValueError(f"{name} 必须是对象")
    missing = expected - record.keys()
    extra = record.keys() - expected
    errors = []
    if missing:
        errors.append("缺少 " + "、".join(sorted(missing)))
    if extra:
        errors.append("多出 " + "、".join(sorted(map(repr, extra))))
    if errors:
        raise ValueError(f"{name} " + "，".join(errors))


def validate(report, *, require_pass=False):
    """Raise ValueError for malformed records or checks blocking acceptance."""
    required = {"form", "revision", "checks"}
    if isinstance(report,dict) and "art_set" in report:
        required.add("art_set")
        if not isinstance(report["art_set"],str) or not report["art_set"].strip():
            raise ValueError("art_set 必须标明原画来源")
    _fields(report, "report", required)
    if report["form"] not in ("mature", "chibi"):
        raise ValueError("form 必须是 mature 或 chibi")
    revision = report["revision"]
    if not isinstance(revision, str) or not re.fullmatch(r"[0-9]{2}", revision) or revision == "00":
        raise ValueError("revision 必须是 01 到 99 的两位版本号文本")

    checks = report["checks"]
    _fields(checks, "checks", _CHECK_KEYS)
    pending = []
    for key, label, _, _ in CHECKS:
        entry = checks[key]
        name = f"checks.{key}（{label}）"
        _fields(entry, name, {"decision", "observation", "action"})
        decision = entry["decision"]
        if decision not in ("pass", "revise", "unseen"):
            raise ValueError(f"{name} 的 decision 必须是 pass、revise 或 unseen")
        for field in ("observation", "action"):
            text = entry[field]
            if not isinstance(text, str) or not _HAN.search(text):
                raise ValueError(f"{name} 的 {field} 需要填写中文说明")
        if require_pass and decision != "pass":
            pending.append(f"{key}（{label}，{decision}）")
    if pending:
        raise ValueError("、".join(pending) + " 尚未通过审查")
