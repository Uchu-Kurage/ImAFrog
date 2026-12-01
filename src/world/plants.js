// 水辺の大きな葉（クワズイモ風）と水滴、苔のかたまり
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { createNoise3D, mulberry32, fbm3, smoothstep } from '../noise.js';
import { patchMaterial, windPatch, triplanarPatch } from '../shared.js';
import { tubeGeometry } from './geometry.js';
import { heightAt, pondDistance, stampGrass, WATER_Y } from './terrain.js';

// 葉脈テクスチャ（UV: u=横方向 0..1, v=付け根→先端 0..1）
function makeBigLeafTexture() {
  const W = 512, H = 512;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, H, 0, 0);
  grad.addColorStop(0, '#4f8a22');
  grad.addColorStop(0.6, '#5f9c2a');
  grad.addColorStop(1, '#6ea832');
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);
  const rnd = mulberry32(17);
  for (let i = 0; i < 2500; i++) {
    g.fillStyle = `rgba(${rnd() > 0.5 ? '20,50,5' : '170,210,90'},${0.03 + rnd() * 0.05})`;
    g.fillRect(rnd() * W, rnd() * H, 2 + rnd() * 6, 2 + rnd() * 6);
  }
  // 中央の葉脈と、そこから弧を描く側脈
  const base = { x: W / 2, y: H * 0.78 };
  g.lineCap = 'round';
  g.strokeStyle = 'rgba(215,240,150,0.75)';
  g.lineWidth = 7;
  g.beginPath(); g.moveTo(base.x, base.y); g.lineTo(W / 2, 4); g.stroke();
  g.lineWidth = 3;
  for (let k = 0; k < 9; k++) {
    for (const s of [-1, 1]) {
      const y0 = base.y - k * (base.y / 9.5);
      g.strokeStyle = `rgba(205,235,140,${0.55 - k * 0.03})`;
      g.beginPath();
      g.moveTo(W / 2, y0);
      g.quadraticCurveTo(W / 2 + s * W * 0.22, y0 - H * 0.05, W / 2 + s * W * 0.5, y0 - H * 0.16 - k * 6);
      g.stroke();
    }
  }
  // 付け根から下（耳の部分）へ伸びる脈
  for (const s of [-1, 1]) {
    g.beginPath();
    g.moveTo(base.x, base.y);
    g.quadraticCurveTo(W / 2 + s * W * 0.2, H * 0.86, W / 2 + s * W * 0.42, H);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// ハート形の葉身。先端が +Y、付け根の切れ込みが原点付近。Z が表側。
function leafBlade(rnd, L) {
  const segT = 48, segS = 10;
  const outline = [];
  for (let i = 0; i <= segT; i++) {
    const t = (i / segT) * Math.PI * 2;
    // ハート曲線（先端が下）を上下反転して先端を +Y に
    const x = 16 * Math.sin(t) ** 3;
    const y = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t));
    outline.push(new THREE.Vector2(x / 34 * L, (y + 5) / 34 * L * 1.15));
  }
  const center = new THREE.Vector2(0, L * 0.02);
  const pos = [], uv = [], idx = [];
  const droop = 0.25 + rnd() * 0.3, cup = 0.5 + rnd() * 0.5, wav = rnd() * 6;
  for (let s = 0; s <= segS; s++) {
    const f = s / segS;
    for (let i = 0; i <= segT; i++) {
      const o = outline[i];
      const x = center.x + (o.x - center.x) * f, y = center.y + (o.y - center.y) * f;
      const yn = y / L;
      let z = -droop * Math.max(0, yn) ** 2 * L + cup * (x / L) ** 2 * L * 0.6 - Math.max(0, -yn) * 0.15 * L;
      z += Math.sin((i / segT) * Math.PI * 14 + wav) * 0.012 * L * f ** 4;
      pos.push(x, y, z);
      uv.push(x / (L * 1.0) + 0.5, Math.min(1, Math.max(0, (y / L + 0.3) / 1.3 * 1.0 + 0.02)));
    }
  }
  const row = segT + 1;
  for (let s = 0; s < segS; s++) {
    for (let i = 0; i < segT; i++) {
      const a = s * row + i, b = a + row;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  // 表（+Z）を向くように巻き順をそろえる
  let nz = 0;
  const nn = geo.attributes.normal;
  for (let i = 0; i < nn.count; i++) nz += nn.getZ(i);
  if (nz < 0) {
    for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
    geo.setIndex(idx);
    geo.computeVertexNormals();
  }
  return geo;
}

// 1株ぶん（葉＋葉柄）をローカル座標で組み立てる。水滴を置く位置も返す
function buildPlant(rnd) {
  const blades = [], stems = [], drops = [];
  const n = 4 + Math.floor(rnd() * 4);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const attach = new THREE.Vector3();
  for (let k = 0; k < n; k++) {
    const L = 0.5 + rnd() * 0.55;
    const blade = leafBlade(rnd, L);
    const ang = (k / n) * Math.PI * 2 + rnd() * 0.8;
    const h = 0.18 + rnd() * 0.55;
    const out = 0.2 + rnd() * 0.4;
    attach.set(Math.cos(ang) * out, h, Math.sin(ang) * out);
    // 葉を外向きに、先端を少し下げて傾ける（表が上・やや外向き）
    e.set(-Math.PI / 2 + 0.1 + rnd() * 0.45, -ang - Math.PI / 2, 0, 'YXZ');
    q.setFromEuler(e);
    m.compose(attach, q, new THREE.Vector3(1, 1, 1));
    blade.applyMatrix4(m);
    blades.push(blade);

    // 葉柄：根元から付け根まで弓なりに
    const p0 = new THREE.Vector3(Math.cos(ang) * 0.04, -0.05, Math.sin(ang) * 0.04);
    const p1 = attach.clone().add(new THREE.Vector3(0, -0.02, 0));
    const ctrl = p0.clone().lerp(p1, 0.5).add(new THREE.Vector3(0, 0.12, 0));
    const r0 = 0.01 + L * 0.009;
    stems.push(tubeGeometry(
      (t, o) => o.set(
        (1 - t) ** 2 * p0.x + 2 * (1 - t) * t * ctrl.x + t * t * p1.x,
        (1 - t) ** 2 * p0.y + 2 * (1 - t) * t * ctrl.y + t * t * p1.y,
        (1 - t) ** 2 * p0.z + 2 * (1 - t) * t * ctrl.z + t * t * p1.z),
      (t) => r0 * (1 - 0.55 * t),
      { lenSegs: 12, radSegs: 7 },
    ));

    // 葉の上（表側で上を向いている所）に水滴
    const p = blade.attributes.position, nr = blade.attributes.normal;
    const nd = 6 + Math.floor(rnd() * 10);
    for (let d = 0, tries = 0; d < nd && tries < 200; tries++) {
      const i = Math.floor(rnd() * p.count);
      if (nr.getY(i) < 0.5) continue;
      const r = 0.003 + rnd() ** 3 * 0.011;
      drops.push({ x: p.getX(i) + nr.getX(i) * r * 0.6, y: p.getY(i) + nr.getY(i) * r * 0.6, z: p.getZ(i) + nr.getZ(i) * r * 0.6, r, hang: false });
      d++;
    }
    // 先端からぶら下がる雫
    let tip = 0;
    for (let i = 0; i < p.count; i++) if (p.getY(i) < p.getY(tip)) tip = i;
    if (rnd() < 0.6) drops.push({ x: p.getX(tip), y: p.getY(tip) - 0.007, z: p.getZ(tip), r: 0.0065, hang: true });
  }
  return { blade: mergeGeometries(blades), stem: mergeGeometries(stems), drops };
}

export function createPlants(scene, colliders, { low = false } = {}) {
  const rnd = mulberry32(2025);
  const leafTex = makeBigLeafTexture();
  const bladeMat = new THREE.MeshPhysicalMaterial({
    map: leafTex, side: THREE.DoubleSide, roughness: 0.32, clearcoat: 0.6, clearcoatRoughness: 0.2,
  });
  patchMaterial(bladeMat, 'bigleaf', windPatch({ strength: 0, heightExpr: '0.0', sss: 1.6 }));
  const stemMat = new THREE.MeshStandardMaterial({ color: 0x6e9a3a, roughness: 0.5 });
  patchMaterial(stemMat, 'bigstem', windPatch({ strength: 0, heightExpr: '0.0', sss: 0.6 }));
  const dropMat = new THREE.MeshPhysicalMaterial({
    color: 0xdfeee0, roughness: 0.0, metalness: 0, transparent: true, opacity: 0.3,
    clearcoat: 1, clearcoatRoughness: 0, envMapIntensity: 2.2, specularIntensity: 1,
  });

  // 株の形は数種類を使い回す
  const variants = Array.from({ length: 6 }, () => buildPlant(rnd));

  // 置き場所：岸辺。スタート地点の手前は左右から額縁のように
  const spots = [
    { x: -1.6, z: 23.6, s: 1.1 }, { x: 2.0, z: 23.2, s: 1.25 }, { x: -3.2, z: 22.4, s: 0.9 },
    { x: 3.6, z: 24.8, s: 1.0 }, { x: -0.4, z: 22.2, s: 0.8 },
  ];
  let tries = 0;
  const target = low ? 45 : 80;
  while (spots.length < target && tries++ < 20000) {
    const a = rnd() * Math.PI * 2, rr = 8 + rnd() * 9;
    const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
    const pd = pondDistance(x, z), h = heightAt(x, z);
    if (pd < 19 || pd > 28 || h < -0.25) continue;
    if (Math.hypot(x, z - 13) < 0.8) continue;
    if (spots.some((s) => Math.hypot(s.x - x, s.z - z) < 1.1)) continue;
    spots.push({ x, z, s: 0.7 + rnd() * 0.7 });
  }

  const groups = variants.map(() => []);
  spots.forEach((s, i) => groups[i % variants.length].push(s));
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), v = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const allDrops = [];
  variants.forEach((vr, vi) => {
    const list = groups[vi];
    if (!list.length) return;
    const blades = new THREE.InstancedMesh(vr.blade, bladeMat, list.length);
    const stems = new THREE.InstancedMesh(vr.stem, stemMat, list.length);
    list.forEach((s, i) => {
      q.setFromAxisAngle(up, rnd() * Math.PI * 2);
      m.compose(v.set(s.x, heightAt(s.x, s.z), s.z), q, sc.set(s.s, s.s, s.s));
      blades.setMatrixAt(i, m);
      stems.setMatrixAt(i, m);
      for (const d of vr.drops) {
        const p = new THREE.Vector3(d.x, d.y, d.z).applyMatrix4(m);
        allDrops.push({ p, r: d.r * s.s, hang: d.hang });
      }
      stampGrass(s.x, s.z, 0.6 * s.s, 0.3);
    });
    for (const im of [blades, stems]) { im.castShadow = true; im.receiveShadow = true; scene.add(im); }
    colliders.push(blades);
  });

  // 水滴
  const dropGeo = new THREE.SphereGeometry(1, 10, 8);
  const drops = new THREE.InstancedMesh(dropGeo, dropMat, allDrops.length);
  allDrops.forEach((d, i) => {
    drops.setMatrixAt(i, m.compose(d.p, q.identity(), d.hang ? sc.set(d.r, d.r * 1.35, d.r) : sc.set(d.r, d.r * 0.6, d.r)));
  });
  scene.add(drops);

  // 北の出口の上に葉の天井：まぶしい直射を木漏れ日に変える
  {
    const parts = [];
    const canopySpots = [[-1.5, -16.5, 6.2], [1.8, -19.5, 7.2], [-1.2, -22.5, 6.6], [1.5, -25.5, 7.6], [0, -17.5, 8.4], [0.5, -21, 8.8], [-0.5, -24.5, 8.2]];
    for (const [cx, cz, cy] of canopySpots) {
      for (let i = 0; i < 6; i++) {
        const s = 2.2 + rnd() * 1.8;
        const g = new THREE.PlaneGeometry(s, s * (0.75 + rnd() * 0.3));
        g.rotateX(-Math.PI / 2 + (rnd() - 0.5) * 0.9);
        g.rotateY(rnd() * Math.PI);
        g.translate(cx + (rnd() - 0.5) * 3.2, cy + (rnd() - 0.5) * 1.1, cz + (rnd() - 0.5) * 3.2);
        parts.push(g);
      }
    }
    const canopy = new THREE.Mesh(mergeGeometries(parts), bladeMat);
    canopy.castShadow = true;
    scene.add(canopy);
  }

  createMoss(scene, colliders, rnd, low);

  // ぶら下がる雫の位置（落ちて波紋をつくる演出用）
  return { drips: allDrops.filter((d) => d.hang).map((d) => d.p) };
}

// ビロードのような苔のかたまり
function createMoss(scene, colliders, rnd, low) {
  const noise = createNoise3D(rnd);
  const mat = new THREE.MeshPhysicalMaterial({
    vertexColors: true, roughness: 0.95, sheen: 1, sheenRoughness: 0.6, sheenColor: new THREE.Color(0xc8f070),
  });
  const det = makeMossDetail();
  patchMaterial(mat, 'moss', triplanarPatch({ map: det.map, normal: det.normal, scale: 0.9, strength: 0.9, colorAmount: 0.5 }));
  const cA = new THREE.Color(0x4f8a16), cB = new THREE.Color(0x86b82a), cD = new THREE.Color(0x26380f);
  const count = low ? 36 : 64;
  let placed = 0, tries = 0;
  while (placed < count && tries++ < 5000) {
    const a = rnd() * Math.PI * 2, rr = 8 + rnd() * 9;
    const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
    const pd = pondDistance(x, z), h = heightAt(x, z);
    if (pd < 20 || pd > 30 || h < -0.15) continue;
    const w = 0.4 + rnd() * 1.1, hh = w * (0.25 + rnd() * 0.25);
    let g = new THREE.IcosahedronGeometry(1, 4);
    g.deleteAttribute('normal'); g.deleteAttribute('uv');
    g = mergeVertices(g);
    const p = g.attributes.position, tmp = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      tmp.fromBufferAttribute(p, i);
      const r = 1 + fbm3(noise, tmp.x * 1.4, tmp.y * 1.4, tmp.z * 1.4, 4) * 0.35;
      tmp.multiplyScalar(r);
      if (tmp.y < 0) tmp.y *= 0.8;
      p.setXYZ(i, tmp.x * w, tmp.y * hh, tmp.z * w * (0.8 + 0.3 * Math.sin(a)));
    }
    g.computeVertexNormals();
    const nr = g.attributes.normal, col = new Float32Array(p.count * 3), c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      c.copy(cA).lerp(cB, smoothstep(-0.3, 0.6, noise(p.getX(i) * 3, p.getY(i) * 3, p.getZ(i) * 3)));
      c.lerp(cD, smoothstep(0.4, -0.2, nr.getY(i)) * 0.8);
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mesh = new THREE.Mesh(g, mat);
    mesh.position.set(x, Math.min(h, heightAt(x + w, z), heightAt(x - w, z), heightAt(x, z + w), heightAt(x, z - w)) - hh * 0.35, z);
    mesh.rotation.y = rnd() * 6;
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
    colliders.push(mesh);
    stampGrass(x, z, w * 1.1, 0.2);
    placed++;
  }
}

function makeMossDetail() {
  const S = 256;
  const data = new Uint8Array(S * S * 4), hgt = new Float32Array(S * S);
  const rnd = mulberry32(61);
  for (let i = 0; i < S * S; i++) {
    const v = rnd();
    hgt[i] = v;
    const b = 150 + v * 105;
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  }
  const map = new THREE.DataTexture(data, S, S);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter; map.minFilter = THREE.LinearMipmapLinearFilter; map.generateMipmaps = true;
  map.colorSpace = THREE.SRGBColorSpace; map.needsUpdate = true;
  const nd = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const l = hgt[y * S + ((x - 1 + S) % S)], r = hgt[y * S + ((x + 1) % S)];
    const u = hgt[((y - 1 + S) % S) * S + x], d = hgt[((y + 1) % S) * S + x];
    let nx = (l - r) * 1.5, ny = (u - d) * 1.5, nz = 1;
    const len = Math.hypot(nx, ny, nz);
    const k = (y * S + x) * 4;
    nd[k] = (nx / len * 0.5 + 0.5) * 255; nd[k + 1] = (ny / len * 0.5 + 0.5) * 255; nd[k + 2] = (nz / len * 0.5 + 0.5) * 255; nd[k + 3] = 255;
  }
  const normal = new THREE.DataTexture(nd, S, S);
  normal.wrapS = normal.wrapT = THREE.RepeatWrapping;
  normal.magFilter = THREE.LinearFilter; normal.minFilter = THREE.LinearMipmapLinearFilter; normal.generateMipmaps = true; normal.needsUpdate = true;
  return { map, normal };
}
