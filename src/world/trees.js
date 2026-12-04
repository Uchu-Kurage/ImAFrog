// 木：登れる幹と枝、風に揺れる葉、遠景の森
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { createNoise3D, createNoise2D, mulberry32 } from '../noise.js';
import { patchMaterial, windPatch, alphaRoughPatch } from '../shared.js';
import { tubeGeometry } from './geometry.js';
import { heightAt, pondDistance, stampGrass, pathFactor, WALK_PD } from './terrain.js';

// spots を渡すとその位置に木を立てる（小さな庭池用）。forestR は遠景の森を置く半径の範囲
export function createTrees(scene, colliders, { bark, leafTex, photoLeaves = null, avoid, sunDir, low = false, spots: fixedSpots = null, forestR = [18, 28], mushrooms = true, trunkScale = 1, plants = null, forestKeep = null }) {
  const rnd = mulberry32(4242);
  const noise = createNoise3D(rnd);

  bark.map.repeat.set(1, 1);
  // bark.photo：写真素材（色の A に粗さ、tile は実寸 m）。なければ手続き生成の樹皮
  const barkMat = bark.photo
    ? patchMaterial(new THREE.MeshStandardMaterial({
      map: bark.photo.colorRough, normalMap: bark.photo.normal, normalScale: new THREE.Vector2(1.3, 1.3), roughness: 1, color: 0xe6e0d8,
    }), 'bark-photo', alphaRoughPatch)
    : new THREE.MeshStandardMaterial({
      map: bark.map, normalMap: bark.normal, normalScale: new THREE.Vector2(1.4, 1.4), roughness: 0.95, color: 0xb8ac9c,
    });
  const tile = bark.photo ? bark.photo.size : null;
  // 根元から這い上がる苔（上を向いた面と、北側＝日の当たりにくい側に多い）
  if (bark.photo) {
    const prev = barkMat.onBeforeCompile;
    barkMat.onBeforeCompile = (shader) => {
      prev(shader);
      shader.vertexShader = 'varying vec3 vBW;\nvarying vec3 vBN;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vBW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
          vBN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
        #else
          vBW = (modelMatrix * vec4(transformed, 1.0)).xyz;
          vBN = normalize(mat3(modelMatrix) * objectNormal);
        #endif`);
      shader.fragmentShader = `varying vec3 vBW; varying vec3 vBN;
        float bh(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
        float bn(vec3 p) {
          vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(bh(i), bh(i + vec3(1, 0, 0)), f.x), mix(bh(i + vec3(0, 1, 0)), bh(i + vec3(1, 1, 0)), f.x), f.y),
                     mix(mix(bh(i + vec3(0, 0, 1)), bh(i + vec3(1, 0, 1)), f.x), mix(bh(i + vec3(0, 1, 1)), bh(i + vec3(1, 1, 1)), f.x), f.y), f.z);
        }
      ` + shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        {
          float n = bn(vBW * 3.0) * 0.6 + bn(vBW * 11.0) * 0.4;
          float hgt = 0.35 + 1.4 * smoothstep(0.0, 1.0, -vBN.z) + 0.8 * max(vBN.y, 0.0);
          float moss = smoothstep(hgt, hgt - 0.5, vBW.y + (n - 0.5) * 0.8) * smoothstep(0.35, 0.6, n + max(vBN.y, 0.0) * 0.4);
          float bl = dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15));
          vec3 mossC = mix(vec3(0.05, 0.09, 0.015), vec3(0.14, 0.2, 0.04), bn(vBW * 24.0)) * (0.5 + 1.0 * bl);
          diffuseColor.rgb = mix(diffuseColor.rgb, mossC, moss * 0.9);
        }`);
    };
    barkMat.customProgramCacheKey = () => 'bark-photo-moss';
  }

  // photoLeaves：実物の葉のスキャンで作った枝葉の房（tools/build_leaf_atlas.py）
  const leafPhoto = !!photoLeaves;
  if (leafPhoto) leafTex = photoLeaves.color;
  const leafMat = new THREE.MeshStandardMaterial({
    map: leafTex, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.75, alphaToCoverage: true,
    ...(leafPhoto ? { normalMap: photoLeaves.normal, normalScale: new THREE.Vector2(0.8, 0.8), roughness: 0.55 } : {}),
  });
  patchMaterial(leafMat, 'leaf', windPatch({ strength: 0.06, heightExpr: 'uv.y', sss: 1.3 }));
  const leafDepth = new THREE.MeshDepthMaterial({ map: leafTex, alphaTest: 0.45, depthPacking: THREE.RGBADepthPacking });

  // 位置決め：スタート近くに1本＋池のまわり
  const spots = fixedSpots ? fixedSpots.slice() : [{ x: 5, z: 16 }];
  const ok = (x, z, sep) => pondDistance(x, z) >= 13.5 && !(Math.abs(x) < 4.5 && z < -6) &&
    !spots.some((s) => Math.hypot(s.x - x, s.z - z) < sep) &&
    !avoid.some((p) => Math.hypot(p.x - x, p.z - z) < p.r + 2.5);
  // 太陽の方角に森をつくり、木漏れ日が池に差し込むようにする
  const sunA = Math.atan2(sunDir.z, sunDir.x);
  let tries = fixedSpots ? 99999 : 0;
  while (spots.length < 12 && tries++ < 6000) {
    const a = sunA + (rnd() - 0.5) * 1.3, r = 13 + rnd() * 7;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (ok(x, z, 8.5)) spots.push({ x, z });
  }
  tries = fixedSpots ? 99999 : 0;
  while (spots.length < 22 && tries++ < 6000) {
    const a = rnd() * Math.PI * 2, r = 13 + rnd() * 10;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (Math.hypot(x, z - 13) < 5) continue;
    if (!ok(x, z, 11)) continue;
    spots.push({ x, z });
  }

  const leafScale = low ? 0.55 : 1;
  const leafMatrices = [];
  const leafColors = [];
  const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpE = new THREE.Euler(), tmpS = new THREE.Vector3(), tmpP = new THREE.Vector3();
  const leafPalette = leafPhoto ? [0xffffff, 0xeef4e0, 0xf6f2d8, 0xdde8cc, 0xfff6e4] : [0x9cc06a, 0x86b45a, 0xb4c878, 0x7aa850, 0xc8cf7a];

  function addCluster(center, radius, n) {
    n = Math.round(n * leafScale * (leafPhoto ? 1.6 : 1));
    for (let i = 0; i < n; i++) {
      tmpP.set(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1);
      if (tmpP.lengthSq() > 1) { i--; continue; }
      tmpP.y *= 0.65;
      tmpP.multiplyScalar(radius).add(center);
      tmpE.set(rnd() * Math.PI * 2, rnd() * Math.PI * 2, rnd() * Math.PI * 2);
      tmpQ.setFromEuler(tmpE);
      const s = leafPhoto ? 0.8 + rnd() * 0.6 : 1.3 + rnd() * 0.9;
      tmpS.set(s, s, s);
      leafMatrices.push(tmpM.compose(tmpP, tmpQ, tmpS).clone());
      leafColors.push(new THREE.Color(leafPalette[Math.floor(rnd() * leafPalette.length)]));
    }
  }

  const trunks = [];
  if (!fixedSpots) spots.push({ x: -5.5, z: -19 }, { x: 5.8, z: -23 }); // 出口の門の木
  for (const { x, z } of spots) {
    const H = 20 + rnd() * 10;
    const R = (0.85 + rnd() * 0.55) * trunkScale;
    const ph = rnd() * 10, ph2 = rnd() * 10;
    const lx = (rnd() - 0.5) * 2.4, lz = (rnd() - 0.5) * 2.4;
    const base = heightAt(x, z) - 0.6;
    const trunkPath = (t, out) => out.set(
      x + Math.sin(t * 2.3 + ph) * 0.35 * t + lx * t * t,
      base + t * H,
      z + Math.cos(t * 1.9 + ph) * 0.35 * t + lz * t * t,
    );
    const trunkRadius = (t, th) => {
      const hh = t * H;
      const flare = 1 + 1.1 * Math.exp(-hh / 0.9);
      const roots = 1 + 0.5 * Math.pow(Math.max(0, Math.cos(5 * th + ph2)), 3) * Math.exp(-hh / 1.4);
      const bump = 1 + 0.05 * noise(Math.cos(th) * 1.5, hh * 0.6, Math.sin(th) * 1.5);
      return R * (1 - 0.6 * t) * flare * roots * bump;
    };
    const parts = [tubeGeometry(trunkPath, trunkRadius, { lenSegs: 56, radSegs: 36, uRepeat: tile ? Math.max(1, Math.round((2 * Math.PI * R * 1.3) / tile)) : Math.round(R * 6), vScale: tile ? 1 / tile : 0.6 })];

    // 枝
    const nb = 5 + Math.floor(rnd() * 3);
    const start = new THREE.Vector3(), dir = new THREE.Vector3(), end = new THREE.Vector3();
    for (let b = 0; b < nb; b++) {
      const t0 = 0.38 + (b / nb) * 0.45 + rnd() * 0.05;
      trunkPath(t0, start);
      const a = rnd() * Math.PI * 2;
      dir.set(Math.cos(a), 0.45 + rnd() * 0.6, Math.sin(a)).normalize();
      const L = 5.5 + rnd() * 4;
      const br = R * (1 - 0.6 * t0) * 0.42;
      const s0 = start.clone(), d0 = dir.clone();
      const droop = 0.4 + rnd() * 0.6;
      const path = (t, out) => out.copy(s0).addScaledVector(d0, t * L).add(tmpP.set(0, -Math.sin(t * Math.PI) * droop * 0.5 + t * t * 0.6, 0));
      const rad = (t) => br * (1 - 0.72 * t);
      parts.push(tubeGeometry(path, rad, { lenSegs: 16, radSegs: 14, uRepeat: tile ? 1 : 2, vScale: tile ? 1 / tile : 0.6 }));
      path(1, end);
      addCluster(end, 3.0 + rnd() * 1.2, 420);
      path(0.6, end);
      addCluster(end, 2.2, 200);
    }
    trunkPath(1, end);
    addCluster(end.add(tmpP.set(0, 0.8, 0)), 4.2, 640);

    // 地面を這う根：幹の根張りの出っ張りから外へのび、半分ほど土に埋まる
    if (tile) {
      const g0 = heightAt(x, z);
      const nr = 5 + Math.floor(rnd() * 3);
      for (let k = 0; k < nr; k++) {
        const th = (Math.PI * 2 * k - ph2) / 5 + (k >= 5 ? Math.PI / 5 : 0) + (rnd() - 0.5) * 0.3;
        const dirX = Math.cos(th), dirZ = -Math.sin(th);
        const L = R * (2.2 + rnd() * 2.6);
        const r0 = R * (0.32 + rnd() * 0.12);
        const wig = rnd() * 10;
        const rootPath = (t, out) => {
          const d = R * 0.7 + t * L;
          const side = Math.sin(t * 5 + wig) * 0.12 * L * t;
          const px = x + dirX * d - dirZ * side, pz = z + dirZ * d + dirX * side;
          const r = r0 * (1 - 0.85 * t);
          // 付け根は幹から盛り上がり、先へ行くほど土にもぐる
          return out.set(px, heightAt(px, pz) + r * (0.55 - 0.9 * t) + (1 - t) ** 3 * R * 0.5, pz);
        };
        // 草原への小道と、池のまわりの歩ける帯は横切らない（通り道をふさがない）
        const _rp = new THREE.Vector3();
        let blocks = false;
        for (let q = 0; q <= 12 && !blocks; q++) {
          rootPath(q / 12, _rp);
          blocks = pathFactor(_rp.x, _rp.z) > 0.15 || pondDistance(_rp.x, _rp.z) < WALK_PD + 0.1;
        }
        if (blocks) continue;
        parts.push(tubeGeometry(rootPath, (t) => r0 * (1 - 0.85 * t) * (1 + 0.08 * Math.sin(t * 23 + wig)),
          { lenSegs: 24, radSegs: 10, uRepeat: 1, vScale: 1 / tile }));
      }
    }

    const geo = mergeGeometries(parts);
    const mesh = new THREE.Mesh(geo, barkMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    colliders.push(mesh);
    stampGrass(x, z, R * 2.6, 0.15);
    trunks.push({ x, z, r: R * 2, mesh, path: trunkPath, H });
  }

  const leaves = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), leafMat, leafMatrices.length);
  leafMatrices.forEach((m, i) => { leaves.setMatrixAt(i, m); leaves.setColorAt(i, leafColors[i]); });
  leaves.castShadow = true;
  leaves.receiveShadow = true;
  leaves.customDepthMaterial = leafDepth;
  leaves.computeBoundingSphere();
  scene.add(leaves);

  if (mushrooms) createMushrooms(scene, colliders, trunks, rnd, plants);
  createForest(scene, rnd, forestR, forestKeep ? false : fixedSpots ? 2.2 : true, leafPhoto ? { leafMat, leafDepth, barkMat, low } : null, forestKeep);
  trunks.leafMat = leafMat;
  trunks.leafDepth = leafDepth;
  return trunks;
}

// 足場になるキノコ
// 歩ける帯に置くキノコ（spots: {x, z, s}）
export function createMushroomsAt(scene, colliders, spots, plants) {
  const mat = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.5, clearcoat: 0.5, clearcoatRoughness: 0.35, side: THREE.DoubleSide });
  const rnd = mulberry32(606);
  for (const p of spots) {
    const m = new THREE.Mesh(rnd() < 0.55 ? plants.geo.mushroom_a : plants.geo.mushroom_b, mat);
    m.scale.setScalar(0.19 * p.s);
    m.position.set(p.x, heightAt(p.x, p.z) - 0.01, p.z);
    m.rotation.set((rnd() - 0.5) * 0.2, rnd() * 6, (rnd() - 0.5) * 0.2);
    m.castShadow = m.receiveShadow = true;
    scene.add(m);
    m.updateMatrixWorld(true);
    colliders.push(m);
  }
}

function createMushrooms(scene, colliders, trunks, rnd, plants = null) {
  const bMat = plants ? new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.5, clearcoat: 0.5, clearcoatRoughness: 0.35, side: THREE.DoubleSide }) : null;
  const capMat = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.45, clearcoat: 0.6, clearcoatRoughness: 0.3 });
  const stemMat = new THREE.MeshStandardMaterial({ color: 0xece4cf, roughness: 0.8 });
  const n2 = createNoise2D(rnd);
  for (const t of trunks) {
    const n = 3 + Math.floor(rnd() * 4);
    for (let i = 0; i < n; i++) {
      const a = rnd() * Math.PI * 2, d = t.r * 0.7 + 0.4 + rnd() * 1.6;
      const x = t.x + Math.cos(a) * d, z = t.z + Math.sin(a) * d;
      if (heightAt(x, z) < 0.04) continue;
      const s = 0.6 + rnd() * 0.9;
      const stemH = 0.16 * s, capR = 0.11 * s;
      if (plants) {
        // Blender 製：ひだ・つば・根元のふくらみのあるベニテングタケ（高さ約1を縮める）
        const m = new THREE.Mesh(rnd() < 0.55 ? plants.geo.mushroom_a : plants.geo.mushroom_b, bMat);
        m.scale.setScalar(0.19 * s);
        m.position.set(x, heightAt(x, z) - 0.01, z);
        m.rotation.set((rnd() - 0.5) * 0.2, rnd() * 6, (rnd() - 0.5) * 0.2);
        m.castShadow = m.receiveShadow = true;
        scene.add(m);
        m.updateMatrixWorld(true);
        colliders.push(m);
        continue;
      }
      const g = new THREE.Group();
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(capR * 0.28, capR * 0.36, stemH, 14), stemMat);
      stem.position.y = stemH / 2;
      const capGeo = new THREE.SphereGeometry(capR, 28, 14, 0, Math.PI * 2, 0, Math.PI * 0.55);
      capGeo.scale(1, 0.62, 1);
      const cp = capGeo.attributes.position;
      const col = new Float32Array(cp.count * 3);
      const red = new THREE.Color(0xc2321c), white = new THREE.Color(0xf4efe0), c = new THREE.Color();
      for (let k = 0; k < cp.count; k++) {
        const spot = n2(cp.getX(k) * 90 + i * 7, cp.getZ(k) * 90 + cp.getY(k) * 40) > 0.62 ? 1 : 0;
        c.copy(red).lerp(white, spot * 0.9);
        col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b;
      }
      capGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const cap = new THREE.Mesh(capGeo, capMat);
      cap.position.y = stemH * 0.92;
      const gill = new THREE.Mesh(new THREE.CircleGeometry(capR * 0.97, 28), stemMat);
      gill.rotation.x = Math.PI / 2;
      gill.position.y = stemH * 0.92 + capR * 0.62 * Math.cos(Math.PI * 0.55) + 0.001;
      g.add(stem, cap, gill);
      g.position.set(x, heightAt(x, z) - 0.02, z);
      g.rotation.set((rnd() - 0.5) * 0.25, rnd() * 6, (rnd() - 0.5) * 0.25);
      for (const m of [stem, cap]) { m.castShadow = true; m.receiveShadow = true; colliders.push(m); }
      scene.add(g);
    }
  }
}

// 外周の丘に並ぶ遠景の森（軽量）
// keep(x, z)：森を置いてよい場所（バス停では歩道のうしろだけ）
function createForest(scene, rnd, [r0, r1] = [18, 28], exitGap = true, photo = null, keep = null) {
  if (photo) return createPhotoForest(scene, rnd, [r0, r1], exitGap, photo, keep);
  const count = 900;
  let keepTries = 0;
  const trunkGeo = new THREE.CylinderGeometry(0.25, 0.45, 1, 6);
  trunkGeo.translate(0, 0.5, 0);
  let crownGeo = new THREE.IcosahedronGeometry(1, 4);
  crownGeo.deleteAttribute('normal');
  crownGeo.deleteAttribute('uv');
  crownGeo = mergeVertices(crownGeo);
  const noise = createNoise3D(rnd);
  const p = crownGeo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const r = 1 + noise(x * 1.6, y * 1.6, z * 1.6) * 0.25 + noise(x * 5, y * 5, z * 5) * 0.06;
    p.setXYZ(i, x * r, y * r * 1.15, z * r);
  }
  crownGeo.computeVertexNormals();
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3d30, roughness: 1 });
  const crownMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
  const crowns = new THREE.InstancedMesh(crownGeo, crownMat, count * 3);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), v = new THREE.Vector3();
  const pal = [0x26391b, 0x2f4520, 0x384f24, 0x223419, 0x3f5126];
  const col = new THREE.Color();
  let ci = 0;
  for (let i = 0; i < count; i++) {
    const a = rnd() * Math.PI * 2;
    const r = r0 + Math.pow(rnd(), 0.7) * (r1 - r0);
    let x = Math.cos(a) * r; const z = Math.sin(a) * r;
    const gw = typeof exitGap === 'number' ? exitGap : 5.5;
    if (exitGap && Math.abs(x) < gw && z < -gw * 1.4) x += x < 0 ? -gw * 1.3 : gw * 1.3; // 北の出口通路を空ける
    if (keep && !keep(x, z) && ++keepTries < 50000) { i--; continue; }
    const h = heightAt(x, z);
    const H = 15 + rnd() * 11;
    q.identity();
    trunks.setMatrixAt(i, m.compose(v.set(x, h - 0.5, z), q, s.set(1 + H * 0.05, H * 0.75, 1 + H * 0.05)));
    for (let k = 0; k < 3; k++) {
      const cr = H * (0.3 - k * 0.06) * (0.8 + rnd() * 0.4);
      q.setFromEuler(new THREE.Euler(0, rnd() * 6, 0));
      const off = k === 0 ? 0 : H * 0.18;
      crowns.setMatrixAt(ci, m.compose(v.set(x + (rnd() - 0.5) * off * 2, h + H * (0.66 + k * 0.17), z + (rnd() - 0.5) * off * 2), q, s.set(cr, cr * 0.85, cr)));
      col.setHex(pal[Math.floor(rnd() * pal.length)]);
      crowns.setColorAt(ci++, col);
    }
  }
  trunks.receiveShadow = crowns.receiveShadow = true;
  scene.add(trunks, crowns);
}

// 写真素材の遠景の森：樹皮を巻いた幹と、実物の葉の房を集めた樹冠
function createPhotoForest(scene, rnd, [r0, r1], exitGap, { leafMat, leafDepth, barkMat, low }, keep = null) {
  const count = low ? 220 : 420;
  let keepTries = 0;
  const trunkGeo = new THREE.CylinderGeometry(0.62, 1, 1, 14, 1, true);
  trunkGeo.translate(0, 0.5, 0);
  // 樹皮の模様が引きのばされないよう、UV を実寸（太さ 0.5m・高さ 20m 前後）に合わせる
  const uv = trunkGeo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2, uv.getY(i) * 9);
  // 遠景の幹は霧で明るく浮くので、樹皮を暗めに
  const farBark = barkMat.clone();
  farBark.onBeforeCompile = barkMat.onBeforeCompile;
  farBark.customProgramCacheKey = barkMat.customProgramCacheKey;
  farBark.color.set(0x8a8076);
  const trunks = new THREE.InstancedMesh(trunkGeo, farBark, count);
  const cardsPer = low ? 24 : 40;
  const leaves = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), leafMat, count * 3 * cardsPer);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), v = new THREE.Vector3(), c = new THREE.Vector3();
  const col = new THREE.Color();
  const pal = [0x9aa888, 0x8c9c7a, 0xa4ac8c, 0x7f906c];
  let li = 0;
  for (let i = 0; i < count; i++) {
    const a = rnd() * Math.PI * 2;
    const r = r0 + Math.pow(rnd(), 0.7) * (r1 - r0);
    let x = Math.cos(a) * r; const z = Math.sin(a) * r;
    const gw = typeof exitGap === 'number' ? exitGap : 5.5;
    if (exitGap && Math.abs(x) < gw && z < -gw * 1.4) x += x < 0 ? -gw * 1.3 : gw * 1.3;
    if (keep && !keep(x, z) && ++keepTries < 50000) { i--; continue; }
    const h = heightAt(x, z);
    const H = 15 + rnd() * 11;
    const R = 0.25 + rnd() * 0.25;
    q.setFromEuler(e.set((rnd() - 0.5) * 0.04, rnd() * 6.28, (rnd() - 0.5) * 0.04));
    trunks.setMatrixAt(i, m.compose(v.set(x, h - 0.3, z), q, s.set(R, H * 0.8, R)));
    for (let k = 0; k < 3; k++) {
      const cr = H * (0.24 - k * 0.04) * (0.8 + rnd() * 0.4);
      c.set(x + (rnd() - 0.5) * H * 0.2, h + H * (0.68 + k * 0.14), z + (rnd() - 0.5) * H * 0.2);
      for (let j = 0; j < cardsPer; j++) {
        v.set(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1);
        if (v.lengthSq() > 1) { j--; continue; }
        v.y *= 0.6;
        v.multiplyScalar(cr).add(c);
        q.setFromEuler(e.set(rnd() * 6.28, rnd() * 6.28, rnd() * 6.28));
        const sc = 2.2 + rnd() * 1.8;
        leaves.setMatrixAt(li, m.compose(v, q, s.set(sc, sc, sc)));
        leaves.setColorAt(li++, col.setHex(pal[Math.floor(rnd() * pal.length)]));
      }
    }
  }
  leaves.count = li;
  trunks.receiveShadow = true;
  leaves.receiveShadow = true;
  leaves.customDepthMaterial = leafDepth;
  leaves.computeBoundingSphere();
  scene.add(trunks, leaves);
}
