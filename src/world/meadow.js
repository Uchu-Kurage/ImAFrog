// 次のマップ：草原。遠くに鉄塔と山々が見える、開けた丘
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../noise.js';
import { heightAt, grassDensityAt } from './terrain.js';

const TOWER_POS = { x: 20, z: -34 };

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

function createTower(scene, colliders) {
  const { x, z } = TOWER_POS;
  const gy = heightAt(x, z);
  const parts = [];
  const steel = new THREE.MeshStandardMaterial({ color: 0x4a4d52, roughness: 0.6, metalness: 0.65 });
  const H = 30;
  const levels = [0, 7, 14, 21, 26, H];
  const half = (y) => 2.7 * (1 - y / H) + 0.85 * (y / H); // 脚の半幅：下 2.7 → 上 0.85
  const corner = (sx, sz, y) => new THREE.Vector3(x + sx * half(y), gy + y, z + sz * half(y));
  const signs = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  // 脚と各段の輪と斜材
  for (const [sx, sz] of signs) {
    for (let i = 0; i < levels.length - 1; i++) parts.push(tube(corner(sx, sz, levels[i]), corner(sx, sz, levels[i + 1]), i === 0 ? 0.14 : 0.09));
  }
  for (let i = 1; i < levels.length; i++) {
    const y = levels[i];
    for (let k = 0; k < 4; k++) {
      const [sx1, sz1] = signs[k], [sx2, sz2] = signs[(k + 1) % 4];
      parts.push(tube(corner(sx1, sz1, y), corner(sx2, sz2, y), 0.055));
    }
  }
  for (let i = 0; i < levels.length - 1; i++) {
    const y0 = levels[i], y1 = levels[i + 1];
    for (let k = 0; k < 4; k++) {
      const [sx1, sz1] = signs[k], [sx2, sz2] = signs[(k + 1) % 4];
      parts.push(tube(corner(sx1, sz1, y0), corner(sx2, sz2, y1), 0.04));
      parts.push(tube(corner(sx2, sz2, y0), corner(sx1, sz1, y1), 0.04));
    }
  }
  // 腕（上下2段）と碍子
  const wireEnds = [];
  for (const [ay, aw] of [[26, 5.6], [29.2, 4.6]]) {
    parts.push(tube(new THREE.Vector3(x - aw, gy + ay, z), new THREE.Vector3(x + aw, gy + ay, z), 0.09));
    for (const sx of [-1, 1]) {
      for (const off of [0.55, 1.0]) {
        const ex = x + sx * aw * off;
        parts.push(tube(new THREE.Vector3(ex, gy + ay, z), new THREE.Vector3(ex, gy + ay - 0.7, z), 0.045));
        wireEnds.push(new THREE.Vector3(ex, gy + ay - 0.7, z));
      }
    }
  }
  parts.push(tube(new THREE.Vector3(x, gy + H, z), new THREE.Vector3(x, gy + H + 2.2, z), 0.06));
  const tower = new THREE.Mesh(mergeGeometries(parts), steel);
  tower.castShadow = true;
  tower.receiveShadow = true;
  scene.add(tower);
  colliders.push(tower);

  // 電線：左右の彼方へ、たるみながら消えていく
  const wireMat = new THREE.LineBasicMaterial({ color: 0x1c1e20, transparent: true, opacity: 0.75 });
  for (const p of wireEnds) {
    for (const dirx of [-1, 1]) {
      const end = new THREE.Vector3(p.x + dirx * 130, p.y - 7, p.z + dirx * 6);
      const mid = p.clone().lerp(end, 0.5); mid.y -= 4.5;
      const curve = new THREE.QuadraticBezierCurve3(p, mid, end);
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(24)), wireMat);
      scene.add(line);
    }
  }
  return TOWER_POS;
}

function createMountains(scene, rnd) {
  const mat = new THREE.MeshStandardMaterial({ color: 0x71857a, roughness: 1, flatShading: true });
  const mat2 = new THREE.MeshStandardMaterial({ color: 0x5f7a6e, roughness: 1, flatShading: true });
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + (rnd() - 0.5) * 0.3;
    const r = 148 + rnd() * 52;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const h = 42 + rnd() * 42, w = 45 + rnd() * 55;
    const m = new THREE.Mesh(new THREE.ConeGeometry(w, h, 5 + Math.floor(rnd() * 3)), rnd() < 0.5 ? mat : mat2);
    m.position.set(x, h / 2 - 4, z);
    m.rotation.y = rnd() * Math.PI;
    scene.add(m);
    // 雪帽子
    if (h > 62) {
      const capH = h * 0.34;
      const cap = new THREE.Mesh(new THREE.ConeGeometry(w * 0.36, capH, m.geometry.parameters.radialSegments), new THREE.MeshStandardMaterial({ color: 0xe8ecec, roughness: 0.9, flatShading: true }));
      cap.position.set(x, (h - 4) - capH / 2 + 0.4, z);
      cap.rotation.y = m.rotation.y;
      scene.add(cap);
    }
  }
}

export function createMeadow(scene, colliders, { low = false } = {}) {
  const rnd = mulberry32(777);
  createMountains(scene, rnd);
  const tower = createTower(scene, colliders);

  // 丘に散らばる岩
  const rocks = [];
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x8a877c, roughness: 0.95, flatShading: true });
  for (let i = 0; i < 16; i++) {
    const a = rnd() * Math.PI * 2, r = 12 + rnd() * 85;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (Math.abs(x) < 5 && z > 55) continue; // 南の帰り道
    if (Math.hypot(x - tower.x, z - tower.z) < 7) continue;
    const s = 0.5 + rnd() * 1.8;
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(s, 1), rockMat);
    m.position.set(x, heightAt(x, z) + s * 0.25, z);
    m.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3);
    m.scale.y = 0.7;
    m.castShadow = m.receiveShadow = true;
    scene.add(m);
    colliders.push(m);
    rocks.push({ x, z, r: s });
  }

  // 丘のふちの低い木（開けた草原のまま、縁だけ森の気配）
  const trees = [];
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5d4a33, roughness: 0.95 });
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x4d7038, roughness: 0.9, flatShading: true });
  for (let i = 0; i < 12; i++) {
    const a = rnd() * Math.PI * 2, r = 58 + rnd() * 45;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (Math.abs(x) < 6 && z > 40) continue;
    const h = heightAt(x, z), H = 5 + rnd() * 3.5;
    const g = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.22, H * 0.5, 7), trunkMat);
    trunk.position.y = H * 0.25;
    g.add(trunk);
    for (let k = 0; k < 3; k++) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(H * (0.34 - k * 0.07), H * 0.42, 8), leafMat);
      cone.position.y = H * (0.45 + k * 0.2);
      cone.castShadow = true;
      g.add(cone);
    }
    trunk.castShadow = true;
    g.position.set(x, h - 0.1, z);
    scene.add(g);
    colliders.push(trunk);
    trees.push({ x, z, r: 1.1 });
  }

  // 南の帰り口の目印：両脇の岩
  for (const sx of [-1, 1]) {
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(1.5, 1), rockMat);
    m.position.set(sx * 3.6, heightAt(sx * 3.6, 96) + 0.5, 96);
    m.castShadow = m.receiveShadow = true;
    scene.add(m);
    colliders.push(m);
    rocks.push({ x: sx * 3.6, z: 96, r: 1.5 });
  }

  // 草原の花
  const count = low ? 900 : 1800;
  const stemGeo = new THREE.CylinderGeometry(0.004, 0.005, 1, 4);
  stemGeo.translate(0, 0.5, 0);
  const headGeo = new THREE.IcosahedronGeometry(1, 1);
  headGeo.scale(1, 0.45, 1);
  const stemMat = new THREE.MeshStandardMaterial({ color: 0x55702c, roughness: 0.8 });
  const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 });
  const stems = new THREE.InstancedMesh(stemGeo, stemMat, count);
  const heads = new THREE.InstancedMesh(headGeo, headMat, count);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sv = new THREE.Vector3(), vv = new THREE.Vector3();
  const pal = [0xf5f2e6, 0xf2c53d, 0xf2c53d, 0xe98fb0, 0xa58ad6, 0xf0e08a];
  const col = new THREE.Color();
  let n = 0, tries = 0;
  while (n < count && tries++ < count * 20) {
    const a = rnd() * Math.PI * 2, r = 5 + Math.pow(rnd(), 0.7) * 90;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (grassDensityAt(x, z) < 0.3) continue;
    const h = heightAt(x, z), H = 0.16 + rnd() * 0.3, hs = 0.014 + rnd() * 0.016;
    q.identity();
    stems.setMatrixAt(n, m4.compose(vv.set(x, h - 0.02, z), q, sv.set(1, H, 1)));
    heads.setMatrixAt(n, m4.compose(vv.set(x, h - 0.02 + H, z), q, sv.set(hs, hs, hs)));
    heads.setColorAt(n, col.setHex(pal[Math.floor(rnd() * pal.length)]));
    n++;
  }
  stems.count = heads.count = n;
  scene.add(stems, heads);

  return { rocks, trees, tower };
}
