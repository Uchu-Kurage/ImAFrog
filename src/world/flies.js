// 水辺を飛び回る小さな虫（舌で捕まえられる）
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../noise.js';
import { heightAt, pondDistance, grassDensityAt, WATER_Y, getActiveMap } from './terrain.js';

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _e = new THREE.Euler();

export class Flies {
  constructor(scene, { count = 40 } = {}) {
    this.rnd = mulberry32(404);
    this.t = 0;
    this.flies = [];
    for (let i = 0; i < count; i++) {
      const f = { anchor: new THREE.Vector3(), pos: new THREE.Vector3(), prev: new THREE.Vector3(), alive: true, respawn: 0, ph: this.rnd() * 100, sp: 0.6 + this.rnd() * 0.8 };
      this.place(f);
      this.flies.push(f);
    }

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
      map: new THREE.CanvasTexture(dot), color: 0xfff2c0, size: 0.035, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    for (const o of [this.bodies, this.wings, this.glow]) { o.frustumCulled = false; scene.add(o); }
    this.bodies.castShadow = true;
    this.glow.layers.set(1);
    this.wings.layers.set(1);
  }

  // 岸辺や草むら、水面の上にすみかを決める
  place(f) {
    const rnd = this.rnd;
    for (let tries = 0; tries < 200; tries++) {
      const small = getActiveMap() === 'pond';
      const a = rnd() * Math.PI * 2, r = small ? 0.3 + rnd() * 5 : 2 + rnd() * 16;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const pd = pondDistance(x, z);
      const h = heightAt(x, z);
      const ok = small
        ? (pd > 1.6 && pd < 2.8) || (h < WATER_Y - 0.1 && rnd() < 0.5)
        : (pd > 8.5 && pd < 16) || (h < WATER_Y - 0.2 && rnd() < 0.5) || grassDensityAt(x, z) > 0.5;
      if (!ok) continue;
      f.anchor.set(x, Math.max(h, WATER_Y) + (small ? 0.04 + rnd() * 0.25 : 0.12 + rnd() * 0.45), z);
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

  update(dt, scare = null) {
    this.t += dt;
    const t = this.t;
    const gp = this.glow.geometry.attributes.position;
    this.flies.forEach((f, i) => {
      if (!f.alive) {
        if (t > f.respawn) { this.place(f); f.alive = true; }
        _m.makeScale(0, 0, 0);
        this.bodies.setMatrixAt(i, _m);
        this.wings.setMatrixAt(i, _m);
        gp.setXYZ(i, 0, -999, 0);
        return;
      }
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
    this.wings.instanceMatrix.needsUpdate = true;
    gp.needsUpdate = true;
  }
}
