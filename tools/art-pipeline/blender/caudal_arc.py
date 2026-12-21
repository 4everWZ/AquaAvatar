"""Rest profile and skin weights for the articulated r18 caudal chain."""

import numpy as np

from fluke_relief import _ease


# World-space (aft, up) in metres. Fit the lower pivots inside the actual
# rounded mesh, including its raised fluke shoulder, before skinning.
JOINTS = {
    "chibi": ((.088, .391), (.133, .302), (.150, .199), (.175, .123),
              (.226, .077), (.304, .057), (.390, .033)),
    "mature": ((.076, .949), (.159, .790), (.201, .575), (.185, .398),
               (.165, .229), (.213, .116), (.295, .071), (.410, .032)),
}


def fit_arc(form, vertices, bone_params):
    """Round both faces of the bend, then project their weights separately."""
    x, y, z = vertices.T
    chibi = form == "chibi"
    # Slide along (1, 1), preserving vertex order on each side of the bend.
    # Each quarter-circle shares its tangents with the shaft and the blade.
    diagonal = y - z
    lateral = 1 - _ease(.018, .102 if chibi else .085, np.abs(x))
    joints = np.asarray(JOINTS[form])
    spine = np.interp(diagonal, joints[:, 0] - joints[:, 1], joints.sum(axis=1))
    dorsal = _ease(-.035, .035, y + z - spine)
    curves = (
        (.227, .089, .125, dorsal), (.078, .012, .080, 1 - dorsal)
    ) if chibi else (
        (.219, .119, .120, dorsal), (.111, .014, .116, 1 - dorsal)
    )
    for aft, up, radius, face in curves:
        d = diagonal - (aft - up)
        arc = 2 * radius - np.sqrt(np.maximum(0, 2 * radius**2 - d**2))
        target = aft + .5 * (d + np.where(np.abs(d) < radius, arc, np.abs(d)))
        mix = .75 * face * lateral * (1 - _ease(.27, 1.38, np.abs(d) / radius))
        slide = mix * (target - y)
        y += slide
        z += slide

    # The ventral path is longer than the dorsal path. A single weight per
    # ring otherwise makes the belly collapse as the joints unfold.
    bt = bone_params[:, 0]
    numerator = np.zeros_like(bt)
    denominator = np.zeros_like(bt)
    for i, (origin, axis) in enumerate(zip(joints[:-1], np.diff(joints, axis=0)), 1):
        along = (vertices[:, 1:] - origin) @ axis / (axis @ axis)
        proximity = np.exp(-.75625 * (bt - i)**2)
        numerator += proximity * (i + along - .5)
        denominator += proximity
    projected = np.clip(numerator / denominator, 1, len(joints) - 1)
    bt += (projected - bt) * _ease(1, 2.35, bt) * (.86 if chibi else .08)


def arc_weights(chain, bt, fluke, flex):
    """Quadratic B-spline. At most three shaft influences plus one blade."""
    k = int(bt + .5)
    d = bt - k
    weights = (.5 * (.5 - d)**2, .75 - d*d, .5 * (.5 + d)**2)
    out = {}
    for i, weight in enumerate(weights, k - 1):
        bone = chain[max(0, min(i, len(chain) - 1))]
        out[bone] = out.get(bone, 0.0) + weight * (1 - flex)
    if bt < .5:
        # The pelvic cap stays fixed on its original parent.
        out[chain[0]], out[chain[1]] = 1 - bt, bt
    out[fluke] = flex
    return list(out.items())
