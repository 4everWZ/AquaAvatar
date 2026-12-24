"""Identify wholly alpha-clipped triangles on a measured RGBA8/MASK render path.

Supply the actual linear/trilinear repeating sampler, the source alpha plane
and all levels read from that texture object, with v=0 in row zero. An
unverified sampler, mismatched source or unsupported face returns UNKNOWN.
Callers still decide whether an invisible surface is an intended physics proxy.
"""
from dataclasses import dataclass
from math import ceil, floor, fsum, inf, isfinite, nextafter, ulp
from numbers import Real
from struct import pack, unpack
from typing import Sequence

UV_ROW_ORDER = 'u0-col0-v0-row0'
ACTUAL_MIP_READBACK = 'actual-uploaded-rgba8-alpha-mip-chain'
REPEAT = 10497
LINEAR = 9729
LINEAR_MIPMAP_LINEAR = 9987

# Match the already validated authoring tolerance. It is not a claim about
# undocumented interpolation precision on other renderers/backends.
# We also expand the UV box by eight float32 ulps (with a floor at unit scale)
# to avoid optimistic endpoint/filter rounding near a texel or wrap boundary.
UV_REL_PAD = 2.0 ** -20
MAX_RECT_POINTS = 262144
WHOLE_MASKED = 'wholly_masked'
UNKNOWN = 'unknown'


@dataclass(frozen=True)
class AlphaPlane:
    width: int
    height: int
    alpha: bytes
    order: str


@dataclass(frozen=True)
class MaskSampling:
    alpha_mode: str
    alpha_cutoff: float
    color_alpha: float
    texture_coord: int
    has_texture_transform: bool
    texture_semantic: str
    actual_readback_kind: str
    wrap_s: int
    wrap_t: int
    min_filter: int
    mag_filter: int
    max_anisotropy: float


@dataclass(frozen=True)
class MipBound:
    level: int
    width: int
    height: int
    # Conservative bilinear maximum over the (padded) complete UV AABB,
    # or the whole-level max fallback if the exact grid budget is exceeded.
    rect_alpha_upper_u8: float
    guarded_alpha_upper_u8: float
    method: str


@dataclass(frozen=True)
class FaceBound:
    status: str
    reason: str
    # Conservative lower enclosing shader float32 cutoff.
    alpha_cutoff: float | None
    alpha_upper: float | None
    uv_aabb: tuple[float, float, float, float] | None
    levels: tuple[MipBound, ...] = ()


def _finite_number(x):
    if not isinstance(x, Real) or isinstance(x, bool):
        return False
    try:
        return isfinite(float(x))
    except (TypeError, ValueError, OverflowError):
        return False


def _unit(x):
    return _finite_number(x) and 0 <= x <= 1


def _f32_enclose(x, upward):
    # Positive [0,1] source shader values. Uniforms round to float32; retain
    # an enclosing value even when the source JSON was nonrepresentable.
    x = float(x)
    y = unpack('>f', pack('>f', x))[0]
    if (upward and y < x) or (not upward and y > x):
        i = unpack('>I', pack('>f', y))[0] + (1 if upward else -1)
        y = unpack('>f', pack('>I', i))[0]
    return y


def _valid_plane(p):
    return (isinstance(p, AlphaPlane) and type(p.width) is int
            and type(p.height) is int and p.width > 0 and p.height > 0
            and p.order == UV_ROW_ORDER and type(p.alpha) is bytes
            and len(p.alpha) == p.width * p.height)


def _sampling_error(s):
    if not isinstance(s, MaskSampling):
        return 'missing_sampled_material_contract'
    if s.alpha_mode != 'MASK' or s.texture_semantic != 'baseColor':
        return 'unsupported_material_binding'
    if not _unit(s.alpha_cutoff) or not _unit(s.color_alpha):
        return 'unsupported_alpha_factor_or_cutoff'
    if type(s.texture_coord) is not int or s.texture_coord != 0 or s.has_texture_transform is not False:
        return 'unsupported_uv_binding_or_transform'
    if s.actual_readback_kind != ACTUAL_MIP_READBACK:
        return 'no_actual_mip_readback'
    if ((s.wrap_s, s.wrap_t, s.min_filter, s.mag_filter) != (
            REPEAT, REPEAT, LINEAR_MIPMAP_LINEAR, LINEAR)
            or not _finite_number(s.max_anisotropy) or s.max_anisotropy != 1):
        return 'unsupported_sampled_sampler'
    return None


def _chain_error(source, levels):
    if not _valid_plane(source):
        return 'invalid_or_unknown_source_alpha_plane'
    if not levels or not all(_valid_plane(p) for p in levels):
        return 'invalid_or_unknown_readback_alpha_plane'
    first = levels[0]
    if (first.width, first.height) != (source.width, source.height):
        return 'source_readback_size_mismatch'
    # No implicit rotation/flip, rescale, inference from symmetric content, or
    # inferred orientation based on a visual sample. Compare the alpha plane.
    if first.alpha != source.alpha:
        return 'source_readback_alpha_or_orientation_mismatch'
    w, h = source.width, source.height
    sizes = [(w, h)]
    while (w, h) != (1, 1):
        w, h = max(1, w // 2), max(1, h // 2)
        sizes.append((w, h))
    if [(p.width, p.height) for p in levels] != sizes:
        return 'incomplete_or_wrong_mip_chain'
    return None


def _axis_points(lo, hi, n):
    """Texture-center coordinates, inclusive. REPEAT means period n.

    If the interval covers a complete period, all n texel centers suffice:
    for each fixed transverse coordinate the maximum is at a center.
    Otherwise include both interval endpoints and every intervening center.
    The one-period shift also prevents large translated UVs from creating an
    unbounded enumeration. An interval spanning many repeats is still cheap.
    """
    pad = max(UV_REL_PAD * max(1., abs(lo), abs(hi)),
              4 * ulp(max(1., abs(lo), abs(hi))))
    lo, hi = nextafter(lo - pad, -inf), nextafter(hi + pad, inf)
    span = hi - lo
    if not isfinite(span) or span >= 1:
        return range(n)
    left = nextafter((lo % 1.) * n - .5, -inf)
    right = nextafter(left + span * n, inf)
    # An outward adjustment to left also affects right; expand independently
    # to bound both true endpoints. At a numerical seam, periodicity holds.
    right = nextafter(right + 4 * ulp(max(1., abs(right), abs(left))), inf)
    return (left, *range(ceil(left), floor(right) + 1), right)


def _weights(x, n):
    k = floor(x)
    t = x - k
    return k % n, (k + 1) % n, t


def _level_max(p, box, global_max):
    if global_max == 0:
        return 0., 'uniform_zero'
    x0, y0, x1, y1 = box
    xs = _axis_points(x0, x1, p.width)
    ys = _axis_points(y0, y1, p.height)
    # Bound memory/work even for enormous UV intervals or generated meshes.
    # The whole-level maximum always bounds any linear sample of that level.
    if len(xs) * len(ys) > MAX_RECT_POINTS:
        return float(global_max), 'whole_level_upper_fallback'
    if isinstance(xs, range) and isinstance(ys, range):
        return float(global_max), 'whole_periods'
    # Bilinear interpolation is affine along each axis inside each texel-center
    # cell. On the intersection rectangle its largest value occurs at a corner.
    w, h, a = p.width, p.height, p.alpha
    xw = tuple(_weights(x, w) for x in xs)
    yw = tuple(_weights(y, h) for y in ys)
    best = 0.
    for j, k, v in yw:
        jr, kr = j*w, k*w
        for i, l, u in xw:
            c = fsum((a[jr+i]*(1-u)*(1-v), a[jr+l]*u*(1-v),
                      a[kr+i]*(1-u)*v, a[kr+l]*u*v))
            best = max(best, c)
            if best >= global_max:
                return float(global_max), 'rect_bilinear'
    # A tiny upward roundoff buffer, in addition to outward UV padding and
    # filtering margin below. Convex weights cannot exceed the whole-level max.
    return min(float(global_max), nextafter(best, inf)) if best else 0., 'rect_bilinear'


class MaskAlphaProof:
    """Validate matched readback/material once; classify each independent UV triangle.

    Callers *must* derive sampling from the actual base-color texture object
    and verify source image association before instantiation. Alpha equality
    is a content/orientation check on that association, not an object identity
    or a certificate for unmeasured drivers. Mesh editing is intentionally
    absent. An unproven triangle is retained by any downstream author.
    """

    def __init__(self, sampling: MaskSampling, source: AlphaPlane,
                 levels: Sequence[AlphaPlane]):
        self._sampling = sampling
        try:
            self._levels = tuple(levels)
        except TypeError:
            self._levels = ()
        self.validation_error = (_sampling_error(sampling)
                                 or _chain_error(source, self._levels))
        self._global = (tuple(max(p.alpha) for p in self._levels)
                        if self.validation_error is None else ())

    def classify(self, uv, vertex_alpha=None):
        """UV: three two-component TEXCOORD_0 samples from the actual primitive.

        vertex_alpha=None explicitly means COLOR_0 absent or RGB-only,
        i.e. effective alpha=1. For a real COLOR_0 alpha attribute pass all
        three corner values. Unknown/non-finite/out-of-range values fail closed.
        """
        s = self._sampling
        cut = _f32_enclose(s.alpha_cutoff, False) if isinstance(s, MaskSampling) and _unit(s.alpha_cutoff) else None
        if self.validation_error:
            return FaceBound(UNKNOWN, self.validation_error, cut, None, None)
        try:
            q = tuple(tuple(p) for p in uv)
        except TypeError:
            q = ()
        if len(q) != 3 or any(len(p) != 2 or not all(_finite_number(x) for x in p) for p in q):
            return FaceBound(UNKNOWN, 'invalid_or_unknown_face_uv', cut, None, None)
        q = tuple(tuple(float(x) for x in p) for p in q)
        box = (min(p[0] for p in q), min(p[1] for p in q),
               max(p[0] for p in q), max(p[1] for p in q))
        if vertex_alpha is None:
            va = (1., 1., 1.)
        else:
            try:
                va = tuple(vertex_alpha)
            except TypeError:
                va = ()
        if len(va) != 3 or not all(_unit(x) for x in va):
            return FaceBound(UNKNOWN, 'unsupported_or_unknown_vertex_alpha', cut, None, box)
        output = []
        for l, (p, g) in enumerate(zip(self._levels, self._global)):
            raw, method = _level_max(p, box, g)
            # Keep the predeclared per-mip (level+1) alpha-unit tolerance;
            # magnification and every trilinear interpolation are also bounded.
            guarded = min(255., nextafter(raw + l + 1, inf))
            output.append(MipBound(l, p.width, p.height, raw, guarded, method))
        # Trilinear blends two adjacent nonnegative bounded linear values.
        # Perspective-convex COLOR_0 alpha cannot exceed its corner maximum.
        # Enclose the sampled factor and each float32 shader multiplication.
        # The interpolated vertex alpha is convex, with a small numerical pad;
        # exact zero or the standard default alpha=1 remain exact.
        ta = _f32_enclose(max(p.guarded_alpha_upper_u8 for p in output) / 255, True)
        ca = _f32_enclose(s.color_alpha, True)
        vmax = float(max(va))
        vv = _f32_enclose(min(1., vmax + UV_REL_PAD) if vmax else 0., True)
        upper = min(1., _f32_enclose(_f32_enclose(ta * ca, True) * vv, True))
        status = WHOLE_MASKED if upper < cut else UNKNOWN
        return FaceBound(status, 'strict_upper_below_cutoff' if status == WHOLE_MASKED
                         else 'upper_not_strictly_below_cutoff', cut, upper, box, tuple(output))
