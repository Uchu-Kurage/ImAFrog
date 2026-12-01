# カエルのモデルを Blender で生成して glb に書き出す
#   blender -b --python tools/build_frog.py -- public/models/frog.glb [preview_dir]
#
# 座標はゲーム側と同じ「ゲーム座標」(x, y=上, z=前, 単位 m, 原点=当たり判定の球の中心, 地面 y=-0.088) で設計し、
# Blender 座標 (x, -z, y) に変換して作る。ボーンの自動ウェイトが小さすぎる物体で失敗するため 10 倍で作って最後に縮める。
import bpy
import math
import sys
import os
from mathutils import Vector, Quaternion, noise
from mathutils.bvhtree import BVHTree

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = os.path.abspath(argv[0] if argv else 'frog.glb')
PREVIEW = os.path.abspath(argv[1]) if len(argv) > 1 else None

K = 10.0
MB = 0.575  # メタボール：半径1・硬さ2 の要素は半径 0.575 の面になる（実測）


def G(x, y, z):
    return Vector((x * K, -z * K, y * K))


def V(x, y, z):
    return Vector((x, y, z))


def to_game(v):
    return V(v.x / K, v.z / K, -v.y / K)


bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


# ---------------------------------------------------------------- 骨格（ゲームの座り姿勢と同じIK）
def ik(a, t, l1, l2, pole):
    d = t - a
    dist = d.length
    dirv = d / (dist or 1)
    dist = max(abs(l1 - l2) + 1e-4, min(dist, l1 + l2 - 1e-4))
    end = a + dirv * dist
    x = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist)
    h = math.sqrt(max(0, l1 * l1 - x * x))
    p = (pole - dirv * pole.dot(dirv)).normalized()
    return a + dirv * x + p * h, end


def fan(base, fdir, lens, spread, curl):
    tips = []
    n = len(lens)
    for k, L in enumerate(lens):
        ang = (k - (n - 1) / 2) * spread
        c, s = math.cos(ang), math.sin(ang)
        v = V(fdir.x * c + fdir.z * s, fdir.y - curl, -fdir.x * s + fdir.z * c).normalized()
        tips.append(base + v * L)
    return tips


CURL = 0.08
HIND_TOES = [0.02, 0.026, 0.032, 0.028, 0.02]
FRONT_TOES = [0.016, 0.02, 0.02, 0.016]
chains = {}
for side, S in (('L', 1), ('R', -1)):
    A = V(S * 0.03, -0.05, -0.085)
    B = V(S * 0.048, -0.08, -0.1)
    C = V(S * 0.072, -0.088, -0.035)
    knee, ankle = ik(A, B, 0.068, 0.07, V(S * 0.5, 0.3, 1).normalized())
    fdir = (C - ankle).normalized()
    base = ankle + fdir * 0.05
    chains['hind' + side] = dict(hip=A, knee=knee, ankle=ankle, base=base, tips=fan(base, fdir, HIND_TOES, 0.34, CURL))

    A = V(S * 0.034, -0.05, 0.028)
    B = V(S * 0.052, -0.086, 0.07)
    C = B + V(S * 0.6, -0.05, 1)
    elbow, wrist = ik(A, B, 0.036, 0.04, V(S * 0.6, 0.2, -1).normalized())
    fdir = (C - wrist).normalized()
    base = wrist + fdir * 0.012
    chains['front' + side] = dict(sh=A, elbow=elbow, wrist=wrist, base=base, tips=fan(base, fdir, FRONT_TOES, 0.5, CURL))

# ---------------------------------------------------------------- 形（メタボールを溶け合わせる）
mb = bpy.data.metaballs.new('FrogMeta')
mb.resolution = 0.0008 * K
mb.render_resolution = 0.0008 * K
mb.threshold = 0.6
mobj = bpy.data.objects.new('FrogMeta', mb)
scene.collection.objects.link(mobj)


# 下あごは別のメタボール（別名のオブジェクトは溶け合わない）にして、上あごとの合わせ目を口にする
jmb = bpy.data.metaballs.new('Jaw')
jmb.resolution = mb.resolution
jmb.render_resolution = mb.render_resolution
jmb.threshold = mb.threshold
jobj = bpy.data.objects.new('Jaw', jmb)
scene.collection.objects.link(jobj)


def ell(c, semi, pitch=0.0, stiff=2.0, meta=None):
    e = (meta or mb).elements.new(type='ELLIPSOID')
    e.co = G(*c)
    e.radius = K / MB
    e.size_x, e.size_y, e.size_z = semi[0], semi[2], semi[1]
    e.rotation = Quaternion(Vector((1, 0, 0)), -pitch)
    e.stiffness = stiff


def cap(a, b, r, stiff=2.0):
    a3, b3 = G(*a), G(*b)
    d = b3 - a3
    e = mb.elements.new(type='CAPSULE')
    e.co = (a3 + b3) / 2
    e.size_x = max(1e-4, d.length / 2)
    e.radius = r * K / MB
    e.rotation = Vector((1, 0, 0)).rotation_difference(d.normalized())
    e.stiffness = stiff


def tapered(a, b, r0, r1, n=3):
    for i in range(n):
        t0, t1 = i / n, (i + 1) / n
        cap(a.lerp(b, t0), a.lerp(b, t1), r0 + (r1 - r0) * (t0 + t1) / 2)


# 胴体
ell((0, -0.044, -0.035), (0.046, 0.03, 0.066), pitch=0.08)
ell((0, -0.042, 0.012), (0.044, 0.029, 0.034))
ell((0, -0.048, -0.086), (0.032, 0.025, 0.028))
ell((0, -0.024, -0.068), (0.02, 0.01, 0.026))
# 頭（上あご）と口先
ell((0, -0.03, 0.05), (0.046, 0.021, 0.04))
ell((0, -0.034, 0.083), (0.027, 0.014, 0.019))
# 下あご（口の中は上あごの内側に隠れる）とのど
ell((0, -0.05, 0.052), (0.04, 0.0105, 0.04), meta=jmb)
ell((0, -0.048, 0.082), (0.023, 0.008, 0.017), meta=jmb)
ell((0, -0.055, 0.03), (0.036, 0.011, 0.028), meta=jmb)
for S in (1, -1):
    ell((S * 0.031, -0.014, 0.058), (0.016, 0.015, 0.016), stiff=2.5)  # 目の盛り上がり

for side in ('L', 'R'):
    h = chains['hind' + side]
    tapered(h['hip'], h['knee'], 0.0165, 0.0105)
    tapered(h['knee'], h['ankle'], 0.0095, 0.0062)
    tapered(h['ankle'], h['base'], 0.0058, 0.0042, 2)
    for tip in h['tips']:
        cap(h['base'], tip, 0.0026, stiff=2.5)
        ell(tuple(tip), (0.0048, 0.0032, 0.0048), stiff=3)  # 吸盤
    f = chains['front' + side]
    tapered(f['sh'], f['elbow'], 0.0088, 0.0072, 2)
    tapered(f['elbow'], f['wrist'], 0.0068, 0.0052, 2)
    cap(f['wrist'], f['base'], 0.0048)
    for tip in f['tips']:
        cap(f['base'], tip, 0.0023, stiff=2.5)
        ell(tuple(tip), (0.0042, 0.0028, 0.0042), stiff=3)

# メッシュ化 → 下あごを結合 → 間引き
dg = bpy.context.evaluated_depsgraph_get()
me = bpy.data.meshes.new_from_object(mobj.evaluated_get(dg))
frog = bpy.data.objects.new('Frog', me)
scene.collection.objects.link(frog)
jme = bpy.data.meshes.new_from_object(jobj.evaluated_get(dg))
jaw = bpy.data.objects.new('JawMesh', jme)
scene.collection.objects.link(jaw)
jg = jaw.vertex_groups.new(name='jawpart')
jg.add(list(range(len(jme.vertices))), 1.0, 'REPLACE')
bpy.data.objects.remove(mobj)
bpy.data.objects.remove(jobj)
print('metaball verts', len(me.vertices), 'jaw', len(jme.vertices))
# 口の中の判定用：上あご側・下あご側それぞれの形
BVH_UP = BVHTree.FromPolygons([v.co.copy() for v in me.vertices], [tuple(p.vertices) for p in me.polygons])
BVH_JAW = BVHTree.FromPolygons([v.co.copy() for v in jme.vertices], [tuple(p.vertices) for p in jme.polygons])


def depth_inside(bvh, co):
    # 形の内側なら正の深さ（ゲーム単位）、外側なら負
    loc, nor, _, dist = bvh.find_nearest(co)
    if loc is None:
        return -1.0
    return (dist if (loc - co).dot(nor) > 0 else -dist) / K

bpy.ops.object.select_all(action='DESELECT')
jaw.select_set(True)
frog.select_set(True)
bpy.context.view_layer.objects.active = frog
bpy.ops.object.join()
dec = frog.modifiers.new('dec', 'DECIMATE')
dec.ratio = min(1.0, 22000 / max(1, len(me.polygons)))
bpy.ops.object.modifier_apply(modifier='dec')
sm = frog.modifiers.new('sm', 'SMOOTH')
sm.factor = 0.5
sm.iterations = 2
bpy.ops.object.modifier_apply(modifier='sm')
bpy.ops.object.shade_smooth()
me = frog.data
me.validate(clean_customdata=False)
print('final tris', len(me.polygons))

# ---------------------------------------------------------------- 色（ニホンアマガエル風）
def lin(h):
    c = [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255]
    return Vector([x ** 2.2 for x in c])


GREEN, GREEN_D, GREEN_L = lin(0x67a832), lin(0x4b8524), lin(0x86c04a)
CREAM, BELLY = lin(0xece6cf), lin(0xdcd3b6)
STRIPE, STRIPE_EDGE = lin(0x3e2f1c), lin(0xf0ecd8)
LIMB_UNDER, PAD = lin(0xd2a57c), lin(0xe0bb92)


def seg_dist(p, a, b):
    ab = b - a
    t = max(0.0, min(1.0, (p - a).dot(ab) / max(ab.length_squared, 1e-12)))
    return (p - (a + ab * t)).length, t


limb_segs = []
for side in ('L', 'R'):
    h = chains['hind' + side]
    limb_segs += [(h['hip'], h['knee'], 0.0165), (h['knee'], h['ankle'], 0.0095), (h['ankle'], h['base'], 0.0058)]
    limb_segs += [(h['base'], t, 0.004) for t in h['tips']]
    f = chains['front' + side]
    limb_segs += [(f['sh'], f['elbow'], 0.0088), (f['elbow'], f['wrist'], 0.0068), (f['wrist'], f['base'], 0.005)]
    limb_segs += [(f['base'], t, 0.004) for t in f['tips']]
toe_segs = [s for s in limb_segs if s[2] <= 0.0058]

# 目から脇腹へ伸びる黒い線（側面から見た z, y の折れ線）
STRIPE_LINE = [(0.1, -0.034), (0.07, -0.016), (0.045, -0.022), (0.015, -0.033), (-0.03, -0.042), (-0.075, -0.05)]


def stripe_dist(z, y):
    best = 9.0
    for (z0, y0), (z1, y1) in zip(STRIPE_LINE, STRIPE_LINE[1:]):
        dz, dy = z1 - z0, y1 - y0
        t = max(0.0, min(1.0, ((z - z0) * dz + (y - y0) * dy) / (dz * dz + dy * dy)))
        best = min(best, math.hypot(z - (z0 + dz * t), y - (y0 + dy * t)))
    return best


def smooth(a, b, x):
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


JAWG = frog.vertex_groups['jawpart'].index


def is_jaw(v):
    return any(g.group == JAWG and g.weight > 0.5 for g in v.groups)


MOUTH = lin(0xc9707a)
col = me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
me.calc_loop_triangles()
for v in me.vertices:
    p = to_game(v.co)
    n = Vector((v.normal.x, v.normal.z, -v.normal.y))
    jawv = is_jaw(v)
    # 手足かどうか（手足の骨からの距離）
    limb = 0.0
    for a, b, r in limb_segs:
        d, _ = seg_dist(p, a, b)
        limb = max(limb, smooth(r + 0.008, r + 0.002, d))
    toe = 0.0
    for a, b, r in toe_segs:
        d, _ = seg_dist(p, a, b)
        toe = max(toe, smooth(0.008, 0.003, d))
    mott = noise.noise(Vector((p.x * 160, p.y * 160, p.z * 160)))
    c = GREEN.lerp(GREEN_D, smooth(0.25, 0.7, mott) * 0.45)
    c = c.lerp(GREEN_L, smooth(0.5, 0.95, n.y) * 0.25)
    # お腹とのど
    belly = smooth(-0.15, -0.55, n.y) * (1 - limb)
    c = c.lerp(CREAM if p.z > 0.02 else BELLY, belly)
    # 側面の黒い線と、その上の白い縁
    if abs(n.x) > 0.35 and abs(p.x) > 0.024 and p.z < 0.088 and limb < 0.5:
        sd = stripe_dist(p.z, p.y)
        fade = smooth(-0.09, -0.03, p.z)
        w = 0.0045 + 0.0015 * smooth(0.07, 0.03, p.z)
        c = c.lerp(STRIPE, smooth(w, w * 0.5, sd) * fade * 0.92)
        c = c.lerp(STRIPE_EDGE, smooth(0.0035, 0.0015, abs(sd - w - 0.002)) * fade * 0.5 * (1 if p.y > -0.04 else 0.4))
    # 口の中（閉じていると相手側の内側に隠れる面）はピンク、合わせ目（唇）は少し濃く
    if p.z > 0.0 and p.y < -0.025 and limb < 0.3:
        d = depth_inside(BVH_UP if jawv else BVH_JAW, v.co)
        c = c.lerp(MOUTH, smooth(0.0004, 0.0016, d))
        c = c * (1 - 0.3 * smooth(-0.0022, -0.0004, d) * smooth(0.0008, -0.0004, d))
    # 手足：裏側と指は肌色
    c = c.lerp(LIMB_UNDER, limb * smooth(0.1, -0.5, n.y) * 0.85)
    c = c.lerp(PAD, toe * 0.9)
    col.data[v.index].color = (c.x, c.y, c.z, 1.0)
me.color_attributes.active_color = col

# ---------------------------------------------------------------- UV
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.004)
bpy.ops.object.mode_set(mode='OBJECT')

# ---------------------------------------------------------------- ボーン
arm_data = bpy.data.armatures.new('FrogRig')
arm = bpy.data.objects.new('FrogRig', arm_data)
scene.collection.objects.link(arm)
bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode='EDIT')
eb = arm_data.edit_bones


def bone(name, head, tail, parent=None, connect=False, deform=True):
    b = eb.new(name)
    b.head = G(*head)
    b.tail = G(*tail)
    b.roll = 0
    if parent:
        b.parent = eb[parent]
        b.use_connect = connect
    b.use_deform = deform
    return b


bone('body', (0, -0.07, -0.09), (0, -0.035, 0.02))
bone('head', (0, -0.03, 0.025), (0, -0.03, 0.095), 'body')
bone('jaw', (0, -0.044, 0.018), (0, -0.048, 0.095), 'head')
bone('throat', (0, -0.056, 0.035), (0, -0.056, 0.075), 'jaw')
for side in ('L', 'R'):
    h = chains['hind' + side]
    bone('thigh.' + side, h['hip'], h['knee'], 'body')
    bone('shin.' + side, h['knee'], h['ankle'], 'thigh.' + side, True)
    bone('foot.' + side, h['ankle'], h['base'], 'shin.' + side, True)
    for k, t in enumerate(h['tips']):
        bone(f'toe{k}.{side}', h['base'], t, 'foot.' + side, True)
    f = chains['front' + side]
    bone('uarm.' + side, f['sh'], f['elbow'], 'body')
    bone('farm.' + side, f['elbow'], f['wrist'], 'uarm.' + side, True)
    bone('hand.' + side, f['wrist'], f['base'], 'farm.' + side, True)
    for k, t in enumerate(f['tips']):
        bone(f'fing{k}.{side}', f['base'], t, 'hand.' + side, True)
bpy.ops.object.mode_set(mode='OBJECT')

# 自動ウェイト（ボーンヒート）
bpy.ops.object.select_all(action='DESELECT')
frog.select_set(True)
arm.select_set(True)
bpy.context.view_layer.objects.active = arm
bpy.ops.object.parent_set(type='ARMATURE_AUTO')
# 下あごは jaw（と、のどの鳴き袋は throat）だけで動かす。上側からは jaw/throat を外す
VG = frog.vertex_groups
JAW, THR = VG['jaw'], VG['throat']
TC = V(0, -0.06, 0.035)
for v in frog.data.vertices:
    jawv = is_jaw(v)
    p = to_game(v.co)
    n = Vector((v.normal.x, v.normal.z, -v.normal.y))
    if jawv:
        for g in list(v.groups):
            if g.group != JAWG:
                VG[g.group].remove([v.index])
        tw = smooth(0.034, 0.012, (p - TC).length) * smooth(0.3, -0.4, n.y)
        JAW.add([v.index], 1 - tw, 'REPLACE')
        if tw > 0.001:
            THR.add([v.index], tw, 'REPLACE')
    else:
        # 上側に付いていた jaw/throat の重みは頭へ移す（重みゼロの頂点を作らない）
        moved = sum(g.weight for g in v.groups if g.group in (JAW.index, THR.index))
        for g in (JAW, THR):
            g.remove([v.index])
        if moved > 0:
            VG['head'].add([v.index], moved, 'ADD')
        if not any(g.weight > 0 and VG[g.group].name != 'jawpart' for g in v.groups):
            VG['head' if p.z > 0.0 else 'body'].add([v.index], 1.0, 'REPLACE')
VG.remove(VG['jawpart'])
print('vertex groups', len(VG))

# 実寸へ縮める
arm.scale = (1 / K, 1 / K, 1 / K)  # 子のメッシュも一緒に縮む
bpy.ops.object.select_all(action='SELECT')
bpy.context.view_layer.objects.active = arm
bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)

# ---------------------------------------------------------------- マテリアル（頂点カラー）
mat = bpy.data.materials.new('FrogSkin')
mat.use_nodes = True
nt = mat.node_tree
bsdf = nt.nodes.get('Principled BSDF')
attr = nt.nodes.new('ShaderNodeVertexColor')
attr.layer_name = 'Col'
nt.links.new(attr.outputs['Color'], bsdf.inputs['Base Color'])
bsdf.inputs['Roughness'].default_value = 0.35
frog.data.materials.append(mat)

# ---------------------------------------------------------------- 書き出し
os.makedirs(os.path.dirname(OUT), exist_ok=True)
bpy.ops.object.select_all(action='SELECT')
kw = dict(filepath=OUT, export_format='GLB', use_selection=True, export_skins=True, export_animations=False,
          export_yup=True, export_apply=False, export_normals=True, export_texcoords=True, export_materials='EXPORT')
try:
    bpy.ops.export_scene.gltf(**kw, export_vertex_color='ACTIVE')
except TypeError:
    bpy.ops.export_scene.gltf(**kw, export_colors=True)
print('exported', OUT, os.path.getsize(OUT))

# ---------------------------------------------------------------- 確認用レンダー
if PREVIEW:
    os.makedirs(PREVIEW, exist_ok=True)
    world = bpy.data.worlds.new('w')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.55, 0.6, 0.62, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.8
    scene.world = world
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy = 4
    sun.rotation_euler = (math.radians(50), 0, math.radians(30))
    scene.collection.objects.link(sun)
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 24
    scene.cycles.device = 'CPU'
    scene.render.resolution_x, scene.render.resolution_y = 640, 480
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = 0.3
    scene.collection.objects.link(cam)
    scene.camera = cam
    bpy.context.view_layer.update()
    pts = [frog.matrix_world @ v.co for v in frog.data.vertices]
    target = sum(pts, Vector()) / len(pts)
    print('frog center', target, 'min', Vector([min(p[i] for p in pts) for i in range(3)]), 'max', Vector([max(p[i] for p in pts) for i in range(3)]))
    views = {'side': (1, 0, 0.1), 'front': (0.05, -1, 0.2), 'q34': (0.7, -0.7, 0.45), 'top': (0.001, -0.001, 1)}
    for name, d in views.items():
        cam.location = target + Vector(d).normalized()
        cam.rotation_euler = (target - cam.location).to_track_quat('-Z', 'Y').to_euler()
        scene.render.filepath = os.path.join(PREVIEW, f'frog_{name}.png')
        bpy.ops.render.render(write_still=True)
    print('previews written')
