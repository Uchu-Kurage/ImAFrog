// 光の粒（花粉）、波紋、水しぶき
import * as THREE from 'three';
import { mulberry32 } from '../noise.js';
import { globalUniforms } from '../shared.js';
import { WATER_Y } from './terrain.js';

export function createPollen(count = 1200, box = 18) {
  const rnd = mulberry32(31);
  const pos = new Float32Array(count * 3), rand = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = (rnd() - 0.5) * box;
    pos[i * 3 + 1] = (rnd() - 0.5) * box;
    pos[i * 3 + 2] = (rnd() - 0.5) * box;
    for (let k = 0; k < 4; k++) rand[i * 4 + k] = rnd();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aRand', new THREE.BufferAttribute(rand, 4));
  const uniforms = {
    uTime: globalUniforms.uTime,
    uCenter: { value: new THREE.Vector3() },
    uScale: { value: 1 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      uniform float uTime; uniform vec3 uCenter; uniform float uScale;
      attribute vec4 aRand;
      varying float vAlpha;
      const float BOX = ${box.toFixed(1)};
      void main() {
        vec3 p = position + vec3(
          sin(uTime * 0.3 + aRand.x * 6.28) * 0.7,
          sin(uTime * 0.21 + aRand.y * 6.28) * 0.4 + uTime * 0.04 * (aRand.z - 0.3),
          cos(uTime * 0.26 + aRand.z * 6.28) * 0.7);
        p = mod(p - uCenter + BOX * 0.5, BOX) - BOX * 0.5 + uCenter;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float d = -mv.z;
        gl_PointSize = uScale * (1.2 + aRand.w * 2.2) * (5.0 / max(d, 0.1));
        vAlpha = (0.35 + 0.65 * sin(uTime * 1.7 + aRand.x * 30.0) * sin(uTime * 1.7 + aRand.x * 30.0))
          * smoothstep(0.15, 0.8, d)
          * (1.0 - smoothstep(BOX * 0.25, BOX * 0.5, length(p - uCenter)));
      }`,
    fragmentShader: `
      varying float vAlpha;
      void main() {
        float r = length(gl_PointCoord - 0.5);
        float a = smoothstep(0.5, 0.0, r) * vAlpha;
        gl_FragColor = vec4(vec3(1.0, 0.86, 0.6) * 1.6, a);
      }`,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.layers.set(1);
  return {
    object: points,
    update(center, pixelScale) {
      uniforms.uCenter.value.copy(center);
      uniforms.uScale.value = pixelScale;
    },
  };
}

export class WaterFx {
  constructor(scene) {
    this.ripples = [];
    // 明暗の帯が外へ広がる同心円の波紋（光の映り込みの揺れを表現）
    const geo = new THREE.PlaneGeometry(2, 2);
    geo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 40; i++) {
      const mat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false,
        uniforms: { uLife: { value: 1 }, uStrength: { value: 1 } },
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: `
          uniform float uLife; uniform float uStrength; varying vec2 vUv;
          void main() {
            float r = length(vUv);
            float front = uLife;
            float x = (front - r) * 26.0;
            float band = sin(x) * exp(-x * x * 0.012) * step(0.0, x + 3.0);
            // 明るい帯はまわりの光の映り込み程度に（真っ白な輪が浮いて見えないように）
            float a = abs(band) * (1.0 - uLife) * (1.0 - smoothstep(0.85, 1.0, r)) * (band > 0.0 ? 0.26 : 0.34) * uStrength;
            gl_FragColor = vec4(band > 0.0 ? vec3(0.62, 0.6, 0.52) : vec3(0.02), a);
          }`,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      mesh.layers.set(1);
      scene.add(mesh);
      this.ripples.push({ mesh, life: 1, dur: 1, size: 1, strength: 1 });
    }
    this.next = 0;

    const N = 300;
    this.drops = new Float32Array(N * 3);
    this.vel = new Float32Array(N * 3);
    this.alive = new Float32Array(N);
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(this.drops, 3));
    this.dropGeo = dg;
    this.dropPoints = new THREE.Points(dg, new THREE.PointsMaterial({
      color: 0xe8f2ff, size: 0.018, transparent: true, opacity: 0.85, depthWrite: false,
    }));
    this.dropPoints.frustumCulled = false;
    this.dropPoints.layers.set(1);
    scene.add(this.dropPoints);
    for (let i = 0; i < N; i++) this.drops[i * 3 + 1] = -999;
    this.rnd = mulberry32(8);
  }

  ripple(x, z, size = 1, strength = 1, dur = 1.6) {
    const r = this.ripples[this.next];
    this.next = (this.next + 1) % this.ripples.length;
    r.mesh.position.set(x, WATER_Y + 0.004, z);
    r.life = 0; r.dur = dur; r.size = size; r.strength = strength;
    r.mesh.visible = true;
  }

  splash(x, z, power = 1) {
    this.ripple(x, z, 0.3 * power + 0.12, 1, 2.2);
    setTimeout(() => this.ripple(x, z, 0.22 * power + 0.09, 0.6, 1.8), 180);
    const n = Math.floor(30 + 50 * power);
    const rnd = this.rnd;
    for (let k = 0, i = 0; k < n && i < this.alive.length; i++) {
      if (this.alive[i] > 0) continue;
      const a = rnd() * Math.PI * 2, sp = (0.1 + rnd() * 0.42) * power;
      this.drops[i * 3] = x + Math.cos(a) * 0.05;
      this.drops[i * 3 + 1] = WATER_Y + 0.02;
      this.drops[i * 3 + 2] = z + Math.sin(a) * 0.05;
      this.vel[i * 3] = Math.cos(a) * sp;
      this.vel[i * 3 + 1] = (0.42 + rnd() * 0.77) * power;
      this.vel[i * 3 + 2] = Math.sin(a) * sp;
      this.alive[i] = 1;
      k++;
    }
  }

  // 葉先から落ちる雫（水面に落ちたら波紋）
  drip(p) {
    for (let i = 0; i < this.alive.length; i++) {
      if (this.alive[i] > 0) continue;
      this.drops[i * 3] = p.x; this.drops[i * 3 + 1] = p.y; this.drops[i * 3 + 2] = p.z;
      this.vel[i * 3] = this.vel[i * 3 + 1] = this.vel[i * 3 + 2] = 0;
      this.alive[i] = 2;
      return;
    }
  }

  update(dt) {
    for (const r of this.ripples) {
      if (r.life >= 1) continue;
      r.life = Math.min(1, r.life + dt / r.dur);
      const s = r.size;
      r.mesh.scale.set(s, 1, s);
      r.mesh.material.uniforms.uLife.value = r.life;
      r.mesh.material.uniforms.uStrength.value = r.strength;
      if (r.life >= 1) r.mesh.visible = false;
    }
    for (let i = 0; i < this.alive.length; i++) {
      if (this.alive[i] <= 0) continue;
      this.vel[i * 3 + 1] -= 9.8 * dt;
      this.drops[i * 3] += this.vel[i * 3] * dt;
      this.drops[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.drops[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      if (this.drops[i * 3 + 1] < WATER_Y) {
        if (this.alive[i] === 2) this.ripple(this.drops[i * 3], this.drops[i * 3 + 2], 0.55, 1.2, 2.6);
        this.alive[i] = 0; this.drops[i * 3 + 1] = -999;
      }
    }
    this.dropGeo.attributes.position.needsUpdate = true;
  }
}
