// 地形：池を囲む草原と、外周の丘
import * as THREE from 'three';
import { createNoise2D, mulberry32, fbm2, smoothstep } from '../noise.js';

export const WATER_Y = 0;
export const TERRAIN_SIZE = 520;
export const TERRAIN_SEG = 512;
const N = TERRAIN_SEG + 1;
const CELL = TERRAIN_SIZE / TERRAIN_SEG;

const rnd = mulberry32(20241);
const nWarp = createNoise2D(rnd);
const nRoll = createNoise2D(rnd);
const nMid = createNoise2D(rnd);
const nFine = createNoise2D(rnd);
const nRim = createNoise2D(rnd);
const nCol = createNoise2D(rnd);
const nCol2 = createNoise2D(rnd);

// マップ切り替え（池／草原）。地形を作る前に main が決める
let activeMap = 'pond';
export function setActiveMap(m) { activeMap = m; }
export function clampRadius(x, z) {
  if (activeMap === 'meadow') return 115;
  return (Math.abs(x) < 4.5 && z < 0) ? 30 : 20; // 北の出口通路だけ少し先まで
}

export function pondDistance(x, z) {
  return Math.hypot(x, z * 1.15) + nWarp(x * 0.035, z * 0.035) * 3.2;
}

function pondHeightAt(x, z) {
  const r = Math.hypot(x, z);
  let h = 0.8;
  h += (fbm2(nRoll, x * 0.011, z * 0.011, 4) * 0.5 + 0.5) * 2.0 * smoothstep(10, 20, r);
  h += fbm2(nMid, x * 0.045, z * 0.045, 3) * 0.35;
  h += nFine(x * 0.17, z * 0.17) * 0.07;
  const t = smoothstep(13, 5, pondDistance(x, z));
  h = h * (1 - t) + (-2.4 + nFine(x * 0.08, z * 0.08) * 0.3) * t;
  const rim = smoothstep(16, 30, r);
  h += rim * rim * 15 * (0.65 + 0.5 * (fbm2(nRim, x * 0.006, z * 0.006, 3) * 0.5 + 0.5));
  // 北の出口：尾根を貫く森の通路（スタート地点の反対側）
  if (z < -4) {
    const cf = smoothstep(-4, -9, z) * (1 - smoothstep(2.0, 5.0, Math.abs(x)));
    if (cf > 0) {
      const t = Math.min(1, (-z - 6) / 20);
      const pathH = 1.0 + Math.sin(t * Math.PI) * 1.6;
      h = h * (1 - cf) + pathH * cf;
    }
  }
  return h;
}

// 草原の地形：なだらかな丘と、遠くを囲む尾根
function meadowHeightAt(x, z) {
  const r = Math.hypot(x, z);
  let h = 1.0;
  h += (fbm2(nRoll, x * 0.02, z * 0.02, 4) * 0.5 + 0.5) * 3.0 * smoothstep(6, 40, r);
  h += fbm2(nMid, x * 0.06, z * 0.06, 3) * 0.5;
  h += nFine(x * 0.17, z * 0.17) * 0.07;
  const rim = smoothstep(130, 230, r);
  h += rim * rim * 38 * (0.65 + 0.5 * (fbm2(nRim, x * 0.006, z * 0.006, 3) * 0.5 + 0.5));
  return h;
}

export function heightAt(x, z) {
  return activeMap === 'meadow' ? meadowHeightAt(x, z) : pondHeightAt(x, z);
}

// 草シェーダー用データ：R=高さ G=草の密度 B=枯れ具合（地形の頂点と1対1）
const grassData = new Float32Array(N * N * 4);

// 中心部だけ細かいメッシュにして、カエル目線でも起伏がなめらかに見えるようにする
export const INNER_HALF = CELL * 79; // 外側メッシュの頂点にぴったり合わせる（約80m）
const UV_SCALE = 1 / 2.5; // 地面ディテールの繰り返し（ワールド座標）

const cLush = new THREE.Color(0x34501f), cGrass = new THREE.Color(0x4c6a28), cDry = new THREE.Color(0x7d7a40);
const cDirt = new THREE.Color(0x6b5639), cMud = new THREE.Color(0x372f22), cRock = new THREE.Color(0x77746a);
const cForest = new THREE.Color(0x34442a);

function groundColor(x, z, h, ny, c) {
  const r = Math.hypot(x, z);
  if (activeMap === 'meadow') {
    c.copy(cLush).lerp(cGrass, nCol(x * 0.03, z * 0.03) * 0.5 + 0.5);
    c.lerp(cDry, smoothstep(-0.2, 0.6, nCol2(x * 0.012, z * 0.012)) * 0.6);
    c.lerp(cDirt, smoothstep(0.35, 0.1, h));
    c.lerp(cRock, smoothstep(0.82, 0.62, ny));
    return c;
  }
  c.copy(cLush).lerp(cGrass, nCol(x * 0.03, z * 0.03) * 0.5 + 0.5);
  c.lerp(cDry, smoothstep(-0.2, 0.6, nCol2(x * 0.012, z * 0.012)) * 0.55);
  c.lerp(cDirt, smoothstep(0.5, 0.12, h));
  c.lerp(cMud, smoothstep(0.05, -0.6, h));
  c.lerp(cForest, smoothstep(14, 24, r) * 0.7);
  c.lerp(cRock, smoothstep(0.82, 0.62, ny));
  return c;
}

function gridGeometry(size, seg, cx, cz, skirt) {
  // skirt: 外周にもう1列、少し下げた頂点を足して継ぎ目の隙間を隠す
  const extra = skirt ? 1 : 0;
  const step = size / seg;
  const n = seg + 1 + extra * 2;
  const geo = new THREE.PlaneGeometry(step * (n - 1), step * (n - 1), n - 1, n - 1);
  geo.rotateX(-Math.PI / 2);
  geo.translate(cx, 0, cz);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      const x = pos.getX(k), z = pos.getZ(k);
      const edge = skirt && (i === 0 || j === 0 || i === n - 1 || j === n - 1);
      pos.setY(k, heightAt(x, z) - (edge ? 0.5 : 0));
      uv.setXY(k, x * UV_SCALE, z * UV_SCALE);
    }
  }
  geo.computeVertexNormals();
  if (skirt) {
    // スカートに引っぱられた外周の法線を、地形の傾きから直接求め直す
    const nor = geo.attributes.normal, v = new THREE.Vector3();
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      if (!(i <= 1 || j <= 1 || i >= n - 2 || j >= n - 2)) continue;
      const k = j * n + i, x = pos.getX(k), z = pos.getZ(k), e = step;
      v.set(heightAt(x - e, z) - heightAt(x + e, z), 2 * e, heightAt(x, z - e) - heightAt(x, z + e)).normalize();
      nor.setXYZ(k, v.x, v.y, v.z);
    }
  }
  return geo;
}

function paint(geo) {
  const pos = geo.attributes.position, nor = geo.attributes.normal;
  const colors = new Float32Array(pos.count * 3), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    groundColor(pos.getX(i), pos.getZ(i), pos.getY(i), nor.getY(i), c);
    colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

export function createTerrain(detail, { innerSeg = 512 } = {}) {
  // 外側：1m 間隔。草のデータもここから作る
  const outer = gridGeometry(TERRAIN_SIZE, TERRAIN_SEG, 0, 0, false);
  const pos = outer.attributes.position, nor = outer.attributes.normal;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i), h = pos.getY(i), ny = nor.getY(i);
    const r = Math.hypot(x, z);
    let d = smoothstep(0.1, 0.4, h) * smoothstep(0.72, 0.9, ny);
    d *= 0.55 + 0.45 * smoothstep(-0.35, 0.35, fbm2(nCol, x * 0.07, z * 0.07, 2));
    d *= activeMap === 'meadow' ? 1 - smoothstep(80, 130, r) : 1 - smoothstep(13, 20, r);
    grassData[i * 4] = h;
    grassData[i * 4 + 1] = d;
    grassData[i * 4 + 2] = smoothstep(-0.2, 0.6, nCol2(x * 0.012, z * 0.012));
    grassData[i * 4 + 3] = 1;
  }
  paint(outer);
  // 中心部の三角形を抜く
  const idx = outer.index.array, keep = [];
  for (let t = 0; t < idx.length; t += 3) {
    let cx = 0, cz = 0;
    for (let k = 0; k < 3; k++) { cx += pos.getX(idx[t + k]); cz += pos.getZ(idx[t + k]); }
    cx /= 3; cz /= 3;
    if (Math.abs(cx) < INNER_HALF && Math.abs(cz) < INNER_HALF) continue;
    keep.push(idx[t], idx[t + 1], idx[t + 2]);
  }
  outer.setIndex(keep);
  // 穴の縁をわずかに下げ、内側メッシュとの継ぎ目に空が透けないようにする
  const lim = INNER_HALF + CELL * 0.5;
  for (let i = 0; i < pos.count; i++) {
    const ax = Math.abs(pos.getX(i)), az = Math.abs(pos.getZ(i));
    if (ax < lim && az < lim && (ax > INNER_HALF - 0.01 || az > INNER_HALF - 0.01)) pos.setY(i, pos.getY(i) - 0.05);
  }

  // 内側：細かいメッシュ
  const inner = gridGeometry(INNER_HALF * 2, innerSeg, 0, 0, true);
  paint(inner);

  for (const t of [detail.map, detail.normal]) t.repeat.set(1, 1);
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: detail.map,
    normalMap: detail.normal,
    normalScale: new THREE.Vector2(0.3, 0.3),
    roughness: 0.95,
  });
  return [outer, inner].map((g, i) => {
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    mesh.name = i ? 'terrain-inner' : 'terrain-outer';
    return mesh;
  });
}

// 岩や木の根元には草を生やさない
export function stampGrass(x, z, radius, keep = 0) {
  const half = TERRAIN_SIZE / 2;
  const i0 = Math.max(0, Math.floor((x - radius + half) / CELL));
  const i1 = Math.min(N - 1, Math.ceil((x + radius + half) / CELL));
  const j0 = Math.max(0, Math.floor((z - radius + half) / CELL));
  const j1 = Math.min(N - 1, Math.ceil((z + radius + half) / CELL));
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const px = -half + i * CELL, pz = -half + j * CELL;
      const f = smoothstep(radius * 0.7, radius, Math.hypot(px - x, pz - z));
      grassData[(j * N + i) * 4 + 1] *= Math.max(keep, f);
    }
  }
}

export function grassDensityAt(x, z) {
  const half = TERRAIN_SIZE / 2;
  const i = Math.round((x + half) / CELL), j = Math.round((z + half) / CELL);
  if (i < 0 || j < 0 || i >= N || j >= N) return 0;
  return grassData[(j * N + i) * 4 + 1];
}

export function buildGrassTexture() {
  const half = new Uint16Array(N * N * 4);
  for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(grassData[i]);
  const tex = new THREE.DataTexture(half, N, N, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}
