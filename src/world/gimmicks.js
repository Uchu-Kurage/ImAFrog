// 池のギミック：竹の筧（滑り台）と、岩壁の割れ目（トンネル）の奥の隠し部屋
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32, createNoise3D } from '../noise.js';
import { globalUniforms, patchMaterial, photoTriplanarPatch } from '../shared.js';
import { tubeGeometry } from './geometry.js';
import { heightAt, pondDistance, stampGrass, addWalkZone, WATER_Y } from './terrain.js';

const UP = new THREE.Vector3(0, 1, 0);

// 角度 a の方向で、池からの距離 pd になる地点
export function pointAtPd(a, pd) {
  let r = 0.5;
  while (r < 12 && pondDistance(Math.cos(a) * r, Math.sin(a) * r) < pd) r += 0.01;
  return new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r);
}

// 点 (x,z) から折れ線（xz）までの距離
function distToPolyline(x, z, pts) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const dx = b.x - a.x, dz = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.y) * dz) / (dx * dx + dz * dz)));
    best = Math.min(best, Math.hypot(x - (a.x + dx * t), z - (a.y + dz * t)));
  }
  return best;
}

// ================================================================ 配置（岩壁を作る前に決める）
export function gimmickLayout() {
  // 筧：西の岩の上から、池へ向かって下る
  const slideTop = pointAtPd(Math.PI + 0.12, 3.25);
  const slideEnd = pointAtPd(Math.PI - 0.06, 1.45);
  const rockAt = pointAtPd(Math.PI + 0.12, 3.5);
  const slideLine = [rockAt, slideTop, slideEnd];
  // 登り道の丸太：砂利の縁から、筧の上端の脇の足場へ
  const back2 = slideTop.clone().sub(slideEnd).normalize();
  const side2 = new THREE.Vector2(-back2.y, back2.x);
  // 丸太は筧の上端に横から突き当たる：登りきってそのまま進むと、樋のふちを越えて中へ入る
  const step = slideTop.clone().addScaledVector(side2, 0.1).addScaledVector(back2, -0.06);
  // 下端は歩ける砂利の帯の中に置く
  const rbGuess = slideTop.clone().addScaledVector(side2, 1.05).addScaledVector(back2, -0.55);
  const rampBot = pointAtPd(Math.atan2(rbGuess.y, rbGuess.x), 2.5);
  const rampLine = [rampBot, step];
  // 割れ目：東の岩壁を抜けて、外側の隠し部屋へ
  const ta = 0.12;
  const t0 = pointAtPd(ta, 2.7);
  const t1 = pointAtPd(ta + 0.015, 3.6);
  const t2 = pointAtPd(ta - 0.01, 4.6);
  const room = pointAtPd(ta, 5.55);
  const tunnelLine = [t0, t1, t2, room];
  const mouth = pointAtPd(ta, 3.2); // 管の口は岩のすき間の奥に隠す
  return {
    slideTop, slideEnd, rockAt, slideLine, tunnelLine, room, mouth,
    // 岩壁の岩をここに置かない
    step, rampBot, side2, back2,
    blocked: (x, z, w) => distToPolyline(x, z, slideLine.slice(1)) < 0.12 + w * 0.5
      || distToPolyline(x, z, rampLine) < 0.1 + w * 0.5
      || distToPolyline(x, z, tunnelLine) < 0.16 + w * 0.55
      || Math.hypot(x - room.x, z - room.y) < 0.5 + w * 0.55,
    // 筧の上に乗せる台の岩
    extraRocks: [],
  };
}

// ================================================================ スキャンした岩を置く（濡れた岩）
function rockKit(scanned) {
  const variants = [];
  scanned.traverse((o) => {
    if (!o.isMesh) return;
    o.geometry.computeBoundingBox();
    const size = new THREE.Vector3();
    o.geometry.boundingBox.getSize(size);
    const wet = o.material.clone();
    wet.color = new THREE.Color(0.5, 0.52, 0.48);
    wet.roughness = 0.42;
    wet.envMapIntensity = 1.6;
    variants.push({ geo: o.geometry, mat: wet, size, flat: size.y / Math.max(size.x, size.z) < 0.6 });
  });
  const rnd = mulberry32(333);
  // (x, z) に、底が baseY・高さ h・幅がおよそ w の岩を置く。flat で平たい岩を選ぶ
  return (scene, colliders, x, z, { w, h = null, baseY = null, flat = null, rotY = null }) => {
    const pool = flat === null ? variants : variants.filter((v) => v.flat === flat);
    const v = pool[Math.floor(rnd() * pool.length)];
    let sc = w / Math.max(v.size.x, v.size.z);
    if (h !== null) sc = h / v.size.y;
    const m = new THREE.Mesh(v.geo, v.mat);
    m.scale.setScalar(sc);
    m.rotation.set((rnd() - 0.5) * 0.12, rotY ?? rnd() * 6.28, (rnd() - 0.5) * 0.12);
    m.position.set(x, baseY ?? heightAt(x, z) - 0.04, z);
    m.castShadow = m.receiveShadow = true;
    scene.add(m);
    m.updateMatrixWorld(true);
    colliders.push(m);
    return { mesh: m, top: m.position.y + v.size.y * sc, width: Math.max(v.size.x, v.size.z) * sc };
  };
}

// ================================================================ 竹の筧
function bambooTexture() {
  const W = 128, H = 512;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const rnd = mulberry32(12);
  const grad = g.createLinearGradient(0, 0, W, 0);
  grad.addColorStop(0, '#55702a'); grad.addColorStop(0.5, '#7d9236'); grad.addColorStop(1, '#55702a');
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);
  // 縦すじ
  for (let i = 0; i < 160; i++) {
    g.fillStyle = `rgba(${rnd() > 0.5 ? '30,45,10' : '200,210,120'},${0.05 + rnd() * 0.08})`;
    g.fillRect(rnd() * W, 0, 1 + rnd() * 2, H);
  }
  // 古びた茶色のしみ
  for (let i = 0; i < 18; i++) {
    g.fillStyle = `rgba(110,85,40,${0.1 + rnd() * 0.2})`;
    g.beginPath(); g.ellipse(rnd() * W, rnd() * H, 4 + rnd() * 14, 10 + rnd() * 40, 0, 0, 7); g.fill();
  }
  // 節（タイルごとに1つ）
  g.fillStyle = 'rgba(40,40,15,0.55)'; g.fillRect(0, H * 0.5 - 3, W, 3);
  g.fillStyle = 'rgba(230,230,170,0.35)'; g.fillRect(0, H * 0.5, W, 5);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

// 半分に割った竹（内面・外面・縁・上端の節）
function halfPipeGeometry(curve, R, th, segs, tile) {
  const rs = 18;
  const inner = [], outer = [], uvI = [], uvO = [];
  const frames = [];
  let v = 0, prev = null;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const C = curve.getPointAt(t), T = curve.getTangentAt(t);
    const side = new THREE.Vector3().crossVectors(T, UP).normalize();
    const n = new THREE.Vector3().crossVectors(side, T).normalize();
    if (prev) v += C.distanceTo(prev);
    prev = C;
    frames.push({ C, side, n });
    for (let j = 0; j <= rs; j++) {
      const th2 = (Math.PI * j) / rs;
      const d = side.clone().multiplyScalar(Math.cos(th2)).addScaledVector(n, -Math.sin(th2));
      inner.push(...C.clone().addScaledVector(d, R).toArray());
      outer.push(...C.clone().addScaledVector(d, R + th).toArray());
      uvI.push(j / rs, v / tile); uvO.push(j / rs, v / tile);
    }
  }
  const row = rs + 1;
  const idx = [];
  for (let i = 0; i < segs; i++) for (let j = 0; j < rs; j++) {
    const a = i * row + j, b = a + row;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const mk = (pos, uv) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx.slice());
    g.computeVertexNormals();
    return g;
  };
  const gI = mk(inner, uvI), gO = mk(outer, uvO);
  // 縁（内と外をつなぐ帯）と、上端の節（半円の板）
  const rim = [], rimUv = [], rimIdx = [];
  for (const j of [0, rs]) {
    const base = rim.length / 3;
    for (let i = 0; i <= segs; i++) {
      const k = (i * row + j) * 3;
      rim.push(inner[k], inner[k + 1], inner[k + 2], outer[k], outer[k + 1], outer[k + 2]);
      rimUv.push(0, 0, 1, 0);
    }
    for (let i = 0; i < segs; i++) { const a = base + i * 2; rimIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const capBase = rim.length / 3;
  const f0 = frames[0];
  rim.push(...f0.C.toArray()); rimUv.push(0.5, 0.5);
  for (let j = 0; j <= rs; j++) { const k = j * 3; rim.push(outer[k], outer[k + 1], outer[k + 2]); rimUv.push(0, 0); }
  for (let j = 0; j < rs; j++) rimIdx.push(capBase, capBase + 1 + j, capBase + 2 + j);
  const gR = new THREE.BufferGeometry();
  gR.setAttribute('position', new THREE.Float32BufferAttribute(rim, 3));
  gR.setAttribute('uv', new THREE.Float32BufferAttribute(rimUv, 2));
  gR.setIndex(rimIdx);
  gR.computeVertexNormals();
  return { inner: gI, outer: mergeGeometries([gO, gR]), frames };
}

// 流れる水（細長い帯にすじが流れる）
function waterMaterial(speed = 1.2) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { uTime: globalUniforms.uTime },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      uniform float uTime; varying vec2 vUv;
      float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + 1.0), f.x), f.y); }
      void main() {
        vec2 p = vec2(vUv.x * 6.0, vUv.y * 3.0 - uTime * ${speed.toFixed(2)} * 3.0);
        float s = n(p) * 0.6 + n(p * 2.7 + 3.1) * 0.4;
        float edge = smoothstep(0.0, 0.25, vUv.x) * smoothstep(1.0, 0.75, vUv.x);
        float a = (0.18 + 0.45 * smoothstep(0.55, 0.9, s)) * edge;
        gl_FragColor = vec4(mix(vec3(0.55, 0.7, 0.68), vec3(1.0), smoothstep(0.6, 0.95, s)), a);
      }`,
  });
}

function ribbon(curve, width, segs, liftFn) {
  const pos = [], uv = [], idx = [];
  let v = 0, prev = null;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const C = curve.getPointAt(t), T = curve.getTangentAt(t);
    const side = new THREE.Vector3().crossVectors(T, UP).normalize();
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
    if (prev) v += C.distanceTo(prev);
    prev = C;
    const L = liftFn ? liftFn(t) : new THREE.Vector3();
    for (const s of [-1, 1]) {
      pos.push(...C.clone().add(L).addScaledVector(side, (s * width) / 2).toArray());
      uv.push((s + 1) / 2, v / 0.25);
    }
  }
  for (let i = 0; i < segs; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

export function createSlide(scene, colliders, layout, fx, { scanned, bark }) {
  const placeRock = rockKit(scanned);
  const R = 0.055, TH = 0.006;
  const { slideTop, slideEnd } = layout;
  const y0 = heightAt(slideTop.x, slideTop.y) + 0.62, y1 = WATER_Y + 0.13;
  // 横から見てゆるく弧を描き、上から見て少し曲がる
  const perp = new THREE.Vector2(-(slideEnd.y - slideTop.y), slideEnd.x - slideTop.x).normalize();
  const pts = [];
  for (let k = 0; k <= 5; k++) {
    const t = k / 5;
    const xz = slideTop.clone().lerp(slideEnd, t).addScaledVector(perp, Math.sin(t * Math.PI) * 0.12);
    pts.push(new THREE.Vector3(xz.x, y1 + (y0 - y1) * Math.pow(1 - t, 1.35), xz.y));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  const len = curve.getLength();
  const tex = bambooTexture();
  const { inner, outer, frames } = halfPipeGeometry(curve, R, TH, 90, 0.36);
  const outMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, side: THREE.DoubleSide });
  const inMat = new THREE.MeshStandardMaterial({ color: 0xc9c28a, roughness: 0.35, side: THREE.DoubleSide });
  const mOut = new THREE.Mesh(outer, outMat), mIn = new THREE.Mesh(inner, inMat);
  for (const m of [mOut, mIn]) { m.castShadow = m.receiveShadow = true; scene.add(m); colliders.push(m); }
  // 樋の底を流れる水
  const water = new THREE.Mesh(ribbon(curve, R * 0.9, 90, (t) => {
    const f = frames[Math.round(t * 90)];
    return f.n.clone().multiplyScalar(-R * 0.86);
  }), waterMaterial(1.4));
  scene.add(water);

  // 支え：無造作に転がった岩と、池の底から斜めに突き出た倒れ枝
  const under = (t) => {
    const C = curve.getPointAt(t);
    return { C, bottom: C.y - R - TH };
  };
  // 上端の奥：水が湧き出す大きな岩（筧の上端はこの岩に食いこむ）
  const back = new THREE.Vector3(slideTop.x - slideEnd.x, 0, slideTop.y - slideEnd.y).normalize();
  const sideV = new THREE.Vector3(-back.z, 0, back.x); // 筧の上端から見た横方向
  // 水の湧く大きな岩（上端の奥）
  const srcX = slideTop.x + back.x * 0.42, srcZ = slideTop.y + back.z * 0.42;
  placeRock(scene, colliders, srcX, srcZ, { w: 0.75, h: y0 + 0.32 - heightAt(srcX, srcZ), flat: false });
  // 上端の脇の足場：上面が樋のふちと同じ高さの岩。ここから樋へ降りる
  // 上端の脇の足場：上面が樋のふちと同じ高さの岩。丸太を登りきると、ここから樋へ入る
  const stX = layout.step.x, stZ = layout.step.y;
  placeRock(scene, colliders, stX + layout.side2.x * 0.06, stZ + layout.side2.y * 0.06, { w: 0.24, h: y0 - 0.09 - heightAt(stX, stZ), flat: false });
  // 登り道：池の縁から筧の上端へ、斜めに立てかかった太い苔むした丸太（乗って歩ける）
  const rampR0 = 0.075;
  const rampTop = new THREE.Vector3(stX, y0 - rampR0 * 0.95, stZ);
  const rb = layout.rampBot;
  const rampBot = new THREE.Vector3(rb.x, heightAt(rb.x, rb.y) - rampR0 * 0.5, rb.y);
  const rdir = rampTop.clone().sub(rampBot).setY(0).normalize();
  const rampCurve = new THREE.CatmullRomCurve3([
    rampBot.clone().addScaledVector(rdir, -0.12).add(new THREE.Vector3(0, -0.03, 0)),
    rampBot,
    rampBot.clone().lerp(rampTop, 0.5).add(new THREE.Vector3(0, 0.03, 0)),
    rampTop,
    rampTop.clone().addScaledVector(rdir, 0.03).add(new THREE.Vector3(0, -0.02, 0)),
  ]);
  const rampR = (t) => rampR0 * (1 - 0.25 * t) * (1 + 0.05 * Math.sin(t * 37));
  const barkMatR = new THREE.MeshStandardMaterial({ map: bark.colorRough, normalMap: bark.normal, color: 0x7a7a60, roughness: 0.9 });
  // 上を向いた面ほど苔におおわれる
  barkMatR.onBeforeCompile = (sh) => {
    sh.vertexShader = 'varying float vUpN;\n' + sh.vertexShader.replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n vUpN = normalize(mat3(modelMatrix) * objectNormal).y;');
    sh.fragmentShader = 'varying float vUpN;\n' + sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.09, 0.16, 0.035) * (0.7 + dot(diffuseColor.rgb, vec3(0.6))), smoothstep(0.25, 0.75, vUpN) * 0.85);');
  };
  barkMatR.customProgramCacheKey = () => 'ramp-mossbark';
  const ramp = new THREE.Mesh(tubeGeometry((t, o) => o.copy(rampCurve.getPointAt(t)), rampR, { lenSegs: 40, radSegs: 18, uRepeat: 1, vScale: 1 / bark.size }), barkMatR);
  ramp.castShadow = ramp.receiveShadow = true;
  scene.add(ramp);
  colliders.push(ramp);
  const rampLine = [rampBot, rampTop].map((p) => new THREE.Vector2(p.x, p.z));
  addWalkZone((x, z) => distToPolyline(x, z, rampLine) < 0.18 || Math.hypot(x - stX, z - stZ) < 0.25);
  stampGrass(rb.x, rb.y, 0.15, 0.3);
  // 途中を受ける岩（上面が樋の底にふれる高さ）
  for (const t of [0.3, 0.58]) {
    const u = under(t);
    const g = heightAt(u.C.x, u.C.z);
    placeRock(scene, colliders, u.C.x, u.C.z, { w: 0.3, h: u.bottom - g + 0.06, baseY: g - 0.06, flat: false });
  }
  // 先端近く：池の底から斜めに伸びた枝が樋を受ける
  const barkMat = new THREE.MeshStandardMaterial({ map: bark.colorRough, normalMap: bark.normal, color: 0x8a8070, roughness: 0.9 });
  const u = under(0.86), T = curve.getTangentAt(0.86);
  const side = new THREE.Vector3().crossVectors(T, UP).normalize();
  const b0 = u.C.clone().addScaledVector(side, 0.16).addScaledVector(T, -0.06);
  b0.y = Math.min(heightAt(b0.x, b0.z), WATER_Y - 0.1);
  const b1 = u.C.clone().addScaledVector(side, -0.09);
  b1.y = u.bottom + 0.004;
  const b2 = b1.clone().addScaledVector(side, -0.08).add(new THREE.Vector3(0, 0.05, 0));
  const branch = new THREE.CatmullRomCurve3([b0, b0.clone().lerp(b1, 0.5).add(new THREE.Vector3(0, 0.02, 0)), b1, b2]);
  const branchGeo = tubeGeometry((t, o) => o.copy(branch.getPointAt(t)), (t) => 0.012 * (1 - 0.6 * t), { lenSegs: 16, radSegs: 8, uRepeat: 1, vScale: 1 / bark.size });
  // 小枝
  const tw0 = branch.getPointAt(0.55), tw1 = tw0.clone().add(new THREE.Vector3(0.03, 0.07, -0.02).addScaledVector(T, 0.04));
  const twig = tubeGeometry((t, o) => o.lerpVectors(tw0, tw1, t), (t) => 0.005 * (1 - 0.7 * t), { lenSegs: 4, radSegs: 6, uRepeat: 1, vScale: 1 / bark.size });
  const branchMesh = new THREE.Mesh(mergeGeometries([branchGeo, twig]), barkMat);
  branchMesh.castShadow = branchMesh.receiveShadow = true;
  scene.add(branchMesh);
  colliders.push(branchMesh);

  // 岩の割れ目から湧き出して、筧の上端に落ちる水
  const fall = (from, vel, dur) => new THREE.CatmullRomCurve3(Array.from({ length: 10 }, (_, k) => {
    const t = (k / 9) * dur;
    return from.clone().addScaledVector(vel, t).add(new THREE.Vector3(0, -4.9 * t * t, 0));
  }));
  const feedEnd = new THREE.Vector3(slideTop.x, y0 + 0.22, slideTop.y).addScaledVector(back, 0.14);
  const feedFall = fall(feedEnd, back.clone().multiplyScalar(-0.45), Math.sqrt(0.24 / 4.9));
  scene.add(new THREE.Mesh(ribbon(feedFall, 0.016, 12), waterMaterial(2.0)));
  // 先端から池へ落ちる水
  const endP = curve.getPointAt(1).addScaledVector(frames[90].n, -R * 0.8);
  const endT = curve.getTangentAt(1);
  const outFall = fall(endP, endT.clone().setY(0).normalize().multiplyScalar(0.35), Math.sqrt(Math.max(0.01, endP.y - WATER_Y) / 4.9));
  scene.add(new THREE.Mesh(ribbon(outFall, 0.022, 12), waterMaterial(2.2)));
  const splashAt = outFall.getPointAt(1);

  // 歩ける範囲に、台の岩から筧の先までを加える
  addWalkZone((x, z) => distToPolyline(x, z, layout.slideLine) < 0.3);
  stampGrass(slideTop.x, slideTop.y, 0.35, 0.2);

  // 滑るためのデータ：等間隔の断面
  const N = 200;
  const samples = [];
  for (let i = 0; i < N; i++) {
    const t = i / (N - 1);
    const C = curve.getPointAt(t), T = curve.getTangentAt(t);
    const side = new THREE.Vector3().crossVectors(T, UP).normalize();
    const n = new THREE.Vector3().crossVectors(side, T).normalize();
    samples.push({ C, T, side, n });
  }
  let rippleT = 0;
  return {
    R, len, samples, ramp: { bot: rampBot, top: rampTop },
    update(dt) {
      rippleT -= dt;
      if (rippleT <= 0) { fx.ripple(splashAt.x, splashAt.z, 0.09, 0.7, 1.3); rippleT = 0.45 + Math.random() * 0.25; }
    },
  };
}

// ================================================================ 岩壁の割れ目と、奥の隠し部屋
export function createTunnel(scene, colliders, layout, rockPhoto, { low = false, scanned } = {}) {
  const placeRock = rockKit(scanned);
  const noise = createNoise3D(mulberry32(91));
  const pts = [layout.mouth, ...layout.tunnelLine.slice(1)].map((p) => new THREE.Vector3(p.x, heightAt(p.x, p.y), p.y));
  const room = new THREE.Vector3(layout.room.x, heightAt(layout.room.x, layout.room.y), layout.room.y);
  const Rc = 0.42;
  // 部屋の中心の少し手前で通路を終える
  const last = pts[pts.length - 1].clone().lerp(pts[pts.length - 2], 0);
  last.copy(room).add(pts[pts.length - 2].clone().sub(room).setY(0).normalize().multiplyScalar(Rc * 0.85));
  pts[pts.length - 1] = last;
  const path = new THREE.CatmullRomCurve3(pts);
  const Rt = 0.12;
  const tubeGeo = tubeGeometry(
    (t, o) => { const p = path.getPointAt(t); return o.set(p.x, heightAt(p.x, p.z) + 0.07, p.z); },
    (t, th) => {
      const p = path.getPointAt(t);
      // 入口はやや広く、岩らしくでこぼこに
      return Rt * (1 + 0.15 * Math.exp(-t * 9)) * (1 + 0.22 * noise(Math.cos(th) * 1.6 + p.x * 4, Math.sin(th) * 1.6, p.z * 4));
    },
    { lenSegs: 60, radSegs: 22 },
  );
  // 床：地面より少し上で平らにならし、岩肌の床にする
  {
    const tp = tubeGeo.attributes.position;
    for (let i = 0; i < tp.count; i++) {
      const x = tp.getX(i), z = tp.getZ(i), g = heightAt(x, z) + 0.004;
      if (tp.getY(i) < g) tp.setY(i, g);
    }
    tubeGeo.computeVertexNormals();
  }
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x5b5b50, roughness: 0.6, side: THREE.DoubleSide, envMapIntensity: 0.9 });
  patchMaterial(rockMat, 'tunnel-rock', photoTriplanarPatch({ tex: rockPhoto, size: 0.9, keepVertexColor: 0, strength: 1.0 }));
  const tube = new THREE.Mesh(tubeGeo, rockMat);
  tube.castShadow = tube.receiveShadow = true;
  scene.add(tube);
  colliders.push(tube);

  // 部屋：通路の口と天井の小さな穴を開けた、つぶれた岩のドーム
  const toTunnel = pts[pts.length - 2].clone().sub(room).setY(0).normalize();
  const sph = new THREE.SphereGeometry(Rc, 44, 26).toNonIndexed();
  sph.scale(1, 0.7, 1);
  const p = sph.attributes.position;
  const keep = [];
  const c = new THREE.Vector3(), q = new THREE.Vector3();
  const holeCos = Math.cos(Math.asin(Math.min(0.95, (Rt * 1.5) / Rc)));
  for (let i = 0; i < p.count; i += 3) {
    c.set(0, 0, 0);
    for (let k = 0; k < 3; k++) c.add(q.fromBufferAttribute(p, i + k));
    c.divideScalar(3).normalize();
    const lowDir = c.clone().setY(c.y + 0.15).normalize();
    if (lowDir.dot(toTunnel) > holeCos) continue; // 通路の口
    if (c.y > 0.93) continue;                       // 天井の穴
    for (let k = 0; k < 3; k++) {
      q.fromBufferAttribute(p, i + k);
      const r = 1 + 0.16 * noise(q.x * 9, q.y * 9, q.z * 9);
      keep.push(q.x * r, q.y * r, q.z * r);
    }
  }
  let dome = new THREE.BufferGeometry();
  dome.setAttribute('position', new THREE.Float32BufferAttribute(keep, 3));
  dome = mergeVertices(dome, 1e-5);
  // 床：地面の少し上で平らにならして岩肌の床に
  {
    const dp = dome.attributes.position;
    for (let i = 0; i < dp.count; i++) {
      const x = dp.getX(i) + room.x, z = dp.getZ(i) + room.z;
      const g = heightAt(x, z) + 0.004 - (room.y + 0.04);
      if (dp.getY(i) < g) dp.setY(i, g);
    }
  }
  dome.computeVertexNormals();
  const domeMesh = new THREE.Mesh(dome, rockMat);
  domeMesh.position.set(room.x, room.y + 0.04, room.z);
  domeMesh.castShadow = domeMesh.receiveShadow = true;
  scene.add(domeMesh);
  domeMesh.updateMatrixWorld(true);
  colliders.push(domeMesh);

  // 小さな泉：淡く光る水面に輪が広がる
  const spring = new THREE.Mesh(new THREE.CircleGeometry(0.13, 40).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uTime: globalUniforms.uTime },
    vertexShader: 'varying vec2 vP; void main(){ vP = position.xz / 0.13; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      uniform float uTime; varying vec2 vP;
      void main() {
        float r = length(vP);
        float ring = 0.0;
        for (int i = 0; i < 3; i++) {
          float ph = fract(uTime * 0.25 + float(i) / 3.0);
          ring += smoothstep(0.05, 0.0, abs(r - ph)) * (1.0 - ph);
        }
        vec3 col = mix(vec3(0.01, 0.05, 0.05), vec3(0.06, 0.2, 0.18), smoothstep(1.0, 0.0, r) * (0.8 + 0.2 * sin(uTime * 1.3 + r * 6.0)));
        col += vec3(0.3, 0.6, 0.55) * ring * 0.35;
        float a = smoothstep(1.0, 0.7, r) * 0.95;
        gl_FragColor = vec4(col, a);
      }`,
  }));
  spring.position.set(room.x, heightAt(room.x, room.z) + 0.008, room.z);
  scene.add(spring);
  // 泉の光と、天井の穴から落ちる淡い光の筋
  const glow = new THREE.PointLight(0x9fe8d0, 0.08, 0.9, 1.5);
  glow.position.set(room.x, room.y + 0.08, room.z);
  scene.add(glow);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.11, 0.3, 24, 1, true), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uTime: globalUniforms.uTime },
    vertexShader: 'varying float vY; varying vec2 vU; varying float vF; void main(){ vY = position.y / 0.3 + 0.5; vU = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vec3 n = normalize(normalMatrix * normal); vF = abs(dot(n, normalize(-mv.xyz))); gl_Position = projectionMatrix * mv; }',
    // 輪郭（横から見た縁）ほど薄くして、やわらかい光の柱に
    fragmentShader: 'uniform float uTime; varying float vY; varying vec2 vU; varying float vF; void main(){ float s = 0.6 + 0.4 * sin(vU.x * 40.0 + uTime * 0.7); gl_FragColor = vec4(vec3(1.0, 0.95, 0.8) * 0.09 * smoothstep(0.0, 1.0, vY) * s * vF * vF, 1.0); }',
  }));
  shaft.position.set(room.x, room.y + 0.04 + Rc * 0.7 - 0.15, room.z);
  shaft.layers.set(1);
  scene.add(shaft);
  // 光る苔：部屋の床のふちに小さな点
  const mossGeo = new THREE.IcosahedronGeometry(1, 1);
  const moss = new THREE.InstancedMesh(mossGeo, new THREE.MeshStandardMaterial({ color: 0x5d8a2a, emissive: 0x9fe060, emissiveIntensity: 0.22, roughness: 0.9 }), low ? 80 : 180);
  const m = new THREE.Matrix4(), rq = new THREE.Quaternion(), sc = new THREE.Vector3(), v = new THREE.Vector3();
  const rnd = mulberry32(17);
  for (let i = 0; i < moss.count; i++) {
    const a = rnd() * Math.PI * 2, d = Rc * (0.55 + rnd() * 0.35);
    const x = room.x + Math.cos(a) * d, z = room.z + Math.sin(a) * d;
    const s = 0.0015 + rnd() * rnd() * 0.004;
    moss.setMatrixAt(i, m.compose(v.set(x, heightAt(x, z) + 0.004 + s * 0.3, z), rq, sc.set(s, s * 0.6, s)));
  }
  scene.add(moss);

  // 外側を岩で覆い、岩壁の割れ目に見せる：通路の両脇と上、部屋のまわり
  {
    const L = path.getLength();
    const n = Math.max(4, Math.round(L / 0.32));
    for (let i = 0; i <= n; i++) {
      const t = 0.08 + (i / n) * 0.92;
      const p0 = path.getPointAt(Math.min(1, t)), T = path.getTangentAt(Math.min(1, t));
      const side = new THREE.Vector3(-T.z, 0, T.x).normalize();
      const g = heightAt(p0.x, p0.z);
      const yaw = Math.atan2(T.x, T.z);
      for (const sgn of [-1, 1]) {
        const w = 0.34 + Math.random() * 0.22;
        const off = Rt * 1.45 + w * 0.42;
        placeRock(scene, colliders, p0.x + side.x * off * sgn, p0.z + side.z * off * sgn, { w, h: 0.26 + Math.random() * 0.18, flat: false });
      }
      // 天井：平たい岩を少しずらしながら重ねる
      const tw = 0.42 + Math.random() * 0.2;
      placeRock(scene, colliders, p0.x + side.x * (Math.random() - 0.5) * 0.06, p0.z + side.z * (Math.random() - 0.5) * 0.06,
        { w: tw, baseY: g + 0.07 + Rt * (1 + 0.15 * Math.exp(-t * 9)) * 1.25, flat: true, rotY: yaw + (Math.random() - 0.5) * 0.6 });
    }
    // 入口：両脇に大きな岩を寄せ、上に平たい岩を渡して、岩と岩のすき間に見せる
    {
      const a0 = new THREE.Vector3(layout.tunnelLine[0].x, 0, layout.tunnelLine[0].y);
      const m0 = new THREE.Vector3(layout.mouth.x, 0, layout.mouth.y);
      const fwd = m0.clone().sub(a0).normalize();
      const sideE = new THREE.Vector3(-fwd.z, 0, fwd.x);
      // 岩は砂利の帯（歩ける範囲）にはみ出さない位置に
      const c2 = pointAtPd(Math.atan2(m0.z, m0.x), 3.12);
      const c = new THREE.Vector3(c2.x, 0, c2.y);
      const g = heightAt(c.x, c.z);
      for (const sgn of [-1, 1]) {
        const w = 0.42 + Math.random() * 0.12;
        const off = 0.08 + w * 0.46;
        // 内側へ少し傾けて、すき間の上ですぼまるように
        const r = placeRock(scene, colliders, c.x + sideE.x * off * sgn, c.z + sideE.z * off * sgn, { w, h: 0.36 + Math.random() * 0.1, flat: false });
        r.mesh.rotation.z += sgn * 0.12;
        r.mesh.updateMatrixWorld(true);
        // 手前に小さな岩をこぼす
        placeRock(scene, colliders, c.x + sideE.x * (off + 0.12) * sgn - fwd.x * 0.12, c.z + sideE.z * (off + 0.12) * sgn - fwd.z * 0.12, { w: 0.14 + Math.random() * 0.06, flat: false });
      }
      placeRock(scene, colliders, c.x + fwd.x * 0.08, c.z + fwd.z * 0.08, { w: 0.62, baseY: g + 0.27, flat: true, rotY: Math.atan2(sideE.x, sideE.z) });
    }
    // 部屋：まわりを大きな岩で囲み、上も平たい岩でふさぐ（天井の穴のぶんだけ少し空ける）
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * Math.PI * 2 + 0.3;
      const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      if (dir.dot(toTunnel) > 0.75) continue;
      const w = 0.5 + Math.random() * 0.25;
      const off = Rc * 1.05 + w * 0.3;
      placeRock(scene, colliders, room.x + dir.x * off, room.z + dir.z * off, { w, h: 0.4 + Math.random() * 0.2, flat: false });
    }
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2;
      placeRock(scene, colliders, room.x + Math.cos(a) * 0.22, room.z + Math.sin(a) * 0.22,
        { w: 0.5, baseY: room.y + 0.04 + Rc * 0.7 * 0.95, flat: true });
    }
  }

  // 歩ける範囲に通路と部屋を加え、草は生やさない
  addWalkZone((x, z) => distToPolyline(x, z, layout.tunnelLine) < 0.14 || Math.hypot(x - room.x, z - room.z) < Rc * 0.85);
  for (let i = 0; i <= 20; i++) { const q2 = path.getPointAt(i / 20); stampGrass(q2.x, q2.z, 0.22, 0.1); }
  stampGrass(room.x, room.z, Rc + 0.1, 0);
  return { room, entrance: pts[0] };
}
