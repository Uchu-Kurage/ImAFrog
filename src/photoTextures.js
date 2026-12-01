// 実物を撮影した PBR 素材（Poly Haven, CC0）の読み込み
// 色（sRGB）の A チャンネルに粗さ（roughness）を詰めて、1素材あたり 2 枚のテクスチャにする
import * as THREE from 'three';

const loadImage = (url) => new Promise((res, rej) => {
  const img = new Image();
  img.onload = () => res(img);
  img.onerror = () => rej(new Error(`読み込み失敗: ${url}`));
  img.src = url;
});

function setup(t, srgb) {
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

// id: public/textures/<id>/ の素材名。size: 実物での1枚の大きさ（m）
export async function loadPBR(id, size) {
  const base = `./textures/${id}/`;
  const [color, rough, normal] = await Promise.all([
    loadImage(base + 'color.jpg'), loadImage(base + 'rough.jpg'), loadImage(base + 'normal.jpg'),
  ]);
  const W = color.width, H = color.height;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  // DataTexture は上下を反転せずに転送されるので、ここで上下を入れ替えて通常の画像テクスチャと向きをそろえる
  g.setTransform(1, 0, 0, -1, 0, H);
  g.drawImage(rough, 0, 0, W, H);
  const r = g.getImageData(0, 0, W, H).data;
  g.drawImage(color, 0, 0, W, H);
  const img = g.getImageData(0, 0, W, H);
  for (let i = 0; i < r.length; i += 4) img.data[i + 3] = r[i];
  const colorRough = setup(new THREE.DataTexture(img.data, W, H, THREE.RGBAFormat), true);
  const nrm = setup(new THREE.Texture(normal), false);
  return { id, size, colorRough, normal: nrm };
}

export async function loadPondPhotos() {
  const [ground, gravel, mud, path, bark, rock] = await Promise.all([
    loadPBR('forest_leaves_02', 3.0),
    loadPBR('ganges_river_pebbles', 2.16),
    loadPBR('mud_forest', 2.35),
    loadPBR('forest_ground_04', 3.15),
    loadPBR('bark_willow_02', 2.15),
    loadPBR('mossy_rock', 3.0),
  ]);
  return { ground, gravel, mud, path, bark, rock };
}

// 実物の葉で作った枝葉の房（tools/build_leaf_atlas.py の出力）
export async function loadLeafCluster() {
  const [c, n] = await Promise.all([loadImage('./textures/leaf_cluster/color.png'), loadImage('./textures/leaf_cluster/normal.jpg')]);
  const color = setup(new THREE.Texture(c), true);
  const normal = setup(new THREE.Texture(n), false);
  color.wrapS = color.wrapT = normal.wrapS = normal.wrapT = THREE.ClampToEdgeWrapping;
  return { color, normal };
}
