// アカメアマガエル風のカエル（プロシージャルモデル＋IKで動く手足）
import * as THREE from 'three';
import { smoothstep } from '../noise.js';
import { makeEyeTexture } from '../textures.js';

const UP = new THREE.Vector3(0, 1, 0);
const _d = new THREE.Vector3(), _p = new THREE.Vector3(), _v = new THREE.Vector3();

function paintSkin(geo, kind) {
  const pos = geo.attributes.position, nor = geo.attributes.normal;
  const col = new Float32Array(pos.count * 3);
  const green = new THREE.Color(0x3fb52c), greenD = new THREE.Color(0x2a8a20), blue = new THREE.Color(0x2b55b5);
  const yellow = new THREE.Color(0xf3c832), cream = new THREE.Color(0xf1e9cc), white = new THREE.Color(0xe9f2d6);
  const c = new THREE.Color(), g = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), ny = nor.getY(i);
    if (kind === 'body') {
      const stripe = smoothstep(0.15, 0.55, Math.sin(z * 230 + Math.sin(y * 300) * 0.8));
      c.copy(blue).lerp(yellow, stripe * 0.85);
    } else {
      c.copy(white);
    }
    const top = smoothstep(-0.12, 0.22, ny);
    g.copy(green).lerp(greenD, smoothstep(0.55, 0.95, Math.sin(x * 420) * Math.sin(z * 380) * 0.5 + 0.5) * 0.4);
    c.lerp(g, top);
    const line = 1 - smoothstep(0.0, 0.07, Math.abs(ny + 0.1));
    c.lerp(white, line * (kind === 'body' ? 0.75 : 0.4));
    c.lerp(cream, smoothstep(-0.35, -0.7, ny));
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

function deformedSphere(seg, fn) {
  const geo = new THREE.SphereGeometry(1, seg, Math.round(seg * 0.66));
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    _v.fromBufferAttribute(p, i);
    fn(_v);
    p.setXYZ(i, _v.x, _v.y, _v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

// 2点間に伸びる円柱（関節間の骨）
class Bone {
  constructor(parent, mat, rA, rB) {
    this.mesh = new THREE.Mesh(new THREE.CylinderGeometry(rB, rA, 1, 10, 1), mat);
    this.mesh.castShadow = true;
    parent.add(this.mesh);
  }
  set(a, b) {
    _d.subVectors(b, a);
    const len = _d.length() || 1e-4;
    this.mesh.position.addVectors(a, b).multiplyScalar(0.5);
    this.mesh.quaternion.setFromUnitVectors(UP, _d.divideScalar(len));
    this.mesh.scale.set(1, len, 1);
  }
}

function ball(parent, mat, r) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 9), mat);
  m.castShadow = true;
  parent.add(m);
  return m;
}

// 2ボーンIK（pole 方向に関節を曲げる）
function ik(a, t, l1, l2, pole, outMid, outEnd) {
  const dir = _d.subVectors(t, a);
  let dist = dir.length();
  dir.divideScalar(dist || 1);
  dist = Math.max(Math.abs(l1 - l2) + 1e-4, Math.min(dist, l1 + l2 - 1e-4));
  outEnd.copy(a).addScaledVector(dir, dist);
  const x = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  _p.copy(pole).addScaledVector(dir, -pole.dot(dir)).normalize();
  outMid.copy(a).addScaledVector(dir, x).addScaledVector(_p, h);
}

class Limb {
  constructor(parent, { s, l1, l2, footLen, toeLens, rThigh, rShin, rFoot, rToe, rPad, legMat, toeMat }) {
    Object.assign(this, { s, l1, l2, footLen, toeLens });
    this.upper = new Bone(parent, legMat, rThigh, rShin);
    this.lower = new Bone(parent, legMat, rShin, rFoot);
    this.foot = new Bone(parent, legMat, rFoot, rFoot * 0.8);
    this.joint1 = ball(parent, legMat, rShin);
    this.joint2 = ball(parent, legMat, rFoot);
    this.toes = toeLens.map(() => ({ bone: new Bone(parent, toeMat, rToe, rToe * 0.8), pad: ball(parent, toeMat, rPad) }));
    this.mid = new THREE.Vector3();
    this.end = new THREE.Vector3();
    this.base = new THREE.Vector3();
    this.fdir = new THREE.Vector3();
    this.tip = new THREE.Vector3();
  }

  update(root, target, toeTarget, pole, spread) {
    ik(root, target, this.l1, this.l2, pole, this.mid, this.end);
    this.upper.set(root, this.mid);
    this.lower.set(this.mid, this.end);
    this.joint1.position.copy(this.mid);
    this.joint2.position.copy(this.end);
    this.fdir.subVectors(toeTarget, this.end).normalize();
    this.base.copy(this.end).addScaledVector(this.fdir, this.footLen);
    this.foot.set(this.end, this.base);
    const n = this.toes.length;
    this.toes.forEach((toe, k) => {
      const ang = (k - (n - 1) / 2) * spread;
      const c = Math.cos(ang), sn = Math.sin(ang);
      _v.set(this.fdir.x * c + this.fdir.z * sn, this.fdir.y - 0.25, -this.fdir.x * sn + this.fdir.z * c).normalize();
      this.tip.copy(this.base).addScaledVector(_v, this.toeLens[k]);
      toe.bone.set(this.base, this.tip);
      toe.pad.position.copy(this.tip);
    });
  }
}

export class FrogModel {
  constructor() {
    this.root = new THREE.Group();
    this.torso = new THREE.Group();
    this.torso.matrixAutoUpdate = false;
    this.root.add(this.torso);

    const skin = new THREE.MeshPhysicalMaterial({
      vertexColors: true, roughness: 0.4, clearcoat: 0.7, clearcoatRoughness: 0.12,
      sheen: 0.4, sheenRoughness: 0.5, sheenColor: new THREE.Color(0x335522),
    });
    const legMat = new THREE.MeshPhysicalMaterial({ color: 0x3fb52c, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.18 });
    const toeMat = new THREE.MeshPhysicalMaterial({ color: 0xff7f1e, roughness: 0.42, clearcoat: 0.8, clearcoatRoughness: 0.2 });

    // 胴体：後ろが少し細く、背中に軽いこぶ
    const bodyGeo = deformedSphere(64, (v) => {
      const z = v.z;
      const wf = 1 + 0.1 * z - 0.12 * z * z;
      v.x *= 0.058 * wf;
      v.y = v.y * 0.042 * (v.y < 0 ? 0.8 : 1) + 0.008 * Math.exp(-((z + 0.4) ** 2) * 5) * Math.max(0, v.y);
      v.z *= 0.085;
    });
    paintSkin(bodyGeo, 'body');
    const body = new THREE.Mesh(bodyGeo, skin);
    body.position.set(0, -0.035, -0.03);

    // 頭：口先を平たく
    const headGeo = deformedSphere(48, (v) => {
      const z = v.z;
      v.x *= 0.054 * (z > 0 ? 1 - 0.22 * z * z : 1);
      v.y *= 0.034 * (z > 0 ? 1 - 0.25 * z : 1);
      v.z *= 0.05;
    });
    paintSkin(headGeo, 'head');
    const head = new THREE.Mesh(headGeo, skin);
    head.position.set(0, -0.032, 0.048);

    // 喉（呼吸でふくらむ）
    const throatMat = new THREE.MeshPhysicalMaterial({ color: 0xd8cfa6, roughness: 0.5, clearcoat: 0.5, clearcoatRoughness: 0.3 });
    this.throat = new THREE.Mesh(new THREE.SphereGeometry(0.034, 24, 16), throatMat);
    this.throat.position.set(0, -0.056, 0.052);
    this.throat.scale.set(1, 0.42, 1);

    // 目：赤い虹彩に縦長の瞳、まぶたで半分覆う
    const eyeMat = new THREE.MeshPhysicalMaterial({ map: makeEyeTexture(), roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.02 });
    const lidMat = new THREE.MeshPhysicalMaterial({ color: 0x3fb52c, roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.2 });
    for (const s of [1, -1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.02, 32, 24), eyeMat);
      eye.position.set(s * 0.038, -0.01, 0.062);
      eye.rotation.y = s > 0 ? -0.35 : Math.PI + 0.35;
      eye.rotation.z = 0.25;
      const lid = new THREE.Mesh(new THREE.SphereGeometry(0.0215, 24, 12, 0, Math.PI * 2, Math.PI * 0.45, Math.PI * 0.55), lidMat);
      lid.position.copy(eye.position).add(new THREE.Vector3(-s * 0.002, -0.002, 0));
      this.torso.add(eye, lid);
      eye.castShadow = true;
    }

    for (const m of [body, head, this.throat]) { m.castShadow = true; this.torso.add(m); }

    // 手足
    this.hind = [1, -1].map((s) => new Limb(this.root, {
      s, l1: 0.068, l2: 0.07, footLen: 0.05, toeLens: [0.02, 0.026, 0.032, 0.028, 0.02],
      rThigh: 0.017, rShin: 0.011, rFoot: 0.007, rToe: 0.0032, rPad: 0.0058, legMat, toeMat,
    }));
    this.front = [1, -1].map((s) => new Limb(this.root, {
      s, l1: 0.036, l2: 0.04, footLen: 0.012, toeLens: [0.016, 0.02, 0.02, 0.016],
      rThigh: 0.0085, rShin: 0.0075, rFoot: 0.006, rToe: 0.0028, rPad: 0.005, legMat, toeMat,
    }));

    this.t = 0;
    this.phase = 0;
    this.s = { move: 0, crouch: 0, extend: 0, squash: 0, swim: 0 };
    this._a = new THREE.Vector3(); this._b = new THREE.Vector3(); this._c = new THREE.Vector3(); this._pole = new THREE.Vector3();
  }

  // anim: { move(0..1), speed, crouch, extend, squash, swim, airborne }
  update(dt, anim) {
    const k = (rate) => 1 - Math.exp(-dt * rate);
    const s = this.s;
    this.t += dt;
    s.move += (anim.move - s.move) * k(10);
    s.crouch += (anim.crouch - s.crouch) * k(14);
    s.extend += (anim.extend - s.extend) * k(anim.extend > s.extend ? 30 : 9);
    s.swim += (anim.swim - s.swim) * k(6);
    s.squash = anim.squash;
    this.phase += dt * (anim.speed * 26 + (s.swim > 0.5 ? s.move * 6 : 0));

    // 胴体の姿勢
    const sq = s.squash;
    const breathe = Math.sin(this.t * 2.2) * 0.004;
    this.torso.position.set(0, -0.013 * s.crouch + 0.006 * s.extend + Math.abs(Math.sin(this.phase)) * 0.004 * s.move, 0);
    this.torso.rotation.set(-0.28 * s.extend + 0.12 * s.crouch, 0, Math.sin(this.phase) * 0.05 * s.move);
    this.torso.scale.set(1 + 0.08 * sq, 1 - 0.18 * sq + breathe, 1 + 0.05 * sq);
    this.torso.updateMatrix();
    const throat = 1 + Math.pow(Math.max(0, Math.sin(this.t * 3.1)), 4) * 0.35;
    this.throat.scale.set(throat, 0.42 * throat, throat);

    const M = this.torso.matrix;
    const A = this._a, B = this._b, C = this._c, P = this._pole;
    const ext = s.extend, sw = s.swim;

    // 後ろ足：座り → 伸展（ジャンプ）／泳ぎのキック
    this.hind.forEach((leg, i) => {
      const x = leg.s;
      const ph = this.phase + (i === 0 ? Math.PI : 0);
      const walkZ = -Math.cos(ph) * 0.028 * s.move * (1 - sw);
      const lift = Math.max(0, Math.sin(ph)) * 0.016 * s.move * (1 - sw);
      const kick = sw * (0.5 + 0.5 * Math.sin(this.phase)) * (0.3 + 0.7 * s.move);
      const e = Math.min(1, ext + kick);
      A.set(x * 0.032, -0.045, -0.08).applyMatrix4(M);
      B.set(x * THREE.MathUtils.lerp(0.05, 0.04, e), THREE.MathUtils.lerp(-0.082, -0.058, e) + lift, THREE.MathUtils.lerp(-0.105, -0.205, e) + walkZ);
      C.set(x * THREE.MathUtils.lerp(0.085, 0.045, e), THREE.MathUtils.lerp(-0.088, -0.064, e) + lift * 0.6, THREE.MathUtils.lerp(-0.055, -0.26, e) + walkZ * 1.2);
      P.set(x, 0.25 + e, 1 - e).normalize();
      leg.update(A, B, C, P, 0.34);
    });

    // 前足
    this.front.forEach((leg, i) => {
      const x = leg.s;
      const ph = this.phase + (i === 0 ? 0 : Math.PI);
      const walkZ = -Math.cos(ph) * 0.022 * s.move * (1 - sw);
      const lift = Math.max(0, Math.sin(ph)) * 0.014 * s.move * (1 - sw);
      const tuck = Math.max(ext * 0.8, sw);
      A.set(x * 0.034, -0.05, 0.028).applyMatrix4(M);
      B.set(x * THREE.MathUtils.lerp(0.052, 0.045, tuck), THREE.MathUtils.lerp(-0.086, -0.062, tuck) + lift, THREE.MathUtils.lerp(0.07, 0.03, tuck) + walkZ);
      C.copy(B).add(_v.set(x * 0.6, -0.05, 1));
      P.set(x * 0.6, 0.2, -1).normalize();
      leg.update(A, B, C, P, 0.5);
    });
  }
}
