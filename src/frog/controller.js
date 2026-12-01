// カエルの移動：あらゆる面に貼りつく歩行、溜めジャンプ、壁のぼり、泳ぎ
import * as THREE from 'three';
import { heightAt, WATER_Y } from '../world/terrain.js';

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const GRAVITY = 12;
const RADIUS = 0.09;
const GROUND_NY = 0.6;      // これより上向きの面は「地面」（スタミナ消費なし）
const SWIM_Y = WATER_Y + 0.02;

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _n = new THREE.Vector3(), _m = new THREE.Vector3();
const _camF = new THREE.Vector3(), _camU = new THREE.Vector3(), _camR = new THREE.Vector3();
const _mat = new THREE.Matrix4(), _x = new THREE.Vector3(), _z = new THREE.Vector3();

export class FrogController {
  constructor(collider, input, camera, fx) {
    this.collider = collider;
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
    this.rippleTimer = 0;
    this.anim = { move: 0, speed: 0, crouch: 0, extend: 0, squash: 0, swim: 0 };
    this.spawn = new THREE.Vector3();
  }

  respawn(x, z, facing) {
    this.pos.set(x, heightAt(x, z) + RADIUS + 0.3, z);
    this.spawn.set(x, 0, z);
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
    if (out.lengthSq() > 1) out.normalize();
    return out;
  }

  update(dt) {
    const inp = this.input;
    this.noAttach -= dt;
    this.noGrip -= dt;
    this.hopTimer -= dt;
    this.anim.squash = Math.max(0, this.anim.squash - dt * 4);

    if (inp.pressed('KeyR')) this.respawn(this.spawn.x, this.spawn.z, this.fwd);

    // 溜めジャンプ（地上・壁・水中のみ）
    const grounded = this.state !== 'air';
    if (inp.down('Space') && grounded) {
      this.charging = true;
      this.charge = Math.min(1, this.charge + dt / 0.65);
    }
    if (this.charging && (!inp.down('Space') || !grounded)) {
      if (grounded) this.jump(0.25 + 0.75 * this.charge);
      this.charging = false;
      this.charge = 0;
    }

    if (this.state === 'stick') this.updateStick(dt);
    else if (this.state === 'swim') this.updateSwim(dt);
    else this.updateAir(dt);

    // 世界の外に出ない・地面の下にもぐらない
    const r = Math.hypot(this.pos.x, this.pos.z);
    if (r > 200) this.pos.multiplyScalar(200 / r);
    const g = heightAt(this.pos.x, this.pos.z);
    if (this.pos.y < g - 0.5) { this.pos.y = g + RADIUS; this.vel.y = Math.max(0, this.vel.y); }

    this.updateOrientation(dt);
    this.anim.crouch = this.charging ? this.charge : 0;
    this.anim.swim = this.state === 'swim' ? 1 : 0;
  }

  updateStick(dt) {
    const inp = this.input;
    const wish = this.computeWish(this.normal, this.wish);
    const moving = wish.lengthSq() > 0.01;
    const onGround = this.normal.y >= GROUND_NY;

    // Shift：地面ではぴょんぴょん跳ねる
    if (inp.down('ShiftLeft') || inp.down('ShiftRight')) {
      if (moving && onGround && !this.charging && this.hopTimer <= 0) {
        this.vel.copy(this.normal).multiplyScalar(2.3).addScaledVector(wish, 2.8);
        this.leave(0.08);
        this.anim.extend = 1;
        this.hopTimer = 0.12;
        return;
      }
    }

    const speed = (onGround ? 0.9 : 0.6) * (this.charging ? 0.25 : 1);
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
    this.anim.extend = 0;

    // スタミナ：壁・天井で減り、地面で回復
    if (!onGround) {
      this.stamina -= dt * (this.normal.y < -0.3 ? 1 / 10 : 1 / 28);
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
    if (this.pos.y < WATER_Y - 0.1 && heightAt(this.pos.x, this.pos.z) < WATER_Y) this.enterSwim(false);
  }

  // 面に吸着させる。面が見つからなければ false
  stickToSurface(moveDir) {
    const c = this.collider;
    // 1) 足もとへレイ
    _v.copy(this.normal).negate();
    const hit = c.raycast(this.pos, _v, RADIUS + 0.12);
    if (hit) {
      this.normal.copy(hit.normal).normalize();
      this.pos.copy(hit.point).addScaledVector(this.normal, RADIUS);
    } else {
      // 2) 凸の角：最近点のまわりを回り込む
      const res = c.closest(this.pos, RADIUS + 0.2);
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
    this.vel.addScaledVector(wish, 1.6 * dt);
    this.vel.multiplyScalar(1 - 0.05 * dt);
    this.anim.move = 0;
    this.anim.speed = 0;
    this.anim.extend = Math.max(0.55, this.anim.extend - dt * 3);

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
      if (this.pos.y < SWIM_Y - 0.02 && heightAt(this.pos.x, this.pos.z) < WATER_Y - 0.05) {
        this.enterSwim(this.vel.y < -1.5);
        return;
      }
    }
  }

  updateSwim(dt) {
    const inp = this.input;
    const wish = this.computeWish(WORLD_UP, this.wish);
    const moving = wish.lengthSq() > 0.01;
    const sprint = inp.down('ShiftLeft') || inp.down('ShiftRight');
    const sp = sprint ? 1.4 : 0.8;
    this.vel.y += ((SWIM_Y - this.pos.y) * 60 - this.vel.y * 9) * dt;
    const kx = Math.min(1, dt * 3);
    this.vel.x += (wish.x * sp - this.vel.x) * kx;
    this.vel.z += (wish.z * sp - this.vel.z) * kx;
    this.stamina = Math.min(1, this.stamina + dt * 0.3);
    this.anim.move = moving ? 1 : 0;
    this.anim.speed = 0;
    this.anim.extend = 0;

    this.rippleTimer -= dt;
    if (moving && this.rippleTimer <= 0) {
      this.fx.ripple(this.pos.x, this.pos.z, 0.35, 0.8, 1.4);
      this.rippleTimer = sprint ? 0.22 : 0.35;
    }

    this.pos.addScaledVector(this.vel, dt);
    const res = this.collider.closest(this.pos, RADIUS);
    if (res && res.distance < RADIUS) {
      _n.subVectors(this.pos, res.point);
      const d = _n.length();
      if (d < 1e-5) this.collider.faceNormal(res.faceIndex, _n); else _n.divideScalar(d);
      this.pos.copy(res.point).addScaledVector(_n, RADIUS);
      const vn = this.vel.dot(_n);
      const shore = _n.y > 0.5 && res.point.y > WATER_Y - 0.14;
      const climb = _n.y <= 0.5 && _n.y > -0.2 && this.stamina > 0.2 && vn < 0 && moving;
      if (shore || climb) { this.attach(_n, 0); return; }
      if (vn < 0) this.vel.addScaledVector(_n, -vn);
    }
    if (this.pos.y > WATER_Y + 0.2) this.state = 'air';
  }

  jump(power) {
    const wish = this.wish;
    const hasInput = wish.lengthSq() > 0.01;
    const dir = _w.copy(hasInput ? wish : this.fwd);
    if (this.state === 'stick') {
      const n = this.normal;
      if (n.y >= GROUND_NY) {
        dir.addScaledVector(n, -dir.dot(n)).normalize();
        this.vel.copy(n).multiplyScalar(2.2 + 3.9 * power).addScaledVector(dir, (hasInput ? 1.0 : 0.4) + 3.4 * power);
      } else {
        this.vel.copy(n).multiplyScalar(2.0 + 2.2 * power)
          .addScaledVector(WORLD_UP, (1.5 + 3.0 * power) * (n.y > -0.3 ? 1 : 0.2))
          .addScaledVector(wish, 1.8 * power);
      }
    } else if (this.state === 'swim') {
      dir.y = 0; dir.normalize();
      this.vel.set(0, 2.6 + 2.6 * power, 0).addScaledVector(dir, 1.0 + 2.4 * power);
      this.fx.splash(this.pos.x, this.pos.z, 0.5 + power * 0.5);
    }
    this.leave(0.1);
    this.anim.extend = 1;
  }

  leave(noAttach) {
    this.state = 'air';
    this.noAttach = noAttach;
  }

  attach(n, impact) {
    this.state = 'stick';
    this.normal.copy(n);
    this.vel.set(0, 0, 0);
    this.anim.squash = Math.min(1, impact / 7);
    this.anim.extend = 0;
  }

  enterSwim(splash) {
    if (splash || this.state === 'air') this.fx.splash(this.pos.x, this.pos.z, Math.min(1.4, Math.abs(this.vel.y) / 5 + 0.3));
    this.state = 'swim';
    this.vel.y *= 0.3;
    this.normal.copy(WORLD_UP);
  }

  updateOrientation(dt) {
    const targetUp = this.state === 'stick' ? this.normal : WORLD_UP;
    this.up.lerp(targetUp, 1 - Math.exp(-dt * (this.state === 'stick' ? 14 : 4))).normalize();

    let face = null;
    if (this.state === 'air') {
      _v.set(this.vel.x, 0, this.vel.z);
      if (_v.lengthSq() > 0.1) face = _v.normalize();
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
