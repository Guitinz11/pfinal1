"""Build a compact, educational syringe-powered crane in Blender.

Run with Blender 5.x: blender -b --python create_hydraulic_crane.py
All dimensions are in meters (the model is approximately 300 mm tall).
"""
import bpy
import math
from mathutils import Vector


def clear_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    for col in list(bpy.data.collections):
        if col.name != 'Collection':
            bpy.data.collections.remove(col)
    root = bpy.context.scene.collection
    for col in list(root.children):
        root.children.unlink(col)
    if bpy.data.collections.get('Collection'):
        bpy.data.collections.remove(bpy.data.collections['Collection'])


def collection(name):
    c = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(c)
    return c


COL = {}
def move_to(obj, group):
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    COL[group].objects.link(obj)
    return obj


def material(name, color, rough=0.45, metallic=0.0, alpha=1.0):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*color, alpha)
    m.use_nodes = True
    bsdf = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = (*color, alpha)
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metallic
    if alpha < 1:
        bsdf.inputs['Alpha'].default_value = alpha
        m.surface_render_method = 'DITHERED'
    return m


def finish(obj, name, mat, group, bevel=0.0):
    obj.name = name
    obj.data.materials.append(mat)
    if bevel:
        mod = obj.modifiers.new('Soft_edges', 'BEVEL')
        mod.width = bevel
        mod.segments = 3
        mod.limit_method = 'ANGLE'
        obj.modifiers.new('Corner_normals', 'WEIGHTED_NORMAL')
    move_to(obj, group)
    return obj


def box(name, loc, size, mat, group, bevel=0.002):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    o = bpy.context.object
    o.dimensions = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return finish(o, name, mat, group, min(bevel, min(size) * 0.35))


def cylinder(name, a, b, radius, mat, group, vertices=24, bevel=0.0):
    a, b = Vector(a), Vector(b)
    d = b - a
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=d.length,
                                         end_fill_type='NGON', location=(a+b)*0.5)
    o = bpy.context.object
    o.rotation_mode = 'QUATERNION'
    o.rotation_quaternion = d.to_track_quat('Z', 'Y')
    return finish(o, name, mat, group, bevel)


def beam(name, a, b, width, depth, mat, group, bevel=0.002):
    """Beveled rectangular link, with local origin at its first pivot."""
    a, b = Vector(a), Vector(b)
    d = b-a
    w, h, L = width/2, depth/2, d.length
    verts = [(-w,-h,0),(w,-h,0),(w,h,0),(-w,h,0),
             (-w,-h,L),(w,-h,L),(w,h,L),(-w,h,L)]
    faces = [(0,3,2,1),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)]
    mesh = bpy.data.meshes.new(name+'_Mesh')
    mesh.from_pydata(verts, [], faces); mesh.update()
    o = bpy.data.objects.new(name, mesh); COL[group].objects.link(o)
    o.location = a
    o.rotation_mode = 'QUATERNION'; o.rotation_quaternion = d.to_track_quat('Z','Y')
    o.data.materials.append(mat)
    if bevel:
        mod=o.modifiers.new('Rounded_edges','BEVEL'); mod.width=bevel; mod.segments=4
        mod.limit_method='ANGLE'
        o.modifiers.new('Corner_normals','WEIGHTED_NORMAL')
    return o


def ring(name, center, radius, tube, mat, group, axis=(0,1,0)):
    # Torus is a clear visual marker for the relief holes in the flat links.
    bpy.ops.mesh.primitive_torus_add(major_radius=radius, minor_radius=tube,
                                      major_segments=24, minor_segments=8, location=center)
    o=bpy.context.object
    o.rotation_mode='QUATERNION'; o.rotation_quaternion=Vector((0,0,1)).rotation_difference(Vector(axis).normalized())
    return finish(o,name,mat,group)


def tube_between(name, a, b, r, mat, group):
    return cylinder(name,a,b,r,mat,group,20)


def curved_tube(name, points, radius, mat, group):
    cu=bpy.data.curves.new(name+'_Path','CURVE'); cu.dimensions='3D'; cu.resolution_u=16
    cu.bevel_depth=radius; cu.bevel_resolution=3
    sp=cu.splines.new('POLY'); sp.points.add(len(points)-1)
    for p,co in zip(sp.points,points): p.co=(*co,1)
    ob=bpy.data.objects.new(name,cu); COL[group].objects.link(ob); ob.data.materials.append(mat)
    return ob


def syringe(label, a, b, body_fraction, group, side=0):
    """Transparent barrel, colored plunger, piston rod and end collars."""
    a,b=Vector(a),Vector(b); d=b-a; u=d.normalized()
    barrel_end=a+d*body_fraction
    # Barrel with translucent cyan wall and visible colored piston inside.
    cylinder(label+'_Barrel',a,barrel_end,0.008,MAT['clear'],group,32)
    cylinder(label+'_Plunger',a+u*0.003,a+u*(d.length*0.42),0.0055,MAT['blue'],group,24)
    cylinder(label+'_Piston_Rod',barrel_end-u*0.003,b,0.0025,MAT['coral'],group,16)
    cylinder(label+'_Nozzle',a-u*0.008,a,0.0038,MAT['white'],group,16)
    cylinder(label+'_Finger_Grip',barrel_end-u*0.002,barrel_end+u*0.002,0.011,MAT['coral'],group,24)
    cylinder(label+'_Thumb_Flange',a-u*0.009,a-u*0.005,0.013,MAT['white'],group,24)
    # Pivot eyes at both ends align to the link's side plane.
    for suffix,p in [('Base',a),('Rod',b)]:
        cylinder(label+'_'+suffix+'_Eye',(p.x,p.y-0.010,p.z),(p.x,p.y+0.010,p.z),0.006,MAT['coral'],group,20)


clear_scene()
COL['Base'] = collection('01_Base_rotativa')
COL['Links'] = collection('02_Bracos_articulados')
COL['Hydraulics'] = collection('03_Seringas_e_mangueiras')
COL['Gripper'] = collection('04_Garra_e_linkages')
COL['Pins'] = collection('05_Pinos_e_detalhes')
COL['Studio'] = collection('06_Camera_luzes_chao')

MAT={
 'white':material('M_MDF_marfinite_claro',(0.82,0.75,0.60),0.68),
 'edge':material('M_Borda_MDF',(0.50,0.35,0.20),0.6),
 'coral':material('M_Coral_pinos_e_pistoes',(0.92,0.12,0.16),0.3),
 'clear':material('M_Tubo_translucido',(0.30,0.80,0.90),0.16,0.05,0.34),
 'blue':material('M_Embolo_azul',(0.02,0.38,0.78),0.25,0.05),
 'metal':material('M_Aluminio',(0.48,0.52,0.54),0.25,0.72),
 'dark':material('M_Base_escura',(0.16,0.18,0.20),0.55),
 'ground':material('M_Fundo',(0.86,0.88,0.90),0.85),
}

# Main side plane is XZ. The broad plywood base extends to the right like the reference.
box('SM_Base_MDF', (0.075,0,0.006), (0.285,0.155,0.012), MAT['white'],'Base',0.003)
box('SM_Base_pes', (0.075,0,0.0015), (0.24,0.12,0.003), MAT['dark'],'Base',0.001)
cylinder('SM_Prato_giratorio',(0.015,0,0.012),(0.015,0,0.026),0.040,MAT['metal'],'Base',48,0.001)
cylinder('SM_Torre_rotativa',(0.015,0,0.026),(0.015,0,0.119),0.018,MAT['white'],'Base',32,0.003)
box('SM_Torre_braco_lateral',(0.015,0,0.071),(0.047,0.028,0.094),MAT['white'],'Base',0.008)

# Pivots and link endpoints in millimeters expressed as meters.
A=Vector((0.015,0,0.118)); B=Vector((0.116,0,0.259)); C=Vector((0.239,0,0.208))
# Double side plates emulate a laser-cut educational kit and give the side silhouette depth.
for side in (-1,1):
    yy=side*0.012
    beam('SM_Braco_1_Lateral_'+('L' if side<0 else 'R'),(A.x,yy,A.z),(B.x,yy,B.z),0.025,0.008,MAT['white'],'Links',0.004)
    beam('SM_Braco_2_Lateral_'+('L' if side<0 else 'R'),(B.x,yy,B.z),(C.x,yy,C.z),0.024,0.008,MAT['white'],'Links',0.004)
    # Relief-hole markers and rivet heads distributed along both links.
    for link_start,link_end,n in [(A,B,4),(B,C,4)]:
        v=link_end-link_start
        for i in range(1,n+1):
            p=link_start+v*(i/(n+1)); p.y=yy+side*0.0045
            ring('DET_Furo_alivio',p,0.0033,0.0008,MAT['edge'],'Pins')

# Rigid cross spacers between paired side plates.
for name,p in [('Travessa_ombro',A),('Travessa_cotovelo',B),('Travessa_ponta',C)]:
    cylinder('SM_'+name,(p.x,-0.012,p.z),(p.x,0.012,p.z),0.008,MAT['edge'],'Links',20)

# Hydraulic cylinders: two main actuators and one small gripper actuator.
S1a=Vector((0.043,0,0.054)); S1b=Vector((0.082,0,0.194))
S2a=Vector((0.095,0,0.207)); S2b=Vector((0.177,0,0.235))
syringe('SRG_01_Braco_auxiliar',S1a,S1b,0.58,'Hydraulics')
syringe('SRG_02_Braco_garra',S2a,S2b,0.55,'Hydraulics')

# Third micro-syringe sits behind the gripper carrier.
G=Vector((0.259,0,0.196))
syringe('SRG_03_Acionamento_garra',(0.222,0,0.184),(0.267,0,0.158),0.58,'Hydraulics')

# Turret attachment lugs and pivot hardware, with axis normal to the side view.
for nm,p,r in [('Pino_base_braco',A,0.010),('Pino_cotovelo',B,0.009),('Pino_ponta',C,0.008),
               ('Pino_atuador_base',S1a,0.0065),('Pino_atuador_haste',S1b,0.0065),
               ('Pino_atuador_superior',S2b,0.0065),('Pino_garra',G,0.0065)]:
    cylinder('PIN_'+nm,(p.x,-0.027,p.z),(p.x,0.027,p.z),r,MAT['metal'],'Pins',24,0.0005)
    cylinder('CAP_'+nm,(p.x,-0.029,p.z),(p.x,-0.027,p.z),r*0.48,MAT['coral'],'Pins',20)

# Hanging gripper carrier and two inward-curving jaws, separated slightly in Y.
carrier_top=Vector((0.247,0,0.205)); carrier_bot=Vector((0.258,0,0.164))
beam('SM_Suporte_suspenso',carrier_top,carrier_bot,0.016,0.022,MAT['white'],'Gripper',0.003)
J=carrier_bot
for side in (-1,1):
    yy=side*0.014
    # Jaw profile sweeps outward, then curls inward at its tip.
    p0=Vector((J.x,yy,J.z)); p1=Vector((J.x+side*0.021,yy,J.z-0.019)); p2=Vector((J.x+side*0.016,yy,J.z-0.041)); p3=Vector((J.x+side*0.004,yy,J.z-0.047))
    beam('SM_Dedo_pinca_'+('L' if side<0 else 'R')+'_proximal',p0,p1,0.009,0.008,MAT['white'],'Gripper',0.002)
    beam('SM_Dedo_pinca_'+('L' if side<0 else 'R')+'_curvo',p1,p2,0.008,0.008,MAT['white'],'Gripper',0.002)
    beam('SM_Ponta_dedo_'+('L' if side<0 else 'R'),p2,p3,0.007,0.008,MAT['coral'],'Gripper',0.0015)
    # Short linkage from the micro-servo crank to the moving finger.
    beam('SM_Linkage_garra_'+('L' if side<0 else 'R'),(0.256,yy*0.7,0.174),p1,0.0045,0.005,MAT['edge'],'Gripper',0.001)
    cylinder('PIN_Dedo_'+('L' if side<0 else 'R'),(p0.x,yy-0.004,p0.z),(p0.x,yy+0.004,p0.z),0.005,MAT['metal'],'Pins',16)

# Cyan hydraulic lines route across the base toward syringe connections.
curved_tube('Tubo_hidraulico_01',[(0.056,0.028,0.010),(0.065,0.036,0.018),(0.115,0.040,0.018),(0.190,0.040,0.018),(0.225,0.026,0.035)],0.0018,MAT['clear'],'Hydraulics')
curved_tube('Tubo_hidraulico_02',[(0.102,0.030,0.012),(0.125,0.041,0.020),(0.183,0.043,0.020),(0.224,0.029,0.055),(0.240,0.014,0.120)],0.0018,MAT['clear'],'Hydraulics')
curved_tube('Tubo_hidraulico_03',[(0.208,0.030,0.012),(0.224,0.042,0.018),(0.259,0.044,0.020),(0.275,0.032,0.060),(0.266,0.015,0.150)],0.0015,MAT['blue'],'Hydraulics')

# Small pegboard/stand detail on the base's rear edge, matching the demonstrator kit.
for i in range(4):
    x=0.14+i*0.026
    box('DET_Suporte_tubos_%02d'%i,(x,0.058,0.018),(0.012,0.018,0.012),MAT['edge'],'Base',0.001)
    cylinder('DET_Pino_tubo_%02d'%i,(x,0.05,0.024),(x,0.066,0.024),0.0025,MAT['coral'],'Pins',12)

# A single assembly control keeps the whole kit centered on the origin while
# each separate link still has its own local origin for later rigging.
root = bpy.data.objects.new('RIG_Root_crane', None)
COL['Base'].objects.link(root)
for ob in list(bpy.context.scene.objects):
    if ob.name.startswith(('STUDIO_', 'CAM_', 'LGT_')) or ob == root:
        continue
    ob.parent = root
root.location = (-0.075, 0.0, -0.1485)
root.scale = (1.0, 1.0, 1.15)

# Ground, camera, and soft studio lighting.
box('STUDIO_Chao',(0.0,0, -0.1525),(2,2,0.008),MAT['ground'],'Studio',0)
world=bpy.data.worlds.new('World_Studio') if not bpy.data.worlds else bpy.data.worlds[0]
bpy.context.scene.world=world; world.use_nodes=True
world.node_tree.nodes.get('Background').inputs['Color'].default_value=(0.72,0.76,0.80,1)
world.node_tree.nodes.get('Background').inputs['Strength'].default_value=0.65

def point_at(obj, target): obj.rotation_euler=(Vector(target)-obj.location).to_track_quat('-Z','Y').to_euler()
bpy.ops.object.camera_add(location=(0,-1.15,0.0))
cam=bpy.context.object; cam.name='CAM_Vista_lateral'; cam.data.type='ORTHO'; cam.data.ortho_scale=0.39
point_at(cam,(0,0,0)); move_to(cam,'Studio'); bpy.context.scene.camera=cam
for name,loc,power,size in [('Key',(-0.3,-0.45,0.65),45,0.45),('Fill',(0.4,-0.2,0.35),25,0.35),('Rim',(0.1,0.4,0.5),55,0.30)]:
    bpy.ops.object.light_add(type='AREA',location=loc)
    l=bpy.context.object; l.name='LGT_'+name; l.data.energy=power; l.data.shape='DISK'; l.data.size=size
    point_at(l,(0.08,0,0.14)); move_to(l,'Studio')

scene=bpy.context.scene
try:
    scene.render.engine='BLENDER_EEVEE'
except TypeError:  # Blender 4.2 labels Eevee as NEXT; newer 5.x uses BLENDER_EEVEE.
    scene.render.engine='BLENDER_EEVEE_NEXT'
scene.eevee.taa_render_samples=64
scene.render.resolution_x=1200; scene.render.resolution_y=900; scene.render.resolution_percentage=100
scene.render.image_settings.file_format='PNG'; scene.render.film_transparent=False
scene.view_settings.view_transform='AgX'
scene.render.filepath=bpy.path.abspath('//braco_hidraulico_preview.png')
scene.unit_settings.system='METRIC'; scene.unit_settings.scale_length=1.0; scene.unit_settings.length_unit='MILLIMETERS'
scene.render.image_settings.color_mode='RGBA'

# Select the crane and ensure every assembly piece remains a separate object.
bpy.ops.object.select_all(action='DESELECT')
for o in bpy.context.scene.objects:
    if o.type=='MESH' and o.name.startswith(('SM_','PIN_','CAP_','DET_')):
        o.select_set(True)
bpy.context.view_layer.objects.active=bpy.data.objects.get('SM_Base_MDF')

out=bpy.path.abspath('//braco_hidraulico_educativo.blend')
bpy.ops.wm.save_as_mainfile(filepath=out)
bpy.ops.render.render(write_still=True)
print('SAVED',out)
print('OBJECTS',len(scene.objects),'MESHES',sum(o.type=='MESH' for o in scene.objects),'MATERIALS',len(bpy.data.materials))
bpy.context.view_layer.update()
asset_objs=[o for o in scene.objects if not o.name.startswith(('STUDIO_','CAM_','LGT_')) and o.type!='EMPTY']
coords=[o.matrix_world @ Vector(corner) for o in asset_objs for corner in o.bound_box]
size=tuple(round(max(p[i] for p in coords)-min(p[i] for p in coords),4) for i in range(3))
print('DIMENSIONS_M',size)
