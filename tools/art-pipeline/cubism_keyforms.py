"""Author independent eyelids and view-specific patches for PSD2Live Layout imports."""

PARAMETERS = {
    "ParamAngleX": ("View Angle X", -30, 30, 0),
    "ParamEyeBallX": ("Horizontal gaze", -1, 1, 0),
    "ParamEyeLOpen": ("Left eye open", 0, 1, 1),
    "ParamEyeROpen": ("Right eye open", 0, 1, 1),
    "ParamMouthOpenY": ("Mouth open", 0, 1, 1),
}
SHUT = [(0, 1), (.44, 1), (.56, 0), (1, 0)]
LAYERS = {
    "gazeL": ("ParamEyeBallX", [(-1, 1), (-.5, 1), (-.48, 0), (0, 0), (1, 0)]),
    "gazeR": ("ParamEyeBallX", [(-1, 0), (0, 0), (.48, 0), (.5, 1), (1, 1)]),
    "blinkL": ("ParamEyeLOpen", SHUT),
    "blinkR": ("ParamEyeROpen", SHUT),
    "closed": ("ParamMouthOpenY", SHUT),
}


def expression_keys(part):
    """Suffixes use screen direction for gaze, anatomical side for the eyelid."""
    if not part:
        yield {}, 1
    elif part.startswith("gaze") and len(part) == 6:
        param, offsets = LAYERS[part[:5]]
        lid, blinks = LAYERS["blink" + part[-1]]
        for x, enabled in offsets:
            for opened, shut in blinks:
                yield {param: x, lid: opened}, enabled * (1 - shut)
    else:
        if part.startswith("gaze"):
            raise ValueError("A gaze patch must be associated with one eyelid")
        param, states = LAYERS[part]
        for value, enabled in states:
            yield {param: value}, enabled


def operations(mesh, views):
    """Return seed/set pairs for keyform_apply. The seven views are ordered left to right."""
    if len(views) != 7 or len(set(views)) != 7:
        raise ValueError("Expected seven distinct views")
    name, _, part = mesh["layerId"].partition("_")
    angle = 10 * (views.index(name) - 3)
    # Short transition at the midpoint prevents two readable face outlines.
    points = {-30, 0, 30, angle - 5.02, angle - 5, angle + 4.98, angle + 5}
    ops = []
    for x in sorted(points):
        if not -30 <= x <= 30:
            continue
        visible = int(angle - 5 <= x < angle + 5)
        for key, opacity in expression_keys(part):
            data = dict(target=mesh["target"], key={"ParamAngleX": x, **key})
            ops.append(dict(op="seed", **data))
            ops.append(dict(op="set", channels=dict(opacity=visible * opacity), **data))
    return ops
