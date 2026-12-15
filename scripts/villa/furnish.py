# Uses the metre-based modelling primitives from model.py.
shell = set(bpy.context.scene.objects)
def stem(m,a,b,r):
    u,v = (Vector((x,-z,y)) for x,y,z in (a,b))
    line=v-u
    mid=(u+v)/2
    o=cyl(m,mid.x,mid.z,-mid.y,r,line.length)
    o.rotation_euler=line.to_track_quat('Z','Y').to_euler()

def leaves(x,y,z,s,n=14):
    # Folded, curved leaves with a central ridge.
    vs,faces=[],[]
    for i in range(n):
        angle=2.4*i
        length=s*random.uniform(.5,1)
        spread=s*random.uniform(.28,.7)
        for j in range(7):
            t=j/6
            u=spread*t
            for k in [-1,0,1]:
                v=k*math.sin(t*pi)*s*.082
                h=length*t*(1.45-.79*t)-abs(v)*.37
                vs.append((x+u*math.cos(angle)-v*math.sin(angle),-z-u*math.sin(angle)-v*math.cos(angle),y+h))
            if j:
                p=len(vs)-6
                for q in (p,p+1): faces.append([q,q+1,q+4,q+3])
    mesh=bpy.data.meshes.new('leaves')
    mesh.from_pydata(vs,[],faces)
    for p in mesh.polygons: p.use_smooth=True
    obj=bpy.data.objects.new('Leaves',mesh)
    bpy.context.collection.objects.link(obj)
    mesh.materials.append(materials[random.choice(['olive','moss'])])

def pot(x,y,z,s=1):
    cyl('sand',x,y+.22*s,z,.41*s,.44*s,r=.055*s)
    cyl('soil',x,y+.44*s,z,.35*s,.02)
    leaves(x,y+.43*s,z,s)
    leaves(x,y+.43*s,z,s*1.5,8)

def pendant(x,y,z,roof,r):
    cyl('bronze',x,(roof+y)/2,z,.012,roof-y)
    cyl('bronze',x,y+r,z,.078,.11)
    ball('glow',x,y,z,r*2,r*2,r*2)

def stool(x,z,y):
    for u in (-1,1):
        for v in (-1,1): stem('bronze',(x+.202*u,y,z+.18*v),(x+.134*u,y+.69,z+.12*v),.036)
    cyl('walnut',x,y+.69,z,.47,.088,r=.028)
    cyl('cream',x,y+.764,z,.45,.098,r=.04)

def books(x,y,z):
    for i,m in enumerate(['sand','ink','chalk']): box(m,x,y+.025+i*.05,z,.36,.045,.246,.005,yaw=i*.14)

# Double-height hall. Suspended constellation of opal glass.
for i in range(13):
    a=2.4*i
    pendant(.84*math.sin(a),4.05+i*.17,2.89+.79*math.cos(a),6.9,.13+i%4*.025)
for sign in (-1,1):
    pot(1.98*sign,0,5.86,1.32)
    pot(8.98*sign,0,4.15,1.34)
    for i in range(9):
        leaves(sign*10.9,0,-4.8+i*1.15,random.uniform(.84,1.46),18)
    for x in (3,6,9):
        for z in (-3.6,1.48,4.2):
            for y in (3.235,6.895): cyl('glow',x*sign,y,z,.125,.018)

# Lounge. Sculpted ivory sectional and paired pebble tables.
for j in range(5):
    theta=(j-2)*.247
    x,z=-6+4*math.sin(theta),-1.82+4*(1-math.cos(theta))
    box('walnut',x,.135,z,.98,.21,1.03,.08,yaw=-theta)
    box('linen',x,.385,z,1.06,.39,1.24,.17,yaw=-theta)
    box('cream',x+.44*math.sin(theta),.702,z-.44*math.cos(theta),1.185,.92,.38,.184,yaw=-theta,tilt=-.09)
    if j!=2:
        box(['rust','linen','sand','peach','rust'][j],x,.8,z-.14,.65,.58,.26,.122,yaw=-theta+.13,tilt=-.24)
box('sand',-6,.024,-.22,5.02,.02,3.42,.008)
box('cream',-6,.034,-.22,4.91,.008,3.31)
for x,z,r,y in [(-6.59,.15,.75,.36),(-5.36,-.03,.54,.48)]:
    cyl('walnut',x,y/2,z,r*1.28,y,r=.04)
    cyl('lime',x,y,z,r*2,.105,r=.036)
books(-6.55,.42,.08)
pot(-5.36,.534,-.03,.3)
pot(-8.9,0,-3.48,1.7)
for x in (-8.23,-3.77): ribs(x,1.6,-4.828,.35,3.18,4)
box('walnut',-6,.53,-4.58,4.18,.38,.59,.04)
box('glow',-6,.312,-4.56,4.04,.024,.35)
for i in range(3): pendant(-7.8+i*.32,2.11+i*.33,-3.64,3.25,.145)
# A sculptural bronze arch on the console.
for i in range(2):
    bpy.ops.mesh.primitive_torus_add(major_radius=.39-i*.112,minor_radius=.024,major_segments=36,minor_segments=6)
    place(bpy.context.object,'bronze',-5.2,1.1,-4.6,.37*i,pi/2)
# Kitchen, island, recessed pulls, tall units, black oven.
for i in range(7):
    x=3.84+i*.72
    box('sage',x,.48,-4.48,.712,.81,.77,.012)
    box('walnut',x,2.394,-4.697,.711,1.18,.51,.009)
    box('bronze',x,.831,-4.08,.361,.022,.035)
box('ink',6,.055,-4.5,5.06,.11,.7)
box('chalk',6,.928,-4.41,5.29,.089,.96,.024)
box('glow',6,1.781,-4.48,5.04,.033,.05)
for x in (3.05,8.95): box('walnut',x,1.5,-4.5,.82,2.99,.88,.024)
for y in (1.08,1.79):
    box('ink',3.05,y,-4.042,.78,.665,.05,.02)
    box('bronze',3.05,y+.17,-3.996,.56,.032,.046)
box('walnut',6,.481,-.8,3.87,.952,1.18,.036)
box('chalk',6,.986,-.8,4.08,.108,1.48,.022)
for x in (4.02,7.98): box('chalk',x,.49,-.8,.105,.97,1.48,.018)
for i in range(44): box('oak',4.142+i*.086,.475,-.193,.04,.88,.048)
for x in (4.86,6,7.14):
    pendant(x,2.09,-.82,3.24,.182)
    stool(x,.33,0)
pot(7.47,1.04,-.83,.55)
pot(8.01,.98,-4.35,.42)
box('ink',5.6,1.049,-.78,.97,.021,.54,.01)
# Bedroom.
box('sand',-6,3.628,1.72,5.1,.04,4.39,.016)
box('walnut',-6,3.825,2.26,3.05,.42,3.48,.115)
box('cream',-6,4.01,2.26,2.94,.38,3.36,.17)
for i in range(13):
    box('navy',-7.83+i*.305,4.48,4.298,.304,1.72,.34,.145)
box('linen',-6,4.24,1.928,3.04,.299,2.88,.14)
box('sage',-6,4.4,1.32,3.058,.13,1.21,.058)
for i in range(10):
    box('sage',-6,4.45,.78+i*.118,3.067,.055,.087,.026)
for sign in (-1,1):
    x=-6+.714*sign
    box('linen',x,4.58,3.59,1.36,.79,.39,.19,tilt=.31)
    box('peach',x,4.57,3.18,1,.568,.315,.153,yaw=sign*.095,tilt=.19)
    x=-6+2.13*sign
    cyl('walnut',x,3.94,3.7,.68,.66,r=.05)
    cyl('lime',x,4.28,3.7,.72,.059,r=.02)
    pendant(x,4.96,3.72,6.9,.18)
    box('glow',-6+2.51*sign,5.16,4.556,.027,2.9,.05)
for i in range(17):
    cyl('linen',-9.75,5.23,2.3+i*.152,.183,3.23,.22)
pot(-9,3.6,-2.19,1.54)
# Bath. Basin and tap are separate, live product meshes.
box('walnut',5.13,4.02,4.116,3.08,.5,.906,.05)
box('glow',5.13,3.752,4.135,2.88,.026,.79)
box('chalk',5.13,4.31,4.116,3.13,.1,.93,.018)
for i in range(34): box('oak',3.665+i*.088,4.019,3.65,.047,.438,.048)
for z,r,m in [(4.531,1.75,'glow'),(4.5,1.673,'bronze'),(4.465,1.61,'slate')]:
    cyl(m,5.15,5.638,z,r,.046,tilt=pi/2)
pot(6.29,4.367,4.168,.55)
for i in range(2): pendant(3.94+i*.24,5.42+i*.38,4.09,6.9,.13)
# Elliptical, hollow freestanding bath.
def tub():
    v=[]; f=[]
    rings=[(0,.81,.41),(.11,1,.52),(.52,1.18,.664),(.65,1.2,.68),(.67,1.16,.644),(.54,1.105,.59),(.18,.85,.414),(.16,.001,.001)]
    profile=[]
    for i,ring in enumerate(rings[:-1]): # One smooth curve through the rings.
        p=[Vector(rings[max(0,min(len(rings)-1,i+k))]) for k in (-1,0,1,2)]
        for k in range(3):
            t=k/3
            profile.append(((2*p[1]+(p[2]-p[0])*t+(2*p[0]-5*p[1]+4*p[2]-p[3])*t*t+(3*p[1]-p[0]-3*p[2]+p[3])*t**3)/2)[:])
    profile.append(rings[-1])
    for y,w,d in profile:
        for i in range(64):
            a=i*pi/32
            v.append((8.2+w*math.cos(a),-1.63+d*math.sin(a),3.61+y))
    for j in range(len(profile)-1):
        for i in range(64):
            p=j*64+i
            q=j*64+(i+1)%64
            f.append([p,q,q+64,p+64])
    mesh=bpy.data.meshes.new('Bath')
    mesh.from_pydata(v,[],f)
    for p in mesh.polygons: p.use_smooth=True
    obj=bpy.data.objects.new('Bath',mesh)
    bpy.context.collection.objects.link(obj)
    mesh.materials.append(materials['ceramic'])
tub()
stem('gold',(8.18,3.62,2.45),(8.18,4.56,2.45),.07)
stem('gold',(8.18,4.56,2.45),(8.18,4.56,2.04),.067)
pot(9,3.6,3.78,1.48)
# Rooftop conversation pit and illuminated hearth.
for i in range(4):
    x=-7.47+i*1.03
    box('ink',x,3.76,-11.53,1.02,.29,1.22,.08)
    box('cream',x,4.01,-11.53,1.04,.29,1.22,.13)
    box('linen',x,4.27,-11.98,1.04,.62,.33,.155)
    box('rust' if i%2 else 'sage',x,4.33,-11.64,.49,.46,.18,.08,tilt=-.18)
box('coal',-6,3.84,-9.38,3,.43,1.36,.052)
box('glow',-6,4.06,-9.38,2.52,.04,.56)
for x in (-8.97,-2.18): pot(x,3.62,-10.8,1.14)
for x in (1.3,3.9,6.5,8.9): box('glow',x,3.67,-8.25,1.52,.034,.04)

# Thin trim, upholstery piping and kitchen details.
for sign in (-1,1):
    for n in range(6):
        cyl('linen',sign*9.72,1.636,-5.35+n*.152,.17,3.2,.228)
for i in range(4):
    cyl('slate',5.36+i%2*.47,1.063,-.932+i//2*.29,.229,.008)
box('ink',6.44,1.04,-.77,.61,.012,.43,.006)
stem('bronze',(6.44,1.04,-1.05),(6.44,1.42,-1.05),.032)
stem('bronze',(6.44,1.42,-1.05),(6.44,1.42,-.81),.032)
stem('bronze',(6.44,1.42,-.81),(6.44,1.34,-.81),.032)
for x in (4.46,6.14,7.76):
    cyl('sand',x,1.126,-4.51,.135,.307,r=.018)
    cyl('walnut',x,1.293,-4.51,.146,.027)

# Soften the manufactured silhouettes of upholstered pieces.
for obj in list(bpy.context.scene.objects):
    if obj.active_material.name not in {'linen','peach','cream','rust'}:
        continue
    w,d,h = obj.dimensions
    if min(w,d,h)<.17 or max(w,d,h)>2:
        continue
    obj.data = obj.data.copy()
    for vertex in obj.data.vertices:
        x,y,z = vertex.co
        bulge = max(0,1-(2*x/w)**2)*max(0,1-(2*z/h)**2)
        vertex.co.y += math.copysign(.046*bulge,y)
        vertex.co.x *= 1+.075*(1-(2*z/h)**2)
        vertex.co.z *= 1+.075*(1-(2*x/w)**2)

# Furniture gets finer baked light than the walls (see export.py).
for obj in bpy.context.scene.objects:
    if obj not in shell and max(obj.dimensions)<3.6 and 'fine' not in obj.data.attributes:
        marks = obj.data.attributes.new('fine','INT','FACE')
        marks.data.foreach_set('value',[1]*len(obj.data.polygons))
