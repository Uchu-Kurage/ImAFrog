import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';

import { globalUniforms, SUN_DIR } from './shared.js';
import { makeGroundDetail, makeRockDetail, makeWaterNormals, makeBark, makeLeafTexture, makeBlobTexture } from './textures.js';
import { createTerrain, buildGrassTexture, heightAt, WATER_Y, setActiveMap, pathFactor, pondDistance, CURB_Z, SIDEWALK_Y, BUS_PATH_Z, roadBend } from './world/terrain.js';
import { createGrass } from './world/grass.js';
import { createTrees, createMushroomsAt } from './world/trees.js';
import { loadPondPhotos, loadLeafCluster, loadPlants, loadPBR } from './photoTextures.js';
import { gimmickLayout, createSlide, createTunnel } from './world/gimmicks.js';
import { createMossyRocks, rockTop, createGravel, createLotus, createPothos, createCanopy } from './world/garden.js';
import { patchFog, GodRaysPass } from './atmosphere.js';
import { createWater } from './world/pond.js';
import { createMinimap } from './minimap.js';
import { createMeadow, createClouds } from './world/meadow.js';
import { createBusStop, STOP_X, Bus } from './world/busstop.js';
import { createCity, CITY_BUS, puddleAt } from './world/city.js';
import { createPollen, WaterFx } from './world/fx.js';
import { Collider, WorldCollider } from './collision.js';
import { FrogModel } from './frog/model.js';
import { FrogController } from './frog/controller.js';
import { CameraRig } from './camera.js';
import { Input, IS_TOUCH } from './input.js';
import { setupTouch } from './touch.js';
import { Npc, VM_LOOKS } from './npc.js';
import { Narration, Bubble } from './narration.js';
import { Flies, setFlySpots } from './world/flies.js';
import { Sfx } from './audio.js';

const params = new URLSearchParams(location.search);
// スマホは自動で軽量設定（?q=high / ?q=low で上書き）
const LOW = params.get('q') ? params.get('q') === 'low' : IS_TOUCH;

const $ = (id) => document.getElementById(id);
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
async function progress(p, text) {
  $('loading-fill').style.width = `${p * 100}%`;
  $('loading-text').textContent = text;
  await nextFrame();
}

async function init() {
  let skyDome = null;
  // マップ：池（はじまり）→ 草原（真夏の晴天）→ バス停（夕方）→ バスで夜の街へ
  const MAP = ['meadow', 'busstop', 'city'].includes(params.get('map')) ? params.get('map') : 'pond';
  const OPEN = MAP !== 'pond';
  const DUSK = MAP === 'busstop';
  const NIGHT = MAP === 'city';
  const IS_MEADOW = OPEN;
  if (MAP === 'meadow') SUN_DIR.set(-0.35, 0.62, -0.71).normalize(); // 草原は青空：太陽を高く
  if (DUSK) SUN_DIR.set(-0.8, 0.12, -0.58).normalize(); // バス停は夕方：西の低い太陽
  if (NIGHT) SUN_DIR.set(0.35, 0.72, 0.6).normalize(); // 夜の街：通りの上の月
  patchFog(SUN_DIR, MAP === 'meadow' ? { gildColor: [0.95, 0.97, 1.0], gildAmt: 0.3, addColor: [0.9, 0.95, 1.0], addAmt: 0.4 }
    : DUSK ? { gildColor: [0.95, 0.55, 0.32], gildAmt: 0.08, addColor: [1.0, 0.68, 0.4], addAmt: 0.0 } // 霞みの夕焼け色は向きが固定なので控えめに（日が沈んだあとも山が照らされて見えないように） // 遠くの丘が白い土手のように浮かないよう控えめに
    : NIGHT ? { gildColor: [0.4, 0.42, 0.55], gildAmt: 0.2, addColor: [0.5, 0.55, 0.7], addAmt: 0.15 } : undefined);
  // --- レンダラー ---
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  const pixelRatio = Math.min(devicePixelRatio, LOW ? 1.25 : 1.5);
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.75;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  $('app').appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const fovFor = (aspect) => (aspect < 1 ? 78 : 60); // 縦画面は広角に
  const camera = new THREE.PerspectiveCamera(fovFor(innerWidth / innerHeight), innerWidth / innerHeight, 0.02, 1400);
  camera.layers.enable(1);

  await progress(0.05, '空を描いています…');

  // --- 空・環境光 ---
  const sky = new Sky();
  sky.scale.setScalar(10000);
  const su = sky.material.uniforms;
  su.turbidity.value = 4;
  su.rayleigh.value = 1.7;
  su.mieCoefficient.value = 0.004;
  su.mieDirectionalG.value = 0.8;
  su.sunPosition.value.copy(SUN_DIR);
  if (OPEN) { su.turbidity.value = 1.6; su.rayleigh.value = 3.2; su.mieCoefficient.value = 0.0012; su.cloudCoverage.value = 0.1; su.cloudDensity.value = 0.3; }
  su.cloudCoverage.value = 0.35;
  su.cloudDensity.value = 0.45;
  scene.add(sky);
  // 草原の見える空はグラデーションの青空ドームに差し替える（物理空は明るすぎて白とびするため。環境光は物理空のまま）
  if (IS_MEADOW) {
    sky.visible = false;
    const dome = skyDome = new THREE.Mesh(
      new THREE.SphereGeometry(1200, 24, 12),
      new THREE.ShaderMaterial({
        side: THREE.BackSide, depthWrite: false,
        uniforms: {
          uSun: { value: SUN_DIR },
          // 夕方：地平線は茜色、上へいくほど藍色。太陽のまわりは橙ににじむ
          // 夜：街の灯りで空全体がうっすら明るい（光害）。地平線はにごった橙、上は暗い紺。月は小さく白い
          uHorizon: { value: new THREE.Color(...(NIGHT ? [0.15, 0.09, 0.085] : DUSK ? [1.0, 0.42, 0.12] : [0.72, 0.84, 0.96])) },
          uZenith: { value: new THREE.Color(...(NIGHT ? [0.018, 0.02, 0.035] : DUSK ? [0.16, 0.16, 0.36] : [0.05, 0.27, 0.82])) },
          uHalo: { value: new THREE.Color(...(NIGHT ? [0.06, 0.065, 0.09] : DUSK ? [1.0, 0.55, 0.18] : [0.97, 0.98, 1.0])) },
          uDisc: { value: new THREE.Color(...(NIGHT ? [0.6, 0.62, 0.66] : DUSK ? [1.0, 0.7, 0.4] : [1.0, 0.97, 0.9])) },
        },
        vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: [
          'varying vec3 vDir; uniform vec3 uSun, uHorizon, uZenith, uHalo, uDisc;',
          'void main(){',
          '  vec3 d = normalize(vDir);',
          // 真夏の快晴：地平線は白く霞み、天頂は深い青。太陽のまわりは白く飽和してにじむ
          `  vec3 col = mix(uHorizon, uZenith, pow(max(d.y, 0.0), ${DUSK ? '0.75' : '0.45'}));`, // 夕方は地平線の橙の帯を広めに
          '  float s = max(dot(d, uSun), 0.0);',
          `  col = mix(col, uHalo, pow(s, 12.0) * ${DUSK ? '0.75' : '0.4'});`,
          '  col += uDisc * (smoothstep(0.9993, 0.9996, s) * 14.0 + pow(s, 900.0) * 3.0 + pow(s, 60.0) * 0.5);',
          '  gl_FragColor = vec4(col, 1.0);',
          '}',
        ].join('\n'),
      })
    );
    dome.frustumCulled = false;
    dome.renderOrder = -1;
    scene.add(dome);
  }

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSky = new Sky();
  envSky.scale.setScalar(10000);
  for (const k of Object.keys(su)) {
    const v = su[k].value;
    envSky.material.uniforms[k].value = v?.clone ? v.clone() : v;
  }
  envScene.add(envSky);
  scene.environment = pmrem.fromScene(envScene).texture;
  scene.environmentIntensity = 0.7;
  scene.fog = new THREE.FogExp2(0xd9e7c6, 0.035);
  if (OPEN) scene.fog = new THREE.FogExp2(0xc6d8ec, 0.0034); // 草原：遠くの丘だけ空気で淡く霞む

  const sun = new THREE.DirectionalLight(0xffcf94, 3.7);
  sun.castShadow = true;
  const SH = OPEN ? 15 : 8;
  sun.shadow.mapSize.set(LOW ? 1024 : 2048, LOW ? 1024 : 2048);
  Object.assign(sun.shadow.camera, { left: -SH, right: SH, top: SH, bottom: -SH, near: 1, far: 160 });
  sun.shadow.bias = -0.0002;
  sun.shadow.normalBias = 0.02;
  scene.add(sun, sun.target);
  const hemi = new THREE.HemisphereLight(0xbcd2e8, 0x3a3a22, 0.24);
  scene.add(hemi);

  await progress(0.12, 'テクスチャを生成しています…');
  const ground = makeGroundDetail();
  const rockDetail = makeRockDetail();
  const bark = makeBark();
  const waterNormals = makeWaterNormals();

  setActiveMap(MAP);
  // 草原は開けていて日差しが強いので、光を少し落とす（池の設定はそのまま）
  // 池：森の奥の洞窟のような暗い池。空からの光を落とし、切れ間から差す日差しを主役に
  if (MAP === 'pond') {
    scene.environmentIntensity = 0.14;
    hemi.intensity = 0.03;
    scene.fog.color.set(0x41503a);
    scene.fog.density = 0.05;
    sun.intensity = 8.0;
    sun.color.set(0xffd9a0);
    renderer.toneMappingExposure = 0.6;
  }
  if (OPEN) { sun.intensity = 5.0; sun.color.set(0xfff6e6); scene.environmentIntensity = 0.3; hemi.intensity = 0.12; renderer.toneMappingExposure = 0.62; }
  if (MAP === 'meadow') document.querySelector('#start .lead').textContent = '鉄塔の立つ夏の草原。南の岩の間から池へ、北の踏み分け道からバス停へ。';
  // バス停（夕方）：低い橙の日差しと、藍色の空からの弱い光。人工物が空の照り返しで白く浮かないよう環境光は弱く
  if (DUSK) {
    sun.intensity = 3.4; sun.color.set(0xff9c58);
    scene.environmentIntensity = 0.12; hemi.intensity = 1.9; hemi.color.set(0xa0a0c4); hemi.groundColor.set(0x6a5034);
    renderer.toneMappingExposure = 1.05;
    scene.fog = new THREE.FogExp2(0x9a6a58, 0.0045); // 逆光の山は暗いシルエットに、うっすら紫がかった霞み
  }
  if (MAP === 'busstop') document.querySelector('#start .lead').textContent = '夕暮れの、山あいのバス停。ときどき、バスが来る。';
  // 夜の街：月明かりはごく弱く、光はネオンと店の灯りが主役。空からの環境光はほぼ消す
  if (NIGHT) {
    sun.intensity = 0.35; sun.color.set(0x8aa0d0);
    sun.castShadow = false; // 月明かりの影はほとんど見えないので、影の描画を省く（スマホの負荷）
    scene.environmentIntensity = 0.015; hemi.intensity = 0.4; hemi.color.set(0x2a3456); hemi.groundColor.set(0x1c1612);
    renderer.toneMappingExposure = 1.0;
    scene.fog = new THREE.FogExp2(0x15131c, 0.022);
    document.querySelector('#start .lead').textContent = '雨あがりの夜の街。ネオンが水たまりに映っている。';
  }
  let chosenMap = MAP;
  document.querySelectorAll('.map-btn').forEach((b) => {
    b.classList.toggle('sel', b.dataset.map === MAP);
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      chosenMap = b.dataset.map;
      document.querySelectorAll('.map-btn').forEach((x) => x.classList.toggle('sel', x === b));
    });
  });
  let leaving = false;
  const goMap = (url) => {
    const d = document.createElement('div');
    d.style.cssText = 'position:fixed;inset:0;background:#0c1408;opacity:0;transition:opacity .5s;z-index:99;pointer-events:none';
    document.body.appendChild(d);
    requestAnimationFrame(() => { d.style.opacity = '1'; });
    try { sessionStorage.setItem('frog.caught', String(frog.caught)); } catch { /* 保存できない環境 */ }
    setTimeout(() => location.assign(url), 550);
  };
  // バスに乗って行ってしまった：しばらく揺られてから暗転し、「つづく」
  // バスに乗って行ってしまった：しばらく揺られてから暗転し、夜の街へ
  const rideAway = () => {
    narration.say(['バスは、暮れていく道を走りだした。'], { interrupt: true });
    setTimeout(() => goMap('?map=city&from=bus'), 3500);
  };

  // 池のマップは実物を撮影した素材を使う
  let photos = null;
  if (MAP === 'pond') {
    await progress(0.18, '素材を読み込んでいます…');
    photos = await loadPondPhotos();
  }

  await progress(0.25, '地形をつくっています…');
  const colliders = [];
  for (const m of createTerrain(ground, { innerSeg: LOW ? 256 : 384, photos })) {
    scene.add(m);
    colliders.push(m);
  }

  let plants = { drips: [] };
  let startLeaf = null;
  let gimLayout = null, gimRock = null, slide = null, tunnel = null, scannedRocks = null;
  let pondCenter = null;
  let street = null, busStop = null, bus = null, city = null, cityPeople = false, puddleT = 0, higuT = 2;
  let minimap;
  if (MAP === 'pond') {
    // 小さな庭池：苔むした岩（スタート）・木・キノコ・ポトス・蓮
    await progress(0.42, '苔むした岩を置いています…');
    scannedRocks = (await new GLTFLoader().loadAsync('./models/rocks.glb')).scene;
    const plantAssets = await loadPlants(new GLTFLoader());
    const treeSpots = [{ x: 4.4, z: -2.6 }, { x: -4.6, z: -2.2 }, { x: -3.6, z: 3.9 }, { x: 2.4, z: -4.9 }, { x: -2.2, z: -5.0 }, { x: 4.6, z: 3.2 }];
    gimLayout = gimmickLayout();
    const rocks = createMossyRocks(scene, colliders, rockDetail, photos.rock, scannedRocks, { wall: true, avoid: treeSpots, blocked: gimLayout.blocked, extra: gimLayout.extraRocks });
    gimRock = rocks.find((r) => r.tag === 'slideRock');
    createGravel(scene, { low: LOW });

    await progress(0.55, '木を育てています…');
    const treeTrunks = createTrees(scene, colliders, {
      bark: { ...bark, photo: photos.bark }, leafTex: makeLeafTexture(), photoLeaves: await loadLeafCluster(), avoid: rocks, sunDir: SUN_DIR, low: LOW,
      spots: treeSpots, mushrooms: false,
      forestR: [9, 22], trunkScale: 0.5, plants: plantAssets,
    });
    // キノコは歩ける帯の、岩壁ぎわに
    {
      const r = (() => { let a = 77; return () => ((a = (a * 16807) % 2147483647) / 2147483647); })();
      const ms = [];
      for (let k = 0; ms.length < 9 && k < 400; k++) {
        const a = r() * Math.PI * 2;
        let rr = 1.5; while (rr < 5 && pondDistance(Math.cos(a) * rr, Math.sin(a) * rr) < 2.55 + r() * 0.25) rr += 0.02;
        const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
        if (Math.abs(a - Math.PI * 1.5) < 0.3 || Math.hypot(x - 0.15, z - 2.3) < 0.6 || ms.some((m) => Math.hypot(m.x - x, m.z - z) < 0.35)) continue;
        ms.push({ x, z, s: 0.55 + r() * 0.7 });
        if (r() < 0.5) ms.push({ x: x + (r() - 0.5) * 0.15, z: z + (r() - 0.5) * 0.15, s: 0.35 + r() * 0.3 });
      }
      createMushroomsAt(scene, colliders, ms, plantAssets);
    }
    createCanopy(scene, { leafMat: treeTrunks.leafMat, leafDepth: treeTrunks.leafDepth, sunDir: SUN_DIR, low: LOW });
    const pothos = createPothos(scene, treeTrunks, { low: LOW, colliders, clump: { x: 0.15, z: 2.3, face: -Math.PI / 2 }, plants: plantAssets });
    startLeaf = pothos.start;

    await progress(0.66, '池をつくっています…');
    createWater(scene, waterNormals, LOW ? 320 : 512, { size: 9, scale: 22 });
    const lotus = createLotus(scene, colliders, { low: LOW, plants: plantAssets });
    pondCenter = lotus.center;
    plants = { drips: lotus.drips };
    minimap = createMinimap(document.getElementById('minimap'), { range: 5, trees: treeTrunks, rocks, pads: lotus.pads, shore: 0.04, deep: 0.45 });
  } else if (MAP === 'meadow') {
    await progress(0.5, '草原をひろげています…');
    const meadow = createMeadow(scene, colliders, { low: LOW });
    minimap = createMinimap(document.getElementById('minimap'), { range: 4.5, trees: meadow.trees, rocks: meadow.rocks });
  } else if (MAP === 'city') {
    await progress(0.5, '夜の街をつくっています…');
    street = (await new GLTFLoader().loadAsync('./models/street.glb')).scene; // バス・ちょうちん・自販機（Blender 製）
    city = createCity(scene, colliders, { low: LOW, street });
    plants = { drips: city.drips }; // 軒先から雫が落ちる
    setFlySpots(city.lights);
    minimap = createMinimap(document.getElementById('minimap'), { range: 4.5, city: true });
  } else {
    await progress(0.5, 'バス停をつくっています…');
    street = (await new GLTFLoader().loadAsync('./models/street.glb')).scene;
    busStop = createBusStop(scene, colliders, { street, low: LOW });
    // ベンチのうしろは森：手前に枝を張った木、その奥に遠景の森（車道の向こうには置かない）
    await progress(0.58, '森を育てています…');
    const [barkPhoto, leafCluster] = await Promise.all([loadPBR('bark_willow_02', 2.15), loadLeafCluster()]);
    createTrees(scene, colliders, {
      bark: { ...bark, photo: barkPhoto }, leafTex: makeLeafTexture(), photoLeaves: leafCluster, avoid: [], sunDir: SUN_DIR, low: LOW,
      spots: [{ x: -1.6, z: 4.8 }, { x: 2.3, z: 5.4 }, { x: -5.2, z: 5.0 }, { x: 5.6, z: 4.9 }, { x: 0.4, z: 8.2 }, { x: -3.4, z: 8.6 }, { x: 3.9, z: 9.0 }, { x: -7.6, z: 7.6 }, { x: 8.2, z: 7.8 }],
      // 奥の森は道の両側に（道の中心線からの距離で判定）。向こう側は道に迫る
      mushrooms: false, trunkScale: 0.45, forestR: [6, 55], forestKeep: (x, z) => { const zr = z - roadBend(x); return (zr > 5.5 || zr < -12) && Math.abs(x) < 50; },
    });
    createClouds(scene, { tint: 0xffa060, scale: 0.8 }); // 夕日に焼けた雲
    minimap = createMinimap(document.getElementById('minimap'), { range: 4.5, rocks: busStop.rocks, road: CURB_Z });
  }
  const fx = new WaterFx(scene);
  if (MAP === 'pond') {
    // ギミック：竹の筧（滑り台）と、岩壁の割れ目の奥の隠し部屋
    slide = createSlide(scene, colliders, gimLayout, fx, { scanned: scannedRocks, bark: photos.bark });
    tunnel = createTunnel(scene, colliders, gimLayout, photos.rock, { low: LOW, scanned: scannedRocks });
  }
  const pollen = OPEN ? createPollen(LOW ? 400 : 1200) : createPollen(LOW ? 250 : 600, 7);
  if (!OPEN) scene.add(pollen.object); // 草原は晴天：浮遊粒子を出さない

  await progress(0.74, '草を生やしています…');
  const grass = createGrass(buildGrassTexture(), MAP === 'meadow'
    ? { count: LOW ? 80000 : 200000, patch: 11, tall: true }
    : MAP === 'busstop' ? { count: LOW ? 60000 : 150000, patch: 9, tall: true } // 歩道のうしろの夏草
    : MAP === 'city' ? { count: 1000 } // 街に草はない
    : { count: LOW ? 70000 : 240000 });
  scene.add(grass.mesh);

  await progress(0.82, '当たり判定を計算しています…');
  // 動かない世界と、動く物（バス）をまとめた当たり判定
  const collider = new WorldCollider(new Collider(colliders));

  await progress(0.94, 'カエルを起こしています…');
  const input = new Input(renderer.domElement);
  const frogGltf = await new GLTFLoader().loadAsync('./models/frog.glb');
  // 幼なじみ（NPC）は主人公のモデルを複製して使うので、主人公より先に作る
  const npc = MAP === 'pond' && pondCenter ? new Npc(scene, frogGltf, { ...pondCenter, sfx: null })
    // バス停：自動販売機のお釣りレバーの上のアマガエル。ふだんはバスの来る東を眺めている
    : busStop ? new Npc(scene, frogGltf, { ...busStop.vm.leverTop, sfx: null, looks: VM_LOOKS, yaw: Math.PI, gazeYaw: Math.PI / 2, tint: 0xe4ffcc, pitch: 1.4 })
    : null;
  const frogModel = new FrogModel(frogGltf);
  frogModel.root.scale.setScalar(1 / 6); // 体長約3cmのアマガエル
  scene.add(frogModel.root);
  const frog = new FrogController(collider, input, camera, fx);
  const flies = new Flies(scene, MAP === 'meadow' ? { count: LOW ? 14 : 20, hoppers: 10 } : MAP === 'busstop' ? { count: LOW ? 16 : 24 } : MAP === 'city' ? { count: LOW ? 12 : 18 } : { count: LOW ? 28 : 44 });
  frog.flies = flies;
  if (slide) frog.slides.push(slide);
  // 草原：バッタが逃げると草がかさっと鳴る。最初の一度だけ、ナレーションで気づかせる
  let firstFlee = true;
  flies.onFlee = (f) => {
    if (f.pos.distanceTo(frog.pos) < 1.2) sfx.rustle();
    if (firstFlee) { firstFlee = false; narration.say(['草のあいだから、何かが跳ねた。']); }
  };
  if (tunnel) {
    // 隠し部屋には虫が集まっている
    flies.flies.slice(0, 6).forEach((f, i) => {
      const a = (i / 6) * Math.PI * 2;
      f.anchor.set(tunnel.room.x + Math.cos(a) * 0.12, tunnel.room.y + 0.06 + (i % 3) * 0.03, tunnel.room.z + Math.sin(a) * 0.12);
      f.pos.copy(f.anchor);
    });
  }
  const sfx = new Sfx();
  if (npc) npc.sfx = sfx;
  if (busStop) bus = busStop.makeBus(collider, sfx);
  // 夜の街：乗ってきたバスが停まっていて、しばらくすると走り去る（もう来ない）
  if (city) city.onDrop = (x, z) => fx.ripple(x, z, 0.06 + Math.random() * 0.05, 0.7, 0.9);
  if (city) bus = new Bus(scene, collider, sfx, { z: CITY_BUS.z, stopX: CITY_BUS.stopX, t0: 16 + 8 + 13 - 6, once: true, night: true, street });
  const narration = new Narration();
  const bubble = new Bubble(camera);
  const story = { metNpc: false, leaving1: !!params.get('from'), leaving2: false }; // 帰ってきたときは見送りの声はもうない
  frog.onEvent = (type, v) => {
    if (type === 'croak') sfx.croak();
    else if (type === 'tongue') sfx.tongue();
    else if (type === 'gulp') sfx.gulp();
    else if (type === 'splash') sfx.splash(v);
    else if (type === 'land') {
      sfx.land(v);
      // 水たまりに着地：ぴちゃっと跳ねて波紋
      if (MAP === 'city' && frog.pos.y < 0.05 && puddleAt(frog.pos.x, frog.pos.z)) { sfx.splash(0.15 + v * 0.03); fx.ripple(frog.pos.x, frog.pos.z, 0.3, 1, 1.4); }
    }
    else if (type === 'slide') sfx.splash(0.25);
    else if (type === 'catch') {
      const el = $('bugs');
      el.textContent = `虫 ${v} 匹`;
      el.classList.add('show', 'pop');
      setTimeout(() => el.classList.remove('pop'), 250);
    }
  };
  if (MAP === 'pond') frog.respawn(startLeaf.x, startLeaf.z, new THREE.Vector3(0, 0, -1), startLeaf.y + 0.03);
  else if (MAP === 'meadow') frog.respawn(0, 2.0, new THREE.Vector3(0, 0, -1));
  else if (MAP === 'city') frog.respawn(CITY_BUS.stopX + 3.0, 2.1, new THREE.Vector3(-1, 0, 0), 0.12 + 0.016); // バスを降りた歩道。走り去るバスのほう（西）を向いて
  else frog.respawn(0.15, 0.1, new THREE.Vector3(0, 0, -1), SIDEWALK_Y + 0.016); // 歩道の上、車道を向いて
  // 別のマップから歩いてきたときは、その入口に立っている（R で戻るのは本来のスタート地点のまま）
  const ARRIVED = params.get('from');
  if (ARRIVED) {
    const home = { spawn: frog.spawn.clone(), y: frog.spawnY };
    if (MAP === 'city') { /* バスを降りた場所（上のスタート地点と同じ） */ }
    else if (MAP === 'pond') { const z = -14.6; frog.respawn(Math.sin(z * 0.35) * 0.35, z, new THREE.Vector3(0, 0, 1)); }
    else if (MAP === 'busstop') frog.respawn(4.2, BUS_PATH_Z, new THREE.Vector3(-1, 0, 0)); // 東の踏み分け道から
    else if (ARRIVED === 'busstop') frog.respawn(0, -2.9, new THREE.Vector3(0, 0, 1)); // 草原の北から
    else frog.respawn(0, 2.9, new THREE.Vector3(0, 0, -1));
    frog.spawn.copy(home.spawn); frog.spawnY = home.y;
    try { frog.caught = +sessionStorage.getItem('frog.caught') || 0; } catch { /* 保存できない環境 */ }
  }
  const rig = new CameraRig(camera, collider);
  if (MAP === 'meadow') { rig.dist = 0.48; rig.pitch = 0.3; } // 草の上から見る
  if (ARRIVED && (MAP === 'pond' || ARRIVED === 'busstop')) rig.yaw = Math.PI;
  if (ARRIVED && MAP === 'busstop') rig.yaw = Math.PI / 2;
  if (MAP === 'city') { rig.yaw = Math.PI / 2 - 0.15; rig.pitch = 0.28; } // 西を向いた背中から：左に走り去るバス、右に居酒屋 // 西（バス停）を向いた背中から // 池へ下りてきた：南（池）を向いた背中から
  rig.snap(frog.pos);

  // 接地影（小さなカエルを地面になじませる）
  const blob = new THREE.Mesh(
    new THREE.PlaneGeometry(0.055, 0.055),
    new THREE.MeshBasicMaterial({ map: makeBlobTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
  );
  scene.add(blob);

  // --- ポストプロセス ---
  const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: LOW ? 0 : 4 });
  rt.depthTexture = new THREE.DepthTexture(1, 1);
  const composer = new EffectComposer(renderer, rt);
  composer.renderTarget2.depthTexture = new THREE.DepthTexture(1, 1);
  composer.addPass(new RenderPass(scene, camera));
  const godRays = new GodRaysPass(camera, SUN_DIR, { scale: 0.5, samples: LOW ? 28 : 40 });
  godRays.intensity = OPEN ? 0 : 2.2;
  if (params.get('rays') !== '0') composer.addPass(godRays);
  // 草原：太陽と白い雲がにじむ、眩しい晴天のグレア
  if (NIGHT) composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), LOW ? 0.5 : 0.6, 0.5, 1.0)); // ネオンのにじみ
  else if (OPEN) composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), LOW ? 0.28 : 0.35, 0.6, 1.4));
  composer.addPass(new OutputPass());
  // 表示空間での色調整：コントラスト・彩度・暖色寄りのハイライト・周辺減光
  const gradePass = new ShaderPass({
    uniforms: { tDiffuse: { value: null } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `
      uniform sampler2D tDiffuse; varying vec2 vUv;
      void main() {
        vec3 c = texture2D(tDiffuse, vUv).rgb;
        float l = dot(c, vec3(0.299, 0.587, 0.114));
        c = mix(vec3(l), c, 1.12);
        c = c * c * (3.0 - 2.0 * c) * 0.35 + c * 0.65;
        c += vec3(0.05, 0.03, -0.01) * smoothstep(0.45, 1.0, l);
        c *= mix(vec3(0.94, 0.98, 1.02), vec3(1.0), smoothstep(0.0, 0.35, l));
        vec2 d = vUv - 0.5;
        c *= 1.0 - dot(d, d) * 0.85;
        gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
      }`,
  });
  // 草原用：明るい中間調を持ち上げ、ハイライトを白く飛ばしぎみに（周辺減光なし）
  const brightPass = new ShaderPass({
    uniforms: { tDiffuse: { value: null } },
    vertexShader: gradePass.material.vertexShader,
    fragmentShader: `
      uniform sampler2D tDiffuse; varying vec2 vUv;
      void main() {
        vec3 c = texture2D(tDiffuse, vUv).rgb;
        float l = dot(c, vec3(0.299, 0.587, 0.114));
        c = mix(vec3(l), c, 1.2);
        c = 1.0 - pow(1.0 - clamp(c, 0.0, 1.0), vec3(1.1));
        c = mix(c, c * c * (3.0 - 2.0 * c), 0.25);
        c += vec3(0.04, 0.035, 0.0) * smoothstep(0.5, 1.0, l);
        gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
      }`,
  });
  composer.addPass(MAP === 'meadow' ? brightPass : gradePass); // 夕方のバス停は池と同じ、暖かい色調と周辺減光
  // 軽量設定はMSAAなし（samples: 0）なので、最後にFXAAで輪郭のジャギを抑える
  let fxaa = null;
  if (LOW) {
    fxaa = new ShaderPass(FXAAShader);
    fxaa.uniforms.resolution.value.set(1 / (innerWidth * pixelRatio), 1 / (innerHeight * pixelRatio));
    composer.addPass(fxaa);
  }
  composer.setPixelRatio(pixelRatio);
  composer.setSize(innerWidth, innerHeight);

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.fov = fovFor(camera.aspect);
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    composer.setSize(innerWidth, innerHeight);
    if (fxaa) fxaa.uniforms.resolution.value.set(1 / (innerWidth * pixelRatio), 1 / (innerHeight * pixelRatio));
  });

  // --- UI ---
  $('loading').classList.add('fade');
  setTimeout(() => $('loading').remove(), 900);
  if (IS_TOUCH) {
    document.body.classList.add('is-touch');
    $('start-keys').innerHTML = `
      <li><kbd>左側をドラッグ</kbd><span>移動（奥まで倒すとぴょんぴょん跳ねる）</span></li>
      <li><kbd>右側をドラッグ</kbd><span>視点 ／ 2本指ピンチで距離</span></li>
      <li><kbd>ジャンプ</kbd><span>長押しで溜めジャンプ</span></li>
      <li><kbd>ぴょん</kbd><span>オンのあいだは倒し加減に関係なく跳ねる</span></li>
      <li><kbd>離す</kbd><span>壁から手を離す</span></li>
      <li><kbd>舌</kbd><span>舌をのばして虫を捕まえる</span></li>
      <li><kbd>鳴く</kbd><span>ケロケロ鳴く</span></li>
      <li><kbd>調べる</kbd><span>幼なじみを調べる（近くで表示）</span></li>`;
    $('start-cta').textContent = 'タップしてスタート';
  }
  if (ARRIVED) {
    // 歩いて移ってきた：説明は省いて、ひと押しで続きから（音とフルスクリーンにはタップが要る）
    document.querySelector('#start .map-pick')?.remove();
    $('start-keys').remove();
    $('start-cta').textContent = IS_TOUCH ? 'タップして続ける' : 'クリックして続ける';
    $('start').classList.add('arrive');
    document.querySelector('#start .lead').textContent = MAP === 'pond' ? '小道を下って、池のほとりへ戻ってきた。'
      : MAP === 'busstop' ? '草のあいだを抜けると、いつのまにか日が傾いていた。山あいの道のバス停。'
      : MAP === 'city' ? 'バスを降りると、雨あがりの夜の街だった。'
      : ARRIVED === 'busstop' ? '踏み分け道をもどって、草原へ帰ってきた。' : '小道を抜けると、草原がひらけていた。';
    chosenMap = MAP;
  }
  $('start').classList.remove('hidden');
  let started = false;
  $('start').addEventListener('click', () => {
    if (chosenMap !== MAP) { location.assign(chosenMap === 'pond' ? './' : `?map=${chosenMap}`); return; }
    started = true;
    sfx.init();
    if (!ARRIVED) intro = { t: 0 };
    if (frog.caught) { $('bugs').textContent = `虫 ${frog.caught} 匹`; $('bugs').classList.add('show'); }

    $('start').classList.add('hidden');
    $('hud').classList.remove('hidden');
    if (IS_TOUCH) {
      setupTouch(input);
      document.documentElement.requestFullscreen?.().catch(() => {});
    }
    input.lock();
  });
  renderer.domElement.addEventListener('click', () => { if (started && !input.locked) input.lock(); });

  const staminaEl = $('stamina'), arcEl = $('stamina-arc'), chargeEl = $('charge'), chargeFill = $('charge-fill');
  const helpEl = $('help'), statusEl = $('status');

  const talkHint = $('talk-hint');
  // スマホの操作レイヤー（画面全体）より手前に出して、タップできるようにする
  document.body.appendChild(talkHint);
  let talkTap = false;
  talkHint.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); talkTap = true; });
  window.__game = { city, bus, collider, flies, slide, tunnel, npc, narration, frog, frogModel, rig, camera, scene, renderer, heightAt, pathFactor, pondDistance };

  // --- ループ ---
  // スタート演出：カエルの目の前から上空へ引いて全景を見せ、後ろへ回り込んでいつもの視点へ
  let intro = null;
  const INTRO = 5.5;
  const home = { yaw: rig.yaw, pitch: rig.pitch, dist: rig.dist };
  const near = { yaw: Math.PI - 0.5, pitch: 0.12, dist: 0.09 };
  const wide = { yaw: Math.PI + 0.25, pitch: 0.72, dist: MAP === 'pond' ? 1.05 : MAP === 'busstop' ? 1.6 : MAP === 'city' ? 1.8 : 1.0 };
  // 演出中だけ、カエルの足もとに淡く光る輪を出して居場所を示す
  const marker = new THREE.Mesh(new THREE.RingGeometry(0.75, 1, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({
    color: 0xfff0c0, transparent: true, opacity: 0, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
  }));
  marker.layers.set(1);
  marker.renderOrder = 2;
  scene.add(marker);
  const ez = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
  const mixCam = (a, b, t) => ({ yaw: a.yaw + (b.yaw - a.yaw) * t, pitch: a.pitch + (b.pitch - a.pitch) * t, dist: a.dist * Math.pow(b.dist / a.dist, t) });
  function updateIntro(dt) {
    intro.t += dt;
    const ax = input.axis();
    const touched = ax.x !== 0 || ax.y !== 0 || input.pressed('Space') || Math.abs(input.mouseDX) + Math.abs(input.mouseDY) > 40;
    const u = intro.t / INTRO;
    let c;
    if (u < 0.4) c = mixCam(near, wide, ez(u / 0.4));
    else if (u < 0.55) c = wide;
    else c = mixCam(wide, { ...home, yaw: home.yaw + Math.PI * 2 }, ez((u - 0.55) / 0.45));
    rig.yaw = c.yaw; rig.pitch = c.pitch; rig.dist = c.dist;
    // 光の輪：引きはじめに現れ、ゆっくり脈打ち、戻るころに消える
    const vis = ez((u - 0.08) / 0.15) * (1 - ez((u - 0.62) / 0.2));
    const pulse = 0.5 + 0.5 * Math.sin(intro.t * 4);
    marker.position.set(frog.pos.x, frog.pos.y - frog.radius + 0.004, frog.pos.z);
    marker.scale.setScalar(0.05 + 0.015 * pulse);
    marker.material.opacity = vis * (0.35 + 0.35 * pulse);
    rig.curDist = Math.max(rig.curDist, Math.min(c.dist, rig.curDist + dt * 3));
    if (u >= 1 || touched) {
      // 操作が入ったら、いつもの距離へなめらかに戻して操作に切りかえ
      // 途中で打ち切っても、いつもの後ろからの視点に戻す（前に進む向きがずれないように）
      rig.yaw = home.yaw; rig.pitch = home.pitch; rig.dist = home.dist;
      intro = null;
      marker.material.opacity = 0;
    }
  }
  let last = performance.now();
  let dripTimer = 1;
  const lightOffset = SUN_DIR.clone().multiplyScalar(70);
  // 夕方のバス停：遊んでいるうちに日が沈んでいく（約6分）。空・日差し・霞みの色を、沈んだあとの色へ
  const dusk = DUSK ? {
    u: 0,
    sun0: sun.color.clone(), sun1: new THREE.Color(0xff5a3a),
    hz0: skyDome.material.uniforms.uHorizon.value.clone(), hz1: new THREE.Color(0.42, 0.27, 0.33),
    zn0: skyDome.material.uniforms.uZenith.value.clone(), zn1: new THREE.Color(0.02, 0.032, 0.085),
    ha0: skyDome.material.uniforms.uHalo.value.clone(), ha1: new THREE.Color(0.55, 0.3, 0.25),
    hemi0: hemi.color.clone(), hemi1: new THREE.Color(0x56649a),
    fog0: scene.fog.color.clone(), fog1: new THREE.Color(0x3a3448),
    clouds: scene.children.filter((o) => o.isSprite), cloud0: null, cloud1: new THREE.Color(0x6a5e66),
  } : null;
  if (dusk) dusk.cloud0 = dusk.clouds[0]?.material.color.clone();
  const texel = (SH * 2) / sun.shadow.mapSize.x;
  const lightBasis = new THREE.Matrix4().lookAt(new THREE.Vector3(), SUN_DIR.clone().negate(), new THREE.Vector3(0, 1, 0));
  const updateDusk = (dt) => {
    dusk.u = Math.min(1, dusk.u + dt / 360); // 約6分で暮れきる
    const u = dusk.u, e = u * u * (3 - 2 * u);
    SUN_DIR.set(-0.8, 0.12 - 0.16 * e, -0.58).normalize();
    lightOffset.copy(SUN_DIR).multiplyScalar(70);
    lightBasis.lookAt(new THREE.Vector3(), SUN_DIR.clone().negate(), new THREE.Vector3(0, 1, 0));
    lightInv.copy(lightBasis).invert();
    sun.intensity = 3.4 * (1 - THREE.MathUtils.smoothstep(u, 0.2, 0.75)) + 0.05;
    sun.color.lerpColors(dusk.sun0, dusk.sun1, e);
    const U = skyDome.material.uniforms;
    U.uHorizon.value.lerpColors(dusk.hz0, dusk.hz1, e);
    U.uZenith.value.lerpColors(dusk.zn0, dusk.zn1, e);
    U.uHalo.value.lerpColors(dusk.ha0, dusk.ha1, e);
    hemi.intensity = 1.9 - 1.15 * e;
    hemi.color.lerpColors(dusk.hemi0, dusk.hemi1, e);
    scene.fog.color.lerpColors(dusk.fog0, dusk.fog1, e);
    renderer.toneMappingExposure = 1.05 + 0.1 * e;
    // 入道雲も夕日が当たらなくなり、暮れ色に沈む
    for (const c of dusk.clouds) c.material.color.lerpColors(dusk.cloud0, dusk.cloud1, THREE.MathUtils.smoothstep(u, 0.25, 0.85));
    busStop.setEvening(u);
    bus?.setNight(e); // 暮れるほど、バスの車内灯の窓が明るく見える
  };
  const lightInv = lightBasis.clone().invert();
  if (dusk) busStop.setEvening(0);
  window.__game.dusk = dusk;
  const tmp = new THREE.Vector3(), grassCenter = new THREE.Vector3(), down = new THREE.Vector3();
  const blobQ = new THREE.Quaternion(), Z = new THREE.Vector3(0, 0, 1);

  function frame() {
    const now = performance.now();
    const dt = Math.min((now - last) / 1000, 1 / 30);
    last = now;
    globalUniforms.uTime.value += dt;

    if (started) {
      if (intro) updateIntro(dt);
      else rig.input(input.mouseDX, input.mouseDY, input.wheel);
      if (bus) bus.update(dt); // バスを先に動かし、貼りついたカエルを運ぶ
      // 夕方のバス停：日が沈んでいく。森の方からヒグラシ、暮れきるとコオロギ
      if (DUSK) {
        updateDusk(dt);
        higuT -= dt;
        if (higuT <= 0) {
          if (dusk.u < 0.6) sfx.higurashi((Math.random() - 0.5) * 1.2, (0.6 + Math.random() * 0.4) * (1 - dusk.u));
          if (dusk.u > 0.4) sfx.cricket((Math.random() - 0.5) * 1.4, Math.min(1, (dusk.u - 0.4) * 2.5));
          higuT = (dusk.u > 0.6 ? 2 : 6) + Math.random() * (dusk.u > 0.6 ? 3 : 10);
        }
      }
      if (city) {
        // 居酒屋の戸に近いほど、中の話し声が聞こえる
        sfx.cityAmbience(Math.max(0, 1 - Math.hypot(frog.pos.x - 0.4, frog.pos.z - 3) / 4));
        // バスが走り去ったら、人が通りを行き交いはじめる
        if (!cityPeople && (!bus || bus.gone || bus.x < -12)) { city.startPeople(sfx); cityPeople = true; }
        city.update(dt, frog.pos, camera.position);
        sfx.rain(city.rainAmount);
        // 水たまりを歩くと波紋が広がる
        puddleT -= dt;
        if (puddleT <= 0 && frog.state === 'stick' && frog.pos.y < 0.05 && frog.anim.move && puddleAt(frog.pos.x, frog.pos.z)) {
          fx.ripple(frog.pos.x, frog.pos.z, 0.12, 0.8, 1.0); puddleT = 0.35;
        }
      }
      frog.update(dt);
      if (input.pressed('KeyH')) helpEl.classList.toggle('hidden');
      if (input.pressed('KeyM')) sfx.toggleMute();
    }
    frogModel.root.position.copy(frog.pos);
    frogModel.root.quaternion.copy(frog.quat);
    frogModel.update(dt, frog.anim);
    minimap.update(frog.pos, frog.fwd, flies.flies);
    // 幼なじみ：話しかける・見送り
    if (npc) {
      npc.update(dt, frog.pos);
      bubble.update(npc.head);
      const d = npc.distanceTo(frog.pos);
      const near = d < 0.34 && frog.state !== 'air';
      talkHint.classList.toggle('show', started && near);
      if (started && near && (input.pressed('KeyF') || talkTap)) {
        narration.say(npc.talk(), { interrupt: true });
        bubble.show('ケロケロ');
      }
      talkTap = false;
      const onPath = pathFactor(frog.pos.x, frog.pos.z) > 0.3;
      if (started && onPath && frog.pos.z < -3.2 && !story.leaving1) {
        story.leaving1 = true;
        npc.croak();
        bubble.show('ケロ');
        narration.say(['背中のほうで、ケロ、とひとつだけ声がした。'], { interrupt: true });
      }
    }
    if (!leaving) {
      if (MAP === 'pond' && frog.pos.z < -15.5 && pathFactor(frog.pos.x, frog.pos.z) > 0.3) { leaving = true; goMap('?map=meadow&from=pond'); }
      else if (MAP === 'meadow' && frog.pos.z > 3.25 && Math.abs(frog.pos.x) < 0.7) { leaving = true; goMap('./?from=meadow'); }
      else if (MAP === 'meadow' && frog.pos.z < -3.25 && Math.abs(frog.pos.x) < 0.7) { leaving = true; goMap('?map=busstop&from=meadow'); }
      else if (MAP === 'busstop' && frog.pos.x > 4.45) { leaving = true; goMap('?map=meadow&from=busstop'); }
      // バスに貼りついたまま発車した：次のマップへ
      else if (bus && bus.phase === 'depart' && frog.platform === bus.part && bus.x < STOP_X - 7) { leaving = true; rideAway(); }
    }
    rig.update(dt, frog.pos, frog.up);

    // 影カメラをカエルに追従（テクセル単位でスナップしてチラつき防止）
    tmp.copy(frog.pos).applyMatrix4(lightInv);
    tmp.x = Math.round(tmp.x / texel) * texel;
    tmp.y = Math.round(tmp.y / texel) * texel;
    tmp.applyMatrix4(lightBasis);
    sun.target.position.copy(tmp);
    sun.position.copy(tmp).add(lightOffset);

    // 草の中心はカメラの少し前
    camera.getWorldDirection(grassCenter);
    grassCenter.y = 0;
    grassCenter.normalize().multiplyScalar(OPEN ? 2.2 : 6).add(camera.position);
    grass.update(grassCenter, frog.pos);
    pollen.update(camera.position, renderer.getPixelRatio() * innerHeight / 900 * 2.5);
    su.time.value += dt;
    fx.update(dt);
    if (slide) slide.update(dt);
    flies.update(dt, frog.pos);
    // カメラ近くの葉先からときどき雫が落ちる
    dripTimer -= dt;
    if (dripTimer <= 0 && plants.drips.length) {
      dripTimer = 0.25 + Math.random() * 0.6;
      const near = plants.drips.filter((p) => p.distanceToSquared(camera.position) < 225);
      if (near.length) {
        const p = near[Math.floor(Math.random() * near.length)];
        fx.drip(p);
        // 水面に落ちたころに小さな音
        if (p.y > WATER_Y && heightAt(p.x, p.z) < WATER_Y && p.distanceTo(camera.position) < 6) {
          setTimeout(() => sfx.drip(), Math.sqrt((2 * (p.y - WATER_Y)) / 9.8) * 1000);
        }
      }
    }

    // 接地影
    down.copy(frog.up).negate();
    const hit = collider.raycast(frog.pos, down, 0.8);
    if (hit) {
      blob.visible = true;
      blob.position.copy(hit.point).addScaledVector(hit.normal, 0.001);
      blob.quaternion.copy(blobQ.setFromUnitVectors(Z, hit.normal));
      const h = hit.distance - frog.radius;
      blob.material.opacity = THREE.MathUtils.clamp(1 - h / 0.25, 0, 1);
      blob.scale.setScalar(1 + h * 0.5);
    } else blob.visible = false;

    // HUD
    const showStamina = frog.stamina < 0.999 || frog.onWall;
    staminaEl.classList.toggle('show', showStamina);
    staminaEl.classList.toggle('low', frog.stamina < 0.25);
    arcEl.style.strokeDashoffset = `${113.1 * (1 - frog.stamina)}`;
    chargeEl.classList.toggle('show', frog.charging);
    chargeFill.style.width = `${frog.charge * 100}%`;
    statusEl.textContent = frog.state === 'swim' ? '泳いでいる' : frog.onWall ? '貼りついている' : '';

    composer.render();
    input.endFrame();
    requestAnimationFrame(frame);
  }
  frame();
}

init().catch((e) => {
  console.error(e);
  $('loading-text').textContent = `エラー: ${e.message}`;
});
