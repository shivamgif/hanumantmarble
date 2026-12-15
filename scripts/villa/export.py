"""Build geometry and static Cycles irradiance. Run from the project root."""
from pathlib import Path
import bpy
import sys
import json
import subprocess

root = Path(__file__).parent
output = Path(sys.argv[1]).resolve()
exec((root / 'model.py').read_text())
if '--shell' not in sys.argv:
    exec((root / 'furnish.py').read_text())

# Shared placement with the material editor. These receivers remain editable.
panels = json.loads(subprocess.check_output([
    'node', '--input-type=module', '-e',
    "import {panels} from './components/showroom/surfaces.mjs'; console.log(JSON.stringify(panels))"
]))
for room, surfaces in panels.items():
    for key, (pos, w, h, yaw) in surfaces.items():
        name = room + '-' + key
        materials[name] = materials['lime'].copy()
        materials[name].name = name
        bpy.ops.mesh.primitive_plane_add(size=1)
        obj = bpy.context.object
        obj.scale = (w,h,1)
        place(obj,name,*pos,yaw or 0,0 if yaw is None else pi/2)

def merge(objects, name):
    bpy.ops.object.select_all(action='DESELECT')
    for item in objects:
        item.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.make_single_user(object=True, obdata=True)
    bpy.ops.object.join()
    obj = bpy.context.object
    obj.name = name
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return obj

# Exclude lights, thin trim, plants and glazing from the unique lightmap UVs.
objects = list(bpy.context.scene.objects)
unlit = {'pane','glow','water','olive','moss','ink','gold','bronze','slate'}
receivers = [obj for obj in objects if obj.active_material.name not in unlit
             and sorted(obj.dimensions)[1] > .07]
other = merge([o for o in objects if o not in receivers], 'Details')
house = merge(receivers, 'Architecture')
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.uv.smart_project(angle_limit=math.radians(65), margin_method='ADD',
                         island_margin=.0023, area_weight=.4, correct_aspect=False)
bpy.ops.object.mode_set(mode='OBJECT')

# Share the atlas by what visitors can see: furniture gets finer light than walls, and
# surfaces hidden from the whole camera route (slab tops, undersides) get almost none.
from bpy_extras.mesh_utils import mesh_linked_uv_islands
from mathutils.bvhtree import BVHTree
stops = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', '''
    import {PerspectiveCamera} from 'three'
    import {pose,detailPose} from './components/showroom/path.mjs'
    import {rooms} from './components/showroom/catalog.mjs'
    const eye=new PerspectiveCamera(), all=[]
    for (let i=0;i<120;i++) { pose(eye,i/119); all.push(eye.position.toArray()) }
    for (const {id} of rooms) for (const key of ['floor','wall','basin','mixer'])
      if (detailPose(eye,id,key)) all.push(eye.position.toArray())
    console.log(JSON.stringify(all))''']))
stops = [Vector((x,-z,y)) for x,y,z in stops]
data = house.data
tree = BVHTree.FromPolygons([v.co for v in data.vertices],[list(p.vertices) for p in data.polygons])
def seen(poly):
    n, c = poly.normal, poly.center
    points = [c]+[c.lerp(data.vertices[i].co,t) for i in poly.vertices for t in (.5,.93)]
    for p in points:
        p = p+n*.004
        for eye in stops:
            ray = eye-p
            if ray.dot(n)>0 and tree.ray_cast(p,ray.normalized(),ray.length)[0] is None:
                return True
    return False
fine = data.attributes['fine'].data if 'fine' in data.attributes else None
layer = data.uv_layers.active.data
count = [0,0]
for island in mesh_linked_uv_islands(data):
    polys = [data.polygons[i] for i in island]
    visible = any(seen(p) for p in polys)
    count[visible] += 1
    scale = .22 if not visible else 2 if fine and fine[island[0]].value else 1
    for p in polys:
        for i in p.loop_indices: layer[i].uv *= scale
print('Islands hidden, seen:',count,flush=True)
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.uv.select_all(action='SELECT')
bpy.ops.uv.pack_islands(rotate=True, scale=True, margin_method='ADD', margin=.0023)
bpy.ops.object.mode_set(mode='OBJECT')
bpy.ops.export_scene.gltf(filepath=str(output), export_format='GLB', export_yup=True)
if '--shell' in sys.argv or '--geometry-only' in sys.argv:
    sys.exit(0)
exec((root / 'bake.py').read_text())
