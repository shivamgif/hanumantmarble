"""Executed after GLB export with the same UVs. Store linear irradiance only."""
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = int(os.getenv('VILLA_SAMPLES','256'))
if sys.platform == 'darwin': # Apple GPUs finish in minutes. Other machines use the CPU.
    cycles = bpy.context.preferences.addons['cycles'].preferences
    cycles.compute_device_type = 'METAL'
    cycles.get_devices()
    for device in cycles.devices: device.use = device.type == 'METAL'
    scene.cycles.device = 'GPU'
scene.cycles.max_bounces = 3
scene.cycles.diffuse_bounces = 2
scene.cycles.sample_clamp_indirect = 3
scene.render.bake.margin = 0 # atlas.mjs needs to know which pixels are real.
scene.world = bpy.data.worlds.new('Sky')
scene.world.use_nodes = True
background = scene.world.node_tree.nodes.get('Background')
size = int(os.getenv('VILLA_MAP_SIZE','2048'))
atlas = bpy.data.images.new('Irradiance', width=size, height=size, float_buffer=True)
atlas.colorspace_settings.name = 'Non-Color'
for name, mat in materials.items():
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    shader = nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = mat.diffuse_color
    shader.inputs['Roughness'].default_value = .9
    if name in ('pane','glow'):
        glass = nodes.new('ShaderNodeBsdfTransparent')
        mat.node_tree.links.new(glass.outputs[0],nodes.get('Material Output').inputs[0])
    target = nodes.new('ShaderNodeTexImage')
    target.image = atlas
    nodes.active = target

def light(kind, pos, energy, radius):
    data = bpy.data.lights.new(kind, type=kind)
    source = bpy.data.objects.new(kind, data)
    scene.collection.objects.link(source)
    x,y,z = pos
    source.location = (x,-z,y)
    data.energy = energy
    if kind == 'SUN':
        source.rotation_euler = (-source.location).to_track_quat('-Z','Y').to_euler()
        data.angle = radius
    elif kind == 'AREA':
        data.shape = 'DISK'
        data.size = radius
    else:
        data.shadow_soft_size = radius
    return data

sun = light('SUN',(15,6,10),3.4,.08)
lights = []
for side in (-1,1):
    for x in (3.3,6.1,8.7):
        for z in (-3.54,1.45,4.22):
            for y in (3.12,6.78):
                lights.append(light('AREA',(side*x,y,z),32,.72))
    for z in (6,8.3,10.6,12.9,15.2,17.5,19.8,22.1):
        lights.append(light('POINT',(1.84*side,.34,z),3.4,.11))
    lights.append(light('POINT',(-6+2.15*side,4.98,3.74),18,.22))
    lights.append(light('POINT',(side*5.2,2.38,-12.98),75,.58))
for x in (4.86,6,7.14):
    lights.append(light('POINT',(x,2.09,-.82),22,.21))
    lights.append(light('POINT',(x,1.72,-4.45),9,.12))
for x,y,z,power,r in [(0,4.3,2.93,94,.65),(-7.5,2.23,-3.6,42,.35),
                      (5.14,5.67,4.16,44,.68),(3.98,5.48,4.1,18,.18),
                      (5.16,3.77,3.9,12,.25),(-6,4.49,-9.35,83,.72),
                      (-6,6.3,-10.68,85,1.2),(0,5.85,-3.9,65,.55)]:
    lights.append(light('POINT',(x,y,z),power,r))
for i in range(10):
    lights.append(light('POINT',(0,.27+i*.36,1.54-i*.52),2,.24))

for mode in ('day','night'):
    print('Baking',mode,flush=True)
    is_day = mode == 'day'
    sun.energy = 4.2 if is_day else 0
    background.inputs['Strength'].default_value = 1.68 if is_day else .015
    for source in lights:
        source.use_shadow = True
        if 'watts' not in source:
            source['watts'] = source.energy
        source.energy = source['watts'] * (.085 if is_day else 1)
    bpy.ops.object.select_all(action='DESELECT')
    house.select_set(True)
    bpy.context.view_layer.objects.active = house
    bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT','INDIRECT'}, use_clear=True)
    # Store a single irradiance channel per time of day for the atlas packer.
    import numpy as np
    pixels = np.empty(size*size*4, dtype=np.float32)
    atlas.pixels.foreach_get(pixels)
    texels = pixels.reshape(size,size,4)[::-1]
    light = np.where(texels[:,:,3]>.5,texels[:,:,:3].mean(axis=2),-1).astype(np.float32)
    print(mode, np.percentile(light,[0,25,50,75,95,99,100]),flush=True)
    light.tofile(output.with_suffix('.'+mode+'.f32'))
