// 夜の街：雨あがりの路地。ネオン、水たまり、居酒屋と赤ちょうちん、行き交う人影
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { mulberry32 } from '../noise.js';
import { tileNoise } from '../textures.js';
import { CITY } from './terrain.js';
import { createVendingMachine } from './busstop.js';

const RW = 1.5;          // 車道の半分の幅（z = -RW..RW）
const WALK_Y = 0.12;     // 歩道の高さ
export const CITY_BUS = { z: RW - 0.03 - 1.15, stopX: 0.6 }; // バスを降りる場所
export const IZAKAYA = { x0: -1.6, x1: 2.4 }; // 居酒屋の間口（+Z 側）

function canvasTex(w, h, draw, { srgb = true } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function box(w, h, d, x, y, z) { return new THREE.BoxGeometry(w, h, d).translate(x, y, z); }

// --- 濡れた路面と歩道 ---
function wetTex(seed, base, spread, size = 512) {
  const n = tileNoise(size, size, { px: 8, py: 8, octaves: 6, seed });
  const big = tileNoise(size, size, { px: 2, py: 2, octaves: 3, seed: seed + 3 });
  const color = canvasTex(size, size, (g, w, h) => {
    const img = g.createImageData(w, h);
    const rnd = mulberry32(seed);
    for (let i = 0; i < w * h; i++) {
      const v = base + (n[i] - 0.5) * spread + (big[i] - 0.5) * spread + (rnd() < 0.05 ? (rnd() - 0.5) * 40 : 0);
      img.data[i * 4] = v; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v * 1.04; img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  });
  // 粗さ：濡れて光るところと、乾きかけたところのまだら
  const rough = canvasTex(size, size, (g, w, h) => {
    const img = g.createImageData(w, h);
    for (let i = 0; i < w * h; i++) {
      const v = 255 * Math.min(1, Math.max(0, 0.12 + (big[i] - 0.35) * 0.9 + (n[i] - 0.5) * 0.25));
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  }, { srgb: false });
  for (const t of [color, rough]) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return { color, rough };
}

function createStreet(scene, colliders) {
  const L = 160;
  const asphalt = wetTex(41, 70, 34);
  for (const t of [asphalt.color, asphalt.rough]) t.repeat.set(L / 4, (2 * RW) / 4);
  const road = new THREE.Mesh(new THREE.PlaneGeometry(L, 2 * RW).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ map: asphalt.color, roughnessMap: asphalt.rough, roughness: 1, color: 0x6a6a70 }));
  road.receiveShadow = true;
  // 白線（かすれた外側線）
  const lineMat = new THREE.MeshStandardMaterial({ color: 0x8e8c86, roughness: 0.4, polygonOffset: true, polygonOffsetFactor: -2 });
  const lines = new THREE.Mesh(mergeGeometries([-1, 1].map((s) => new THREE.PlaneGeometry(L, 0.1).rotateX(-Math.PI / 2).translate(0, 0.002, s * (RW - 0.25)))), lineMat);
  const tiles = wetTex(57, 92, 26, 256);
  const tileTex = canvasTex(256, 256, (g) => {
    g.drawImage(tiles.color.image, 0, 0);
    g.strokeStyle = 'rgba(20,20,22,0.8)'; g.lineWidth = 3;
    for (let k = 0; k <= 4; k++) { g.beginPath(); g.moveTo(k * 64, 0); g.lineTo(k * 64, 256); g.stroke(); g.beginPath(); g.moveTo(0, k * 64); g.lineTo(256, k * 64); g.stroke(); }
  });
  tileTex.wrapS = tileTex.wrapT = THREE.RepeatWrapping;
  tileTex.repeat.set(L / 1.2, 1.5 / 1.2);
  tiles.rough.repeat.copy(tileTex.repeat);
  const walkMat = new THREE.MeshStandardMaterial({ map: tileTex, roughnessMap: tiles.rough, roughness: 1, color: 0x77757a });
  const curbMat = new THREE.MeshStandardMaterial({ color: 0x55555a, roughness: 0.5 });
  const parts = [road, lines];
  // 縁石：角を斜めに落とした断面（カエルが歩いて車道へ下りられる）
  const CW = 0.14;
  const prof = new THREE.Shape([[-0.02, 0], [0.1, WALK_Y], [CW, WALK_Y], [CW, 0]].map(([u, y]) => new THREE.Vector2(u, y)));
  for (const s of [-1, 1]) {
    const w = new THREE.Mesh(box(L, WALK_Y, CITY.front - RW - CW, 0, WALK_Y / 2, s * (RW + CW + CITY.front) / 2), walkMat);
    const cg = new THREE.ExtrudeGeometry(prof, { depth: L, bevelEnabled: false }).rotateY(-s * Math.PI / 2).translate(s * L / 2, 0, s * RW);
    const c = new THREE.Mesh(cg, curbMat);
    parts.push(w, c);
  }
  for (const m of parts) { m.receiveShadow = true; scene.add(m); colliders.push(m); }
}

// 水たまり：車道のくぼみにたまった雨水。ネオンや人影を映し、ときどき揺れる
export const PUDDLES = [
  { x: -0.6, z: -0.4, rx: 0.9, rz: 0.45 }, { x: 1.7, z: 0.6, rx: 0.6, rz: 0.35 }, { x: -2.9, z: 0.7, rx: 0.75, rz: 0.4 },
  { x: 3.6, z: -0.7, rx: 1.0, rz: 0.5 }, { x: 0.9, z: -1.05, rx: 0.4, rz: 0.22 }, { x: -4.4, z: -0.6, rx: 0.5, rz: 0.3 },
];
export function puddleAt(x, z) {
  return PUDDLES.some((p) => ((x - p.x) / p.rx) ** 2 + ((z - p.z) / p.rz) ** 2 < 1);
}

function createPuddles(scene, low) {
  const X0 = -6, X1 = 6, Z0 = -RW, Z1 = RW, PPM = 64;
  const mask = canvasTex((X1 - X0) * PPM, (Z1 - Z0) * PPM, (g, w, h) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
    const rnd = mulberry32(8);
    for (const p of PUDDLES) {
      // ふちの不揃いな水たまり：小さな楕円を重ねる
      for (let k = 0; k < 14; k++) {
        const a = rnd() * Math.PI * 2, r = rnd() * 0.55;
        const cx = (p.x + Math.cos(a) * p.rx * r - X0) * PPM, cy = (p.z + Math.sin(a) * p.rz * r - Z0) * PPM;
        const gr = g.createRadialGradient(cx, cy, 0, cx, cy, p.rx * PPM * (0.5 + rnd() * 0.3));
        gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.75, 'rgba(255,255,255,0.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = gr;
        g.save(); g.translate(cx, cy); g.scale(1, p.rz / p.rx); g.translate(-cx, -cy);
        g.beginPath(); g.arc(cx, cy, p.rx * PPM * (0.5 + rnd() * 0.3), 0, Math.PI * 2); g.fill();
        g.restore();
      }
    }
  }, { srgb: false });
  const shader = {
    name: 'PuddleShader',
    uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null }, tMask: { value: mask }, uTime: { value: 0 }, uMaskBox: { value: new THREE.Vector4(X0, Z0, X1 - X0, Z1 - Z0) } },
    vertexShader: `
      uniform mat4 textureMatrix;
      varying vec4 vUvR; varying vec3 vW;
      void main() {
        vUvR = textureMatrix * vec4(position, 1.0);
        vW = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform sampler2D tDiffuse, tMask; uniform float uTime; uniform vec4 uMaskBox;
      varying vec4 vUvR; varying vec3 vW;
      float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + 1.0), f.x), f.y); }
      void main() {
        vec2 mu = (vW.xz - uMaskBox.xy) / uMaskBox.zw;
        float m = (mu.x > 0.0 && mu.x < 1.0) ? texture2D(tMask, vec2(mu.x, 1.0 - mu.y)).r : 0.0;
        float puddle = smoothstep(0.04, 0.45, m);
        // 水たまり：風でかすかに揺れる、くっきりした映り込み
        vec2 off = vec2(sin(vW.x * 23.0 + uTime * 1.7) + sin(vW.z * 31.0 - uTime * 1.3), cos(vW.z * 27.0 + uTime * 1.1)) * 0.0025;
        vec4 uv = vUvR; uv.xy += off * uv.w;
        vec3 sharp = texture2DProj(tDiffuse, uv).rgb;
        // 濡れたアスファルト：ざらつきで縦に流れてにじむ映り込み（ネオンの光の帯）
        float rough = vn(vW.xz * 6.0);
        vec3 wet = vec3(0.0);
        for (int i = 0; i < 5; i++) {
          vec4 u2 = vUvR;
          u2.y += (float(i) - 2.0) * 0.018 * u2.w;
          u2.x += (rough - 0.5) * 0.012 * u2.w;
          wet += texture2DProj(tDiffuse, u2).rgb;
        }
        wet /= 5.0;
        // 乾きかけたところは映り込みが弱い。通りの遠くへ行くほど薄く
        float wetAmt = (0.25 + 0.3 * smoothstep(0.3, 0.8, vn(vW.xz * 0.7))) * (1.0 - smoothstep(18.0, 28.0, abs(vW.x)));
        vec3 col = mix(wet * 0.55, sharp * 0.82 + vec3(0.004, 0.005, 0.008), puddle);
        // 水たまりも真っ黒な穴にならないよう、底の路面が少し透ける
        float a = max(puddle * 0.82, wetAmt);
        if (a < 0.01) discard;
        gl_FragColor = vec4(col, a);
      }`,
  };
  // 映り込みの面は通り全体（水たまりのマスクは中央だけ）
  const geo = new THREE.PlaneGeometry(60, Z1 - Z0).rotateX(-Math.PI / 2);
  const r = new Reflector(geo, {
    shader, clipBias: 0.003, multisample: 0,
    textureWidth: Math.round(innerWidth * (low ? 0.35 : 0.6)), textureHeight: Math.round(innerHeight * (low ? 0.35 : 0.6)),
  });
  r.material.transparent = true;
  r.material.depthWrite = false;
  // 軽量設定（スマホ）では映り込みを1フレームおきに描き直す（ゆっくり揺れる水面なので目立たず、負荷は半分）
  if (low) {
    const draw = r.onBeforeRender;
    let frame = 0;
    r.onBeforeRender = function (...args) { if ((frame++ & 1) === 0) draw.apply(this, args); };
  }
  r.position.set(0, 0.004, (Z0 + Z1) / 2);
  r.renderOrder = 1;
  scene.add(r);
  return r;
}

// --- 建物：窓の灯り、1階の店、看板 ---
const WIN_WARM = ['#ffd9a0', '#ffe8c0', '#f6c98a'], WIN_COOL = ['#cfe3ff', '#e8f2ff', '#bcd4f5'];
function facadeTextures(w, h, seed, wallCol) {
  const PPM = 24, W = Math.round(w * PPM), H = Math.round(h * PPM);
  const rnd = mulberry32(seed);
  const wins = [];
  const floorH = 3, first = 3.4;
  const cols = Math.max(1, Math.floor((w - 0.6) / 1.4));
  for (let f = 0; first + f * floorH + 2 < h; f++) {
    for (let c = 0; c < cols; c++) {
      const x = (w - cols * 1.4) / 2 + c * 1.4 + 0.2, y = first + f * floorH + 0.6;
      const lit = rnd() < 0.42;
      wins.push({ x, y, ww: 1.0, wh: 1.3, lit, col: (rnd() < 0.6 ? WIN_WARM : WIN_COOL)[Math.floor(rnd() * 3)], curtain: rnd() });
    }
  }
  const draw = (g, glow) => {
    g.fillStyle = glow ? '#000' : wallCol; g.fillRect(0, 0, W, H);
    if (!glow) {
      // 雨だれの筋と汚れ
      for (let i = 0; i < 160; i++) { g.fillStyle = `rgba(0,0,0,${rnd() * 0.12})`; g.fillRect(rnd() * W, rnd() * H, 1 + rnd() * 3, rnd() * H * 0.3); }
      // 階ごとの帯
      g.fillStyle = 'rgba(0,0,0,0.25)';
      for (let y = first; y < h; y += floorH) g.fillRect(0, H - y * PPM, W, 4);
    }
    for (const o of wins) {
      const px = o.x * PPM, py = H - (o.y + o.wh) * PPM, pw = o.ww * PPM, ph = o.wh * PPM;
      if (o.lit) {
        g.fillStyle = o.col; g.fillRect(px, py, pw, ph);
        // カーテンや人影で灯りがまだらに
        g.fillStyle = glow ? 'rgba(0,0,0,0.45)' : 'rgba(60,40,30,0.4)';
        g.fillRect(px + pw * o.curtain * 0.7, py, pw * 0.3, ph);
      } else if (!glow) {
        g.fillStyle = '#15171c'; g.fillRect(px, py, pw, ph);
        g.fillStyle = 'rgba(120,130,150,0.12)'; g.fillRect(px, py, pw * 0.4, ph);
      }
      if (!glow) { g.strokeStyle = '#2a2a2e'; g.lineWidth = 2; g.strokeRect(px, py, pw, ph); g.fillStyle = '#3a3a40'; g.fillRect(px - 2, py + ph, pw + 4, 3); }
    }
  };
  const map = canvasTex(W, H, (g) => draw(g, false));
  const emissive = canvasTex(W, H, (g) => draw(g, true));
  return { map, emissive };
}

// 1階の店先（看板・ガラス戸・シャッター）
const SHOPS = [
  { kind: 'ramen', sign: 'ラーメン', signCol: '#c8241c', text: '#ffe9a8', glow: '#ffcf7a' },
  { kind: 'bar', sign: 'BAR', signCol: '#140c1c', text: '#ff5ad2', glow: '#c070ff' },
  { kind: 'snack', sign: 'スナック 夜光', signCol: '#1c0c14', text: '#ff7fb0', glow: '#ff9ec4' },
  { kind: 'shutter', sign: '', signCol: '#2a2a2a', text: '#999', glow: null },
  { kind: 'laundry', sign: 'コインランドリー', signCol: '#e8f0f4', text: '#1f5fa8', glow: '#eef6ff' },
  { kind: 'karaoke', sign: 'カラオケ', signCol: '#0c1830', text: '#5ae0ff', glow: '#7ab8ff' },
  { kind: 'shutter', sign: '', signCol: '#2a2a2a', text: '#999', glow: null },
  { kind: 'yakitori', sign: 'やきとり', signCol: '#3a2412', text: '#ffd28a', glow: '#ffb060' },
];

function shopTexture(shop, w, seed) {
  const PPM = 64, W = Math.round(w * PPM), H = Math.round(3 * PPM);
  const rnd = mulberry32(seed);
  const draw = (g, glow) => {
    g.fillStyle = glow ? '#000' : '#26262a'; g.fillRect(0, 0, W, H);
    // 看板の帯
    if (shop.sign) {
      g.fillStyle = glow ? (shop.kind === 'laundry' ? '#b8c4cc' : '#000') : shop.signCol; g.fillRect(0, 0, W, 0.55 * PPM);
      g.fillStyle = shop.text; g.font = `bold ${0.36 * PPM}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(shop.sign, W / 2, 0.29 * PPM);
    }
    const top = 0.65 * PPM;
    if (shop.kind === 'shutter') {
      // 閉まったシャッター：横筋と落書き
      if (!glow) {
        g.fillStyle = '#5a5c60'; g.fillRect(0.1 * PPM, top, W - 0.2 * PPM, H - top);
        for (let y = top; y < H; y += 6) { g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0.1 * PPM, y, W - 0.2 * PPM, 2); }
        g.strokeStyle = 'rgba(200,80,60,0.5)'; g.lineWidth = 4; g.beginPath();
        let x = W * 0.3, y = H * 0.6; g.moveTo(x, y);
        for (let k = 0; k < 8; k++) { x += rnd() * 30; y += (rnd() - 0.5) * 30; g.lineTo(x, y); }
        g.stroke();
      }
      return;
    }
    // ガラス戸の向こうの店内の灯り
    g.fillStyle = shop.glow; g.fillRect(0.15 * PPM, top + 0.1 * PPM, W - 0.3 * PPM, H - top - 0.1 * PPM);
    const shade = g.createLinearGradient(0, top, 0, H);
    shade.addColorStop(0, 'rgba(255,255,255,0.15)'); shade.addColorStop(0.55, 'rgba(0,0,0,0.05)'); shade.addColorStop(0.7, 'rgba(0,0,0,0.55)'); shade.addColorStop(1, 'rgba(0,0,0,0.7)');
    g.fillStyle = shade; g.fillRect(0.15 * PPM, top + 0.1 * PPM, W - 0.3 * PPM, H - top - 0.1 * PPM);
    if (!glow) {
      // 棚や品物の色（店内の奥行き）
      for (let k = 0; k < 18; k++) { g.fillStyle = `hsla(${rnd() * 360},45%,${30 + rnd() * 30}%,0.5)`; g.fillRect(0.2 * PPM + rnd() * (W - 0.5 * PPM), top + 0.4 * PPM + rnd() * 0.9 * PPM, 6 + rnd() * 14, 10 + rnd() * 20); }
    }
    if (!glow) {
      g.fillStyle = 'rgba(40,30,20,0.35)';
      for (let k = 0; k < 4; k++) g.fillRect(0.15 * PPM + k * (W - 0.3 * PPM) / 4, top, 4, H - top); // 戸の桟
      // 中の人影（カウンターの客）
      for (let k = 0; k < 3; k++) {
        if (rnd() < 0.4) continue;
        const cx = 0.4 * PPM + rnd() * (W - 0.8 * PPM);
        g.fillStyle = 'rgba(20,15,12,0.55)';
        g.beginPath(); g.arc(cx, H - 1.25 * PPM, 0.13 * PPM, 0, 7); g.fill();
        g.fillRect(cx - 0.18 * PPM, H - 1.1 * PPM, 0.36 * PPM, 0.6 * PPM);
      }
    }
  };
  return { map: canvasTex(W, H, (g) => draw(g, false)), emissive: canvasTex(W, H, (g) => draw(g, true)) };
}

// 縦型のネオン看板（壁から通りへ突き出す）。text は縦書き
function neonSign(text, col, bg, h) {
  const PPM = 96, W = Math.round(0.5 * PPM), H = Math.round(h * PPM);
  const draw = (g, glow) => {
    g.fillStyle = glow ? '#000' : bg; g.fillRect(0, 0, W, H);
    g.strokeStyle = col; g.lineWidth = glow ? 6 : 3; g.strokeRect(5, 5, W - 10, H - 10);
    g.fillStyle = col; g.font = `bold ${W * 0.62}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    const chars = [...text], step = (H - 20) / chars.length;
    chars.forEach((c, i) => g.fillText(c, W / 2, 10 + step * (i + 0.5)));
  };
  return { map: canvasTex(W, H, (g) => draw(g, false)), emissive: canvasTex(W, H, (g) => draw(g, true)) };
}

// 店先の奥行き：柱、通りへ張り出した看板の帯、日よけや暖簾、歩道の立て看板
const awningTex = {};
function stripeTex(a, b) {
  const key = a + b;
  if (!awningTex[key]) awningTex[key] = canvasTex(256, 64, (g, w, h) => { for (let x = 0; x < w; x += 32) { g.fillStyle = (x / 32) % 2 ? a : b; g.fillRect(x, 0, 32, h); } g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, h - 10, w, 10); });
  return awningTex[key];
}
// 水たまりの映り込みには描かない小物（描画の負荷を減らす。layer 1 はメインのカメラだけが映す）
const noReflect = (o) => { o.traverse((c) => c.layers.set(1)); return o; };

function addStorefront(scene, colliders, shop, st, cx, w, fz, side, rnd) {
  const dark = new THREE.MeshStandardMaterial({ color: 0x1a1a1e, roughness: 0.6, metalness: 0.3 });
  const out = (d) => fz - side * d; // 壁から通りへ d だけ出た位置
  const rot = side > 0 ? Math.PI : 0;
  const parts = [];
  for (const sx of [-1, 1]) parts.push(box(0.14, 2.45, 0.2, cx + sx * (w / 2 - 0.12), 1.225, out(0.1)));
  // 看板の帯：店のテクスチャの上の部分を、張り出した箱の前面に貼る
  parts.push(box(w - 0.06, 0.62, 0.26, cx, 2.76, out(0.13)));
  const frame = new THREE.Mesh(mergeGeometries(parts), dark);
  frame.castShadow = frame.receiveShadow = true;
  scene.add(noReflect(frame)); colliders.push(frame);
  const sg = new THREE.PlaneGeometry(w - 0.12, 0.55).rotateY(rot).translate(cx, 2.76, out(0.265));
  const uv = sg.attributes.uv;
  for (let k = 0; k < uv.count; k++) uv.setY(k, 1 - 0.55 / 3 + uv.getY(k) * 0.55 / 3);
  scene.add(new THREE.Mesh(sg, new THREE.MeshStandardMaterial({ map: st.map, emissiveMap: st.emissive, emissive: 0xffffff, emissiveIntensity: shop.kind === 'laundry' ? 0.5 : 0.9, roughness: 0.5 })));
  // 日よけ（ラーメン・カラオケ）、暖簾（やきとり・スナック）
  if (shop.kind === 'ramen' || shop.kind === 'karaoke' || shop.kind === 'laundry') {
    const tex = shop.kind === 'ramen' ? stripeTex('#b0261c', '#e8dcc8') : shop.kind === 'karaoke' ? stripeTex('#1a3a6a', '#2a5a9a') : stripeTex('#d8dde2', '#a8b4bf');
    const aw = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.1, 0.75).rotateX(side > 0 ? -1.0 : 1.0).rotateY(rot).translate(cx, 2.3, out(0.55)),
      new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.8 }));
    aw.castShadow = true;
    scene.add(noReflect(aw));
  } else if (shop.kind === 'yakitori' || shop.kind === 'snack' || shop.kind === 'bar') {
    const col = shop.kind === 'yakitori' ? '#e8dcc0' : shop.kind === 'snack' ? '#5a1a3a' : '#141414';
    const ink = shop.kind === 'yakitori' ? '#2a1a0a' : '#f0e0e8';
    const label = shop.kind === 'yakitori' ? 'やきとり' : shop.kind === 'snack' ? '夜光' : 'BAR';
    const nt = canvasTex(256, 128, (g, W, H) => { g.fillStyle = col; g.fillRect(0, 0, W, H); g.fillStyle = ink; g.font = 'bold 44px serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(label, W / 2, H * 0.42); g.fillStyle = 'rgba(0,0,0,0.3)'; for (let x = W / 3; x < W; x += W / 3) g.fillRect(x - 2, 0, 4, H); });
    const nw = Math.min(1.4, w * 0.45);
    const nm = new THREE.Mesh(new THREE.PlaneGeometry(nw, 0.55, 1, 4).translate(0, -0.275, 0), new THREE.MeshStandardMaterial({ map: nt, side: THREE.DoubleSide, roughness: 0.9 }));
    nm.position.set(cx + (rnd() - 0.5) * (w - nw - 0.4), 2.42, out(0.05));
    nm.rotation.y = rot;
    nm.castShadow = true;
    scene.add(noReflect(nm));
  }
  // 歩道の立て看板（品書き）。灯りがついて、カエルが登れる
  if (shop.kind !== 'laundry' && rnd() < 0.75) {
    const mt = canvasTex(128, 256, (g, W, H) => {
      g.fillStyle = '#f2ead8'; g.fillRect(0, 0, W, H);
      g.fillStyle = shop.signCol; g.fillRect(0, 0, W, 46);
      g.fillStyle = '#fff'; g.font = 'bold 24px sans-serif'; g.textAlign = 'center'; g.fillText(shop.sign.slice(0, 4), W / 2, 32);
      g.fillStyle = '#333'; g.font = '16px sans-serif'; g.textAlign = 'left';
      ['生ビール 480', 'ハイボール 400', '本日のおすすめ', 'つくね 180', 'ねぎま 150'].forEach((t, i) => g.fillText(t, 10, 80 + i * 34));
    });
    const face = new THREE.MeshStandardMaterial({ map: mt, emissiveMap: mt, emissive: 0xffffff, emissiveIntensity: 0.5, roughness: 0.6 });
    const sideM = new THREE.MeshStandardMaterial({ color: 0x222226, roughness: 0.6 });
    const board = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.72, 0.08), [sideM, sideM, sideM, sideM, face, face]);
    board.position.set(cx + (rnd() < 0.5 ? -1 : 1) * (w / 2 - 0.5), WALK_Y + 0.36, out(0.55));
    board.rotation.y = rot + Math.PI / 2 + (rnd() - 0.5) * 0.4; // 通りの向きに並べる
    board.castShadow = board.receiveShadow = true;
    scene.add(noReflect(board)); colliders.push(board);
  }
}

// 建物の切れ目：細い路地（片側）と、通りの両端の交差点（両側）
const GAPS = [
  ...CITY.alleys.map((a) => ({ ...a, kind: 'alley' })),
  { side: 0, x0: 21, x1: 27, kind: 'cross' },
  { side: 0, x0: -27, x1: -21, kind: 'cross' },
];

// 路地：建物のすき間の奥へ続く暗い道。突き当たりの裏口に裸電球、ビールケースや室外機
function createAlleys(scene, colliders, street) {
  const floor = new THREE.MeshStandardMaterial({ color: 0x2a2a2e, roughness: 0.35 });
  const wall = new THREE.MeshStandardMaterial({ color: 0x2c2a28, roughness: 0.9 });
  for (const g of GAPS.filter((g) => g.kind === 'alley')) {
    const s = g.side, w = g.x1 - g.x0, cx = (g.x0 + g.x1) / 2, z0 = s * CITY.front, z1 = s * (CITY.front + 7.5);
    const f = new THREE.Mesh(box(w, 0.04, 7.6, cx, WALK_Y - 0.02, (z0 + z1) / 2), floor);
    const back = new THREE.Mesh(box(w + 0.2, 6, 0.3, cx, 3, z1 + s * 0.15), wall);
    // 裏口のドア（すりガラスがほのかに明るい）と裸電球
    const door = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 1.9).rotateY(s > 0 ? Math.PI : 0).translate(cx, WALK_Y + 0.95, z1 - s * 0.01),
      new THREE.MeshStandardMaterial({ color: 0x3a3226, emissive: 0xffb060, emissiveIntensity: 0.25, roughness: 0.6 }));
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8), new THREE.MeshStandardMaterial({ color: 0xfff0c0, emissive: 0xffd890, emissiveIntensity: 4 }));
    bulb.position.set(cx, 2.4, z1 - s * 0.25);
    const light = new THREE.PointLight(0xffc070, 1.6, 6, 1.6);
    light.position.copy(bulb.position);
    // ビールケースの山と室外機
    const crateMat = new THREE.MeshStandardMaterial({ color: 0x8a1c1c, roughness: 0.6 });
    const crates = [];
    for (let k = 0; k < 4; k++) crates.push(box(0.45, 0.3, 0.32, cx - w / 2 + 0.3, WALK_Y + 0.15 + (k % 3) * 0.3, z0 + s * (2.5 + Math.floor(k / 3) * 0.4)));
    const cm = new THREE.Mesh(mergeGeometries(crates), crateMat);
    const ac = street.getObjectByName('ac_unit').clone();
    ac.material = new THREE.MeshStandardMaterial({ color: 0x8a867c, roughness: 0.7 });
    ac.position.set(cx + w / 2 - 0.2, WALK_Y, z0 + s * 4.5); ac.rotation.y = s > 0 ? -Math.PI / 2 : Math.PI / 2;
    for (const m of [f, back, cm, ac]) { m.castShadow = m.receiveShadow = true; scene.add(m); colliders.push(m); }
    scene.add(door, bulb, light);
  }
}

// 交差点：横切る道、横断歩道、信号機（車用と歩行者用）
function createCrossings(scene, colliders) {
  const road = new THREE.MeshStandardMaterial({ color: 0x3a3a3e, roughness: 0.4 });
  const white = new THREE.MeshStandardMaterial({ color: 0x9a9890, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -2 });
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x4a4c50, roughness: 0.5, metalness: 0.5 });
  const housing = new THREE.MeshStandardMaterial({ color: 0x2c2e30, roughness: 0.5 });
  const signals = [];
  for (const g of GAPS.filter((g) => g.kind === 'cross')) {
    const cx = (g.x0 + g.x1) / 2, w = g.x1 - g.x0;
    scene.add(new THREE.Mesh(new THREE.PlaneGeometry(w, 80).rotateX(-Math.PI / 2).translate(cx, 0.001, 0), road));
    // 横断歩道：交差点の手前（通りの中ほど寄り）に白い縞
    const near = cx - Math.sign(cx) * (w / 2 + 1.6);
    const stripes = [];
    for (let z = -RW + 0.3; z < RW - 0.2; z += 0.9) stripes.push(new THREE.PlaneGeometry(2.6, 0.45).rotateX(-Math.PI / 2).translate(near, 0.003, z + 0.22));
    scene.add(new THREE.Mesh(mergeGeometries(stripes), white));
    // 信号機：手前の両側の角に。車用は通りの向きに、歩行者用は横断歩道の向こうへ
    for (const s of [-1, 1]) {
      const px = cx - Math.sign(cx) * (w / 2 + 0.4), pz = s * (RW + 0.35);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 4.6, 12).translate(px, 2.3, pz), poleMat);
      const arm = new THREE.Mesh(box(0.06, 0.06, 1.2, px, 4.4, pz - s * 0.6), poleMat);
      scene.add(pole, arm); colliders.push(pole);
      // 車用：横に3つ（青・黄・赤）。通りの中央からこちらへ向く
      const head = new THREE.Group();
      head.position.set(px, 4.2, pz - s * 1.1);
      head.add(new THREE.Mesh(box(0.12, 0.34, 1.0, 0, 0, 0), housing));
      const lamps = ['#2aff9a', '#ffc21a', '#ff2a1a'].map((c, i) => {
        const m = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: new THREE.Color(c), emissiveIntensity: 0 });
        const l = new THREE.Mesh(new THREE.CircleGeometry(0.12, 20).rotateY(-Math.sign(cx) * Math.PI / 2).translate(-Math.sign(cx) * 0.065, 0, (i - 1) * 0.32 * -s), m);
        head.add(l);
        return m;
      });
      scene.add(head);
      // 歩行者用：止まれ（赤い人）と進め（青い人）
      const ped = new THREE.Group();
      ped.position.set(px, 2.5, pz + s * 0.12);
      ped.add(new THREE.Mesh(box(0.3, 0.62, 0.18, 0, 0, 0), housing));
      const mk = (col, y, walk) => {
        const t = new THREE.CanvasTexture((() => { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, 64, 64); x.fillStyle = col; x.beginPath(); x.arc(32, 14, 7, 0, 7); x.fill(); x.fillRect(26, 22, 12, 22); if (walk) { x.fillRect(20, 42, 6, 18); x.fillRect(38, 40, 6, 18); } else { x.fillRect(26, 44, 5, 16); x.fillRect(33, 44, 5, 16); } return c; })());
        t.colorSpace = THREE.SRGBColorSpace;
        const m = new THREE.MeshStandardMaterial({ color: 0x000000, emissiveMap: t, emissive: 0xffffff, emissiveIntensity: 0 });
        ped.add(new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.24).rotateY(Math.sign(cx) > 0 ? -Math.PI / 2 : Math.PI / 2).translate(-Math.sign(cx) * 0.16, y, 0), m));
        return m;
      };
      const pedStop = mk('#ff3a2a', 0.14, false), pedGo = mk('#3ac8ff', -0.14, true);
      scene.add(ped);
      signals.push({ lamps, pedStop, pedGo });
    }
  }
  return signals;
}

function createBuildings(scene, colliders, rnd, street) {
  const acMat = new THREE.MeshStandardMaterial({ color: 0x9a968c, roughness: 0.7 });
  const acGrill = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.5, metalness: 0.4 });
  const flicker = [];
  const walls = ['#3a3836', '#2f3236', '#45403a', '#38342f', '#2c2c30', '#4a4540'];
  const NEON = [['居酒屋', '#ff4a3a'], ['焼肉', '#ffb03a'], ['麻雀', '#5aff9a'], ['BAR', '#ff5ad2'], ['スナック', '#ff7fb0'], ['カラオケ', '#5ae0ff'], ['ホテル', '#b08aff'], ['酒', '#ff6a3a']];
  let si = 0, ni = 0, neonLights = 0;
  for (const side of [-1, 1]) {
    let x = -60;
    while (x < 60) {
      let w = 3 + rnd() * 3.5;
      // 路地と交差点：建物を建てずに空ける
      const gap = GAPS.find((g) => (g.side === side || g.side === 0) && x >= g.x0 - 0.01 && x < g.x1);
      if (gap) { x = gap.x1; continue; }
      const next = GAPS.find((g) => (g.side === side || g.side === 0) && x < g.x0 && x + w > g.x0);
      if (next) w = Math.max(0.8, next.x0 - x);
      // 居酒屋の間口はちょうどの幅で
      if (side > 0 && x < IZAKAYA.x1 && x + w > IZAKAYA.x0) { w = IZAKAYA.x0 - x; if (w < 1) { x = IZAKAYA.x1; continue; } }
      const h = 6 + rnd() * 12, d = 8;
      const cx = x + w / 2, fz = side * CITY.front;
      const { map, emissive } = facadeTextures(w, h, 100 + si * 7 + (side > 0 ? 500 : 0), walls[Math.floor(rnd() * walls.length)]);
      const front = new THREE.MeshStandardMaterial({ map, emissiveMap: emissive, emissive: 0xffffff, emissiveIntensity: 0.7, roughness: 0.85 });
      const sideMat = new THREE.MeshStandardMaterial({ color: 0x2a2a2c, roughness: 0.9 });
      // 正面が通りを向くように（+Z 側の建物は -Z 面、-Z 側は +Z 面）
      const mats = [sideMat, sideMat, sideMat, sideMat, side > 0 ? sideMat : front, side > 0 ? front : sideMat];
      const b = new THREE.Mesh(box(w - 0.05, h, d, cx, h / 2, fz + side * d / 2), mats);
      b.castShadow = b.receiveShadow = true;
      scene.add(b); colliders.push(b);
      // 1階の店先
      const shop = SHOPS[(si + (side > 0 ? 3 : 0)) % SHOPS.length];
      const st = shopTexture(shop, w - 0.1, 900 + si);
      const sm = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.1, 3).rotateY(side > 0 ? Math.PI : 0).translate(cx, 1.5, fz - side * 0.012),
        new THREE.MeshStandardMaterial({ map: st.map, emissiveMap: st.emissive, emissive: 0xffffff, emissiveIntensity: shop.glow ? (shop.kind === 'laundry' ? 0.45 : 0.6) : 0, roughness: 0.4 }));
      scene.add(sm);
      if (shop.kind !== 'shutter' && Math.abs(cx) < 30) addStorefront(scene, colliders, shop, st, cx, w, fz, side, rnd);
      // 縦のネオン看板（ところどころ、通りの近くだけ）
      if (Math.abs(cx) < 30 && rnd() < 0.7) {
        const [txt, col] = NEON[ni++ % NEON.length];
        const sh = 1.4 + [...txt].length * 0.45;
        const tex = neonSign(txt, col, '#101014', sh);
        const mat = new THREE.MeshStandardMaterial({ map: tex.map, emissiveMap: tex.emissive, emissive: 0xffffff, emissiveIntensity: 2.2, roughness: 0.5 });
        const edge = new THREE.MeshStandardMaterial({ color: 0x18181a, roughness: 0.6 });
        const sign = new THREE.Mesh(new THREE.BoxGeometry(0.12, sh, 0.5), [mat, mat, edge, edge, edge, edge]);
        sign.position.set(cx + (rnd() - 0.5) * (w - 1), 3.6 + sh / 2 + rnd() * 1.5, fz - side * 0.32);
        scene.add(sign); colliders.push(sign);
        // 腕金
        const arm = new THREE.Mesh(box(0.04, 0.04, 0.3, sign.position.x, sign.position.y + sh / 2 - 0.2, fz - side * 0.12), edge);
        scene.add(arm);
        if (rnd() < 0.3) flicker.push({ mat, base: 2.2, ph: rnd() * 10 });
        // 看板の色の光が濡れた路面に落ちる
        if (Math.abs(cx) < 9 && neonLights++ < 4) { // 灯りの数は控えめに（スマホの負荷）
          const pl = new THREE.PointLight(new THREE.Color(col), 1.4, 6, 1.6);
          pl.position.set(sign.position.x, sign.position.y - sh * 0.3, fz - side * 0.7);
          scene.add(pl);
        }
      }
      // エアコンの室外機：壁の腕金の上や、歩道の壁ぎわに
      if (Math.abs(cx) < 26 && rnd() < 0.55) {
        const onWall = rnd() < 0.6;
        const ay = onWall ? 3.3 + rnd() * 2.5 : WALK_Y;
        const ax = cx + (rnd() - 0.5) * (w - 1.2);
        for (const n of ['ac_unit', 'ac_grill']) {
          const o = street.getObjectByName(n).clone();
          o.material = n === 'ac_unit' ? acMat : acGrill;
          o.position.set(ax, ay, fz - side * 0.15);
          o.rotation.y = side > 0 ? 0 : Math.PI; // ファンを通りへ向ける
          o.castShadow = o.receiveShadow = true;
          scene.add(noReflect(o));
          if (n === 'ac_unit') colliders.push(o);
        }
        if (onWall) { const br = new THREE.Mesh(box(0.7, 0.03, 0.32, ax, ay - 0.015, fz - side * 0.16), new THREE.MeshStandardMaterial({ color: 0x2a2a2c, metalness: 0.5, roughness: 0.6 })); scene.add(noReflect(br)); colliders.push(br); }
      }
      si++;
      x += w;
    }
  }
  return flicker;
}

// --- 居酒屋：木の格子、暖簾、赤ちょうちん、すりガラスの戸 ---
function createIzakaya(scene, colliders, street) {
  const { x0, x1 } = IZAKAYA, w = x1 - x0, cx = (x0 + x1) / 2, fz = CITY.front;
  const h = 7;
  const g = new THREE.Group();
  const wood = canvasTex(256, 256, (c, W, H) => {
    const rnd = mulberry32(61);
    c.fillStyle = '#3b2a1c'; c.fillRect(0, 0, W, H);
    for (let x = 0; x < W; x += 16) { c.fillStyle = `rgba(${20 + rnd() * 30},${12 + rnd() * 20},8,0.6)`; c.fillRect(x, 0, 3, H); }
    for (let i = 0; i < 400; i++) { c.fillStyle = `rgba(0,0,0,${rnd() * 0.2})`; c.fillRect(rnd() * W, rnd() * H, 1, rnd() * 30); }
  });
  wood.wrapS = wood.wrapT = THREE.RepeatWrapping; wood.repeat.set(w / 1.2, 3);
  const woodMat = new THREE.MeshStandardMaterial({ map: wood, roughness: 0.8 });
  const body = new THREE.Mesh(box(w, h, 8, cx, h / 2, fz + 4), woodMat);
  // 2階：瓦の庇
  const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.3, 0.12, 0.9).rotateX(0.32).translate(cx, 3.35, fz - 0.35), new THREE.MeshStandardMaterial({ color: 0x2a2c30, roughness: 0.6, metalness: 0.2 }));
  // 看板「居酒屋 かえる」
  const signTex = canvasTex(1024, 192, (c, W, H) => {
    c.fillStyle = '#20160e'; c.fillRect(0, 0, W, H);
    c.strokeStyle = '#8a6a3a'; c.lineWidth = 8; c.strokeRect(8, 8, W - 16, H - 16);
    c.fillStyle = '#f2e2c0'; c.font = 'bold 120px serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('居酒屋 かえる', W / 2, H / 2 + 6);
  });
  const signboard = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.8, w * 0.8 * 192 / 1024).rotateY(Math.PI).translate(cx, 3.95, fz - 0.03),
    new THREE.MeshStandardMaterial({ map: signTex, emissiveMap: signTex, emissive: 0xffffff, emissiveIntensity: 0.25, roughness: 0.7 }));
  // すりガラスの引き戸（中が温かく灯る）
  const doorTex = canvasTex(512, 256, (c, W, H) => {
    c.fillStyle = '#ffcf8a'; c.fillRect(0, 0, W, H);
    const gr = c.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, 'rgba(255,240,200,0.4)'); gr.addColorStop(1, 'rgba(120,60,20,0.4)');
    c.fillStyle = gr; c.fillRect(0, 0, W, H);
    c.fillStyle = '#3b2a1c';
    for (let x = 0; x <= W; x += W / 4) c.fillRect(x - 5, 0, 10, H);
    for (let y = 0; y <= H; y += H / 5) c.fillRect(0, y - 3, W, 6);
    // 中の客の影
    c.fillStyle = 'rgba(60,30,15,0.5)';
    for (const [x, y] of [[120, 150], [300, 140], [390, 160]]) { c.beginPath(); c.arc(x, y - 40, 22, 0, 7); c.fill(); c.fillRect(x - 30, y - 18, 60, 90); }
  });
  const doors = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.7, 2.1).rotateY(Math.PI).translate(cx, 1.05 + 0.12, fz - 0.015),
    new THREE.MeshStandardMaterial({ map: doorTex, emissiveMap: doorTex, emissive: 0xffffff, emissiveIntensity: 0.5, roughness: 0.6 }));
  // 暖簾：紺の布を4枚、風にゆれる
  const norenTex = canvasTex(512, 256, (c, W, H) => {
    c.fillStyle = '#1b2440'; c.fillRect(0, 0, W, H);
    c.fillStyle = '#efe6d2'; c.font = 'bold 120px serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    ['か', 'え', 'る'].forEach((ch, i) => c.fillText(ch, W * (i + 0.5) / 3, H * 0.45));
  });
  const noren = [];
  const nw = (w * 0.7) / 3;
  for (let i = 0; i < 3; i++) {
    const geo = new THREE.PlaneGeometry(nw - 0.03, 0.7, 1, 6);
    const uv = geo.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setX(k, (i + uv.getX(k)) / 3);
    geo.translate(0, -0.35, 0);
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: norenTex, side: THREE.DoubleSide, roughness: 0.9 }));
    m.position.set(cx + w * 0.35 - nw * (i + 0.5), 2.3, fz - 0.06);
    m.rotation.y = Math.PI;
    m.castShadow = true;
    noren.push(m);
  }
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, w * 0.75, 8).rotateZ(Math.PI / 2).translate(cx, 2.31, fz - 0.06), woodMat);
  // 赤ちょうちん：入口の両わき
  const lanternTex = canvasTex(512, 256, (c, W, H) => {
    c.fillStyle = '#d8261c'; c.fillRect(0, 0, W, H);
    for (let y = 0; y < H; y += 10) { c.fillStyle = 'rgba(80,0,0,0.25)'; c.fillRect(0, y, W, 2); } // 竹ひごの筋
    c.fillStyle = '#1a0a06'; c.font = 'bold 90px serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.save(); c.translate(W * 0.25, H / 2); c.fillText('や', 0, -70); c.fillText('き', 0, 10); c.restore();
    c.save(); c.translate(W * 0.75, H / 2); c.fillText('と', 0, -70); c.fillText('り', 0, 10); c.restore();
  });
  const lanternMat = new THREE.MeshStandardMaterial({ map: lanternTex, emissiveMap: lanternTex, emissive: 0xffffff, emissiveIntensity: 1.6, roughness: 0.7 });
  const capMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.5 });
  const lanterns = [];
  for (const lx of [x0 + 0.35, x1 - 0.35]) {
    const l = new THREE.Group();
    // Blender 製：竹ひごの輪の間で紙がふくらむ形と、黒い上下の枠
    const paper = street.getObjectByName('lantern_paper').clone(); paper.material = lanternMat;
    const cap = street.getObjectByName('lantern_cap').clone(); cap.material = capMat;
    l.add(paper, cap);
    l.position.set(lx, 2.45, fz - 0.32);
    lanterns.push(l);
    g.add(l);
    const pl = new THREE.PointLight(0xff5a30, 1.6, 4.5, 1.6);
    pl.position.set(lx, 2.3, fz - 0.55);
    g.add(pl);
  }
  // 店先の灯り（戸から路地へ）
  const warm = new THREE.PointLight(0xffb070, 2.0, 5, 1.6);
  warm.position.set(cx, 1.4, fz - 0.6);
  g.add(body, roof, signboard, doors, rod, ...noren, warm);
  // 入口の脇に酒瓶のケースと、植木鉢
  const crate = new THREE.Mesh(box(0.45, 0.3, 0.32, x0 + 0.5, WALK_Y + 0.15, fz - 0.3), new THREE.MeshStandardMaterial({ color: 0x1d5a8a, roughness: 0.6 }));
  const bottles = new THREE.Mesh(mergeGeometries([-0.12, 0, 0.12].flatMap((dx) => [-0.07, 0.07].map((dz) =>
    new THREE.CylinderGeometry(0.035, 0.035, 0.28, 10).translate(x0 + 0.5 + dx, WALK_Y + 0.42, fz - 0.3 + dz)))), new THREE.MeshStandardMaterial({ color: 0x2a4a1a, roughness: 0.1, metalness: 0.2, transparent: true, opacity: 0.85 }));
  g.add(crate, bottles);
  g.traverse((o) => { if (o.isMesh && o !== doors && !lanterns.some((l) => l.children.includes(o))) { o.castShadow = true; o.receiveShadow = true; } });
  scene.add(g);
  g.updateMatrixWorld(true);
  colliders.push(body, roof, crate, signboard);
  return { noren, lanterns };
}

// --- 電柱と電線 ---
function createPoles(scene, colliders, street) {
  const M = {
    pole_concrete: new THREE.MeshStandardMaterial({ color: 0x5e5e60, roughness: 0.85 }),
    pole_steel: new THREE.MeshStandardMaterial({ color: 0x1c1d20, roughness: 0.6, metalness: 0.5 }),
    pole_insulator: new THREE.MeshStandardMaterial({ color: 0xb8b8b2, roughness: 0.25 }),
    pole_transformer: new THREE.MeshStandardMaterial({ color: 0x5a5e62, roughness: 0.5, metalness: 0.3 }),
    pole_lamp: new THREE.MeshStandardMaterial({ color: 0xe8eef0, emissive: 0xdfeeff, emissiveIntensity: 1.2, roughness: 0.3 }),
  };
  const dark = new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.6 });
  // Blender 製の電柱（tools/build_street.py）。街灯の腕は通りの中央へ向ける
  const poles = [[-18, -1], [-7, 1], [6.5, -1], [17, 1]];
  const tops = [];
  for (const [x, s] of poles) {
    const z = s * (CITY.front - 0.35);
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = s > 0 ? 0 : Math.PI;
    for (const [n, m] of Object.entries(M)) {
      const o = street.getObjectByName(n).clone();
      o.material = m;
      o.castShadow = n !== 'pole_lamp';
      g.add(o);
    }
    scene.add(g);
    g.updateMatrixWorld(true);
    colliders.push(g.children[0], g.children[1]);
    // 街灯：白い明かりが歩道と路面を照らす（近い2本だけ）
    if (Math.abs(x) < 10) {
      const l = new THREE.PointLight(0xe4eeff, 2.2, 9, 1.5);
      l.position.copy(new THREE.Vector3(0, 6.3, -1.45).applyMatrix4(g.matrixWorld));
      scene.add(l);
    }
    // 碍子の上（電線をかける所）：上の腕金の3つ
    tops.push([-0.75, 0, 0.75].map((dz) => new THREE.Vector3(0, 9.44, dz).applyMatrix4(g.matrixWorld)));
  }
  // 電線：となりの電柱の碍子どうしをたるませて結ぶ（通りをななめに横切る）
  const wires = [];
  const sag = (a, b, s) => {
    const pts = Array.from({ length: 21 }, (_, i) => { const t = i / 20; return a.clone().lerp(b, t).add(new THREE.Vector3(0, -s * 4 * t * (1 - t), 0)); });
    wires.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.012, 4));
  };
  for (let k = 0; k + 1 < tops.length; k++) {
    // 電柱の向きが逆（反対側の歩道）なら、碍子の並びも逆になるので入れ替えて結ぶ
    const a = tops[k], b = poles[k][1] === poles[k + 1][1] ? tops[k + 1] : [...tops[k + 1]].reverse();
    a.forEach((p, i) => sag(p, b[i], 0.7 + i * 0.15));
  }
  // 建物へ引きこむ線
  sag(tops[1][0], new THREE.Vector3(-5, 6.5, CITY.front), 0.5);
  sag(tops[2][2], new THREE.Vector3(4.5, 6.2, -CITY.front), 0.5);
  scene.add(new THREE.Mesh(mergeGeometries(wires), dark));
}

// --- 遠景のビル：通りの先と、屋根の向こうにそびえる窓明かり ---
function createSkyline(scene, rnd) {
  const geos = [], cols = [];
  const winTex = canvasTex(64, 128, (g, w, h) => {
    g.fillStyle = '#111317'; g.fillRect(0, 0, w, h);
    for (let y = 4; y < h; y += 8) for (let x = 4; x < w; x += 8) { if (rnd() < 0.35) { g.fillStyle = rnd() < 0.6 ? '#ffd9a0' : '#cfe3ff'; g.fillRect(x, y, 4, 5); } }
  });
  winTex.wrapS = winTex.wrapT = THREE.RepeatWrapping;
  const mat = new THREE.MeshStandardMaterial({ map: winTex, emissiveMap: winTex, emissive: 0xffffff, emissiveIntensity: 0.9, roughness: 0.9 });
  for (let i = 0; i < 70; i++) {
    const side = rnd() < 0.5 ? -1 : 1;
    const x = (rnd() - 0.5) * 160, z = side * (14 + rnd() * 50);
    const w = 8 + rnd() * 14, d = 8 + rnd() * 14, h = 18 + rnd() * 50;
    const g = new THREE.BoxGeometry(w, h, d);
    // 窓の大きさを実寸に合わせる
    const uv = g.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * w / 8, uv.getY(k) * h / 16);
    geos.push(g.translate(x, h / 2, z));
  }
  // 通りの突き当たり（両端）にもビル
  for (const sx of [-1, 1]) {
    const g = new THREE.BoxGeometry(14, 40, 20);
    const uv = g.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * 2, uv.getY(k) * 2.5);
    geos.push(g.translate(sx * 72, 20, 0));
  }
  const m = new THREE.Mesh(mergeGeometries(geos), mat);
  scene.add(m);
  // 屋上の赤い航空障害灯
  const blink = new THREE.MeshBasicMaterial({ color: 0xff2a1a });
  const lamps = [];
  for (let i = 0; i < 6; i++) {
    const l = new THREE.Mesh(new THREE.SphereGeometry(0.4, 8, 6), blink.clone());
    l.position.set((rnd() - 0.5) * 120, 50 + rnd() * 20, (rnd() < 0.5 ? -1 : 1) * (30 + rnd() * 30));
    scene.add(l);
    lamps.push({ m: l, ph: rnd() * 6 });
  }
  return lamps;
}

// --- 行き交う人影：黒いシルエットが歩いて通り過ぎる ---
// 人の形（Blender 製の部品）：上着か丈の長いコート、首と頭、長い髪の人も。ひざで曲がる脚、ひじで曲がる腕
class People {
  constructor(scene, rnd, sfx, street) {
    this.sfx = sfx;
    this.list = [];
    // 黒いシルエットの輪郭だけが、ネオンや店の灯りでうっすら色づく（リムライト）
    const rims = [0x5a2440, 0x1e3e5a, 0x5a3a1e, 0x3a1e5a];
    const mats = [0x0b0b0e, 0x121014, 0x0e1012, 0x15110e].map((c, i) => {
      const m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.75 });
      m.onBeforeCompile = (sh) => {
        sh.uniforms.uRim = { value: new THREE.Color(rims[i]) };
        sh.fragmentShader = 'uniform vec3 uRim;\n' + sh.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
          totalEmissiveRadiance += uRim * pow(1.0 - saturate(dot(normal, geometryViewDir)), 3.0);`);
      };
      m.customProgramCacheKey = () => 'person-rim';
      return m;
    });
    const geo = (n) => street.getObjectByName(n).geometry;
    const G = Object.fromEntries(['torso', 'coat', 'head', 'hair', 'thigh', 'shin', 'shoe', 'upperarm', 'forearm', 'hand'].map((n) => [n, geo('person_' + n)]));
    const capGeo = mergeGeometries([new THREE.SphereGeometry(0.1, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 1.73, -0.005), new THREE.CylinderGeometry(0.1, 0.1, 0.012, 12).scale(1, 1, 1.3).translate(0, 1.73, 0.05)]);
    // ビニール傘（開いた形）
    const vinylGeo = new THREE.ConeGeometry(0.55, 0.2, 16, 1, true).translate(0, -0.1, 0); // 頂点が上の浅い円すい
    const ribGeo = mergeGeometries(Array.from({ length: 8 }, (_, k) => new THREE.CylinderGeometry(0.004, 0.004, 0.58, 3).rotateZ(Math.PI / 2 - 0.36).translate(0.27, -0.1, 0).rotateY(k / 8 * Math.PI * 2)));
    const shaftGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.75, 6).translate(0, -0.37, 0);
    const vinylMat = new THREE.MeshStandardMaterial({ color: 0xdfe6ec, transparent: true, opacity: 0.28, roughness: 0.08, side: THREE.DoubleSide, depthWrite: false });
    const ribMat = new THREE.MeshStandardMaterial({ color: 0xcfd4d8, roughness: 0.4, metalness: 0.4 });
    const umbGeo = mergeGeometries([
      new THREE.CylinderGeometry(0.012, 0.012, 0.9, 6).translate(0, -0.45, 0),
      new THREE.ConeGeometry(0.05, 0.6, 8).translate(0, -0.6, 0),
    ]);
    // 歩く筋：歩道（両側）と、車の来ない間の車道
    const lanes = [-2.0, -1.8, 1.85, 2.05, -0.7, 0.8]; // 立て看板（歩道の外寄り）を避ける
    for (let i = 0; i < 11; i++) {
      const mat = mats[i % mats.length];
      const g = new THREE.Group();
      const s = 0.9 + rnd() * 0.15;
      const M = (n) => new THREE.Mesh(G[n], mat);
      g.add(M(rnd() < 0.35 ? 'coat' : 'torso'), M('head'));
      const look = rnd();
      if (look < 0.25) g.add(M('hair')); else if (look < 0.5) g.add(new THREE.Mesh(capGeo, mat));
      // 脚：もも（腰から）→ すね（ひざから）→ 靴
      const legs = [-1, 1].map((k) => {
        const hip = new THREE.Group(); hip.position.set(k * 0.09, 0.9, 0);
        hip.add(M('thigh'));
        const knee = new THREE.Group(); knee.position.y = -0.43;
        knee.add(M('shin'), M('shoe'));
        hip.add(knee);
        g.add(hip);
        return { hip, knee };
      });
      // 腕：上腕（肩から）→ 前腕と手（ひじから）
      const arms = [-1, 1].map((k) => {
        const sh = new THREE.Group(); sh.position.set(k * 0.22, 1.45, 0);
        sh.add(M('upperarm'));
        const el = new THREE.Group(); el.position.y = -0.31;
        el.add(M('forearm'), M('hand'));
        sh.add(el);
        g.add(sh);
        return { sh, el };
      });
      // 閉じた傘や鞄を持つ人も
      let umbClosed = null, umbOpen = null;
      if (rnd() < 0.4) {
        umbClosed = new THREE.Mesh(umbGeo, mat); umbClosed.position.set(0, -0.3, 0.02); arms[1].el.add(umbClosed);
        // 雨が降ると開くビニール傘：透明な張りに白い骨、ネオンがうっすら透ける
        umbOpen = new THREE.Group();
        umbOpen.add(new THREE.Mesh(vinylGeo, vinylMat), new THREE.Mesh(ribGeo, ribMat), new THREE.Mesh(shaftGeo, ribMat));
        umbOpen.position.set(0.14, 2.06, 0.12);
        umbOpen.visible = false;
        g.add(umbOpen);
      }
      else if (rnd() < 0.5) { const bag = new THREE.Mesh(box(0.3, 0.24, 0.1, 0, -0.42, 0), mat); arms[0].el.add(bag); }
      g.scale.setScalar(s);
      g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
      scene.add(g);
      const dir = rnd() < 0.5 ? 1 : -1;
      const lane = lanes[i % lanes.length];
      // 歩道の上なら少し高く
      const y = Math.abs(lane) > RW ? WALK_Y : 0;
      // 通りの外から歩いてくる
      const z = lane + (rnd() - 0.5) * 0.2;
      const p = { g, legs, arms, umbClosed, umbOpen, umbT: 0, dir, z, lane: z, y, x: -dir * (14 + rnd() * 18), v: 1.0 + rnd() * 0.5, ph: rnd() * 6, wait: 0, stepPrev: 0, mode: 'walk', heading: 0, t: 0 };
      // 最後の二人は、向かいの歩道の自販機の先で立ち話
      if (i >= 9) Object.assign(p, { mode: 'idle', x: i === 9 ? -4.3 : -3.62, z: -2.15, home: -2.15, y: WALK_Y, heading: i === 9 ? Math.PI / 2 : -Math.PI / 2 });
      this.list.push(p);
    }
  }

  update(dt, frog, rain = 0) {
    const DOOR = (IZAKAYA.x0 + IZAKAYA.x1) / 2;
    for (const p of this.list) {
      let moving = false;
      // 雨：傘を持つ人は開き、持たない人は早足に
      if (p.umbOpen) {
        p.umbT += ((rain > 0.25 ? 1 : 0) - p.umbT) * Math.min(1, dt * 2.5);
        p.umbOpen.visible = p.umbT > 0.05;
        p.umbOpen.scale.set(0.25 + 0.75 * p.umbT, 1, 0.25 + 0.75 * p.umbT);
        p.umbClosed.visible = p.umbT < 0.5;
      }
      const hurry = p.umbOpen ? 1 : 1 + 0.45 * rain;
      if (p.mode === 'idle') {
        // 立ち話の二人：雨が降ると、店先の軒下へ半歩下がる
        p.z += ((rain > 0.3 ? p.home - 0.42 : p.home) - p.z) * Math.min(1, dt * 0.8);
        // 立ち話：ほとんど動かず、ときどき手ぶりをまじえて、体を少しゆらす
        p.t += dt;
        p.arms.forEach((a, k) => {
          a.sh.rotation.x = -0.05 - (k ? 0.5 : 0) * Math.pow(Math.max(0, Math.sin(p.t * 0.6 + p.ph)), 6);
          a.el.rotation.x = -0.3 - (k ? 1.1 : 0.2) * Math.pow(Math.max(0, Math.sin(p.t * 0.6 + p.ph)), 4);
        });
        p.legs.forEach((l) => { l.hip.rotation.x = 0; l.knee.rotation.x = 0.05; });
        p.g.position.set(p.x, p.y, p.z);
        p.g.rotation.set(0, p.heading + Math.sin(p.t * 0.4 + p.ph) * 0.08, Math.sin(p.t * 0.9 + p.ph) * 0.015);
        continue;
      }
      if (p.mode === 'inside') {
        // 店の中：しばらくして、また暖簾をくぐって出てくる
        p.t -= dt;
        if (p.t <= 0) { p.mode = 'exit'; p.g.visible = true; p.x = DOOR + (Math.random() - 0.5) * 0.4; p.z = CITY.front - 0.2; p.tx = p.x + (Math.random() - 0.5); p.tz = p.lane; }
        continue;
      }
      if (p.mode === 'enter' || p.mode === 'exit') {
        const dx = p.tx - p.x, dz = p.tz - p.z, d = Math.hypot(dx, dz);
        const sp = p.v * 0.75 * dt;
        p.heading = Math.atan2(dx, dz);
        if (d <= sp) {
          if (p.mode === 'enter') { p.mode = 'inside'; p.g.visible = false; p.t = 15 + Math.random() * 30; this.sfx?.step(0.4); continue; }
          p.mode = 'walk'; p.dir = Math.random() < 0.5 ? 1 : -1; p.decided = true;
        } else { p.x += dx / d * sp; p.z += dz / d * sp; }
        p.ph += dt * p.v * 4;
        moving = true;
      } else {
        // 店の前でふと立ち止まる人も
        if (p.wait > 0) { p.wait -= dt; } else {
          p.x += p.dir * p.v * hurry * dt;
          if (Math.abs(p.x) > 32) { p.x = -p.dir * 32; p.wait = 2 + Math.random() * 8; }
          if (Math.random() < dt * 0.02 && Math.abs(p.x) < 8) p.wait = 1.5 + Math.random() * 3;
          p.ph += dt * p.v * hurry * 5.2;
          moving = true;
        }
        p.heading = p.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
        // 居酒屋の側の歩道を歩く人は、ときどき暖簾をくぐって店に入る
        if (Math.abs(p.x - DOOR) > 1) p.decided = false;
        if (!p.decided && p.lane > RW && Math.abs(p.x - DOOR) < 0.15) {
          p.decided = true;
          if (Math.random() < 0.4) { p.mode = 'enter'; p.tx = DOOR + (Math.random() - 0.5) * 0.4; p.tz = CITY.front - 0.2; }
        }
      }
      // 歩き方：脚を前後に振り、前へ出す脚はひざを曲げる。腕は脚と逆に振り、ひじは軽く曲げる
      const walking = moving ? 1 : 0;
      p.legs.forEach((l, k) => {
        const ph = p.ph + k * Math.PI;
        l.hip.rotation.x = -Math.sin(ph) * 0.42 * walking;
        l.knee.rotation.x = (0.08 + 0.75 * Math.max(0, Math.cos(ph))) * walking;
      });
      p.arms.forEach((a, k) => {
        const ph = p.ph + (1 - k) * Math.PI;
        a.sh.rotation.x = -Math.sin(ph) * 0.35 * walking;
        a.el.rotation.x = -0.25 - 0.15 * Math.max(0, -Math.sin(ph)) * walking;
      });
      // 開いた傘を持つ右腕は、振らずに胸の前で柄をにぎる
      if (p.umbT > 0.5) { p.arms[1].sh.rotation.x = -0.5; p.arms[1].el.rotation.x = -1.25; }
      p.g.position.set(p.x, p.y + Math.abs(Math.cos(p.ph)) * 0.03 * walking, p.z);
      p.g.rotation.set(0, p.heading, 0);
      // 足音：足が地面につくたび、近いほど大きく
      const step = Math.sign(Math.sin(p.ph));
      if (step !== p.stepPrev && moving) {
        const d = Math.hypot(p.x - frog.x, p.z - frog.z);
        if (d < 7) this.sfx?.step(Math.min(1, 1.2 / (d + 0.5)));
      }
      p.stepPrev = step;
      // カエルの真上を踏みそうになったら、半歩よける
      const dz = p.z - frog.z, dx = p.x - frog.x;
      if (p.mode === 'walk' && Math.abs(dx) < 0.6 && Math.abs(dz) < 0.25 && frog.y < p.y + 0.3) p.z += Math.sign(dz || 1) * dt * 0.8;
    }
  }
}

// 小雨：カメラのまわりに細い雨の筋。降ったりやんだりする
function createRain(scene, low) {
  const N = low ? 700 : 1600, BOX = 10, H = 7;
  const pos = new Float32Array(N * 6);
  const seed = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) { seed[i * 3] = Math.random() * BOX - BOX / 2; seed[i * 3 + 1] = Math.random() * H; seed[i * 3 + 2] = Math.random() * BOX - BOX / 2; }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.LineBasicMaterial({ color: 0xa8b4c4, transparent: true, opacity: 0, depthWrite: false });
  const lines = new THREE.LineSegments(geo, mat);
  lines.frustumCulled = false;
  lines.layers.set(1); // 水たまりの映り込みには描かない
  scene.add(lines);
  return {
    update(dt, cam, amt) {
      mat.opacity = 0.32 * amt;
      lines.visible = amt > 0.02;
      if (!lines.visible) return;
      const fall = 7 * dt, wind = 0.8 * dt;
      for (let i = 0; i < N; i++) {
        let y = seed[i * 3 + 1] - fall;
        seed[i * 3] += wind;
        if (y < 0) { y += H; seed[i * 3] = Math.random() * BOX - BOX / 2; seed[i * 3 + 2] = Math.random() * BOX - BOX / 2; }
        seed[i * 3 + 1] = y;
        if (seed[i * 3] > BOX / 2) seed[i * 3] -= BOX;
        const x = cam.x + seed[i * 3], z = cam.z + seed[i * 3 + 2];
        pos[i * 6] = x; pos[i * 6 + 1] = y; pos[i * 6 + 2] = z;
        pos[i * 6 + 3] = x - 0.03; pos[i * 6 + 4] = y + 0.22; pos[i * 6 + 5] = z;
      }
      geo.attributes.position.needsUpdate = true;
    },
  };
}

export function createCity(scene, colliders, { low = false, street }) {
  const rnd = mulberry32(2024);
  createStreet(scene, colliders);
  const puddles = createPuddles(scene, low);
  const flicker = createBuildings(scene, colliders, rnd, street);
  // 歩道にとめた自転車（ママチャリ）。少し傾けてスタンドで立っている
  const bikeMat = new THREE.MeshStandardMaterial({ color: 0x3a3e44, roughness: 0.45, metalness: 0.6 });
  for (const [bx, bz, yaw] of [[1.3, -2.55, 0.08], [2.05, -2.6, -0.05], [-3.6, 2.6, 3.1], [3.4, 2.62, 3.2]]) {
    const b = street.getObjectByName('bike').clone();
    b.material = bikeMat;
    b.position.set(bx, WALK_Y, bz);
    b.rotation.set(0.07, yaw, 0, 'YXZ'); // 車体の長さの軸まわりに横へ傾ける（スタンドで立つ）
    b.castShadow = true;
    scene.add(noReflect(b));
    // 当たり判定は単純な形に：車輪は薄い円盤（スポークの間をすり抜けず、車輪の面を登れる）、サドルと前かごは箱
    const col = new THREE.Group();
    for (const wx of [-0.52, 0.52]) col.add(new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.05, 24).rotateX(Math.PI / 2).translate(wx, 0.33, 0)));
    col.add(new THREE.Mesh(box(0.26, 0.06, 0.16, 0.19, 0.85, 0)), new THREE.Mesh(box(0.3, 0.24, 0.36, -0.62, 0.86, 0)));
    col.position.copy(b.position); col.rotation.copy(b.rotation);
    col.visible = false;
    scene.add(col);
    col.updateMatrixWorld(true);
    colliders.push(...col.children);
  }
  const izakaya = createIzakaya(scene, colliders, street);
  createPoles(scene, colliders, street);
  createAlleys(scene, colliders, street);
  const signals = createCrossings(scene, colliders);
  const beacons = createSkyline(scene, rnd);
  // 自動販売機（居酒屋の向かい）
  createVendingMachine(scene, colliders, { x: -1.2, z: -(CITY.front - 0.4), y: WALK_Y, rotY: Math.PI, light: 1.0, street });
  createVendingMachine(scene, colliders, { x: -0.15, z: -(CITY.front - 0.4), y: WALK_Y, rotY: Math.PI, light: 0.6, street });
  let people = null;
  let t = 0;
  const rain = createRain(scene, low);
  // 軒先の雫：店先の看板の帯の下の縁（通りの両側）に沿って
  const drips = [];
  for (let x = -12; x <= 12; x += 0.35) for (const s of [-1, 1]) if (!(s > 0 && x > IZAKAYA.x0 && x < IZAKAYA.x1)) drips.push(new THREE.Vector3(x + (Math.random() - 0.5) * 0.2, 2.44, s * (CITY.front - 0.25)));
  return {
    rocks: [],
    // 虫（蛾）の集まる灯り
    lights: [new THREE.Vector3(IZAKAYA.x0 + 0.35, 2.45, CITY.front - 0.32), new THREE.Vector3(IZAKAYA.x1 - 0.35, 2.45, CITY.front - 0.32), new THREE.Vector3(-0.7, 1.4, -(CITY.front - 1.0))],
    startPeople: (sfx) => { people = new People(scene, rnd, sfx, street); },
    get people() { return people; },
    drips,
    rainAmount: 0,
    onDrop: null, // 雨粒が水たまりに落ちた（x, z）
    update(dt, frog, cam) {
      t += dt;
      // 降ったりやんだり：ゆっくりした2つの波の重なりで、ときどき小雨
      const k = 0.5 + 0.5 * Math.sin(t * 0.045 + 2.0) * Math.sin(t * 0.027 + 0.5);
      this.rainAmount = THREE.MathUtils.smoothstep(k, 0.45, 0.7) * Math.min(1, t / 20);
      rain.update(dt, cam, this.rainAmount);
      // 水たまりに雨粒の波紋
      if (this.onDrop && this.rainAmount > 0.02) {
        for (let n = Math.floor(this.rainAmount * dt * 40 + Math.random()); n > 0; n--) {
          const p = PUDDLES[Math.floor(Math.random() * PUDDLES.length)];
          const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * 0.8;
          this.onDrop(p.x + Math.cos(a) * p.rx * r, p.z + Math.sin(a) * p.rz * r);
        }
      }
      puddles.material.uniforms.uTime.value = t;
      // ネオンのまたたき：ときどき消えかけて、また点く
      for (const f of flicker) {
        const k = Math.sin(t * 13 + f.ph) * Math.sin(t * 2.3 + f.ph * 2);
        f.mat.emissiveIntensity = f.base * (k > 0.93 ? 0.15 : 1);
      }
      // 暖簾とちょうちんが夜風にゆれる
      izakaya.noren.forEach((n, i) => { n.rotation.x = Math.sin(t * 1.3 + i * 0.7) * 0.06 + 0.03; });
      izakaya.lanterns.forEach((l, i) => { l.rotation.z = Math.sin(t * 1.1 + i * 1.9) * 0.05; });
      for (const b of beacons) b.m.visible = Math.sin(t * 2 + b.ph) > 0.2;
      // 信号：車は 青12秒→黄3秒→赤13秒。車が赤のあいだ、歩行者は青（終わりの4秒は点滅）
      const c = t % 28;
      const car = c < 12 ? 0 : c < 15 ? 1 : 2;
      const walk = car === 2 && c < 15 + 13 - 1;
      const blink = walk && c > 24 && Math.floor(t * 4) % 2 === 0;
      for (const sg of signals) {
        sg.lamps.forEach((m, i) => { m.emissiveIntensity = i === car ? 2.2 : 0.04; });
        sg.pedGo.emissiveIntensity = walk && !blink ? 2 : 0.05;
        sg.pedStop.emissiveIntensity = walk ? 0.05 : 2;
      }
      // 歩行者の青のあいだ、交差点のほうから「ピヨ、ピヨ」と誘導音（遠いので小さく）
      if (walk && people && Math.floor(c * 2) !== Math.floor((c - dt) * 2)) people.sfx?.piyo(Math.min(1, 6 / (Math.abs(Math.abs(frog.x) - 24) + 6)));
      people?.update(dt, frog, this.rainAmount);
    },
  };
}
