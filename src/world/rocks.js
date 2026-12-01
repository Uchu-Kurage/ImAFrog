// 岩：削れた面と苔をもつ手続き生成の巨岩
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { createNoise3D, mulberry32, fbm3, smoothstep } from '../noise.js';
import { patchMaterial, triplanarPatch } from '../shared.js';
import { heightAt, pondDistance, stampGrass, WATER_Y } from './terrain.js';

const cStone = new THREE.Color(0x7a766c), cStone2 = new THREE.Color(0x938d80), cDark = new THREE.Color(0x3c3a35);
const cMoss = new THREE.Color(0x4b5f22), cMoss2 = new THREE.Color(0x6e7a2e), cWet = new THREE.Color(0x2e2c26);

// opts.moss: 1 で苔むした岩（上面から側面まで苔で覆う）。mossScale は苔のまだらの細かさ
export function rockGeometry(rnd, detail, w, h, d, baseY, { moss: mossAmt = 0, mossScale = 0.9 } = {}) {
  let g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g);
  const noise = createNoise3D(rnd);
  const cuts = [];
  const nc = 3 + Math.floor(rnd() * 4);
  for (let i = 0; i < nc; i++) {
    const v = new THREE.Vector3(rnd() * 2 - 1, rnd() * 1.4 - 0.2, rnd() * 2 - 1).normalize();
    cuts.push({ n: v, d: 0.55 + rnd() * 0.3 });
  }
  const pos = g.attributes.position;
  const p = new THREE.Vector3();
  const cav = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    const r = 1 + fbm3(noise, p.x * 1.1, p.y * 1.1, p.z * 1.1, 5) * 0.3;
    p.multiplyScalar(r);
    for (const c of cuts) {
      const s = p.dot(c.n) - c.d;
      if (s > 0) p.addScaledVector(c.n, -s * 0.85);
    }
    if (p.y < -0.3) p.y = -0.3 + (p.y + 0.3) * 0.3;
    cav[i] = r;
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  // 底面を y=0 に揃えて実寸へ
  g.computeBoundingBox();
  const bb = g.boundingBox;
  const sx = w / (bb.max.x - bb.min.x), sy = h / (bb.max.y - bb.min.y), sz = d / (bb.max.z - bb.min.z);
  const cx = (bb.max.x + bb.min.x) / 2, cz = (bb.max.z + bb.min.z) / 2;
  for (let i = 0; i < pos.count; i++) {
    pos.setXYZ(i, (pos.getX(i) - cx) * sx, (pos.getY(i) - bb.min.y) * sy, (pos.getZ(i) - cz) * sz);
  }
  g.computeVertexNormals();

  const nor = g.attributes.normal;
  const col = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), ny = nor.getY(i);
    const n1 = noise(x * 0.6 + 10, y * 0.6, z * 0.6) * 0.5 + 0.5;
    c.copy(cStone).lerp(cStone2, n1);
    c.lerp(cDark, smoothstep(1.0, 0.82, cav[i]) * 0.6);
    c.lerp(cDark, smoothstep(0.35, 0, y / h) * 0.35);
    const mn = noise(x * mossScale, y * mossScale + 5, z * mossScale);
    const moss = mossAmt > 0
      ? Math.min(1, smoothstep(-0.35, 0.35, ny) * smoothstep(-0.55, 0.05, mn) + smoothstep(0.5, 0.8, ny) * 0.6) * mossAmt
      : smoothstep(0.45, 0.85, ny) * smoothstep(-0.2, 0.3, mn);
    c.lerp(cMoss, moss * 0.9);
    c.lerp(cMoss2, moss * n1 * 0.4);
    c.lerp(cWet, smoothstep(WATER_Y + 0.15, WATER_Y - 0.05, baseY + y) * 0.75);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

export function createRocks(scene, colliders, rockDetail) {
  const rnd = mulberry32(99);
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  patchMaterial(mat, 'rock-tri', triplanarPatch({ map: rockDetail.map, normal: rockDetail.normal, scale: 0.55, strength: 0.75 }));
  const placed = [];

  function place(x, z, w, h, d, sink = 0.35) {
    const ground = Math.min(heightAt(x - w * 0.4, z), heightAt(x + w * 0.4, z), heightAt(x, z - d * 0.4), heightAt(x, z + d * 0.4));
    const baseY = ground - sink * Math.min(h, 1.5);
    const detail = Math.max(w, h, d) > 2.5 ? 5 : 4;
    const geo = rockGeometry(rnd, detail, w, h, d, baseY);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, baseY, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    colliders.push(mesh);
    stampGrass(x, z, Math.max(w, d) * 0.55);
    placed.push({ x, z, r: Math.max(w, d) * 0.5 });
    return mesh;
  }

  // 池の向こう岸の崖（登れる高台）
  place(-5.5, -15, 6, 4.5, 5);
  place(5, -16.5, 5, 6, 4.5);
  place(-7, -14, 3.5, 2.5, 3.5);
  place(5, -15, 3, 2, 2.8);
  // スタート付近の登りやすい岩
  place(3.5, 11.5, 2.2, 1.4, 1.8);
  place(-3, 16, 3.4, 2.6, 2.8);

  // 池の中の飛び石
  let tries = 0, stones = 0;
  while (stones < 7 && tries++ < 400) {
    const a = rnd() * Math.PI * 2, rr = 3 + rnd() * 7;
    const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
    const floor = heightAt(x, z);
    if (floor > -0.25 || floor < -1.4) continue;
    if (placed.some((p) => Math.hypot(p.x - x, p.z - z) < p.r + 2)) continue;
    const s = 0.7 + rnd() * 0.8;
    const top = 0.18 + rnd() * 0.25;
    place(x, z, s, top - floor + 0.3, s * (0.8 + rnd() * 0.4), 0.2);
    stones++;
  }

  // 岸辺と草原に散らばる岩
  tries = 0;
  let count = 0;
  while (count < 34 && tries++ < 2000) {
    const a = rnd() * Math.PI * 2, rr = 11 + Math.pow(rnd(), 0.8) * 10;
    const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
    const pd = pondDistance(x, z);
    if (pd < 11.5) continue;
    if (Math.hypot(x, z - 13) < 3) continue; // スタート地点
    if (placed.some((p) => Math.hypot(p.x - x, p.z - z) < p.r + 3)) continue;
    const big = rnd() < 0.25;
    const s = big ? 2 + rnd() * 2.5 : 0.35 + rnd() * 1.4;
    place(x, z, s * (0.8 + rnd() * 0.5), s * (0.45 + rnd() * 0.5), s * (0.8 + rnd() * 0.5));
    count++;
  }
  // 池のまわりを岩で囲う（北側は次のマップへの出口として開ける）
  for (let i = 0; i < 30; i++) {
    const a = (i / 30) * Math.PI * 2;
    const x = Math.cos(a) * 14.6, z = Math.sin(a) * 14.6;
    if (Math.abs(x) < 3.2 && z < 0) continue; // 出口
    if (Math.hypot(x, z - 13) < 2.2) continue; // スタート地点のすぐ後ろは開ける
    const s = 1.1 + rnd() * 1.5;
    place(x + (rnd() - 0.5) * 0.8, z + (rnd() - 0.5) * 0.8, s * (0.9 + rnd() * 0.5), s * (0.55 + rnd() * 0.4), s * (0.9 + rnd() * 0.5), 0.45);
  }
  return placed;
}
