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

    # A quarter circle tangent to the heel and the lower belly. Intersect
    # each diagonal y-z=constant with this arc or its tangent extensions.
    # The slide preserves station order and fades out before the contact pads.
    heel_y, radius, start, end = (
        (0.078, 0.077, 0.120, 0.230) if form == "chibi" else (0.111, 0.110, 0.190, 0.320)
    )
    diagonal = y - z
    offset = diagonal - heel_y + 0.014
    arc = 2 * radius - np.sqrt(np.maximum(0.0, 2 * radius**2 - offset**2))
    arc = np.where(np.abs(offset) < radius, arc, np.abs(offset))
    fillet = 0.5 * (offset + arc) + heel_y - y
    fillet *= _ease(-0.135, -0.025, diagonal) * (1 - _ease(start, end, diagonal))
    fillet *= (1 - _ease(0.010, 0.116, np.abs(x))) * _ease(0.26, 0.84, -cos_angle)
    y += fillet
    z += fillet

    # Tilt the trailing rim rearward along the descending arc. The same
    # shear acts on both faces including the seam, keeping the blade welded.
    reach, level, tilt, fade = (
        (0.432, 0.025, 0.41, 0.119) if form == "chibi" else (0.493, 0.038, 0.44, 0.145)
    )
    y += _ease(reach - 0.120, reach - 0.012, y) * (level - z) * tilt * (1 - _ease(0.024, fade, z))
    z -= (0.007 * _ease(0.232, 0.293, y) * (1 - _ease(0.291, 0.408, y))
          * _ease(0.060, 0.125, z) * (1 - _ease(0.11, 0.185, np.abs(x))))
    z -= 0.007 * _ease(reach - 0.055, reach, y) * _ease(0.16, 0.40, span)
    # Ease the raised outer rim into the contact patch. Otherwise the near
    # tip sits over the back edge like a second pale triangular flap.
    roll = np.exp(-((span - 0.816) / 0.205)**2) * (1 - _ease(0.044, 0.108, z))
    z *= 1 - 0.51 * roll * _ease(0.773, 0.976, station)
    z += 0.005 * np.exp(-((y - (0.149 if form == "chibi" else 0.202)) / 0.042)**2) * (1 - _ease(0.018, 0.059, z))
    if form == "chibi":
        bridge = _ease(0.238, 0.3, y) * (1 - _ease(0.305, 0.397, y))
        z -= 0.003 * bridge * _ease(0.05, 0.119, z) * (1 - _ease(0.13, 0.210, np.abs(x)))
        y -= 0.002 * _ease(reach - 0.100, reach, y) * _ease(0.008, 0.062, z) * (1 - _ease(0.042, 0.134, z))

    # A painted dark line on the welded edge reads as a second fin when
    # seen from below. Leave the silhouette to the material's facing ramp.
    dorsal = _ease(-0.46, 0.22, cos_angle)
    # Push the sapphire into the middle of each lobe. Stagger the blue-to-
    # cyan transition across the span so it follows the sweep of each blade.
    flow = station - 0.048 * np.exp(-((span - 0.42) / 0.27)**2)
    wash = dorsal * _ease(0.54, 0.72, station) * (1 - _ease(0.747, 0.978, flow))
    paint += (np.array([0.012, 0.075, 0.54]) - paint) * (0.94 * wash[:, None])
    cyan = _ease(0.743, 0.89, flow) * (1 - _ease(0.89, 0.986, flow))
    paint += (np.array([0.060, 0.475, 1.0]) - paint) * (0.49 * cyan[:, None])
    belly = (1 - dorsal) * _ease(0.30, 0.58, station)
    paint += (np.array([0.34, 0.49, 0.96]) - paint) * (0.55 * belly[:, None])

    # Wrap the ventral leading edge in the same blue as the upper blade.
    # A surface distance ramp crosses the outermost ring continuously even
    # when the wing is seen edge-on at 90 degrees.
    front = 0.182 if form == "chibi" else 0.218
    side = _ease(front, front + 0.092, y) * _ease(0.085, 0.26, span)
    side *= 1 - _ease(0.040, 0.100, z)
    toward_tip = _ease(front + 0.071, reach, y)
    rim = 1 - _ease(0.000, 0.087, z)
    falloff = (0.55 + 0.45 * toward_tip) * rim
    blue = np.array([0.022, 0.18, 0.79])
    pearl = np.array([0.455, 0.84, 1.00])
    edge_color = blue + (pearl - blue) * falloff[:, None]
    paint += (edge_color - paint) * (0.90 * side[:, None])
    arc = span - 0.68 * (station - 0.695)
    veins = sum(np.exp(-((arc - u) / 0.021)**2) for u in (0.14, 0.295, 0.45, 0.63))
    glints = veins * _ease(0.717, 0.858, station) * (1 - _ease(0.874, 0.953, station)) * dorsal
    paint += (np.array([0.58, 0.88, 1.00]) - paint) * (0.061 * glints[:, None])
