// アカメアマガエル風のカエル：プロシージャルなモデルと、足の接地・姿勢・表情のアニメーション
import * as THREE from 'three';
import { smoothstep } from '../noise.js';
import { makeEyeTexture } from '../textures.js';

const UP = new THREE.Vector3(0, 1, 0);
const _d = new THREE.Vector3(), _p = new THREE.Vector3(), _v = new THREE.Vector3(), _w = new THREE.Vector3();
const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
const ease = (t) => t * t * (3 - 2 * t);
const lerpArr = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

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
  constructor(parent, { l1, l2, footLen, toeLens, rThigh, rShin, rFoot, rToe, rPad, legMat, toeMat }) {
    Object.assign(this, { l1, l2, footLen, toeLens });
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

  update(root, target, toeTarget, pole, spread, curl) {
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
      _v.set(this.fdir.x * c + this.fdir.z * sn, this.fdir.y - curl, -this.fdir.x * sn + this.fdir.z * c).normalize();
      this.tip.copy(this.base).addScaledVector(_v, this.toeLens[k]);
      toe.bone.set(this.base, this.tip);
      toe.pad.position.copy(this.tip);
    });
  }
}

// 足先の目標位置（ルートのローカル座標。x は右側の値で、左は反転）
// 後ろ足は [足首, 指先]、前足は手首
const HIND = {
  sit: [[0.05, -0.082, -0.105], [0.085, -0.088, -0.055]],
  wall: [[0.08, -0.08, -0.125], [0.12, -0.086, -0.08]],
  ext: [[0.04, -0.058, -0.205], [0.045, -0.064, -0.26]],
  tuck: [[0.062, -0.07, -0.11], [0.095, -0.076, -0.065]],
  splay: [[0.11, -0.055, -0.12], [0.155, -0.06, -0.08]],
  swim: [[0.068, -0.052, -0.1], [0.1, -0.056, -0.07]],
};
const FRONT = {
  sit: [0.052, -0.086, 0.07],
  wall: [0.08, -0.086, 0.1],
  back: [0.045, -0.06, 0.0],
  reach: [0.05, -0.1, 0.115],
  splay: [0.11, -0.058, 0.1],
  swim: [0.047, -0.058, 0.012],
};

export class FrogModel {
  constructor() {
    this.root = new THREE.Group();
    this.torso = new THREE.Group();
    this.torso.matrixAutoUpdate = false;
    this.root.add(this.torso);
    this.head = new THREE.Group();
    this.head.position.set(0, -0.03, 0.025);
    this.torso.add(this.head);

    const skin = new THREE.MeshPhysicalMaterial({
      vertexColors: true, roughness: 0.4, clearcoat: 0.7, clearcoatRoughness: 0.12,
      sheen: 0.4, sheenRoughness: 0.5, sheenColor: new THREE.Color(0x335522),
    });
    const legMat = new THREE.MeshPhysicalMaterial({ color: 0x3fb52c, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.18 });
    const toeMat = new THREE.MeshPhysicalMaterial({ color: 0xff7f1e, roughness: 0.42, clearcoat: 0.8, clearcoatRoughness: 0.2 });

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
    body.castShadow = true;
    this.torso.add(body);

    const headGeo = deformedSphere(48, (v) => {
      const z = v.z;
      v.x *= 0.054 * (z > 0 ? 1 - 0.22 * z * z : 1);
      v.y *= 0.034 * (z > 0 ? 1 - 0.25 * z : 1);
      v.z *= 0.05;
    });
    paintSkin(headGeo, 'head');
    const head = new THREE.Mesh(headGeo, skin);
    head.position.set(0, -0.002, 0.023);
    head.castShadow = true;

    // 鳴き袋（呼吸で小さく、鳴くと大きくふくらむ）
    const throatMat = new THREE.MeshPhysicalMaterial({
      color: 0xe3dcbc, roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.15, sheen: 0.5, sheenColor: new THREE.Color(0xfff3d0),
    });
    this.throat = new THREE.Mesh(new THREE.SphereGeometry(0.034, 24, 16), throatMat);
    this.throat.position.set(0, -0.026, 0.027);
    this.throat.scale.set(1, 0.42, 1);
    this.throat.castShadow = true;
    this.head.add(head, this.throat);

    const eyeMat = new THREE.MeshPhysicalMaterial({ map: makeEyeTexture(), roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.02 });
    const lidMat = new THREE.MeshPhysicalMaterial({ color: 0x3fb52c, roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.2 });
    this.eyes = [];
    for (const s of [1, -1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.02, 32, 24), eyeMat);
      eye.position.set(s * 0.038, 0.02, 0.037);
      eye.rotation.set(0, s > 0 ? -0.35 : Math.PI + 0.35, 0.25);
      eye.castShadow = true;
      const lid = new THREE.Mesh(new THREE.SphereGeometry(0.0215, 24, 12, 0, Math.PI * 2, Math.PI * 0.45, Math.PI * 0.55), lidMat);
      lid.position.copy(eye.position).add(new THREE.Vector3(-s * 0.002, -0.002, 0));
      this.head.add(eye, lid);
      this.eyes.push({ eye, base: eye.position.clone() });
    }

    // 舌（先が粘着する）と、くっついた虫
    const tongueMat = new THREE.MeshPhysicalMaterial({ color: 0xe06a78, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.1 });
    this.tongue = new THREE.Group();
    const tg = new THREE.CylinderGeometry(0.0045, 0.0035, 1, 10, 1);
    tg.translate(0, 0.5, 0);
    tg.rotateX(Math.PI / 2); // +Z 方向へ伸びる
    this.tongueShaft = new THREE.Mesh(tg, tongueMat);
    this.tongueTip = new THREE.Mesh(new THREE.SphereGeometry(0.008, 14, 10), tongueMat);
    this.caughtFly = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 6), new THREE.MeshStandardMaterial({ color: 0x1c1a18, roughness: 0.4 }));
    this.caughtFly.scale.set(0.004, 0.0035, 0.007);
    this.tongue.add(this.tongueShaft, this.tongueTip, this.caughtFly);
    this.tongue.position.set(0, -0.012, 0.06);
    this.tongue.visible = false;
    this.head.add(this.tongue);

    const hind = () => new Limb(this.root, {
      l1: 0.068, l2: 0.07, footLen: 0.05, toeLens: [0.02, 0.026, 0.032, 0.028, 0.02],
      rThigh: 0.017, rShin: 0.011, rFoot: 0.007, rToe: 0.0032, rPad: 0.0058, legMat, toeMat,
    });
    const front = () => new Limb(this.root, {
      l1: 0.036, l2: 0.04, footLen: 0.012, toeLens: [0.016, 0.02, 0.02, 0.016],
      rThigh: 0.0085, rShin: 0.0075, rFoot: 0.006, rToe: 0.0028, rPad: 0.005, legMat, toeMat,
    });
    // 対角の組（右後ろ＋左前 / 左後ろ＋右前）で交互に踏み出す
    this.feet = [
      { limb: hind(), hind: true, s: 1, pair: 0 },
      { limb: hind(), hind: true, s: -1, pair: 1 },
      { limb: front(), hind: false, s: 1, pair: 1 },
      { limb: front(), hind: false, s: -1, pair: 0 },
    ];
    for (const f of this.feet) {
      Object.assign(f, {
        planted: new THREE.Vector3(), from: new THREE.Vector3(), to: new THREE.Vector3(),
        world: new THREE.Vector3(), local: new THREE.Vector3(), pose: new THREE.Vector3(), poseB: new THREE.Vector3(),
        stepping: false, t: 0, init: false,
      });
    }

    this.t = 0;
    this.s = { ground: 1, wall: 0, move: 0, crouch: 0, squash: 0, pitch: 0.2, roll: 0, lift: 0 };
    this.blinkT = 2 + Math.random() * 3;
    this.blink = 0;
    this.headYaw = 0;
    this.headPitch = 0;
    this.glance = { t: 3, yaw: 0 };
    this._a = new THREE.Vector3(); this._b = new THREE.Vector3(); this._c = new THREE.Vector3(); this._pole = new THREE.Vector3();
    this._pivot = new THREE.Vector3(0, -0.07, -0.09);
    this._vl = new THREE.Vector3();
    this._up = new THREE.Vector3();
  }

  // a: コントローラーの anim（state, wall, move, crouch, squash, vel, airT, vy, kick, croak, tongue, look）
  update(dt, a) {
    const k = (rate) => 1 - Math.exp(-dt * rate);
    const s = this.s;
    this.t += dt;
    const grounded = a.state === 'stick';
    const swimming = a.state === 'swim';
    s.ground += ((grounded ? 1 : 0) - s.ground) * k(grounded ? 25 : 12);
    s.wall += ((grounded && a.wall ? 1 : 0) - s.wall) * k(8);
    s.move += (a.move - s.move) * k(8);
    s.crouch += (a.crouch - s.crouch) * k(14);
    s.squash = a.squash;

    this.root.updateMatrixWorld(true);
    this._up.set(0, 1, 0).applyQuaternion(this.root.quaternion);
    _q.copy(this.root.quaternion).invert();
    this._vl.copy(a.vel).applyQuaternion(_q);

    // ---- 胴体の姿勢（正のピッチで頭が上がる） ----
    let pitch;
    if (grounded) pitch = 0.2 * (1 - s.move) * (1 - s.wall) + 0.05 * s.move + 0.08 * s.crouch;
    else if (swimming) pitch = -0.04 + Math.sin(this.t * 1.5) * 0.02;
    else pitch = THREE.MathUtils.clamp(Math.atan2(a.vy, Math.max(0.5, Math.hypot(a.vel.x, a.vel.z))) * 0.45, -0.45, 0.45);
    s.pitch += (pitch - s.pitch) * k(10);
    const sway = Math.sin(this.t * 9) * 0.025 * s.move * s.ground;
    s.roll += (sway - s.roll) * k(10);
    const lift = grounded ? 0.004 * (1 - s.move) - 0.014 * s.crouch - 0.008 * s.wall : 0;
    s.lift += (lift - s.lift) * k(12);

    const croak = a.croak;
    const sac = croak > 0 ? Math.pow(Math.sin(Math.PI * Math.min(1, ((croak * 2) % 1) / 0.9)), 0.7) : 0;
    const breathe = Math.sin(this.t * 2.2) * 0.004;
    const sq = s.squash;
    _m.makeTranslation(this._pivot.x, this._pivot.y + s.lift, this._pivot.z);
    _m.multiply(_m2.makeRotationFromEuler(_e.set(-s.pitch, 0, s.roll)));
    _m.multiply(_m2.makeScale(1 + 0.08 * sq - 0.03 * sac, 1 - 0.18 * sq + breathe, 1 + 0.05 * sq));
    _m.multiply(_m2.makeTranslation(-this._pivot.x, -this._pivot.y, -this._pivot.z));
    this.torso.matrix.copy(_m);
    this.torso.matrixWorldNeedsUpdate = true;

    // 鳴き袋：呼吸でかすかに、鳴くと2回大きく
    const gulp = 1 + Math.pow(Math.max(0, Math.sin(this.t * 3.1)), 4) * 0.3;
    this.throat.scale.set(gulp + 1.25 * sac, 0.42 * gulp + 0.95 * sac, gulp + 0.9 * sac);
    this.throat.position.y = -0.026 - 0.012 * sac;

    this.root.updateMatrixWorld(true);
    this.updateHead(dt, a, k);
    this.updateFeet(dt, a, grounded, swimming);
    this.updateTongue(a);
  }

  updateHead(dt, a, k) {
    let yaw = 0, pt = 0;
    if (a.look) {
      _v.copy(a.look);
      this.torso.worldToLocal(_v).sub(this.head.position);
      yaw = Math.atan2(_v.x, _v.z);
      pt = Math.atan2(_v.y, Math.hypot(_v.x, _v.z));
    } else if (a.move < 0.1 && a.state === 'stick') {
      // じっとしている時は、ときどき辺りを見回す
      this.glance.t -= dt;
      if (this.glance.t <= 0) {
        this.glance.t = 1.5 + Math.random() * 4;
        this.glance.yaw = Math.random() < 0.4 ? 0 : (Math.random() - 0.5) * 0.7;
      }
      yaw = this.glance.yaw;
    }
    this.headYaw += (THREE.MathUtils.clamp(yaw, -0.35, 0.35) - this.headYaw) * k(6);
    this.headPitch += (THREE.MathUtils.clamp(pt, -0.25, 0.3) - this.headPitch) * k(6);
    this.head.rotation.set(-this.headPitch, this.headYaw, 0);

    // まばたき：目玉を頭の中に引っ込める
    this.blinkT -= dt;
    if (this.blinkT <= 0) { this.blink = 1; this.blinkT = 2.5 + Math.random() * 5; }
    this.blink = Math.max(0, this.blink - dt / 0.22);
    const b = Math.sin(this.blink * Math.PI);
    for (const e of this.eyes) {
      e.eye.position.set(e.base.x, e.base.y - 0.009 * b, e.base.z);
      e.eye.scale.set(1, 1 - 0.45 * b, 1);
    }
  }

  // 接地していない時の足の姿勢
  footPose(f, a, swimming) {
    const S = f.s;
    if (f.hind) {
      let B, C;
      if (swimming) {
        // 平泳ぎ：キックで一気に伸ばし、滑走のあとゆっくりたたむ
        let e = a.kick < 0.16 ? ease(a.kick / 0.16) : 1 - smoothstep(0.4, 1.0, a.kick) * 0.9;
        if (a.move < 0.1) e = 0.25 + Math.sin(this.t * 2) * 0.08;
        B = lerpArr(HIND.swim[0], HIND.ext[0], e);
        C = lerpArr(HIND.swim[1], HIND.ext[1], e);
      } else {
        // 空中：踏み切りで伸ばす → たたむ → 長い落下では広げる
        const e = 1 - smoothstep(0.12, 0.32, a.airT);
        const spl = smoothstep(0.6, 1.0, a.airT) * smoothstep(-2, -5, a.vy);
        B = lerpArr(lerpArr(HIND.tuck[0], HIND.ext[0], e), HIND.splay[0], spl);
        C = lerpArr(lerpArr(HIND.tuck[1], HIND.ext[1], e), HIND.splay[1], spl);
      }
      f.poseB.set(B[0] * S, B[1], B[2]);
      f.pose.set(C[0] * S, C[1], C[2]);
    } else {
      let H;
      if (swimming) {
        H = FRONT.swim.slice();
        H[2] += Math.sin(this.t * 3 + S) * 0.006;
      } else {
        // 踏み切りでは腕を後ろへ、落ち始めたら着地に備えて前へ伸ばす
        const back = 1 - smoothstep(0.1, 0.3, a.airT);
        const reach = smoothstep(0, -2.5, a.vy);
        const spl = smoothstep(0.6, 1.0, a.airT) * smoothstep(-2, -5, a.vy);
        H = lerpArr(lerpArr(FRONT.sit, FRONT.reach, reach), FRONT.back, back * 0.9);
        H = lerpArr(H, FRONT.splay, spl);
      }
      f.pose.set(H[0] * S, H[1], H[2]);
    }
  }

  // 接地時の足の基準位置（壁では手足を広げる）
  restContact(f, out) {
    const w = this.s.wall;
    const a = f.hind ? HIND.sit[1] : FRONT.sit, b = f.hind ? HIND.wall[1] : FRONT.wall;
    return out.set((a[0] + (b[0] - a[0]) * w) * f.s, a[1] + (b[1] - a[1]) * w, a[2] + (b[2] - a[2]) * w);
  }

  updateFeet(dt, a, grounded, swimming) {
    const root = this.root;
    const speed = Math.hypot(this._vl.x, this._vl.z);
    const dur = Math.max(0.085, 0.16 - speed * 0.07);
    const anyStepping = (pair) => this.feet.some((f) => f.pair === pair && f.stepping);
    const desired = new THREE.Vector3();

    for (const f of this.feet) {
      this.footPose(f, a, swimming);
      // 接地時の目標：基準位置＋進行方向へ少し先回り
      this.restContact(f, _w);
      _w.x += this._vl.x * 0.09;
      _w.z += this._vl.z * 0.09;
      root.localToWorld(desired.copy(_w));

      if (!grounded) {
        f.init = false;
        f.stepping = false;
        f.planted.copy(desired);
        f.local.copy(f.pose);
        continue;
      }
      if (!f.init || f.planted.distanceTo(desired) > 0.3) {
        f.planted.copy(desired);
        f.init = true;
        f.stepping = false;
      }
      const th = f.hind ? 0.045 : 0.034;
      if (f.stepping) {
        f.t += dt / dur;
        f.to.copy(desired);
        if (f.t >= 1) { f.stepping = false; f.planted.copy(f.to); }
      } else if (f.planted.distanceTo(desired) > th && !anyStepping(1 - f.pair)) {
        f.stepping = true;
        f.t = 0;
        f.from.copy(f.planted);
        f.to.copy(desired);
        // 対角の相棒も一緒に踏み出す
        const mate = this.feet.find((g) => g.pair === f.pair && g !== f);
        if (!mate.stepping) { mate.stepping = true; mate.t = 0; mate.from.copy(mate.planted); mate.to.copy(mate.planted); }
      }
      if (f.stepping) {
        const t = Math.min(1, f.t);
        f.world.lerpVectors(f.from, f.to, ease(t)).addScaledVector(this._up, Math.sin(t * Math.PI) * (f.hind ? 0.02 : 0.016));
      } else {
        f.world.copy(f.planted);
      }
      root.worldToLocal(f.local.copy(f.world));
      // 着地直後は空中姿勢から滑らかに
      if (this.s.ground < 0.999) f.local.lerpVectors(f.pose, f.local, this.s.ground);
    }

    const M = this.torso.matrix;
    const A = this._a, B = this._b, C = this._c, P = this._pole;
    const g = this.s.ground, w = this.s.wall;
    const sitOff = [HIND.sit[0][0] - HIND.sit[1][0], HIND.sit[0][1] - HIND.sit[1][1], HIND.sit[0][2] - HIND.sit[1][2]];
    for (const f of this.feet) {
      const x = f.s;
      if (f.hind) {
        A.set(x * 0.032, -0.045, -0.08).applyMatrix4(M);
        // 接地中は足首と指先の位置関係を保ち、空中は姿勢どおり
        B.set(f.local.x + sitOff[0] * x, f.local.y + sitOff[1], f.local.z + sitOff[2]);
        B.lerpVectors(f.poseB, B, g);
        C.copy(f.local);
        const e = smoothstep(-0.12, -0.2, B.z);
        P.set(x, 0.25 + e, 1 - e).normalize();
        f.limb.update(A, B, C, P, 0.34 + 0.12 * w, 0.25 - 0.15 * w);
      } else {
        A.set(x * 0.034, -0.05, 0.028).applyMatrix4(M);
        B.copy(f.local);
        C.copy(B).add(_v.set(x * (0.6 + 0.6 * w), -0.05, 1));
        P.set(x * 0.6, 0.2, -1).normalize();
        f.limb.update(A, B, C, P, 0.5 + 0.2 * w, 0.25 - 0.15 * w);
      }
    }
  }

  updateTongue(a) {
    const tg = a.tongue;
    if (!tg || tg.t < 0) { this.tongue.visible = false; return; }
    _v.copy(tg.target);
    this.head.worldToLocal(_v).sub(this.tongue.position);
    const dist = _v.length();
    const ext = tg.t < 0.4 ? ease(tg.t / 0.4) : 1 - ease((tg.t - 0.4) / 0.6);
    const len = Math.max(0.002, dist * ext);
    this.tongue.visible = true;
    this.tongue.quaternion.setFromUnitVectors(_w.set(0, 0, 1), _v.normalize());
    this.tongueShaft.scale.set(1, 1, len);
    this.tongueTip.position.set(0, 0, len);
    this.caughtFly.visible = tg.caught && tg.t >= 0.4 && tg.t < 0.95;
    this.caughtFly.position.set(0, 0, len + 0.006);
  }
}
