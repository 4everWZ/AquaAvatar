"""Pure-numpy 2K anime texture generator for Aqua Chibi v1 (zero PIL/external deps)."""

from __future__ import annotations

import bpy
import numpy as np


def _srgb_hex(code: str) -> np.ndarray:
    h = code.lstrip("#")
    return np.array([int(h[i : i + 2], 16) / 255.0 for i in (0, 2, 4)], dtype=np.float32)


def _srgb_to_linear(c: np.ndarray) -> np.ndarray:
    c = np.clip(c, 0.0, 1.0)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def _smoothstep(edge0: float, edge1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - edge0) / (edge1 - edge0 + 1e-12), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _blend(dst: np.ndarray, color: np.ndarray, alpha: np.ndarray) -> None:
    a = np.clip(alpha, 0.0, 1.0)[..., None]
    dst[:] = dst * (1.0 - a) + color[None, None, :] * a


def _blend_img(dst: np.ndarray, color_img: np.ndarray, alpha: np.ndarray) -> None:
    a = np.clip(alpha, 0.0, 1.0)[..., None]
    dst[:] = dst * (1.0 - a) + color_img * a


def _make_blender_image(name: str, rgba_srgb: np.ndarray) -> bpy.types.Image:
    """Create a packed Blender Image from an (H, W, 4) float32 sRGB array (bottom-to-top)."""
    h, w, _ = rgba_srgb.shape
    old = bpy.data.images.get(name)
    if old is not None:
        bpy.data.images.remove(old)
    img = bpy.data.images.new(name=name, width=w, height=h, alpha=True, float_buffer=False)
    img.colorspace_settings.name = "sRGB"
    # Note: Blender stores pixels sRGB-encoded when float_buffer=False & colorspace=sRGB
    img.pixels.foreach_set(np.clip(rgba_srgb, 0.0, 1.0).astype(np.float32).ravel())
    img.update()
    img.pack()
    return img


def _grid(size: int) -> tuple[np.ndarray, np.ndarray]:
    """Return (u, v) arrays in [0, 1] matching Blender bottom-up UV coordinates."""
    lin = np.linspace(0.0, 1.0, size, dtype=np.float32)
    u, v = np.meshgrid(lin, lin)
    return u, v


def _sd_ellipse(x: np.ndarray, y: np.ndarray, cx: float, cy: float, rx: float, ry: float) -> np.ndarray:
    return np.sqrt(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2) - 1.0


def _sd_segment(px: np.ndarray, py: np.ndarray, ax: float, ay: float, bx: float, by: float) -> np.ndarray:
    pax, pay = px - ax, py - ay
    bax, bay = bx - ax, by - ay
    h = np.clip((pax * bax + pay * bay) / (bax * bax + bay * bay + 1e-12), 0.0, 1.0)
    return np.hypot(pax - bax * h, pay - bay * h)


def _sd_circle(x: np.ndarray, y: np.ndarray, cx: float, cy: float, r: float) -> np.ndarray:
    return np.hypot(x - cx, y - cy) - r


def make_face_texture(size: int = 1024) -> bpy.types.Image:
    """Sweet chibi skin with soft peach cheek blushes, subtle slash lines, and warm shading.

    UV convention: u in [0,1] across front face left-to-right (0.5 center),
    v in [0,1] chin-to-forehead.
    """
    u, v = _grid(size)
    rgb = np.broadcast_to(_srgb_hex("#FFEAE0"), (size, size, 3)).copy()

    # Very subtle warm forehead/temple tint under bangs
    forehead = _smoothstep(0.60, 0.96, v)
    _blend(rgb, _srgb_hex("#F9CFC3"), forehead * 0.38)

    # Soft jaw/chin warmth
    chin = _smoothstep(0.24, 0.02, v) * _smoothstep(0.42, 0.08, np.abs(u - 0.5))
    _blend(rgb, _srgb_hex("#F7C8BF"), chin * 0.28)

    # Cute rosy oval cheek blushes positioned under outer eyes
    for side in (-1.0, 1.0):
        cx = 0.5 + side * 0.225
        cy = 0.355
        d = ((u - cx) / 0.095) ** 2 + ((v - cy) / 0.052) ** 2
        blush = np.exp(-d * 1.65)
        _blend(rgb, _srgb_hex("#FF9999"), blush * 0.44)
        # Warm deeper core blush
        blush_core = np.exp(-d * 4.0)
        _blend(rgb, _srgb_hex("#FF7D88"), blush_core * 0.22)
        # Tiny anime diagonal blush highlights
        for k in (-1, 0, 1):
            bx = cx + k * 0.024
            by = cy + 0.002
            ds = _sd_segment(u, v, bx - 0.006, by - 0.011, bx + 0.006, by + 0.011)
            stroke = 1.0 - _smoothstep(0.002, 0.005, ds)
            _blend(rgb, _srgb_hex("#FF6678"), stroke * 0.28)

    # Delicate tiny nose dot highlight & soft underside shadow
    nose_sh = np.exp(-(((u - 0.5) / 0.014) ** 2 + ((v - 0.365) / 0.009) ** 2) * 2.2)
    _blend(rgb, _srgb_hex("#E5A89C"), nose_sh * 0.55)
    nose_hi = np.exp(-(((u - 0.5) / 0.009) ** 2 + ((v - 0.382) / 0.007) ** 2) * 2.5)
    _blend(rgb, _srgb_hex("#FFF7F3"), nose_hi * 0.65)

    # Upper inner mouth area warm coral tint (UV mapped near v=0.22..0.28)
    alpha = np.ones((size, size, 1), dtype=np.float32)
    return _make_blender_image("ChibiV1_Face", np.concatenate([rgb, alpha], axis=-1))


def make_eye_iris_texture(size: int = 1024) -> bpy.types.Image:
    """Luminous anime deep-ocean sapphire-to-aqua iris with crescent glow & star highlights."""
    u, v = _grid(size)
    # Center (0.5, 0.5)
    dx = (u - 0.5) * 2.0
    dy = (v - 0.5) * 2.0
    r = np.hypot(dx / 0.86, dy / 0.94)
    ang = np.arctan2(dy, dx)

    # Clean white sclera base outside iris
    rgb = np.broadcast_to(_srgb_hex("#FBFCFF"), (size, size, 3)).copy()
    # Soft upper sclera cool shadow
    sclera_top = _smoothstep(0.45, 0.95, dy)
    _blend(rgb, _srgb_hex("#CED9F2"), sclera_top * 0.55)

    # Outer dark navy iris ring (crisp anime definition)
    iris_mask = 1.0 - _smoothstep(0.76, 0.80, r)
    iris_rgb = np.broadcast_to(_srgb_hex("#12266E"), (size, size, 3)).copy()

    # Vertical ocean gradient inside iris: deep midnight top -> cobalt mid -> bright aqua bottom
    t_top = _smoothstep(-0.30, 0.55, dy)
    t_bot = _smoothstep(0.25, -0.62, dy)
    _blend(iris_rgb, _srgb_hex("#1E54D8"), 1.0 - t_top * 0.65)
    _blend(iris_rgb, _srgb_hex("#0E2061"), t_top * 0.85)
    _blend(iris_rgb, _srgb_hex("#2BA4FF"), t_bot * 0.88)

    # Luminous bottom aqua crescent glow
    cresc_r = np.hypot(dx / 0.68, (dy + 0.25) / 0.50)
    crescent = (1.0 - _smoothstep(0.68, 0.96, cresc_r)) * _smoothstep(-0.02, -0.58, dy)
    _blend(iris_rgb, _srgb_hex("#6BE6FF"), crescent * 0.95)
    inner_glow = (1.0 - _smoothstep(0.32, 0.62, np.hypot(dx / 0.55, (dy + 0.34) / 0.34)))
    _blend(iris_rgb, _srgb_hex("#C4F7FF"), inner_glow * 0.72)

    # Fine radial iris fiber shimmer
    rays = (0.5 + 0.5 * np.sin(ang * 26.0)) ** 2 * 0.55 + (0.5 + 0.5 * np.sin(ang * 44.0 + 1.1)) ** 3 * 0.45
    ray_band = _smoothstep(0.18, 0.35, r) * (1.0 - _smoothstep(0.60, 0.74, r))
    _blend(iris_rgb, _srgb_hex("#7BD8FF"), rays * ray_band * 0.42)

    # Soft upper dark limbal arc
    limbus = _smoothstep(0.66, 0.76, r)
    _blend(iris_rgb, _srgb_hex("#0A1542"), limbus * 0.95)
    upper_shade = _smoothstep(0.10, 0.62, dy)
    _blend(iris_rgb, _srgb_hex("#08133D"), upper_shade * 0.65)

    # Deep oval anime pupil
    pr = np.hypot(dx / 0.30, (dy - 0.02) / 0.36)
    pupil = 1.0 - _smoothstep(0.75, 0.96, pr)
    _blend(iris_rgb, _srgb_hex("#081036"), pupil * 0.96)
    # Soft violet-blue rim around pupil
    p_rim = np.exp(-((pr - 0.92) / 0.22) ** 2) * _smoothstep(-0.35, 0.05, dy)
    _blend(iris_rgb, _srgb_hex("#2248B8"), p_rim * 0.35)

    # Tiny bright heart/diamond shimmer inside lower pupil rim
    dr = np.abs(dx - 0.0) / 0.075 + np.abs(dy + 0.28) / 0.075
    diamond = 1.0 - _smoothstep(0.85, 1.08, dr)
    _blend(iris_rgb, _srgb_hex("#E3FAFF"), diamond * 0.72)

    # Composite iris onto sclera
    _blend_img(rgb, iris_rgb, iris_mask)

    # Big glossy primary white specular highlight (upper-left offset)
    h1 = 1.0 - _smoothstep(0.175, 0.21, np.hypot((dx + 0.31) / 1.08, (dy - 0.33) / 0.92))
    _blend(rgb, _srgb_hex("#FFFFFF"), h1)

    # Secondary lower-right crisp white sparkle dot
    h2 = 1.0 - _smoothstep(0.085, 0.115, np.hypot(dx - 0.34, dy + 0.26))
    _blend(rgb, _srgb_hex("#F0FBFF"), h2 * 0.96)

    # Tiny four-point anime star highlight (upper-right)
    sx = np.abs(dx - 0.33)
    sy = np.abs(dy - 0.25)
    star = np.maximum(
        (1.0 - _smoothstep(0.015, 0.04, sx)) * (1.0 - _smoothstep(0.09, 0.14, sy)),
        (1.0 - _smoothstep(0.09, 0.14, sx)) * (1.0 - _smoothstep(0.015, 0.04, sy)),
    )
    _blend(rgb, _srgb_hex("#FFFFFF"), star * 0.92)

    # Delicate pale aqua bounce light along bottom-left edge
    h3 = 1.0 - _smoothstep(0.045, 0.08, np.hypot(dx + 0.38, dy + 0.22))
    _blend(rgb, _srgb_hex("#D2F8FF"), h3 * 0.78)

    alpha = np.ones((size, size, 1), dtype=np.float32)
    return _make_blender_image("ChibiV1_EyeIris", np.concatenate([rgb, alpha], axis=-1))


def make_hair_texture(size: int = 1024) -> bpy.types.Image:
    """Deep-sea sapphire -> royal cobalt -> luminous cyan-aqua wavy hair strand gradient.

    UV convention: v=0.0 is hair tip (luminous aqua), v=1.0 is hair root/crown (deep sapphire).
    """
    u, v = _grid(size)
    c_tip = _srgb_hex("#7EE4FF")
    c_low = _srgb_hex("#2FA8FA")
    c_mid = _srgb_hex("#2260E4")
    c_top = _srgb_hex("#1D43B8")

    # Smooth ocean gradient root -> tip
    rgb = np.broadcast_to(c_top, (size, size, 3)).copy()
    _blend(rgb, c_mid, _smoothstep(0.86, 0.48, v))
    _blend(rgb, c_low, _smoothstep(0.46, 0.18, v))
    _blend(rgb, c_tip, _smoothstep(0.22, 0.02, v))

    # Silky subtle vertical hair sheen streaks (softened so locks look cohesive, never striped!)
    strands = (
        0.55 * np.sin(u * np.pi * 6.0)
        + 0.30 * np.sin(u * np.pi * 12.0 + 0.9)
        + 0.15 * np.sin(u * np.pi * 24.0 + 2.1)
    )
    dark_grooves = _smoothstep(-0.22, -0.82, strands)
    _blend(rgb, _srgb_hex("#132A74"), dark_grooves * 0.14 * _smoothstep(0.08, 0.35, v))

    bright_sheen = _smoothstep(0.30, 0.86, strands)
    _blend(rgb, _srgb_hex("#99ECFF"), bright_sheen * 0.18)

    # Signature silky horizontal anime angel-ring highlight band across mid-upper hair
    wave = 0.014 * np.sin(u * np.pi * 2.0)
    ring_dist = np.abs(v - (0.69 + wave))
    ring_core = 1.0 - _smoothstep(0.024, 0.068, ring_dist)
    _blend(rgb, _srgb_hex("#C2F1FF"), ring_core * 0.46)

    alpha = np.ones((size, size, 1), dtype=np.float32)
    return _make_blender_image("ChibiV1_Hair", np.concatenate([rgb, alpha], axis=-1))


def make_apron_whale_texture(size: int = 1024) -> bpy.types.Image:
    """Crisp white maid apron with pale-blue stitched border & adorable spouting whale emblem."""
    u, v = _grid(size)
    rgb = np.broadcast_to(_srgb_hex("#F7FAFF"), (size, size, 3)).copy()

    # Soft fabric fold shading toward edges and bottom
    edge_x = np.abs(u - 0.5) * 2.0
    _blend(rgb, _srgb_hex("#DCE6FA"), _smoothstep(0.62, 1.0, edge_x) * 0.38)
    _blend(rgb, _srgb_hex("#E3ECFC"), _smoothstep(0.25, 0.0, v) * 0.28)
    # Subtle soft vertical pleat hints
    pleat = 0.5 + 0.5 * np.sin((u - 0.5) * np.pi * 9.0)
    _blend(rgb, _srgb_hex("#E4ECFC"), pleat * 0.14)

    # Delicate royal-blue & gold stitched hem line near bottom edge
    stitch_band = 1.0 - _smoothstep(0.004, 0.009, np.abs(v - 0.085))
    dash = _smoothstep(0.2, 0.4, np.sin(u * np.pi * 64.0))
    _blend(rgb, _srgb_hex("#5B88DA"), stitch_band * dash * 0.55)
    inner_line = 1.0 - _smoothstep(0.002, 0.006, np.abs(v - 0.115))
    _blend(rgb, _srgb_hex("#C9DAFA"), inner_line * 0.65)

    # --- Adorable Spouting Whale Emblem centered at (0.50, 0.46) ---
    wx = (u - 0.50) / 0.175
    wy = (v - 0.46) / 0.175

    # Round chubby whale body
    body_d = _sd_ellipse(wx, wy, -0.10, -0.05, 0.78, 0.56)
    # Upturned tail curve sweeping right & up
    tail_d = _sd_segment(wx, wy, 0.55, -0.02, 0.94, 0.26) - 0.17
    tail_base = _sd_ellipse(wx, wy, 0.62, -0.02, 0.32, 0.26)
    # Cute twin fluke lobes on whale icon
    fluke_l = _sd_ellipse(wx, wy, 0.93, 0.44, 0.22, 0.11)
    fluke_r = _sd_ellipse(wx, wy, 1.12, 0.26, 0.11, 0.21)
    # Tiny flipper
    fin = _sd_ellipse(wx + 0.15 * wy, wy, -0.22, -0.50, 0.20, 0.11)
    whale_d = np.minimum.reduce([body_d, tail_d, tail_base, fluke_l, fluke_r, fin])
    # Slightly tighten smooth SDF silhouette
    whale_mask = 1.0 - _smoothstep(-0.02, 0.03, whale_d)
    _blend(rgb, _srgb_hex("#1B43A8"), whale_mask)

    # Subtle cyan-blue top sheen on whale back
    back_sheen = whale_mask * _smoothstep(-0.05, 0.45, wy) * (1.0 - _smoothstep(0.45, 0.95, np.abs(wx + 0.12)))
    _blend(rgb, _srgb_hex("#357CE8"), back_sheen * 0.55)

    # Crisp white scalloped belly curve on lower front of whale
    belly_d = _sd_ellipse(wx, wy, -0.26, -0.45, 0.58, 0.34)
    belly_mask = whale_mask * (1.0 - _smoothstep(-0.02, 0.03, belly_d))
    _blend(rgb, _srgb_hex("#F7FAFF"), belly_mask)
    # Cute pale blue belly rib stripes
    for sx in (-0.42, -0.26, -0.10):
        rib = belly_mask * (1.0 - _smoothstep(0.015, 0.035, np.abs(wx - sx)))
        _blend(rgb, _srgb_hex("#C6DCF8"), rib * 0.65)

    # Happy dark navy eye dot & rosy cheek dot
    eye_d = _sd_circle(wx, wy, -0.46, -0.02, 0.068)
    _blend(rgb, _srgb_hex("#FFFFFF"), 1.0 - _smoothstep(0.0, 0.03, eye_d))
    pupil_d = _sd_circle(wx, wy, -0.47, -0.02, 0.044)
    _blend(rgb, _srgb_hex("#0E1A48"), 1.0 - _smoothstep(0.0, 0.02, pupil_d))
    cheek_d = _sd_ellipse(wx, wy, -0.32, -0.16, 0.085, 0.05)
    _blend(rgb, _srgb_hex("#FF9DB2"), whale_mask * (1.0 - _smoothstep(0.0, 0.03, cheek_d)) * 0.85)

    # Twin adorable turquoise water spout arcs + droplets!
    spout_l = _sd_segment(wx, wy, -0.18, 0.50, -0.38, 0.86) - 0.042
    spout_r = _sd_segment(wx, wy, -0.16, 0.50, 0.05, 0.88) - 0.042
    drop1 = _sd_circle(wx, wy, -0.47, 0.90, 0.075)
    drop2 = _sd_circle(wx, wy, 0.14, 0.92, 0.075)
    drop3 = _sd_circle(wx, wy, -0.16, 0.98, 0.055)
    spout_d = np.minimum.reduce([spout_l, spout_r, drop1, drop2, drop3])
    _blend(rgb, _srgb_hex("#3DB8FF"), 1.0 - _smoothstep(-0.015, 0.025, spout_d))
    _blend(rgb, _srgb_hex("#9CE8FF"), (1.0 - _smoothstep(-0.03, 0.005, spout_d)) * 0.55)

    alpha = np.ones((size, size, 1), dtype=np.float32)
    return _make_blender_image("ChibiV1_ApronWhale", np.concatenate([rgb, alpha], axis=-1))


def make_skirt_trim_texture(size: int = 2048) -> bpy.types.Image:
    """Deep royal navy skirt with crisp ornate gold embroidery filigree & pearl trim border.

    UV convention: u wraps around skirt circumference (repeating 8 ornate motifs cleanly),
    v=0.0 is lower hem edge, v=1.0 is waist.
    """
    u, v = _grid(size)
    c_navy = _srgb_hex("#1D2B5C")
    c_dark = _srgb_hex("#131D42")
    c_gold = _srgb_hex("#F2C95E")
    c_gold_hi = _srgb_hex("#FFE89C")
    c_gold_sh = _srgb_hex("#BA8C2A")

    rgb = np.broadcast_to(c_navy, (size, size, 3)).copy()
    # Gentle depth darkening near waist & inside pleat valleys
    _blend(rgb, c_dark, _smoothstep(0.55, 1.0, v) * 0.35)
    # Subtle woven twill & soft sheen band
    pleat_sh = 0.5 + 0.5 * np.cos(u * np.pi * 24.0)
    _blend(rgb, _srgb_hex("#273A7A"), pleat_sh * 0.16)
    _blend(rgb, c_dark, (1.0 - pleat_sh) * 0.18)

    # Repeating motif coordinate across 8 skirt panels
    m = 8.0
    mu = (u * m) % 1.0
    mx = (mu - 0.5) * 2.0  # [-1, 1] per motif panel

    # Bottom crisp double horizontal gold border bands
    band_low = 1.0 - _smoothstep(0.008, 0.015, np.abs(v - 0.055))
    band_mid = 1.0 - _smoothstep(0.005, 0.011, np.abs(v - 0.105))
    band_top = 1.0 - _smoothstep(0.006, 0.012, np.abs(v - 0.295))
    gold_mask = np.maximum.reduce([band_low, band_mid, band_top])

    # Graceful scalloped gold arch connecting motifs between v=0.105 and v=0.255
    arch_y = 0.165 + 0.075 * np.cos(mx * np.pi)
    arch = 1.0 - _smoothstep(0.005, 0.012, np.abs(v - arch_y))
    gold_mask = np.maximum(gold_mask, arch)

    # Secondary delicate upper counter-arch
    arch2_y = 0.220 - 0.045 * np.cos(mx * np.pi)
    arch2 = 1.0 - _smoothstep(0.003, 0.009, np.abs(v - arch2_y))
    gold_mask = np.maximum(gold_mask, arch2 * 0.9)

    # Central royal fleur-de-lis / trident crest inside each panel at (0, 0.24)
    stem = _sd_segment(mx, v, 0.0, 0.11, 0.0, 0.37) - 0.014
    fl_left = _sd_ellipse(mx + 0.25 * (v - 0.25), v, -0.16, 0.26, 0.075, 0.052)
    fl_right = _sd_ellipse(mx - 0.25 * (v - 0.25), v, 0.16, 0.26, 0.075, 0.052)
    fl_top = _sd_ellipse(mx, v, 0.0, 0.385, 0.068, 0.032)
    crest = 1.0 - _smoothstep(-0.004, 0.012, np.minimum.reduce([stem, fl_left, fl_right, fl_top]))
    gold_mask = np.maximum(gold_mask, crest)

    # Cute little gold ribbon bow at panel seams (|mx| close to 1)
    sx = 1.0 - np.abs(mx)
    bow_l = _sd_ellipse(sx, v, 0.14, 0.195, 0.095, 0.025)
    bow_k = _sd_circle(sx, v, 0.0, 0.195, 0.022)
    bow_t = _sd_segment(sx, v, 0.0, 0.19, 0.11, 0.12) - 0.010
    bow_m = 1.0 - _smoothstep(-0.004, 0.010, np.minimum.reduce([bow_l, bow_k, bow_t]))
    gold_mask = np.maximum(gold_mask, bow_m)

    # Little diamond pearl jewels tucked in arches
    d1 = _sd_circle(mx, v, 0.0, 0.15, 0.016)
    d2 = _sd_circle(np.abs(mx), v, 0.50, 0.215, 0.014)
    d3 = _sd_circle(np.abs(mx), v, 0.50, 0.145, 0.011)
    d4 = _sd_circle(mx, v, 0.0, 0.33, 0.012)
    dots = 1.0 - _smoothstep(0.0, 0.008, np.minimum.reduce([d1, d2, d3, d4]))
    gold_mask = np.maximum(gold_mask, dots)

    # Delicate shadow outline behind gold for pop
    _blend(rgb, c_gold_sh, _smoothstep(0.10, 0.50, gold_mask) * 0.55)
    _blend(rgb, c_gold, gold_mask)
    # Specular metallic twinkle on gold highlights
    twinkle = gold_mask * (0.5 + 0.5 * np.sin(u * np.pi * 24.0 + v * 12.0))
    _blend(rgb, c_gold_hi, twinkle * 0.45)

    alpha = np.ones((size, size, 1), dtype=np.float32)
    return _make_blender_image("ChibiV1_SkirtTrim", np.concatenate([rgb, alpha], axis=-1))


def make_tail_texture(size: int = 1024) -> bpy.types.Image:
    """Smooth cetacean dorsal-to-ventral gradient matching Q.png & Design Sheet v1.

    UV convention:
      u = 0.0 / 1.0 -> ventral midline (bottom belly), u = 0.5 -> dorsal midline (top back)
      v = 0.0 -> pelvis tail root, v = 1.0 -> fluke trailing edge / outer tips
    """
    u, v = _grid(size)
    # Distance from dorsal midline (0 at top, 1 at bottom belly)
    side = np.abs(u - 0.5) * 2.0  # 0=dorsal top, 0.5=lateral flank, 1.0=ventral bottom

    c_dorsal = _srgb_hex("#2347B0")
    c_mid = _srgb_hex("#3573E6")
    c_fluke_hi = _srgb_hex("#69C2FF")
    c_ventral = _srgb_hex("#E4F2FF")
    c_ventral_mid = _srgb_hex("#B7DCFF")

    # Base dorsal sapphire -> cobalt flank
    rgb = np.broadcast_to(c_dorsal, (size, size, 3)).copy()
    _blend(rgb, c_mid, _smoothstep(0.05, 0.50, side) * 0.85)

    # Fluke bright aqua-cerulean sweep toward rear tips (matches lovely glowing v1 flukes!)
    fluke_zone = _smoothstep(0.45, 0.94, v)
    _blend(rgb, c_fluke_hi, fluke_zone * (1.0 - _smoothstep(0.45, 0.90, side)) * 0.52)
    tip_glow = _smoothstep(0.76, 0.99, v) * _smoothstep(0.08, 0.42, side)
    _blend(rgb, _srgb_hex("#8CD9FF"), tip_glow * 0.45)

    # Soft smooth pale blue-white ventral belly transition
    ventral_mask = _smoothstep(0.56, 0.80, side)
    _blend(rgb, c_ventral_mid, _smoothstep(0.48, 0.68, side) * 0.68)
    _blend(rgb, c_ventral, ventral_mask * (1.0 - 0.25 * _smoothstep(0.72, 1.0, v)))

    # Subtle dorsal sleek longitudinal sheen highlights (gives wet marine cetacean feel!)
    gloss = np.exp(-((side - 0.20) / 0.08) ** 2) * _smoothstep(0.08, 0.35, v) * (1.0 - _smoothstep(0.85, 0.99, v))
    _blend(rgb, _srgb_hex("#76BDFF"), gloss * 0.24)
    # Soft central spine highlight strip (subtle, smooth, NO dorsal fin!)
    ridge_hi = np.exp(-(side / 0.06) ** 2) * _smoothstep(0.10, 0.45, v)
    _blend(rgb, _srgb_hex("#5A9EFF"), ridge_hi * 0.16)

    # Subtle fluke fan-rib shading streaks
    rib_wave = 0.5 + 0.5 * np.sin((side - 0.2) * np.pi * 12.0)
    _blend(rgb, _srgb_hex("#8FD5FF"), fluke_zone * rib_wave * (1.0 - ventral_mask) * 0.14)

    alpha = np.ones((size, size, 1), dtype=np.float32)
    return _make_blender_image("ChibiV1_Tail", np.concatenate([rgb, alpha], axis=-1))


def generate_all_textures() -> dict[str, bpy.types.Image]:
    """Generate and pack all procedural 2K anime textures inside Blender."""
    return {
        "face": make_face_texture(1024),
        "eye_iris": make_eye_iris_texture(1024),
        "hair": make_hair_texture(1024),
        "apron_whale": make_apron_whale_texture(1024),
        "skirt_trim": make_skirt_trim_texture(2048),
        "tail": make_tail_texture(1024),
    }
