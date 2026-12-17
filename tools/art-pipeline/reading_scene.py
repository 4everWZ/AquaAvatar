"""Standalone scene descriptions. The single reference supplies Aqua's character design."""

TAIL_APPEARANCE = "鲸尾背面是深宝蓝色，光滑没有背鳍，内侧是淡紫白色，尾叶边缘渐变成浅蓝色。"

SCENE = ("参考图中的 Aqua Whale-Girl，画她在海边小屋里安静读书的全身插画。她侧坐在靠窗的小沙发上，书摊在膝上。"
         f"白蝴蝶结下的鲸尾沿沙发边垂下来，宽宽的尾叶平铺在地毯上。{TAIL_APPEARANCE}月夜，暖灯，日系厚涂。")

COMPOSITIONS = {
    "alcove": ("3:2", SCENE),
    "tide": ("4:3", "参考图中的 Aqua Whale-Girl，画一幅她在海边小屋里读书的侧面全身插画。她坐在沙发边，"
                    f"低头翻着膝上的书，尾叶平放在地毯上。{TAIL_APPEARANCE}暖黄的灯光，月夜的海，日系厚涂。"),
    "shell": ("3:2", "参考图中的 Aqua Whale-Girl，画一幅日系厚涂插画。她靠在贝壳形沙发里捧书夜读，"
                     f"{TAIL_APPEARANCE}灯光照亮了她手中的书页，圆窗外是月色下的海面。"),
    "chaise": ("4:3", "参考图中的 Aqua Whale-Girl，画她在临海的藏书室里低头读书。她坐在浅色长沙发上，"
                      f"{TAIL_APPEARANCE}手边的茶还冒着热气，远处的灯塔刚刚亮起。日系厚涂，全身构图。"),
    "cabin": ("16:9", "参考图中的 Aqua Whale-Girl，画她睡前坐在船舱的沙发上安静地看书。"
                      f"{TAIL_APPEARANCE}黄昏的余晖映在海面上，床边的小灯已经点亮了。日系厚涂，全身远景。"),
}

REVISE = ("保留这张插画里的人物、房间和光线。让她坐得更放松些，低头读着膝上的书，"
          f"身后的鲸尾顺着沙发边垂下来，尾叶自然贴在地毯上。{TAIL_APPEARANCE}")
