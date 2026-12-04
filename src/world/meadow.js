// 草原：背の高い草の中から見上げる、鉄塔と電線と入道雲の夏空
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../noise.js';
import { heightAt, stampGrass } from './terrain.js';

// 近くの鉄塔（右前方）と、遠くの鉄塔（左奥）。電線は2基のあいだを渡る
const TOWERS = [
  { x: 7.5, z: -15, H: 32, scale: 1 },
  { x: -52, z: -112, H: 32, scale: 1 },
];

// 2点間を結ぶ細い円柱のジオメトリ
function tube(a, b, r) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(r, r, len, 6);
  geo.translate(0, len / 2, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  geo.applyQuaternion(q);
  geo.translate(a.x, a.y, a.z);
  return geo;
}

// 原点に立つ鉄塔（腕は ±x 方向）。電線をつなぐ碍子の先の位置も返す
function towerGeometry(H) {
  const parts = [];
  const levels = [0, 6, 12, 17, 21, 25, 29, H];
  const half = (y) => 2.8 * Math.pow(1 - y / H, 1.3) + 0.7 * (y / H); // 脚の半幅：下ほど広がる
  const corner = (sx, sz, y) => new THREE.Vector3(sx * half(y), y, sz * half(y));
  const signs = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
  for (const [sx, sz] of signs) {
    for (let i = 0; i < levels.length - 1; i++) parts.push(tube(corner(sx, sz, levels[i]), corner(sx, sz, levels[i + 1]), i === 0 ? 0.16 : 0.1));
  }
  for (let i = 1; i < levels.length; i++) {
    for (let k = 0; k < 4; k++) {
      const [sx1, sz1] = signs[k], [sx2, sz2] = signs[(k + 1) % 4];
      parts.push(tube(corner(sx1, sz1, levels[i]), corner(sx2, sz2, levels[i]), 0.06));
    }
  }
  // 各面の X 字の斜材（段の間を2つに割って細かく）
  for (let i = 0; i < levels.length - 1; i++) {
    const y0 = levels[i], y1 = levels[i + 1], ym = (y0 + y1) / 2;
    for (let k = 0; k < 4; k++) {
      const [sx1, sz1] = signs[k], [sx2, sz2] = signs[(k + 1) % 4];
      for (const [a, b] of [[y0, ym], [ym, y1]]) {
        parts.push(tube(corner(sx1, sz1, a), corner(sx2, sz2, b), 0.04));
        parts.push(tube(corner(sx2, sz2, a), corner(sx1, sz1, b), 0.04));
      }
    }
  }
  // 腕（3段）：先細りの三角の枠と、垂れ下がる碍子
  const ends = [];
  for (const [ay, aw] of [[21, 5.2], [25, 5.8], [29, 5.0]]) {
    for (const sx of [-1, 1]) {
      const root = half(ay);
      const tip = new THREE.Vector3(sx * aw, ay, 0);
      for (const sz of [-1, 1]) {
        parts.push(tube(new THREE.Vector3(sx * root, ay, sz * root), tip, 0.07));
        parts.push(tube(new THREE.Vector3(sx * root, ay + 1.4, sz * root * 0.7), tip, 0.05));
      }
      const ins = tip.clone().add(new THREE.Vector3(0, -1.6, 0));
      parts.push(tube(tip, ins, 0.09));
      ends.push(ins);
    }
  }
  // 頂部の架空地線の支え
  parts.push(tube(new THREE.Vector3(0, H, 0), new THREE.Vector3(0, H + 2.6, 0), 0.08));
  ends.push(new THREE.Vector3(0, H + 2.6, 0));
  return { geo: mergeGeometries(parts), ends };
}

function createTowers(scene, colliders) {
  const steel = new THREE.MeshStandardMaterial({ color: 0x8c9096, roughness: 0.45, metalness: 0.7 });
  const a = TOWERS[0], b = TOWERS[1];
  // 腕は電線の向きと直交させる
  const lineDir = Math.atan2(b.x - a.x, b.z - a.z);
  const world = [];
  for (const t of TOWERS) {
    const { geo, ends } = towerGeometry(t.H);
    const m = new THREE.Mesh(geo, steel);
    m.position.set(t.x, heightAt(t.x, t.z) - 0.3, t.z);
    m.rotation.y = lineDir + Math.PI / 2;
    m.scale.setScalar(t.scale);
    m.castShadow = true;
    m.receiveShadow = true;
    scene.add(m);
    m.updateMatrixWorld(true);
    colliders.push(m);
    world.push(ends.map((e) => e.clone().applyMatrix4(m.matrixWorld)));
  }
  // 電線：2基のあいだと、近い鉄塔から手前の彼方へ。たるみをつけた細い管
  const wireMat = new THREE.MeshStandardMaterial({ color: 0x2a2d31, roughness: 0.5, metalness: 0.4 });
  const wires = [];
  const sagWire = (p, q, sag, r) => {
    const curve = new THREE.CatmullRomCurve3(Array.from({ length: 25 }, (_, i) => {
      const t = i / 24;
      return p.clone().lerp(q, t).add(new THREE.Vector3(0, -sag * 4 * t * (1 - t), 0));
    }));
    wires.push(new THREE.TubeGeometry(curve, 96, r, 4, false));
  };
  const dir = new THREE.Vector3(a.x - b.x, 0, a.z - b.z).normalize();
  world[0].forEach((p, i) => {
    sagWire(p, world[1][i], 9, 0.045);
    const far = p.clone().addScaledVector(dir, 160).add(new THREE.Vector3(0, -6, 0));
    sagWire(p, far, 12, 0.045);
  });
  const wm = new THREE.Mesh(mergeGeometries(wires), wireMat);
  scene.add(wm);
  return TOWERS[0];
}

// 入道雲：上は日に照らされて白く、下は青みがかった影。くっきりした輪郭の絵のような雲
function cumulusTexture(seed) {
  const W = 1024, H = 768;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const rnd = mulberry32(seed);
  const blobs = [];
  // もこもこの塊を、下が平らな山の形に積む
  const base = H * 0.86;
  for (let i = 0; i < 70; i++) {
    const t = rnd();
    const x = W * (0.12 + 0.76 * t);
    const peak = Math.sin(Math.PI * t) ** 0.8;
    const y = base - rnd() * peak * H * 0.62;
    const r = (40 + rnd() * 90) * (0.6 + 0.6 * peak);
    if (y + r * 0.5 > base) continue;
    blobs.push({ x, y, r });
  }
  blobs.push({ x: W * 0.5, y: base - 60, r: 150 }, { x: W * 0.35, y: base - 50, r: 110 }, { x: W * 0.65, y: base - 45, r: 115 });
  blobs.sort((p, q) => q.y - p.y);
  // 影色の下地
  g.fillStyle = '#c4d2e6';
  for (const b of blobs) { g.beginPath(); g.arc(b.x, b.y, b.r, 0, Math.PI * 2); g.fill(); }
  // 日の当たる面（左上から）
  for (const b of blobs) {
    const gr = g.createRadialGradient(b.x - b.r * 0.35, b.y - b.r * 0.45, b.r * 0.1, b.x, b.y, b.r);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.55, 'rgba(250,252,255,0.95)');
    gr.addColorStop(1, 'rgba(210,222,238,0)');
    g.fillStyle = gr;
    g.beginPath(); g.arc(b.x, b.y, b.r, 0, Math.PI * 2); g.fill();
  }
  // 底を平らに切る（少しだけぼかす）
  g.globalCompositeOperation = 'destination-out';
  const cut = g.createLinearGradient(0, base - 6, 0, base + 10);
  cut.addColorStop(0, 'rgba(0,0,0,0)');
  cut.addColorStop(1, 'rgba(0,0,0,1)');
  g.fillStyle = cut;
  g.fillRect(0, base - 6, W, H);
  g.globalCompositeOperation = 'source-over';
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// tint：雲の色（夕方は茜色に）
export function createClouds(scene, { tint = 0xffffff, scale = 1 } = {}) {
  const rnd = mulberry32(51);
  // 方位（ラジアン、0 = 北 -Z）、高さ（仰角）、大きさ
  const list = [
    { a: -0.75, el: 0.05, s: 520 }, { a: 0.62, el: 0.04, s: 560 }, { a: 0.1, el: 0.02, s: 300 },
    { a: -1.6, el: 0.03, s: 420 }, { a: 1.5, el: 0.03, s: 460 }, { a: 2.6, el: 0.04, s: 500 },
    { a: -2.5, el: 0.035, s: 480 }, { a: 3.2, el: 0.02, s: 340 },
  ];
  list.forEach((c, i) => {
    const mat = new THREE.SpriteMaterial({ map: cumulusTexture(100 + i * 7), color: tint, fog: false, depthWrite: false, transparent: true });
    const sp = new THREE.Sprite(mat);
    const R = 900;
    c.s *= 1.6 * scale;
    sp.position.set(Math.sin(c.a) * R, R * Math.sin(c.el) + c.s * 0.33, -Math.cos(c.a) * R);
    sp.scale.set(c.s * (1 + rnd() * 0.2), c.s * 0.75, 1);
    sp.renderOrder = -0.5;
    scene.add(sp);
  });
}

export function createMeadow(scene, colliders) {
  const tower = createTowers(scene, colliders);
  createClouds(scene);
  // 出口の目印：南の端（池へ）と北の端（バス停へ）に小さな岩2つずつ。北へは草の薄い踏み分け道
  const rocks = [];
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x5f5b52, roughness: 0.95 });
  for (let z = -1.6; z >= -3.6; z -= 0.15) stampGrass(Math.sin(z * 1.7) * 0.12, z, 0.3, 0.25);
  for (const [sx, z] of [[-1, 3.05], [1, 3.05], [-1, -3.05], [1, -3.05]]) {
    const x = sx * 0.85;
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(0.14, 2), rockMat);
    m.position.set(x, heightAt(x, z) + 0.05, z);
    m.scale.y = 0.7;
    m.castShadow = m.receiveShadow = true;
    scene.add(m);
    colliders.push(m);
    rocks.push({ x, z, r: 0.14 });
  }
  return { rocks, trees: [], tower };
}
