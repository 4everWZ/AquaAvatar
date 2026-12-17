"""Mature tail draft. Body dimensions in metres, +Y posterior, +Z up.

A single skin runs from the sacrum to the trailing edge. Each station sets
its half-span independently from sagittal depth. Do not infer shaft width
from the obstructed lower-left crop of the fluke reference sheet.
"""
from math import cos, exp, pi, sin

# centre Y, centre Z, half-span X, dorsal Y, dorsal Z, bone index
SECTIONS = (
    (.083, 1.009, .030, .023, .000, 0.0),
    (.096, .982, .070, .048, .003, .5),
    (.122, .913, .103, .077, .006, 1.1),
    (.154, .810, .115, .096, .008, 1.8),
    (.184, .684, .099, .095, .009, 2.6),
    (.199, .565, .078, .086, .009, 3.3),
    (.207, .450, .064, .073, .007, 4.0),
    (.202, .345, .050, .058, .003, 4.6),
    (.187, .249, .040, .043, .000, 5.2),
    (.178, .190, .035, .040, .003, 5.65),
    (.176, .151, .039, .042, .012, 6.0),
    (.181, .119, .059, .047, .030, 6.3),
    (.197, .090, .099, .051, .050, 6.6),
    (.217, .068, .146, .041, .057, 6.9),
    (.240, .056, .187, .026, .052, 7.0),
    (.266, .049, .223, .013, .042, 7.0),
    (.292, .044, .249, .004, .033, 7.0),
    (.314, .040, .266, .000, .025, 7.0),
    (.332, .037, .277, .000, .017, 7.0),
    (.345, .034, .282, .000, .009, 7.0),
    (.350, .033, .284, .000, .000, 7.0),
)
RING = 128
STEPS = 6


def smooth(x, a=0., b=1.):
    u=max(0.,min(1.,(x-a)/(b-a)))
    return u*u*(3-2*u)


def blend(a,b,t):
    return tuple(x+(y-x)*t for x,y in zip(a,b))


def section(t):
    i=min(int(t),len(SECTIONS)-2)
    f=t-i
    a,b,c,d=(SECTIONS[min(max(j,0),len(SECTIONS)-1)] for j in range(i-1,i+3))
    return tuple(y+.5*f*((z-x)+f*((2*x-5*y+4*z-w)+f*(3*(y-z)+w-x)))
                 for x,y,z,w in zip(a,b,c,d))


def point(t, angle):
    cy,cz,span,dy,dz,bone=section(t)
    s,c=sin(angle),cos(angle)
    x=span*s
    u=abs(s)
    # The anterior edge sweeps back into two slender outer tips. Both
    # lobes rest on the floor while the shallow centre notch clears it.
    fan=smooth(t,11,20)
    notch=smooth(t,15,20)*exp(-abs(x)/.040)
    y=cy+dy*c + fan*(.052*smooth(u,0,.54)+.014*u**3)
    z=cz+dz*c - (cz-.010)*smooth(u,.3,1)*smooth(t,11,18)
    z+=notch*.026
    if t>11:
        # A convex sole below each half, never two flat pressed sheets.
        floor=.003+.024*exp(-abs(x)/.044)+.006*smooth(abs(x),.20,.284)
        blend_floor=smooth(t,11,15)*smooth(-c,0,.85)
        profile=.003+.054*((t-15)/5)**2
        z += (max(floor,profile)-z)*blend_floor*(1-smooth(t,15,20))
    crown=smooth(t,10,14)*(1-smooth(t,17,20))
    ridge=exp(-(x/.038)**2)
    z+=.037*ridge*crown*smooth(-c,0,.8)
    z+=.018*exp(-((abs(x)-.152)/.082)**2)*crown*smooth(c,.02,.68)
    # Cubic interpolation can overshoot the first constant station.
    # No influence may extend past the last link into the opposite leaf.
    return (x,y,z), min(bone, SECTIONS[-1][-1])


def pigment(t, angle, x, z):
    # Linear scene colours. Ventral pearl flows down the stalk and narrows
    # into the flukes. Dorsal strokes stay attached across a turn.
    c=cos(angle)
    u=abs(sin(angle))
    leaf=smooth(t,10,15)
    a=abs(x)
    cobalt=blend((.018,.039,.169),(.059,.142,.54),.28+.65*u)
    blue=blend(cobalt,(.135,.446,.924),leaf*(.08+.85*smooth(a,.04,.284)))
    pearl=blend((.355,.369,.733),(.72,.713,.97),smooth(-c,.35,1))
    edge=.56+.38*smooth(t,8.7,12.7)
    ventral=smooth(-c,edge-.20,edge+.16)*(1-smooth(t,10.5,13.3))
    color=blend(blue,pearl,ventral)
    crest=smooth(-c,0,.72)*smooth(t,12,14.8)
    color=blend(color,(.345,.64,1.),crest*(.22+.55*smooth(a,.04,.27)))
    glints=sum(exp(-((a-p)/w)**2) for p,w in ((.048,.004),(.088,.010),(.114,.005),(.159,.010),(.184,.005)))
    # Break the large front-facing blue plane with a narrow arc of light.
    glints*=exp(-((z-.106+.30*a)/.007)**2)*smooth(-c,-.45,.09)*leaf
    color=blend(color,(.35,.69,1.),.77*glints)
    edge_glow=(1-smooth(z,.010,.069))*smooth(-c,-.45,.20)*leaf
    color=blend(color,(.37,.68,1.),.70*edge_glow)
    color=blend(color,(.115,.21,.58),.56*(1-smooth(z,.007,.015))*leaf)
    rim=smooth(t,17,20)
    color=blend(color,(.47,.725,1.),.82*rim)
    mid=exp(-((a/.009)**2))
    color=blend(color,(.02,.038,.174),.62*mid*smooth(t,14,20))
    streak=exp(-((t-14.7-.95*u)/.26)**2)
    chain=sum(exp(-((a-p)/w)**2) for p,w in ((.047,.004),(.068,.009),(.110,.006),(.154,.012),(.194,.008)))
    tiplight=exp(-((t-16.3+.72*u)/.34)**2)
    body=.17*exp(-((u-.84-.07*sin(18*z))/.055)**2)*smooth(z,.15,.36)*(.45+.4*cos(66*z))
    highlight=min(.8,body+leaf*(.46*streak*chain+.23*tiplight))*smooth(c,-.42,.35)
    return blend(color,(.59,.83,1.),highlight)


def geometry():
    coords,colors,weights,faces=[],[],[],[]
    count=(len(SECTIONS)-1)*STEPS
    for row in range(count+1):
        t=row/STEPS
        indices=[]
        for j in range(RING):
            # At the final edge the upper and lower arcs meet exactly once.
            mirror=(RING//2-j)%RING
            if row==count and mirror<j:
                indices.append(indices[mirror])
                continue
            angle=2*pi*j/RING
            xyz,bone=point(t,angle)
            indices.append(len(coords))
            coords.append(xyz)
            colors.append(pigment(t,angle,xyz[0],xyz[2]))
            weights.append((bone,smooth(abs(xyz[0]),.036,.21)*smooth(t,11,15)))
        if row:
            for j in range(RING):
                k=(j+1)%RING
                faces.append((prev[j],prev[k],indices[k],indices[j]))
        else:
            faces.append(tuple(reversed(indices)))
        prev=indices
    return coords,colors,weights,faces


def build(tail,chain,leaves):
    return bind_skin(tail, chain, leaves, geometry())


def bind_skin(tail, chain, leaves, data):
    """Bind one continuous coloured loft to the existing Mature armature."""
    import bpy
    verts,colors,weights,faces=data
    me=bpy.data.meshes.new("Mature | continuous caudal draft")
    me.from_pydata(verts,[],faces)
    me.update()
    if me.validate():
        raise ValueError("Invalid caudal topology")
    me.polygons.foreach_set("use_smooth",[True]*len(faces))
    layer=me.color_attributes.new(name="Caudal paint",type="FLOAT_COLOR",domain="POINT")
    layer.data.foreach_set("color",[v for rgb in colors for v in (*rgb,1)])
    mat=bpy.data.materials.new("Mature | pearl and ultramarine")
    mat.use_nodes=True
    tree=mat.node_tree
    tree.nodes.clear()
    color=tree.nodes.new("ShaderNodeVertexColor")
    color.layer_name=layer.name
    emission=tree.nodes.new("ShaderNodeEmission")
    out=tree.nodes.new("ShaderNodeOutputMaterial")
    tree.links.new(color.outputs["Color"],emission.inputs["Color"])
    tree.links.new(emission.outputs[0],out.inputs["Surface"])
    me.materials.append(mat)
    tail.data=me
    tail.vertex_groups.clear()
    groups=[tail.vertex_groups.new(name=n) for n in ["hips",*chain,*leaves]]
    for j,(bone,flex) in enumerate(weights):
        lo=min(6,int(bone))
        u=bone-lo
        for idx,w in ((lo,(1-u)*(1-flex)),(lo+1,u*(1-flex)),(8 if verts[j][0]>0 else 9,flex)):
            if w>0:
                groups[idx].add([j],w,'REPLACE')
    return me
