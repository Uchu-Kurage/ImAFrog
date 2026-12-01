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
  constructor(camera, sunDir, { scale = 0.5, samples = 40 } = {}) {
    super();
    this.camera = camera;
    this.sunDir = sunDir;
    this.scale = scale;
    this.intensity = 1;
    const opts = { type: THREE.HalfFloatType, depthBuffer: false };
    this.rtMask = new THREE.WebGLRenderTarget(1, 1, opts);
    this.rtBlur = new THREE.WebGLRenderTarget(1, 1, opts);
    this.sunUv = new THREE.Vector2();
    this.common = { uSun: { value: this.sunUv }, uAspect: { value: 1 }, uTexel: { value: new THREE.Vector2() } };

    // 光源マスク：元解像度の 4x4 点を平均して、木の縁をなめらかに（階段状にならない）
    this.maskQuad = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: { ...this.common, tColor: { value: null }, tDepth: { value: null } },
      vertexShader: quadVert,
      fragmentShader: `
        uniform sampler2D tColor; uniform sampler2D tDepth; uniform vec2 uSun; uniform float uAspect; uniform vec2 uTexel;
        varying vec2 vUv;
        void main() {
          vec3 acc = vec3(0.0);
          for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
            vec2 uv = vUv + (vec2(float(i), float(j)) - 1.5) * uTexel * 0.5;
            float sky = smoothstep(0.9999, 0.99999, texture2D(tDepth, uv).x);
            vec3 c = min(texture2D(tColor, uv).rgb, vec3(3.0));
            float lum = dot(c, vec3(0.3, 0.55, 0.15));
            acc += c * sky * smoothstep(0.9, 2.4, lum);
          }
          vec2 o = vUv - uSun; o.x *= uAspect;
          float fall = exp(-dot(o, o) * 9.0);
          gl_FragColor = vec4(acc / 16.0 * fall, 1.0);
        }`,
    }));

    // 太陽へ向かう放射状のぼかし。サンプルの起点を画素ごとにずらしてムラを消す（2回かけてなめらかに）
    this.blurQuad = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: { ...this.common, tMask: { value: null }, uLen: { value: 0.6 } },
      vertexShader: quadVert,
      fragmentShader: `
        uniform sampler2D tMask; uniform vec2 uSun; uniform float uLen;
        varying vec2 vUv;
        const int N = ${samples};
        float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
        void main() {
          vec2 delta = (vUv - uSun) * (uLen / float(N));
          vec2 c = vUv - delta * ign(gl_FragCoord.xy);
          float decay = 1.0, wsum = 0.0;
          vec3 sum = vec3(0.0);
          for (int i = 0; i < N; i++) {
            sum += texture2D(tMask, c).rgb * decay;
            wsum += decay;
            decay *= 0.945;
            c -= delta;
          }
          gl_FragColor = vec4(sum / wsum, 1.0);
        }`,
    }));

    // 合成：光が重なっても白く飛ばないよう、やわらかく頭打ちにする
    this.compQuad = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: { tColor: { value: null }, tRays: { value: null }, uIntensity: { value: 1 } },
      vertexShader: quadVert,
      fragmentShader: `
        uniform sampler2D tColor; uniform sampler2D tRays; uniform float uIntensity;
        varying vec2 vUv;
        void main() {
          vec4 c = texture2D(tColor, vUv);
          vec3 r = texture2D(tRays, vUv).rgb * uIntensity * 1.6;
          r = 1.0 - exp(-r);
          c.rgb += r * vec3(1.0, 0.86, 0.66) * 0.4;
          gl_FragColor = c;
        }`,
    }));
  }

  setSize(w, h) {
    const sw = Math.max(1, Math.round(w * this.scale)), sh = Math.max(1, Math.round(h * this.scale));
    this.rtMask.setSize(sw, sh);
    this.rtBlur.setSize(sw, sh);
    this.common.uAspect.value = w / h;
    this.common.uTexel.value.set(1 / sw, 1 / sh);
  }

  render(renderer, writeBuffer, readBuffer) {
    // 太陽のスクリーン位置と、カメラが太陽を向いている度合い
    const cam = this.camera;
    const p = new THREE.Vector3().copy(cam.position).addScaledVector(this.sunDir, 1000).project(cam);
    this.sunUv.set(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5);
    const fwd = cam.getWorldDirection(new THREE.Vector3());
    const facing = THREE.MathUtils.smoothstep(fwd.dot(this.sunDir), -0.1, 0.55);

    if (facing > 0.001 && this.intensity > 0) {
      this.maskQuad.material.uniforms.tColor.value = readBuffer.texture;
      this.maskQuad.material.uniforms.tDepth.value = readBuffer.depthTexture;
      renderer.setRenderTarget(this.rtMask);
      this.maskQuad.render(renderer);
      const bu = this.blurQuad.material.uniforms;
      bu.tMask.value = this.rtMask.texture; bu.uLen.value = 0.45;
      renderer.setRenderTarget(this.rtBlur);
      this.blurQuad.render(renderer);
      bu.tMask.value = this.rtBlur.texture; bu.uLen.value = 0.12;
      renderer.setRenderTarget(this.rtMask);
      this.blurQuad.render(renderer);
    }
    const cu = this.compQuad.material.uniforms;
    cu.tColor.value = readBuffer.texture;
    cu.tRays.value = this.rtMask.texture;
    cu.uIntensity.value = this.intensity * facing;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.compQuad.render(renderer);
  }
}
