// プレイヤーの周囲に追従する高密度の草（GPUで配置・風・カエルによるしなり）
import * as THREE from 'three';
import { mulberry32 } from '../noise.js';
import { globalUniforms, patchMaterial } from '../shared.js';
import { TERRAIN_SIZE, TERRAIN_SEG } from './terrain.js';

// tall: 草原用の背の高い草（30〜80cm、強い風で波打つ）
export function createGrass(heightTex, { count = 160000, patch = 18, tall = false } = {}) {
  // 1本の葉：先細りの帯（4分割）
  const segs = 4;
  const pos = [], uv = [], nrm = [], idx = [];
  for (let i = 0; i < segs; i++) {
    const t = i / segs;
    const w = 0.5 * (1 - Math.pow(t, 1.3));
    pos.push(-w, t, 0, w, t, 0);
    uv.push(0, t, 1, t);
    nrm.push(0, 0, 1, 0, 0, 1);
  }
  pos.push(0, 1, 0); uv.push(0.5, 1); nrm.push(0, 0, 1);
  for (let i = 0; i < segs - 1; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const a = (segs - 1) * 2;
  idx.push(a, a + 1, a + 2);

  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setIndex(idx);

  const rnd = mulberry32(77);
  const offsets = new Float32Array(count * 2);
  const params = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    offsets[i * 2] = rnd() * patch;
    offsets[i * 2 + 1] = rnd() * patch;
    params[i * 4] = rnd() * Math.PI * 2;                    // 向き
    params[i * 4 + 1] = tall ? 0.14 + Math.pow(rnd(), 1.4) * 0.32 : 0.08 + Math.pow(rnd(), 1.5) * 0.26;  // 高さ
    params[i * 4 + 2] = tall ? 0.004 + rnd() * 0.006 : 0.008 + rnd() * 0.01;                         // 幅
    params[i * 4 + 3] = rnd();                               // 個体差
  }
  geo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 2));
  geo.setAttribute('aParams', new THREE.InstancedBufferAttribute(params, 4));
  geo.instanceCount = count;

  const uniforms = {
    uHeight: { value: heightTex },
    uCenter: { value: new THREE.Vector2() },
    uFrog: { value: new THREE.Vector3(0, -100, 0) },
  };

  const mat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: tall ? 1 : 0.85, metalness: 0, envMapIntensity: tall ? 0.12 : 0.45 });
  patchMaterial(mat, tall ? 'grass-tall' : 'grass', (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.uniforms.uTime = globalUniforms.uTime;
    shader.uniforms.uSunDir = globalUniforms.uSunDir;
    shader.vertexShader = `
      uniform sampler2D uHeight; uniform vec2 uCenter; uniform vec3 uFrog; uniform float uTime;
      attribute vec2 aOffset; attribute vec4 aParams;
      varying vec3 vGrassCol; varying float vT; varying vec3 vViewW;
    ` + shader.vertexShader
      .replace('#include <beginnormal_vertex>', `
        const float PATCH = ${patch.toFixed(2)};
        vec2 rel = mod(aOffset - uCenter + 0.5 * PATCH, PATCH) - 0.5 * PATCH;
        vec2 wxz = uCenter + rel;
        vec2 huv = ((wxz + ${(TERRAIN_SIZE / 2).toFixed(1)}) / ${TERRAIN_SIZE.toFixed(1)} * ${TERRAIN_SEG.toFixed(1)} + 0.5) / ${(TERRAIN_SEG + 1).toFixed(1)};
        vec4 hm = texture2D(uHeight, huv);
        float fade = 1.0 - smoothstep(PATCH * 0.28, PATCH * 0.48, length(rel));
        float hgt = aParams.y * hm.g * fade * (0.7 + 0.5 * hm.g);
        float t = position.y;
        vec2 bdir = vec2(cos(aParams.x), sin(aParams.x));

        float gust = sin(uTime * 0.55 + wxz.x * 0.05 + wxz.y * 0.03) * 0.5 + 0.5;
        float w = sin(uTime * 2.1 + wxz.x * 0.9 + wxz.y * 0.6 + aParams.w * 3.0) * 0.6 + sin(uTime * 3.7 + wxz.x * 2.3) * 0.25;
        vec2 wind = vec2(0.94, 0.33) * (0.15 + gust * 0.45 + w * 0.22 * (0.4 + gust));
        ${tall ? `// 草原：風下へ寝かせ、波が草の上を渡っていく
        float wave = sin(uTime * 1.3 - dot(wxz, vec2(0.94, 0.33)) * 0.9) * 0.5 + 0.5;
        wind = vec2(0.94, 0.33) * (0.35 + wave * 0.75 + w * 0.2);` : ''}
        vec2 lean = bdir * (aParams.w - 0.5) * 0.7;

        vec3 tf = vec3(wxz.x, hm.r, wxz.y) - uFrog;
        float fd = length(tf.xz);
        float push = (1.0 - smoothstep(0.04, 0.3, fd)) * (1.0 - smoothstep(0.1, 0.45, abs(tf.y)));
        vec2 bend = (wind + lean + (tf.xz / max(fd, 1e-3)) * push * 1.6) * t * t;
        float bl = length(bend);
        if (bl > 1.1) { bend *= 1.1 / bl; bl = 1.1; }

        vec3 objectNormal = normalize(vec3(bdir.x * 0.5 + bend.x * 0.6, 1.0, bdir.y * 0.5 + bend.y * 0.6));
        #ifdef USE_TANGENT
          vec3 objectTangent = vec3(1.0, 0.0, 0.0);
        #endif

        vec3 baseC = vec3(0.018, 0.035, 0.008);
        vec3 tipC = mix(vec3(0.13, 0.30, 0.035), vec3(0.36, 0.33, 0.08), clamp(hm.b * 0.75 + aParams.w * 0.25 - 0.1, 0.0, 1.0));
        ${tall ? 'baseC = vec3(0.006, 0.012, 0.003); tipC = mix(vec3(0.045, 0.09, 0.02), vec3(0.13, 0.15, 0.05), aParams.w * 0.7 + wave * 0.3);' : ''}
        vGrassCol = mix(baseC, tipC, smoothstep(0.0, 0.9, t));
        vT = t;
      `)
      .replace('#include <begin_vertex>', `
        vec3 side = vec3(-bdir.y, 0.0, bdir.x);
        vec3 transformed = side * position.x * aParams.z * (1.0 - 0.3 * t)
          + vec3(bend.x * hgt, t * hgt / sqrt(1.0 + bl * bl), bend.y * hgt)
          + vec3(wxz.x, hm.r - 0.02, wxz.y);
        vViewW = transformed - cameraPosition;
      `);
    shader.fragmentShader = 'uniform vec3 uSunDir;\nvarying vec3 vGrassCol; varying float vT; varying vec3 vViewW;\n' + shader.fragmentShader
      .replace('#include <color_fragment>', 'diffuseColor.rgb *= vGrassCol;')
      .replace('#include <normal_fragment_begin>',
        THREE.ShaderChunk.normal_fragment_begin.replace(/normal \*= faceDirection;/, ''))
      // 背の高い草：青空の環境光をそのまま受けると灰青色に浮くので、間接光を弱めて緑を残す
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        ${tall ? 'reflectedLight.indirectDiffuse *= vec3(0.35, 0.42, 0.28); reflectedLight.indirectSpecular *= 0.08;' : ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += vGrassCol * pow(max(dot(normalize(vViewW), uSunDir), 0.0), 5.0) * vT * ${tall ? '0.5' : '1.2'};`);
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.layers.set(1); // 水面の反射には映さない（負荷対策）

  return {
    mesh,
    update(center, frogPos) {
      uniforms.uCenter.value.set(center.x, center.z);
      uniforms.uFrog.value.copy(frogPos);
    },
  };
}
