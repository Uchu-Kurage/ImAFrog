// 光と大気：太陽方向が金色に光る霧と、木漏れ日の光の筋（ゴッドレイ）
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const v3 = (v) => `vec3(${v.x.toFixed(4)}, ${v.y.toFixed(4)}, ${v.z.toFixed(4)})`;

// 全マテリアル共通の霧を差し替える（マテリアル生成・コンパイル前に呼ぶ）
export function patchFog(sunDir, { gildColor = [1.0, 0.74, 0.42], gildAmt = 0.85, addColor = [1.0, 0.8, 0.55], addAmt = 2.0 } = {}) {
  const gc = gildColor.map((n) => n.toFixed(3)).join(', ');
  const ac = addColor.map((n) => n.toFixed(3)).join(', ');
  const C = THREE.ShaderChunk;
  C.fog_pars_vertex = `
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vFogDir;
#endif`;
  C.fog_vertex = `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  vFogDir = (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz;
#endif`;
  C.fog_pars_fragment = `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec3 vFogDir;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
#endif`;
  C.fog_fragment = `
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  vec3 fogDirN = normalize( vFogDir );
  float sunAmt = max( dot( fogDirN, ${v3(sunDir)} ), 0.0 );
  vec3 fogCol = mix( fogColor, vec3( ${gc} ) * 1.9, pow( sunAmt, 5.0 ) * ${gildAmt.toFixed(3)} );
  fogCol += vec3( ${ac} ) * pow( sunAmt, 40.0 ) * ${addAmt.toFixed(3)};
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogCol, fogFactor );
#endif`;
}

const quadVert = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

// 空が見えている所だけを光源として、太陽に向かって放射状にぼかす
export class GodRaysPass extends Pass {
  constructor(camera, sunDir, { scale = 0.5, samples = 56 } = {}) {
    super();
    this.camera = camera;
    this.sunDir = sunDir;
    this.scale = scale;
    this.intensity = 1;
    const opts = { type: THREE.HalfFloatType, depthBuffer: false };
    this.rtMask = new THREE.WebGLRenderTarget(1, 1, opts);
    this.rtBlur = new THREE.WebGLRenderTarget(1, 1, opts);
    this.sunUv = new THREE.Vector2();
    this.common = { uSun: { value: this.sunUv }, uAspect: { value: 1 } };

    this.maskQuad = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: { ...this.common, tColor: { value: null }, tDepth: { value: null } },
      vertexShader: quadVert,
      fragmentShader: `
        uniform sampler2D tColor; uniform sampler2D tDepth; uniform vec2 uSun; uniform float uAspect;
        varying vec2 vUv;
        void main() {
          float d = texture2D(tDepth, vUv).x;
          float sky = step(0.99999, d);
          vec3 c = min(texture2D(tColor, vUv).rgb, vec3(6.0));
          vec2 o = vUv - uSun; o.x *= uAspect;
          float fall = smoothstep(0.75, 0.0, length(o));
          float lum = dot(c, vec3(0.3, 0.55, 0.15));
          gl_FragColor = vec4(c * sky * fall * smoothstep(0.4, 2.0, lum), 1.0);
        }`,
    }));

    this.blurQuad = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: { ...this.common, tMask: { value: null } },
      vertexShader: quadVert,
      fragmentShader: `
        uniform sampler2D tMask; uniform vec2 uSun;
        varying vec2 vUv;
        const int N = ${samples};
        void main() {
          vec2 delta = (vUv - uSun) * (0.92 / float(N));
          vec2 c = vUv;
          float decay = 1.0;
          vec3 sum = vec3(0.0);
          for (int i = 0; i < N; i++) {
            sum += texture2D(tMask, c).rgb * decay;
            decay *= 0.965;
            c -= delta;
          }
          gl_FragColor = vec4(sum / float(N) * 3.2, 1.0);
        }`,
    }));

    this.compQuad = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: { tColor: { value: null }, tRays: { value: null }, uIntensity: { value: 1 } },
      vertexShader: quadVert,
      fragmentShader: `
        uniform sampler2D tColor; uniform sampler2D tRays; uniform float uIntensity;
        varying vec2 vUv;
        void main() {
          vec4 c = texture2D(tColor, vUv);
          c.rgb += texture2D(tRays, vUv).rgb * vec3(1.0, 0.82, 0.58) * uIntensity;
          gl_FragColor = c;
        }`,
    }));
  }

  setSize(w, h) {
    const sw = Math.max(1, Math.round(w * this.scale)), sh = Math.max(1, Math.round(h * this.scale));
    this.rtMask.setSize(sw, sh);
    this.rtBlur.setSize(sw, sh);
    this.common.uAspect.value = w / h;
  }

  render(renderer, writeBuffer, readBuffer) {
    // 太陽のスクリーン位置と、カメラが太陽を向いている度合い
    const cam = this.camera;
    const p = new THREE.Vector3().copy(cam.position).addScaledVector(this.sunDir, 1000).project(cam);
    this.sunUv.set(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5);
    const fwd = cam.getWorldDirection(new THREE.Vector3());
    const facing = THREE.MathUtils.smoothstep(fwd.dot(this.sunDir), -0.1, 0.55);

    if (facing > 0.001) {
      this.maskQuad.material.uniforms.tColor.value = readBuffer.texture;
      this.maskQuad.material.uniforms.tDepth.value = readBuffer.depthTexture;
      renderer.setRenderTarget(this.rtMask);
      this.maskQuad.render(renderer);
      this.blurQuad.material.uniforms.tMask.value = this.rtMask.texture;
      renderer.setRenderTarget(this.rtBlur);
      this.blurQuad.render(renderer);
    }
    const cu = this.compQuad.material.uniforms;
    cu.tColor.value = readBuffer.texture;
    cu.tRays.value = this.rtBlur.texture;
    cu.uIntensity.value = this.intensity * facing;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.compQuad.render(renderer);
  }
}
