// 三人称カメラ：マウスで回転、障害物で寄る
import * as THREE from 'three';
import { heightAt, WATER_Y } from './world/terrain.js';

const _dir = new THREE.Vector3(), _goal = new THREE.Vector3();

export class CameraRig {
  constructor(camera, collider) {
    this.camera = camera;
    this.collider = collider;
    this.yaw = 0;
    this.pitch = 0.28;
    this.dist = 1.1;
    this.curDist = 1.1;
    this.target = new THREE.Vector3();
  }

  input(dx, dy, wheel) {
    this.yaw -= dx * 0.0024;
    this.pitch = THREE.MathUtils.clamp(this.pitch + dy * 0.0024, -0.9, 1.35);
    this.dist = THREE.MathUtils.clamp(this.dist * (1 + wheel * 0.001), 0.35, 5);
  }

  snap(frogPos) {
    this.target.copy(frogPos);
    this.update(1, frogPos, new THREE.Vector3(0, 1, 0));
  }

  update(dt, frogPos, frogUp) {
    _goal.copy(frogPos).addScaledVector(frogUp, 0.05).y += 0.05;
    this.target.lerp(_goal, 1 - Math.exp(-dt * 14));
    _dir.set(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch));

    let d = this.dist;
    const hit = this.collider.raycast(this.target, _dir, this.dist + 0.05);
    if (hit) d = Math.max(0.12, hit.distance - 0.06);
    this.curDist = d < this.curDist ? d : THREE.MathUtils.lerp(this.curDist, d, 1 - Math.exp(-dt * 4));

    const cam = this.camera;
    cam.position.copy(this.target).addScaledVector(_dir, this.curDist);
    const g = heightAt(cam.position.x, cam.position.z);
    cam.position.y = Math.max(cam.position.y, g + 0.05);
    if (g < WATER_Y) cam.position.y = Math.max(cam.position.y, WATER_Y + 0.04);
    cam.lookAt(this.target);
  }
}
