"""Small mesh primitives for the offline five-view study. Run inside Blender."""
from math import cos, sin, tau, pi

import bpy
from mathutils import Vector


def rgb(hex_color):
    def channel(value):
        c = value / 255
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return tuple(channel(c) for c in bytes.fromhex(hex_color.lstrip('#')))


def material(color):
    name = 'Swatch ' + color
    result = bpy.data.materials.get(name)
    if result is None:
        result = bpy.data.materials.new(name)
        result.diffuse_color = (*rgb(color), 1)
    return result


def mesh(name, verts, faces, color, smooth=True):
    data = bpy.data.meshes.new(name)
    data.from_pydata(verts, [], faces)
    data.update()
    if isinstance(color, str):
        data.materials.append(material(color))
    else:
        if len(color) != len(faces):
            raise ValueError(name + ' needs a colour per face')
        palette = {}
        for face, swatch in zip(data.polygons, color):
            if swatch not in palette:
                palette[swatch] = len(palette)
                data.materials.append(material(swatch))
            face.material_index = palette[swatch]
    if smooth:
        data.polygons.foreach_set('use_smooth', [True] * len(faces))
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    return obj


def bridge(rows, n, caps=True):
    faces = []
    for j in range(rows - 1):
        for i in range(n):
            a = j * n + i
            b = j * n + (i + 1) % n
            faces.append((a, b, b + n, a + n))
    if caps:
        faces.extend((tuple(reversed(range(n))), tuple(range((rows - 1) * n, rows * n))))
    return faces


def loft(name, rows, color, n=48):
    verts = [(x + rx * cos(tau * i / n), y + ry * sin(tau * i / n), z)
             for z, x, y, rx, ry in rows for i in range(n)]
    return mesh(name, verts, bridge(len(rows), n), color)


def ball(name, center, radii, color, rotation=(0, 0, 0)):
    rx, ry, rz = radii
    n = 28 if max(radii) > 0.25 else 18 if max(radii) > .09 else 10
    m = n // 2
    verts = [(rx * cos(theta) * cos(i * tau / n), ry * cos(theta) * sin(i * tau / n), rz * sin(theta))
             for j in range(1, m) for theta in [pi * (j / m - 0.5)] for i in range(n)]
    faces = bridge(m - 1, n, False)
    k = len(verts)
    verts.extend([(0, 0, -rz), (0, 0, rz)])
    for i in range(n):
        nxt = (i + 1) % n
        faces.extend(((k, nxt, i), (k + 1, k - n + i, k - n + nxt)))
    obj = mesh(name, verts, faces, color)
    obj.location = center
    obj.rotation_euler = rotation
    return obj


def tube(name, points, radii, color, n=16):
    points = [Vector(p) for p in points]
    if isinstance(radii, (int, float)):
        radii = [radii] * len(points)
    if len(points) != len(radii):
        raise ValueError(name + ' needs a radius for each section')
    verts = []
    last = None
    for i, p in enumerate(points):
        tangent = (points[min(i + 1, len(points) - 1)] - points[max(i - 1, 0)]).normalized()
        side = tangent.orthogonal().normalized() if last is None else (last - tangent * last.dot(tangent)).normalized()
        other = tangent.cross(side)
        for j in range(n):
            t = tau * j / n
            verts.append(tuple(p + radii[i] * (cos(t) * side + sin(t) * other)))
        last = side
    return mesh(name, verts, bridge(len(points), n), color)


def line(name, points, radius, color, closed=False):
    curve = bpy.data.curves.new(name, 'CURVE')
    curve.dimensions = '3D'
    curve.bevel_depth = radius
    curve.bevel_resolution = 1
    curve.use_fill_caps = True
    spline = curve.splines.new('POLY')
    spline.points.add(len(points) - 1)
    spline.points.foreach_set('co', [v for p in points for v in (*p, 1)])
    spline.use_cyclic_u = closed
    curve.materials.append(material(color))
    obj = bpy.data.objects.new(name, curve)
    bpy.context.collection.objects.link(obj)
    return obj
