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

export function pondDistance(x, z) {
  return Math.hypot(x, z * 1.15) + nWarp(x * 0.035, z * 0.035) * 6;
}

export function heightAt(x, z) {
  const r = Math.hypot(x, z);
  let h = 0.8;
  h += (fbm2(nRoll, x * 0.011, z * 0.011, 4) * 0.5 + 0.5) * 4.5 * smoothstep(22, 75, r);
  h += fbm2(nMid, x * 0.045, z * 0.045, 3) * 0.35;
  h += nFine(x * 0.17, z * 0.17) * 0.07;
  const t = smoothstep(25, 9, pondDistance(x, z));
  h = h * (1 - t) + (-2.4 + nFine(x * 0.08, z * 0.08) * 0.3) * t;
  const rim = smoothstep(95, 230, r);
  h += rim * rim * 42 * (0.65 + 0.5 * (fbm2(nRim, x * 0.006, z * 0.006, 3) * 0.5 + 0.5));
  return h;
}

// 草シェーダー用データ：R=高さ G=草の密度 B=枯れ具合（地形の頂点と1対1）
const grassData = new Float32Array(N * N * 4);

export function createTerrain(detail) {
  const geo = new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE, TERRAIN_SEG, TERRAIN_SEG);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setY(i, heightAt(pos.getX(i), pos.getZ(i)));
  geo.computeVertexNormals();
  const nor = geo.attributes.normal;

  const colors = new Float32Array(pos.count * 3);
  const cLush = new THREE.Color(0x34501f), cGrass = new THREE.Color(0x4c6a28), cDry = new THREE.Color(0x7d7a40);
  const cDirt = new THREE.Color(0x6b5639), cMud = new THREE.Color(0x372f22), cRock = new THREE.Color(0x77746a);
  const cForest = new THREE.Color(0x34442a);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i), h = pos.getY(i), ny = nor.getY(i);
    const r = Math.hypot(x, z);
    c.copy(cLush).lerp(cGrass, nCol(x * 0.03, z * 0.03) * 0.5 + 0.5);
    const dry = smoothstep(-0.2, 0.6, nCol2(x * 0.012, z * 0.012));
    c.lerp(cDry, dry * 0.55);
    c.lerp(cDirt, smoothstep(0.5, 0.12, h));
    c.lerp(cMud, smoothstep(0.05, -0.6, h));
    c.lerp(cForest, smoothstep(110, 170, r) * 0.7);
    c.lerp(cRock, smoothstep(0.82, 0.62, ny));
    colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;

    let d = smoothstep(0.1, 0.4, h) * smoothstep(0.72, 0.9, ny);
    d *= 0.55 + 0.45 * smoothstep(-0.35, 0.35, fbm2(nCol, x * 0.07, z * 0.07, 2));
    d *= 1 - smoothstep(130, 170, r);
    grassData[i * 4] = h;
    grassData[i * 4 + 1] = d;
    grassData[i * 4 + 2] = dry;
    grassData[i * 4 + 3] = 1;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const rep = TERRAIN_SIZE / 3.5;
  for (const t of [detail.map, detail.normal]) t.repeat.set(rep, rep);
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: detail.map,
    normalMap: detail.normal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.95,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  return mesh;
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
