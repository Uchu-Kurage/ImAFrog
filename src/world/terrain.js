// 地形：池を囲む草原と、外周の丘
import * as THREE from 'three';
import { createNoise2D, mulberry32, fbm2, smoothstep } from '../noise.js';

export const WATER_Y = 0;
// 池のマップは小さな庭池（半径約6m）。地形の範囲と解像度もマップごとに切り替える
export let TERRAIN_SIZE = 520;
// 外側の地形の分割数（池は小さいマップなので粗く、草原は広いので細かく）
export let TERRAIN_SEG = 512;
let N = TERRAIN_SEG + 1;
let CELL = TERRAIN_SIZE / TERRAIN_SEG;

const rnd = mulberry32(20241);
const nWarp = createNoise2D(rnd);
const nRoll = createNoise2D(rnd);
const nMid = createNoise2D(rnd);
const nFine = createNoise2D(rnd);
const nRim = createNoise2D(rnd);
const nCol = createNoise2D(rnd);
const nCol2 = createNoise2D(rnd);

// マップ切り替え（池／草原／バス停）。地形を作る前に main が決める
let activeMap = 'pond';
// 草原とバス停は、開けた丘の地形を共有する
const isOpen = () => activeMap !== 'pond';
export function setActiveMap(m) {
  activeMap = m;
  const open = m !== 'pond';
  TERRAIN_SIZE = open ? 520 : 64;
  TERRAIN_SEG = open ? 512 : 192;
  N = TERRAIN_SEG + 1;
  grassData = new Float32Array(N * N * 4);
  CELL = TERRAIN_SIZE / TERRAIN_SEG;
  // 中心部（細かいメッシュ）の範囲：外側の頂点にそろえる。池は中心±8m
  INNER_HALF = open ? CELL * 79 : CELL * 24;
}
export function getActiveMap() { return activeMap; }
export function clampRadius(x, z) {
  if (isOpen()) return 115;
  // 北の小道（草原へ続く）だけ先まで行ける
  return pathFactor(x, z) > 0.5 && z < 0 ? 17 : 6;
}

// 池のマップで歩ける範囲：池の縁から数十cmの帯と、北の小道だけ
export const WALK_PD = 2.85;
// ギミック（筧・トンネル）が足す、歩ける範囲
const walkZones = [];
export function addWalkZone(fn) { walkZones.push(fn); }
// 夜の街：建物の正面の間（路地）。壁や看板は登れる
// alleys：建物のすき間の路地（side の側へ奥まで入れる）
export const CITY = {
  front: 3.0, half: 11.5,
  alleys: [{ side: 1, x0: -11.2, x1: -9.8 }, { side: -1, x0: 8.6, x1: 10.0 }],
};
export function confine(pos) {
  if (activeMap === 'city') {
    pos.x = Math.max(-CITY.half, Math.min(CITY.half, pos.x));
    const al = CITY.alleys.find((a) => pos.x > a.x0 + 0.02 && pos.x < a.x1 - 0.02);
    const zMax = al && al.side > 0 ? CITY.front + 7.3 : CITY.front - 0.01;
    const zMin = al && al.side < 0 ? -(CITY.front + 7.3) : -CITY.front + 0.01;
    pos.z = Math.max(zMin, Math.min(zMax, pos.z));
    return;
  }
  if (activeMap === 'busstop') {
    // バス停：歩道（車道の手前の縁石まで）と、うしろの草地。東の踏み分け道だけ草原へ抜けられる
    const east = Math.abs(pos.z - BUS_PATH_Z) < 0.45 && pos.x > 2.6;
    pos.x = Math.max(-3.6, Math.min(east ? 4.6 : 3.4, pos.x));
    pos.z = Math.max(CURB_Z - 0.04, Math.min(2.8, pos.z)); // 縁石の先、停まったバスの横腹に手が届くところまで
    return;
  }
  if (activeMap === 'meadow') {
    // 草原も池と同じくらいの広さ（半径約3m）。南の端の岩の間（池へ）と、北の踏み分け道（バス停へ）だけ少し先へ
    const lim = Math.abs(pos.x) < 0.7 && (pos.z > 2.2 || pos.z < -2.2) ? 3.4 : 3.0;
    const r = Math.hypot(pos.x, pos.z);
    if (r > lim) { pos.x *= lim / r; pos.z *= lim / r; }
    return;
  }
  if (walkZones.some((f) => f(pos.x, pos.z))) return;
  if (pathFactor(pos.x, pos.z) > 0.5 && pos.z < -1.5) {
    if (pos.z < -17) pos.z = -17;
    return;
  }
  for (let i = 0; i < 4; i++) {
    const pd = pondDistance(pos.x, pos.z);
    if (pd <= WALK_PD) return;
    const k = Math.max(0.9, WALK_PD / pd);
    pos.x *= k; pos.z *= k;
  }
}

// 池の北から土手を抜けて草原へ向かう小道（0..1）
export function pathFactor(x, z) {
  if (isOpen() || z > -1.5) return 0;
  const cx = Math.sin(z * 0.35) * 0.35; // ゆるく蛇行
  return smoothstep(-1.5, -2.6, z) * (1 - smoothstep(0.45, 0.85, Math.abs(x - cx)));
}

// 池の縁の砂利の帯（0..1）
export function gravelFactor(x, z) {
  if (isOpen()) return 0;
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

// バス停：車道と歩道のまわりは平らに。少し離れると草原と同じなだらかな丘
export const CURB_Z = -0.95;   // 歩道の縁石（これより北が車道）
export const SIDEWALK_Y = 0.15; // 歩道の高さ
export const BUS_PATH_Z = 1.6; // 草原へ帰る踏み分け道（東）
// バス停の道：停留所のあたりはまっすぐ、離れると森の中へゆるく曲がり、西は上り坂になる
// （路面・白線・ガードレール・電柱・バスの走る道すじは、すべてこの中心線に沿わせる）
export function roadBend(x) {
  const s = smoothstep(18, 110, Math.abs(x));
  return x < 0 ? -26 * s * s : 16 * s * s;
}
export function roadRise(x) {
  return 3.2 * smoothstep(25, 130, -x);
}
function busHeightAt(x, z) {
  const zr = z - roadBend(x); // 道に沿った座標（道の中心線からの距離）
  const hills = meadowHeightAt(x, zr) - 1.0;
  // 遠くの尾根を道が切り通すところは、法面をゆるく（壁のように切り立たないように）
  const road = 1 - smoothstep(5, 16 + Math.abs(x) * 0.25, Math.abs(zr + 4));
  const flat = Math.max(1 - smoothstep(10, 30, Math.hypot(x, z)), road);
  // 車道の下は低く（舗装の板の下に隠れる）、道のわきの草地は乗り場の床と同じくらいの高さ
  const base = -0.03 + 0.16 * smoothstep(0.55, 0.9, zr) + 0.05 * smoothstep(-8.2, -8.8, zr) + roadRise(x);
  return hills * (1 - flat) + (base + nFine(x * 0.4, z * 0.4) * 0.03 * smoothstep(0.9, 2, zr)) * flat;
}

export function heightAt(x, z) {
  if (activeMap === 'city') return -0.04; // 舗装と建物の下に隠れる平らな地面
  if (activeMap === 'busstop') return busHeightAt(x, z);
  return activeMap === 'meadow' ? meadowHeightAt(x, z) : pondHeightAt(x, z);
}

// 草シェーダー用データ：R=高さ G=草の密度 B=枯れ具合（地形の頂点と1対1）
let grassData = new Float32Array(N * N * 4);

// 中心部だけ細かいメッシュにして、カエル目線でも起伏がなめらかに見えるようにする
export let INNER_HALF = CELL * 79; // 外側メッシュの頂点にぴったり合わせる
const UV_SCALE = 1 / 2.5; // 地面ディテールの繰り返し（ワールド座標）

const cLush = new THREE.Color(0x34501f), cGrass = new THREE.Color(0x4c6a28), cDry = new THREE.Color(0x7d7a40);
const cDirt = new THREE.Color(0x6b5639), cMud = new THREE.Color(0x372f22), cRock = new THREE.Color(0x77746a);
const cForest = new THREE.Color(0x34442a);
const cMLush = new THREE.Color(0x456624), cMSun = new THREE.Color(0x87963e), cMDeep = new THREE.Color(0x2a4a1c), cMThatch = new THREE.Color(0x3b3d1e);
const cGravel = new THREE.Color(0x9a9282), cGravelD = new THREE.Color(0x5a5348), cGravelW = new THREE.Color(0x7a6a52);
const cPath = new THREE.Color(0x6a5a42);
const _g = new THREE.Color();

function groundColor(x, z, h, ny, c) {
  const r = Math.hypot(x, z);
  if (activeMap === 'city') return c.setRGB(0.05, 0.05, 0.055);
  if (isOpen()) {
    // 日を浴びた明るい黄緑と、深い緑のまだら。遠くの丘にも濃淡が出るように大小2つのスケールで
    c.copy(cMLush).lerp(cMSun, smoothstep(-0.3, 0.5, nCol(x * 0.03, z * 0.03)));
    c.lerp(cMDeep, smoothstep(0.1, 0.6, nCol(x * 0.008 + 7, z * 0.008)) * 0.6);
    c.lerp(cDry, smoothstep(-0.2, 0.6, nCol2(x * 0.012, z * 0.012)) * 0.45);
    // 足もと（背の高い草の根元）は日が届きにくく、枯れ草まじりの暗い土色
    c.lerp(cMThatch, (1 - smoothstep(4, 9, r)) * (0.6 + 0.25 * nFine(x * 3, z * 3)));
    c.lerp(cDirt, activeMap === 'busstop' ? 0.25 : smoothstep(0.35, 0.1, h)); // バス停の草地は平らで低いが、土の色は控えめに
    // バス停のうしろの森：落ち葉と湿った土の林床
    // 道の両側の杉林：落ち葉と湿った土の林床
    if (activeMap === 'busstop') { const zr = z - roadBend(x); c.lerp(cMud, Math.max(smoothstep(3.0, 5.0, zr), smoothstep(-10.5, -12.5, zr)) * (1 - smoothstep(60, 90, r)) * (0.75 + 0.25 * nFine(x * 2, z * 2))); }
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

function paint(geo, photo = false) {
  const pos = geo.attributes.position, nor = geo.attributes.normal;
  const colors = new Float32Array(pos.count * 3), c = new THREE.Color();
  const splat = photo ? new Float32Array(pos.count * 3) : null;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i), h = pos.getY(i), ny = nor.getY(i);
    if (photo) {
      // 写真素材の混ぜ具合：x=砂利 y=小道 z=池の底の泥（残りが林床）。色は明るさの揺らぎだけ
      const gv = gravelFactor(x, z), pf = pathFactor(x, z), mud = smoothstep(-0.02, -0.14, h);
      splat[i * 3] = gv * (1 - mud * 0.7);
      splat[i * 3 + 1] = pf * (1 - gv);
      splat[i * 3 + 2] = mud;
      const r = Math.hypot(x, z);
      const v = 0.9 + 0.2 * (nCol(x * 0.35, z * 0.35) * 0.5 + 0.5);
      const dark = 1 - 0.35 * smoothstep(5, 9, r) - 0.25 * smoothstep(0.8, 0.5, ny);
      // 洞窟のような池：落ち葉の金色を抑えて、湿った苔っぽい暗い緑に寄せる
      c.setRGB(v * dark * 0.62, v * dark * 0.74 * (1.0 + 0.04 * nCol2(x * 0.2, z * 0.2)), v * dark * 0.5);
    } else {
      groundColor(x, z, h, ny, c);
    }
    colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  if (photo) geo.setAttribute('aSplat', new THREE.BufferAttribute(splat, 3));
}

// 写真素材の地面：林床・砂利・小道・泥を、高さ（明るさ）でなじませて混ぜる
function photoGroundMaterial(ph) {
  const L = [ph.ground, ph.gravel, ph.path, ph.mud];
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, envMapIntensity: 0.55 });
  mat.onBeforeCompile = (shader) => {
    L.forEach((l, i) => {
      shader.uniforms['tC' + i] = { value: l.colorRough };
      shader.uniforms['tN' + i] = { value: l.normal };
    });
    shader.uniforms.uTile = { value: new THREE.Vector4(...L.map((l) => 1 / l.size)) };
    shader.vertexShader = 'attribute vec3 aSplat;\nvarying vec3 vSplat;\nvarying vec3 vPW;\n' + shader.vertexShader
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vSplat = aSplat;
        vPW = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = `
      uniform sampler2D tC0, tC1, tC2, tC3, tN0, tN1, tN2, tN3;
      uniform vec4 uTile;
      varying vec3 vSplat; varying vec3 vPW;
      float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vnoise(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + 1.0), f.x), f.y);
      }
      const mat2 ROT = mat2(0.8, -0.6, 0.6, 0.8);
      float lum(vec3 c) { return dot(c, vec3(0.3, 0.55, 0.15)); }
      // 急な土手では上から貼った模様が縦に伸びるので、横からも貼って向きで混ぜる（三方向投影）
      vec3 triW;
      vec4 tri(sampler2D t, vec2 top, float s) {
        vec4 a = texture2D(t, top);
        if (triW.y > 0.97) return a;
        return a * triW.y + texture2D(t, vPW.zy * s) * triW.x + texture2D(t, vPW.xy * s) * triW.z;
      }
    ` + shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 wp = vec2(vPW.x, -vPW.z);
        vec3 gn = normalize(cross(dFdx(vPW), dFdy(vPW)));
        triW = pow(abs(gn), vec3(4.0)); triW /= triW.x + triW.y + triW.z;
        // 林床は向きと大きさを変えた2枚目を混ぜて、くり返し模様を目立たなくする
        float nmix = smoothstep(0.3, 0.7, vnoise(wp * 0.5));
        vec2 uvA = wp * uTile.x, uvB = ROT * (wp * uTile.x * 0.71) + 0.37;
        vec4 c0 = mix(tri(tC0, uvA, uTile.x), texture2D(tC0, uvB), nmix * triW.y);
        vec4 c1 = texture2D(tC1, wp * uTile.y);
        c1.rgb *= 0.72;
        vec4 c2 = texture2D(tC2, wp * uTile.z);
        vec4 c3 = tri(tC3, wp * uTile.w, uTile.w);
        vec4 sw = vec4(max(0.0, 1.0 - vSplat.x - vSplat.y - vSplat.z), vSplat);
        vec4 hh = vec4(lum(c0.rgb), lum(c1.rgb) * 1.3, lum(c2.rgb), lum(c3.rgb));
        sw = sw * (0.25 + hh);
        sw = pow(sw, vec4(2.5));
        sw /= max(dot(sw, vec4(1.0)), 1e-4);
        vec4 sc = c0 * sw.x + c1 * sw.y + c2 * sw.z + c3 * sw.w;
        diffuseColor.rgb *= sc.rgb;
        // 水際は濡れて暗く
        diffuseColor.rgb *= mix(1.0, 0.55, smoothstep(0.06, 0.0, vPW.y));
        float splatRough = sc.a;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * mix(0.82, 1.0, splatRough);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec3 nA = texture2D(tN0, uvA).xyz * 2.0 - 1.0;
          vec3 nB = texture2D(tN0, uvB).xyz * 2.0 - 1.0;
          nB.xy = nB.xy * ROT; // 回したぶん戻す
          vec3 tn = mix(nA, nB, nmix) * sw.x
            + (texture2D(tN1, wp * uTile.y).xyz * 2.0 - 1.0) * sw.y
            + (texture2D(tN2, wp * uTile.z).xyz * 2.0 - 1.0) * sw.z
            + (texture2D(tN3, wp * uTile.w).xyz * 2.0 - 1.0) * sw.w;
          tn.xy *= 1.2 * smoothstep(0.15, 0.6, triW.y); // 急な土手では上からの凹凸が縦筋になるので消す
          tn = normalize(tn);
          vec3 wn = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
          vec3 T = normalize(vec3(1.0, 0.0, 0.0) - wn * wn.x);
          vec3 B = cross(wn, T);
          wn = normalize(T * tn.x + B * tn.y + wn * tn.z);
          normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
        }`);
  };
  mat.customProgramCacheKey = () => 'terrain-photo';
  return mat;
}

export function createTerrain(detail, { innerSeg = 512, photos = null } = {}) {
  // 外側：1m 間隔。草のデータもここから作る
  const outer = gridGeometry(TERRAIN_SIZE, TERRAIN_SEG, 0, 0, false);
  const pos = outer.attributes.position, nor = outer.attributes.normal;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i), h = pos.getY(i), ny = nor.getY(i);
    const r = Math.hypot(x, z);
    const meadow = isOpen();
    let d = (activeMap === 'meadow' ? smoothstep(0.1, 0.4, h) : activeMap === 'busstop' ? 1 : smoothstep(0.03, 0.08, h)) * smoothstep(0.72, 0.9, ny);
    if (activeMap === 'city') d = 0;
    // バス停：車道と歩道には生えない
    if (activeMap === 'busstop') { const zr = z - roadBend(x); d *= Math.max(smoothstep(-0.95, -0.75, zr), smoothstep(-8.0, -8.6, zr)) * (1 - 0.8 * Math.max(smoothstep(3.0, 5.0, zr), smoothstep(-10.5, -12.5, zr)) * (1 - smoothstep(60, 90, r))); }
    d *= 0.55 + 0.45 * smoothstep(-0.35, 0.35, fbm2(nCol, x * (meadow ? 0.07 : 0.6), z * (meadow ? 0.07 : 0.6), 2));
    d *= meadow ? 1 - smoothstep(80, 130, r) : 1 - smoothstep(6, 9, r);
    if (!meadow) d = Math.max(d, 0) * (1 - gravelFactor(x, z)) * (1 - 0.85 * pathFactor(x, z));
    grassData[i * 4] = h;
    grassData[i * 4 + 1] = d;
    grassData[i * 4 + 2] = smoothstep(-0.2, 0.6, nCol2(x * 0.012, z * 0.012));
    grassData[i * 4 + 3] = 1;
  }
  paint(outer, !!photos);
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
  paint(inner, !!photos);

  for (const t of [detail.map, detail.normal]) t.repeat.set(1, 1);
  const mat = photos ? photoGroundMaterial(photos) : new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: detail.map,
    normalMap: detail.normal,
    normalScale: new THREE.Vector2(0.3, 0.3),
    roughness: 0.95,
  });
  if (!photos && isOpen()) {
    // 草原の地面：真夏の日差しと青空が斜めに照り返して、地面が白っぽい水色に浮くのを抑える（土と枯れ草はほとんど光らない）
    mat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.directSpecular *= 0.12; reflectedLight.indirectSpecular *= 0.1;`);
    };
    mat.customProgramCacheKey = () => 'terrain-meadow';
  }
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
