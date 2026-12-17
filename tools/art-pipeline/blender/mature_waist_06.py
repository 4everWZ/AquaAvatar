"""Fit the dress to the continuous pelvic section on the private 07 copy."""

from math import cos, pi, sin

import bpy
from mathutils import Vector

from mature_caudal import smooth

LINING = "06 | Pleated rear lining"
SASH = "06 | Rear waist wrap"
KNOT = "Mature waist bow | folded silk knot"
LOOPS = ("Spring_61_ribbon_left_loop", "Spring_62_ribbon_right_loop")
STREAMERS = ("Spring_63_ribbon_left_tail", "Spring_64_ribbon_right_tail")


def offset(obj, deform):
    # Deform the rest coordinates. All original rig weights stay live.
    inv = obj.matrix_world.inverted()
    for v in obj.data.vertices:
        p = obj.matrix_world @ v.co
        v.co = inv @ (p + Vector(deform(*p)))
    obj.data.update()


def sash(scene, rig):
    """Extend the apron band around the back, tucking both ends under its front."""
    verts, faces = [], []
    steps = 80
    # Radius adjustment and height of a rolled cross-section in metres.
    profile = ((-.005, .016), (.001, .017), (.004, .015), (.003, .007),
               (.003, -.010), (.005, -.016), (.003, -.018), (-.005, -.018))
    n = len(profile)
    for i in range(steps+1):
        a = -.21 + (pi+.42)*i/steps
        x, y = cos(a), sin(a)
        for j, (radius, h) in enumerate(profile):
            k = n*i+j
            r = radius + .001*cos(7*a) - .017*(1-smooth(y, -.2, .4))
            verts.append(((.094 + r)*x, .019+(.126 + r)*y,
                          1.048 - .028*y*y + h*(.78+.34*y)))
            if i:
                adj = n*i + (j+1) % n
                faces.append((k-n, adj-n, adj, k))
    faces += [tuple(reversed(range(n))), tuple(range(n*steps, n*(steps+1)))]
    # Keep the narrow edge stable in motion with a baked satin gradient.
    values = []
    for i, (x, y, _) in enumerate(verts):
        light = (.62, .93, 1., .87, .80, .74, .53, .48)[i % n]
        light *= .91 - .16*sin(42*y) - .12*cos(67*x)
        values.extend((.80*light, .705*light, light, 1.))
    cloth(scene, rig, SASH, verts, faces, values)


def lining(scene, rig):
    """Pleated inset between the thighs and the opening for the moving tail."""
    verts, faces, colors = [], [], []
    columns = 160
    for i in range(41):
        u = i/40
        for j in range(columns+1):
            v = 2*j/columns-1
            fold = cos(7*pi*v)
            x = v*(.134+.062*u)
            y = .094 - .023*u + .005*u*fold + (.075+.05*u)*smooth(abs(x), .07, .175)
            # Tuck the lining inside the two upper skirt seams. It must
            # continue above the root even from the rear three-quarter view.
            inset = 1-smooth(u, 0, .29)
            y -= .004*inset
            z = .879 - u*(.298+.009*fold) + .035*inset
            verts.append((x, y, z))
            if u < .9:
                light = (.75+.25*fold)*(.52+.48*u)
                colors.extend((.018*light, .019*light, .109*light, 1.))
            else:
                light = .64+.23*fold+.12*u
                colors.extend((.53*light, .425*light, .70*light, 1.))
            if i and j:
                k = len(verts)-1
                faces.append((k-columns-2, k-columns-1, k, k-1))
    cloth(scene, rig, LINING, verts, faces, colors)


def cloth(scene, rig, name, verts, faces, values):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    tint = mesh.color_attributes.new(name="Silk fold", type="FLOAT_COLOR", domain="POINT")
    tint.data.foreach_set("color", values)
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    graph = mat.node_tree
    graph.nodes.clear()
    color = graph.nodes.new("ShaderNodeVertexColor")
    color.layer_name = tint.name
    emission = graph.nodes.new("ShaderNodeEmission")
    out = graph.nodes.new("ShaderNodeOutputMaterial")
    graph.links.new(color.outputs["Color"], emission.inputs["Color"])
    graph.links.new(emission.outputs[0], out.inputs["Surface"])
    mesh.materials.append(mat)
    mesh.polygons.foreach_set("use_smooth", [True]*len(mesh.polygons))
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    obj.parent = rig
    obj.parent_type = "BONE"
    obj.parent_bone = "hips"
    bpy.context.view_layer.update()
    obj.matrix_parent_inverse = obj.matrix_world.inverted()


def refit(scene, rig):
    # Spread the two skirt seams around the caudal outlet. Leave the front,
    # waist seam, embroidered hem and lower folds in their original positions.
    def panel(x, y, z):
        open_up = smooth(z, .810, .907)*(1-smooth(z, .941, .980))
        shift = .084*open_up*smooth(y, .085, .147)*(1-smooth(abs(x), .012, .194))
        gather = smooth(z, .956, 1.011)*(1-smooth(z, 1.011, 1.041))
        gather *= smooth(y, .045, .102)*(1-smooth(abs(x), .0, .138))
        return (shift*direction, .025*gather, .011*gather)

    for side, direction in (("left", -1), ("right", 1)):
        offset(scene.objects["Aqua | Draped skirt " + side], panel)

    def bow(x, y, z):
        lift = .035*smooth(z, .710, .813)*(1-smooth(z, .895, 1.025))
        # Drape over the thick upper peduncle, easing back under the knot.
        lift += .039*smooth(z, .65, .715)*(1-smooth(z, .885, 1.006))
        spread = .020*(1-smooth(z, .860, .995))*(2*smooth(x, -.045, .045)-1)
        high = smooth(z, .914, 1.068)
        fold = smooth(z, .923, .987)*(1-smooth(z, 1.018, 1.059))
        return (spread, lift-.056*high*smooth(y, .120, .221)+.017*fold, -.030*high)

    for name in (*LOOPS, *STREAMERS, KNOT):
        offset(scene.objects[name], bow)
    sash(scene, rig)
    lining(scene, rig)
