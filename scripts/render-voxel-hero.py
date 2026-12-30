"""Original block-world diorama for Structure Studio. Run Blender headless to regenerate."""
import bpy, math, random, os
from mathutils import Vector
from pathlib import Path
random.seed(56)
bpy.ops.object.select_all(action='SELECT');bpy.ops.object.delete(use_global=False)
scene=bpy.context.scene
palette={
 'grass':[(.24,.50,.12),(.31,.59,.16),(.24,.44,.10),(.37,.61,.15)], 'dirt':[(.29,.16,.08),(.36,.21,.11),(.41,.24,.13)],
 'stone':[(.30,.31,.28),(.37,.39,.36),(.23,.25,.25),(.43,.43,.39)],'deep':[(.15,.17,.19),(.21,.23,.25),(.28,.29,.30)],
 'path':[(.60,.48,.30),(.52,.40,.24),(.66,.52,.31)],'oak':[(.43,.25,.12),(.52,.33,.17),(.55,.35,.17)],
 'beam':[(.23,.12,.055),(.30,.17,.08),(.37,.22,.09)], 'plaster':[(.77,.69,.53),(.82,.73,.56)],
 'roof':[(.25,.30,.28),(.32,.37,.35),(.38,.43,.40),(.21,.26,.24)],'leaf':[(.13,.34,.12),(.21,.47,.14),(.30,.53,.17),(.39,.59,.21)],
 'leaflit':[(.37,.61,.20),(.45,.66,.24),(.29,.54,.17)], 'water':[(.10,.39,.58),(.15,.50,.68),(.19,.57,.77)],
 'glass':[(.94,.57,.19),(.98,.74,.30)],'white':[(.91,.90,.75)],'flower':[(.94,.57,.10),(.89,.28,.19)],'dark':[(.11,.12,.09)]}
materials=[]; mid={}
for key,colors in palette.items():
 mid[key]=[]
 for i,c in enumerate(colors):
  m=bpy.data.materials.new(f'{key}-{i}');m.use_nodes=True;bs=m.node_tree.nodes.get('Principled BSDF');bs.inputs['Base Color'].default_value=(*c,1);bs.inputs['Roughness'].default_value=.79
  if key=='glass':bs.inputs['Emission Color'].default_value=(*c,1);bs.inputs['Emission Strength'].default_value=.7
  if key=='water':bs.inputs['Roughness'].default_value=.28;bs.inputs['Metallic'].default_value=.06
  mid[key].append(len(materials));materials.append(m)
V={}
def put(x,y,z,key):V[int(x),int(y),int(z)]=key
def fill(x1,x2,y1,y2,z1,z2,key):
 for x in range(x1,x2+1):
  for y in range(y1,y2+1):
   for z in range(z1,z2+1):put(x,y,z,key)
# Broad asymmetrical terraced island, exposed strata at its lower edge.
for x in range(-12,13):
 for y in range(-9,10):
  d=(x/12.7)**2+(y/9.9)**2
  edge=d+ .085*math.sin(x*.83)+.064*math.cos(y*1.65+x*.31)
  if edge>1:continue
  top=0 if abs(x)<9 and abs(y)<6 else -1
  if x<-8 and y>2:top=1
  depth=max(2,round(9*max(0,1-d)**.7+random.random()*1.0))
  for z in range(-depth,top+1):put(x,y,z,'grass' if z==top else 'dirt' if z>=top-2 else 'stone' if z>=-5 else 'deep')
# Stream to waterfall, retaining squared voxel edges and stepped water surfaces.
for y in range(-9,-4):
 for x in range(3,6):
  if (x,y,-1) in V:put(x,y,-1,'water');V.pop((x,y,0),None)
for y in range(-11,-8):
 for x in range(3,6):
  for z in range(-9,-1):
   if y==-9 or (y==-10 and z<=-5) or (y==-11 and z<=-7):put(x,y,z,'water')
# Foundation and stone/oak workshop: tall beams, inset warm window panes, stepped gable.
fill(-6,2,-1,6,1,1,'stone');fill(-5,1,0,5,2,2,'oak')
for x in range(-5,2):
 for y in range(0,6):
  if x in (-5,1) or y in (0,5):
   for z in range(3,7):put(x,y,z,'plaster' if z>=5 else 'oak')
for x in (-5,1):
 for y in (0,5):fill(x,x,y,y,2,7,'beam')
for x in range(-5,2):
 for y in (0,5):put(x,y,5,'beam');put(x,y,7,'beam')
for y in range(0,6):
 for x in (-5,1):put(x,y,5,'beam');put(x,y,7,'beam')
# Front door and side windows, raised framing.
for z in (3,4):put(-2,0,z,'beam')
for x in (-4,0):
 for z in (3,4,6):put(x,0,z,'glass')
for y in (1,3,4):
 for z in (3,4,6):put(1,y,z,'glass')
# Gabled roof: long eaves, alternating slate blocks, attic window.
for y in range(-1,7):
 for x in range(-7,4):
  z=7+(5-abs(x+2))
  if z<7:continue
  put(x,y,z,'roof')
  if abs(x+2)>=4:put(x,y,z-1,'roof')
for z in range(8,12):
 for x in range(-5,2):
  if z<7+(5-abs(x+2)):
   for y in (0,5):put(x,y,z,'plaster' if x!=-2 else 'beam')
put(-2,0,9,'glass');put(-2,0,10,'glass')
fill(-5,-4,3,4,11,13,'stone');fill(-6,-3,2,5,14,14,'stone')
# Entrance, staircase and garden path.
for t in range(3):
 for x in range(-3,0):fill(x,x,-1-t,-1-t,0,max(0,2-t),'stone')
for y in range(-8,-3):
 for x in range(-4,-1):
  for z in (0,-1):
   if V.get((x,y,z))=='grass':put(x,y,z,'path')
# A small bridge over the stream, fence posts and garden.
for x in range(2,7):fill(x,x,-5,-4,0,0,'oak')
for x in (2,6):fill(x,x,-5,-5,1,2,'beam')
for x in range(7,10):
 for y in range(-5,2):
  if V.get((x,y,0))=='grass' and (x==9 or y in(-5,1)):
   if (x+y)%2==0:put(x,y,1,'beam')
for x,y in [(-9,-1),(7,4),(5,6),(-8,5)]:
 if (x,y,0) not in V and (x,y,-1) not in V:continue
 base=1 if (x,y,0) in V else 0
 for z in range(base,base+5):put(x,y,z,'beam')
 for z in range(base+3,base+8):
  r=2 if z<base+6 else 1
  for xx in range(x-r,x+r+1):
   for yy in range(y-r,y+r+1):
    if abs(xx-x)+abs(yy-y)>r+1 or random.random()<.11:continue
    if (xx,yy,z) not in V:put(xx,yy,z,'leaflit' if z>=base+6 else 'leaf')
# Exposed faces with subtle block coloration. No external textures or brand artwork.
verts=[];faces=[];mi=[]
faceinfo=[((1,0,0),((1,0,0),(1,1,0),(1,1,1),(1,0,1))),((-1,0,0),((0,1,0),(0,0,0),(0,0,1),(0,1,1))),((0,1,0),((1,1,0),(0,1,0),(0,1,1),(1,1,1))),((0,-1,0),((0,0,0),(1,0,0),(1,0,1),(0,0,1))),((0,0,1),((0,0,1),(1,0,1),(1,1,1),(0,1,1))),((0,0,-1),((0,1,0),(1,1,0),(1,0,0),(0,0,0)))]
for (x,y,z),key in V.items():
 for (dx,dy,dz),corners in faceinfo:
  if (x+dx,y+dy,z+dz) in V:continue
  k=key
  if key=='grass' and dz!=1:k='dirt'
  if key in ('dirt','stone','deep','grass','roof','leaf','leaflit','oak','beam','path'):
   # Subdivide visible surfaces into individually colored pixel-sized quads.
   p0,p1,p2,p3=[Vector(v) for v in corners];color=random.choice(mid[k]); n=4
   for i in range(n):
    for j in range(n):
     pts=[p0+(p1-p0)*(a/n)+(p3-p0)*(b/n)+Vector((x,y,z)) for a,b in [(i,j),(i+1,j),(i+1,j+1),(i,j+1)]]
     off=len(verts);verts.extend([tuple(p) for p in pts]);faces.append((off,off+1,off+2,off+3));mi.append(random.choice(mid[k]) if random.random()<.33 else color)
  else:
   off=len(verts);verts.extend([(x+a,y+b,z+c) for a,b,c in corners]);faces.append((off,off+1,off+2,off+3));mi.append(random.choice(mid[k]))
mesh=bpy.data.meshes.new('Original terrain and workshop');mesh.from_pydata(verts,[],faces);mesh.update();obj=bpy.data.objects.new('Voxel island',mesh);scene.collection.objects.link(obj)
for m in materials:mesh.materials.append(m)
for p,i in zip(mesh.polygons,mi):p.material_index=i
# Small details on grass: flowers, tufts and lanterns.
def cube(name,loc,scale,key):
 bpy.ops.mesh.primitive_cube_add(size=1,location=loc);o=bpy.context.object;o.name=name;o.scale=scale;o.data.materials.append(materials[random.choice(mid[key])]);return o
for x,y in [(-7,-6),(-6,-4),(-9,-4),(7,-3),(8,-2),(9,1),(0,-6),(1,-7),(-5,7),(4,7)]:
 z=1 if (x,y,0) in V else 0
 if not any((x,y,h) in V for h in (-1,0)):continue
 for i in range(5):
  xx=x+random.random();yy=y+random.random();h=random.uniform(.18,.42)
  cube('Grass tuft',(xx,yy,z+h/2),(.10,.10,h),'leaflit')
  if i<2:cube('Wildflower',(xx,yy,z+h),(.24,.24,.13),'white' if i else 'flower')
for x,y in [(-5,-5),(1,-3),(7,-4)]:
 if (x,y,0) not in V and (x,y,-1) not in V:continue
 z=1 if (x,y,0) in V else 0
 cube('Lantern post',(x+.5,y+.5,z+1.1),(.28,.28,2.2),'beam');cube('Lantern',(x+.5,y+.5,z+2.3),(.47,.47,.55),'glass');cube('Lantern cap',(x+.5,y+.5,z+2.64),(.61,.61,.14),'dark')
# Floating fragments (little geological cutaways).
for x,y,z,s in [(15,-3,-4,1.1),(-14,1,-5,.7),(13,5,-7,.55)]:
 cube('Detached stone',(x,y,z),(s,s,s),'stone');cube('Detached grassy top',(x,y,z+s*.58),(s,s,s*.25),'grass')
world=bpy.data.worlds.new('Soft daylight') if scene.world is None else scene.world;scene.world=world;world.use_nodes=True;world.node_tree.nodes.get('Background').inputs[0].default_value=(.56,.66,.79,1);world.node_tree.nodes.get('Background').inputs[1].default_value=.65
for name,loc,energy,size,color in [('Sunlit key',(-15,-23,32),2700,13,(1,.84,.64)),('Sky fill',(18,-1,23),1900,16,(.70,.83,1)),('Warm rim',(-10,20,18),1700,11,(1,.91,.70))]:
 data=bpy.data.lights.new(name,'AREA');data.energy=energy;data.shape='DISK';data.size=size;data.color=color;l=bpy.data.objects.new(name,data);scene.collection.objects.link(l);l.location=loc;l.rotation_euler=(Vector((0,0,2))-l.location).to_track_quat('-Z','Y').to_euler()
cam_data=bpy.data.cameras.new('Isometric');cam=bpy.data.objects.new('Isometric',cam_data);scene.collection.objects.link(cam);cam.location=(39,-50,35);cam.rotation_euler=(Vector((0,0,2))-cam.location).to_track_quat('-Z','Y').to_euler();cam_data.type='ORTHO';cam_data.ortho_scale=40;scene.camera=cam
scene.render.engine='CYCLES';scene.cycles.samples=48;scene.cycles.use_denoising=False;scene.render.film_transparent=True;scene.render.resolution_x=1250;scene.render.resolution_y=1070;scene.render.resolution_percentage=100;scene.render.image_settings.file_format='PNG';scene.render.image_settings.color_mode='RGBA';scene.view_settings.view_transform='AgX';scene.render.filepath=os.environ.get('VOXEL_RENDER_OUTPUT','/tmp/studio-voxel-hero.png');bpy.ops.render.render(write_still=True)
