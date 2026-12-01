# スキャンした岩（Poly Haven: rock_moss_set_01 / 02, CC0）をゲーム用に軽くして1つの glb にまとめる
#   blender -b --python tools/build_rocks.py -- <rock_moss_set_01.gltf> <rock_moss_set_02.gltf> public/models/rocks.glb
# 各岩：面数を約 2500 に減らし、底面を原点（y=0）、水平方向の中心を原点にそろえる。テクスチャは 1K に縮める
import bpy
import sys
import os
from mathutils import Vector

args = sys.argv[sys.argv.index('--') + 1:]
srcs, OUT = args[:-1], os.path.abspath(args[-1])
TARGET_TRIS = 2500

bpy.ops.wm.read_factory_settings(use_empty=True)
for f in srcs:
    bpy.ops.import_scene.gltf(filepath=os.path.abspath(f))

rocks = [o for o in bpy.data.objects if o.type == 'MESH']
for o in rocks:
    # 親（空のノード）の変形を焼き込んで独立させる
    mw = o.matrix_world.copy()
    o.parent = None
    o.matrix_world = mw
    bpy.ops.object.select_all(action='DESELECT')
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    tris = sum(len(p.vertices) - 2 for p in o.data.polygons)
    if tris > TARGET_TRIS:
        m = o.modifiers.new('dec', 'DECIMATE')
        m.ratio = TARGET_TRIS / tris
        bpy.ops.object.modifier_apply(modifier='dec')
    # 原点：水平は中心、高さは底
    vs = [v.co for v in o.data.vertices]
    mn = Vector([min(v[i] for v in vs) for i in range(3)])
    mx = Vector([max(v[i] for v in vs) for i in range(3)])
    off = Vector(((mn.x + mx.x) / 2, (mn.y + mx.y) / 2, mn.z))
    for v in o.data.vertices:
        v.co -= off
    o.location = (0, 0, 0)
    o.name = o.name.replace('rock_moss_set_0', 'set').replace('_rock', '_')
    print('ROCK', o.name, 'tris', sum(len(p.vertices) - 2 for p in o.data.polygons), 'size', [round(a, 2) for a in (mx - mn)])

for o in list(bpy.data.objects):
    if o.type != 'MESH':
        bpy.data.objects.remove(o)

# テクスチャを 1K に
for img in bpy.data.images:
    if img.size[0] > 1024:
        img.scale(1024, 1024)

os.makedirs(os.path.dirname(OUT), exist_ok=True)
bpy.ops.object.select_all(action='SELECT')
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_selection=True, export_yup=True,
                          export_image_format='JPEG', export_jpeg_quality=78, export_materials='EXPORT')
print('exported', OUT, os.path.getsize(OUT) // 1024, 'KB')
