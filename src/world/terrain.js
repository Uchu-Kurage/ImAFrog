// 地形：池を囲む草原と、外周の丘
import * as THREE from 'three';
import { createNoise2D, mulberry32, fbm2, smoothstep } from '../noise.js';

export const WATER_Y = 0;
// 池のマップは小さな庭池（半径約6m）。地形の範囲と解像度もマップごとに切り替える
export let TERRAIN_SIZE = 520;
export const TERRAIN_SEG = 512;
const N = TERRAIN_SEG + 1;
let CELL = TERRAIN_SIZE / TERRAIN_SEG;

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
export function setActiveMap(m) {
  activeMap = m;
  TERRAIN_SIZE = m === 'meadow' ? 520 : 64;
  CELL = TERRAIN_SIZE / TERRAIN_SEG;
  INNER_HALF = m === 'meadow' ? CELL * 79 : CELL * 64; // 池は中心±8mを約3cm間隔に
}
export function getActiveMap() { return activeMap; }
export function clampRadius(x, z) {
  if (activeMap === 'meadow') return 115;
  // 北の小道（草原へ続く）だけ先まで行ける
  return pathFactor(x, z) > 0.5 && z < 0 ? 17 : 6;
}

// 池の北から土手を抜けて草原へ向かう小道（0..1）
export function pathFactor(x, z) {
  if (activeMap === 'meadow' || z > -1.5) return 0;
  const cx = Math.sin(z * 0.35) * 0.35; // ゆるく蛇行
  return smoothstep(-1.5, -2.6, z) * (1 - smoothstep(0.45, 0.85, Math.abs(x - cx)));
}

// 池の縁の砂利の帯（0..1）
export function gravelFactor(x, z) {
  if (activeMap === 'meadow') return 0;
  const pd = pondDistance(x, z);
  return smoothstep(1.3, 1.75, pd) * (1 - smoothstep(2.55, 2.85, pd + nFine(x * 3, z * 3) * 0.12));
}

export function pondDistance(x, z) {
  return Math.hypot(x, z * 1.15) + nWarp(x * 0.45, z * 0.45) * 0.3;
}

// 小さな庭池：幅約4mの池と、低い岸辺。半径6mの外は土手が立ち上がって囲む
function pondHeightAt(x, z) {
  const r = Math.hypot(x, z);
  let h = 0.12;
  h += fbm2(nMid, x * 0.35, z * 0.35, 3) * 0.05;
  h += nFine(x * 2.5, z * 2.5) * 0.008;
  const t = smoothstep(2.4, 1.0, pondDistance(x, z));
  h = h * (1 - t) + (-0.45 + nFine(x * 0.8, z * 0.8) * 0.05) * t;
  const rim = smoothstep(5.8, 14, r);
  h += rim * rim * 3.0 * (0.7 + 0.5 * (fbm2(nRim, x * 0.12, z * 0.12, 3) * 0.5 + 0.5));
  // 小道：土手を切り通して、ゆるやかに上っていく
  const pf = pathFactor(x, z);
  if (pf > 0) {
    const pathH = 0.12 + smoothstep(-3, -17, z) * 0.9 + nFine(x * 2, z * 2) * 0.01;
    h = h * (1 - pf) + pathH * pf;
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
export let INNER_HALF = CELL * 79; // 外側メッシュの頂点にぴったり合わせる
const UV_SCALE = 1 / 2.5; // 地面ディテールの繰り返し（ワールド座標）

const cLush = new THREE.Color(0x34501f), cGrass = new THREE.Color(0x4c6a28), cDry = new THREE.Color(0x7d7a40);
const cDirt = new THREE.Color(0x6b5639), cMud = new THREE.Color(0x372f22), cRock = new THREE.Color(0x77746a);
const cForest = new THREE.Color(0x34442a);
const cGravel = new THREE.Color(0x9a9282), cGravelD = new THREE.Color(0x5a5348), cGravelW = new THREE.Color(0x7a6a52);
const cPath = new THREE.Color(0x6a5a42);
const _g = new THREE.Color();

function groundColor(x, z, h, ny, c) {
  const r = Math.hypot(x, z);
  if (activeMap === 'meadow') {
    c.copy(cLush).lerp(cGrass, nCol(x * 0.03, z * 0.03) * 0.5 + 0.5);
    c.lerp(cDry, smoothstep(-0.2, 0.6, nCol2(x * 0.012, z * 0.012)) * 0.6);
    c.lerp(cDirt, smoothstep(0.35, 0.1, h));
    c.lerp(cRock, smoothstep(0.82, 0.62, ny));
    return c;
  }
  c.copy(cLush).lerp(cGrass, nCol(x * 0.4, z * 0.4) * 0.5 + 0.5);
  c.lerp(cDry, smoothstep(-0.2, 0.6, nCol2(x * 0.15, z * 0.15)) * 0.4);
  c.lerp(cDirt, smoothstep(0.07, 0.02, h));
  c.lerp(cMud, smoothstep(0.0, -0.12, h));
  c.lerp(cForest, smoothstep(5, 8, r) * 0.7);
  c.lerp(cMud, smoothstep(0.75, 0.5, ny) * 0.5); // 急な土手は湿った土と落ち葉の色
  // 池の縁の砂利（細かい粒で明暗がまだらに）
  const gv = gravelFactor(x, z);
  if (gv > 0) {
    const n = nFine(x * 38, z * 38) * 0.5 + 0.5, n2 = nCol(x * 11, z * 11) * 0.5 + 0.5;
    _g.copy(cGravelD).lerp(cGravel, n).lerp(cGravelW, n2 * 0.35);
    c.lerp(_g, gv);
  }
  // 小道：踏み固められた土に小石まじり
  const pf = pathFactor(x, z);
  if (pf > 0) c.lerp(_g.copy(cPath).lerp(cGravel, smoothstep(0.55, 0.9, nFine(x * 30, z * 30) * 0.5 + 0.5) * 0.6), pf * 0.9);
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
    const meadow = activeMap === 'meadow';
    let d = (meadow ? smoothstep(0.1, 0.4, h) : smoothstep(0.03, 0.08, h)) * smoothstep(0.72, 0.9, ny);
    d *= 0.55 + 0.45 * smoothstep(-0.35, 0.35, fbm2(nCol, x * (meadow ? 0.07 : 0.6), z * (meadow ? 0.07 : 0.6), 2));
    d *= meadow ? 1 - smoothstep(80, 130, r) : 1 - smoothstep(6, 9, r);
    if (!meadow) d = Math.max(d, 0) * (1 - gravelFactor(x, z)) * (1 - 0.85 * pathFactor(x, z));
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
