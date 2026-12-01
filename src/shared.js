// 全マテリアルで共有するユニフォームとシェーダーパッチ
import * as THREE from 'three';

export const globalUniforms = {
  uTime: { value: 0 },
  uSunDir: { value: new THREE.Vector3(-0.42, 0.3, -0.86).normalize() },
};
export const SUN_DIR = globalUniforms.uSunDir.value;

export function patchMaterial(material, key, fn) {
  material.onBeforeCompile = fn;
  material.customProgramCacheKey = () => key;
  return material;
}

// 風揺れ＋逆光の透過（葉・葦など）
export function windPatch({ strength = 0.05, heightExpr = 'uv.y', sss = 0 } = {}) {
  return (shader) => {
    shader.uniforms.uTime = globalUniforms.uTime;
    shader.uniforms.uSunDir = globalUniforms.uSunDir;
    shader.vertexShader = 'uniform float uTime;\nvarying vec3 vViewW;\n' + shader.vertexShader
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 ip = instanceMatrix[3].xyz;
        #else
          vec3 ip = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        #endif
        float wk = ${heightExpr};
        float gust = 0.6 + 0.4 * sin(uTime * 0.5 + ip.x * 0.05);
        transformed += vec3(sin(uTime * 1.6 + ip.x * 0.7 + ip.y * 0.3),
                            0.3 * sin(uTime * 2.3 + ip.z),
                            cos(uTime * 1.3 + ip.z * 0.6)) * ${strength.toFixed(4)} * wk * gust;`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        #ifdef USE_INSTANCING
          vViewW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz - cameraPosition;
        #else
          vViewW = (modelMatrix * vec4(transformed, 1.0)).xyz - cameraPosition;
        #endif`);
    if (sss > 0) {
      shader.fragmentShader = 'uniform vec3 uSunDir;\nvarying vec3 vViewW;\n' + shader.fragmentShader
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          totalEmissiveRadiance += diffuseColor.rgb * pow(max(dot(normalize(vViewW), uSunDir), 0.0), 4.0) * ${sss.toFixed(3)};`);
    }
  };
}

// UVの無いメッシュ用：ワールド座標トライプラナーで色と法線のディテールを足す
export function triplanarPatch({ map, normal, scale = 1, strength = 0.6, colorAmount = 0.8 }) {
  return (shader) => {
    shader.uniforms.uTriC = { value: map };
    shader.uniforms.uTriN = { value: normal };
    shader.vertexShader = 'varying vec3 vTriW;\nvarying vec3 vTriN;\n' + shader.vertexShader
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        vTriN = normalize(mat3(modelMatrix) * objectNormal);`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vTriW = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = `uniform sampler2D uTriC; uniform sampler2D uTriN;
      varying vec3 vTriW; varying vec3 vTriN;
      vec3 triWeights() { vec3 b = pow(abs(normalize(vTriN)), vec3(4.0)); return b / (b.x + b.y + b.z); }
    ` + shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec3 b = triWeights(); vec3 p = vTriW * ${scale.toFixed(4)};
          float c = texture2D(uTriC, p.zy).g * b.x + texture2D(uTriC, p.xz).g * b.y + texture2D(uTriC, p.xy).g * b.z;
          diffuseColor.rgb *= mix(1.0, 0.35 + 1.1 * c, ${colorAmount.toFixed(3)});
        }`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec3 b = triWeights(); vec3 p = vTriW * ${scale.toFixed(4)};
          vec2 dx = texture2D(uTriN, p.zy).xy * 2.0 - 1.0;
          vec2 dy = texture2D(uTriN, p.xz).xy * 2.0 - 1.0;
          vec2 dz = texture2D(uTriN, p.xy).xy * 2.0 - 1.0;
          vec3 wn = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
          vec3 pert = vec3(0.0, dx.y, dx.x) * b.x + vec3(dy.x, 0.0, dy.y) * b.y + vec3(dz.x, dz.y, 0.0) * b.z;
          wn = normalize(wn + pert * ${strength.toFixed(3)});
          normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
        }`);
  };
}

// 写真素材（色の A に粗さ）をワールド座標トライプラナーで貼る。頂点カラー（苔の分布）を少し残す
export function photoTriplanarPatch({ tex, size = 3, keepVertexColor = 0.25, strength = 1.0 }) {
  const k = (1 / size).toFixed(4);
  return (shader) => {
    shader.uniforms.uPC = { value: tex.colorRough };
    shader.uniforms.uPN = { value: tex.normal };
    shader.vertexShader = 'varying vec3 vTriW;\nvarying vec3 vTriN;\n' + shader.vertexShader
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        vTriN = normalize(mat3(modelMatrix) * objectNormal);`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vTriW = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = `uniform sampler2D uPC; uniform sampler2D uPN;
      varying vec3 vTriW; varying vec3 vTriN;
      vec3 triW() { vec3 b = pow(abs(normalize(vTriN)), vec3(4.0)); return b / (b.x + b.y + b.z); }
    ` + shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 tb = triW(); vec3 tp = vTriW * ${k};
        vec4 tcol = texture2D(uPC, tp.zy) * tb.x + texture2D(uPC, tp.xz) * tb.y + texture2D(uPC, tp.xy) * tb.z;
        diffuseColor.rgb = mix(tcol.rgb, diffuseColor.rgb * tcol.rgb * 2.2, ${keepVertexColor.toFixed(3)});`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * mix(0.5, 1.0, tcol.a);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec2 dx = texture2D(uPN, tp.zy).xy * 2.0 - 1.0;
          vec2 dy = texture2D(uPN, tp.xz).xy * 2.0 - 1.0;
          vec2 dz = texture2D(uPN, tp.xy).xy * 2.0 - 1.0;
          vec3 wn = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
          vec3 pert = vec3(0.0, dx.y, dx.x) * tb.x + vec3(dy.x, 0.0, dy.y) * tb.y + vec3(dz.x, dz.y, 0.0) * tb.z;
          wn = normalize(wn + pert * ${strength.toFixed(3)});
          normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
        }`);
  };
}

// 色の A に粗さを詰めた写真素材用：粗さを map の A から読む
export function alphaRoughPatch(shader) {
  shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>',
    'float roughnessFactor = roughness * mix(0.5, 1.0, texture2D(map, vMapUv).a);');
}
