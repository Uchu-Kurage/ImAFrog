// バス停：車道・歩道・バス停の標識・ベンチ・自動販売機、ときどき来るバス
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../noise.js';
import { tileNoise } from '../textures.js';
import { heightAt, CURB_Z, SIDEWALK_Y, BUS_PATH_Z, stampGrass } from './terrain.js';
import { MovingPart } from '../collision.js';

const ROAD_Y = 0.0;          // 車道の面
const ROAD_FAR = -8.3;       // 車道の向こう側の端
const WALK_BACK = 0.85;      // 歩道のうしろの端
export const STOP_X = 0.55;  // バス停の標識（バスの中ドアがここに来る）
export const VM = { x: -2.3, z: 0.45, w: 1.0, h: 1.83, d: 0.7 }; // 自動販売機

function canvasTex(w, h, draw, { srgb = true, repeat = null } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  t.anisotropy = 8;
  return t;
}

// ざらついた灰色の面（アスファルト・コンクリート）。ひびと染みを少し
function grainTex(seed, base, spread, { cracks = 0, joints = 0, size = 512 } = {}) {
  const n = tileNoise(size, size, { px: 8, py: 8, octaves: 6, seed });
  const big = tileNoise(size, size, { px: 2, py: 2, octaves: 3, seed: seed + 7 });
  return canvasTex(size, size, (g, w, h) => {
    const img = g.createImageData(w, h);
    const rnd = mulberry32(seed);
    for (let i = 0; i < w * h; i++) {
      const speck = rnd() < 0.06 ? (rnd() - 0.5) * 70 : 0;
      const v = base + (n[i] - 0.5) * spread + (big[i] - 0.5) * spread * 0.8 + speck;
      img.data[i * 4] = v; img.data[i * 4 + 1] = v * 0.99; img.data[i * 4 + 2] = v * 0.96; img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    g.strokeStyle = 'rgba(25,25,25,0.55)';
    for (let k = 0; k < cracks; k++) {
      g.lineWidth = 0.6 + rnd() * 1.2;
      let x = rnd() * w, y = rnd() * h;
      g.beginPath(); g.moveTo(x, y);
      for (let s = 0; s < 14; s++) { x += (rnd() - 0.5) * 40; y += (rnd() - 0.5) * 40; g.lineTo(x, y); }
      g.stroke();
    }
    if (joints) {
      // 歩道の目地
      g.strokeStyle = 'rgba(40,38,35,0.6)'; g.lineWidth = 2;
      for (let k = 0; k <= joints; k++) { g.beginPath(); g.moveTo((k / joints) * w, 0); g.lineTo((k / joints) * w, h); g.stroke(); }
    }
  }, { repeat: [1, 1] });
}

function box(w, h, d, x, y, z) {
  return new THREE.BoxGeometry(w, h, d).translate(x, y, z);
}

// --- 道路と歩道 ---
function createRoad(scene, colliders) {
  const asphalt = grainTex(31, 92, 46, { cracks: 10 });
  asphalt.repeat.set(60, 2);
  const roadMat = new THREE.MeshStandardMaterial({ map: asphalt, roughness: 0.95, color: 0x9a9894, envMapIntensity: 0.35 });
  const W = 400, D = CURB_Z - ROAD_FAR;
  const road = new THREE.Mesh(new THREE.PlaneGeometry(W, D).rotateX(-Math.PI / 2).translate(0, ROAD_Y, (CURB_Z + ROAD_FAR) / 2), roadMat);
  road.receiveShadow = true;
  scene.add(road);
  colliders.push(road);
  // 白線：端の実線と、真ん中の破線（少しかすれて）
  const lineTex = canvasTex(256, 32, (g, w, h) => {
    g.fillStyle = '#ebe9e2'; g.fillRect(0, 0, w, h);
    const rnd = mulberry32(5);
    for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(90,90,90,${rnd() * 0.5})`; g.fillRect(rnd() * w, rnd() * h, 2, 2); }
  }, { repeat: [40, 1] });
  const lineMat = new THREE.MeshStandardMaterial({ map: lineTex, roughness: 0.85, color: 0xb4b2ac, envMapIntensity: 0.3, polygonOffset: true, polygonOffsetFactor: -2 });
  const lines = [];
  for (const z of [CURB_Z - 0.28, ROAD_FAR + 0.3]) lines.push(new THREE.PlaneGeometry(W, 0.15).rotateX(-Math.PI / 2).translate(0, ROAD_Y + 0.002, z));
  const cz = (CURB_Z + ROAD_FAR) / 2;
  for (let x = -W / 2; x < W / 2; x += 10) lines.push(new THREE.PlaneGeometry(5, 0.15).rotateX(-Math.PI / 2).translate(x + 2.5, ROAD_Y + 0.002, cz));
  const lm = new THREE.Mesh(mergeGeometries(lines), lineMat);
  lm.receiveShadow = true;
  scene.add(lm);

  // 縁石と歩道（バス停のまわりだけ歩道、その先は草地が車道に接する）
  const conc = grainTex(57, 150, 30, { cracks: 3, joints: 2 });
  conc.repeat.set(7, 1);
  const concMat = new THREE.MeshStandardMaterial({ map: conc, roughness: 0.95, color: 0xa8a49b, envMapIntensity: 0.3 });
  const curbTex = grainTex(77, 165, 26, { joints: 1 });
  curbTex.repeat.set(16, 1);
  const curbMat = new THREE.MeshStandardMaterial({ map: curbTex, roughness: 0.9, color: 0xb0ada4, envMapIntensity: 0.3 });
  const L = 14;
  const walk = new THREE.Mesh(box(L, 0.2, WALK_BACK - (CURB_Z + 0.15), 0, SIDEWALK_Y - 0.1, (WALK_BACK + CURB_Z + 0.15) / 2), concMat);
  const curb = new THREE.Mesh(box(L + 0.3, 0.24, 0.15, 0, SIDEWALK_Y + 0.02 - 0.12, CURB_Z + 0.075), curbMat);
  // 歩道の切れ目にも縁石（両端）
  const ends = [-1, 1].map((s) => new THREE.Mesh(box(0.15, 0.24, WALK_BACK - CURB_Z, s * (L / 2 + 0.075), SIDEWALK_Y + 0.02 - 0.12, (WALK_BACK + CURB_Z) / 2), curbMat));
  // 草地と車道の境：低い縁石がずっと続く
  const edge = new THREE.Mesh(box(W, 0.14, 0.14, 0, 0.05, CURB_Z + 0.07), curbMat);
  for (const m of [walk, curb, ...ends, edge]) { m.castShadow = m.receiveShadow = true; scene.add(m); colliders.push(m); }
  // 歩道の上は草を抜く（すき間から少しだけ）
  for (let x = -L / 2 - 0.3; x <= L / 2 + 0.3; x += 0.25) stampGrass(x, 0.3, 0.7, 0.04);
}

// --- バス停の標識：丸い看板、時刻表、重しの台 ---
function createSign(scene, colliders, street) {
  const g = new THREE.Group();
  g.position.set(STOP_X, SIDEWALK_Y, CURB_Z + 0.4);
  const steel = new THREE.MeshStandardMaterial({ color: 0xa9adb0, roughness: 0.4, metalness: 0.7 });
  const paint = new THREE.MeshStandardMaterial({ color: 0x9d998e, roughness: 0.8 });
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2.25, 12).translate(0, 1.125 + 0.08, 0), steel);
  // 重し：回し引きのコンクリートとゴムの縁（Blender 製）
  const base = street.getObjectByName('sign_base').clone(); base.material = paint;
  const rubber = street.getObjectByName('sign_rubber').clone(); rubber.material = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.85 });
  const signTex = canvasTex(512, 512, (c, w, h) => {
    c.fillStyle = '#f4f2ea'; c.beginPath(); c.arc(256, 256, 250, 0, Math.PI * 2); c.fill();
    c.lineWidth = 34; c.strokeStyle = '#2c6db0'; c.beginPath(); c.arc(256, 256, 222, 0, Math.PI * 2); c.stroke();
    c.fillStyle = '#2c6db0'; c.fillRect(40, 196, 432, 120);
    c.fillStyle = '#fff'; c.font = 'bold 84px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('原っぱ前', 256, 258);
    c.fillStyle = '#2c6db0'; c.font = 'bold 56px sans-serif'; c.fillText('バス', 256, 130);
    c.font = '34px sans-serif'; c.fillText('のりば', 256, 380);
    // 日焼けと汚れ
    const rnd = mulberry32(9);
    for (let i = 0; i < 300; i++) { c.fillStyle = `rgba(120,110,90,${rnd() * 0.12})`; c.beginPath(); c.arc(rnd() * w, rnd() * h, rnd() * 18, 0, 7); c.fill(); }
  });
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.015, 40).rotateZ(Math.PI / 2).rotateY(Math.PI / 2).translate(0, 2.2, 0),
    [new THREE.MeshStandardMaterial({ color: 0xa0a0a0, metalness: 0.5, roughness: 0.4 }), new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.6, color: 0xc4c4c4 }), new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.6, color: 0xc4c4c4 })]);
  const ttTex = canvasTex(256, 384, (c, w, h) => {
    c.fillStyle = '#f2f0e6'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#333'; c.font = 'bold 22px sans-serif'; c.fillText('時刻表', 86, 34);
    c.font = '18px monospace';
    const rows = [['7', '12 48'], ['9', '05'], ['11', '20'], ['13', '35'], ['15', '50'], ['17', '10 45'], ['19', '30']];
    rows.forEach(([hh, mm], i) => { c.fillText(hh.padStart(2, ' '), 30, 80 + i * 40); c.fillText(mm, 90, 80 + i * 40); });
    c.fillRect(70, 52, 1, 300);
    const rnd = mulberry32(3);
    for (let i = 0; i < 120; i++) { c.fillStyle = `rgba(140,120,80,${rnd() * 0.15})`; c.fillRect(rnd() * w, rnd() * h, rnd() * 30, rnd() * 20); }
  });
  const tt = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.38, 0.02).translate(0, 1.35, 0.03),
    [paint, paint, paint, paint, new THREE.MeshStandardMaterial({ map: ttTex, roughness: 0.7, color: 0xbdbdbd }), paint]);
  for (const m of [pole, base, rubber, disc, tt]) { m.castShadow = m.receiveShadow = true; g.add(m); }
  scene.add(g);
  g.updateMatrixWorld(true);
  colliders.push(pole, base, tt);
}

// --- ベンチ：日焼けした木の板と、さびた脚 ---
function createBench(scene, colliders, street) {
  const g = new THREE.Group();
  g.position.set(-0.75, SIDEWALK_Y, 0.42);
  const woodTex = canvasTex(256, 64, (c, w, h) => {
    const rnd = mulberry32(21);
    c.fillStyle = '#8a7558'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 70; i++) {
      c.strokeStyle = `rgba(${60 + rnd() * 40},${48 + rnd() * 30},${34 + rnd() * 20},${0.25 + rnd() * 0.3})`;
      c.lineWidth = 0.5 + rnd() * 1.5;
      const y = rnd() * h;
      c.beginPath(); c.moveTo(0, y); c.bezierCurveTo(w * 0.3, y + (rnd() - 0.5) * 6, w * 0.7, y + (rnd() - 0.5) * 6, w, y + (rnd() - 0.5) * 4); c.stroke();
    }
    // 雨で灰色に抜けたところ
    for (let i = 0; i < 40; i++) { c.fillStyle = `rgba(170,165,155,${rnd() * 0.18})`; c.fillRect(rnd() * w, rnd() * h, rnd() * 60, rnd() * 10); }
  });
  const wood = new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.85 });
  const rust = new THREE.MeshStandardMaterial({ color: 0x5b4a3a, roughness: 0.75, metalness: 0.4 });
  // Blender 製：鋳物の脇枠（反った背もたれ）と、角の丸い板
  const seat = street.getObjectByName('bench_wood').clone(); seat.material = wood;
  const frame = street.getObjectByName('bench_iron').clone(); frame.material = rust;
  for (const m of [seat, frame]) { m.castShadow = m.receiveShadow = true; g.add(m); }
  g.rotation.y = 0.04;
  scene.add(g);
  g.updateMatrixWorld(true);
  colliders.push(seat, frame);
}

// --- 自動販売機 ---
function vmFrontTexture() {
  const W = 512, H = 940;
  const products = ['#c8362e', '#2f6fb5', '#e8e2d0', '#2d8a4e', '#e0a426', '#5a3b26', '#87c3e8', '#d94f7c', '#f1f1f1', '#3b3b3b', '#a3c94a', '#e46d2a'];
  const draw = (c, glow) => {
    const rnd = mulberry32(glow ? 99 : 98);
    c.fillStyle = glow ? '#000' : '#e9ebec'; c.fillRect(0, 0, W, H);
    // 上の帯
    if (!glow) { c.fillStyle = '#1f5fa8'; c.fillRect(0, 0, W, 60); c.fillStyle = '#fff'; c.font = 'bold 30px sans-serif'; c.fillText('つめた〜い', 26, 42); c.fillStyle = '#e8483a'; c.fillText('あたたか〜い', 290, 42); }
    // 見本の窓（3段×6列）
    const wx = 22, wy = 72, ww = W - 44, wh = 430;
    c.fillStyle = glow ? '#d8dccf' : '#f6f7f3'; c.fillRect(wx, wy, ww, wh);
    for (let r = 0; r < 3; r++) {
      for (let k = 0; k < 6; k++) {
        const x = wx + 14 + k * 78, y = wy + 14 + r * 140;
        const col = products[(r * 6 + k * 5) % products.length];
        if (!glow) {
          const tall = (r + k) % 3 === 0;
          const cw = tall ? 34 : 44, ch = tall ? 96 : 76;
          const cx = x + 30 - cw / 2, cy = y + 92 - ch;
          // 缶とペットボトル：側面に光の筋
          const gr = c.createLinearGradient(cx, 0, cx + cw, 0);
          gr.addColorStop(0, col); gr.addColorStop(0.3, '#ffffff'); gr.addColorStop(0.45, col); gr.addColorStop(1, '#222');
          c.fillStyle = gr;
          if (tall) { c.fillRect(cx, cy + 16, cw, ch - 16); c.fillRect(cx + 9, cy, cw - 18, 18); }
          else c.fillRect(cx, cy, cw, ch);
          c.fillStyle = 'rgba(255,255,255,0.75)'; c.fillRect(cx + 4, cy + ch * 0.45, cw - 8, 10);
          c.fillStyle = '#333'; c.font = 'bold 16px monospace'; c.fillText(rnd() < 0.5 ? '130' : '160', x + 12, y + 116);
        }
        // 押しボタン（光る）
        c.fillStyle = glow ? '#7fb6ff' : '#3d7fd6';
        c.fillRect(x + 12, y + 122, 36, 9);
      }
    }
    if (glow) return;
    // 下の広告
    const ad = c.createLinearGradient(0, 520, 0, 760);
    ad.addColorStop(0, '#9fd4f0'); ad.addColorStop(1, '#2b7fc0');
    c.fillStyle = ad; c.fillRect(22, 520, 330, 240);
    c.fillStyle = 'rgba(255,255,255,0.85)'; c.beginPath(); c.ellipse(180, 640, 60, 90, 0.3, 0, 7); c.fill();
    c.fillStyle = '#fff'; c.font = 'bold 34px sans-serif'; c.fillText('のどに、', 46, 570); c.fillText('すっと。', 220, 740);
    // お金を入れるところ（右）
    c.fillStyle = '#4a4e52'; c.fillRect(370, 520, 120, 240);
    c.fillStyle = '#18d14a'; c.font = 'bold 24px monospace'; c.fillText('   0', 384, 556);
    c.fillStyle = '#1b1d1f'; c.fillRect(420, 580, 8, 40); c.fillRect(380, 640, 96, 10);
    c.fillStyle = '#ddd'; c.font = '13px sans-serif'; c.fillText('硬貨', 434, 600); c.fillText('おつり', 400, 704);
    // 取り出し口
    c.fillStyle = '#26292b'; c.fillRect(40, 800, 330, 110);
    c.fillStyle = '#3a3e42'; c.fillRect(46, 806, 318, 50);
    c.fillStyle = '#ccc'; c.font = '16px sans-serif'; c.fillText('とりだしぐち', 150, 896);
    // 釣り銭口
    c.fillStyle = '#1f2224'; c.fillRect(392, 800, 80, 70);
    // 日焼けと汚れ、下のほうの泥はね
    for (let i = 0; i < 260; i++) { c.fillStyle = `rgba(110,100,85,${rnd() * 0.08})`; c.beginPath(); c.arc(rnd() * W, rnd() * H, rnd() * 24, 0, 7); c.fill(); }
    const mud = c.createLinearGradient(0, H - 90, 0, H);
    mud.addColorStop(0, 'rgba(90,75,55,0)'); mud.addColorStop(1, 'rgba(90,75,55,0.35)');
    c.fillStyle = mud; c.fillRect(0, H - 90, W, 90);
  };
  const map = canvasTex(W, H, (c) => draw(c, false));
  const emissive = canvasTex(W, H, (c) => draw(c, true));
  return { map, emissive, W, H };
}

// 夜の街でも使う：x, z, rotY（0 で前面が -Z）、y：置く面の高さ、light：足もとを照らす灯りの強さ
export function createVendingMachine(scene, colliders, { x = VM.x, z = VM.z, y = SIDEWALK_Y, rotY = 0, light: lightPower = 0.7, street }) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = rotY;
  const { map, emissive, W, H } = vmFrontTexture();
  const front = new THREE.MeshStandardMaterial({ map, color: 0xb8bbbd, emissiveMap: emissive, emissive: 0xffffff, emissiveIntensity: 0.5, roughness: 0.4, envMapIntensity: 0.4 }); // 夕方：見本の窓とボタンが灯っている
  const body = new THREE.MeshStandardMaterial({ color: 0xa9adae, roughness: 0.55, metalness: 0.15, envMapIntensity: 0.4 });
  // 外装は Blender 製（丸い角、上のひさし、側面の継ぎ目、うしろの通気口）。前面の絵は、2cm へこんだ所にはめた板
  const main = street.getObjectByName('vm_shell').clone();
  main.material = body;
  const FW = VM.w - 0.06, FH = VM.h - 0.1;
  const fz = -VM.d / 2 + 0.019; // 前面の板（ローカル）
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(FW, FH).rotateY(Math.PI).translate(0, 0.06 + VM.h / 2, fz), front);
  const toY = (py) => 0.11 + FH * (1 - py / H);
  const toX = (px) => -(px / W - 0.5) * FW; // 前面は -Z を向くので左右が反転
  // 見本窓のガラス（前に少し出して映り込み）
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(VM.w - 0.09, VM.h * 430 / H).rotateY(Math.PI).translate(0, toY(72 + 215), fz - 0.012),
    new THREE.MeshPhysicalMaterial({ color: 0xffffff, transparent: true, opacity: 0.08, roughness: 0.08, metalness: 0, envMapIntensity: 0.5 }));
  // お釣りのレバー：お金を入れるところの右下、銀色の小さな出っぱり
  const leverX = toX(430), leverY = toY(690);
  const lever = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.022, 0.04).translate(leverX, leverY, fz - 0.02),
    new THREE.MeshStandardMaterial({ color: 0xc9cdd1, metalness: 0.85, roughness: 0.3 }));
  // 取り出し口と釣り銭口はへこませる（フチだけ出す）
  const rim = new THREE.MeshStandardMaterial({ color: 0x55595d, metalness: 0.5, roughness: 0.4 });
  const outlet = new THREE.Mesh(mergeGeometries([
    box(0.66, 0.015, 0.03, toX(205), toY(800), fz - 0.012), box(0.66, 0.015, 0.03, toX(205), toY(910), fz - 0.012),
    box(0.16, 0.012, 0.035, toX(432), toY(870), fz - 0.015),
  ]), rim);
  // 横の空き缶入れ
  const bin = new THREE.Group();
  const binMat = new THREE.MeshStandardMaterial({ color: 0x3f7f4d, roughness: 0.55 });
  bin.add(new THREE.Mesh(box(0.36, 0.62, 0.32, 0, 0.31, 0), binMat));
  const hole = new THREE.Mesh(new THREE.CircleGeometry(0.06, 20).translate(0, 0.5, -0.161).rotateY(0), new THREE.MeshBasicMaterial({ color: 0x0d0d0d }));
  hole.geometry.rotateY(Math.PI); hole.position.z = -0.322;
  bin.add(hole);
  bin.position.set(-(VM.w / 2 + 0.24), 0, -0.1);
  for (const m of [main, panel, glass, lever, outlet, ...bin.children]) { m.castShadow = m !== glass; m.receiveShadow = true; }
  g.add(main, panel, glass, lever, outlet, bin);
  // 当たり判定は前面の板にそろえた箱（縁や台座の段、取り出し口のフチで、登る途中に引っかからないように）
  const col = new THREE.Mesh(box(VM.w, VM.h + 0.06, VM.d - 0.02, 0, (VM.h + 0.06) / 2, 0.01));
  col.visible = false;
  g.add(col);
  scene.add(g);
  g.updateMatrixWorld(true);
  colliders.push(col, lever, bin.children[0]);
  // 機械の灯り（足もとをほのかに照らす）
  const light = new THREE.PointLight(0xdfeaff, lightPower, 2.4, 2);
  light.position.set(0, 1.1, -VM.d / 2 - 0.6).applyMatrix4(g.matrixWorld);
  scene.add(light);
  // レバーの上（ワールド座標）：幼なじみとは別の、アマガエルの居場所
  const top = new THREE.Vector3(leverX, leverY + 0.011, fz - 0.02).applyMatrix4(g.matrixWorld);
  return { leverTop: top, front };
}

// --- バス：遠くから来て停まり、ドアを開けて待ち、また走り去る ---
const BUS = { L: 9.0, W: 2.3, H: 3.05, clear: 0.21 }; // 裾は低め：縁石から跳べば届く
const BUS_Z = CURB_Z - 0.03 - BUS.W / 2;
const DOOR_Z = BUS.W / 2 - 0.03; // 戸袋のへこみの中 // 車線の中の位置（左側を歩道に寄せる）

function busDestTexture() {
  return canvasTex(512, 96, (c, w, h) => {
    c.fillStyle = '#111'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#ffb02e'; c.font = 'bold 56px sans-serif'; c.textBaseline = 'middle';
    c.fillText('海浜公園', 40, 50); c.font = 'bold 40px sans-serif'; c.fillText('行', 300, 54);
    c.fillStyle = '#ffb02e'; c.font = 'bold 28px monospace'; c.fillText('12', 430, 50);
  });
}

function createBusModel({ night = false, street }) {
  const g = new THREE.Group();
  const { L, W, H, clear } = BUS;
  const cream = new THREE.MeshStandardMaterial({ color: 0xb9b2a0, roughness: 0.4, metalness: 0.1, envMapIntensity: 0.5 });
  const green = new THREE.MeshStandardMaterial({ color: 0x24603f, roughness: 0.45, metalness: 0.1, envMapIntensity: 0.5 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2a2c2e, roughness: 0.6 });
  // 窓：夕方なので車内灯がともり、暖かい光が透けて見える
  // 窓：黒いゴムの縁、ガラス越しの座席の背もたれと吊り革、天井の灯り。上の方は空が映る
  const winTex = (front) => canvasTex(256, 256, (c, w, h) => {
    const sky = c.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#5a6478'); sky.addColorStop(0.35, '#2a2f3a'); sky.addColorStop(1, '#151820');
    c.fillStyle = sky; c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(255,214,150,0.55)'; c.fillRect(0, 18, w, 10); // 天井の灯り
    c.fillStyle = 'rgba(10,10,12,0.85)';
    if (front) { c.beginPath(); c.arc(w * 0.3, h * 0.92, 46, Math.PI, 0); c.fill(); c.fillRect(w * 0.55, h * 0.7, 60, 80); } // ハンドルと運転席
    else {
      for (let k = 0; k < 2; k++) { const x = 30 + k * 120; c.fillRect(x, h * 0.62, 80, h * 0.4); c.beginPath(); c.arc(x + 40, h * 0.62, 40, Math.PI, 0); c.fill(); } // 座席
      c.strokeStyle = 'rgba(10,10,12,0.8)'; c.lineWidth = 3;
      for (let x = 40; x < w; x += 70) { c.beginPath(); c.moveTo(x, 28); c.lineTo(x, 70); c.stroke(); c.beginPath(); c.arc(x, 78, 8, 0, 7); c.stroke(); } // 吊り革
    }
    c.strokeStyle = '#0c0c0e'; c.lineWidth = 16; c.strokeRect(0, 0, w, h); // ゴムの縁
    c.fillStyle = 'rgba(255,255,255,0.08)'; c.beginPath(); c.moveTo(w * 0.1, 0); c.lineTo(w * 0.35, 0); c.lineTo(w * 0.05, h); c.lineTo(0, h); c.fill(); // 映り込みの筋
  });
  const sideTex = winTex(false), frontTex = winTex(true);
  const glass = new THREE.MeshPhysicalMaterial({ map: sideTex, emissiveMap: sideTex, emissive: 0xffd8a8, emissiveIntensity: night ? 1.1 : 0.25, roughness: 0.08, metalness: 0, envMapIntensity: 1.2, clearcoat: 1 });
  const frontGlass = glass.clone(); frontGlass.map = frontTex; frontGlass.emissiveMap = frontTex;
  const bodyH = H - clear;
  // Blender で作った車体（tools/build_street.py）：丸い角、寝かせた前の窓、窓の奥まった縁、タイヤのくぼみ
  const part = (name, m) => { const o = street.getObjectByName(name).clone(); o.material = m; return o; };
  // 緑の帯（窓の下と裾）は高さで塗り分けて、丸い角にもそのまま回り込ませる
  cream.onBeforeCompile = (sh) => {
    sh.uniforms.uStripe = { value: green.color };
    sh.vertexShader = 'varying float vBusY;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vBusY = position.y;');
    sh.fragmentShader = 'uniform vec3 uStripe; varying float vBusY;\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      float band = step(1.22, vBusY) * step(vBusY, 1.38) + step(vBusY, ${(clear + 0.32).toFixed(2)});
      diffuseColor.rgb = mix(diffuseColor.rgb, uStripe, clamp(band, 0.0, 1.0));`);
  };
  cream.customProgramCacheKey = () => 'bus-body';
  const body = part('bus_body', cream);
  const windows = new THREE.Group();
  windows.add(part('bus_glass_side', glass), part('bus_glass_front', frontGlass));
  // 中ドア（ガラス入りの2枚戸）。戸袋のへこみの中で、開くときは外へ少し出て横へすべる
  const door = new THREE.Group();
  const doorLeaf = (x) => {
    const leaf = new THREE.Group();
    leaf.add(new THREE.Mesh(box(0.5, 2.05, 0.03, 0, 0, 0), dark));
    leaf.add(new THREE.Mesh(new THREE.PlaneGeometry(0.4, 1.3).translate(0, 0.3, 0.017), glass));
    leaf.position.set(x, clear + 1.08, DOOR_Z);
    return leaf;
  };
  door.leaves = [doorLeaf(-0.25), doorLeaf(0.25)];
  door.add(...door.leaves);
  // 行き先の表示（前と左側）
  const destMat = new THREE.MeshStandardMaterial({ map: busDestTexture(), emissiveMap: busDestTexture(), emissive: 0xffffff, emissiveIntensity: 0.8 });
  // ライトは点けて走る（夕方と夜）
  const lamp = new THREE.MeshStandardMaterial({ color: 0xf5f3e8, emissive: 0xfff0c8, emissiveIntensity: 3.0, roughness: 0.2 });
  const tail = new THREE.MeshStandardMaterial({ color: 0x8a1410, emissive: 0xff2010, emissiveIntensity: 1.2, roughness: 0.3 });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x1c1c1c, roughness: 0.9 });
  const hubMat = new THREE.MeshStandardMaterial({ color: 0x9a9ea2, metalness: 0.7, roughness: 0.35 });
  const wheels = [];
  for (const x of [-L / 2 + 2.0, L / 2 - 2.1]) {
    for (const sz of [-1, 1]) {
      const w = new THREE.Group();
      const t = street.getObjectByName('bus_wheel').clone();
      // タイヤとホイール（ナット）は別の材質（書き出しでは 1 つのメッシュに 2 つの材質）
      t.traverse((o) => { if (o.isMesh) o.material = /hub/i.test(o.material.name) ? hubMat : tireMat; });
      if (sz < 0) t.rotation.y = Math.PI; // ホイールの面を外へ
      w.add(t);
      w.position.set(x, 0.46, sz * (W / 2 - 0.2));
      wheels.push(w);
    }
  }
  g.add(body, windows, door, part('bus_dest_front', destMat), part('bus_dest_side', destMat), part('bus_dark', dark), part('bus_lamp', lamp), part('bus_tail', tail), ...wheels);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  windows.traverse((o) => { o.castShadow = false; });
  // 当たり判定用（バスのローカル座標）：車体の箱とタイヤ
  const colMeshes = [
    new THREE.Mesh(box(L, bodyH, W, 0, clear + bodyH / 2, 0)),
    ...wheels.map((w) => new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.28, 16).rotateX(Math.PI / 2).translate(w.position.x, w.position.y, w.position.z))),
  ];
  return { group: g, door, wheels, colMeshes };
}

// z：車線の位置、stopX：停まる位置、t0：時間割のどこから始めるか、once：一度走り去ったらもう来ない
export class Bus {
  constructor(scene, world, sfx, { z = BUS_Z, stopX = STOP_X, t0 = 16 - 10, once = false, night = false, street } = {}) {
    this.z = z; this.stopX = stopX; this.once = once;
    const { group, door, wheels, colMeshes } = createBusModel({ night, street }); // 夜は車内灯の明るい窓
    this.group = group; this.door = door; this.wheels = wheels;
    scene.add(group);
    this.part = world.add(new MovingPart(colMeshes));
    this.sfx = sfx;
    // 時間割（秒）：待ち → 近づいて停まる → ドアを開けて待つ → 走り去る
    this.T = { gone: 16, arrive: 8, dwell: 13, depart: 9 };
    this.kneel = 0; // 停まっている間は車体を低くする（ニーリング）：縁石から歩いて貼りつける
    this.t = t0; // バス停では、最初のバスは始めて10秒ほどで来る
    this.x = 999;
    this.speed = 0;
    this.phase = 'gone';
    this.doorOpen = 0;
    this.onEvent = null;
    this._m = new THREE.Matrix4();
    this.place(999);
  }

  place(x) {
    this.x = x;
    const y = ROAD_Y - 0.08 * this.kneel;
    this.group.position.set(x, y, this.z);
    this.group.updateMatrixWorld(true);
    this.part.setMatrix(this._m.makeTranslation(x, y, this.z));
  }

  update(dt) {
    const T = this.T;
    this.t += dt;
    const total = T.gone + T.arrive + T.dwell + T.depart;
    if (this.t > total) { if (this.once) { this.t = total; this.gone = true; } else this.t -= total; }
    let t = this.gone ? 0 : this.t, x, phase;
    const stopX = this.stopX;
    if (t < T.gone) { phase = 'gone'; x = 999; }
    else if ((t -= T.gone) < T.arrive) { phase = 'arrive'; const u = t / T.arrive; x = stopX + 75 * (1 - u) * (1 - u); }
    else if ((t -= T.arrive) < T.dwell) { phase = 'dwell'; x = stopX; this.dwellT = t; }
    else { t -= T.dwell; phase = 'depart'; const u = t / T.depart; x = stopX - 95 * u * u; }
    if (phase !== this.phase) {
      this.phase = phase;
      if (phase === 'dwell') this.sfx?.busDoor();
      if (phase === 'depart') this.sfx?.busDoor();
      this.onEvent?.(phase);
    }
    const prevX = this.x;
    this.kneel += ((phase === 'dwell' && this.dwellT > 0.4 && this.dwellT < T.dwell - 1.0 ? 1 : 0) - this.kneel) * Math.min(1, dt * 2.5);
    this.place(x);
    this.speed = phase === 'gone' ? 0 : (prevX - x) / Math.max(dt, 1e-4);
    // タイヤを回す
    for (const w of this.wheels) w.rotation.z += (this.speed * dt) / 0.46;
    // ドア：停まって少ししてから開き、発車の少し前に閉まる
    const want = phase === 'dwell' && this.dwellT > 0.8 && this.dwellT < T.dwell - 1.6 ? 1 : 0;
    this.doorOpen += (want - this.doorOpen) * Math.min(1, dt * 3);
    this.door.leaves.forEach((leaf, i) => {
      const s = i ? 1 : -1;
      leaf.position.x = s * (0.25 + 0.42 * this.doorOpen);
      leaf.position.z = DOOR_Z + 0.07 * Math.sin(Math.PI * Math.min(1, this.doorOpen * 1.3));
    });
    // エンジン音：近いほど大きく、加速中は高く
    const dist = Math.hypot(this.x, this.z);
    const level = phase === 'gone' ? 0 : Math.min(1, 9 / (dist + 3));
    this.sfx?.engine(level, phase === 'depart' ? 1 : phase === 'arrive' ? 0.6 : 0.35);
  }
}

// 道路の付属物：向こう側の電柱と電線、ガードレール、歩道の端のカーブミラー
function createRoadside(scene, colliders, street) {
  // 電柱（夜の街と同じ Blender 製）。街灯の腕は道路へ向ける。夕方なので灯りはまだ点いていない
  const M = {
    pole_concrete: new THREE.MeshStandardMaterial({ color: 0x8a8884, roughness: 0.85 }),
    pole_steel: new THREE.MeshStandardMaterial({ color: 0x3a3a3c, roughness: 0.6, metalness: 0.5 }),
    pole_insulator: new THREE.MeshStandardMaterial({ color: 0xd8d6d0, roughness: 0.25 }),
    pole_transformer: new THREE.MeshStandardMaterial({ color: 0x8a8e92, roughness: 0.5, metalness: 0.3 }),
    pole_lamp: new THREE.MeshStandardMaterial({ color: 0xcfd4d6, roughness: 0.3 }),
  };
  const zP = ROAD_FAR - 0.7;
  const tops = [];
  // 日が沈むと点く街灯（バス停にいちばん近い x = -8 の1本だけ光を落とす）
  const lampLight = new THREE.PointLight(0xe4eeff, 0, 26, 1.2);
  for (let x = -135; x <= 135; x += 30) {
    const g = new THREE.Group();
    g.position.set(x + 7, 0.04, zP);
    g.rotation.y = Math.PI;
    for (const [n, m] of Object.entries(M)) {
      if (n === 'pole_transformer' && Math.abs(x) % 60 !== 15) continue; // 変圧器は1本おき
      const o = street.getObjectByName(n).clone();
      o.material = m; o.castShadow = true;
      g.add(o);
    }
    scene.add(g);
    g.updateMatrixWorld(true);
    if (x === -15) { lampLight.position.copy(new THREE.Vector3(0, 6.3, -1.45).applyMatrix4(g.matrixWorld)); scene.add(lampLight); }
    tops.push([-0.75, 0, 0.75].map((dz) => new THREE.Vector3(0, 9.44, dz).applyMatrix4(g.matrixWorld)));
  }
  const wires = [];
  for (let k = 0; k + 1 < tops.length; k++) {
    tops[k].forEach((a, i) => {
      const b = tops[k + 1][i];
      const pts = Array.from({ length: 17 }, (_, j) => { const t = j / 16; return a.clone().lerp(b, t).add(new THREE.Vector3(0, -0.9 * 4 * t * (1 - t), 0)); });
      wires.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.012, 4));
    });
  }
  scene.add(new THREE.Mesh(mergeGeometries(wires), new THREE.MeshStandardMaterial({ color: 0x1a1a1c, roughness: 0.6 })));
  // ガードレール（道路の向こう側）：波形の板と支柱
  const prof = new THREE.Shape();
  const ws = [[0, 0], [0.03, 0.04], [0.0, 0.09], [0.03, 0.14], [0.0, 0.18], [0.008, 0.18], [0.038, 0.14], [0.008, 0.09], [0.038, 0.04], [0.008, 0.0]];
  ws.forEach(([z, y], i) => (i ? prof.lineTo(z, y) : prof.moveTo(z, y)));
  const railLen = 300;
  const rail = new THREE.ExtrudeGeometry(prof, { depth: railLen, bevelEnabled: false }).rotateY(Math.PI / 2).translate(-railLen / 2, 0.55, ROAD_FAR - 0.25);
  const galv = new THREE.MeshStandardMaterial({ color: 0xb4b8ba, roughness: 0.4, metalness: 0.6, side: THREE.DoubleSide });
  const posts = [];
  for (let x = -railLen / 2; x <= railLen / 2; x += 2) posts.push(new THREE.CylinderGeometry(0.05, 0.05, 0.75, 8).translate(x, 0.37, ROAD_FAR - 0.19));
  // 押し出しの板は index なし、円柱は index ありなので、そろえてから結合する
  const gr = new THREE.Mesh(mergeGeometries([rail, ...posts].map((p) => (p.index ? p.toNonIndexed() : p))), galv);
  gr.castShadow = gr.receiveShadow = true;
  scene.add(gr);
  // カーブミラー：歩道の東の端、オレンジの支柱に丸い凸面鏡
  const orange = new THREE.MeshStandardMaterial({ color: 0xd8641e, roughness: 0.5 });
  const mg = new THREE.Group();
  mg.position.set(6.6, SIDEWALK_Y, CURB_Z + 0.35);
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 2.6, 12).translate(0, 1.3, 0), orange);
  const head = new THREE.Group();
  head.position.set(0, 2.55, 0);
  head.rotation.y = -0.9; // 東から来る車を映す向き
  head.add(new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.035, 10, 32), orange));
  head.add(new THREE.Mesh(new THREE.SphereGeometry(0.62, 32, 16, 0, Math.PI * 2, 0, 0.5).rotateX(-Math.PI / 2).translate(0, 0, -0.52),
    new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 1, roughness: 0.04, envMapIntensity: 2.5 })));
  head.add(new THREE.Mesh(new THREE.CylinderGeometry(0.31, 0.31, 0.03, 32).rotateX(Math.PI / 2).translate(0, 0, -0.05), orange));
  mg.add(post, head);
  mg.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  scene.add(mg);
  mg.updateMatrixWorld(true);
  colliders.push(post);
  return { lampMat: M.pole_lamp, lampLight };
}

export function createBusStop(scene, colliders, { street }) {
  createRoad(scene, colliders);
  const roadside = createRoadside(scene, colliders, street);
  createSign(scene, colliders, street);
  createBench(scene, colliders, street);
  const vm = createVendingMachine(scene, colliders, { street });
  // 東の踏み分け道（草原へ帰る）：草を薄く
  for (let x = 2.4; x <= 5.5; x += 0.2) stampGrass(x, BUS_PATH_Z + Math.sin(x * 1.3) * 0.08, 0.32, 0.2);
  // 歩道のうしろの草むらに、小さな石をいくつか
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x6b675e, roughness: 0.95 });
  const rnd = mulberry32(12);
  const rocks = [];
  for (let i = 0; i < 7; i++) {
    const x = -3.4 + rnd() * 6.8, z = 1.1 + rnd() * 1.6;
    if (Math.abs(z - BUS_PATH_Z) < 0.4 && x > 2) continue;
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(0.05 + rnd() * 0.08, 1), rockMat);
    m.position.set(x, heightAt(x, z) + 0.01, z);
    m.scale.set(1, 0.6, 1.2); m.rotation.y = rnd() * 6;
    m.castShadow = m.receiveShadow = true;
    scene.add(m); colliders.push(m);
    rocks.push({ x, z, r: 0.08 });
  }
  rocks.push({ x: VM.x, z: VM.z, r: 0.45 }, { x: -0.75, z: 0.42, r: 0.35 }, { x: STOP_X, z: CURB_Z + 0.4, r: 0.12 });
  return {
    vm,
    rocks,
    // 日の暮れ具合 u（0..1）：自販機の灯りが強まり、街灯が点く
    setEvening(u) {
      vm.front.emissiveIntensity = 0.5 + 0.6 * u;
      const on = THREE.MathUtils.smoothstep(u, 0.5, 0.62);
      roadside.lampMat.emissive.set(0xdfeeff);
      roadside.lampMat.emissiveIntensity = 1.4 * on;
      roadside.lampLight.intensity = 9.0 * on;
    },
    makeBus: (world, sfx) => new Bus(scene, world, sfx, { street }),
  };
}
