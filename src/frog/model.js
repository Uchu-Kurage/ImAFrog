// アマガエル：Blender 製の骨入りモデルを、足の接地・姿勢・表情のプロシージャルアニメーションで動かす
import * as THREE from 'three';
import { smoothstep } from '../noise.js';
import { makeGoldEyeTexture, makeSkinDetail } from '../textures.js';
import { WATER_Y } from '../world/terrain.js';

const _d = new THREE.Vector3(), _p = new THREE.Vector3(), _v = new THREE.Vector3(), _w = new THREE.Vector3();
const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _e = new THREE.Euler();
const _n = new THREE.Vector3(), _n2 = new THREE.Vector3();
const ease = (t) => t * t * (3 - 2 * t);
const lerpArr = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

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

// 手足の関節位置を IK で求める（骨の向きは後でまとめて設定）
class Limb {
  constructor({ l1, l2, footLen, toeLens }) {
    Object.assign(this, { l1, l2, footLen, toeLens });
    this.root = new THREE.Vector3();
    this.mid = new THREE.Vector3();
    this.end = new THREE.Vector3();
    this.base = new THREE.Vector3();
    this.fdir = new THREE.Vector3();
    this.tips = toeLens.map(() => new THREE.Vector3());
  }

  update(root, target, toeTarget, pole, spread, curl) {
    this.root.copy(root);
    ik(root, target, this.l1, this.l2, pole, this.mid, this.end);
    this.fdir.subVectors(toeTarget, this.end).normalize();
    this.base.copy(this.end).addScaledVector(this.fdir, this.footLen);
    const n = this.toeLens.length;
    this.toeLens.forEach((L, k) => {
      const ang = (k - (n - 1) / 2) * spread;
      const c = Math.cos(ang), sn = Math.sin(ang);
      _v.set(this.fdir.x * c + this.fdir.z * sn, this.fdir.y - curl, -this.fdir.x * sn + this.fdir.z * c).normalize();
      this.tips[k].copy(this.base).addScaledVector(_v, L);
    });
  }
}

// 足先の目標位置（ルートのローカル座標。x は右側の値で、左は反転）
// 後ろ足は [足首, 指先]、前足は手首
const HIND = {
  sit: [[0.048, -0.08, -0.1], [0.072, -0.088, -0.035]],
  wall: [[0.08, -0.08, -0.125], [0.12, -0.086, -0.08]],
  ext: [[0.04, -0.058, -0.205], [0.045, -0.064, -0.26]],
  tuck: [[0.062, -0.07, -0.11], [0.095, -0.076, -0.065]],
  splay: [[0.11, -0.055, -0.12], [0.155, -0.06, -0.08]],
  swim: [[0.068, -0.052, -0.1], [0.1, -0.056, -0.07]],
};
const FRONT = {
  sit: [0.046, -0.087, 0.062],
  wall: [0.08, -0.086, 0.1],
  back: [0.045, -0.06, 0.0],
  reach: [0.05, -0.1, 0.115],
  splay: [0.11, -0.058, 0.1],
  swim: [0.047, -0.058, 0.012],
};

export class FrogModel {
  // gltf: Blender で作った骨入りモデル（tools/build_frog.py）
  constructor(gltf) {
    this.root = new THREE.Group();
    // 胴体と頭の変換を計算するための入れ物（目や舌はここにぶら下げる）
    this.torso = new THREE.Group();
    this.torso.matrixAutoUpdate = false;
    this.root.add(this.torso);
    this.head = new THREE.Group();
    this.head.position.set(0, -0.03, 0.025);
    this.torso.add(this.head);

    // ---- 皮膚（スキンメッシュ） ----
    const model = gltf.scene;
    this.root.add(model);
    let skinned = null;
    model.traverse((o) => { if (o.isSkinnedMesh) skinned = o; });
    const detail = makeSkinDetail();
    detail.repeat.set(9, 9);
    skinned.material = new THREE.MeshPhysicalMaterial({
      vertexColors: true, roughness: 0.32, normalMap: detail, normalScale: new THREE.Vector2(0.35, 0.35),
      clearcoat: 0.85, clearcoatRoughness: 0.1, sheen: 0.12, sheenRoughness: 0.5, sheenColor: new THREE.Color(0xf4ffe0), envMapIntensity: 0.8,
    });
    // 水面より下の皮膚は水の色で暗く沈ませる（体に喫水線が見える）
    skinned.material.onBeforeCompile = (shader) => {
      shader.uniforms.uWaterY = { value: WATER_Y };
      shader.vertexShader = 'varying float vWY;\n' + shader.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
        vWY = (modelMatrix * vec4(transformed, 1.0)).y;`);
      shader.fragmentShader = 'uniform float uWaterY;\nvarying float vWY;\n' + shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        {
          float under = smoothstep(0.0, 0.005, uWaterY - vWY);
          diffuseColor.rgb *= mix(vec3(1.0), vec3(0.38, 0.47, 0.36), under);
        }`);
    };
    skinned.material.customProgramCacheKey = () => 'frogskin-water';
    skinned.castShadow = true;
    skinned.receiveShadow = true;
    skinned.frustumCulled = false;
    this.skinned = skinned;

    // 骨の初期姿勢（ルート基準）を記録
    this.root.updateMatrixWorld(true);
    this.bones = {};
    this.rest = {};
    const inv = new THREE.Matrix4().copy(this.root.matrixWorld).invert();
    for (const b of skinned.skeleton.bones) {
      this.bones[b.name] = b;
      const M = new THREE.Matrix4().multiplyMatrices(inv, b.matrixWorld);
      const pos = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
      M.decompose(pos, q, sc);
      this.rest[b.name] = { M, pos, q, sc, dir: new THREE.Vector3(0, 1, 0).applyQuaternion(q) };
    }
    for (const b of skinned.skeleton.bones) {
      const p = b.parent;
      this.rest[b.name].parentRest = p && !p.isBone ? new THREE.Matrix4().multiplyMatrices(inv, p.matrixWorld) : null;
    }
    const R = this.rest;
    const plane = (a, b, c) => new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, b)).normalize();
    for (const sd of ['L', 'R']) {
      R['thigh' + sd].ref = plane(R['thigh' + sd].pos, R['shin' + sd].pos, R['foot' + sd].pos);
      R['uarm' + sd].ref = plane(R['uarm' + sd].pos, R['farm' + sd].pos, R['hand' + sd].pos);
    }
    this.posed = {};
    this._hRestInv = new THREE.Matrix4().makeTranslation(-0.0, 0.03, -0.025);
    this._throatC = R.throat.pos.clone();

    // ---- 目：金色の虹彩と横長の瞳 ----
    const eyeMat = new THREE.MeshPhysicalMaterial({ map: makeGoldEyeTexture(), roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.02 });
    this.eyes = [];
    for (const s of [1, -1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.0165, 32, 24), eyeMat);
      eye.position.set(s * 0.035, 0.02, 0.036);
      eye.rotation.set(0, s > 0 ? -0.55 : Math.PI + 0.55, 0.3);
      eye.castShadow = true;
      this.head.add(eye);
      this.eyes.push({ eye, base: eye.position.clone() });
    }

    // ---- 舌（先が粘着する）と、くっついた虫 ----
    const tongueMat = new THREE.MeshPhysicalMaterial({ color: 0xe0828a, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.1 });
    this.tongue = new THREE.Group();
    const tg = new THREE.CylinderGeometry(0.0045, 0.0035, 1, 10, 1);
    tg.translate(0, 0.5, 0);
    tg.rotateX(Math.PI / 2); // +Z 方向へ伸びる
    this.tongueShaft = new THREE.Mesh(tg, tongueMat);
    this.tongueTip = new THREE.Mesh(new THREE.SphereGeometry(0.008, 14, 10), tongueMat);
    this.caughtFly = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 6), new THREE.MeshStandardMaterial({ color: 0x1c1a18, roughness: 0.4 }));
    this.caughtFly.scale.set(0.004, 0.0035, 0.007);
    this.tongue.add(this.tongueShaft, this.tongueTip, this.caughtFly);
    this.tongue.position.set(0, -0.014, 0.062);
    this.tongue.visible = false;
    this.head.add(this.tongue);

    const hind = () => new Limb({ l1: 0.068, l2: 0.07, footLen: 0.05, toeLens: [0.02, 0.026, 0.032, 0.028, 0.02] });
    const front = () => new Limb({ l1: 0.036, l2: 0.04, footLen: 0.012, toeLens: [0.016, 0.02, 0.02, 0.016] });
    // 対角の組（右後ろ＋左前 / 左後ろ＋右前）で交互に踏み出す
    this.feet = [
      { limb: hind(), hind: true, s: 1, pair: 0, side: 'L' },
      { limb: hind(), hind: true, s: -1, pair: 1, side: 'R' },
      { limb: front(), hind: false, s: 1, pair: 1, side: 'L' },
      { limb: front(), hind: false, s: -1, pair: 0, side: 'R' },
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
    this.sac = 0;
    this.gulp = 1;
    // 呼吸：喉をこまかく上下させる呼吸と、数秒おきの深い呼吸。運動すると速く深くなる
    this.throatDrop = 0;
    this.br = { phase: 0, buccal: 0, lung: 0, lungT: -1, nextLung: 3, exert: 0, amt: 1 };
    this.jawOpen = 0;
    this._tgPrev = -1;
    // あくび：じっとしていると、ときどき
    this.yawnT = -1;
    this.yawn = { open: 0, lift: 0, eye: 0 };
    this.idleT = 0;
    this.nextYawn = 8 + Math.random() * 10;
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

  // ---- 骨の姿勢 ----
  setBone(name, M1) {
    const bone = this.bones[name];
    const r = this.rest[name];
    this.posed[name] = M1;
    const parentM = bone.parent && bone.parent.isBone ? this.posed[bone.parent.name] : r.parentRest;
    _m.copy(parentM).invert().multiply(M1);
    _m.decompose(bone.position, bone.quaternion, bone.scale);
  }

  // 骨を head から dir の向きへ。ref があれば曲げる平面（ねじれ）も合わせる
  aimBone(name, head, dir, ref = null) {
    const r = this.rest[name];
    _q.setFromUnitVectors(r.dir, _d.copy(dir).normalize());
    if (ref && r.ref) {
      _v.copy(r.ref).applyQuaternion(_q);
      _v.addScaledVector(_d, -_v.dot(_d));
      _w.copy(ref).addScaledVector(_d, -ref.dot(_d));
      if (_v.lengthSq() > 1e-8 && _w.lengthSq() > 1e-8) {
        _v.normalize(); _w.normalize();
        const ang = Math.atan2(_p.crossVectors(_v, _w).dot(_d), _v.dot(_w));
        _q.premultiply(_q2.setFromAxisAngle(_d, ang));
      }
    }
    _q.multiply(r.q);
    this.setBone(name, new THREE.Matrix4().compose(head, _q, r.sc));
  }

  poseLimb(f) {
    const L = f.limb, sd = f.side;
    const names = f.hind ? ['thigh', 'shin', 'foot', 'toe'] : ['uarm', 'farm', 'hand', 'fing'];
    const ref = _n.subVectors(L.mid, L.root).cross(_n2.subVectors(L.end, L.mid)).normalize();
    this.aimBone(`${names[0]}${sd}`, L.root, _n2.subVectors(L.mid, L.root), ref);
    this.aimBone(`${names[1]}${sd}`, L.mid, _n2.subVectors(L.end, L.mid));
    this.aimBone(`${names[2]}${sd}`, L.end, _n2.subVectors(L.base, L.end));
    L.tips.forEach((tip, k) => this.aimBone(`${names[3]}${k}${sd}`, L.base, _n2.subVectors(tip, L.base)));
  }

  poseTrunk() {
    const T = this.torso.matrix;
    this.setBone('body', new THREE.Matrix4().multiplyMatrices(T, this.rest.body.M));
    this.head.updateMatrix();
    const H = new THREE.Matrix4().multiplyMatrices(T, this.head.matrix).multiply(this._hRestInv);
    this.setBone('head', new THREE.Matrix4().multiplyMatrices(H, this.rest.head.M));
    // 鳴き袋：のどの骨を中心にふくらませる
    const c = this._throatC, g = this.gulp, sac = this.sac;
    const S = new THREE.Matrix4().makeTranslation(c.x, c.y - 0.006 * sac - this.throatDrop, c.z)
      .multiply(_m2.makeScale(g + 1.5 * sac, g + 2.2 * sac, g + 1.0 * sac))
      .multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z));
    // 下あご：ちょうつがいを中心に開く（のどの骨は下あごに付いている）
    const hg = this.rest.jaw.pos;
    const J = H.clone()
      .multiply(new THREE.Matrix4().makeTranslation(hg.x, hg.y, hg.z))
      .multiply(new THREE.Matrix4().makeRotationX(this.jawOpen))
      .multiply(new THREE.Matrix4().makeTranslation(-hg.x, -hg.y, -hg.z));
    this.setBone('jaw', J.clone().multiply(this.rest.jaw.M));
    this.setBone('throat', J.multiply(S).multiply(this.rest.throat.M));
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
    if (grounded) pitch = 0.3 * (1 - s.move) * (1 - s.wall) + 0.06 * s.move + 0.08 * s.crouch;
    else if (swimming) pitch = -0.04 + Math.sin(this.t * 1.5) * 0.02;
    else pitch = THREE.MathUtils.clamp(Math.atan2(a.vy, Math.max(0.5, Math.hypot(a.vel.x, a.vel.z))) * (a.hop ? 0.18 : 0.45), -0.45, 0.45);
    this.updateYawn(dt, a, grounded);
    pitch += 0.1 * this.yawn.lift;
    s.pitch += (pitch - s.pitch) * k(10);
    const sway = Math.sin(this.t * 9) * 0.025 * s.move * s.ground;
    s.roll += (sway - s.roll) * k(10);
    const lift = grounded ? 0.004 * (1 - s.move) - 0.014 * s.crouch - 0.008 * s.wall : 0;
    s.lift += (lift - s.lift) * k(12);

    const croak = a.croak;
    const sac = croak > 0 ? Math.pow(Math.sin(Math.PI * Math.min(1, ((croak * 2) % 1) / 0.9)), 0.7) : 0;
    const br = this.updateBreath(dt, a, grounded, swimming);
    const breathe = br.amt * (0.007 * br.lung + 0.0015 * br.buccal);
    const sq = s.squash;
    _m.makeTranslation(this._pivot.x, this._pivot.y + s.lift, this._pivot.z);
    _m.multiply(_m2.makeRotationFromEuler(_e.set(-s.pitch, 0, s.roll)));
    _m.multiply(_m2.makeScale(1 + 0.08 * sq - 0.03 * sac + breathe * 0.6, 1 - 0.18 * sq + breathe, 1 + 0.05 * sq));
    _m.multiply(_m2.makeTranslation(-this._pivot.x, -this._pivot.y, -this._pivot.z));
    this.torso.matrix.copy(_m);
    this.torso.matrixWorldNeedsUpdate = true;

    // 鳴き袋：呼吸で喉がふくらみ、鳴くと2回大きく
    this.gulp = 1 + br.amt * (0.1 * br.buccal * (1 + 0.6 * br.exert) + 0.24 * br.lung);
    this.throatDrop = br.amt * (0.0025 * br.buccal + 0.0045 * br.lung);
    this.sac = sac;

    // 口：舌をのばす間だけ大きく開く。飲み込むときは目をつぶる（目玉を押し下げて飲み込む）
    const tg = a.tongue;
    let open = 0;
    if (tg && tg.t >= 0) {
      const t = tg.t;
      open = 0.45 * (t < 0.12 ? t / 0.12 : t < 0.75 ? 1 : 1 - (t - 0.75) / 0.25);
    }
    const yawning = this.yawn.open > open;
    open = Math.max(open, this.yawn.open);
    // 呼吸に合わせて口元がわずかに動く（深い呼吸では唇が少しひらく）
    open += br.amt * (0.022 * br.buccal + 0.06 * br.lung);
    this.jawOpen += (open - this.jawOpen) * k(yawning ? 20 : open > this.jawOpen ? 60 : 25);
    if (tg && this._tgPrev >= 0 && tg.t < 0 && tg.caught) { this.blink = 1; this.blinkT = Math.max(this.blinkT, 1.5); }
    this._tgPrev = tg ? tg.t : -1;

    this.root.updateMatrixWorld(true);
    this.updateHead(dt, a, k);
    this.poseTrunk();
    this.updateFeet(dt, a, grounded, swimming);
    this.updateTongue(a);
  }

  updateBreath(dt, a, grounded, swimming) {
    const br = this.br;
    // 運動量：跳んでいる・泳いでいる間にたまり、ゆっくり落ち着く
    if (a.state === 'air') br.exert += dt * 1.2;
    else if (swimming && a.move > 0.1) br.exert += dt * 0.35;
    else if (grounded && a.move > 0.1) br.exert += dt * 0.08;
    br.exert = Math.min(1, Math.max(0, br.exert - dt * 0.07));
    // 舌・鳴き声・あくびの間は呼吸を止める
    const busy = (a.tongue && a.tongue.t >= 0) || a.croak > 0 || this.yawnT >= 0;
    br.amt += ((busy ? 0 : 1) - br.amt) * (1 - Math.exp(-dt * 8));
    // 喉の呼吸：すばやくふくらみ、ゆっくり戻る
    br.phase += dt * Math.PI * 2 * (1.7 + 1.6 * br.exert);
    const u = (br.phase / (Math.PI * 2)) % 1;
    br.buccal = u < 0.35 ? Math.sin((u / 0.35) * Math.PI * 0.5) : Math.cos(((u - 0.35) / 0.65) * Math.PI * 0.5);
    br.buccal *= 0.7 + 0.3 * br.exert;
    // 深い呼吸：数秒おき（運動後は頻繁に）
    br.nextLung -= dt;
    if (br.lungT < 0 && br.nextLung <= 0 && !busy) {
      br.lungT = 0;
      br.nextLung = (3.5 + Math.random() * 2.5) * (1 - 0.6 * br.exert);
    }
    if (br.lungT >= 0) {
      br.lungT += dt / 0.9;
      br.lung = Math.sin(Math.min(1, br.lungT) * Math.PI) * (0.8 + 0.4 * br.exert);
      if (br.lungT >= 1) br.lungT = -1;
    } else {
      br.lung = 0;
    }
    return br;
  }

  // あくび（約1.8秒）：頭を上げて口をゆっくり大きく開け、目をぎゅっとつぶって止まり、閉じる
  startYawn() {
    if (this.yawnT < 0) this.yawnT = 0;
  }

  updateYawn(dt, a, grounded) {
    const busy = (a.tongue && a.tongue.t >= 0) || a.croak > 0;
    if (grounded && a.move < 0.05 && a.crouch < 0.05 && !busy) this.idleT += dt;
    else {
      this.idleT = 0;
      this.yawnT = -1; // 動いたらすぐやめる
    }
    if (this.yawnT < 0 && this.idleT > this.nextYawn) {
      this.yawnT = 0;
      this.idleT = 0;
      this.nextYawn = 8 + Math.random() * 10;
    }
    const y = this.yawn;
    if (this.yawnT >= 0) {
      this.yawnT += dt / 1.8;
      const u = this.yawnT;
      const env = smoothstep(0, 0.4, u) * (1 - smoothstep(0.72, 1.0, u));
      y.open = 0.62 * env;
      y.lift = env;
      y.eye = smoothstep(0.3, 0.42, u) * (1 - smoothstep(0.66, 0.8, u));
      if (u >= 1) this.yawnT = -1;
    } else {
      y.open = 0; y.lift = 0; y.eye = 0;
    }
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
    pt += 0.32 * this.yawn.lift;
    this.headPitch += (THREE.MathUtils.clamp(pt, -0.25, 0.4) - this.headPitch) * k(6);
    this.head.rotation.set(-this.headPitch, this.headYaw, 0);

    // まばたき：目玉を頭の中に引っ込める
    this.blinkT -= dt;
    if (this.blinkT <= 0) { this.blink = 1; this.blinkT = 2.5 + Math.random() * 5; }
    this.blink = Math.max(0, this.blink - dt / 0.22);
    const b = Math.max(Math.sin(this.blink * Math.PI), this.yawn.eye);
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
      } else if (a.hop) {
        // ぴょん移動：滞空（約0.19秒）に合わせて、蹴り出し → たたむ
        const u = a.airT / 0.19;
        const e = smoothstep(0.0, 0.2, u) * (1 - smoothstep(0.35, 0.85, u));
        B = lerpArr(HIND.sit[0], HIND.ext[0], e * 0.85);
        C = lerpArr(HIND.sit[1], HIND.ext[1], e * 0.85);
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
      } else if (a.hop) {
        // 前脚：踏み切りで少し引き、後半は着地に向けて前へ
        const u = a.airT / 0.19;
        H = lerpArr(lerpArr(FRONT.sit, FRONT.back, (1 - smoothstep(0.1, 0.45, u)) * 0.5), FRONT.reach, smoothstep(0.45, 0.9, u) * 0.6);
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
    const dur = Math.max(0.07, 0.11 - speed * 0.06);
    const anyStepping = (pair) => this.feet.some((f) => f.pair === pair && f.stepping);
    const desired = new THREE.Vector3();
    // 接地判定の距離はモデルの大きさ（ルートの拡大率）に合わせる
    const sc = root.scale.x;

    for (const f of this.feet) {
      this.footPose(f, a, swimming);
      // 接地時の目標：基準位置＋進行方向へ少し先回り
      this.restContact(f, _w);
      _w.x += (this._vl.x / sc) * 0.09;
      _w.z += (this._vl.z / sc) * 0.09;
      root.localToWorld(desired.copy(_w));

      if (!grounded) {
        f.init = false;
        f.stepping = false;
        f.planted.copy(desired);
        f.local.copy(f.pose);
        continue;
      }
      if (!f.init || f.planted.distanceTo(desired) > 0.3 * sc) {
        f.planted.copy(desired);
        f.init = true;
        f.stepping = false;
      }
      const th = (f.hind ? 0.045 : 0.034) * sc;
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
        f.world.lerpVectors(f.from, f.to, ease(t)).addScaledVector(this._up, Math.sin(t * Math.PI) * (f.hind ? 0.02 : 0.016) * sc);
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
        A.set(x * 0.03, -0.05, -0.085).applyMatrix4(M);
        // 接地中は足首と指先の位置関係を保ち、空中は姿勢どおり
        B.set(f.local.x + sitOff[0] * x, f.local.y + sitOff[1], f.local.z + sitOff[2]);
        B.lerpVectors(f.poseB, B, g);
        C.copy(f.local);
        const e = smoothstep(-0.12, -0.2, B.z);
        P.set(x * 0.5, 0.3 + e, 1 - e).normalize();
        f.limb.update(A, B, C, P, 0.34 + 0.12 * w, 0.08 - 0.05 * w);
        this.poseLimb(f);
      } else {
        A.set(x * 0.034, -0.05, 0.028).applyMatrix4(M);
        B.copy(f.local);
        C.copy(B).add(_v.set(x * (0.6 + 0.6 * w), -0.05, 1));
        P.set(x * 0.6, 0.2, -1).normalize();
        f.limb.update(A, B, C, P, 0.5 + 0.2 * w, 0.08 - 0.05 * w);
        this.poseLimb(f);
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
