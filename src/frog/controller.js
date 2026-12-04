// カエルの移動：あらゆる面に貼りつく歩行、溜めジャンプ、壁のぼり、泳ぎ
import * as THREE from 'three';
import { heightAt, WATER_Y, confine } from '../world/terrain.js';

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const GRAVITY = 9;
const RADIUS = 0.015;
const GROUND_NY = 0.6;      // これより上向きの面は「地面」（スタミナ消費なし）
// 泳ぐときの中心の高さ：背中が水面ぎりぎりで、目と頭のてっぺんだけが水から出る
const SWIM_Y = WATER_Y + 0.0022;

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _n = new THREE.Vector3(), _m = new THREE.Vector3();
const _camF = new THREE.Vector3(), _camU = new THREE.Vector3(), _camR = new THREE.Vector3();
const _mat = new THREE.Matrix4(), _x = new THREE.Vector3(), _z = new THREE.Vector3();

export class FrogController {
  constructor(collider, input, camera, fx) {
    this.collider = collider;
    this.platform = null; // 貼りついている動く物
    this.input = input;
    this.camera = camera;
    this.fx = fx;
    this.radius = RADIUS;

    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.normal = new THREE.Vector3(0, 1, 0); // 貼りついている面の法線
    this.up = new THREE.Vector3(0, 1, 0);     // 見た目用に平滑化した上方向
    this.fwd = new THREE.Vector3(0, 0, -1);
    this.wish = new THREE.Vector3();
    this.quat = new THREE.Quaternion();

    this.state = 'air'; // 'stick' | 'air' | 'swim'
    this.stamina = 1;
    this.charge = 0;
    this.charging = false;
    this.noAttach = 0;
    this.noGrip = 0;
    this.hopTimer = 0;
    this.hopPrep = -1;     // 跳ぶ前のしゃがみ（秒）
    this.hopping = false;  // ぴょん移動の空中か
    this.landCrouch = 0;   // 着地で膝を曲げて受け止める
    this.rippleTimer = 0;
    this.airT = 0;
    this.kickT = 1;
    this.croakT = -1;
    this.caught = 0;
    this.flies = null;
    this.onEvent = () => {};
    this.tongue = { t: -1, target: new THREE.Vector3(), caught: false, fly: -1 };
    this.lookPos = new THREE.Vector3();
    this.slides = [];
    this.slide = null;
    this.anim = {
      state: 'air', wall: false, move: 0, speed: 0, crouch: 0, squash: 0, vel: new THREE.Vector3(),
      airT: 0, vy: 0, kick: 1, croak: 0, tongue: this.tongue, look: null,
    };
    this.spawn = new THREE.Vector3();
  }

  // 口の位置（おおよそ）
  mouth(out) {
    return out.copy(this.pos).addScaledVector(this.up, 0.0).addScaledVector(this.fwd, 0.018);
  }

  // 舌をのばす：前方の近くの虫をねらう
  flickTongue() {
    if (this.tongue.t >= 0) return;
    const tg = this.tongue;
    const m = this.mouth(new THREE.Vector3());
    const i = this.flies ? this.flies.nearest(m, 0.15, this.fwd, 0.2) : -1;
    tg.t = 0;
    tg.fly = i;
    tg.caught = false;
    if (i >= 0) tg.target.copy(this.flies.flies[i].pos);
    else tg.target.copy(m).addScaledVector(this.fwd, 0.07).addScaledVector(this.up, 0.01);
    this.onEvent('tongue');
  }

  updateActions(dt) {
    const inp = this.input;
    if ((inp.pressed('KeyE') || inp.pressed('Mouse0')) && this.state !== 'air') this.flickTongue();
    if (inp.pressed('KeyQ') && this.croakT < 0) {
      this.croakT = 0;
      this.onEvent('croak');
      if (this.state === 'swim') this.fx.ripple(this.pos.x, this.pos.z, 0.25, 1, 2);
    }
    // 舌：0〜0.4 でのび、0.4〜1 で戻る（全体 0.3 秒）
    const tg = this.tongue;
    if (tg.t >= 0) {
      const prev = tg.t;
      tg.t += dt / 0.3;
      if (tg.fly >= 0 && !tg.caught) {
        const f = this.flies.flies[tg.fly];
        if (f.alive) tg.target.copy(f.pos);
        if (prev < 0.4 && tg.t >= 0.4 && f.alive) {
          tg.caught = true;
          this.flies.catch(tg.fly);
          this.caught++;
          this.onEvent('catch', this.caught);
        }
      }
      if (tg.caught && tg.t >= 0.4) {
        // 捕まえた虫ごと口へ戻す
        const m = this.mouth(_w);
        tg.target.lerp(m, Math.min(1, dt * 2));
      }
      if (tg.t >= 1) { tg.t = -1; if (tg.caught) this.onEvent('gulp'); }
    }
    if (this.croakT >= 0) {
      this.croakT += dt / 1.1;
      if (this.croakT >= 1) this.croakT = -1;
    }
    // 近くの虫を目で追う
    this.anim.look = null;
    if (this.flies) {
      const i = this.flies.nearest(this.pos, 0.4, this.fwd, -0.2);
      if (i >= 0) this.anim.look = this.lookPos.copy(this.flies.flies[i].pos);
    }
  }

  respawn(x, z, facing, y = null) {
    this.pos.set(x, y ?? heightAt(x, z) + RADIUS + 0.05, z);
    this.spawn.set(x, y ?? 0, z);
    this.spawnY = y;
    this.vel.set(0, 0, 0);
    this.state = 'air';
    this.normal.copy(WORLD_UP);
    this.up.copy(WORLD_UP);
    this.fwd.copy(facing);
    this.stamina = 1;
  }

  get onWall() { return this.state === 'stick' && this.normal.y < GROUND_NY; }

  // カメラ基準の入力を、面 n の接平面に投影した移動方向にする
  computeWish(n, out) {
    const { x, y } = this.input.axis();
    out.set(0, 0, 0);
    if (x === 0 && y === 0) return out;
    this.camera.getWorldDirection(_camF);
    _camU.setFromMatrixColumn(this.camera.matrixWorld, 1);
    _camR.setFromMatrixColumn(this.camera.matrixWorld, 0);
    const k = Math.abs(_camF.dot(n));
    const f = _v.copy(_camF).addScaledVector(n, -_camF.dot(n));
    f.addScaledVector(_w.copy(_camU).addScaledVector(n, -_camU.dot(n)), k);
    if (f.lengthSq() < 0.01) {
      _w.copy(_camR).addScaledVector(n, -_camR.dot(n));
      f.crossVectors(n, _w);
    }
    f.normalize();
    const r = _w.crossVectors(f, n).normalize();
    out.copy(f).multiplyScalar(y).addScaledVector(r, x);
    // 傾いた面・丸い面（丸太や枝）では、進みながら少しずつてっぺん側へ寄せる。
    // まっすぐ進んでいるつもりで側面や裏側へ回り込んで落ちる・ぶら下がるのを防ぐ
    if (n.y > -0.2 && n.y < 0.97 && this.state === 'stick') {
      _w.set(0, 1, 0).addScaledVector(n, -n.y);
      const side = _w.lengthSq() > 1e-6 ? _w.normalize() : null;
      if (side) {
        // 上り下りの成分は残し、横へずれる成分だけを上へ寄せる
        const along = out.length();
        const k = 0.55 * (1 - Math.max(0, n.y - 0.6) / 0.37) * Math.min(1, along);
        out.addScaledVector(side, k * Math.max(0, 1 - Math.abs(out.clone().normalize().dot(side))));
        if (out.lengthSq() > 1e-6) out.setLength(Math.min(1, along));
      }
    }
    if (out.lengthSq() > 1) out.normalize();
    return out;
  }

  update(dt) {
    const inp = this.input;
    this.noAttach -= dt;
    this.noGrip -= dt;
    this.hopTimer -= dt;
    this.anim.squash = Math.max(0, this.anim.squash - dt * 4);
    this.landCrouch = Math.max(0, this.landCrouch - dt * 4);

    if (inp.pressed('KeyR')) this.respawn(this.spawn.x, this.spawn.z, this.fwd, this.spawnY);

    // 動く物（バス）に貼りついていれば、いっしょに運ばれる
    if (this.platform && this.state === 'stick') {
      const pl = this.platform;
      this.pos.applyMatrix4(pl.delta);
      this.fwd.applyQuaternion(pl.deltaQ);
      this.normal.applyQuaternion(pl.deltaQ);
      this.up.applyQuaternion(pl.deltaQ);
    }

    // 溜めジャンプ（地上・壁・水中のみ）
    const grounded = this.state === 'stick' || this.state === 'swim';
    if (inp.down('Space') && grounded) {
      this.charging = true;
      this.charge = Math.min(1, this.charge + dt / 0.65);
    }
    if (this.charging && (!inp.down('Space') || !grounded)) {
      if (grounded) this.jump(0.25 + 0.75 * this.charge);
      this.charging = false;
      this.charge = 0;
    }

    if (this.state !== 'slide' && this.slides.length) this.checkSlide();
    if (this.state === 'stick') this.updateStick(dt);
    else if (this.state === 'swim') this.updateSwim(dt);
    else if (this.state === 'slide') this.updateSlide(dt);
    else this.updateAir(dt);

    // いま貼りついている相手（動く物なら次のフレームで運ばれる）
    this.platform = this.state === 'stick' ? (this.collider.lastPart ?? null) : null;
    // 世界の外に出ない・地面の下にもぐらない（バスに乗っている間は範囲の外へも行ける）
    if (!this.platform) confine(this.pos);
    const g = heightAt(this.pos.x, this.pos.z);
    if (this.pos.y < g - 0.1) { this.pos.y = g + RADIUS; this.vel.y = Math.max(0, this.vel.y); }

    this.updateActions(dt);
    this.updateOrientation(dt);
    const a = this.anim;
    a.crouch = this.charging ? this.charge : Math.max(this.hopPrep >= 0 ? 0.6 : 0, this.landCrouch);
    a.hop = this.hopping && this.state === 'air';
    a.state = this.state;
    a.wall = this.onWall;
    a.vel.copy(this.vel);
    a.vy = this.vel.y;
    a.airT = this.airT;
    a.kick = Math.min(1, this.kickT / this.kickPeriod());
    a.croak = Math.max(0, this.croakT);
  }

  kickPeriod() {
    return this.input.hopHeld() ? 0.45 : 0.7;
  }

  updateStick(dt) {
    const inp = this.input;
    const wish = this.computeWish(this.normal, this.wish);
    const moving = wish.lengthSq() > 0.01;
    const onGround = this.normal.y >= GROUND_NY;

    // Shift：地面ではぴょんぴょん跳ねる（一瞬しゃがんでから、ゆったりした弧で跳ぶ）
    const hopKey = inp.hopHeld();
    if (this.hopPrep >= 0) {
      this.hopPrep -= dt;
      if (this.hopPrep < 0) {
        const dir = moving ? wish : this.fwd;
        this.vel.copy(this.normal).multiplyScalar(0.85).addScaledVector(dir, 0.75);
        this.leave(0.08);
        this.hopping = true;
        return;
      }
      this.anim.move = 0;
      this.vel.set(0, 0, 0);
      return;
    }
    if (hopKey && moving && onGround && !this.charging && this.hopTimer <= 0) {
      this.hopPrep = 0.06;
      return;
    }

    const speed = (onGround ? 0.16 : 0.11) * (this.charging ? 0.25 : 1);
    const step = _m.copy(wish).multiplyScalar(speed * dt);
    const len = step.length();
    const sub = Math.max(1, Math.ceil(len / (RADIUS * 0.3)));
    step.divideScalar(sub);
    for (let i = 0; i < sub; i++) {
      this.pos.add(step);
      if (!this.stickToSurface(wish)) {
        this.vel.copy(wish).multiplyScalar(speed);
        this.leave(0);
        return;
      }
    }
    if (!moving && !this.stickToSurface(wish)) { this.leave(0); return; }

    this.anim.move = moving ? 1 : 0;
    this.anim.speed = moving ? speed : 0;
    this.vel.copy(wish).multiplyScalar(speed);

    // スタミナ：壁・天井で減り、地面で回復
    if (!onGround) {
      this.stamina -= dt * (this.normal.y < -0.3 ? 1 / 16 : 1 / 45);
      if (this.stamina <= 0 || inp.down('KeyC')) {
        this.stamina = Math.max(0, this.stamina);
        this.vel.copy(this.normal).multiplyScalar(0.8);
        this.noGrip = 0.6;
        this.leave(0.15);
        return;
      }
    } else {
      this.stamina = Math.min(1, this.stamina + dt * 0.45);
    }

    // 水に入った
    if (this.pos.y < WATER_Y - 0.006 && heightAt(this.pos.x, this.pos.z) < WATER_Y) this.enterSwim(false);
  }

  // 面に吸着させる。面が見つからなければ false
  stickToSurface(moveDir) {
    const c = this.collider;
    // 1) 足もとへレイ
    _v.copy(this.normal).negate();
    const hit = c.raycast(this.pos, _v, RADIUS + 0.02);
    if (hit) {
      this.normal.copy(hit.normal).normalize();
      this.pos.copy(hit.point).addScaledVector(this.normal, RADIUS);
    } else {
      // 2) 凸の角：最近点のまわりを回り込む
      const res = c.closest(this.pos, RADIUS + 0.035);
      if (!res) return false;
      _n.subVectors(this.pos, res.point);
      const d = _n.length();
      if (d < 1e-5) return false;
      _n.divideScalar(d);
      this.normal.copy(_n);
      this.pos.copy(res.point).addScaledVector(_n, RADIUS);
    }
    // 3) めり込み解消。進行方向にある別の面へ乗り移る（凹の角）
    for (let k = 0; k < 3; k++) {
      const res = c.closest(this.pos, RADIUS);
      if (!res || res.distance >= RADIUS - 1e-4) break;
      _n.subVectors(this.pos, res.point);
      const d = _n.length();
      if (d < 1e-5) c.faceNormal(res.faceIndex, _n); else _n.divideScalar(d);
      this.pos.copy(res.point).addScaledVector(_n, RADIUS);
      if (_n.dot(this.normal) < 0.85 && moveDir.dot(_n) < -0.1) this.normal.copy(_n);
    }
    return true;
  }

  updateAir(dt) {
    const wish = this.computeWish(WORLD_UP, this.wish);
    this.vel.y -= GRAVITY * dt;
    this.vel.addScaledVector(wish, 1.2 * dt);
    this.vel.multiplyScalar(1 - 0.05 * dt);
    // 水平速度の上限：ジャンプの勢いは残しつつ、空中で着地点を狙えるように
    const hs = Math.hypot(this.vel.x, this.vel.z);
    if (hs > 1.3) { const sc = 1.3 / hs; this.vel.x *= sc; this.vel.z *= sc; }
    this.anim.move = 0;
    this.anim.speed = 0;
    this.airT += dt;

    const total = _m.copy(this.vel).multiplyScalar(dt);
    const sub = Math.max(1, Math.ceil(total.length() / (RADIUS * 0.4)));
    total.divideScalar(sub);
    for (let i = 0; i < sub; i++) {
      this.pos.add(total);
      const res = this.collider.closest(this.pos, RADIUS);
      if (res && res.distance < RADIUS) {
        _n.subVectors(this.pos, res.point);
        const d = _n.length();
        if (d < 1e-5) this.collider.faceNormal(res.faceIndex, _n); else _n.divideScalar(d);
        this.pos.copy(res.point).addScaledVector(_n, RADIUS);
        const vn = this.vel.dot(_n);
        if (vn < 0) {
          const canStick = this.noAttach <= 0 &&
            (_n.y >= GROUND_NY || (this.stamina > 0.1 && this.noGrip <= 0 && !this.input.down('KeyC')));
          if (canStick) { this.attach(_n, -vn); return; }
          this.vel.addScaledVector(_n, -vn * 1.05);
          this.vel.multiplyScalar(0.97);
        }
      }
      if (this.pos.y < SWIM_Y - 0.006 && heightAt(this.pos.x, this.pos.z) < WATER_Y - 0.012) {
        this.enterSwim(this.vel.y < -1.5);
        return;
      }
    }
  }

  updateSwim(dt) {
    const inp = this.input;
    const wish = this.computeWish(WORLD_UP, this.wish);
    const moving = wish.lengthSq() > 0.01;
    const sprint = inp.hopHeld();
    this.vel.y += ((SWIM_Y - this.pos.y) * 60 - this.vel.y * 9) * dt;
    // 浮いているだけでも、体のまわりに小さな波紋がときどき広がる
    this.rippleTimer -= dt;
    if (this.rippleTimer <= 0) {
      this.fx.ripple(this.pos.x, this.pos.z, 0.05, 0.55, 1.6);
      this.rippleTimer = 1.1 + Math.random() * 0.8;
    }
    // 平泳ぎ：キックで加速し、あとは水の抵抗で滑走
    const drag = Math.exp(-dt * 1.7);
    this.vel.x *= drag;
    this.vel.z *= drag;
    this.kickT += dt;
    if (moving && this.kickT >= this.kickPeriod()) {
      this.kickT = 0;
      const imp = sprint ? 0.52 : 0.4;
      this.vel.x += wish.x * imp;
      this.vel.z += wish.z * imp;
      this.fx.ripple(this.pos.x - wish.x * 0.03, this.pos.z - wish.z * 0.03, 0.15, 0.9, 1.5);
      this.rippleTimer = 0.9;
    } else if (moving) {
      // 滑走中も少しだけ向きを変えられる
      this.vel.x += wish.x * 0.15 * dt;
      this.vel.z += wish.z * 0.15 * dt;
    }
    this.stamina = Math.min(1, this.stamina + dt * 0.3);
    this.anim.move = moving ? 1 : 0;
    this.anim.speed = 0;

    this.pos.addScaledVector(this.vel, dt);
    const res = this.collider.closest(this.pos, RADIUS);
    if (res && res.distance < RADIUS) {
      _n.subVectors(this.pos, res.point);
      const d = _n.length();
      if (d < 1e-5) this.collider.faceNormal(res.faceIndex, _n); else _n.divideScalar(d);
      this.pos.copy(res.point).addScaledVector(_n, RADIUS);
      const vn = this.vel.dot(_n);
      const shore = _n.y > 0.5 && res.point.y > WATER_Y - 0.016;
      const climb = _n.y <= 0.5 && _n.y > -0.2 && this.stamina > 0.2 && vn < 0 && moving;
      if (shore || climb) { this.attach(_n, 0); return; }
      if (vn < 0) this.vel.addScaledVector(_n, -vn);
    }
    if (this.pos.y > WATER_Y + 0.04) this.state = 'air';
  }

  jump(power) {
    const wish = this.wish;
    const hasInput = wish.lengthSq() > 0.01;
    const dir = _w.copy(hasInput ? wish : this.fwd);
    if (this.state === 'stick') {
      const n = this.normal;
      if (n.y >= GROUND_NY) {
        dir.addScaledVector(n, -dir.dot(n)).normalize();
        this.vel.copy(n).multiplyScalar(0.9 + 1.6 * power).addScaledVector(dir, (hasInput ? 0.35 : 0.15) + 1.1 * power);
      } else {
        this.vel.copy(n).multiplyScalar(0.8 + 0.9 * power)
          .addScaledVector(WORLD_UP, (0.65 + 1.2 * power) * (n.y > -0.3 ? 1 : 0.2))
          .addScaledVector(wish, 0.7 * power);
      }
    } else if (this.state === 'swim') {
      dir.y = 0; dir.normalize();
      this.vel.set(0, 1.1 + 1.1 * power, 0).addScaledVector(dir, 0.35 + 0.85 * power);
      this.fx.splash(this.pos.x, this.pos.z, 0.5 + power * 0.5);
      this.onEvent('splash', 0.5 + power * 0.5);
    }
    this.leave(0.1);
    this.hopping = false;
    this.hopPrep = -1;
    this.onEvent('jump', power);
  }

  leave(noAttach) {
    this.state = 'air';
    this.noAttach = noAttach;
    this.airT = 0;
  }

  attach(n, impact) {
    this.state = 'stick';
    this.normal.copy(n);
    this.vel.set(0, 0, 0);
    if (this.hopping) {
      // ぴょん移動の着地：つぶれずに膝で受け止め、少し間をおいて次へ
      this.landCrouch = 0.55;
      this.hopTimer = 0.14;
      this.anim.squash = Math.min(0.15, impact / 20);
      this.hopping = false;
    } else {
      this.anim.squash = Math.min(1, impact / 3);
    }
    this.onEvent('land', impact);
  }

  enterSwim(splash) {
    if (splash || this.state === 'air') {
      const p = Math.min(1.4, Math.abs(this.vel.y) / 3.5 + 0.3);
      this.fx.splash(this.pos.x, this.pos.z, p);
      this.onEvent('splash', p);
    }
    this.kickT = 0.5;
    this.hopping = false;
    this.hopPrep = -1;
    this.state = 'swim';
    this.vel.y *= 0.3;
    this.normal.copy(WORLD_UP);
  }

  // 筧（半割りの竹）の内側に入ったら滑りはじめる
  checkSlide() {
    for (const sl of this.slides) {
      let best = -1, bd = Infinity;
      for (let i = 0; i < sl.samples.length; i += 2) {
        const d = sl.samples[i].C.distanceToSquared(this.pos);
        if (d < bd) { bd = d; best = i; }
      }
      const s = best / (sl.samples.length - 1);
      const smp = sl.samples[best];
      // 竹の軸からの距離が半径より内側で、軸より下（樋の中）にいる
      // ふちに触れたら入る（軸からの距離が半径＋少し、高さがふちの少し上まで）
      if (s < 0.9 && Math.sqrt(bd) < sl.R + RADIUS * 0.7 && this.pos.y < smp.C.y + RADIUS * 1.6) {
        this.state = 'slide';
        this.slide = { sl, s, speed: Math.max(0.15, this.vel.dot(smp.T)), phi: 0, phiV: 0 };
        this.charging = false;
        this.charge = 0;
        this.onEvent('slide');
        return;
      }
    }
  }

  updateSlide(dt) {
    const S = this.slide, sl = S.sl;
    const f = S.s * (sl.samples.length - 1);
    const i0 = Math.min(sl.samples.length - 2, Math.floor(f)), k = f - i0;
    const A = sl.samples[i0], B = sl.samples[i0 + 1];
    const T = _v.copy(A.T).lerp(B.T, k).normalize();
    // 重力で加速し、水の抵抗で頭打ち
    S.speed = Math.max(0.1, S.speed + (-GRAVITY * T.y - 0.7 * S.speed) * dt);
    S.s += (S.speed * dt) / sl.len;
    // 左右の入力で樋の中を少し振れる
    const ax = this.input.axis().x;
    S.phiV += (-S.phi * 40 + ax * 10) * dt;
    S.phiV *= Math.exp(-dt * 5);
    S.phi = Math.max(-0.9, Math.min(0.9, S.phi + S.phiV * dt));
    const C = _w.copy(A.C).lerp(B.C, k);
    const side = _x.copy(A.side).lerp(B.side, k).normalize();
    const n = _z.copy(A.n).lerp(B.n, k).normalize();
    const dir = _n.copy(side).multiplyScalar(Math.sin(S.phi)).addScaledVector(n, -Math.cos(S.phi));
    this.pos.copy(C).addScaledVector(dir, sl.R - RADIUS);
    this.normal.copy(dir).negate();
    this.vel.copy(T).multiplyScalar(S.speed);
    this.airT = 0.45; // 手足をたたんで腹ばいで滑る
    this.anim.move = 0;
    this.slideRipple = (this.slideRipple || 0) - dt;
    if (S.s >= 1) {
      // 先端から飛び出す
      this.vel.copy(T).multiplyScalar(S.speed).addScaledVector(WORLD_UP, 0.35);
      this.normal.copy(WORLD_UP);
      this.slide = null;
      this.leave(0.25);
      this.airT = 0.3;
      this.onEvent('jump', 0.5);
    }
  }

  updateOrientation(dt) {
    const stuck = this.state === 'stick' || this.state === 'slide';
    const targetUp = stuck ? this.normal : WORLD_UP;
    this.up.lerp(targetUp, 1 - Math.exp(-dt * (stuck ? 14 : 4))).normalize();

    let face = null;
    if (this.state === 'slide') {
      face = _v.copy(this.vel).normalize();
    } else if (this.state === 'air') {
      _v.set(this.vel.x, 0, this.vel.z);
      if (_v.lengthSq() > 0.01) face = _v.normalize();
    } else if (this.wish.lengthSq() > 0.01) {
      face = this.wish;
    }
    if (face) this.fwd.lerp(face, 1 - Math.exp(-dt * 10));
    // 上方向に直交化
    this.fwd.addScaledVector(this.up, -this.fwd.dot(this.up));
    if (this.fwd.lengthSq() < 1e-4) this.fwd.set(1, 0, 0).addScaledVector(this.up, -this.up.x);
    this.fwd.normalize();
    _z.copy(this.fwd);
    _x.crossVectors(this.up, _z).normalize();
    _mat.makeBasis(_x, this.up, _z);
    this.quat.setFromRotationMatrix(_mat);
  }
}
