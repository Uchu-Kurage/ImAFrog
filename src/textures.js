// 手続き生成テクスチャ（画像ファイル不要）
import * as THREE from 'three';
import { mulberry32 } from './noise.js';

function hash2(i, j, seed) {
  let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

// タイル可能なバリューノイズ fBm（0..1 に正規化）
export function tileNoise(w, h, { px = 4, py = 4, octaves = 5, gain = 0.5, seed = 1 } = {}) {
  const out = new Float32Array(w * h);
  let amp = 1;
  for (let o = 0; o < octaves; o++) {
    const PX = px << o, PY = py << o, sd = seed * 31 + o;
    for (let y = 0; y < h; y++) {
      const fy = (y / h) * PY, iy = Math.floor(fy);
      let ty = fy - iy; ty = ty * ty * (3 - 2 * ty);
      const y0 = iy % PY, y1 = (iy + 1) % PY;
      for (let x = 0; x < w; x++) {
        const fx = (x / w) * PX, ix = Math.floor(fx);
        let tx = fx - ix; tx = tx * tx * (3 - 2 * tx);
        const x0 = ix % PX, x1 = (ix + 1) % PX;
        const a = hash2(x0, y0, sd), b = hash2(x1, y0, sd), c = hash2(x0, y1, sd), d = hash2(x1, y1, sd);
        out[y * w + x] += amp * (a + (b - a) * tx + (c - a + (d - c - b + a) * tx) * ty);
      }
    }
    amp *= gain;
  }
  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < out.length; i++) { mn = Math.min(mn, out[i]); mx = Math.max(mx, out[i]); }
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - mn) / (mx - mn);
  return out;
}

export function dataTex(data, w, h, srgb = false) {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

export function normalMap(hgt, w, h, strength) {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const l = hgt[y * w + ((x - 1 + w) % w)], r = hgt[y * w + ((x + 1) % w)];
      const u = hgt[((y - 1 + h) % h) * w + x], d = hgt[((y + 1) % h) * w + x];
      let nx = (l - r) * strength, ny = (u - d) * strength, nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len; ny /= len; nz /= len;
      const k = (y * w + x) * 4;
      data[k] = (nx * 0.5 + 0.5) * 255;
      data[k + 1] = (ny * 0.5 + 0.5) * 255;
      data[k + 2] = (nz * 0.5 + 0.5) * 255;
      data[k + 3] = 255;
    }
  }
  return dataTex(data, w, h, false);
}

// 地面用の細かいディテール（色の揺らぎ＋法線）
export function makeGroundDetail() {
  const S = 512;
  const coarse = tileNoise(S, S, { px: 4, py: 4, octaves: 4, seed: 11 });
  const fine = tileNoise(S, S, { px: 32, py: 32, octaves: 3, seed: 12 });
  const col = new Uint8Array(S * S * 4);
  const hgt = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) {
    const c = coarse[i], f = fine[i];
    const v = Math.min(1, 0.68 + 0.2 * c + 0.18 * (f - 0.5));
    col[i * 4] = v * 255 * (0.97 + 0.06 * c);
    col[i * 4 + 1] = v * 255;
    col[i * 4 + 2] = v * 255 * 0.93;
    col[i * 4 + 3] = 255;
    hgt[i] = c * 0.08 + f * 0.92;
  }
  return { map: dataTex(col, S, S, true), normal: normalMap(hgt, S, S, 14) };
}

// 岩用のゴツゴツしたディテール
export function makeRockDetail() {
  const S = 512;
  const a = tileNoise(S, S, { px: 8, py: 8, octaves: 5, gain: 0.55, seed: 41 });
  const b = tileNoise(S, S, { px: 48, py: 48, octaves: 2, seed: 42 });
  const col = new Uint8Array(S * S * 4);
  const hgt = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) {
    const ridge = 1 - Math.abs(a[i] * 2 - 1);
    const v = Math.min(1, 0.55 + 0.35 * a[i] + 0.15 * b[i] - 0.25 * Math.pow(ridge, 8));
    col[i * 4] = col[i * 4 + 1] = col[i * 4 + 2] = v * 255;
    col[i * 4 + 3] = 255;
    hgt[i] = a[i] * 0.7 + b[i] * 0.3 - Math.pow(ridge, 8) * 0.4;
  }
  return { map: dataTex(col, S, S, true), normal: normalMap(hgt, S, S, 14) };
}

export function makeWaterNormals() {
  const S = 512;
  return [7, 8].map((seed) => normalMap(tileNoise(S, S, { px: 4, py: 4, octaves: 5, gain: 0.5, seed }), S, S, 9));
}

// 樹皮（縦に伸びた割れ目）
export function makeBark() {
  const W = 256, H = 512;
  const n1 = tileNoise(W, H, { px: 14, py: 3, octaves: 4, seed: 21 });
  const n2 = tileNoise(W, H, { px: 48, py: 24, octaves: 2, seed: 22 });
  const col = new Uint8Array(W * H * 4);
  const hgt = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const crack = Math.pow(1 - Math.abs(n1[i] * 2 - 1), 5);
    const v = 0.55 + 0.45 * n2[i] - crack * 0.45;
    col[i * 4] = 98 * v;
    col[i * 4 + 1] = 82 * v;
    col[i * 4 + 2] = 66 * v;
    col[i * 4 + 3] = 255;
    hgt[i] = n2[i] * 0.4 - crack * 0.9;
  }
  return { map: dataTex(col, W, H, true), normal: normalMap(hgt, W, H, 9) };
}

function canvasTex(canvas, srgb = true) {
  const t = new THREE.CanvasTexture(canvas);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// 葉っぱの房（アルファ付き）
export function makeLeafTexture() {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const rnd = mulberry32(5);
  g.strokeStyle = '#4a3a22';
  g.lineWidth = 3;
  g.beginPath(); g.moveTo(128, 250); g.quadraticCurveTo(120, 140, 132, 30); g.stroke();
  for (let k = 0; k < 16; k++) {
    const t = 0.1 + (k / 16) * 0.85;
    const x = 128 + (rnd() - 0.5) * 10, y = 250 - t * 215;
    const side = k % 2 ? 1 : -1;
    const ang = side * (0.5 + rnd() * 0.7) - (k > 13 ? side * 0.5 : 0);
    const l = 48 + rnd() * 30, w = 14 + rnd() * 10;
    g.save();
    g.translate(x, y);
    g.rotate(ang);
    const hue = 82 + rnd() * 30, sat = 40 + rnd() * 22, lit = 22 + rnd() * 18;
    const grad = g.createLinearGradient(0, 0, 0, -l);
    grad.addColorStop(0, `hsl(${hue},${sat}%,${lit - 6}%)`);
    grad.addColorStop(1, `hsl(${hue + 6},${sat}%,${lit + 8}%)`);
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(0, 0);
    g.bezierCurveTo(w, -l * 0.3, w * 0.6, -l * 0.85, 0, -l);
    g.bezierCurveTo(-w * 0.6, -l * 0.85, -w, -l * 0.3, 0, 0);
    g.fill();
    g.strokeStyle = 'rgba(210,235,160,0.3)';
    g.lineWidth = 1.2;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -l * 0.95); g.stroke();
    g.restore();
  }
  return canvasTex(c);
}

export function makePadTexture() {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const rnd = mulberry32(9);
  const grad = g.createRadialGradient(128, 128, 4, 128, 128, 128);
  grad.addColorStop(0, '#6f9a36');
  grad.addColorStop(0.8, '#4a7a26');
  grad.addColorStop(1, '#5a4a26');
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  g.strokeStyle = 'rgba(190,220,130,0.35)';
  g.lineWidth = 1.5;
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 + rnd() * 0.08;
    g.beginPath(); g.moveTo(128, 128);
    g.quadraticCurveTo(128 + Math.cos(a + 0.1) * 60, 128 + Math.sin(a + 0.1) * 60, 128 + Math.cos(a) * 126, 128 + Math.sin(a) * 126);
    g.stroke();
  }
  for (let i = 0; i < 400; i++) {
    g.fillStyle = `rgba(${rnd() > 0.5 ? '30,50,10' : '150,180,90'},${0.08 + rnd() * 0.1})`;
    g.beginPath(); g.arc(rnd() * S, rnd() * S, 1 + rnd() * 3, 0, Math.PI * 2); g.fill();
  }
  return canvasTex(c);
}

// アカメアマガエル風の目（球のUV中心 = +X 方向が瞳）
export function makeEyeTexture() {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const rnd = mulberry32(3);
  g.fillStyle = '#c8140e';
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 260; i++) {
    const a = rnd() * Math.PI * 2, r0 = 12 + rnd() * 20, r1 = 60 + rnd() * 70;
    g.strokeStyle = rnd() > 0.5 ? 'rgba(255,90,40,0.25)' : 'rgba(90,0,0,0.25)';
    g.lineWidth = 1 + rnd() * 1.5;
    g.beginPath();
    g.moveTo(128 + Math.cos(a) * r0 * 0.5, 128 + Math.sin(a) * r0);
    g.lineTo(128 + Math.cos(a) * r1 * 0.5, 128 + Math.sin(a) * r1);
    g.stroke();
  }
  const vg = g.createRadialGradient(128, 128, 30, 128, 128, 150);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(50,0,0,0.75)');
  g.fillStyle = vg;
  g.fillRect(0, 0, S, S);
  g.strokeStyle = 'rgba(240,190,70,0.7)';
  g.lineWidth = 4;
  g.beginPath(); g.ellipse(128, 128, 15, 64, 0, 0, Math.PI * 2); g.stroke();
  g.fillStyle = '#050303';
  g.beginPath(); g.ellipse(128, 128, 9, 56, 0, 0, Math.PI * 2); g.fill();
  return canvasTex(c);
}

export function makeBlobTexture() {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(0,0,0,0.6)');
  grad.addColorStop(0.5, 'rgba(0,0,0,0.3)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  return canvasTex(c, false);
}

// ニホンアマガエル風の目：金色の虹彩と横長の瞳（球のUV中心 = +X 方向が瞳）
export function makeGoldEyeTexture() {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const rnd = mulberry32(13);
  g.fillStyle = '#6b4a14';
  g.fillRect(0, 0, S, S);
  const ig = g.createRadialGradient(128, 128, 10, 128, 128, 120);
  ig.addColorStop(0, '#e8c25a');
  ig.addColorStop(0.45, '#c99a32');
  ig.addColorStop(0.8, '#8a6218');
  ig.addColorStop(1, '#2a1c08');
  g.fillStyle = ig;
  g.beginPath(); g.ellipse(128, 128, 64, 118, 0, 0, Math.PI * 2); g.fill();
  // 虹彩の細かい網目
  for (let i = 0; i < 500; i++) {
    const a = rnd() * Math.PI * 2, r = 20 + rnd() * 90;
    g.fillStyle = rnd() > 0.5 ? 'rgba(40,25,5,0.35)' : 'rgba(255,225,140,0.3)';
    g.beginPath(); g.ellipse(128 + Math.cos(a) * r * 0.5, 128 + Math.sin(a) * r, 1 + rnd() * 2, 1 + rnd() * 3, a, 0, Math.PI * 2); g.fill();
  }
  // 瞳（横長）
  g.fillStyle = '#070505';
  g.beginPath(); g.ellipse(128, 128, 30, 36, 0, 0, Math.PI * 2); g.fill();
  g.strokeStyle = 'rgba(20,12,4,0.8)';
  g.lineWidth = 4;
  g.beginPath(); g.ellipse(128, 128, 66, 120, 0, 0, Math.PI * 2); g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// 皮膚の細かい粒々（タイル用の法線マップ）
export function makeSkinDetail() {
  const S = 512;
  const a = tileNoise(S, S, { px: 64, py: 64, octaves: 2, seed: 71 });
  const b = tileNoise(S, S, { px: 16, py: 16, octaves: 3, seed: 72 });
  const h = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) h[i] = Math.pow(a[i], 1.6) * 0.8 + b[i] * 0.2;
  return normalMap(h, S, S, 10);
}
