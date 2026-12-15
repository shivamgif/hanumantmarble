"""Generate the Glass Villa in Blender 4.3 (bpy). Coordinates below use Three.js Y up.
Run from repo root, then compress with gltf-transform meshopt.
"""
import math
import os
import random
import bpy
from mathutils import Vector

bpy.ops.wm.read_factory_settings(use_empty=True)
random.seed(513)
pi = math.pi
materials = {}
for key, hexcode in dict(lime='ede5d6', chalk='fffbf0', cream='e4d6bf', walnut='825238', oak='bf8759',
                         bronze='b48752', ink='212730', pane='bfdeee', glow='fff0c5', moss='506646',
                         olive='819466', sand='b69d85', slate='515769', linen='f3e5d5', rust='ad563d',
                         sage='4a5951', navy='23364c', stone='9e907d', ceramic='fffaf5', water='267a85', turf='63703e', gravel='897c65',
                         soil='414133', coal='2c2927', gold='d8a15f', peach='c59673').items():
    material = bpy.data.materials.new(key)
    material.diffuse_color = [((int(hexcode[i:i+2],16)/255+.055)/1.055)**2.4 for i in (0,2,4)] + [1]
    material.roughness = .68
    materials[key] = material

def place(obj, m, x, y, z, yaw=0, tilt=0):
    obj.location = (x,-z,y)
    obj.rotation_euler = (tilt,0,yaw)
    obj.data.materials.append(materials[m])
    return obj

# Shared datablocks keep repeated mullions, steps and slats cheap to build.
forms = {}
def cushion(w,d,h,r):
    """Rounded box with vertices spread over every side, so it shades like upholstery."""
    import bmesh
    bm = bmesh.new()
    def steps(size):
        flat = size/2-r
        edge = [flat+r*math.tan(k*pi/16) for k in range(4,-1,-1)][::2]
        return [-v for v in edge]+[flat*k/3 for k in (-1,1)]+edge[::-1]
    half = (w/2,d/2,h/2)
    for axis in range(3):
        u,v = [i for i in range(3) if i!=axis]
        us,vs = steps(2*half[u]),steps(2*half[v])
        for sign in (-1,1):
            rows = []
            for a in us:
                row = []
                for b in vs:
                    p = Vector((0,0,0))
                    p[axis],p[u],p[v] = sign*half[axis],a,b
                    q = Vector([max(r-half[i],min(half[i]-r,p[i])) for i in range(3)])
                    row.append(bm.verts.new(q+(p-q).normalized()*r))
                rows.append(row)
            for i in range(len(us)-1):
                for j in range(len(vs)-1):
                    bm.faces.new((rows[i][j],rows[i+1][j],rows[i+1][j+1],rows[i][j+1]))
    bmesh.ops.remove_doubles(bm,verts=bm.verts,dist=1e-5)
    bmesh.ops.recalc_face_normals(bm,faces=bm.faces)
    mesh = bpy.data.meshes.new('Cushion')
    bm.to_mesh(mesh)
    bm.free()
    for p in mesh.polygons: p.use_smooth = True
    return mesh

def shape(kind,m,w,h,d,r=0):
    key = kind,m,w,h,d,r
    if key not in forms and kind=='box' and r>=.1 and m!='walnut':
        forms[key] = cushion(w,d,h,min(r,.49*min(w,d,h)))
    if key not in forms:
        if kind=='box':
            bpy.ops.mesh.primitive_cube_add(size=1)
        elif kind=='round':
            bpy.ops.mesh.primitive_uv_sphere_add(segments=20,ring_count=12,radius=.5)
        else:
            bpy.ops.mesh.primitive_cylinder_add(vertices=80 if w>.9 else 40 if w>.3 else 20 if w>.15 else 10,radius=.5,depth=1)
        o=bpy.context.object
        o.scale=(w,d,h)
        bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
        if r:
            bevel=o.modifiers.new('Soft edge','BEVEL')
            bevel.width=r
            bevel.segments=3 if r>.05 else 2
            bevel.harden_normals=True
            bpy.ops.object.modifier_apply(modifier=bevel.name)
        if kind=='round' or r:
            for p in o.data.polygons:
                p.use_smooth=True
            if r:
                o.modifiers.new('Normals','WEIGHTED_NORMAL')
                bpy.ops.object.modifier_apply(modifier='Normals')
        forms[key]=o.data
        bpy.data.objects.remove(o,do_unlink=True)
    obj=bpy.data.objects.new(m,forms[key])
    bpy.context.collection.objects.link(obj)
    return obj

def piece(kind,m,x,y,z,w,h,d,r=0,yaw=0,tilt=0):
    obj=shape(kind,m,w,h,d,r)
    obj.location=(x,-z,y)
    obj.rotation_euler=(tilt,0,yaw)
    if not obj.data.materials:
        obj.data.materials.append(materials[m])
    return obj

def box(*args,**kwargs): return piece('box',*args,**kwargs)
def ball(m,x,y,z,w,h,d,**kw): return piece('round',m,x,y,z,w,h,d,**kw)
def cyl(m,x,y,z,w,h,d=None,**kw): return piece('cylinder',m,x,y,z,w,h,d or w,**kw)

def glazing(x,y,z,length,h,count,side=False):
    def bar(m,u,v,a,b,c):
        if side: box(m,x,y+v,z+u,c,b,a)
        else: box(m,x+u,y+v,z,a,b,c)
    bar('pane',0,h/2,length,h,.026)
    for v in (.04,h-.04): bar('ink',0,v,length,.08,.12)
    for i in range(count+1): bar('ink',length*(i/count-.5),h/2,.062,h,.12)

def ribs(x,y,z,w,h,count):
    box('coal',x,y,z,w,h,.095)
    for i in range(count):
        box('walnut',x+w*((i+.5)/count-.5),y,z+.062,w/count*.73,h,.08)

def slab(x,y,z,w,d):
    box('lime',x,y-.16,z,w,.3,d,.018)
    box('bronze',x,y-.032,z,w+.01,.026,d+.01)
    box('coal',x,y-.315,z,w-.11,.04,d-.11)
    box('oak',x,y-.343,z,w-.2,.035,d-.2)

# Cantilevered structure, 3.6 m storeys, open stairwell.
box('stone',0,-.23,-.25,21,.44,11.55)
slab(0,7.26,-.4,21.8,12.2)
for sign in (-1,1):
    slab(5.94*sign,3.6,-.22,9.1,11.58)
    for level in (0,3.6):
        glazing(10*sign,level,-.25,10.5,3.3,6,True)
        glazing(6.2*sign,level,5,7.6,3.3,5)
        box('ink',sign*9.9,level+1.65,4.88,.19,3.3,.19)
        box('ink',sign*9.9,level+1.65,-5.38,.19,3.3,.19)
    ribs(1.94*sign,3.46,4.95,1.08,6.92,10)
    # Stair guard and upper partitions with open portals at the rear landing.
    box('lime',1.45*sign,5.27,.98,.16,3.34,8.02)
    box('walnut',1.45*sign,6.55,-4.26,.17,.84,2.48)
    box('lime',1.45*sign,2.55,-1.7,.16,5.1,2.65)
    box('ink',1.45*sign,3.4,4.9,.16,6.8,.17)
    box('walnut',sign*5.6,3.29,5.33,8,.12,.5)
    box('glow',sign*5.6,3.22,5.34,7.95,.021,.022)
glazing(0,3.45,5,2.85,3.47,2)
box('ink',0,3.4,5,3.07,.18,.18)
glazing(0,0,-5.49,20,3.25,12)
glazing(-3,3.6,-5.49,14,3.29,8)
glazing(8.7,3.6,-5.49,2.6,3.29,2)
slab(0,3.6,-4.72,2.98,2.04)
box('lime',0,3.586,-4.72,2.98,.025,2.04)
box('lime',0,.0,-.25,4,.008,10.5)
for i in range(20):
    y=(i+1)*.18
    z=1.37-i*.26
    box('walnut',0,y-.061,z,2.14,.122,.274,.013)
    box('glow',0,y-.085,z+.139,1.94,.013,.008)
    for x in (-1.06,1.06):
        # Match the incline of the stair flight all the way to the landing.
        for mat,offset,width,height in [('pane',.47,.023,1.),('bronze',.95,.053,.048)]:
            rail = box(mat,x,y+offset,z,width,height,.26)
            if not rail.data.get('inclined'):
                for vertex in rail.data.vertices:
                    vertex.co.z += vertex.co.y * (.18/.26)
                rail.data['inclined'] = True
# Balconies, rear terrace and sunken pool.
slab(0,3.6,-9.25,21,7.5)
for x in (-10.3,10.3): glazing(x,3.6,-9.25,7.45,1,4,True)
glazing(-5.05,3.6,-12.89,10.45,1,6)
box('ink',5.12,3.635,-10.48,9.48,.065,4.5)
for side in (-1,1):
    box('stone',5.12+4.75*side,3.674,-10.48,.20,.138,4.69,.018)
    box('stone',5.12,3.674,-10.48+2.25*side,9.32,.138,.20,.018)
box('water',5.12,3.677,-10.48,9.28,.026,4.3)
for x in (-9.65,-.75):
    for z in (-12.5,-6.2):
        box('ink',x,5.17,z,.15,3.2,.15)
        box('glow',x+.08,5.28,z,.015,2.8,.04)
    box('ink',x,6.76,-9.35,.2,.23,6.55)
for n in range(19):
    box('walnut',-5.2,6.87,-12.46+n*.344,9.34,.16,.145)
# Entrance court and reflecting pools.
box('stone',0,-.32,11,21,.31,12.5)
for x in (-6.15,6.15):
    box('ink',x,-.115,10.7,8.42,.14,10.4)
    box('water',x,-.032,10.7,8.22,.025,10.2)
    for k in (-1,1):
        box('stone',x+4.23*k,-.081,10.7,.22,.18,10.65,.012)
        box('stone',x,-.081,10.7+5.22*k,8.38,.18,.22,.012)
    for z in (6,8.3,10.6,12.9,15.2,17.5,19.8,22.1):
        side=1 if x>0 else -1
        box('coal',1.84*side,.12,z,.14,.3,.14)
        box('glow',1.84*side,.29,z,.14,.05,.14)
box('stone',0,-.09,14,3.6,.16,18)
# Feature backings. Meshes for the configurable finishes are added in Three.
box('stone',-6,1.65,-5.05,4.84,3.3,.18)
box('stone',6,1.65,-5.05,5.84,3.3,.18)
box('stone',-6,5.23,4.75,5.2,3.3,.16)
box('stone',5.65,5.23,4.75,4.68,3.3,.16)
box('coal',-6,4.74,-12.64,4.4,2.3,.18)


# Shadow gaps, skirting, recessed glazing and the terrace's stone plinth.
box('stone',0,-.49,-.3,21.2,.6,11.8)
for side in (-1,1):
    box('stone',side*9.8,1.47,-9.2,.47,3.64,7.4,.018)
    for z in (-6,-9,-12.3):
        box('stone',side*4.95,1.47,z,.32,3.64,.32,.02)
    for y in (0,3.6):
        box('ink',side*9.946,y+.073,-.25,.146,.14,10.52)
        box('bronze',side*9.863,y+.118,-.25,.014,.016,10.52)
        box('ink',side*6.22,y+.062,4.969,7.6,.124,.14)
    box('walnut',side*1.558,3.688,.98,.055,.15,8)
    box('stone',side*6,3.683,4.604,5,.15,.082)
    box('stone',side*6,.082,-4.906,4.84,.14,.086)
    box('glow',side*9.67,6.875,-.25,.034,.015,10.1)
    box('glow',side*9.67,3.21,-.25,.034,.015,10.1)
box('stone',0,1.43,-12.36,19.5,3.76,.54,.026)
box('walnut',0,1.6,-12.665,17.5,2.58,.13)
for i in range(36):
    box('walnut',i*.48-8.4,1.6,-12.78,.183,2.63,.12)
box('glow',0,2.946,-12.74,17.6,.027,.055)
box('stone',-6,4.74,-12.773,4.56,2.41,.09,.024)
