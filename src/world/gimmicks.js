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
  // 割れ目：東の岩壁を抜けて、外側の隠し部屋へ
  const ta = 0.12;
  const t0 = pointAtPd(ta, 2.7);
  const t1 = pointAtPd(ta + 0.015, 3.6);
  const t2 = pointAtPd(ta - 0.01, 4.6);
  const room = pointAtPd(ta, 5.55);
  const tunnelLine = [t0, t1, t2, room];
  return {
    slideTop, slideEnd, rockAt, slideLine, tunnelLine, room,
    // 岩壁の岩をここに置かない
    blocked: (x, z, w) => distToPolyline(x, z, slideLine.slice(1)) < 0.12 + w * 0.5
      || distToPolyline(x, z, tunnelLine) < 0.16 + w * 0.55
      || Math.hypot(x - room.x, z - room.y) < 0.5 + w * 0.55,
    // 筧の上に乗せる台の岩
    extraRocks: [{ x: rockAt.x, z: rockAt.y, w: 0.5, h: 0.95, d: 0.48, tag: 'slideRock' }],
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

export function createSlide(scene, colliders, layout, rockTopY, fx) {
  const R = 0.055, TH = 0.006;
  const { slideTop, slideEnd } = layout;
  const y0 = Math.max(rockTopY + 0.005, heightAt(slideTop.x, slideTop.y) + 0.62), y1 = WATER_Y + 0.13;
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

  // 支え：交差させた細い竹の脚（2か所）
  const stick = new THREE.MeshStandardMaterial({ color: 0x7a6a44, roughness: 0.8 });
  const legs = [];
  for (const t of [0.02, 0.3, 0.62]) {
    const C = curve.getPointAt(t), T = curve.getTangentAt(t);
    const side = new THREE.Vector3().crossVectors(T, UP).normalize();
    const g = heightAt(C.x, C.z);
    const bottom = C.y - R - TH;
    for (const s of [-1, 1]) {
      const a = C.clone().addScaledVector(side, s * 0.07); a.y = Math.min(g, WATER_Y) - 0.05;
      const b = C.clone().addScaledVector(side, -s * 0.035); b.y = bottom + 0.05;
      legs.push(tubeGeometry((u, o) => o.lerpVectors(a, b, u), () => 0.006, { lenSegs: 2, radSegs: 6 }));
    }
  }
  const legMesh = new THREE.Mesh(mergeGeometries(legs), stick);
  legMesh.castShadow = true;
  scene.add(legMesh);
  colliders.push(legMesh);

  // 岩壁から水を落とす短い竹（筧の取り入れ口）と、落ちる水
  const back = new THREE.Vector3(slideTop.x - layout.slideEnd.x, 0, slideTop.y - layout.slideEnd.y).normalize();
  const feedEnd = new THREE.Vector3(slideTop.x, y0 + 0.16, slideTop.y).addScaledVector(back, -0.02);
  const feedStart = feedEnd.clone().addScaledVector(back, 0.55).add(new THREE.Vector3(0, 0.05, 0));
  const feed = new THREE.Mesh(tubeGeometry((u, o) => o.lerpVectors(feedStart, feedEnd, u), () => 0.022, { lenSegs: 4, radSegs: 12, uRepeat: 1, vScale: 1 / 0.36 }), outMat);
  feed.castShadow = true;
  scene.add(feed);
  const fall = (from, vel, dur) => new THREE.CatmullRomCurve3(Array.from({ length: 10 }, (_, k) => {
    const t = (k / 9) * dur;
    return from.clone().addScaledVector(vel, t).add(new THREE.Vector3(0, -4.9 * t * t, 0));
  }));
  const feedFall = fall(feedEnd, back.clone().multiplyScalar(-0.25), Math.sqrt((0.16 + 0.04) / 4.9));
  scene.add(new THREE.Mesh(ribbon(feedFall, 0.014, 12), waterMaterial(2.0)));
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
    R, len, samples,
    update(dt) {
      rippleT -= dt;
      if (rippleT <= 0) { fx.ripple(splashAt.x, splashAt.z, 0.09, 0.7, 1.3); rippleT = 0.45 + Math.random() * 0.25; }
    },
  };
}

// ================================================================ 岩壁の割れ目と、奥の隠し部屋
export function createTunnel(scene, colliders, layout, rockPhoto, { low = false } = {}) {
  const noise = createNoise3D(mulberry32(91));
  const pts = layout.tunnelLine.map((p) => new THREE.Vector3(p.x, heightAt(p.x, p.y), p.y));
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
      return Rt * (1 + 0.35 * Math.exp(-t * 9)) * (1 + 0.22 * noise(Math.cos(th) * 1.6 + p.x * 4, Math.sin(th) * 1.6, p.z * 4));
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

  // 歩ける範囲に通路と部屋を加え、草は生やさない
  addWalkZone((x, z) => distToPolyline(x, z, layout.tunnelLine) < 0.14 || Math.hypot(x - room.x, z - room.z) < Rc * 0.85);
  for (let i = 0; i <= 20; i++) { const q2 = path.getPointAt(i / 20); stampGrass(q2.x, q2.z, 0.22, 0.1); }
  stampGrass(room.x, room.z, Rc + 0.1, 0);
  return { room, entrance: pts[0] };
}
