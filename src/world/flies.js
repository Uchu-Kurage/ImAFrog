// 水辺を飛び回る小さな虫と、草原の草むらにひそむバッタ（どちらも舌で捕まえられる）
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../noise.js';
import { heightAt, pondDistance, grassDensityAt, WATER_Y, getActiveMap, SIDEWALK_Y } from './terrain.js';
import { VM } from './busstop.js';

const _c = new THREE.Color();
// 虫が集まる灯りの位置（夜の街）
let flySpots = [];
export function setFlySpots(list) { flySpots = list; }
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _e = new THREE.Euler();

export class Flies {
  constructor(scene, { count = 40, hoppers = 0 } = {}) {
    this.rnd = mulberry32(404);
    this.t = 0;
    this.flies = [];
    this.onFlee = null;
    this.scarePrev = new THREE.Vector3();
    this.scareSpeed = 0;
    const total = count + hoppers;
    for (let i = 0; i < total; i++) {
      const f = { anchor: new THREE.Vector3(), pos: new THREE.Vector3(), prev: new THREE.Vector3(), alive: true, respawn: 0, ph: this.rnd() * 100, sp: 0.6 + this.rnd() * 0.8 };
      if (i >= count) Object.assign(f, { kind: 'hopper', vel: new THREE.Vector3(), air: false, idle: 2 + this.rnd() * 6, yaw: this.rnd() * 6.28 });
      this.place(f);
      this.flies.push(f);
    }
    count = total;
    // バッタ：細長い胴、低い頭、太く折れた後ろ脚と細い触角。くすんだ草色に、背は少し褐色
    const hb = new THREE.SphereGeometry(1, 10, 6).scale(0.0026, 0.003, 0.0095);
    const head = new THREE.SphereGeometry(1, 8, 5).scale(0.0024, 0.0028, 0.0032).translate(0, -0.0004, 0.0092);
    const parts = [hb, head];
    for (const sx of [-1, 1]) {
      // 後ろ脚：太ももは胴の横に沿って斜め上へ、すねは折り返して下へ
      parts.push(new THREE.CylinderGeometry(0.0008, 0.0014, 0.0095, 5).rotateX(Math.PI / 2 - 0.35).translate(sx * 0.0029, 0.0018, -0.004));
      parts.push(new THREE.CylinderGeometry(0.0004, 0.0005, 0.009, 4).rotateX(Math.PI / 2 + 0.55).translate(sx * 0.0032, -0.0006, -0.0055));
      // 前脚と中脚（短く細い）
      for (const z of [0.005, 0.0015]) parts.push(new THREE.CylinderGeometry(0.00025, 0.00025, 0.004, 3).rotateZ(sx * 0.9).translate(sx * 0.0028, -0.0022, z));
      // 触角
      parts.push(new THREE.CylinderGeometry(0.00012, 0.00015, 0.008, 3).rotateX(Math.PI / 2 - 0.5).rotateY(sx * 0.25).translate(sx * 0.001, 0.0022, 0.0145));
    }
    const hg = mergeGeometries(parts.map((g) => g.toNonIndexed ? (g.index ? g.toNonIndexed() : g) : g));
    // 背中側を褐色に（頂点色）
    const hp = hg.attributes.position, hc = new Float32Array(hp.count * 3);
    for (let k = 0; k < hp.count; k++) {
      const top = THREE.MathUtils.smoothstep(hp.getY(k), 0.0012, 0.003);
      _c.setRGB(0.44 + 0.1 * top, 0.5 - 0.08 * top, 0.2 - 0.04 * top, THREE.SRGBColorSpace); // 色は sRGB で指定して線形へ
      hc[k * 3] = _c.r; hc[k * 3 + 1] = _c.g; hc[k * 3 + 2] = _c.b;
    }
    hg.setAttribute('color', new THREE.BufferAttribute(hc, 3));
    this.hopperMesh = new THREE.InstancedMesh(hg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, envMapIntensity: 0.3 }), count);
    this.hopperMesh.castShadow = true;
    this.hopperMesh.frustumCulled = false;
    scene.add(this.hopperMesh);

    // 胴体
    const body = new THREE.SphereGeometry(1, 8, 6);
    body.scale(0.0045, 0.004, 0.008);
    this.bodies = new THREE.InstancedMesh(body, new THREE.MeshStandardMaterial({ color: 0x1d1b17, roughness: 0.35, metalness: 0.3 }), count);
    // 羽（2枚）
    const w1 = new THREE.PlaneGeometry(0.011, 0.005).translate(0.006, 0, -0.001);
    const w2 = w1.clone().scale(-1, 1, 1);
    const wings = mergeGeometries([w1, w2]).rotateX(-Math.PI / 2);
    this.wings = new THREE.InstancedMesh(wings, new THREE.MeshBasicMaterial({
      color: 0xdfe8f0, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false,
    }), count);
    // 見つけやすいよう、ごく淡い光の粒
    const glowGeo = new THREE.BufferGeometry();
    glowGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    // 光の粒は丸くぼかす（そのままだと四角く見える）
    const dot = document.createElement('canvas');
    dot.width = dot.height = 32;
    const dg = dot.getContext('2d');
    const grad = dg.createRadialGradient(16, 16, 0, 16, 16, 16);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    dg.fillStyle = grad;
    dg.fillRect(0, 0, 32, 32);
    this.glow = new THREE.Points(glowGeo, new THREE.PointsMaterial({
      map: new THREE.CanvasTexture(dot), color: 0xfff2c0, size: 0.035, transparent: true, opacity: getActiveMap() !== 'pond' ? 0.12 : 0.35, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    for (const o of [this.bodies, this.wings, this.glow]) { o.frustumCulled = false; scene.add(o); }
    this.bodies.castShadow = true;
    this.glow.layers.set(1);
    this.wings.layers.set(1);
  }

  // 岸辺や草むら、水面の上にすみかを決める
  place(f) {
    const rnd = this.rnd;
    if (getActiveMap() === 'city' && flySpots.length) {
      // 夜の街：ちょうちんや自販機の灯りに集まる蛾
      const L = flySpots[Math.floor(rnd() * flySpots.length)];
      f.anchor.set(L.x + (rnd() - 0.5) * 0.7, L.y + (rnd() - 0.5) * 0.6, L.z + (rnd() - 0.5) * 0.5);
      f.pos.copy(f.anchor); f.prev.copy(f.anchor);
      return;
    }
    if (getActiveMap() === 'busstop') {
      // バス停：半分は自動販売機の灯りのまわりに集まり、残りは歩道のうしろの草むら
      if (rnd() < 0.55) f.anchor.set(VM.x + (rnd() - 0.5) * 0.9, SIDEWALK_Y + 0.7 + rnd() * 1.1, VM.z - VM.d / 2 - 0.08 - rnd() * 0.3);
      else { const x = -3.3 + rnd() * 6.6, z = 1.0 + rnd() * 1.7; f.anchor.set(x, heightAt(x, z) + 0.05 + rnd() * 0.25, z); }
      f.pos.copy(f.anchor);
      f.prev.copy(f.anchor);
      return;
    }
    for (let tries = 0; tries < 200; tries++) {
      const small = getActiveMap() === 'pond';
      const a = rnd() * Math.PI * 2, r = small ? 0.3 + rnd() * 5 : 0.4 + rnd() * 2.5; // 草原は歩ける範囲（半径約3m）の中に
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const pd = pondDistance(x, z);
      const h = heightAt(x, z);
      const ok = small
        ? (pd > 1.6 && pd < 2.8) || (h < WATER_Y - 0.1 && rnd() < 0.5)
        : (pd > 8.5 && pd < 16) || (h < WATER_Y - 0.2 && rnd() < 0.5) || grassDensityAt(x, z) > 0.5;
      if (!ok) continue;
      f.anchor.set(x, Math.max(h, WATER_Y) + (f.kind === 'hopper' ? 0.012 : small ? 0.04 + rnd() * 0.25 : 0.05 + rnd() * 0.25), z);
      f.pos.copy(f.anchor);
      f.prev.copy(f.anchor);
      return;
    }
  }

  // 位置 p から maxDist 以内で、dir の前方にいる一番近い虫
  nearest(p, maxDist, dir = null, minDot = -1) {
    let best = -1, bd = maxDist;
    const v = new THREE.Vector3();
    this.flies.forEach((f, i) => {
      if (!f.alive) return;
      v.subVectors(f.pos, p);
      const d = v.length();
      if (d > bd) return;
      if (dir && v.dot(dir) / (d || 1) < minDot) return;
      bd = d; best = i;
    });
    return best;
  }

  catch(i) {
    const f = this.flies[i];
    f.alive = false;
    f.respawn = this.t + 10 + this.rnd() * 10;
  }

  // バッタ：じっとしていて、ときどき跳ぶ。カエルが勢いよく近づくと遠くへ跳んで逃げる（そっと近づけば気づかれにくい）
  updateHopper(f, i, dt, scare) {
    if (f.air) {
      f.vel.y -= 9.8 * dt;
      f.pos.addScaledVector(f.vel, dt);
      const g = heightAt(f.pos.x, f.pos.z) + 0.012;
      if (f.pos.y <= g && f.vel.y < 0) { f.pos.y = g; f.air = false; f.anchor.copy(f.pos); f.idle = 3 + this.rnd() * 7; }
    } else {
      f.idle -= dt;
      let flee = 0;
      if (scare) {
        const d = Math.hypot(f.pos.x - scare.x, f.pos.z - scare.z);
        if (d < (this.scareSpeed > 0.25 ? 0.3 : 0.07)) flee = 1;
      }
      if (flee || f.idle < 0) {
        let a = flee ? Math.atan2(f.pos.x - scare.x, f.pos.z - scare.z) + (this.rnd() - 0.5) * 1.2 : this.rnd() * 6.28;
        // 歩ける範囲の外へは跳ばない（端では内側へ向きを変える）
        const r = Math.hypot(f.pos.x, f.pos.z);
        if (r > 2.2 && Math.sin(a) * f.pos.x + Math.cos(a) * f.pos.z > 0) a = Math.atan2(-f.pos.x, -f.pos.z) + (this.rnd() - 0.5);
        const hs = flee ? 1.0 + this.rnd() * 0.6 : 0.4 + this.rnd() * 0.3;
        f.vel.set(Math.sin(a) * hs, flee ? 1.5 + this.rnd() * 0.5 : 0.9, Math.cos(a) * hs);
        f.yaw = a;
        f.air = true;
        if (flee && this.onFlee) this.onFlee(f);
      }
    }
    const pitch = f.air ? -Math.atan2(f.vel.y, Math.hypot(f.vel.x, f.vel.z)) * 0.6 : 0;
    _q.setFromEuler(_e.set(pitch, f.yaw, 0, 'YXZ'));
    this.hopperMesh.setMatrixAt(i, _m.compose(f.pos, _q, _s.set(1, 1, 1)));
  }

  update(dt, scare = null) {
    this.t += dt;
    const t = this.t;
    if (scare) {
      // カエルの移動の速さ（バッタが気づくかどうか）
      const v = Math.hypot(scare.x - this.scarePrev.x, scare.z - this.scarePrev.z) / Math.max(dt, 1e-3);
      this.scareSpeed += (Math.min(v, 3) - this.scareSpeed) * Math.min(1, dt * 6);
      this.scarePrev.copy(scare);
    }
    const gp = this.glow.geometry.attributes.position;
    this.flies.forEach((f, i) => {
      if (!f.alive) {
        if (t > f.respawn) { this.place(f); f.alive = true; }
        _m.makeScale(0, 0, 0);
        this.bodies.setMatrixAt(i, _m);
        this.wings.setMatrixAt(i, _m);
        this.hopperMesh.setMatrixAt(i, _m);
        gp.setXYZ(i, 0, -999, 0);
        return;
      }
      if (f.kind === 'hopper') {
        this.updateHopper(f, i, dt, scare);
        _m.makeScale(0, 0, 0);
        this.bodies.setMatrixAt(i, _m);
        this.wings.setMatrixAt(i, _m);
        gp.setXYZ(i, f.pos.x, f.pos.y + 0.01, f.pos.z);
        return;
      }
      this.hopperMesh.setMatrixAt(i, _m.makeScale(0, 0, 0));
      // すみかの周りをふらふら、ときどき素早く移動
      const p = f.ph, sp = f.sp;
      f.prev.copy(f.pos);
      f.pos.set(
        f.anchor.x + Math.sin(t * 0.7 * sp + p) * 0.35 + Math.sin(t * 2.3 * sp + p * 2) * 0.08,
        f.anchor.y + Math.sin(t * 1.1 * sp + p * 3) * 0.08 + Math.sin(t * 5 + p) * 0.01,
        f.anchor.z + Math.cos(t * 0.6 * sp + p * 1.7) * 0.35 + Math.cos(t * 2.9 * sp + p) * 0.08,
      );
      // カエルが近づきすぎると、すみかを少しずらして逃げる
      if (scare && f.pos.distanceToSquared(scare) < 0.04) {
        f.anchor.addScaledVector(f.pos.clone().sub(scare).setY(0).normalize(), 0.4);
      }
      const dx = f.pos.x - f.prev.x, dz = f.pos.z - f.prev.z;
      _q.setFromEuler(_e.set(0, Math.atan2(dx, dz), 0));
      this.bodies.setMatrixAt(i, _m.compose(f.pos, _q, _s.set(1, 1, 1)));
      const flap = 0.4 + 0.6 * Math.abs(Math.sin(t * 90 + i));
      this.wings.setMatrixAt(i, _m.compose(f.pos, _q, _s.set(1, 1, flap)));
      gp.setXYZ(i, f.pos.x, f.pos.y, f.pos.z);
    });
    this.bodies.instanceMatrix.needsUpdate = true;
    this.hopperMesh.instanceMatrix.needsUpdate = true;
    this.wings.instanceMatrix.needsUpdate = true;
    gp.needsUpdate = true;
  }
}
