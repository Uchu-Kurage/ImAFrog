# バス停・夜の街の小物を Blender で作る（バス、赤ちょうちん、自動販売機の外装）
#   blender -b --python tools/build_street.py -- public/models/street.glb [preview_dir]
#
# 寸法は実寸（m）。ゲーム座標（x, y=上, z）で考え、Blender 座標 (x, -z, y) に置く（glTF 書き出しで y が上に戻る）。
#   bus_body / bus_glass_side / bus_glass_front / bus_dark / bus_lamp / bus_tail / bus_dest_front / bus_dest_side / bus_wheel
#     バス：長さ 9m（前が -x）、幅 2.3m、高さ 3.05m、乗降口は +z 側。原点は車体の真下の路面
#     bus_wheel は 1 本だけ（原点が車軸の中心、軸はゲームの z）。ゲーム側で 4 本に複製して回す
#   lantern_paper / lantern_cap：赤ちょうちん（高さ約0.6m）。原点は中心。紙は円筒の UV（u=周、v=高さ）
#   vm_shell：自動販売機の外装（幅1.0・高さ1.83・奥行0.7、前面は -z）。原点は底面の中心。前面の絵はゲーム側の板
import bpy
import bmesh
import math
import random
import os
import sys
from mathutils import Matrix, Vector

argv = sys.argv[sys.argv.index('--') + 1:]
OUT = os.path.abspath(argv[0])
PREVIEW = os.path.abspath(argv[1]) if len(argv) > 1 else None

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def G(x, y, z):
    """ゲーム座標 → Blender 座標"""
    return Vector((x, -z, y))


def mat(name, color=(0.8, 0.8, 0.8, 1), rough=0.5, metal=0.0):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = color
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    return m


def new_obj(name, bm, material=None):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    scene.collection.objects.link(o)
    if material:
        o.data.materials.append(material)
    return o


def apply_mods(o):
    bpy.context.view_layer.objects.active = o
    for m in list(o.modifiers):
        bpy.ops.object.modifier_apply(modifier=m.name)


def box_bm(cx, cy, cz, sx, sy, sz):
    """ゲーム座標の中心と寸法で箱"""
    bm = bmesh.new()
    bm.loops.layers.uv.new()
    bmesh.ops.create_cube(bm, size=1.0, calc_uvs=True)
    for v in bm.verts:
        g = Vector((v.co.x * sx + cx, v.co.y * sy + cy, v.co.z * sz + cz))
        v.co = G(g.x, g.y, g.z)
    return bm


def cutter_box(name, cx, cy, cz, sx, sy, sz):
    o = new_obj(name, box_bm(cx, cy, cz, sx, sy, sz))
    return o


def cutter_cyl(name, cx, cy, cz, r, depth, axis='z', verts=40):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=verts, radius1=r, radius2=r, depth=depth)
    # create_cone の軸は Blender の z。ゲームの z 軸（Blender の -y）に向ける
    for v in bm.verts:
        x, y, z = v.co
        if axis == 'z':
            v.co = G(cx + x, cy + y, cz + z)
        else:
            v.co = G(cx + z, cy + x, cz + y)
    return new_obj(name, bm)


def boolean(o, cutter, op='DIFFERENCE'):
    m = o.modifiers.new('bool', 'BOOLEAN')
    m.operation = op
    m.object = cutter
    m.solver = 'EXACT'
    apply_mods(o)
    bpy.data.objects.remove(cutter)


def bevel(o, width, segments=3, limit=None):
    m = o.modifiers.new('bevel', 'BEVEL')
    m.width = width
    m.segments = segments
    m.limit_method = 'ANGLE'
    m.angle_limit = math.radians(limit or 30)
    m.harden_normals = False
    apply_mods(o)


def smooth_shade(o, angle=35):
    for p in o.data.polygons:
        p.use_smooth = True
    try:
        o.data.set_sharp_from_angle(angle=math.radians(angle))
    except Exception:
        pass


def merge_planes(name, quads, material):
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new()
    for corners in quads:
        vs = [bm.verts.new(G(*c)) for c in corners]
        f = bm.faces.new(vs)
        for loop, uv in zip(f.loops, [(0, 0), (1, 0), (1, 1), (0, 1)]):
            loop[uvl].uv = uv
    return new_obj(name, bm, material)


M = {
    'paint': mat('BusPaint', (0.73, 0.7, 0.63, 1), 0.35, 0.1),
    'glass': mat('BusGlass', (0.1, 0.12, 0.14, 1), 0.05),
    'dark': mat('BusDark', (0.08, 0.08, 0.09, 1), 0.6),
    'lamp': mat('BusLamp', (0.95, 0.94, 0.88, 1), 0.2),
    'tail': mat('BusTail', (0.5, 0.05, 0.04, 1), 0.3),
    'dest': mat('BusDest', (0.05, 0.05, 0.05, 1), 0.4),
    'tire': mat('Tire', (0.06, 0.06, 0.06, 1), 0.9),
    'paper': mat('LanternPaper', (0.85, 0.15, 0.1, 1), 0.7),
    'cap': mat('LanternCap', (0.05, 0.05, 0.05, 1), 0.4),
    'vm': mat('VmShell', (0.66, 0.68, 0.69, 1), 0.5, 0.15),
}

# ================================================================ バス
L, W, H, CLEAR = 9.0, 2.3, 3.05, 0.21
BODY_H = H - CLEAR
WHEELS_X = (-L / 2 + 2.0, L / 2 - 2.1)

body = new_obj('bus_body', box_bm(0, CLEAR + BODY_H / 2, 0, L, BODY_H, W), M['paint'])
# 前の窓を少し寝かせる：前面の上の辺をうしろへ
for v in body.data.vertices:
    g = Vector((v.co.x, v.co.z, -v.co.y))
    if g.x < 0 and g.y > CLEAR + BODY_H * 0.9:
        v.co.x += 0.18
# 角を丸める（大きめの丸み）
bevel(body, 0.16, segments=5)
# タイヤの入るくぼみ（左右から）
for wx in WHEELS_X:
    for sz in (-1, 1):
        boolean(body, cutter_cyl('arch', wx, 0.46, sz * (W / 2), 0.56, 0.55))
# 窓の帯：側面を少しへこませて、窓が車体より奥に入って見えるように（窓枠ができる）
for sz in (-1, 1):
    for i in range(6):
        x = -L / 2 + 1.9 + i * 1.18
        if sz > 0 and abs(x) < 0.7:
            continue
        boolean(body, cutter_box('win', x, 1.95, sz * (W / 2), 1.06, 0.95, 0.05))
# 中ドアの戸袋（へこみ）
boolean(body, cutter_box('door', 0, CLEAR + 1.08, W / 2, 1.0, 2.1, 0.06))
# 前の窓・うしろの窓のへこみ
boolean(body, cutter_box('front', -L / 2 + 0.05, 1.95, 0, 0.3, 1.45, W - 0.42))
boolean(body, cutter_box('rear', L / 2, 2.1, 0, 0.05, 0.8, W - 0.5))
smooth_shade(body, 40)

# 窓ガラス（へこみの奥、UV は窓ごとに 0..1）
quads = []
for sz in (-1, 1):
    for i in range(6):
        x = -L / 2 + 1.9 + i * 1.18
        if sz > 0 and abs(x) < 0.7:
            continue
        zz = sz * (W / 2 - 0.022)
        a, b = (x - 0.53, x + 0.53) if sz > 0 else (x + 0.53, x - 0.53)
        quads.append([(a, 1.475, zz), (b, 1.475, zz), (b, 2.425, zz), (a, 2.425, zz)])
quads.append([(L / 2 - 0.022, 1.7, W / 2 - 0.25), (L / 2 - 0.022, 1.7, -W / 2 + 0.25), (L / 2 - 0.022, 2.5, -W / 2 + 0.25), (L / 2 - 0.022, 2.5, W / 2 - 0.25)])
merge_planes('bus_glass_side', quads, M['glass'])
# 前の窓：寝かせた前面に沿って
fx0, fx1 = -L / 2 + 0.11, -L / 2 + 0.2
merge_planes('bus_glass_front', [[(fx0, 1.23, -W / 2 + 0.21), (fx0, 1.23, W / 2 - 0.21), (fx1, 2.67, W / 2 - 0.21), (fx1, 2.67, -W / 2 + 0.21)]], M['glass'])

# 行き先の表示（前の上と、左側）
merge_planes('bus_dest_front', [[(fx1 + 0.02, 2.72, -0.7), (fx1 + 0.02, 2.72, 0.7), (fx1 + 0.03, 2.92, 0.7), (fx1 + 0.03, 2.92, -0.7)]], M['dest'])
merge_planes('bus_dest_side', [[(-L / 2 + 0.85, 2.5, W / 2 + 0.004), (-L / 2 + 1.95, 2.5, W / 2 + 0.004), (-L / 2 + 1.95, 2.7, W / 2 + 0.004), (-L / 2 + 0.85, 2.7, W / 2 + 0.004)]], M['dest'])

# バンパー・屋根のクーラー・ミラー・くぼみの内側（黒い部品）
dark = []
bm = box_bm(-L / 2 - 0.02, CLEAR + 0.18, 0, 0.16, 0.34, W + 0.02); dark.append(new_obj('d1', bm))
bm = box_bm(L / 2 + 0.02, CLEAR + 0.18, 0, 0.16, 0.34, W + 0.02); dark.append(new_obj('d2', bm))
bm = box_bm(1.2, H + 0.12, 0, 1.6, 0.24, 1.3); dark.append(new_obj('d3', bm))
# ミラー（左右）：腕と鏡
for sz in (-1, 1):
    dark.append(new_obj('m1', box_bm(-L / 2 - 0.2, 2.45, sz * (W / 2 - 0.05), 0.42, 0.04, 0.04)))
    dark.append(new_obj('m2', box_bm(-L / 2 - 0.42, 2.2, sz * (W / 2 - 0.05), 0.04, 0.55, 0.04)))
    dark.append(new_obj('m3', box_bm(-L / 2 - 0.44, 1.9, sz * (W / 2 - 0.05), 0.07, 0.36, 0.24)))
for o in dark:
    bevel(o, 0.03, segments=2)
bpy.ops.object.select_all(action='DESELECT')
for o in dark:
    o.select_set(True)
bpy.context.view_layer.objects.active = dark[0]
bpy.ops.object.join()
dk = bpy.context.view_layer.objects.active
dk.name = 'bus_dark'
dk.data.materials.clear(); dk.data.materials.append(M['dark'])
smooth_shade(dk, 40)

# ライト（前の丸いヘッドライト2つずつ）とテールランプ
lamps = []
for z in (-0.85, -0.55, 0.55, 0.85):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=20, radius1=0.09, radius2=0.08, depth=0.05)
    for v in bm.verts:
        x, y, zz = v.co
        v.co = G(-L / 2 - 0.0 + zz * 0.5 + 0.02, 0.78 + y, z + x)
    lamps.append(new_obj('lamp', bm))
bpy.ops.object.select_all(action='DESELECT')
for o in lamps:
    o.select_set(True)
bpy.context.view_layer.objects.active = lamps[0]
bpy.ops.object.join()
lp = bpy.context.view_layer.objects.active
lp.name = 'bus_lamp'
lp.data.materials.clear(); lp.data.materials.append(M['lamp'])
tails = [new_obj('t', box_bm(L / 2 + 0.005, 1.0, z, 0.04, 0.34, 0.16)) for z in (-0.92, 0.92)]
bpy.ops.object.select_all(action='DESELECT')
for o in tails:
    o.select_set(True)
bpy.context.view_layer.objects.active = tails[0]
bpy.ops.object.join()
tl = bpy.context.view_layer.objects.active
tl.name = 'bus_tail'
tl.data.materials.clear(); tl.data.materials.append(M['tail'])

# タイヤ（1本）：丸みのあるタイヤとホイール、ナット
bm = bmesh.new()
bmesh.ops.create_cone(bm, cap_ends=True, segments=36, radius1=0.46, radius2=0.46, depth=0.28)
for v in bm.verts:
    x, y, z = v.co
    v.co = G(x, y, z)  # 軸はゲームの z
tire = new_obj('bus_wheel', bm, M['tire'])
bevel(tire, 0.08, segments=4, limit=60)
hub_bm = bmesh.new()
bmesh.ops.create_cone(hub_bm, cap_ends=True, segments=24, radius1=0.25, radius2=0.22, depth=0.3)
for v in hub_bm.verts:
    x, y, z = v.co
    v.co = G(x, y, z)
hub = new_obj('hub', hub_bm, mat('Hub', (0.6, 0.62, 0.64, 1), 0.35, 0.7))
for k in range(8):
    a = k / 8 * math.tau
    nb = bmesh.new()
    bmesh.ops.create_cone(nb, cap_ends=True, segments=6, radius1=0.022, radius2=0.022, depth=0.34)
    for v in nb.verts:
        x, y, z = v.co
        v.co = G(x + math.cos(a) * 0.15, y + math.sin(a) * 0.15, z)
    new_obj('nut', nb, hub.data.materials[0])
bpy.ops.object.select_all(action='DESELECT')
for o in scene.objects:
    if o.name.startswith('nut') or o.name == 'hub' or o.name == 'bus_wheel':
        o.select_set(True)
bpy.context.view_layer.objects.active = tire
bpy.ops.object.join()
smooth_shade(tire, 40)

# ================================================================ 赤ちょうちん
segs, rows = 32, 48
HH, R0 = 0.29, 0.205
bm = bmesh.new()
uvl = bm.loops.layers.uv.new()
grid = []
for j in range(rows + 1):
    t = j / rows
    y = -HH + 2 * HH * t
    r = R0 * math.sqrt(max(0.0, 1 - (y / (HH * 1.08)) ** 2))
    # 竹ひごの輪の間で紙がふくらむ（輪のところでくびれる）
    rib = abs(math.sin(t * math.pi * 14))
    r *= 0.965 + 0.035 * rib
    ring = []
    for i in range(segs + 1):
        a = i / segs * math.tau
        ring.append(bm.verts.new(G(math.cos(a) * r, y, math.sin(a) * r)))
    grid.append(ring)
for j in range(rows):
    for i in range(segs):
        f = bm.faces.new((grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]))
        for loop, (u, v) in zip(f.loops, [(i / segs, j / rows), ((i + 1) / segs, j / rows), ((i + 1) / segs, (j + 1) / rows), (i / segs, (j + 1) / rows)]):
            loop[uvl].uv = (u, v)
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
paper = new_obj('lantern_paper', bm, M['paper'])
smooth_shade(paper, 80)
caps = []
for y, h in ((HH - 0.01, 0.06), (-HH + 0.01, 0.06)):
    cb = bmesh.new()
    bmesh.ops.create_cone(cb, cap_ends=True, segments=24, radius1=0.105, radius2=0.105, depth=h)
    for v in cb.verts:
        x, yy, z = v.co
        v.co = G(x, y + z, yy)
    caps.append(new_obj('cap', cb))
bpy.ops.object.select_all(action='DESELECT')
for o in caps:
    o.select_set(True)
bpy.context.view_layer.objects.active = caps[0]
bpy.ops.object.join()
cp = bpy.context.view_layer.objects.active
cp.name = 'lantern_cap'
cp.data.materials.clear(); cp.data.materials.append(M['cap'])
bevel(cp, 0.01, segments=2)

# ================================================================ 自動販売機の外装
VW, VH, VD = 1.0, 1.83, 0.7
shell = new_obj('vm_shell', box_bm(0, VH / 2 + 0.06, 0, VW, VH, VD), M['vm'])
# 前面は、絵の板をはめ込むために 2cm へこませる（まわりに縁が残る）
boolean(shell, cutter_box('face', 0, VH / 2 + 0.06, -VD / 2, VW - 0.06, VH - 0.1, 0.04))
# 上のひさし
lip = new_obj('lip', box_bm(0, VH + 0.07, -0.02, VW + 0.03, 0.05, VD + 0.06))
boolean(shell, lip, 'UNION')
# 側面の継ぎ目と、うしろの通気口
for sx in (-1, 1):
    for y in (0.6, 1.25):
        boolean(shell, cutter_box('seam', sx * VW / 2, y, 0, 0.01, 0.012, VD - 0.08))
for k in range(8):
    boolean(shell, cutter_box('vent', 0, 0.25 + k * 0.04, VD / 2, 0.6, 0.012, 0.02))
# 台座
plinth = new_obj('plinth', box_bm(0, 0.03, 0, VW - 0.04, 0.06, VD - 0.04))
boolean(shell, plinth, 'UNION')
bevel(shell, 0.025, segments=3)
smooth_shade(shell, 40)

# ================================================================ 行き交う人（黒いシルエット用の部品）
# 楕円の断面を重ねてつなぐ。sections: [(y, 幅の半分, 奥行きの半分, 中心のずれz)]。原点は各部品の付け根（関節）
def loft(name, sections, segs=20, cap=True):
    bm = bmesh.new()
    rings = []
    for (y, rx, rz, oz) in sections:
        ring = []
        for i in range(segs):
            a = i / segs * math.tau
            ring.append(bm.verts.new(G(math.cos(a) * rx, y, oz + math.sin(a) * rz)))
        rings.append(ring)
    for j in range(len(rings) - 1):
        for i in range(segs):
            bm.faces.new((rings[j][i], rings[j][(i + 1) % segs], rings[j + 1][(i + 1) % segs], rings[j + 1][i]))
    if cap:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    o = new_obj(name, bm, mat('Person', (0.05, 0.05, 0.06, 1), 0.75))
    m = o.modifiers.new('sub', 'SUBSURF'); m.levels = 1
    apply_mods(o)
    smooth_shade(o, 80)
    return o

# 胴（上着）：腰 0.85m から肩 1.5m。胸は少し前、背中は丸く
loft('person_torso', [
    (0.84, 0.15, 0.1, 0.0), (0.92, 0.165, 0.11, 0.0), (1.05, 0.16, 0.105, 0.005), (1.2, 0.175, 0.115, 0.012),
    (1.33, 0.19, 0.12, 0.01), (1.43, 0.2, 0.11, 0.0), (1.5, 0.15, 0.085, -0.005), (1.54, 0.07, 0.06, 0.0),
])
# 丈の長いコート：裾が広がって膝まで
loft('person_coat', [
    (0.5, 0.2, 0.15, -0.01), (0.65, 0.19, 0.135, 0.0), (0.84, 0.17, 0.115, 0.0), (1.05, 0.165, 0.11, 0.005), (1.2, 0.178, 0.118, 0.012),
    (1.33, 0.192, 0.122, 0.01), (1.43, 0.202, 0.112, 0.0), (1.5, 0.15, 0.085, -0.005), (1.54, 0.07, 0.06, 0.0),
])
# 首と頭（あご・後頭部のふくらみ）
loft('person_head', [
    (1.52, 0.05, 0.05, 0.0), (1.58, 0.048, 0.05, 0.005), (1.61, 0.07, 0.08, 0.01), (1.64, 0.085, 0.1, 0.0),
    (1.69, 0.09, 0.105, -0.005), (1.74, 0.088, 0.1, -0.008), (1.78, 0.07, 0.08, -0.01), (1.8, 0.03, 0.035, -0.01),
], segs=18)
# 髪（後ろでまとめた長い髪）
loft('person_hair', [
    (1.81, 0.03, 0.04, -0.02), (1.78, 0.098, 0.11, -0.012), (1.7, 0.1, 0.115, -0.02), (1.6, 0.095, 0.08, -0.06),
    (1.48, 0.08, 0.05, -0.075), (1.4, 0.05, 0.03, -0.075),
], segs=18)
# 脚：もも（腰から下へ 0.44m）、すね（ひざから下へ 0.44m）、靴
loft('person_thigh', [(0.02, 0.07, 0.075, 0.0), (-0.1, 0.075, 0.08, 0.008), (-0.3, 0.06, 0.065, 0.0), (-0.44, 0.05, 0.055, 0.0)], segs=14)
loft('person_shin', [(0.0, 0.05, 0.055, 0.0), (-0.12, 0.052, 0.06, -0.008), (-0.34, 0.038, 0.04, 0.0), (-0.44, 0.034, 0.036, 0.0)], segs=14)
loft('person_shoe', [(-0.42, 0.038, 0.05, 0.0), (-0.46, 0.045, 0.1, 0.04), (-0.49, 0.044, 0.13, 0.05)], segs=14)
# 腕：上腕（肩から 0.31m）、前腕（ひじから 0.27m）、手
loft('person_upperarm', [(0.03, 0.06, 0.06, 0.0), (-0.08, 0.052, 0.055, 0.0), (-0.31, 0.04, 0.042, 0.0)], segs=12)
loft('person_forearm', [(0.0, 0.04, 0.042, 0.0), (-0.1, 0.042, 0.04, 0.0), (-0.26, 0.03, 0.028, 0.0)], segs=12)
loft('person_hand', [(-0.25, 0.026, 0.03, 0.0), (-0.3, 0.032, 0.045, 0.01), (-0.36, 0.022, 0.035, 0.015)], segs=10)

# ================================================================ 曲線を管にする共通部
def tube(name, pts, r, material, closed=False):
    cu = bpy.data.curves.new(name, 'CURVE')
    cu.dimensions = '3D'
    cu.bevel_depth = r
    cu.bevel_resolution = 3
    cu.use_fill_caps = True
    sp = cu.splines.new('POLY')
    sp.points.add(len(pts) - 1)
    for p, c in zip(sp.points, pts):
        v = G(*c)
        p.co = (v.x, v.y, v.z, 1)
    sp.use_cyclic_u = closed
    o = bpy.data.objects.new(name, cu)
    scene.collection.objects.link(o)
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.select_all(action='DESELECT')
    o.select_set(True)
    bpy.ops.object.convert(target='MESH')
    o = bpy.context.view_layer.objects.active
    o.data.materials.clear(); o.data.materials.append(material)
    smooth_shade(o, 50)
    return o


def join(name, objs, material=None):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = name
    if material:
        o.data.materials.clear(); o.data.materials.append(material)
    return o


def arc(cx, cy, r, a0, a1, n, z=0.0):
    return [(z, cy + math.sin(a0 + (a1 - a0) * t / n) * r, cx + math.cos(a0 + (a1 - a0) * t / n) * r) for t in range(n + 1)]


# ================================================================ ベンチ：鋳物の脇枠（曲がった背もたれ）と、角の丸い板
iron = mat('BenchIron', (0.2, 0.16, 0.12, 1), 0.7, 0.4)
wood = mat('BenchWood', (0.45, 0.33, 0.22, 1), 0.85)
frames = []
for sx in (-0.62, 0.62):
    # 前脚 → 座面の前 → 座面のうしろ → 背もたれ（ゆるく反って上へ）。うしろ脚は座面のうしろから床へ
    seat = [(sx, 0.0, -0.17), (sx, 0.2, -0.18), (sx, 0.39, -0.2), (sx, 0.4, -0.05), (sx, 0.39, 0.15)]
    back = [(sx, 0.39, 0.15), (sx, 0.5, 0.19), (sx, 0.65, 0.22), (sx, 0.8, 0.25), (sx, 0.88, 0.28)]
    leg = [(sx, 0.39, 0.15), (sx, 0.2, 0.19), (sx, 0.0, 0.21)]
    for k, pts in enumerate((seat, back, leg)):
        frames.append(tube('bf', pts, 0.018, iron))
    # 脚の先の小さな足
    for z in (-0.17, 0.21):
        frames.append(new_obj('foot', box_bm(sx, 0.008, z, 0.06, 0.016, 0.07), iron))
join('bench_iron', frames, iron)
slats = []
for i in range(3):
    o = new_obj('slat', box_bm(0, 0.415, -0.15 + i * 0.12, 1.55, 0.028, 0.1), wood)
    bevel(o, 0.008, segments=2); slats.append(o)
for y, z in ((0.58, 0.205), (0.72, 0.235)):
    bm = box_bm(0, y, z, 1.55, 0.1, 0.024)
    # 背もたれの板は脇枠に合わせてうしろへ傾ける（板の中心のまわりで回す）
    c = G(0, y, z)
    bmesh.ops.rotate(bm, verts=bm.verts, cent=c, matrix=Matrix.Rotation(math.radians(-14), 3, 'X'))
    o = new_obj('slat', bm, wood)
    bevel(o, 0.008, segments=2)
    slats.append(o)
join('bench_wood', slats, wood)

# ================================================================ バス停の標識の重し：回し引きのコンクリートとゴムの縁
prof = [(0.0, 0.0), (0.27, 0.0), (0.275, 0.02), (0.27, 0.05), (0.25, 0.12), (0.22, 0.15), (0.06, 0.17), (0.04, 0.2), (0.0, 0.2)]
bm = bmesh.new()
segs = 40
rings = []
for (r, y) in prof:
    rings.append([bm.verts.new(G(math.cos(i / segs * math.tau) * r, y, math.sin(i / segs * math.tau) * r)) for i in range(segs)])
for j in range(len(rings) - 1):
    for i in range(segs):
        bm.faces.new((rings[j][i], rings[j][(i + 1) % segs], rings[j + 1][(i + 1) % segs], rings[j + 1][i]))
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
base = new_obj('sign_base', bm, mat('Concrete', (0.55, 0.53, 0.5, 1), 0.9))
smooth_shade(base, 30)
rub = bmesh.new()
bmesh.ops.create_cone(rub, cap_ends=True, segments=40, radius1=0.285, radius2=0.285, depth=0.035)
for v in rub.verts:
    x, y, z = v.co
    v.co = G(x, 0.0175 + z, y)
new_obj('sign_rubber', rub, mat('Rubber', (0.04, 0.04, 0.04, 1), 0.8))

# ================================================================ エアコンの室外機（夜の街の壁）：前面のファンの格子と横のフィン
ac = mat('AcUnit', (0.72, 0.7, 0.64, 1), 0.6)
grill = mat('AcGrill', (0.1, 0.1, 0.1, 1), 0.5, 0.3)
unit = new_obj('ac_unit', box_bm(0, 0.3, 0, 0.8, 0.6, 0.28), ac)
boolean(unit, cutter_cyl('fanhole', -0.1, 0.3, -0.14, 0.22, 0.06))
bevel(unit, 0.012, segments=2)
rings = []
for r in (0.07, 0.13, 0.19, 0.215):
    rings.append(tube('gr', [(-0.1 + math.cos(k / 32 * math.tau) * r, 0.3 + math.sin(k / 32 * math.tau) * r, -0.13) for k in range(32)], 0.005, grill, closed=True))
for k in range(4):
    a = k / 4 * math.pi
    rings.append(new_obj('bar', box_bm(-0.1, 0.3, -0.13, 0.44 * abs(math.cos(a)) + 0.008, 0.44 * abs(math.sin(a)) + 0.008, 0.008)))
for k in range(9):
    rings.append(new_obj('fin', box_bm(0.4, 0.06 + k * 0.06, 0, 0.012, 0.012, 0.26)))
# ファンの羽根：格子の奥の丸い羽根車（3枚羽根）
for k in range(3):
    fb = box_bm(-0.1, 0.3, -0.08, 0.34, 0.1, 0.008)
    bmesh.ops.rotate(fb, verts=fb.verts, cent=G(-0.1, 0.3, -0.08), matrix=Matrix.Rotation(k / 3 * math.pi, 3, 'Y'))
    rings.append(new_obj('blade', fb))
hb = bmesh.new()
bmesh.ops.create_cone(hb, cap_ends=True, segments=16, radius1=0.05, radius2=0.04, depth=0.04)
for v in hb.verts:
    x, y, z = v.co
    v.co = G(-0.1 + x, 0.3 + y, -0.09 + z)
rings.append(new_obj('hub', hb))
join('ac_grill', rings, grill)

# ================================================================ 自転車（ママチャリ）：車輪、フレーム、かご、サドル、ハンドル
bike = mat('Bike', (0.15, 0.16, 0.18, 1), 0.4, 0.6)
parts = []
for x in (-0.52, 0.52):
    parts.append(tube('tire', [(x + math.cos(k / 40 * math.tau) * 0.32, 0.33 + math.sin(k / 40 * math.tau) * 0.32, 0) for k in range(40)], 0.022, bike, closed=True))
    for k in range(12):
        a = k / 12 * math.tau
        parts.append(tube('spoke', [(x, 0.33, 0), (x + math.cos(a) * 0.31, 0.33 + math.sin(a) * 0.31, 0)], 0.003, bike))
# フレーム（低いまたぎのママチャリ）
parts.append(tube('frame', [(-0.52, 0.33, 0), (-0.42, 0.75, 0), (-0.3, 0.42, 0), (0.0, 0.3, 0), (0.14, 0.62, 0)], 0.018, bike))
parts.append(tube('stay', [(0.0, 0.3, 0), (0.52, 0.33, 0), (0.14, 0.62, 0)], 0.012, bike))
parts.append(tube('fork', [(-0.52, 0.33, 0), (-0.45, 0.85, 0), (-0.43, 0.95, 0)], 0.014, bike))
parts.append(tube('bar', [(-0.33, 0.98, -0.28), (-0.43, 0.95, -0.2), (-0.43, 0.95, 0.2), (-0.33, 0.98, 0.28)], 0.012, bike))
parts.append(tube('post', [(0.14, 0.62, 0), (0.17, 0.82, 0)], 0.013, bike))
parts.append(new_obj('saddle', box_bm(0.19, 0.85, 0, 0.26, 0.06, 0.16), bike))
# 前かご（底と4枚の側面の薄い板。中は空いている）
for (cx, cy, cz, sx, sy, sz) in ((-0.62, 0.75, 0, 0.3, 0.01, 0.36), (-0.77, 0.86, 0, 0.01, 0.23, 0.36), (-0.47, 0.86, 0, 0.01, 0.23, 0.36),
                                  (-0.62, 0.86, -0.18, 0.3, 0.23, 0.01), (-0.62, 0.86, 0.18, 0.3, 0.23, 0.01)):
    parts.append(new_obj('basket', box_bm(cx, cy, cz, sx, sy, sz), bike))
# 泥よけ
parts.append(tube('guard', [(0.52 + math.cos(a) * 0.37, 0.33 + math.sin(a) * 0.37, 0) for a in (0.2, 0.7, 1.2, 1.7, 2.2, 2.6)], 0.02, bike))
b = join('bike', parts, bike)
smooth_shade(b, 40)

# ================================================================ 電柱：先細りのコンクリート、足場ボルト、腕金と碍子、変圧器、街灯の腕
# 原点は根元。腕金はゲームの z 方向（通りを横切る向き）、街灯の腕は -z（通りの中央）へ
PH = 10.0
bm = bmesh.new()
bmesh.ops.create_cone(bm, cap_ends=True, segments=20, radius1=0.17, radius2=0.12, depth=PH)
for v in bm.verts:
    x, y, z = v.co
    v.co = G(x, PH / 2 + z, y)
pole = new_obj('pole_concrete', bm, mat('PoleConcrete', (0.5, 0.5, 0.49, 1), 0.85))
smooth_shade(pole, 40)
steel = mat('PoleSteel', (0.18, 0.18, 0.19, 1), 0.6, 0.5)
sp = []
# 足場ボルト（2.4m から、左右交互に）
for k in range(14):
    y = 2.4 + k * 0.42
    a = (k % 2) * math.pi + math.pi / 2
    r = 0.17 - 0.05 * y / PH
    sp.append(tube('bolt', [(math.cos(a) * r, y, math.sin(a) * r), (math.cos(a) * (r + 0.2), y, math.sin(a) * (r + 0.2))], 0.012, steel))
# 腕金（2本）と、その支え
for y in (9.3, 8.6):
    sp.append(new_obj('arm', box_bm(0, y, 0, 0.07, 0.07, 1.9), steel))
    for sz in (-1, 1):
        sp.append(tube('brace', [(0, y - 0.45, 0), (0, y - 0.03, sz * 0.6)], 0.012, steel))
# 変圧器の台
sp.append(new_obj('tbrk', box_bm(0.3, 7.15, 0, 0.5, 0.06, 0.12), steel))
# 街灯の腕：電柱から通りの中央へ、ゆるく弧を描いて
sp.append(tube('larm', [(0, 6.1, 0), (0, 6.35, -0.4), (0, 6.5, -0.9), (0, 6.52, -1.35)], 0.03, steel))
join('pole_steel', sp, steel)
smooth_shade(bpy.data.objects['pole_steel'], 40)
# 碍子（白い陶器を3段重ね）
ins = []
for y in (9.3, 8.6):
    for z in (-0.75, 0.0, 0.75):
        for k in range(3):
            cb = bmesh.new()
            bmesh.ops.create_cone(cb, cap_ends=True, segments=14, radius1=0.055, radius2=0.035, depth=0.045)
            for v in cb.verts:
                x, yy, zz = v.co
                v.co = G(x, y + 0.06 + k * 0.045 + zz, z + yy)
            ins.append(new_obj('ins', cb))
join('pole_insulator', ins, mat('Porcelain', (0.85, 0.85, 0.82, 1), 0.2))
smooth_shade(bpy.data.objects['pole_insulator'], 50)
# 変圧器：円筒に放熱のひだ
tb = bmesh.new()
bmesh.ops.create_cone(tb, cap_ends=True, segments=28, radius1=0.24, radius2=0.24, depth=0.8)
for v in tb.verts:
    x, y, z = v.co
    v.co = G(0.36 + x, 7.6 + z, y)
tr = new_obj('pole_transformer', tb, mat('Transformer', (0.45, 0.47, 0.48, 1), 0.5, 0.3))
for k in range(10):
    a = k / 10 * math.tau
    fin = new_obj('fin', box_bm(0.36 + math.cos(a) * 0.26, 7.55, math.sin(a) * 0.26, 0.03, 0.6, 0.03))
    boolean(tr, fin, 'UNION')
lid = new_obj('lid', box_bm(0.36, 8.02, 0, 0.36, 0.05, 0.36))
boolean(tr, lid, 'UNION')
smooth_shade(tr, 40)
# 街灯の頭（下に光る面）
lh = new_obj('pole_lamp', box_bm(0, 6.48, -1.45, 0.16, 0.08, 0.36), mat('StreetLamp', (0.9, 0.9, 0.85, 1), 0.3))
bevel(lh, 0.02, segments=2)

# ================================================================ バス停の待合小屋：木の柱と梁、片流れの屋根、トタンの壁（前は開いている）、中のベンチ
# 原点は床の前の中央。幅 2.6、奥行 1.6（+z が奥）、前の高さ 2.35、奥の高さ 2.05
woodS = mat('ShelterWood', (0.36, 0.26, 0.17, 1), 0.85)
tin = mat('ShelterTin', (0.42, 0.45, 0.47, 1), 0.55, 0.6)
roofM = mat('ShelterRoof', (0.3, 0.27, 0.24, 1), 0.7, 0.3)
SW, SD, HF, HB = 2.6, 1.6, 2.35, 2.05
fr = []
for x in (-SW / 2 + 0.06, SW / 2 - 0.06, -0.15):
    for z, h in ((0.06, HF), (SD - 0.06, HB)):
        if x == -0.15 and z < 0.5:
            continue
        fr.append(new_obj('post', box_bm(x, h / 2, z, 0.1, h, 0.1), woodS))
# 梁（前・後・左右）と、壁の中段の横木、筋かい
fr.append(new_obj('beam', box_bm(0, HF - 0.05, 0.06, SW, 0.1, 0.12), woodS))
fr.append(new_obj('beam', box_bm(0, HB - 0.05, SD - 0.06, SW, 0.1, 0.12), woodS))
for x in (-SW / 2 + 0.06, SW / 2 - 0.06):
    bm = box_bm(x, (HF + HB) / 2 - 0.05, SD / 2, 0.1, 0.1, SD)
    bmesh.ops.rotate(bm, verts=bm.verts, cent=G(x, (HF + HB) / 2 - 0.05, SD / 2), matrix=Matrix.Rotation(math.atan2(HF - HB, SD), 3, 'X'))
    fr.append(new_obj('rafter', bm, woodS))
    fr.append(new_obj('rail', box_bm(x, 1.05, SD / 2, 0.08, 0.08, SD), woodS))
    fr.append(tube('brace', [(x, 0.15, 0.1), (x, 1.0, SD - 0.12)], 0.035, woodS))
fr.append(tube('brace', [(-0.25, 0.15, SD - 0.06), (-SW / 2 + 0.1, 1.0, SD - 0.06)], 0.035, woodS))
# 中のベンチ（奥の壁ぎわ）
fr.append(new_obj('sbench', box_bm(0, 0.42, SD - 0.32, SW - 0.3, 0.04, 0.34), woodS))
for x in (-SW / 2 + 0.3, SW / 2 - 0.3):
    fr.append(new_obj('sleg', box_bm(x, 0.2, SD - 0.32, 0.06, 0.4, 0.3), woodS))
join('shelter_wood', fr, woodS)
smooth_shade(bpy.data.objects['shelter_wood'], 30)
# 屋根：片流れの板（少し張り出す）
rb = box_bm(0, (HF + HB) / 2 + 0.04, SD / 2 - 0.05, SW + 0.36, 0.05, SD + 0.5)
bmesh.ops.rotate(rb, verts=rb.verts, cent=G(0, (HF + HB) / 2 + 0.04, SD / 2), matrix=Matrix.Rotation(math.atan2(HF - HB, SD), 3, 'X'))
new_obj('shelter_roof', rb, roofM)
# トタンの壁：波板（細かい波の断面を押し出す）。奥と左右、右は小窓の分を空ける
def corrugated(name, x0, x1, y0, y1, z, axis='x', waves=None):
    bm = bmesh.new()
    n = waves or int(abs(x1 - x0) / 0.038)
    top, bot = [], []
    for i in range(n * 2 + 1):
        t = i / (n * 2)
        u = x0 + (x1 - x0) * t
        d = 0.012 * math.sin(t * n * math.tau)
        if axis == 'x':
            pb, pt = G(u, y0, z + d), G(u, y1, z + d)
        else:
            pb, pt = G(z + d, y0, u), G(z + d, y1, u)
        bot.append(bm.verts.new(pb)); top.append(bm.verts.new(pt))
    for i in range(len(top) - 1):
        bm.faces.new((bot[i], bot[i + 1], top[i + 1], top[i]))
    o = new_obj(name, bm, tin)
    o.modifiers.new('sol', 'SOLIDIFY').thickness = 0.004
    apply_mods(o)
    return o
walls = [corrugated('w1', -SW / 2 + 0.1, SW / 2 - 0.1, 0.08, HB - 0.1, SD - 0.1)]
walls.append(corrugated('w2', 0.15, SD - 0.12, 0.08, HB - 0.08, -SW / 2 + 0.11, axis='z'))
# 右の壁は小窓（中段から上を空ける）
walls.append(corrugated('w3', 0.15, SD - 0.12, 0.08, 1.0, SW / 2 - 0.11, axis='z'))
walls.append(corrugated('w4', 0.15, 0.6, 1.0, HF - 0.12, SW / 2 - 0.11, axis='z'))
join('shelter_tin', walls, tin)

# ================================================================ 杉：まっすぐな幹と、垂れた枝葉の層を重ねた細長い円すいの樹冠
# 原点は根元。高さ 1（ゲーム側で 18〜30m に拡大）
bm = bmesh.new()
bmesh.ops.create_cone(bm, cap_ends=True, segments=10, radius1=0.018, radius2=0.004, depth=1.0)
for v in bm.verts:
    x, y, z = v.co
    v.co = G(x, 0.5 + z, y)
new_obj('cedar_trunk', bm, mat('CedarBark', (0.3, 0.2, 0.14, 1), 0.9))
layers = []
random.seed(7)
for k in range(16):
    t = k / 15
    y = 0.28 + t * 0.72
    r = 0.11 * (1 - t) ** 0.85 + 0.012
    cb = bmesh.new()
    bmesh.ops.create_cone(cb, cap_ends=True, segments=9, radius1=r, radius2=r * 0.15, depth=0.09 + 0.04 * (1 - t))
    for v in cb.verts:
        x, yy, z = v.co
        # 枝先が垂れて、ふちがぎざぎざ
        j = 1 + 0.25 * math.sin(math.atan2(yy, x) * 5 + k * 1.7)
        v.co = G(x * j + random.uniform(-0.006, 0.006), y + z * 0.5 - (0.02 if (x * x + yy * yy) > r * r * 0.5 else 0), yy * j)
    layers.append(new_obj('cl', cb))
join('cedar_crown', layers, mat('CedarLeaf', (0.1, 0.16, 0.08, 1), 0.9))
smooth_shade(bpy.data.objects['cedar_crown'], 50)

# ================================================================ 空き缶入れ：白い樹脂の箱と、丸い投入口のふた
bb = box_bm(0, 0.33, 0, 0.36, 0.66, 0.3)
binO = new_obj('bin_white', bb, mat('BinWhite', (0.85, 0.85, 0.82, 1), 0.5))
bevel(binO, 0.04, segments=4)
lid = bmesh.new()
bmesh.ops.create_uvsphere(lid, u_segments=20, v_segments=10, radius=0.17)
for v in lid.verts:
    x, y, z = v.co
    v.co = G(x * 1.02, 0.66 + max(0.0, z) * 0.5, y * 0.85)
lo = new_obj('lid', lid)
boolean(lo, cutter_cyl('hole', 0, 0.72, -0.13, 0.055, 0.2))
join('bin_lid', [lo], mat('BinLid', (0.8, 0.8, 0.78, 1), 0.45))

# ================================================================ 書き出し
for o in scene.objects:
    o.select_set(True)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_selection=True, export_yup=True,
                          export_materials='PLACEHOLDER', export_texcoords=True, export_normals=True)
print('exported', OUT, os.path.getsize(OUT) // 1024, 'KB')
for o in scene.objects:
    print('OBJ', o.name, len(o.data.polygons))

if PREVIEW:
    os.makedirs(PREVIEW, exist_ok=True)
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    scene.collection.objects.link(cam)
    scene.camera = cam
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy = 4
    sun.rotation_euler = (0.8, 0.2, 0.6)
    scene.collection.objects.link(sun)
    scene.render.engine = 'BLENDER_EEVEE_NEXT' if 'BLENDER_EEVEE_NEXT' in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items] else 'BLENDER_EEVEE'
    scene.render.resolution_x, scene.render.resolution_y = 960, 540
    world = bpy.data.worlds.new('w'); scene.world = world
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.5, 0.55, 0.6, 1)
    for name, pos, look in [('bus', G(-9, 3.0, 7), G(0, 1.3, 0)), ('bus_side', G(2, 1.2, 6), G(0, 1.4, 0))]:
        cam.location = pos
        d = look - pos
        cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
        scene.render.filepath = os.path.join(PREVIEW, name + '.png')
        bpy.ops.render.render(write_still=True)
