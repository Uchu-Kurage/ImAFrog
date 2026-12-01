// 池：反射する水面、睡蓮の葉と花、葦、倒木、草原の花
import * as THREE from 'three';
import { Water } from 'three/addons/objects/Water2.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../noise.js';
import { patchMaterial, windPatch, globalUniforms } from '../shared.js';
import { tubeGeometry } from './geometry.js';
import { heightAt, pondDistance, stampGrass, grassDensityAt, WATER_Y } from './terrain.js';

// 反射＋屈折で水底が透けて見える池の水面
export function createWater(scene, normals, res = 768, { size = 40, scale = 60 } = {}) {
  const water = new Water(new THREE.PlaneGeometry(size, size), {
    color: 0xa8a689,
    scale,
    flowDirection: new THREE.Vector2(0.6, 0.25),
    flowSpeed: 0.006,
    reflectivity: 0.32,
    textureWidth: res,
    textureHeight: res,
    normalMap0: normals[0],
    normalMap1: normals[1],
  });
  water.rotation.x = -Math.PI / 2;
  water.position.y = WATER_Y;
  scene.add(water);

  // 太陽の照り返し（さざ波に揺れるきらめきと光の道）
  const glitter = new THREE.Mesh(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uN0: { value: normals[0] }, uN1: { value: normals[1] }, uTime: globalUniforms.uTime, uSun: globalUniforms.uSunDir },
    vertexShader: `
      varying vec3 vW;
      void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `
      uniform sampler2D uN0; uniform sampler2D uN1; uniform float uTime; uniform vec3 uSun;
      varying vec3 vW;
      void main() {
        vec2 uv = vW.xz;
        vec3 n0 = texture2D(uN0, uv * 0.45 + vec2(uTime * 0.012, uTime * 0.007)).xyz * 2.0 - 1.0;
        vec3 n1 = texture2D(uN1, uv * 1.3 - vec2(uTime * 0.02, -uTime * 0.016)).xyz * 2.0 - 1.0;
        vec3 n = normalize(vec3((n0.x + n1.x) * 0.6, 1.0, (n0.y + n1.y) * 0.6));
        vec3 v = normalize(cameraPosition - vW);
        float s = max(dot(reflect(-uSun, n), v), 0.0);
        float glint = pow(s, 900.0) * 30.0;
        float path = pow(max(dot(reflect(-uSun, vec3(0.0, 1.0, 0.0)), v), 0.0), 10.0);
        float sheen = pow(s, 60.0) * 1.8 * path;
        float fade = exp(-length(cameraPosition - vW) * 0.02);
        gl_FragColor = vec4(vec3(1.0, 0.8, 0.52) * (glint * (0.3 + path) + sheen) * fade, 1.0);
      }`,
  }));
  glitter.position.y = WATER_Y + 0.002;
  glitter.layers.set(1);
  glitter.renderOrder = 1;
  scene.add(glitter);
  return water;
}

export function createPondLife(scene, colliders, padTex, bark) {
  const rnd = mulberry32(555);

  // 睡蓮の葉：見た目は薄い円盤、当たり判定は少し厚い円柱（泳いで横から登れる）
  const padGeo = new THREE.CircleGeometry(1, 40, 0.2, Math.PI * 2 - 0.4);
  padGeo.rotateX(-Math.PI / 2);
  const padMat = new THREE.MeshStandardMaterial({ map: padTex, roughness: 0.55, side: THREE.DoubleSide, envMapIntensity: 0.5 });
  const pads = [];
  let tries = 0;
  while (pads.length < 70 && tries++ < 6000) {
    const x = (rnd() - 0.5) * 22, z = (rnd() - 0.5) * 20;
    if (heightAt(x, z) > -0.3 || pondDistance(x, z) > 11) continue;
    const r = 0.22 + rnd() * 0.33;
    if (pads.some((p) => Math.hypot(p.x - x, p.z - z) < p.r + r + 0.05)) continue;
    pads.push({ x, z, r });
    // 池の手前側に固まりをつくる
    if (rnd() < 0.5) {
      for (let k = 0; k < 3; k++) {
        const a = rnd() * 6.28, d = 0.9 + rnd() * 0.8;
        const x2 = x + Math.cos(a) * d, z2 = z + Math.sin(a) * d, r2 = 0.18 + rnd() * 0.25;
        if (heightAt(x2, z2) > -0.3) continue;
        if (pads.some((p) => Math.hypot(p.x - x2, p.z - z2) < p.r + r2 + 0.05)) continue;
        pads.push({ x: x2, z: z2, r: r2 });
      }
    }
  }
  const padMesh = new THREE.InstancedMesh(padGeo, padMat, pads.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), v = new THREE.Vector3();
  const collGeo = new THREE.CylinderGeometry(1, 1, 0.05, 24);
  pads.forEach((p, i) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6.28);
    padMesh.setMatrixAt(i, m.compose(v.set(p.x, WATER_Y + 0.012, p.z), q, s.set(p.r, 1, p.r)));
    const coll = new THREE.Mesh(collGeo);
    coll.position.set(p.x, WATER_Y - 0.015, p.z);
    coll.scale.set(p.r, 1, p.r);
    coll.updateMatrixWorld();
    colliders.push(coll);
  });
  padMesh.receiveShadow = true;
  scene.add(padMesh);

  // 睡蓮の花
  const petalMat = new THREE.MeshStandardMaterial({ color: 0xf7d2de, roughness: 0.5, emissive: 0x3a1a22, emissiveIntensity: 0.25 });
  const heartMat = new THREE.MeshStandardMaterial({ color: 0xf2c23a, roughness: 0.6, emissive: 0x402a00 });
  for (let f = 0; f < 5; f++) {
    const p = pads[Math.floor(rnd() * pads.length)];
    const g = new THREE.Group();
    const petals = [];
    for (let ring = 0; ring < 2; ring++) {
      const n = 8;
      for (let i = 0; i < n; i++) {
        const pg = new THREE.SphereGeometry(1, 12, 8);
        pg.scale(0.022, 0.008, 0.06);
        pg.translate(0, 0, 0.05);
        pg.rotateX(-(0.35 + ring * 0.5));
        pg.rotateY((i / n) * Math.PI * 2 + ring * 0.4);
        petals.push(pg);
      }
    }
    g.add(new THREE.Mesh(mergeGeometries(petals), petalMat));
    const heart = new THREE.Mesh(new THREE.SphereGeometry(0.022, 12, 8), heartMat);
    heart.position.y = 0.012;
    g.add(heart);
    g.position.set(p.x + (rnd() - 0.5) * p.r * 0.5, WATER_Y + 0.02, p.z + (rnd() - 0.5) * p.r * 0.5);
    g.scale.setScalar(1.4 + rnd());
    g.traverse((o) => { o.castShadow = true; });
    scene.add(g);
  }

  createReeds(scene, rnd);
  const log = createLog(scene, colliders, rnd, bark);
  createFlowers(scene, rnd);
  return { pads, log };
}

function createReeds(scene, rnd) {
  // 交差した2枚の細い帯で1本の葦
  const blade = new THREE.PlaneGeometry(0.03, 1, 1, 4);
  blade.translate(0, 0.5, 0);
  const bp = blade.attributes.position;
  for (let i = 0; i < bp.count; i++) bp.setX(i, bp.getX(i) * (1 - bp.getY(i) * 0.85));
  const blade2 = blade.clone().rotateY(Math.PI / 2);
  const reedGeo = mergeGeometries([blade, blade2]);
  const reedMat = new THREE.MeshStandardMaterial({ color: 0x56702e, roughness: 0.75, side: THREE.DoubleSide });
  patchMaterial(reedMat, 'reed', windPatch({ strength: 0.08, heightExpr: 'uv.y * uv.y', sss: 0.35 }));
  const headGeo = new THREE.CapsuleGeometry(0.018, 0.12, 4, 8);
  const headMat = new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 0.9 });
  patchMaterial(headMat, 'reedhead', windPatch({ strength: 0.08, heightExpr: '1.0' }));

  const spots = [];
  let tries = 0;
  while (spots.length < 520 && tries++ < 40000) {
    const a = rnd() * Math.PI * 2, rr = 8 + rnd() * 9;
    const x = Math.cos(a) * rr, z = Math.sin(a) * rr * 0.9;
    const h = heightAt(x, z);
    if (h < -0.45 || h > 0.3) continue;
    if (Math.hypot(x, z - 13) < 4) continue;
    // 群生させる
    const n = 6 + Math.floor(rnd() * 10);
    for (let k = 0; k < n; k++) {
      const x2 = x + (rnd() - 0.5) * 1.4, z2 = z + (rnd() - 0.5) * 1.4;
      const h2 = heightAt(x2, z2);
      if (h2 < -0.5 || h2 > 0.35) continue;
      spots.push({ x: x2, z: z2, h: h2 });
    }
  }
  const reeds = new THREE.InstancedMesh(reedGeo, reedMat, spots.length);
  const heads = new THREE.InstancedMesh(headGeo, headMat, spots.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), v = new THREE.Vector3(), e = new THREE.Euler();
  let hc = 0;
  spots.forEach((p, i) => {
    const H = 0.9 + rnd() * 1.1;
    e.set((rnd() - 0.5) * 0.15, rnd() * 6.28, (rnd() - 0.5) * 0.15);
    q.setFromEuler(e);
    reeds.setMatrixAt(i, m.compose(v.set(p.x, p.h - 0.05, p.z), q, s.set(1, H, 1)));
    if (rnd() < 0.3) {
      heads.setMatrixAt(hc++, m.compose(v.set(p.x, p.h + H * 0.82, p.z), q, s.set(1, 1, 1)));
    }
  });
  heads.count = hc;
  reeds.castShadow = true;
  reeds.receiveShadow = true;
  scene.add(reeds, heads);
  for (const p of spots) stampGrass(p.x, p.z, 0.3, 0.4);
}

function createLog(scene, colliders, rnd, bark) {
  // 岸から池に倒れこんだ丸太
  const a = 2.5;
  const p0 = new THREE.Vector3(Math.cos(a) * 15, 0, Math.sin(a) * 15 / 1.15);
  const p1 = new THREE.Vector3(Math.cos(a) * 8, 0, Math.sin(a) * 8 / 1.15);
  p0.y = heightAt(p0.x, p0.z) + 0.25;
  p1.y = WATER_Y - 0.15;
  const L = p0.distanceTo(p1);
  const R = 0.42;
  const path = (t, out) => out.lerpVectors(p0, p1, t).add(new THREE.Vector3(0, Math.sin(t * Math.PI) * 0.15, 0));
  const radius = (t, th) => {
    const ends = Math.min(1, (t * L) / 0.12, ((1 - t) * L) / 0.12);
    return R * Math.sqrt(Math.max(0.02, ends)) * (1 + 0.04 * Math.sin(th * 7 + t * 30));
  };
  const geo = tubeGeometry(path, radius, { lenSegs: 60, radSegs: 28, uRepeat: 3, vScale: 0.5 });
  const mat = new THREE.MeshStandardMaterial({ map: bark.map, normalMap: bark.normal, color: 0xa09c80, roughness: 0.95 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh);
  colliders.push(mesh);
  stampGrass(p0.x, p0.z, 1.2, 0.3);
  return { p0, p1 };
}

function createFlowers(scene, rnd) {
  const count = 2600;
  const stemGeo = new THREE.CylinderGeometry(0.003, 0.004, 1, 4);
  stemGeo.translate(0, 0.5, 0);
  const headGeo = new THREE.IcosahedronGeometry(1, 1);
  headGeo.scale(1, 0.45, 1);
  const stemMat = new THREE.MeshStandardMaterial({ color: 0x4d6b2a, roughness: 0.8 });
  const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 });
  patchMaterial(headMat, 'flowerhead', windPatch({ strength: 0.0, heightExpr: '0.0', sss: 0.6 }));
  const stems = new THREE.InstancedMesh(stemGeo, stemMat, count);
  const heads = new THREE.InstancedMesh(headGeo, headMat, count);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), v = new THREE.Vector3();
  const pal = [0xf5f2e6, 0xf5f2e6, 0xf2c53d, 0xa58ad6, 0xe98fb0, 0xf0e08a];
  const col = new THREE.Color();
  let n = 0, tries = 0;
  while (n < count && tries++ < count * 20) {
    const a = rnd() * Math.PI * 2, r = 9 + rnd() * 9;
    const cx = Math.cos(a) * r, cz = Math.sin(a) * r;
    const hue = pal[Math.floor(rnd() * pal.length)];
    const cluster = 4 + Math.floor(rnd() * 12);
    for (let k = 0; k < cluster && n < count; k++) {
      const x = cx + (rnd() - 0.5) * 3, z = cz + (rnd() - 0.5) * 3;
      if (grassDensityAt(x, z) < 0.35) continue;
      const h = heightAt(x, z), H = 0.14 + rnd() * 0.3, hs = 0.012 + rnd() * 0.014;
      q.identity();
      stems.setMatrixAt(n, m.compose(v.set(x, h - 0.02, z), q, s.set(1, H, 1)));
      heads.setMatrixAt(n, m.compose(v.set(x, h - 0.02 + H, z), q, s.set(hs, hs, hs)));
      heads.setColorAt(n, col.setHex(hue));
      n++;
    }
  }
  stems.count = heads.count = n;
  heads.receiveShadow = stems.receiveShadow = true;
  scene.add(stems, heads);
}
