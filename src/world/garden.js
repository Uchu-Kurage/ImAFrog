// 小さな庭池：スタート地点の苔むした岩、蓮（浮き葉・立ち葉・花とつぼみ）、木に絡まるポトス
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshBVH } from 'three-mesh-bvh';
import { mulberry32 } from '../noise.js';
import { patchMaterial, triplanarPatch, photoTriplanarPatch, windPatch } from '../shared.js';
import { tubeGeometry } from './geometry.js';
import { rockGeometry } from './rocks.js';
import { heightAt, pondDistance, stampGrass, gravelFactor, WATER_Y, WALK_PD } from './terrain.js';

const UP = new THREE.Vector3(0, 1, 0);

// ---------------------------------------------------------------- 苔むした岩
// 濡れた岩：暗く、つやを出す（材質はもとの岩ごとに1つ作って使い回す）
const wetCache = new Map();
function wetMat(m) {
  if (!wetCache.has(m)) {
    const w = m.clone();
    w.color = new THREE.Color(0.5, 0.52, 0.48);
    w.roughness = 0.42;
    w.envMapIntensity = 1.6;
    wetCache.set(m, w);
  }
  return wetCache.get(m);
}

export function createMossyRocks(scene, colliders, rockDetail, photo = null, scanned = null, { wall = false, avoid = [], blocked = null, extra = [] } = {}) {
  const rnd = mulberry32(31);
  const mat = new THREE.MeshPhysicalMaterial({
    vertexColors: true, roughness: 0.92, sheen: 0.8, sheenRoughness: 0.6, sheenColor: new THREE.Color(0x9fd060),
  });
  if (photo) patchMaterial(mat, 'mossrock-photo', photoTriplanarPatch({ tex: photo, size: 1.2, keepVertexColor: 0.35, strength: 0.9 }));
  else patchMaterial(mat, 'mossrock-tri', triplanarPatch({ map: rockDetail.map, normal: rockDetail.normal, scale: 3.0, strength: 0.7, colorAmount: 0.6 }));
  const rocks = [];
  // スキャンした岩（tools/build_rocks.py）があれば、それを縮めて使う。平たい岩（set2）を多めに
  const variants = [];
  if (scanned) {
    scanned.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry.computeBoundingBox();
      const s = new THREE.Vector3();
      o.geometry.boundingBox.getSize(s);
      o.material.envMapIntensity = 0.8;
      variants.push({ geo: o.geometry, mat: o.material, size: s, flat: s.y / Math.max(s.x, s.z) < 0.6 });
    });
  }
  const placeScanned = (x, z, w, h, d, sink, wet = false) => {
    const pool = variants.filter((v) => (h / w < 0.55) === v.flat);
    const v = (pool.length ? pool : variants)[Math.floor(rnd() * (pool.length || variants.length))];
    let sc = w / Math.max(v.size.x, v.size.z);
    if (v.size.y * sc > h * 1.5) sc = (h * 1.5) / v.size.y;
    const mesh = new THREE.Mesh(v.geo, wet ? wetMat(v.mat) : v.mat);
    mesh.scale.setScalar(sc);
    mesh.rotation.set((rnd() - 0.5) * 0.15, rnd() * 6.28, (rnd() - 0.5) * 0.15);
    const fx = v.size.x * sc * 0.4, fz = v.size.z * sc * 0.4;
    const g0 = Math.min(heightAt(x - fx, z), heightAt(x + fx, z), heightAt(x, z - fz), heightAt(x, z + fz));
    mesh.position.set(x, g0 - sink - v.size.y * sc * 0.12, z);
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
    mesh.updateMatrixWorld(true);
    colliders.push(mesh);
    stampGrass(x, z, Math.max(fx, fz) * 1.5, 0.2);
    rocks.push({ x, z, r: Math.max(fx, fz) * 1.25, mesh });
  };
  const place = (x, z, w, h, d, sink, moss) => {
    if (variants.length) return placeScanned(x, z, w, h, d, sink);
    const g0 = Math.min(heightAt(x - w * 0.4, z), heightAt(x + w * 0.4, z), heightAt(x, z - d * 0.4), heightAt(x, z + d * 0.4));
    const baseY = g0 - sink;
    const mesh = new THREE.Mesh(rockGeometry(rnd, 5, w, h, d, baseY, { moss, mossScale: 6 }), mat);
    mesh.position.set(x, baseY, z);
    mesh.rotation.y = rnd() * 6.28;
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
    colliders.push(mesh);
    stampGrass(x, z, Math.max(w, d) * 0.6, 0.2);
    rocks.push({ x, z, r: Math.max(w, d) * 0.5, mesh });
  };

  // 池の縁をぐるりと囲む岩（水に入れるよう、ところどころ隙間を空ける）
  const ringAt = (a) => {
    // 角度 a の方向で、池の縁（pondDistance ≈ 2.05）になる半径を探す
    let r = 1.2;
    while (r < 4 && pondDistance(Math.cos(a) * r, Math.sin(a) * r) < 2.05) r += 0.02;
    return r;
  };
  let a = 0;
  while (a < Math.PI * 2 - 0.05) {
    const w = 0.22 + rnd() * 0.4;
    const r = ringAt(a);
    const ca = Math.cos(a), sa = Math.sin(a);
    const north = Math.abs(a - Math.PI * 1.5) < 0.32;   // 小道の入り口
    const south = Math.abs(a - Math.PI * 0.5) < 0.22;   // スタート側の水辺
    const gap = rnd() < 0.18;
    if (!north && !south && !gap) {
      place(ca * r, sa * r, w, 0.12 + rnd() * 0.26, w * (0.7 + rnd() * 0.5), 0.07, 0.35 + rnd() * 0.5);
      // ところどころ一段低い岩を外側に添える
      if (rnd() < 0.35) {
        const w2 = 0.14 + rnd() * 0.18, r2 = r + w * 0.45 + w2 * 0.4;
        place(ca * r2 + (rnd() - 0.5) * 0.1, sa * r2, w2, 0.08 + rnd() * 0.12, w2, 0.04, 0.6 + rnd() * 0.4);
      }
    }
    a += (w + 0.04) / r;
  }
  if (!wall || !variants.length) {
    // 苔むした大きめの岩（池のそばに2つ）
    place(-2.6, 1.7, 0.7, 0.4, 0.55, 0.08, 1);
    place(2.7, -0.9, 0.6, 0.34, 0.5, 0.08, 1);
    return rocks;
  }
  // 外側をおおう、濡れた大きな岩の壁（3重）。北の小道だけ細い切れ目を残す
  const rAt = (a, pd) => {
    let r = 1.2;
    while (r < 9 && pondDistance(Math.cos(a) * r, Math.sin(a) * r) < pd) r += 0.02;
    return r;
  };
  const rows = [
    { pd: WALK_PD + 0.25, w: [0.6, 1.0], h: [0.45, 0.9], gap: 0.17 },
    { pd: WALK_PD + 1.0, w: [0.9, 1.5], h: [0.9, 1.7], gap: 0.13 },
    { pd: WALK_PD + 2.0, w: [1.3, 2.1], h: [1.6, 2.6], gap: 0.1 },
  ];
  rows.forEach((row, ri) => {
    let a = rnd() * 0.3;
    while (a < Math.PI * 2) {
      const w = row.w[0] + rnd() * (row.w[1] - row.w[0]);
      const r = rAt(a, row.pd) + w * 0.35;
      const da = Math.abs(((a - Math.PI * 1.5 + Math.PI) % (Math.PI * 2)) - Math.PI);
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      // 小道（ゆるく蛇行）の上には岩の幅も考えて置かない
      const cx = Math.sin(z * 0.35) * 0.35;
      const onPath = z < -1 && Math.abs(x - cx) < 0.6 + w * 0.55;
      if (!onPath && !(blocked && blocked(x, z, w)) && !avoid.some((t) => Math.hypot(t.x - x, t.z - z) < 0.9)) {
        const h = row.h[0] + rnd() * (row.h[1] - row.h[0]);
        placeScanned(x, z, w, h, w * 0.9, 0.05 + ri * 0.1, true);
      }
      a += (w * 0.75) / r;
    }
  });
  // ギミック用の岩（筧の台など）
  for (const e of extra) {
    placeScanned(e.x, e.z, e.w, e.h, e.d, 0.04, false);
    rocks[rocks.length - 1].tag = e.tag;
  }
  return rocks;
}

// 池の縁の砂利：細かな小石を敷きつめる
export function createGravel(scene, { low = false } = {}) {
  const rnd = mulberry32(47);
  const geo = new THREE.IcosahedronGeometry(1, 1);
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.92, envMapIntensity: 0.35 });
  const count = low ? 2500 : 6000;
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(), p = new THREE.Vector3();
  // 湿った川石の色：灰・茶・苔むした緑がかった色を混ぜる
  const pal = [0x6b665c, 0x5a544b, 0x7a7266, 0x4a463f, 0x655a4c, 0x726a5e, 0x3f3c36, 0x5c5f48, 0x4d5440];
  const col = new THREE.Color();
  let n = 0;
  for (let tries = 0; n < count && tries < count * 20; tries++) {
    const x = (rnd() - 0.5) * 7, z = (rnd() - 0.5) * 7;
    const gv = gravelFactor(x, z);
    if (gv < 0.4 || rnd() > gv) continue;
    // 大きさはまちまちに、平たく寝かせて半分ほど地面に埋める
    const s = 0.004 + Math.pow(rnd(), 3) * 0.026;
    e.set((rnd() - 0.5) * 0.5, rnd() * 6.28, (rnd() - 0.5) * 0.5);
    q.setFromEuler(e);
    const flat = 0.3 + rnd() * 0.35;
    sc.set(s * (0.8 + rnd() * 0.7), s * flat, s * (0.6 + rnd() * 0.6));
    p.set(x, heightAt(x, z) - s * flat * 0.45, z);
    mesh.setMatrixAt(n, m.compose(p, q, sc));
    mesh.setColorAt(n, col.setHex(pal[Math.floor(rnd() * pal.length)]));
    n++;
  }
  mesh.count = n;
  mesh.receiveShadow = true;
  mesh.castShadow = !low;
  scene.add(mesh);
  return mesh;
}

// 岩のてっぺん（スタート位置）
export function rockTop(rock) {
  rock.mesh.updateMatrixWorld(true);
  const ray = new THREE.Raycaster(new THREE.Vector3(rock.x, 5, rock.z), new THREE.Vector3(0, -1, 0));
  const hit = ray.intersectObject(rock.mesh)[0];
  return hit ? hit.point.y : heightAt(rock.x, rock.z) + 0.3;
}

// ---------------------------------------------------------------- 蓮
function lotusLeafTexture() {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const rnd = mulberry32(77);
  const grad = g.createRadialGradient(256, 256, 6, 256, 256, 256);
  grad.addColorStop(0, '#9fb873');
  grad.addColorStop(0.15, '#6f9a46');
  grad.addColorStop(0.85, '#4f8236');
  grad.addColorStop(1, '#6b7a3a');
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  // 中心から放射状に伸びて先で枝分かれする葉脈
  g.lineCap = 'round';
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2 + rnd() * 0.05;
    g.strokeStyle = 'rgba(205,225,160,0.5)';
    g.lineWidth = 3;
    g.beginPath(); g.moveTo(256, 256);
    const mx = 256 + Math.cos(a) * 160, my = 256 + Math.sin(a) * 160;
    g.lineTo(mx, my); g.stroke();
    g.lineWidth = 1.5;
    for (const da of [-0.12, 0.12]) {
      g.beginPath(); g.moveTo(mx, my);
      g.lineTo(256 + Math.cos(a + da) * 254, 256 + Math.sin(a + da) * 254); g.stroke();
    }
  }
  for (let i = 0; i < 1500; i++) {
    g.fillStyle = `rgba(${rnd() > 0.5 ? '30,60,20' : '190,215,150'},${0.04 + rnd() * 0.06})`;
    g.beginPath(); g.arc(rnd() * S, rnd() * S, 1 + rnd() * 3, 0, Math.PI * 2); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// 葉：中心が少しくぼんだ浅いお椀（cup）、縁はゆるく波打つ。浮き葉は平らで切れ込みあり
function lotusLeafGeometry(rnd, R, cup, notch) {
  const rings = 14, segs = 56;
  const pos = [], uv = [], idx = [];
  const wav = rnd() * 6;
  const a0 = notch ? 0.12 : 0, a1 = Math.PI * 2 - (notch ? 0.12 : 0);
  for (let i = 0; i <= rings; i++) {
    const f = i / rings;
    for (let j = 0; j <= segs; j++) {
      const a = a0 + (a1 - a0) * (j / segs);
      const r = R * f * (1 + 0.03 * Math.sin(a * 7 + wav) * f);
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const y = cup * R * (f * f * 0.9 - 0.05 * Math.exp(-f * 12)) + Math.sin(a * 9 + wav) * 0.012 * R * f ** 3;
      pos.push(x, y, z);
      uv.push(0.5 + (x / R) * 0.5, 0.5 + (z / R) * 0.5);
    }
  }
  const row = segs + 1;
  for (let i = 0; i < rings; i++) for (let j = 0; j < segs; j++) {
    const a = i * row + j, b = a + row;
    idx.push(a, a + 1, b, a + 1, b + 1, b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function petalGeometry(len, wid) {
  // 先のとがった、内側に反ったはなびら（+Y が先端）
  const g = new THREE.SphereGeometry(1, 16, 12);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const t = (y + 1) / 2;
    const w = Math.sin(Math.PI * Math.pow(t, 0.8)) * (1 - 0.35 * t);
    p.setXYZ(i, x * wid * w, t * len, z * wid * 0.16 * w + t * t * len * 0.22);
  }
  g.computeVertexNormals();
  return g;
}

export function createLotus(scene, colliders, { low = false, plants = null } = {}) {
  const rnd = mulberry32(808);
  const tex = lotusLeafTexture();
  const leafMat = new THREE.MeshPhysicalMaterial({
    map: tex, side: THREE.DoubleSide, roughness: 0.55, sheen: 0.6, sheenRoughness: 0.4, sheenColor: new THREE.Color(0xc8e0d0),
  });
  if (plants) {
    leafMat.map = plants.tex.leafC;
    leafMat.normalMap = plants.tex.leafN;
    leafMat.normalScale = new THREE.Vector2(0.8, 0.8);
  }
  patchMaterial(leafMat, 'lotusleaf', windPatch({ strength: 0, heightExpr: '0.0', sss: 1.1 }));
  const stalkMat = new THREE.MeshStandardMaterial({ color: 0x6f8f3c, roughness: 0.6 });
  const pads = [];
  const drips = [];

  const inPond = (x, z, deep = -0.15) => heightAt(x, z) < deep && pondDistance(x, z) < 2.0;

  // 浮き葉
  let tries = 0;
  // 池の真ん中の大きな浮き葉（幼なじみのカエルの居場所）
  const center = { x: 0.05, z: -0.15, r: 0.2 };
  const floating = [center];
  while (floating.length < (low ? 9 : 13) && tries++ < 3000) {
    const x = (rnd() - 0.5) * 3.6, z = (rnd() - 0.5) * 3.2;
    const r = 0.1 + rnd() * 0.12;
    if (!inPond(x, z, -0.1)) continue;
    if ([...floating, ...pads].some((p) => Math.hypot(p.x - x, p.z - z) < p.r + r + 0.03)) continue;
    floating.push({ x, z, r });
  }
  const collCyl = new THREE.CylinderGeometry(1, 1, 0.012, 24);
  for (const p of floating) {
    const leaf = new THREE.Mesh(plants ? plants.geo.lotus_pad : lotusLeafGeometry(rnd, p.r, 0.05, true), leafMat);
    if (plants) leaf.scale.setScalar(p.r);
    leaf.position.set(p.x, WATER_Y + 0.003, p.z);
    leaf.rotation.y = rnd() * 6.28;
    leaf.receiveShadow = true;
    scene.add(leaf);
    const coll = new THREE.Mesh(collCyl);
    coll.position.set(p.x, WATER_Y - 0.003, p.z);
    coll.scale.set(p.r, 1, p.r);
    coll.updateMatrixWorld();
    colliders.push(coll);
    pads.push(p);
  }

  // 立ち葉：水面から茎をのばし、お椀形の葉を広げる（乗れる）
  tries = 0;
  const standing = [];
  while (standing.length < (low ? 6 : 9) && tries++ < 3000) {
    const x = (rnd() - 0.5) * 3.4, z = (rnd() - 0.5) * 3.0;
    const r = 0.16 + rnd() * 0.14;
    if (!inPond(x, z)) continue;
    if ([...standing, ...floating].some((p) => Math.hypot(p.x - x, p.z - z) < p.r + r)) continue;
    if (Math.hypot(x - center.x, z - center.z) < 0.5) continue; // 真ん中の葉の上は空けておく
    standing.push({ x, z, r, h: 0.12 + rnd() * 0.38 });
  }
  const bead = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0, transparent: true, opacity: 0.35, envMapIntensity: 2.5, clearcoat: 1 });
  for (const p of standing) {
    const top = new THREE.Vector3(p.x + (rnd() - 0.5) * 0.08, WATER_Y + p.h, p.z + (rnd() - 0.5) * 0.08);
    const base = new THREE.Vector3(p.x, heightAt(p.x, p.z), p.z);
    const bend = new THREE.Vector3((rnd() - 0.5) * 0.06, 0, (rnd() - 0.5) * 0.06);
    const stalkGeo = tubeGeometry((t, o) => o.lerpVectors(base, top, t).addScaledVector(bend, Math.sin(t * Math.PI)), () => 0.006, { lenSegs: 12, radSegs: 7 });
    const stalk = new THREE.Mesh(stalkGeo, stalkMat);
    stalk.castShadow = true;
    scene.add(stalk);
    colliders.push(stalk);
    const leafGeo = plants ? plants.geo.lotus_leaf : lotusLeafGeometry(rnd, p.r, 0.38, false);
    const tilt = new THREE.Quaternion().setFromEuler(new THREE.Euler((rnd() - 0.5) * 0.35, rnd() * 6.28, (rnd() - 0.5) * 0.35));
    const leaf = new THREE.Mesh(leafGeo, leafMat);
    leaf.position.copy(top);
    leaf.quaternion.copy(tilt);
    if (plants) leaf.scale.setScalar(p.r);
    leaf.castShadow = leaf.receiveShadow = true;
    scene.add(leaf);
    colliders.push(leaf);
    // くぼみにたまった、ころころの水玉
    const br = p.r * (0.1 + rnd() * 0.08);
    const b = new THREE.Mesh(new THREE.SphereGeometry(br, 20, 14), bead);
    b.scale.y = 0.7;
    b.position.copy(top).add(new THREE.Vector3(0, br * 0.4 - 0.05 * 0.38 * p.r, 0).applyQuaternion(tilt));
    scene.add(b);
    // 縁から落ちる雫（下が水面なら波紋）
    const edge = new THREE.Vector3(p.r * 0.97, p.r * 0.38 * 0.9, 0).applyAxisAngle(UP, rnd() * 6.28).applyQuaternion(tilt).add(top);
    drips.push(edge);
    pads.push({ x: p.x, z: p.z, r: p.r });
  }

  // 花とつぼみ
  const petalMat = new THREE.MeshPhysicalMaterial({
    vertexColors: true, roughness: 0.45, sheen: 0.6, sheenColor: new THREE.Color(0xffe0ee), side: THREE.DoubleSide,
  });
  patchMaterial(petalMat, 'lotuspetal', windPatch({ strength: 0, heightExpr: '0.0', sss: 1.4 }));
  const podMat = new THREE.MeshStandardMaterial({ color: 0xd9c25a, roughness: 0.6 });
  // Blender 製の花びら（すじ入りの模様）と、花托・おしべ（頂点カラー）
  const blenderPetalMat = plants ? patchMaterial(new THREE.MeshPhysicalMaterial({
    map: plants.tex.petalC, roughness: 0.5, sheen: 0.6, sheenColor: new THREE.Color(0xffe0ee), side: THREE.DoubleSide,
  }), 'lotuspetal-b', windPatch({ strength: 0, heightExpr: '0.0', sss: 1.4 })) : null;
  const centerMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, side: THREE.DoubleSide });
  const stamenMat = new THREE.MeshStandardMaterial({ color: 0xf2c43a, roughness: 0.7 });
  const flowers = low ? 2 : 3, buds = 2;
  for (let f = 0; f < flowers + buds; f++) {
    let x = 0, z = 0;
    for (let k = 0; k < 200; k++) {
      x = (rnd() - 0.5) * 3; z = (rnd() - 0.5) * 2.6;
      if (inPond(x, z) && Math.hypot(x - center.x, z - center.z) > 0.4 && !standing.some((p) => Math.hypot(p.x - x, p.z - z) < p.r + 0.05)) break;
    }
    const isBud = f >= flowers;
    const H = 0.35 + rnd() * 0.35;
    const top = new THREE.Vector3(x, WATER_Y + H, z);
    const base = new THREE.Vector3(x, heightAt(x, z), z);
    const bend = new THREE.Vector3((rnd() - 0.5) * 0.08, 0, (rnd() - 0.5) * 0.08);
    const stalk = new THREE.Mesh(tubeGeometry((t, o) => o.lerpVectors(base, top, t).addScaledVector(bend, Math.sin(t * Math.PI)), () => 0.0055, { lenSegs: 12, radSegs: 7 }), stalkMat);
    stalk.castShadow = true;
    scene.add(stalk);
    colliders.push(stalk);
    const head = new THREE.Group();
    head.position.copy(top);
    head.rotation.set((rnd() - 0.5) * 0.3, rnd() * 6.28, (rnd() - 0.5) * 0.3);
    const S = isBud ? 0.09 : 0.12 + rnd() * 0.03;
    if (plants) {
      const pm = new THREE.Mesh(isBud ? plants.geo.lotus_bud : plants.geo.lotus_flower, blenderPetalMat);
      pm.scale.setScalar(S);
      pm.castShadow = true;
      head.add(pm);
      if (!isBud) {
        const cm = new THREE.Mesh(plants.geo.lotus_center, centerMat);
        cm.scale.setScalar(S);
        head.add(cm);
      }
      scene.add(head);
      continue;
    }
    const parts = [];
    const layers = isBud ? [[6, 0.12]] : [[6, 0.75], [6, 0.45], [5, 0.2]];
    layers.forEach(([n, open], li) => {
      for (let i = 0; i < n; i++) {
        const pg = petalGeometry(S * (1 - li * 0.08), S * 0.48);
        pg.rotateX(-open * (1 - li * 0.1) * 1.1 - 0.05);
        pg.rotateY((i / n) * Math.PI * 2 + li * 0.5);
        parts.push(pg);
      }
    });
    const pgeo = mergeGeometries(parts);
    // 先端ほど濃いピンク、付け根は白
    const pp = pgeo.attributes.position, col = new Float32Array(pp.count * 3);
    const white = new THREE.Color(0xfbf2f2), pink = new THREE.Color(0xe0577e), c = new THREE.Color();
    for (let i = 0; i < pp.count; i++) {
      const d = Math.hypot(pp.getX(i), pp.getY(i), pp.getZ(i)) / S;
      c.copy(white).lerp(pink, Math.min(1, Math.pow(d, 2.2)) * (isBud ? 0.9 : 0.75));
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    pgeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const petals = new THREE.Mesh(pgeo, petalMat);
    petals.castShadow = true;
    head.add(petals);
    if (!isBud) {
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(S * 0.22, S * 0.15, S * 0.18, 16), podMat);
      pod.position.y = S * 0.12;
      const stamens = new THREE.Mesh(new THREE.TorusGeometry(S * 0.25, S * 0.06, 8, 20), stamenMat);
      stamens.rotation.x = Math.PI / 2;
      stamens.position.y = S * 0.06;
      head.add(pod, stamens);
    }
    scene.add(head);
  }
  return { pads, drips, center: { x: center.x, z: center.z, y: WATER_Y + 0.012, r: center.r } };
}

// ---------------------------------------------------------------- ポトス
function pothosTexture() {
  // 黄色い斑（ふ）が入った、ハート形のゴールデンポトスの葉
  const W = 256, H = 256;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const rnd = mulberry32(55);
  g.fillStyle = '#3f8a2a';
  g.fillRect(0, 0, W, H);
  for (let i = 0; i < 26; i++) {
    const y = rnd() * H, x0 = rnd() * W;
    const side = x0 < W / 2 ? -1 : 1;
    g.strokeStyle = `rgba(${225 + rnd() * 25},${215 + rnd() * 25},${110 + rnd() * 60},${0.35 + rnd() * 0.45})`;
    g.lineWidth = 2 + rnd() * 8;
    g.beginPath();
    g.moveTo(W / 2, y);
    g.quadraticCurveTo(W / 2 + side * 40, y - 20, x0, y - 30 - rnd() * 40);
    g.stroke();
  }
  g.strokeStyle = 'rgba(230,235,170,0.8)';
  g.lineWidth = 4;
  g.beginPath(); g.moveTo(W / 2, H); g.lineTo(W / 2, 0); g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function pothosLeafGeometry() {
  // ハート形（先端 +Y、付け根は原点）。中央脈で少し折れる。長さ 1
  const pts = [];
  const n = 40;
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * Math.PI * 2;
    const x = 16 * Math.sin(t) ** 3;
    const y = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t));
    pts.push(new THREE.Vector2(x / 34, (y + 5) / 30));
  }
  const shape = new THREE.Shape(pts);
  const g = new THREE.ShapeGeometry(shape, 6);
  g.computeBoundingBox();
  const bb = g.boundingBox;
  const p = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i) - bb.min.y;
    const z = Math.abs(x) * 0.25 - y * y * 0.08; // 中央脈で折れ、先がそる
    p.setXYZ(i, x, y, z);
    uv.setXY(i, (x - bb.min.x) / (bb.max.x - bb.min.x), y / (bb.max.y - bb.min.y));
  }
  const s = 1 / (bb.max.y - bb.min.y);
  g.scale(s, s, s);
  g.computeVertexNormals();
  return g;
}

// clump を渡すと、地面に大きな葉を広げたポトスの株をつくり、スタート用の葉の上の位置を返す
export function createPothos(scene, trunks, { low = false, colliders = [], clump = null, plants = null } = {}) {
  const rnd = mulberry32(919);
  // 浅い角度から見ると空を映して白く飛ぶので、反射はごく弱く
  const leafMat = new THREE.MeshPhysicalMaterial({ map: pothosTexture(), color: 0xc4ceb8, side: THREE.DoubleSide, roughness: 0.55, specularIntensity: 0.25, envMapIntensity: 0.35 });
  patchMaterial(leafMat, 'pothos', windPatch({ strength: 0.004, heightExpr: 'uv.y', sss: 0.2 }));
  const stemMat = new THREE.MeshStandardMaterial({ color: 0x6d8f3a, roughness: 0.6 });
  if (plants) {
    // Blender 製の葉：ハートの輪郭は模様のアルファで切り抜く
    leafMat.map = plants.tex.pothC;
    leafMat.alphaTest = 0.5;
    leafMat.normalMap = plants.tex.pothN;
    leafMat.normalScale = new THREE.Vector2(0.7, 0.7);
    leafMat.color.set(0xffffff);
    leafMat.roughness = 0.42;
  }
  const leafGeo = plants ? plants.geo.pothos_leaf : pothosLeafGeometry();
  const mats = [];
  const stems = [];
  const ray = new THREE.Ray();
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const nrm = new THREE.Vector3(), tan = new THREE.Vector3(), x = new THREE.Vector3(), z = new THREE.Vector3();

  // 葉を1枚置く：面の法線 n、つるの進む向き dir。葉は外を向き、先端は少し下がる
  const addLeaf = (at, n, dir, size, side) => {
    z.copy(n).addScaledVector(UP, 0.35).normalize();                 // 葉の表の向き
    tan.copy(dir).multiplyScalar(-0.3).addScaledVector(UP, -0.6);      // 先端はやや下へ
    tan.addScaledVector(x.crossVectors(n, dir).normalize(), side * 0.8);
    tan.addScaledVector(z, -tan.dot(z)).normalize();
    x.crossVectors(tan, z).normalize();
    m.makeBasis(x, tan, z);
    q.setFromRotationMatrix(m);
    p.copy(at).addScaledVector(n, 0.012);
    mats.push(new THREE.Matrix4().compose(p.clone(), q.clone(), s.set(size, size, size).clone()));
  };

  for (const tr of trunks) {
    const bvh = new MeshBVH(tr.mesh.geometry);
    const center = new THREE.Vector3();
    const vines = low ? 3 : 5;
    for (let v = 0; v < vines; v++) {
      const a0 = rnd() * Math.PI * 2;
      const height = 2.5 + rnd() * 3.5;
      const turns = (0.4 + rnd() * 0.5) * (rnd() < 0.5 ? -1 : 1);
      const pts = [];
      const steps = Math.round(height / 0.03);
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const y = heightAt(tr.x, tr.z) + t * height;
        tr.path(Math.max(0, Math.min(1, (y - heightAt(tr.x, tr.z) + 0.6) / tr.H)), center);
        const a = a0 + turns * Math.PI * 2 * t + Math.sin(t * 17 + v) * 0.12;
        ray.origin.set(center.x + Math.cos(a) * 6, y, center.z + Math.sin(a) * 6);
        ray.direction.set(-Math.cos(a), 0, -Math.sin(a));
        const hit = bvh.raycastFirst(ray, THREE.DoubleSide);
        if (!hit) continue;
        nrm.set(Math.cos(a), 0, Math.sin(a));
        pts.push({ p: hit.point.clone().addScaledVector(nrm, 0.007), n: nrm.clone() });
      }
      if (pts.length < 4) continue;
      // つる
      const curve = new THREE.CatmullRomCurve3(pts.map((o) => o.p));
      stems.push(tubeGeometry((t, o) => o.copy(curve.getPointAt(t)), () => 0.005, { lenSegs: Math.min(200, pts.length), radSegs: 5 }));
      // 葉：約 7cm おきに左右交互。上ほど少し大きい
      let side = 1;
      const dir = new THREE.Vector3();
      for (let i = 2; i < pts.length - 1; i += 3 + Math.floor(rnd() * 3)) {
        dir.subVectors(pts[i + 1].p, pts[i - 1].p).normalize();
        const size = 0.13 + (i / pts.length) * 0.1 + rnd() * 0.05;
        addLeaf(pts[i].p, pts[i].n, dir, size, side);
        side = -side;
      }
    }
    // 根元から地面を這うつる
    const crawl = low ? 1 : 2;
    for (let v = 0; v < crawl; v++) {
      const a = rnd() * Math.PI * 2;
      const L = 0.8 + rnd() * 1.2;
      const pts = [];
      for (let i = 0; i <= 40; i++) {
        const d = tr.r * 0.55 + (i / 40) * L;
        const aa = a + Math.sin(i * 0.3 + v) * 0.25;
        const px = tr.x + Math.cos(aa) * d, pz = tr.z + Math.sin(aa) * d;
        const h = heightAt(px, pz);
        if (h < 0.02) break;
        pts.push(new THREE.Vector3(px, h + 0.006, pz));
      }
      if (pts.length < 6) continue;
      const curve = new THREE.CatmullRomCurve3(pts);
      stems.push(tubeGeometry((t, o) => o.copy(curve.getPointAt(t)), () => 0.0035, { lenSegs: 40, radSegs: 5 }));
      let side = 1;
      for (let i = 3; i < pts.length - 1; i += 3) {
        const dir = new THREE.Vector3().subVectors(pts[i + 1], pts[i - 1]).normalize();
        addLeaf(pts[i], UP.clone().addScaledVector(dir, -0.2).normalize(), dir, 0.1 + rnd() * 0.05, side);
        side = -side;
      }
    }
  }

  // 地面に大きな葉を広げた株（葉の上に乗れる）。いちばん大きな葉がスタート地点
  let start = null;
  if (clump) {
    const cx = clump.x, cz = clump.z, gy = heightAt(cx, cz);
    const hub = new THREE.Vector3(cx, gy + 0.004, cz);
    const leafSpecs = [
      { a: clump.face, size: 0.34, lift: 0.055, droop: 0.0, start: true },
      { a: clump.face + 1.1, size: 0.26, lift: 0.07, droop: -0.18 },
      { a: clump.face - 1.2, size: 0.28, lift: 0.06, droop: -0.14 },
      { a: clump.face + 2.3, size: 0.22, lift: 0.09, droop: -0.22 },
      { a: clump.face - 2.4, size: 0.24, lift: 0.08, droop: -0.2 },
      { a: clump.face + Math.PI, size: 0.2, lift: 0.12, droop: -0.3 },
    ];
    const bigMat = leafMat.clone();
    bigMat.color.set(plants ? 0xe8ece4 : 0xb4c0a8);
    patchMaterial(bigMat, 'pothos-big', windPatch({ strength: 0, heightExpr: '0.0', sss: 0.15 }));
    for (const L of leafSpecs) {
      const ca = Math.cos(L.a), sa = Math.sin(L.a);
      const g = plants ? plants.geo.pothos_leaf.clone() : pothosLeafGeometry();
      g.scale(L.size, L.size, L.size);
      g.rotateX(-Math.PI / 2 + L.droop);
      g.rotateY(Math.atan2(-ca, -sa));
      const base = new THREE.Vector3(cx + ca * 0.05, gy + L.lift, cz + sa * 0.05);
      g.translate(base.x, base.y, base.z);
      const leaf = new THREE.Mesh(g, bigMat);
      leaf.castShadow = leaf.receiveShadow = true;
      scene.add(leaf);
      colliders.push(leaf);
      // 葉柄：株の中心から葉の付け根へ弓なりに
      const mid = hub.clone().lerp(base, 0.5).add(new THREE.Vector3(0, L.lift * 0.6, 0));
      stems.push(tubeGeometry((t, o) => o.set(
        (1 - t) ** 2 * hub.x + 2 * (1 - t) * t * mid.x + t * t * base.x,
        (1 - t) ** 2 * hub.y + 2 * (1 - t) * t * mid.y + t * t * base.y,
        (1 - t) ** 2 * hub.z + 2 * (1 - t) * t * mid.z + t * t * base.z), () => 0.006, { lenSegs: 10, radSegs: 6 }));
      if (L.start) {
        leaf.updateMatrixWorld(true);
        const c = base.clone().add(new THREE.Vector3(ca, 0, sa).multiplyScalar(L.size * 0.45));
        const hit = new THREE.Raycaster(c.clone().setY(gy + 1), new THREE.Vector3(0, -1, 0)).intersectObject(leaf)[0];
        start = { x: c.x, z: c.z, y: hit ? hit.point.y : base.y };
      }
    }
    // 株から地面を這い出すつる
    for (let v = 0; v < 3; v++) {
      const a = clump.face + Math.PI + (v - 1) * 0.9;
      const pts = [];
      for (let i = 0; i <= 30; i++) {
        const d = 0.08 + (i / 30) * (0.6 + v * 0.2);
        const aa = a + Math.sin(i * 0.35 + v) * 0.3;
        const px = cx + Math.cos(aa) * d, pz = cz + Math.sin(aa) * d;
        pts.push(new THREE.Vector3(px, heightAt(px, pz) + 0.006, pz));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      stems.push(tubeGeometry((t, o) => o.copy(curve.getPointAt(t)), () => 0.004, { lenSegs: 30, radSegs: 5 }));
      let side = 1;
      for (let i = 4; i < pts.length - 1; i += 4) {
        const dir = new THREE.Vector3().subVectors(pts[i + 1], pts[i - 1]).normalize();
        addLeaf(pts[i], UP.clone().addScaledVector(dir, -0.2).normalize(), dir, 0.1 + rnd() * 0.05, side);
        side = -side;
      }
    }
    stampGrass(cx, cz, 0.45, 0.3);
  }

  if (stems.length) {
    const stemMesh = new THREE.Mesh(mergeGeometries(stems), stemMat);
    stemMesh.castShadow = true;
    stemMesh.layers.set(1);
    scene.add(stemMesh);
  }
  const leaves = new THREE.InstancedMesh(leafGeo, leafMat, mats.length);
  const col = new THREE.Color();
  mats.forEach((mm, i) => {
    leaves.setMatrixAt(i, mm);
    leaves.setColorAt(i, col.setHSL(0.27 + rnd() * 0.04, 0.3, 0.6 + rnd() * 0.25));
  });
  leaves.castShadow = true;
  leaves.receiveShadow = true;
  leaves.computeBoundingSphere();
  // 木に巻きつくポトスは水面の反射・屈折には映さない（軽量化。レイヤー1はメインカメラだけが描く）
  leaves.layers.set(1);
  scene.add(leaves);
  return { leaves: mats.length, start };
}

// ---------------------------------------------------------------- 葉のドーム（洞窟のような池）
// 池全体を葉の天井と壁で覆い、太陽の方角だけ切れ間を残す。葉は影を落とすので、光はそこからだけ差し込む
export function createCanopy(scene, { leafMat, leafDepth, sunDir, low = false }) {
  const rnd = mulberry32(2718);
  const count = low ? 1500 : 3200;
  const R = 9.5, Hc = 6.5; // 横の半径・天井の高さ
  const center = new THREE.Vector3(0, 0.6, 0);
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), leafMat, count);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3();
  const p = new THREE.Vector3(), d = new THREE.Vector3(), col = new THREE.Color();
  const pal = [0x8a9a78, 0x7c8e6a, 0x96a27e, 0x6f8060];
  const gapCos = Math.cos(0.16);
  let n = 0;
  for (let tries = 0; n < count && tries < count * 10; tries++) {
    // 楕円体の殻（厚み約1.6m）。床より下と、頭上の半分ほどを密に
    d.set(rnd() * 2 - 1, rnd() * 1.2 - 0.15, rnd() * 2 - 1);
    if (d.lengthSq() < 0.05) continue;
    d.normalize();
    const shell = 1 + (rnd() - 0.5) * 0.18;
    p.set(d.x * R * shell, center.y + Math.max(0, d.y) * Hc * shell + Math.min(0, d.y) * 1.5, d.z * R * shell);
    if (p.y < heightAt(p.x, p.z) + 1.5) continue; // 目の高さには垂らさない（紙のような大きな葉の板に見えるため）
    // 太陽の方角の切れ間（縁はぎざぎざに）
    const dir = p.clone().sub(center).normalize();
    const ragged = (rnd() - 0.5) * 0.03;
    if (dir.dot(sunDir) > gapCos - ragged) continue;
    // 葉は内側を向きがちに
    e.set(rnd() * 6.28, rnd() * 6.28, rnd() * 6.28);
    q.setFromEuler(e);
    const sc = 1.3 + rnd() * 1.2;
    m.compose(p, q, s.set(sc, sc, sc));
    mesh.setMatrixAt(n, m);
    mesh.setColorAt(n, col.setHex(pal[Math.floor(rnd() * pal.length)]));
    n++;
  }
  mesh.count = n;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.customDepthMaterial = leafDepth;
  mesh.computeBoundingSphere();
  scene.add(mesh);
  return mesh;
}
