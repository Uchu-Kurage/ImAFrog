# 蓮・ポトス・キノコのモデルと模様を Blender で生成する
#   blender -b --python tools/build_plants.py -- public/models/plants.glb public/textures/plants [preview_dir]
#
# すべて単位サイズで作り、ゲーム側で縮める。座標はゲーム座標（x, y=上, z）で設計して Blender 座標 (x, -z, y) に変換する。
#   lotus_leaf  : 立ち葉（半径1、お椀形・縁が波打つ）     原点=葉の中心（茎が付く所）
#   lotus_pad   : 浮き葉（半径1、ほぼ平ら）               原点=中心
#   lotus_flower: 開いた花（花びらの長さ≈1）              原点=花の付け根
#   lotus_bud   : つぼみ                                  原点=付け根
#   pothos_leaf : ハート形の葉（長さ1、先端+Y、表+Z）     原点=葉の付け根
#   mushroom_a / mushroom_b : キノコ（高さ≈1）            原点=根元
import bpy
import math
import os
import sys
import numpy as np
from mathutils import Vector, noise

argv = sys.argv[sys.argv.index('--') + 1:]
OUT = os.path.abspath(argv[0])
TEX = os.path.abspath(argv[1])
PREVIEW = os.path.abspath(argv[2]) if len(argv) > 2 else None
os.makedirs(TEX, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
rng = np.random.default_rng(11)


def B(p):
    return (p[0], -p[2], p[1])


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------- メッシュ生成の共通部
def grid_faces(rows, cols, wrap=False):
    f = []
    cw = cols if wrap else cols - 1
    for i in range(rows - 1):
        for j in range(cw):
            a = i * cols + j
            b = i * cols + (j + 1) % cols
            f.append((a, b, b + cols, a + cols))
    return f


def make_mesh(name, verts, faces, uvs=None, colors=None, flip_to=None, mat=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata([B(v) for v in verts], [], faces)
    me.validate()
    if uvs is not None:
        uvl = me.uv_layers.new(name='UVMap')
        for poly in me.polygons:
            for li in poly.loop_indices:
                uvl.data[li].uv = uvs[me.loops[li].vertex_index]
    if colors is not None:
        ca = me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
        for i, c in enumerate(colors):
            ca.data[i].color = (c[0] ** 2.2, c[1] ** 2.2, c[2] ** 2.2, 1.0)
    me.update()
    # 面の向きを、指定した向き（ゲーム座標）にそろえる
    if flip_to is not None:
        want = Vector(B(flip_to))
        s = sum((p.normal.dot(want) * p.area for p in me.polygons))
        if s < 0:
            for p in me.polygons:
                p.flip()
            me.update()
    for p in me.polygons:
        p.use_smooth = True
    ob = bpy.data.objects.new(name, me)
    scene.collection.objects.link(ob)
    if mat:
        me.materials.append(mat)
    return ob


def material(name, image=None, vcol=False, rough=0.5):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    bsdf.inputs['Roughness'].default_value = rough
    if image is not None:
        t = nt.nodes.new('ShaderNodeTexImage')
        t.image = image
        nt.links.new(t.outputs['Color'], bsdf.inputs['Base Color'])
    elif vcol:
        a = nt.nodes.new('ShaderNodeVertexColor')
        a.layer_name = 'Col'
        nt.links.new(a.outputs['Color'], bsdf.inputs['Base Color'])
    return m


def save_image(name, arr, fmt='JPEG'):
    """arr: (H, W, 3|4) の sRGB 値（0..1）。行0が画像の下端（Blender の UV v=0）"""
    H, W = arr.shape[:2]
    if arr.shape[2] == 3:
        arr = np.concatenate([arr, np.ones((H, W, 1))], axis=2)
    img = bpy.data.images.new(name, W, H, alpha=True)
    img.pixels.foreach_set(np.clip(arr, 0, 1).astype(np.float32).ravel())
    ext = 'jpg' if fmt == 'JPEG' else 'png'
    img.filepath_raw = os.path.join(TEX, f'{name}.{ext}')
    img.file_format = fmt
    if fmt == 'JPEG':
        scene.render.image_settings.quality = 88
    img.save()
    return img


def normal_from_height(h, strength):
    gy, gx = np.gradient(h)
    n = np.stack([-gx * strength, -gy * strength, np.ones_like(h)], axis=2)
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    return n * 0.5 + 0.5


def fbm(shape, scale, octaves=4, seed=0):
    """タイルしない簡易 fBm（値ノイズを拡大して重ねる）"""
    H, W = shape
    out = np.zeros(shape)
    amp, tot = 1.0, 0.0
    r = np.random.default_rng(seed)
    for o in range(octaves):
        n = max(2, int(scale * 2 ** o))
        g = r.random((n + 1, n + 1))
        ys = np.linspace(0, n, H)
        xs = np.linspace(0, n, W)
        y0 = np.floor(ys).astype(int).clip(0, n - 1)
        x0 = np.floor(xs).astype(int).clip(0, n - 1)
        fy = (ys - y0)[:, None]
        fx = (xs - x0)[None, :]
        fy = fy * fy * (3 - 2 * fy)
        fx = fx * fx * (3 - 2 * fx)
        a = g[y0][:, x0]; b = g[y0][:, x0 + 1]; c = g[y0 + 1][:, x0]; d = g[y0 + 1][:, x0 + 1]
        out += amp * (a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + c * (1 - fx) * fy + d * fx * fy)
        tot += amp
        amp *= 0.5
    return out / tot


# ================================================================ 蓮の葉
S = 1024
yy, xx = np.mgrid[0:S, 0:S]
U = (xx + 0.5) / S * 2 - 1   # -1..1（ゲーム x）
V = (yy + 0.5) / S * 2 - 1   # -1..1（ゲーム z）
R = np.hypot(U, V)
TH = np.arctan2(V, U)

NV = 21
spacing = 2 * np.pi / NV
th = TH + 0.04 * np.sin(R * 6)  # 葉脈はわずかに曲がる
k = np.round(th / spacing)
d0 = (th - k * spacing)                      # 主脈からの角度差
# 主脈は r≈0.55 と r≈0.82 で二股に分かれる
f1 = smooth(0.5, 0.75, R) * spacing * 0.22
f2 = smooth(0.78, 0.98, R) * spacing * 0.11
dA = np.minimum(np.abs(np.abs(d0) - f1), np.abs(d0))
dA = np.where(R > 0.55, np.abs(np.abs(d0) - f1), np.abs(d0))
dB = np.where(R > 0.8, np.abs(np.abs(dA) - f2), dA)
arc = dB * np.maximum(R, 0.05)
w = 0.010 * (1.3 - R)
vein = np.exp(-(arc / np.maximum(w, 0.002)) ** 2) * smooth(0.03, 0.08, R)
# 網目の細脈
cells = fbm((S, S), 40, 2, seed=3)
fine = smooth(0.48, 0.5, np.abs(cells - 0.5) * 0 + cells) * 0
net = np.abs(np.sin(U * 120 + 3 * np.sin(V * 40)) * np.sin(V * 120 + 3 * np.sin(U * 40)))
net = smooth(0.92, 1.0, net) * 0.35
mott = fbm((S, S), 6, 4, seed=1)
base_in = np.array([0.50, 0.60, 0.36])
base_out = np.array([0.30, 0.46, 0.26])
col = base_in[None, None] * (1 - smooth(0.05, 0.9, R))[..., None] + base_out[None, None] * smooth(0.05, 0.9, R)[..., None]
col *= (0.88 + 0.24 * mott)[..., None]
col = col * (1 - 0.06 * net[..., None])
veinC = np.array([0.66, 0.74, 0.46])
col = col * (1 - vein[..., None] * 0.75) + veinC * vein[..., None] * 0.75
# 中心の淡い点、縁のわずかな黄変
col = col * (1 - smooth(0.06, 0.0, R)[..., None]) + np.array([0.72, 0.76, 0.52]) * smooth(0.06, 0.0, R)[..., None]
col = col * (1 - 0.35 * smooth(0.93, 1.0, R)[..., None]) + np.array([0.55, 0.52, 0.28]) * 0.35 * smooth(0.93, 1.0, R)[..., None]
save_image('lotus_leaf_color', col)
lotus_h = vein * 0.6 + mott * 0.15
save_image('lotus_leaf_normal', normal_from_height(lotus_h, 9.0))


def lotus_leaf_mesh(name, cup, wave, seed):
    rings, segs = 18, 96
    r_ = np.random.default_rng(seed)
    ph = r_.random(4) * 6.28
    verts, uvs = [], []
    for i in range(rings + 1):
        f = i / rings
        for j in range(segs):
            a = j / segs * 2 * math.pi
            rr = f * (1 + 0.025 * math.sin(a * 5 + ph[0]) * f)
            x, z = math.cos(a) * rr, math.sin(a) * rr
            y = cup * (f ** 1.8) - 0.04 * math.exp(-(f / 0.08) ** 2)
            y += wave * f ** 3 * (math.sin(a * 7 + ph[1]) * 0.7 + math.sin(a * 13 + ph[2]) * 0.3)
            y += 0.006 * math.sin(a * 21) * f  # 葉脈に沿ったわずかなうね
            verts.append((x, y, z))
            uvs.append(((x + 1) / 2, (z + 1) / 2))
    faces = grid_faces(rings + 1, segs, wrap=True)
    # 中心の穴をふさぐ
    verts.append((0, -0.04, 0)); uvs.append((0.5, 0.5))
    c = len(verts) - 1
    faces += [(c, (j + 1) % segs, j) for j in range(segs)]
    return make_mesh(name, verts, faces, uvs, flip_to=(0, 1, 0), mat=MAT_LOTUS)


img_leaf = bpy.data.images.get('lotus_leaf_color')
MAT_LOTUS = material('lotus_leaf', img_leaf, rough=0.45)
lotus_leaf_mesh('lotus_leaf', cup=0.36, wave=0.07, seed=1)
lotus_leaf_mesh('lotus_pad', cup=0.04, wave=0.02, seed=2)

# ================================================================ 蓮の花
PW, PH = 256, 512
py_, px_ = np.mgrid[0:PH, 0:PW]
pu = (px_ + 0.5) / PW * 2 - 1        # -1..1（横）
pv = (py_ + 0.5) / PH                # 0..1（付け根→先）
tipness = smooth(0.15, 1.0, pv) ** 1.3
edge = smooth(0.4, 1.0, np.abs(pu))
pink = np.clip(tipness ** 1.6 * 0.7 + edge * tipness * 0.25, 0, 1) * (0.75 + 0.5 * fbm((PH, PW), 3, 3, seed=6))
white = np.array([0.97, 0.95, 0.93])
pinkC = np.array([0.86, 0.48, 0.62])
pcol = white * (1 - pink[..., None]) + pinkC * pink[..., None]
pcol = pcol * (1 - smooth(0.25, 0.0, pv)[..., None] * 0.25) + np.array([0.85, 0.88, 0.55]) * smooth(0.25, 0.0, pv)[..., None] * 0.25
# 付け根から扇形に広がる細いすじ
fanx = pu / np.maximum(0.15, np.sin(np.clip(pv, 0.02, 1) * 2.2))
streak = (np.cos(fanx * 26) * 0.5 + 0.5) ** 6 * smooth(0.05, 0.4, pv)
pcol = pcol * (1 - 0.08 * streak[..., None] * (0.4 + pink[..., None]))
pcol *= (0.94 + 0.12 * fbm((PH, PW), 8, 3, seed=5))[..., None]
img_petal = save_image('lotus_petal_color', pcol)
MAT_PETAL = material('lotus_petal', img_petal, rough=0.55)


def petal_verts(L, Wd, cup, curl, open_ang, yaw, lift=0.0):
    """花びら1枚：付け根を原点に、外へ open_ang 傾けて yaw 回す"""
    ns, nt = 12, 20
    vs, uv = [], []
    for i in range(nt + 1):
        t = i / nt
        w = Wd * math.sin(math.pi * min(1, t ** 0.75)) ** 0.75 * (1 - 0.25 * t)
        for j in range(ns + 1):
            s = j / ns * 2 - 1
            x = s * w
            yl = t * L
            zl = cup * (1 - s * s) * w + curl * t * t * L  # 舟形のくぼみと、先の内側への反り
            # 外へ開く（x 軸まわり）
            ca, sa = math.cos(open_ang), math.sin(open_ang)
            y = yl * ca - zl * sa
            z = yl * sa + zl * ca
            cy, sy = math.cos(yaw), math.sin(yaw)
            vs.append((x * cy + z * sy, y + lift, -x * sy + z * cy))
            uv.append(((s + 1) / 2, t))
    return vs, uv, ns + 1, nt + 1


def petals_mesh(name, layers):
    verts, uvs, faces = [], [], []
    for (n, L, Wd, open_ang, cup, curl, off) in layers:
        for i in range(n):
            yaw = i / n * 2 * math.pi + off + rng.uniform(-0.08, 0.08)
            vs, uv, cols, rows = petal_verts(L * rng.uniform(0.92, 1.05), Wd, cup, curl, open_ang + rng.uniform(-0.08, 0.08), yaw)
            base = len(verts)
            verts += vs; uvs += uv
            faces += [tuple(base + q for q in f) for f in grid_faces(rows, cols)]
    return verts, uvs, faces


fv, fu, ff = petals_mesh('lotus_flower', [
    (8, 1.0, 0.48, 1.4, 0.5, -0.1, 0.0),
    (8, 0.95, 0.46, 1.05, 0.55, -0.14, 0.39),
    (6, 0.82, 0.42, 0.7, 0.6, -0.18, 0.2),
])
make_mesh('lotus_flower', fv, ff, fu, mat=MAT_PETAL)
bv, bu, bf = petals_mesh('lotus_bud', [(7, 1.0, 0.5, 0.42, 0.7, -0.3, 0.0), (5, 0.9, 0.45, 0.3, 0.7, -0.26, 0.45)])
make_mesh('lotus_bud', bv, bf, bu, mat=MAT_PETAL)

# 花托（蜂の巣状の穴）とおしべ：頂点カラー
MAT_V = material('vcol', vcol=True, rough=0.6)
verts, faces, cols = [], [], []
rings, segs = 14, 48
hole = [(0, 0)] + [(0.11 * math.cos(a), 0.11 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 7)[:-1]] + \
       [(0.19 * math.cos(a), 0.19 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 12)[:-1] + 0.2]
# 側面（下すぼまり）と上面
for i in range(rings + 1):
    f = i / rings
    for j in range(segs):
        a = j / segs * 2 * math.pi
        if f < 0.5:
            t = f / 0.5
            r = 0.06 + 0.2 * t ** 0.7
            y = 0.05 + 0.2 * t
        else:
            t = (f - 0.5) / 0.5
            r = 0.26 * (1 - t)
            y = 0.25 + 0.012 * math.cos(t * math.pi / 2)
        x, z = math.cos(a) * r, math.sin(a) * r
        c = np.array([0.80, 0.76, 0.32]) if f >= 0.5 else np.array([0.62, 0.70, 0.30])
        if f >= 0.5:
            for hx, hz in hole:
                dd = math.hypot(x - hx, z - hz)
                if dd < 0.035:
                    y -= 0.02 * (1 - dd / 0.035)
                    c = c * 0.45 + np.array([0.25, 0.30, 0.10]) * 0.55
        verts.append((x, y, z)); cols.append(c)
faces = grid_faces(rings + 1, segs, wrap=True)
# おしべ：細い糸と葯
for i in range(70):
    a = i / 70 * 2 * math.pi + rng.uniform(-0.03, 0.03)
    r0 = 0.27 + rng.uniform(0, 0.03)
    L = rng.uniform(0.18, 0.26)
    tilt = rng.uniform(0.5, 0.9)
    base = len(verts)
    dx, dz = math.cos(a), math.sin(a)
    tx, tz = -dz * 0.008, dx * 0.008
    p0 = np.array([dx * r0, 0.08, dz * r0])
    p1 = p0 + np.array([dx * math.sin(tilt) * L, math.cos(tilt) * L, dz * math.sin(tilt) * L])
    for p in (p0, p1):
        verts += [(p[0] - tx, p[1], p[2] - tz), (p[0] + tx, p[1], p[2] + tz)]
        cols += [np.array([0.95, 0.80, 0.30])] * 2
    faces.append((base, base + 1, base + 3, base + 2))
    # 葯（先の黄色いふくらみ）
    b2 = len(verts)
    p2 = p1 + np.array([dx * 0.01, 0.05, dz * 0.01])
    verts += [(p1[0] - tx * 2, p1[1], p1[2] - tz * 2), (p1[0] + tx * 2, p1[1], p1[2] + tz * 2),
              (p2[0] - tx * 2, p2[1], p2[2] - tz * 2), (p2[0] + tx * 2, p2[1], p2[2] + tz * 2)]
    cols += [np.array([0.98, 0.78, 0.18])] * 4
    faces.append((b2, b2 + 1, b2 + 3, b2 + 2))
make_mesh('lotus_center', verts, faces, colors=cols, mat=MAT_V)

# ================================================================ ポトスの葉
def vnoise(x, y, seed):
    """任意座標で評価できる値ノイズ（ベクトル化）"""
    def h(ix, iy):
        n = (ix * 374761393 + iy * 668265263 + seed * 1442695041) & 0xffffffff
        n = ((n ^ (n >> 13)) * 1274126177) & 0xffffffff
        return (n & 0xffff) / 65535.0
    ix, iy = np.floor(x).astype(np.int64), np.floor(y).astype(np.int64)
    fx, fy = x - ix, y - iy
    fx, fy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
    return (h(ix, iy) * (1 - fx) * (1 - fy) + h(ix + 1, iy) * fx * (1 - fy) +
            h(ix, iy + 1) * (1 - fx) * fy + h(ix + 1, iy + 1) * fx * fy)


def vfbm(x, y, seed, oct=4):
    t, a, n = 0, 1.0, 0
    for o in range(oct):
        t += a * vnoise(x * 2 ** o, y * 2 ** o, seed + o); n += a; a *= 0.5
    return t / n


TW, TH_ = 512, 768
qy, qx = np.mgrid[0:TH_, 0:TW]
qu = (qx + 0.5) / TW
qv = (qy + 0.5) / TH_                       # 0=付け根側の端, 1=先端
# 輪郭：上下を反転したハート曲線 (x²+y²-1)³ - x²y³ <= 0。先は細くとがらせる
X = (qu - 0.5) * 2.5 * (1 + 0.9 * smooth(0.55, 1.0, qv) ** 1.5)
Y = 1.22 - qv * 2.45
heart = (X * X + Y * Y - 1) ** 3 - X * X * (-Y) ** 3 * -1
alpha = smooth(0.02, -0.02, heart)
ax = np.abs(qu - 0.5) * 2
vpos = qv - 0.1                               # 葉柄の付く所が 0
sfam = vpos - 0.5 * ax ** 1.2                 # 側脈は付け根から先へ弧を描く
lat = (np.cos(sfam / 0.075 * 2 * np.pi) * 0.5 + 0.5) ** 16 * smooth(0.05, 0.15, ax)
mid = np.exp(-((qu - 0.5) / 0.009) ** 2)
# 斑：側脈の向きに引きのばした、不規則な黄色いすじとしみ
nA = vfbm(sfam * 9.0, ax * 2.2, 21)
nB = vfbm(qu * 14, qv * 20, 22)
var = smooth(0.58, 0.72, nA * 0.75 + nB * 0.35) * smooth(0.04, 0.25, ax)
green = np.array([0.10, 0.30, 0.06]); greenL = np.array([0.17, 0.40, 0.08]); yel = np.array([0.86, 0.84, 0.46])
c = green * (1 - qv[..., None] * 0.4) + greenL * (qv[..., None] * 0.4)
c *= (0.9 + 0.2 * vfbm(qu * 30, qv * 45, 23, 3))[..., None]
c = c * (1 - var[..., None]) + yel * var[..., None]
c = c * (1 - lat[..., None] * 0.2) + np.array([0.35, 0.5, 0.2]) * lat[..., None] * 0.2
c = c * (1 - mid[..., None] * 0.55) + np.array([0.70, 0.76, 0.42]) * mid[..., None] * 0.55
img_pothos = save_image('pothos_color', np.concatenate([c, alpha[..., None]], axis=2), 'PNG')
save_image('pothos_normal', normal_from_height(-lat * 0.5 - mid * 0.8 + vfbm(qu * 60, qv * 90, 24, 2) * 0.12, 18.0))
MAT_POTHOS = material('pothos', img_pothos, rough=0.35)

# 葉の板：中央脈で V 字に折れ、先は下へ反る。輪郭は模様のアルファで切り抜く
rows, cols_ = 10, 7
W_ = 1.0 / 2.5 * 2.5 * 0.4  # 横幅（模様の X=±1.25 が ±0.5 に対応）
verts, uvs = [], []
for i in range(rows + 1):
    v = i / rows
    for j in range(cols_):
        u = j / (cols_ - 1)
        x = (u - 0.5) * 1.0 * 0.82
        y = (v - 0.1) * 1.0
        z = abs(x) * 0.3 - max(0.0, y) ** 2 * 0.12 + 0.03 * math.sin(max(0, y) * math.pi) * (1 - (2 * u - 1) ** 2)
        verts.append((x, y, z))
        uvs.append((u, v))
make_mesh('pothos_leaf', verts, grid_faces(rows + 1, cols_), uvs, flip_to=(0, 0, 1), mat=MAT_POTHOS)

# ================================================================ キノコ（ベニテングタケ）
def mushroom(name, cap_r, cap_h, stem_h, stem_r, open_, seed):
    rs = np.random.default_rng(seed)
    verts, faces, cols = [], [], []
    segs = 72
    # 柄：根元のふくらみ（つぼ）と、上の方のつば
    rings = 30
    for i in range(rings + 1):
        t = i / rings
        y = t * stem_h
        r = stem_r * (1 - 0.25 * t) + stem_r * 0.9 * math.exp(-(t / 0.12) ** 2)
        for j in range(segs):
            a = j / segs * 2 * math.pi
            rr = r * (1 + 0.03 * noise.noise(Vector((math.cos(a) * 3, y * 8, math.sin(a) * 3))))
            verts.append((math.cos(a) * rr, y, math.sin(a) * rr))
            fib = 0.92 + 0.08 * math.sin(a * 40 + y * 5)
            cols.append(np.array([0.93, 0.90, 0.82]) * fib * (0.85 if t < 0.15 else 1))
    faces += grid_faces(rings + 1, segs, wrap=True)
    # つば（垂れ下がるスカート）
    base = len(verts)
    ry = stem_h * 0.78
    for i in range(6):
        t = i / 5
        for j in range(segs):
            a = j / segs * 2 * math.pi
            r = stem_r * 0.8 + t * stem_r * 1.3
            y = ry - t * t * stem_h * 0.12 + 0.01 * math.sin(a * 9) * t
            verts.append((math.cos(a) * r, y, math.sin(a) * r))
            cols.append(np.array([0.95, 0.93, 0.86]))
    faces += [tuple(base + q for q in f) for f in grid_faces(6, segs, wrap=True)]
    # かさ（上面）：縁はわずかに内へ巻く
    base = len(verts)
    cr = 34
    top = stem_h * 0.97
    warts = [(rs.uniform(0, 2 * math.pi), rs.uniform(0.15, 0.9), rs.uniform(0.6, 1.3)) for _ in range(70)]
    for i in range(cr + 1):
        f = i / cr
        for j in range(segs):
            a = j / segs * 2 * math.pi
            r = cap_r * math.sin(f * math.pi / 2 * 1.02)
            y = top + cap_h * math.cos(f * math.pi / 2) ** open_ - cap_h * 0.08 * f ** 6
            c = np.array([0.80, 0.10, 0.05]) * (1 - 0.25 * f) + np.array([0.95, 0.45, 0.10]) * (0.25 * f)
            c *= 0.9 + 0.1 * noise.noise(Vector((math.cos(a) * r * 6, y * 6, math.sin(a) * r * 6)))
            # いぼ：白い盛り上がり
            for (wa, wf, ws) in warts:
                da = (a - wa + math.pi) % (2 * math.pi) - math.pi
                dd = math.hypot(da * r, (f - wf) * cap_r * 1.2)
                rad = 0.045 * cap_r * ws
                if dd < rad:
                    k_ = 1 - dd / rad
                    y += cap_h * 0.05 * k_
                    c = c * (1 - min(1, k_ * 2)) + np.array([0.97, 0.95, 0.88]) * min(1, k_ * 2)
            verts.append((math.cos(a) * r, y, math.sin(a) * r))
            cols.append(c)
    faces += [tuple(base + q for q in f) for f in grid_faces(cr + 1, segs, wrap=True)]
    capc = len(verts)
    verts.append((0, top + cap_h * 1.002, 0)); cols.append(np.array([0.72, 0.08, 0.04]))
    faces += [(capc, base + (j + 1) % segs, base + j) for j in range(segs)]
    # ひだ：かさの裏に放射状の薄い板
    rim_y = top + cap_h * math.cos(math.pi / 2 * 1.02) ** open_ if open_ else top
    under_y = top - cap_h * 0.02
    ng = 96
    for g in range(ng):
        a = g / ng * 2 * math.pi
        inner = stem_r * (1.1 if g % 2 == 0 else 2.0)
        dx, dz = math.cos(a), math.sin(a)
        b0 = len(verts)
        for (r, yt, yb) in [(inner, under_y + cap_h * 0.25, under_y + cap_h * 0.18),
                            (cap_r * 0.55, under_y + cap_h * 0.18, under_y + cap_h * 0.02),
                            (cap_r * 0.97, top - cap_h * 0.06, top - cap_h * 0.07)]:
            verts += [(dx * r, yt, dz * r), (dx * r, yb, dz * r)]
            cols += [np.array([0.96, 0.94, 0.86])] * 2
        faces += [(b0, b0 + 2, b0 + 3, b0 + 1), (b0 + 2, b0 + 4, b0 + 5, b0 + 3)]
    # かさの裏面（ひだの上をふさぐ）
    base = len(verts)
    for i in range(10):
        f = i / 9
        for j in range(segs):
            a = j / segs * 2 * math.pi
            r = stem_r + (cap_r * 0.99 - stem_r) * f
            y = under_y + cap_h * 0.27 * (1 - f) ** 0.8 - cap_h * 0.07 * f
            verts.append((math.cos(a) * r, y, math.sin(a) * r))
            cols.append(np.array([0.90, 0.87, 0.78]))
    faces += [tuple(base + q for q in reversed(f)) for f in grid_faces(10, segs, wrap=True)]
    return make_mesh(name, verts, faces, colors=cols, mat=MAT_V)


mushroom('mushroom_a', cap_r=0.62, cap_h=0.26, stem_h=0.82, stem_r=0.11, open_=1.6, seed=1)   # 開いたかさ
mushroom('mushroom_b', cap_r=0.45, cap_h=0.36, stem_h=0.62, stem_r=0.10, open_=0.8, seed=2)   # 若い丸いかさ

# ---------------------------------------------------------------- 書き出し
for o in scene.objects:
    o.select_set(True)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_selection=True, export_yup=True,
                          export_materials='PLACEHOLDER', export_vertex_color='ACTIVE', export_texcoords=True, export_normals=True)
print('exported', OUT, os.path.getsize(OUT) // 1024, 'KB')
for o in scene.objects:
    print('OBJ', o.name, len(o.data.polygons))

# ---------------------------------------------------------------- 確認用レンダー
if PREVIEW:
    os.makedirs(PREVIEW, exist_ok=True)
    world = bpy.data.worlds.new('w'); world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.4, 0.45, 0.42, 1)
    scene.world = world
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy = 4; sun.rotation_euler = (math.radians(45), 0, math.radians(35))
    scene.collection.objects.link(sun)
    scene.render.engine = 'CYCLES'; scene.cycles.samples = 24; scene.cycles.device = 'CPU'
    scene.render.resolution_x, scene.render.resolution_y = 480, 400
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    cam.data.type = 'ORTHO'
    scene.collection.objects.link(cam); scene.camera = cam
    objs = [o for o in scene.objects if o.type == 'MESH']
    for o in objs:
        o.hide_render = True
    groups = {'lotus_leaf': ['lotus_leaf'], 'lotus_flower': ['lotus_flower', 'lotus_center'], 'lotus_bud': ['lotus_bud'],
              'pothos_leaf': ['pothos_leaf'], 'mushroom_a': ['mushroom_a'], 'mushroom_b': ['mushroom_b']}
    for gname, names in groups.items():
        for o in objs:
            o.hide_render = o.name not in names
        sel = [o for o in objs if o.name in names]
        pts = [o.matrix_world @ v.co for o in sel for v in o.data.vertices]
        mn = Vector([min(p[i] for p in pts) for i in range(3)]); mx = Vector([max(p[i] for p in pts) for i in range(3)])
        ctr = (mn + mx) / 2
        cam.data.ortho_scale = max(mx - mn) * 1.3
        d = Vector((0.6, -1.0, 0.75)).normalized()
        cam.location = ctr + d * 5
        cam.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
        scene.render.filepath = os.path.join(PREVIEW, f'{gname}.png')
        bpy.ops.render.render(write_still=True)
