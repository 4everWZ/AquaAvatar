"""Sculpt the standing fluke arch in the two generators' common metre frame."""

import numpy as np


def _ease(lo, hi, value):
    t = np.clip((value - lo) / (hi - lo), 0.0, 1.0)
    return t**3 * (10 - 15 * t + 6 * t**2)


def round_flukes(form, vertices, paint, station, cos_angle):
    # Lower the tips while carrying the rear arch across both lobes. Work on
    # the welded surface, preserving the span, UVs and bind weights.
    reach, crown, tip, notch, heel, pad_end, edge = {
        "chibi": (0.331, 0.054, 0.018, 0.019, 0.190, 0.351, 0.437),
        "mature": (0.338, 0.062, 0.026, 0.026, 0.260, 0.400, 0.481),
    }[form]
    x, y, z = vertices.T
    span = np.abs(x) / np.max(np.abs(x))
    arch = _ease(0.093, reach, y) * (1 - _ease(0.150, 0.290, z))
    shoulder = crown * (1 - span**5) * _ease(0.003, 0.059, z)
    # Lift the centre of the underside as well as its rim. Raising only the
    # trailing edge leaves the lower belly visible through the V in rear view.
    channel = (0.38 + 0.62 * _ease(0.09, heel, y)) * (1 - 0.45 * _ease(0.24, 0.38, y))
    cleft = notch * np.exp(-(span / 0.173) ** 2) * (1 - _ease(0.015, 0.105, z)) * channel
    # Roll off both the outer and trailing edges of each contact patch.
    outer = _ease(0.34, 0.79, span) * 0.024 * (1 - span**3)
    trailing = _ease(pad_end, edge, y) * 0.013 * (1 - span**2)
    underside = (outer + trailing) * (1 - _ease(0.012, 0.060, z))
    z += arch * (shoulder + underside - tip * span**5) + cleft
    if form == "chibi":
        # The shorter Chibi fluke curves down sooner at the back.
        y -= 0.015 * _ease(0.290, 0.448, y)

    # A painted dark line on the welded edge reads as a second fin when
    # seen from below. Leave the silhouette to the material's facing ramp.
    dorsal = _ease(-0.46, 0.22, cos_angle)
    wash = dorsal * _ease(0.54, 0.72, station) * (1 - _ease(0.75, 0.96, station))
    paint += (np.array([0.026, 0.102, 0.56]) - paint) * (0.80 * wash[:, None])
    belly = (1 - dorsal) * _ease(0.30, 0.58, station)
    paint += (np.array([0.34, 0.49, 0.96]) - paint) * (0.55 * belly[:, None])
