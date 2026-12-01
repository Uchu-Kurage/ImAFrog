// 三人称カメラ：マウスで回転、障害物で寄る
import * as THREE from 'three';
import { heightAt, WATER_Y } from './world/terrain.js';

const _dir = new THREE.Vector3(), _goal = new THREE.Vector3(), _upT = new THREE.Vector3();

export class CameraRig {
  constructor(camera, collider) {
    this.camera = camera;
    this.collider = collider;
    this.yaw = 0;
    this.pitch = 0.28;
    this.dist = 0.42;
    this.curDist = 0.42;
    this.target = new THREE.Vector3();
    this.smoothUp = new THREE.Vector3(0, 1, 0);
  }

  input(dx, dy, wheel) {
    this.yaw -= dx * 0.0024;
    this.pitch = THREE.MathUtils.clamp(this.pitch + dy * 0.0024, -0.9, 1.35);
    this.dist = THREE.MathUtils.clamp(this.dist * (1 + wheel * 0.001), 0.1, 1.8);
  }

  snap(frogPos) {
    this.target.copy(frogPos);
    this.update(1, frogPos, new THREE.Vector3(0, 1, 0));
  }

  update(dt, frogPos, frogUp) {
    _goal.copy(frogPos).addScaledVector(frogUp, 0.012).y += 0.012;
    // 水平はすばやく、上下はゆっくり追う（跳ねても画面が揺れない）
    const kh = 1 - Math.exp(-dt * 14), kv = 1 - Math.exp(-dt * 5);
    this.target.x += (_goal.x - this.target.x) * kh;
    this.target.z += (_goal.z - this.target.z) * kh;
    this.target.y += (_goal.y - this.target.y) * kv;
    _dir.set(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch));

    let d = this.dist;
    const hit = this.collider.raycast(this.target, _dir, this.dist + 0.02);
    if (hit) d = Math.max(0.04, hit.distance - 0.015);
    this.curDist = d < this.curDist ? d : THREE.MathUtils.lerp(this.curDist, d, 1 - Math.exp(-dt * 4));

    const cam = this.camera;
    cam.position.copy(this.target).addScaledVector(_dir, this.curDist);
    const g = heightAt(cam.position.x, cam.position.z);
    cam.position.y = Math.max(cam.position.y, g + 0.015);
    if (g < WATER_Y) cam.position.y = Math.max(cam.position.y, WATER_Y + 0.012);
    // カメラの上方向をカエルの上方向へ半分だけ追随させ、壁・天井での天地のずれを和らげる
    _upT.set(0, 1, 0).lerp(frogUp, 0.5).normalize();
    this.smoothUp.lerp(_upT, 1 - Math.exp(-dt * 6)).normalize();
    cam.up.copy(this.smoothUp);
    cam.lookAt(this.target);
  }
}
