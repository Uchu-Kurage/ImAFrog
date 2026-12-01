# 実物の葉のスキャン（ambientCG: Leaf001, CC0）を小枝に並べて「枝葉の房」の画像をつくる
#   python3 tools/build_leaf_atlas.py <Leaf001_1K-JPG のフォルダ> public/textures/leaf_cluster
# 出力：color.png（RGBA、A=葉の形）と normal.jpg（葉の凹凸を合成した高さから計算）
import math
import os
import random
import sys
from PIL import Image, ImageDraw, ImageFilter, ImageChops

src, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
S = 1024
rnd = random.Random(7)

color = Image.open(os.path.join(src, 'Leaf001_1K-JPG_Color.jpg')).convert('RGB')
alpha = Image.open(os.path.join(src, 'Leaf001_1K-JPG_Opacity.jpg')).convert('L')
height = Image.open(os.path.join(src, 'Leaf001_1K-JPG_Displacement.jpg')).convert('L')
# 2枚並んだうちの左の葉（表）と右の葉（裏）
boxes = [(49, 106, 471, 884), (512 + 45, 110, 512 + 468, 886)]
leaves = []
for b in boxes:
    c = color.crop(b).convert('RGBA')
    a = alpha.crop(b)
    c.putalpha(a)
    leaves.append((c, height.crop(b), a))

atlas = Image.new('RGBA', (S, S), (0, 0, 0, 0))
hmap = Image.new('L', (S, S), 0)


def paste_leaf(cx, cy, ang, length, tint, flip):
    c, h, a = leaves[1 if flip else 0]
    k = length / c.height
    w, hh = max(1, int(c.width * k)), max(1, int(c.height * k))
    c2 = c.resize((w, hh), Image.LANCZOS)
    h2 = h.resize((w, hh), Image.LANCZOS)
    a2 = a.resize((w, hh), Image.LANCZOS)
    # 色味のばらつき（明るさと黄み）
    r, g, bl, al = c2.split()
    r = r.point(lambda v: min(255, int(v * tint[0])))
    g = g.point(lambda v: min(255, int(v * tint[1])))
    bl = bl.point(lambda v: min(255, int(v * tint[2])))
    c2 = Image.merge('RGBA', (r, g, bl, al))
    # 葉の付け根（画像の下端中央）を (cx, cy) に合わせて回す
    pad = int(math.hypot(w, hh)) + 4
    def rot(img, mode):
        canvas = Image.new(mode, (pad * 2, pad * 2), 0 if mode == 'L' else (0, 0, 0, 0))
        canvas.paste(img, (pad - w // 2, pad - hh))
        return canvas.rotate(ang, resample=Image.BICUBIC, center=(pad, pad))
    cr, hr, ar = rot(c2, 'RGBA'), rot(h2, 'L'), rot(a2, 'L')
    pos = (int(cx - pad), int(cy - pad))
    atlas.alpha_composite(cr, pos) if pos[0] >= 0 and pos[1] >= 0 else atlas.paste(cr, pos, cr)
    # 高さ：葉ごとに少し持ち上げて重なりの段差もつける
    lift = rnd.randint(30, 90)
    hr = hr.point(lambda v: min(255, v // 2 + lift))
    hmap.paste(hr, pos, ar)


# 小枝：下中央から上へ、ゆるく曲げる
twig = [(S / 2 + math.sin(t * 2.2) * 40, S - 20 - t * (S - 140)) for t in [i / 40 for i in range(41)]]
d = ImageDraw.Draw(atlas)
for (x0, y0), (x1, y1) in zip(twig, twig[1:]):
    t = (S - y0) / S
    d.line([(x0, y0), (x1, y1)], fill=(88, 72, 48, 255), width=max(3, int(11 - 8 * t)))

# 葉：互い違いに、先へ行くほど小さく、外へ開く
n = 15
for i in range(n):
    t = 0.08 + 0.9 * i / (n - 1)
    x, y = twig[min(40, int(t * 40))]
    side = 1 if i % 2 else -1
    ang = side * (35 + rnd.uniform(0, 35)) * (1.0 - 0.5 * t) + rnd.uniform(-8, 8)
    length = (330 - 150 * t) * rnd.uniform(0.85, 1.1)
    v = rnd.uniform(0.82, 1.08)
    tint = (v * rnd.uniform(0.95, 1.1), v, v * rnd.uniform(0.85, 1.0))
    paste_leaf(x, y, ang, length, tint, flip=rnd.random() < 0.3)
# 先端の1枚
x, y = twig[-1]
paste_leaf(x, y + 10, rnd.uniform(-6, 6), 190, (1.0, 1.0, 0.95), False)

atlas.save(os.path.join(out, 'color.png'), optimize=True)

# 高さ → 法線（OpenGL 形式）
hb = hmap.filter(ImageFilter.GaussianBlur(1.2))
px = hb.load()
nimg = Image.new('RGB', (S, S))
npx = nimg.load()
STR = 3.0
for yy in range(S):
    for xx in range(S):
        l = px[max(0, xx - 1), yy]; r = px[min(S - 1, xx + 1), yy]
        u = px[xx, max(0, yy - 1)]; dn = px[xx, min(S - 1, yy + 1)]
        nx, ny, nz = (l - r) / 255 * STR, (dn - u) / 255 * STR, 1.0
        L = math.sqrt(nx * nx + ny * ny + nz * nz)
        npx[xx, yy] = (int((nx / L * 0.5 + 0.5) * 255), int((ny / L * 0.5 + 0.5) * 255), int((nz / L * 0.5 + 0.5) * 255))
nimg.save(os.path.join(out, 'normal.jpg'), quality=85)
print('wrote', out, os.path.getsize(os.path.join(out, 'color.png')) // 1024, 'KB')
