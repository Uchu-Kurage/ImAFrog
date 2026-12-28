// バス停：車道・歩道・バス停の標識・ベンチ・自動販売機、ときどき来るバス
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../noise.js';
import { tileNoise } from '../textures.js';
import { heightAt, CURB_Z, SIDEWALK_Y, BUS_PATH_Z, stampGrass, roadBend, roadRise } from './terrain.js';
import { MovingPart } from '../collision.js';

const ROAD_Y = 0.0;          // 車道の面
const ROAD_FAR = -8.3;       // 車道の向こう側の端
// 乗り場の床（待合小屋の下のコンクリート、一段高い）と、その上のもの
const PAD = { x0: -3.95, x1: 2.0, back: 2.5 };
export const STOP_X = 1.25;  // バス停の標識（バスの中ドアがここに来る）
const SHELTER = { x: -0.9, z: 0.85 }; // 待合小屋（床の前の中央）
export const VM = { x: -2.85, z: 0.45, w: 1.0, h: 1.83, d: 0.7 }; // 自動販売機（小屋の西どなり）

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
// 道の中心線に沿った帯（x0..x1、道の中心からの距離 z0..z1、高さ y）。u は x 方向に実寸（m）
function ribbon(x0, x1, segs, z0, z1, y) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const x = x0 + (x1 - x0) * i / segs, bz = roadBend(x), by = roadRise(x) + y;
    pos.push(x, by, bz + z0, x, by, bz + z1);
    uv.push(x, 0, x, 1);
    if (i < segs) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// 断面 prof（[道の中心からの距離のずれ, 高さ]）を道に沿って掃引する（ガードレールの波板など）
function sweep(prof, x0, x1, step, zOff, y0) {
  const pos = [], idx = [];
  const n = prof.length;
  let rings = 0;
  for (let x = x0; x <= x1 + 1e-6; x += step, rings++) {
    const bz = roadBend(x) + zOff, by = roadRise(x) + y0;
    const d = (roadBend(x + 0.1) - roadBend(x - 0.1)) / 0.2;
    const nx = -d / Math.hypot(1, d), nz = 1 / Math.hypot(1, d); // 道に直交する水平の向き
    for (const [dz, dy] of prof) pos.push(x + nx * dz, by + dy, bz + nz * dz);
  }
  for (let r = 0; r + 1 < rings; r++) for (let k = 0; k + 1 < n; k++) {
    const a = r * n + k, b = a + 1, c = a + n, e = c + 1;
    idx.push(a, c, b, b, c, e);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// 道の向き（x の増える方への接線の、y 軸まわりの角度）
const roadYaw = (x) => -Math.atan((roadBend(x + 0.1) - roadBend(x - 0.1)) / 0.2);

// --- 道路と乗り場 ---
function createRoad(scene, colliders) {
  const asphalt = grainTex(31, 128, 40, { cracks: 10 });
  asphalt.repeat.set(1 / 6.5, 1);
  const roadMat = new THREE.MeshStandardMaterial({ map: asphalt, roughness: 0.9, color: 0xd8d6d0, envMapIntensity: 0.35 });
  const road = new THREE.Mesh(ribbon(-200, 200, 400, ROAD_FAR, CURB_Z, ROAD_Y), roadMat);
  road.receiveShadow = true;
  scene.add(road);
  colliders.push(road);
  // 白線：両端の実線と、真ん中の破線（少しかすれて）。道の曲がりに沿う
  const lineTex = canvasTex(256, 32, (g, w, h) => {
    g.fillStyle = '#ebe9e2'; g.fillRect(0, 0, w, h);
    const rnd = mulberry32(5);
    for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(90,90,90,${rnd() * 0.5})`; g.fillRect(rnd() * w, rnd() * h, 2, 2); }
  });
  lineTex.wrapS = THREE.RepeatWrapping; lineTex.repeat.set(1 / 10, 1);
  const lineMat = new THREE.MeshStandardMaterial({ map: lineTex, roughness: 0.85, color: 0xb4b2ac, envMapIntensity: 0.3, polygonOffset: true, polygonOffsetFactor: -2 });
  const lines = [ribbon(-200, 200, 400, CURB_Z - 0.36, CURB_Z - 0.22, ROAD_Y + 0.002), ribbon(-200, 200, 400, ROAD_FAR + 0.22, ROAD_FAR + 0.36, ROAD_Y + 0.002)];
  const cz = (CURB_Z + ROAD_FAR) / 2;
  for (let x = -200; x < 200; x += 10) lines.push(ribbon(x, x + 5, 5, cz - 0.07, cz + 0.07, ROAD_Y + 0.002));
  const lm = new THREE.Mesh(mergeGeometries(lines), lineMat);
  lm.receiveShadow = true;
  scene.add(lm);
  // 補修のあと：色の濃いアスファルトの継ぎはぎ
  const patchMat = new THREE.MeshStandardMaterial({ color: 0x1c1c1e, roughness: 0.85, transparent: true, opacity: 0.55, polygonOffset: true, polygonOffsetFactor: -1 });
  const rnd = mulberry32(44);
  const patches = [];
  for (let k = 0; k < 7; k++) {
    const x = -14 + rnd() * 30, w = 0.8 + rnd() * 1.8, z0 = ROAD_FAR + 0.6 + rnd() * 5;
    patches.push(ribbon(x, x + w, 3, z0, z0 + 0.5 + rnd() * 1.3, ROAD_Y + 0.001));
  }
  scene.add(new THREE.Mesh(mergeGeometries(patches), patchMat));

  // 乗り場：待合小屋の下のコンクリートの床と縁石（ここだけ一段高い）
  const conc = grainTex(57, 150, 30, { cracks: 4, joints: 2 });
  conc.repeat.set(3, 1);
  const concMat = new THREE.MeshStandardMaterial({ map: conc, roughness: 0.95, color: 0x8e8a82, envMapIntensity: 0.3 });
  const curbTex = grainTex(77, 165, 26, { joints: 1 });
  curbTex.repeat.set(5, 1);
  const curbMat = new THREE.MeshStandardMaterial({ map: curbTex, roughness: 0.9, color: 0x9a978e, envMapIntensity: 0.3 });
  const X0 = PAD.x0, X1 = PAD.x1, L = X1 - X0, cx = (X0 + X1) / 2;
  const pad = new THREE.Mesh(box(L, 0.2, PAD.back - (CURB_Z + 0.15), cx, SIDEWALK_Y - 0.1, (PAD.back + CURB_Z + 0.15) / 2), concMat);
  const curb = new THREE.Mesh(box(L + 0.3, 0.24, 0.15, cx, SIDEWALK_Y + 0.02 - 0.12, CURB_Z + 0.075), curbMat);
  const ends = [X0 - 0.075, X1 + 0.075].map((x) => new THREE.Mesh(box(0.15, 0.24, PAD.back - CURB_Z, x, SIDEWALK_Y + 0.02 - 0.12, (PAD.back + CURB_Z) / 2), curbMat));
  for (const m of [pad, curb, ...ends]) { m.castShadow = m.receiveShadow = true; scene.add(m); colliders.push(m); }
  // 床の上は草を抜く（すき間から少しだけ）
  for (let x = X0 - 0.2; x <= X1 + 0.2; x += 0.25) for (let z = CURB_Z + 0.3; z < PAD.back; z += 0.5) stampGrass(x, z, 0.45, 0.04);
}

function createRoadside(scene, colliders, street) {
  const M = {
    pole_concrete: new THREE.MeshStandardMaterial({ color: 0x8a8884, roughness: 0.85 }),
    pole_steel: new THREE.MeshStandardMaterial({ color: 0x3a3a3c, roughness: 0.6, metalness: 0.5 }),
    pole_insulator: new THREE.MeshStandardMaterial({ color: 0xd8d6d0, roughness: 0.25 }),
    pole_transformer: new THREE.MeshStandardMaterial({ color: 0x8a8e92, roughness: 0.5, metalness: 0.3 }),
    pole_lamp: new THREE.MeshStandardMaterial({ color: 0xcfd4d6, roughness: 0.3 }),
  };
  const lampMat = M.pole_lamp.clone(); // 手前の電柱の街灯（夕方から点いている）
  const addPole = (x, zOff, flip, transformer, lamp = M.pole_lamp) => {
    const g = new THREE.Group();
    g.position.set(x, roadRise(x) + 0.04, roadBend(x) + zOff);
    g.rotation.y = roadYaw(x) + (flip ? Math.PI : 0);
    for (const [n, m] of Object.entries(M)) {
      if (n === 'pole_transformer' && !transformer) continue;
      const o = street.getObjectByName(n).clone();
      o.material = n === 'pole_lamp' ? lamp : m; o.castShadow = true;
      g.add(o);
    }
    scene.add(g);
    g.updateMatrixWorld(true);
    colliders.push(g.children[0]);
    return g;
  };
  // 向こう側の電柱（約30mおき、道に沿って）
  const tops = [];
  for (let x = -135; x <= 135; x += 30) {
    const g = addPole(x + 7, ROAD_FAR - 0.7, true, Math.abs(x) % 60 === 15);
    tops.push([-0.75, 0, 0.75].map((dz) => new THREE.Vector3(0, 9.44, dz).applyMatrix4(g.matrixWorld)));
  }
  // 手前の電柱：待合小屋の西。変圧器と、道路へ張り出した街灯（夕方の今はもう点いている）
  const near = addPole(-5.4, CURB_Z + 0.55, false, true, lampMat);
  const lampLight = new THREE.PointLight(0xffe2b8, 0, 22, 1.3);
  lampLight.position.copy(new THREE.Vector3(0, 6.3, -1.45).applyMatrix4(near.matrixWorld));
  scene.add(lampLight);
  const nearTops = [-0.75, 0, 0.75].map((dz) => new THREE.Vector3(0, 9.44, dz).applyMatrix4(near.matrixWorld));
  const wires = [];
  const sag = (a, b, s) => {
    const pts = Array.from({ length: 17 }, (_, j) => { const t = j / 16; return a.clone().lerp(b, t).add(new THREE.Vector3(0, -s * 4 * t * (1 - t), 0)); });
    wires.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.012, 4));
  };
  for (let k = 0; k + 1 < tops.length; k++) tops[k].forEach((a, i) => sag(a, tops[k + 1][i], 0.9));
  // 手前の電柱から、道を横切って向こうの電柱へ（何本も）
  const across = tops[4];
  nearTops.forEach((a, i) => { sag(a, across[2 - i], 1.2 + i * 0.2); sag(a, tops[3][2 - i], 1.4); });
  scene.add(new THREE.Mesh(mergeGeometries(wires), new THREE.MeshStandardMaterial({ color: 0x1a1a1c, roughness: 0.6 })));
  // ガードレール：波板と支柱。向こう側は道に沿ってずっと、手前は乗り場の前をあける
  const ws = [[0, 0], [0.03, 0.04], [0.0, 0.09], [0.03, 0.14], [0.0, 0.18], [0.008, 0.18], [0.038, 0.14], [0.008, 0.09], [0.038, 0.04], [0.008, 0.0]];
  const galv = new THREE.MeshStandardMaterial({ color: 0xb4b8ba, roughness: 0.4, metalness: 0.6, side: THREE.DoubleSide });
  const rails = [], posts = [];
  const rail = (x0, x1, zOff, sign) => {
    rails.push(sweep(ws.map(([z, y]) => [z * sign, y]), x0, x1, 1, zOff, 0.55));
    for (let x = x0; x <= x1; x += 2) {
      const p = new THREE.CylinderGeometry(0.05, 0.05, 0.75, 8).translate(x, roadRise(x) + 0.37, roadBend(x) + zOff + sign * 0.06);
      const pn = p.toNonIndexed(); pn.deleteAttribute('uv'); // 波板（UV なし）とそろえる
      posts.push(pn);
      if (Math.abs(x) < 12) colliders.push(new THREE.Mesh(p));
    }
  };
  rail(-150, 150, ROAD_FAR - 0.25, -1);
  rail(PAD.x1 + 0.5, 60, CURB_Z + 0.32, 1);
  rail(-60, -6.2, CURB_Z + 0.32, 1);
  const gr = new THREE.Mesh(mergeGeometries([...rails.map((r) => r.toNonIndexed()), ...posts]), galv);
  gr.castShadow = gr.receiveShadow = true;
  scene.add(gr);
  // 手前のガードレールの端の、丸く曲げた袖
  // カーブミラー：手前の電柱のそば、オレンジの支柱に丸い凸面鏡
  const orange = new THREE.MeshStandardMaterial({ color: 0xd8641e, roughness: 0.5 });
  const mg = new THREE.Group();
  mg.position.set(-6.1, heightAt(-6.1, CURB_Z + 0.4), CURB_Z + 0.4);
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 2.6, 12).translate(0, 1.3, 0), orange);
  const head = new THREE.Group();
  head.position.set(0, 2.55, 0);
  head.rotation.y = 0.9; // 曲がった先から来る車を映す向き
  head.add(new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.035, 10, 32), orange));
  head.add(new THREE.Mesh(new THREE.SphereGeometry(0.62, 32, 16, 0, Math.PI * 2, 0, 0.5).rotateX(-Math.PI / 2).translate(0, 0, -0.52),
    new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 1, roughness: 0.04, envMapIntensity: 2.5 })));
  head.add(new THREE.Mesh(new THREE.CylinderGeometry(0.31, 0.31, 0.03, 32).rotateX(Math.PI / 2).translate(0, 0, -0.05), orange));
  mg.add(post, head);
  mg.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  scene.add(mg);
  mg.updateMatrixWorld(true);
  colliders.push(post);
  return { lampMat, lampLight };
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
  g.position.set(0.05, SIDEWALK_Y, 0.32); // 待合小屋の前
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
    // 窓の奥は少し暗め（光るのは見本の缶と棚の照明）。白く飛ばないように
    c.fillStyle = glow ? '#55584f' : '#f6f7f3'; c.fillRect(wx, wy, ww, wh);
    for (let r = 0; r < 3; r++) {
      for (let k = 0; k < 6; k++) {
        const x = wx + 14 + k * 78, y = wy + 14 + r * 140;
        const col = products[(r * 6 + k * 5) % products.length];
        {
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
          if (!glow) { c.fillStyle = '#333'; c.font = 'bold 16px monospace'; c.fillText(rnd() < 0.5 ? '130' : '160', x + 12, y + 116); }
          // 棚ごとの照明の帯（上が明るい）
          if (glow && k === 0) { c.fillStyle = 'rgba(255,255,240,0.55)'; c.fillRect(wx, y - 8, ww, 6); }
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
  const front = new THREE.MeshStandardMaterial({ map, color: 0xa2a5a8, emissiveMap: emissive, emissive: 0xffffff, emissiveIntensity: 0.5, roughness: 0.4, envMapIntensity: 0.4 }); // 夕方：見本の窓とボタンが灯っている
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
  // 白い樹脂の空き缶入れ（丸い投入口のふた、Blender 製）
  const bin = new THREE.Group();
  const binBody = street.getObjectByName('bin_white').clone(); binBody.material = new THREE.MeshStandardMaterial({ color: 0xc8c8c2, roughness: 0.5 });
  const binLid = street.getObjectByName('bin_lid').clone(); binLid.material = new THREE.MeshStandardMaterial({ color: 0xbcbcb6, roughness: 0.45 });
  bin.add(binBody, binLid);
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
const _t = new THREE.Vector3(), _u = new THREE.Vector3(), _s = new THREE.Vector3();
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
  return { group: g, door, wheels, colMeshes, glass, frontGlass };
}

// z：車線の位置、stopX：停まる位置、t0：時間割のどこから始めるか、once：一度走り去ったらもう来ない
export class Bus {
  constructor(scene, world, sfx, { z = BUS_Z, stopX = STOP_X, t0 = 16 - 10, once = false, night = false, street, road = false } = {}) {
    this.road = road; // バス停の道（曲がりと上り）に沿って走る
    this.z = z; this.stopX = stopX; this.once = once;
    const { group, door, wheels, colMeshes, glass, frontGlass } = createBusModel({ night, street }); // 夜は車内灯の明るい窓
    this.glass = [glass, frontGlass];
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

  // 暮れ具合 k（0..1）：車内灯の窓の明るさ
  setNight(k) { for (const m of this.glass) m.emissiveIntensity = 0.25 + 0.85 * k; }

  place(x) {
    this.x = x;
    // 道の中心線に沿って：位置は曲がりと上りに、向きは道の接線に合わせる
    const fx = Math.max(-195, Math.min(195, x));
    const y = ROAD_Y + (this.road ? roadRise(fx) : 0) - 0.08 * this.kneel;
    const z = this.z + (this.road ? roadBend(fx) : 0);
    const dz = this.road ? (roadBend(fx + 0.5) - roadBend(fx - 0.5)) : 0, dy = this.road ? (roadRise(fx + 0.5) - roadRise(fx - 0.5)) : 0;
    _t.set(1, dy, dz).normalize(); _u.set(0, 1, 0).addScaledVector(_t, -_t.y).normalize(); _s.crossVectors(_t, _u);
    this._m.makeBasis(_t, _u, _s).setPosition(x, y, z);
    this.group.position.set(x, y, z);
    this.group.quaternion.setFromRotationMatrix(this._m);
    this.group.updateMatrixWorld(true);
    this.part.setMatrix(this._m);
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

// 模様を物体の座標で3方向から投影する（UV のない Blender の部品用）。scale は 1m あたりの繰り返し
function triplanar(mat, tex, scale, key) {
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.tTri = { value: tex };
    sh.vertexShader = 'varying vec3 vTP; varying vec3 vTN;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vTP = position; vTN = normal;');
    sh.fragmentShader = 'uniform sampler2D tTri; varying vec3 vTP; varying vec3 vTN;\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      vec3 tw = pow(abs(normalize(vTN)), vec3(4.0)); tw /= tw.x + tw.y + tw.z;
      vec3 tc = texture2D(tTri, vTP.zy * ${scale.toFixed(2)}).rgb * tw.x + texture2D(tTri, vTP.xz * ${scale.toFixed(2)}).rgb * tw.y + texture2D(tTri, vTP.xy * ${scale.toFixed(2)}).rgb * tw.z;
      diffuseColor.rgb *= tc;`);
  };
  mat.customProgramCacheKey = () => key;
  return mat;
}

// 雨ざらしの板：縦の木目、節、日焼けで灰色に抜けたところ
function weatheredWoodTex() {
  return canvasTex(256, 256, (c, w, h) => {
    const rnd = mulberry32(31);
    c.fillStyle = '#b8a48a'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 140; i++) {
      c.strokeStyle = `rgba(${70 + rnd() * 40},${50 + rnd() * 30},${30 + rnd() * 20},${0.25 + rnd() * 0.35})`;
      c.lineWidth = 0.5 + rnd() * 2;
      const x = rnd() * w;
      c.beginPath(); c.moveTo(x, 0); c.bezierCurveTo(x + (rnd() - 0.5) * 8, h * 0.3, x + (rnd() - 0.5) * 8, h * 0.7, x + (rnd() - 0.5) * 6, h); c.stroke();
    }
    for (let i = 0; i < 6; i++) { const x = rnd() * w, y = rnd() * h; c.fillStyle = 'rgba(60,40,25,0.55)'; c.beginPath(); c.ellipse(x, y, 3 + rnd() * 4, 6 + rnd() * 8, 0, 0, 7); c.fill(); }
    for (let i = 0; i < 40; i++) { c.fillStyle = `rgba(200,195,185,${rnd() * 0.25})`; c.fillRect(rnd() * w, rnd() * h, 4 + rnd() * 30, 20 + rnd() * 80); }
  });
}

// 古いトタン：上から垂れた錆の筋、つなぎ目の赤錆、下のほうの泥はね
function rustyTinTex() {
  return canvasTex(256, 256, (c, w, h) => {
    const rnd = mulberry32(57);
    c.fillStyle = '#c8ccce'; c.fillRect(0, 0, w, h);
    // 波板の山と谷：縦の細い明暗（弱い夕方の光でも凹凸が見えるように）
    for (let x = 0; x < w; x += 4) {
      const g = c.createLinearGradient(x, 0, x + 4, 0);
      g.addColorStop(0, 'rgba(255,255,255,0.18)'); g.addColorStop(0.5, 'rgba(0,0,0,0.16)'); g.addColorStop(1, 'rgba(255,255,255,0.18)');
      c.fillStyle = g; c.fillRect(x, 0, 4, h);
    }
    for (let i = 0; i < 26; i++) {
      const x = rnd() * w, len = h * (0.2 + rnd() * 0.8), wd = 2 + rnd() * 6;
      const g = c.createLinearGradient(0, 0, 0, len);
      g.addColorStop(0, `rgba(${120 + rnd() * 40},${60 + rnd() * 20},30,0.7)`); g.addColorStop(1, 'rgba(120,70,40,0)');
      c.fillStyle = g; c.fillRect(x, 0, wd, len);
    }
    // 細かな錆の点（水玉に見えないよう小さく淡く）
    for (let i = 0; i < 140; i++) { c.fillStyle = `rgba(${110 + rnd() * 50},${55 + rnd() * 25},25,${0.1 + rnd() * 0.25})`; c.beginPath(); c.arc(rnd() * w, rnd() * h, 0.5 + rnd() * 1.8, 0, 7); c.fill(); }
    const mud = c.createLinearGradient(0, h * 0.75, 0, h);
    mud.addColorStop(0, 'rgba(90,75,55,0)'); mud.addColorStop(1, 'rgba(90,75,55,0.6)');
    c.fillStyle = mud; c.fillRect(0, 0, w, h);
  });
}

// --- 待合小屋：木の骨組みとトタンの壁、片流れの屋根（Blender 製） ---
function createShelter(scene, colliders, street) {
  const g = new THREE.Group();
  g.position.set(SHELTER.x, SIDEWALK_Y, SHELTER.z);
  const mats = {
    shelter_wood: triplanar(new THREE.MeshStandardMaterial({ color: 0x9a8468, roughness: 0.88 }), weatheredWoodTex(), 1.2, 'shelter-wood'),
    // トタンの模様は上が錆の筋の始まり：高さ方向に1回だけ（v を高さ 2.3m に合わせる）
    shelter_tin: triplanar(new THREE.MeshStandardMaterial({ color: 0x8a9298, roughness: 0.55, metalness: 0.5, side: THREE.DoubleSide }), rustyTinTex(), 0.43, 'shelter-tin'),
    shelter_roof: new THREE.MeshStandardMaterial({ color: 0x4a4038, roughness: 0.75, metalness: 0.2 }),
  };
  for (const [n, m] of Object.entries(mats)) {
    const o = street.getObjectByName(n).clone();
    o.material = m; o.castShadow = o.receiveShadow = true;
    g.add(o);
  }
  scene.add(g);
  g.updateMatrixWorld(true);
  colliders.push(...g.children);
}

// 道の両側の杉林：まっすぐな幹と細長い円すいの樹冠（Blender 製の1本を並べる）
function createCedars(scene, street, low) {
  const n = low ? 260 : 560;
  const rnd = mulberry32(73);
  const trunk = new THREE.InstancedMesh(street.getObjectByName('cedar_trunk').geometry, new THREE.MeshStandardMaterial({ color: 0x4a3426, roughness: 0.95 }), n);
  const crown = new THREE.InstancedMesh(street.getObjectByName('cedar_crown').geometry, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 }), n);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(), p = new THREE.Vector3(), c = new THREE.Color();
  let k = 0;
  for (let tries = 0; k < n && tries < n * 20; tries++) {
    const x = -110 + rnd() * 200;
    const far = rnd() < 0.45;
    const zr = far ? -(11.5 + Math.pow(rnd(), 0.7) * 45) : 6 + Math.pow(rnd(), 0.7) * 45;
    const z = roadBend(x) + zr;
    if (!far && Math.abs(x) < 9 && zr < 10) continue; // 乗り場のうしろは、手前の広葉樹にまかせる
    const H = 17 + rnd() * 14;
    p.set(x, heightAt(x, z) - 0.4, z);
    q.setFromEuler(e.set((rnd() - 0.5) * 0.03, rnd() * 6.28, (rnd() - 0.5) * 0.03));
    sc.set(H * (0.9 + rnd() * 0.25), H, H * (0.9 + rnd() * 0.25));
    m.compose(p, q, sc);
    trunk.setMatrixAt(k, m); crown.setMatrixAt(k, m);
    crown.setColorAt(k, c.setHSL(0.28 + rnd() * 0.05, 0.35, 0.16 + rnd() * 0.07));
    k++;
  }
  trunk.count = crown.count = k;
  for (const o of [trunk, crown]) { o.castShadow = true; o.receiveShadow = true; o.computeBoundingSphere(); scene.add(o); }
}

// 道ばたの紅葉：橙・赤・黄の葉の房を、低い木や茂みのように
function createAutumn(scene, low) {
  const tex = canvasTex(256, 256, (g, w, h) => {
    const rnd = mulberry32(9);
    g.clearRect(0, 0, w, h);
    for (let i = 0; i < 160; i++) {
      const x = 20 + rnd() * (w - 40), y = 20 + rnd() * (h - 40), r = 6 + rnd() * 10;
      // 色づきはじめ：緑の残る葉に、橙・黄・くすんだ赤がまじる
      g.fillStyle = ['#b8642a', '#9a3a22', '#c8902e', '#5a6a2a', '#7a7a30', '#a8562a', '#4a5a22'][Math.floor(rnd() * 7)];
      g.save(); g.translate(x, y); g.rotate(rnd() * 6.28);
      g.beginPath(); for (let k = 0; k < 5; k++) { const a = k / 5 * Math.PI * 2; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); g.lineTo(Math.cos(a + 0.6) * r * 0.45, Math.sin(a + 0.6) * r * 0.45); } g.fill();
      g.restore();
    }
  });
  const mat = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.8 });
  const bushes = low ? 22 : 45, cards = 24;
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), mat, bushes * cards);
  const rnd = mulberry32(17);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(), p = new THREE.Vector3();
  let k = 0;
  for (let b = 0; b < bushes; b++) {
    const x = -70 + rnd() * 120;
    const far = rnd() < 0.5;
    const zr = far ? -(9.6 + rnd() * 3) : 2.8 + rnd() * 3;
    if (!far && x > PAD.x0 - 1 && x < PAD.x1 + 1) continue;
    const z = roadBend(x) + zr, h = 0.8 + rnd() * 3.5, R = 0.6 + h * 0.4;
    const base = heightAt(x, z);
    for (let i = 0; i < cards; i++) {
      p.set(x + (rnd() - 0.5) * R * 2, base + h * (0.4 + rnd() * 0.8), z + (rnd() - 0.5) * R * 2);
      q.setFromEuler(e.set(rnd() * 6.28, rnd() * 6.28, rnd() * 6.28));
      const s = 0.9 + rnd() * 0.8;
      mesh.setMatrixAt(k++, m.compose(p, q, sc.set(s, s, s)));
    }
  }
  mesh.count = k;
  mesh.castShadow = true;
  mesh.computeBoundingSphere();
  scene.add(mesh);
}

export function createBusStop(scene, colliders, { street, low = false }) {
  createRoad(scene, colliders);
  const roadside = createRoadside(scene, colliders, street);
  createShelter(scene, colliders, street);
  createCedars(scene, street, low);
  createAutumn(scene, low);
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
  rocks.push({ x: VM.x, z: VM.z, r: 0.45 }, { x: SHELTER.x, z: SHELTER.z + 0.8, r: 0.9 }, { x: 0.05, z: 0.32, r: 0.35 }, { x: STOP_X, z: CURB_Z + 0.4, r: 0.12 });
  return {
    vm,
    rocks,
    // 日の暮れ具合 u（0..1）：自販機の灯りが強まり、街灯が点く
    setEvening(u) {
      vm.front.emissiveIntensity = 0.5 + 0.6 * u;
      // 手前の街灯は夕方のうちから点いていて、暮れるほど明るく見える
      const on = 0.5 + 0.5 * THREE.MathUtils.smoothstep(u, 0.4, 0.65);
      roadside.lampMat.emissive.set(0xffe6c0);
      roadside.lampMat.emissiveIntensity = 1.6 * on;
      roadside.lampLight.intensity = 6.0 * on;
    },
    makeBus: (world, sfx) => new Bus(scene, world, sfx, { street, road: true }),
  };
}
