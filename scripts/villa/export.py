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
bpy.ops.export_scene.gltf(filepath=str(output), export_format='GLB', export_yup=True)
if '--shell' in sys.argv or '--geometry-only' in sys.argv:
    sys.exit(0)
exec((root / 'bake.py').read_text())
