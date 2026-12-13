// 自動プレイテスト：決まった道順をカエルに歩かせ、遊びやすさの問題を記録し、決まった構図を撮る
//   npm run dev を起動した状態で:  node tools/playtest/run.mjs [シナリオ名,...]
//   結果: tools/playtest/out/report.json と out/*.png
import { chromium, devices } from 'playwright-core';
import fs from 'fs';
import path from 'path';

const URL = process.env.PLAYTEST_URL || 'http://localhost:5199/';
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const OUT = path.resolve('tools/playtest/out');
const ONLY = process.argv[2] ? process.argv[2].split(',') : null;
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ headless: true, executablePath: CHROME, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const report = { date: new Date().toISOString(), scenarios: [] };

async function openGame(query = '', ctxOpts = { viewport: { width: 1280, height: 720 } }) {
  const page = await (await browser.newContext(ctxOpts)).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const t0 = Date.now();
  await page.goto(URL + query);
  await page.waitForSelector('#start:not(.hidden)', { timeout: 150000 });
  const loadSec = (Date.now() - t0) / 1000;
  if (ctxOpts.hasTouch) await page.tap('#start'); else await page.click('#start');
  await page.waitForTimeout(6500); // スタート演出
  await page.evaluate(installHelpers);
  return { page, errors, loadSec };
}

// ページ内の補助関数：目的地へ向かって歩く・異常を記録する・FPS を測る
function installHelpers() {
  const g = window.__game;
  const F = g.frog;
  window.__pt = { issues: [], frames: 0, t0: performance.now() };
  const pt = window.__pt;
  const tick = () => { pt.frames++; requestAnimationFrame(tick); };
  tick();
  // 地面の下・範囲外の監視
  setInterval(() => {
    const p = F.pos;
    const h = g.heightAt(p.x, p.z);
    if (p.y < h - 0.06 && F.state !== 'swim') pt.issues.push({ kind: 'below-ground', at: [p.x, p.y, p.z].map((v) => +v.toFixed(2)) });
    if (!isFinite(p.x + p.y + p.z)) pt.issues.push({ kind: 'nan-position' });
  }, 250);
  // 目的地 (x,z) へ歩く。spd: 'walk' | 'hop'。timeout 秒で届かなければ stuck を記録
  window.__goto = (x, z, { timeout = 30, near = 0.12, hop = false, label = '', untilState = null } = {}) => new Promise((resolve) => {
    const keys = F.input.keys;
    keys.add('KeyW'); if (hop) keys.add('ShiftLeft');
    const t0 = performance.now();
    let best = Infinity, lastImprove = t0;
    const id = setInterval(() => {
      const dx = x - F.pos.x, dz = z - F.pos.z, d = Math.hypot(dx, dz);
      g.rig.yaw = Math.atan2(-dx, -dz); g.rig.pitch = 0.3;
      const now = performance.now();
      if (d < best - 0.01) { best = d; lastImprove = now; }
      const done = d < near || (untilState && F.state === untilState), stuck = now - lastImprove > 4000, over = now - t0 > timeout * 1000;
      if (done || stuck || over) {
        clearInterval(id); keys.delete('KeyW'); keys.delete('ShiftLeft');
        if (!done) pt.issues.push({ kind: stuck ? 'stuck' : 'timeout', label, to: [x, z], at: [F.pos.x, F.pos.y, F.pos.z].map((v) => +v.toFixed(2)), dist: +d.toFixed(2), state: F.state });
        resolve({ ok: done, sec: (now - t0) / 1000, dist: d });
      }
    }, 100);
  });
  window.__fps = () => { const s = (performance.now() - pt.t0) / 1000; const f = pt.frames / s; pt.frames = 0; pt.t0 = performance.now(); return +f.toFixed(1); };
}

async function shot(page, name) {
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
}

// 決まった構図（ワールド座標のカメラ位置→注視点）
// rel = true なら y は地面からの高さ
async function vista(page, name, pos, look, rel = false) {
  await page.evaluate(([p, l, rel]) => {
    const g = window.__game; g.__rigUpdate = g.__rigUpdate || g.rig.update; g.rig.update = () => {};
    const y = (q) => (rel ? g.heightAt(q[0], q[2]) : 0) + q[1];
    g.camera.up.set(0, 1, 0); g.camera.position.set(p[0], y(p), p[2]); g.camera.lookAt(l[0], y(l), l[2]);
  }, [pos, look, rel]);
  await page.waitForTimeout(500);
  await shot(page, name);
  await page.evaluate(() => { const g = window.__game; g.rig.update = g.__rigUpdate; });
}

const scenarios = {
  // 池の縁を一周（砂利の帯の上の目印を順にたどる）
  async rim(page) {
    const pts = await page.evaluate(() => {
      const g = window.__game, out = [];
      for (let k = 0; k < 12; k++) {
        const a = Math.PI / 2 + (k / 12) * Math.PI * 2;
        let r = 1; while (r < 5 && g.pondDistance(Math.cos(a) * r, Math.sin(a) * r) < 2.45) r += 0.02;
        out.push([Math.cos(a) * r, Math.sin(a) * r]);
      }
      return out;
    });
    const legs = [];
    for (const [i, [x, z]] of pts.entries()) legs.push(await page.evaluate(([x, z, i]) => window.__goto(x, z, { timeout: 25, hop: true, label: `rim-${i}` }), [x, z, i]));
    await shot(page, 'rim-end');
    return { legs: legs.filter((l) => l.ok).length + '/' + legs.length };
  },
  // 泳いで幼なじみのところへ行き、調べる
  async npc(page) {
    const n = await page.evaluate(() => window.__game.npc.pos.toArray());
    await page.evaluate(() => { const F = window.__game.frog; F.respawn(0.15, 1.9, { x: 0, y: 0, z: -1 }); });
    await page.waitForTimeout(800);
    const r = await page.evaluate(([x, z]) => window.__goto(x, z, { timeout: 40, near: 0.28, label: 'to-npc' }), [n[0], n[2]]);
    await page.waitForTimeout(400);
    const hint = await page.evaluate(() => document.getElementById('talk-hint').classList.contains('show'));
    await page.keyboard.press('KeyF');
    await page.waitForTimeout(2500);
    const text = await page.evaluate(() => document.getElementById('narration').textContent);
    await shot(page, 'npc');
    return { reached: r.ok, sec: +r.sec.toFixed(1), hintShown: hint, narration: text };
  },
  // 丸太を登って筧に入り、池に着水する
  async slide(page) {
    const ramp = await page.evaluate(() => { const s = window.__game.slide.ramp; return [s.bot.x, s.bot.z, s.top.x, s.top.z]; });
    // プレイヤーがねらうように、丸太の下端の手前（丸太の延長線上）へ寄ってから登る
    await page.evaluate(([x, z]) => { const F = window.__game.frog; F.respawn(x + 0.25, z + 0.25, { x: -1, y: 0, z: -1 }); }, ramp);
    await page.waitForTimeout(800);
    const [bx, bz, tx, tz] = ramp, L = Math.hypot(tx - bx, tz - bz);
    const a = await page.evaluate(([x, z]) => window.__goto(x, z, { timeout: 15, near: 0.06, label: 'to-ramp' }), [bx - (tx - bx) / L * 0.15, bz - (tz - bz) / L * 0.15]);
    // 丸太の上端の先（筧の中）まで進む
    const b = await page.evaluate(([bx, bz, tx, tz]) => window.__goto(tx + (tx - bx) * 0.08, tz + (tz - bz) * 0.08, { timeout: 45, near: 0.05, label: 'climb-ramp', untilState: 'slide' }), ramp);
    const states = await page.evaluate(() => new Promise((res) => {
      const F = window.__game.frog, seen = new Set(); const t0 = performance.now();
      const id = setInterval(() => { seen.add(F.state); if (performance.now() - t0 > 6000) { clearInterval(id); res([...seen]); } }, 100);
    }));
    await shot(page, 'slide-after');
    return { toRamp: a.ok, climbSec: +b.sec.toFixed(1), slid: states.includes('slide') || b.dist < 0.05, splashed: states.includes('swim'), states };
  },
  // 割れ目を抜けて隠し部屋へ
  async tunnel(page) {
    const t = await page.evaluate(() => { const g = window.__game; return { e: g.tunnel.entrance, r: g.tunnel.room }; });
    await page.evaluate(([x, z]) => { const F = window.__game.frog; F.respawn(x - 0.35, z, { x: 1, y: 0, z: 0 }); }, [t.e.x, t.e.z]);
    await page.waitForTimeout(800);
    const a = await page.evaluate(([x, z]) => window.__goto(x, z, { timeout: 20, near: 0.08, label: 'to-tunnel' }), [t.e.x, t.e.z]);
    const b = await page.evaluate(([x, z]) => window.__goto(x, z, { timeout: 40, near: 0.15, hop: true, label: 'through-tunnel' }), [t.r.x, t.r.z]);
    await shot(page, 'tunnel-room');
    return { toEntrance: a.ok, reachedRoom: b.ok, sec: +(a.sec + b.sec).toFixed(1) };
  },
  // 北の小道から草原へ
  async exit(page) {
    await page.evaluate(() => { const F = window.__game.frog; F.respawn(0, -2.4, { x: 0, y: 0, z: -1 }); });
    await page.waitForTimeout(800);
    const r = await page.evaluate(() => new Promise(async (res) => {
      const g = window.__game;
      for (const z of [-3, -4.5, -6, -7.5, -9, -10.5, -12, -13.5, -15, -16.4]) {
        const x = Math.sin(z * 0.35) * 0.35;
        const o = await window.__goto(x, z, { timeout: 25, near: 0.2, hop: true, label: `path${z}` });
        if (!o.ok) return res({ ok: false, z });
      }
      res({ ok: true });
    })).catch((e) => ({ ok: /navigation|destroyed/.test(e.message) })); // 途中で草原へ移った
    await page.waitForTimeout(3000);
    return { reachedEnd: r.ok, toMeadow: page.url().includes('map=meadow') };
  },
  // バス停：自動販売機をよじ登ってレバーの上のアマガエルに会い、停まったバスに跳びついて乗っていく
  async busstop(page) {
    await vista(page, 'v-bus-overview', [1.6, 1.3, -2.2], [-1.2, 0.6, 0.6]);
    await vista(page, 'v-bus-forest', [0.5, 0.35, -0.2], [-0.5, 1.0, 4]);
    await vista(page, 'v-bus-frogeye', [0.2, 0.2, 0.1], [-2, 0.5, -0.6]);
    await vista(page, 'v-bus-road', [3.5, 0.3, 0.5], [-6, 0.4, -2.5]);
    await page.evaluate(() => { const b = window.__game.bus; b.t = b.T.gone + b.T.arrive - 0.4; });
    await page.waitForTimeout(1500);
    await vista(page, 'v-bus-bus', [2.6, 0.6, 1.6], [-1, 1.4, -2]);
    await vista(page, 'v-bus-bus-low', [0.9, 0.22, -0.6], [-1.5, 0.7, -1.1]);
    await page.evaluate(() => { window.__game.bus.t = 0; });
    const npcPos = await page.evaluate(() => { const n = window.__game.npc.pos; return [n.x, n.y, n.z]; });
    await vista(page, 'v-bus-vmfrog', [npcPos[0] + 0.12, npcPos[1] + 0.06, npcPos[2] - 0.18], [npcPos[0], npcPos[1], npcPos[2]]);
    // 自販機の前まで歩き、前面をよじ登る
    const climb = await page.evaluate(async ([nx, ny, nz]) => {
      const g = window.__game, F = g.frog;
      await window.__goto(nx + 0.07, nz - 0.12, { timeout: 30, near: 0.04, label: 'to-vm' });
      const keys = F.input.keys; keys.add('KeyW');
      const t0 = performance.now();
      let maxY = 0;
      while (performance.now() - t0 < 25000) {
        g.rig.yaw = Math.PI; g.rig.pitch = 0.3; // レバーの横をまっすぐ登る
        maxY = Math.max(maxY, F.pos.y);
        if (g.npc.distanceTo(F.pos) < 0.3) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      keys.delete('KeyW');
      await new Promise((r) => setTimeout(r, 300));
      const hint = document.getElementById('talk-hint').classList.contains('show');
      F.input.justPressed.add('KeyF');
      await new Promise((r) => setTimeout(r, 400));
      return { reached: g.npc.distanceTo(F.pos) < 0.34, maxY: +maxY.toFixed(2), sec: +((performance.now() - t0) / 1000).toFixed(1), hint, narration: document.getElementById('narration').textContent };
    }, npcPos);
    await shot(page, 'busstop-vm');
    // 停まって車体を低くしたバスへ、縁石から歩いて貼りつけるか
    const walkOn = await page.evaluate(async () => {
      const g = window.__game, F = g.frog, bus = g.bus;
      bus.t = bus.T.gone + bus.T.arrive + 2.5;
      await new Promise((r) => setTimeout(r, 1500));
      F.respawn(0.2, -0.82, { x: 0, y: 0, z: -1 }, 0.2);
      g.rig.yaw = 0; g.rig.pitch = 0.25;
      await new Promise((r) => setTimeout(r, 600));
      F.input.keys.add('KeyW');
      let on = false;
      for (let i = 0; i < 40 && !on; i++) { await new Promise((r) => setTimeout(r, 100)); on = F.platform === bus.part; }
      F.input.keys.delete('KeyW');
      const out = { on, kneel: +bus.kneel.toFixed(2) };
      F.respawn(0.2, 0.3, { x: 0, y: 0, z: -1 }, 0.2);
      bus.t = 0;
      await new Promise((r) => setTimeout(r, 500));
      return out;
    });
    // バスを停留所に呼び、縁石から跳びつく
    const ride = await page.evaluate(async () => {
      const g = window.__game, F = g.frog, bus = g.bus;
      bus.t = bus.T.gone + bus.T.arrive + 0.5;
      await new Promise((r) => setTimeout(r, 600));
      F.respawn(0.2, -0.84, { x: 0, y: 0, z: -1 }, 0.2);
      g.rig.yaw = 0; g.rig.pitch = 0.25;
      await new Promise((r) => setTimeout(r, 800));
      const keys = F.input.keys;
      keys.add('KeyW'); keys.add('Space');
      await new Promise((r) => setTimeout(r, 450));
      keys.delete('Space');
      let onBus = false;
      for (let i = 0; i < 30 && !onBus; i++) { await new Promise((r) => setTimeout(r, 100)); onBus = F.platform === bus.part; }
      keys.delete('KeyW');
      // 少し登ってから、発車を待つ
      bus.t = bus.T.gone + bus.T.arrive + bus.T.dwell - 2;
      let stayed = onBus;
      for (let i = 0; i < 40; i++) { await new Promise((r) => setTimeout(r, 100)); if (bus.phase === 'depart' && F.platform !== bus.part) stayed = false; }
      return { onBus, stayed, busX: +bus.x.toFixed(1), frogX: +F.pos.x.toFixed(1) };
    });
    await shot(page, 'busstop-ride');
    await page.waitForTimeout(5000);
    ride.toCity = page.url().includes('map=city');
    return { climb, walkOn, ride };
  },
  // 夜の街：バスを降りて、バスが走り去り、人が歩きだす。水たまりを歩くと波紋。居酒屋の壁とネオン看板を登る
  async city(page) {
    await shot(page, 'city-arrive');
    await page.waitForTimeout(9000); // バスが去り、人が歩きだすまで
    await vista(page, 'v-city-street', [-4.5, 0.25, -0.2], [4, 1.6, 0.6]);
    await vista(page, 'v-city-izakaya', [0.4, 0.3, 0.4], [0.4, 1.6, 3]);
    await vista(page, 'v-city-puddle', [-1.6, 0.06, 0.2], [0.6, 0.9, -0.6]);
    await vista(page, 'v-city-frog', [-0.3, 0.08, -0.2], [-0.6, 0.05, -0.4]);
    await vista(page, 'v-city-high', [6, 3.2, -2.2], [-2, 1.2, 0.8]);
    const r = await page.evaluate(async () => {
      const g = window.__game, F = g.frog, out = {};
      for (let i = 0; i < 120 && !g.bus.gone; i++) await new Promise((r) => setTimeout(r, 100));
      out.busGone = !!g.bus.gone;
      await new Promise((r) => setTimeout(r, 1500));
      // 水たまり（-0.6, -0.4）を歩いて横切る
      await window.__goto(-2.0, -0.4, { timeout: 25, near: 0.1, hop: true, label: 'to-puddle' });
      const n0 = g.scene.children.length;
      await window.__goto(0.8, -0.4, { timeout: 20, near: 0.1, label: 'through-puddle' });
      // 居酒屋の前へ行き、壁をよじ登る
      await window.__goto(1.7, 2.8, { timeout: 25, near: 0.08, hop: true, label: 'to-izakaya' });
      F.input.keys.add('KeyW');
      let maxY = 0;
      for (let i = 0; i < 80; i++) { g.rig.yaw = Math.PI; g.rig.pitch = 0.3; maxY = Math.max(maxY, F.pos.y); await new Promise((r) => setTimeout(r, 100)); }
      F.input.keys.delete('KeyW');
      out.wallClimbY = +maxY.toFixed(2);
      // 歩道の自転車：後輪の面を登れるか（スポークの間をすり抜けないか）
      F.respawn(1.85, -1.9, { x: 0, y: 0, z: -1 }, 0.14);
      await new Promise((r) => setTimeout(r, 600));
      F.input.keys.add('KeyW');
      let bikeY = 0;
      for (let i = 0; i < 60; i++) { g.rig.yaw = 0; g.rig.pitch = 0.3; bikeY = Math.max(bikeY, F.pos.z > -2.75 ? F.pos.y : 0); await new Promise((r) => setTimeout(r, 100)); }
      F.input.keys.delete('KeyW');
      out.bikeClimbY = +bikeY.toFixed(2);
      // 路地の奥（裸電球の裏口）まで入れるか
      F.respawn(-10.5, 2.0, { x: 0, y: 0, z: 1 }, 0.14);
      await new Promise((r) => setTimeout(r, 500));
      await window.__goto(-10.5, 9.5, { timeout: 30, near: 0.3, hop: true, label: 'alley' });
      out.alleyZ = +F.pos.z.toFixed(2);
      return out;
    });
    await shot(page, 'city-climb');
    return r;
  },
  // 草原：ぐるりと歩いて、南の岩の間から池へ帰る
  async meadow(page) {
    await vista(page, 'v-meadow-up', [0.3, 0.12, 1.2], [3, 4, -8], true);
    await vista(page, 'v-meadow-grass', [0, 0.45, 2.2], [0, 0.1, -1], true);
    // バッタ：跳ねて近づくと逃げる。そっと歩いて近づけば舌で捕まえられる
    const bugs = await page.evaluate(async () => {
      const g = window.__game, F = g.frog, fl = g.flies;
      const hop = () => fl.flies.filter((f) => f.kind === 'hopper' && f.alive && !f.air);
      const near = () => hop().sort((a, b) => a.pos.distanceTo(F.pos) - b.pos.distanceTo(F.pos))[0];
      const out = { hoppers: hop().length };
      // 跳ねて突進
      let h = near(); const p0 = h.pos.clone();
      await window.__goto(h.pos.x, h.pos.z, { timeout: 8, near: 0.12, hop: true, label: 'rush' });
      out.rushFled = h.pos.distanceTo(p0) > 0.15;
      // そっと歩いて近づき、正面に来たら舌
      const caught0 = F.caught;
      for (let k = 0; k < 4 && F.caught === caught0; k++) {
        await new Promise((r) => setTimeout(r, 2500));
        h = near();
        const t = h.pos.clone();
        const dx = t.x - F.pos.x, dz = t.z - F.pos.z, d = Math.hypot(dx, dz);
        if (d > 0.13) await window.__goto(t.x - dx / d * 0.09, t.z - dz / d * 0.09, { timeout: 25, near: 0.03, label: 'stalk' });
        g.rig.yaw = Math.atan2(-(h.pos.x - F.pos.x), -(h.pos.z - F.pos.z));
        F.input.keys.add('KeyW'); await new Promise((r) => setTimeout(r, 120)); F.input.keys.delete('KeyW');
        F.input.justPressed.add('KeyE');
        await new Promise((r) => setTimeout(r, 600));
      }
      out.stalkCaught = F.caught > caught0;
      return out;
    });
    const legs = [];
    for (const [x, z] of [[0, 0], [2.2, -1], [0, -2.5], [-2.2, -1], [-1.5, 1.8], [0, 2.4]]) {
      legs.push(await page.evaluate(([x, z]) => window.__goto(x, z, { timeout: 30, near: 0.2, hop: true, label: `meadow ${x},${z}` }), [x, z]));
    }
    await shot(page, 'meadow');
    await page.evaluate(() => window.__goto(0, 3.4, { timeout: 20, near: 0.1, label: 'meadow-exit' }));
    await page.waitForTimeout(3000);
    return { bugs, legs: legs.filter((l) => l.ok).length + '/' + legs.length, backToPond: !page.url().includes('map=meadow') };
  },
  // 決まった構図（自然らしさの確認用）
  async vistas(page) {
    await vista(page, 'v-pond-overview', [0.4, 1.6, 3.2], [0, 0, 0]);
    await vista(page, 'v-pond-low', [0.2, 0.2, 2.2], [0, 0.12, -1.5]);
    await vista(page, 'v-north-light', [0, 0.1, 1.2], [0, 0.4, -4]);
    await vista(page, 'v-west-slide', [-1.2, 0.5, 1.2], [-2.8, 0.4, -0.3]);
    await vista(page, 'v-east-tunnel', [1.4, 0.35, 0.8], [2.9, 0.15, 0.3]);
    await vista(page, 'v-south-start', [0.3, 0.35, 0.6], [0.15, 0.1, 2.4]);
    return {};
  },
};

async function runSet(label, query, names, ctxOpts) {
  const { page, errors, loadSec } = await openGame(query, ctxOpts);
  for (const name of names) {
    if (ONLY && !ONLY.includes(name)) continue;
    const t0 = Date.now();
    await page.evaluate(() => { window.__pt.issues = []; window.__fps(); });
    let result;
    try { result = await scenarios[name](page); } catch (e) { result = { error: e.message }; }
    const extra = await page.evaluate(() => (window.__fps ? { fps: window.__fps(), issues: window.__pt.issues } : { fps: null, issues: [] })).catch(() => ({ fps: null, issues: [] }));
    report.scenarios.push({ set: label, name, sec: (Date.now() - t0) / 1000, ...result, ...extra });
    console.log(`[${label}] ${name}`, JSON.stringify({ ...result, fps: extra.fps, issues: extra.issues.length }));
    if (name === 'exit' || name === 'meadow') break; // 別のマップへ移るので以降は別ページで
  }
  report.scenarios.push({ set: label, name: 'load', loadSec, errors });
  await page.context().close();
}

// タッチ操作：実際の指の動き（CDP のタッチイベント）でスティック・ジャンプ・ぴょんを試す
async function touchControls(page, shotName = 'mobile-touch') {
  const cdp = await page.context().newCDPSession(page);
  const fingers = new Map();
  const send = (type) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [...fingers.entries()].map(([id, [x, y]]) => ({ id, x, y })) });
  const down = async (id, x, y) => { fingers.set(id, [x, y]); await send('touchStart'); };
  const move = async (id, x, y) => { fingers.set(id, [x, y]); await send('touchMove'); };
  const up = async (id) => { fingers.delete(id); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [...fingers.entries()].map(([i, [x, y]]) => ({ id: i, x, y })) }); };
  const st = () => page.evaluate(() => { const F = window.__game.frog; return { x: F.pos.x, y: F.pos.y, z: F.pos.z, state: F.state }; });
  const center = (sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, sel);
  const vw = page.viewportSize();
  // 各テストはスタート地点から（前のテストで岩壁に寄っていても影響しないように）
  const reset = async () => { await page.evaluate(() => { const g = window.__game, F = g.frog; F.respawn(F.spawn.x, F.spawn.z, { x: 0, y: 0, z: -1 }, F.spawnY); F.input.keys.clear(); g.rig.yaw = 0; }); await page.waitForTimeout(600); };
  const out = {};
  // ボタンが画面内に収まり、指で押せる大きさで、互いに重なっていないか
  out.buttons = await page.evaluate(() => {
    const bs = [...document.querySelectorAll('#touch .tbtn')].map((b) => ({ id: b.id, r: b.getBoundingClientRect() }));
    const bad = [];
    for (const { id, r } of bs) {
      if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) bad.push(id + ':outside');
      if (Math.min(r.width, r.height) < 36) bad.push(id + ':small');
    }
    for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) {
      const a = bs[i].r, b = bs[j].r;
      if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) bad.push(bs[i].id + 'x' + bs[j].id);
    }
    return bad.length ? bad : 'ok';
  });
  // スティックを前に倒して2秒歩く
  const s0 = await st();
  const sx = vw.width * 0.18, sy = vw.height * 0.7;
  await down(1, sx, sy);
  for (let i = 1; i <= 5; i++) await move(1, sx, sy - i * 7);
  await page.waitForTimeout(2000);
  await up(1);
  const s1 = await st();
  out.stickWalk = +Math.hypot(s1.x - s0.x, s1.z - s0.z).toFixed(2);
  // スティックを奥まで倒すと自動で跳ねる（ぴょんボタンなし）
  await reset();
  const f0 = await st();
  await down(1, sx, sy);
  for (let i = 1; i <= 6; i++) await move(1, sx, sy - i * 12);
  let autoAir = false;
  for (let i = 0; i < 40; i++) { await page.waitForTimeout(50); if ((await st()).state === 'air') autoAir = true; }
  await up(1);
  const f1 = await st();
  out.fullTilt = { air: autoAir, dist: +Math.hypot(f1.x - f0.x, f1.z - f0.z).toFixed(2) };
  // ジャンプボタンを0.5秒押して離す（溜めジャンプ）
  await page.waitForTimeout(400);
  const [jx, jy] = await center('#btn-jump');
  const y0 = (await st()).y;
  await down(2, jx, jy);
  await page.waitForTimeout(500);
  await up(2);
  let peak = y0, air = false;
  for (let i = 0; i < 20; i++) { await page.waitForTimeout(40); const s = await st(); peak = Math.max(peak, s.y); if (s.state === 'air') air = true; }
  out.jump = { air, rise: +(peak - y0).toFixed(3) };
  await page.waitForTimeout(1200);
  // ぴょん（切り替え）＋スティックで跳ねて進む。もう一度押して解除（水に落ちていると泳ぐので、歩きより速く進んだかで判定）
  await reset();
  const [hx, hy] = await center('#btn-hop');
  await down(3, hx, hy); await up(3);
  const h0 = await st();
  await down(1, sx, sy);
  for (let i = 1; i <= 5; i++) await move(1, sx + i * 10, sy - i * 8);
  let hopAir = false;
  for (let i = 0; i < 40; i++) { await page.waitForTimeout(50); if ((await st()).state === 'air') hopAir = true; }
  await up(1);
  await down(3, hx, hy); await up(3);
  const h1 = await st();
  out.hop = { air: hopAir, dist: +Math.hypot(h1.x - h0.x, h1.z - h0.z).toFixed(2) };
  out.hopOff = await page.evaluate(() => !window.__game.frog.input.virtual.has('ShiftLeft'));
  // 右側をドラッグして視点が回るか
  const yaw0 = await page.evaluate(() => window.__game.rig.yaw);
  await down(4, vw.width * 0.7, vw.height * 0.4);
  for (let i = 1; i <= 6; i++) await move(4, vw.width * 0.7 - i * 15, vw.height * 0.4);
  await up(4);
  await page.waitForTimeout(200);
  out.look = +Math.abs((await page.evaluate(() => window.__game.rig.yaw)) - yaw0).toFixed(2);
  out.ok = out.buttons === 'ok' && out.stickWalk > 0.1 && out.fullTilt.dist > out.stickWalk * 2.5 && out.jump.air && out.hop.dist > out.stickWalk * 2.5 && out.hopOff && out.look > 0.05;
  await shot(page, shotName);
  return out;
}

await runSet('pc', '', ['vistas', 'rim', 'npc', 'slide', 'tunnel']);
if (!ONLY || ONLY.includes('exit')) await runSet('pc', '', ['exit']);
if (!ONLY || ONLY.includes('meadow')) await runSet('meadow', '?map=meadow', ['meadow']);
if (!ONLY || ONLY.includes('busstop')) await runSet('busstop', '?map=busstop', ['busstop']);
if (!ONLY || ONLY.includes('city')) await runSet('city', '?map=city&from=bus', ['city']);
// スマホでバス停・夜の街の重さ
for (const [m, q] of [['mobile-busstop', '?map=busstop'], ['mobile-city', '?map=city']]) {
  if (ONLY && !ONLY.includes(m)) continue;
  const { page, errors, loadSec } = await openGame(q, { ...devices['iPhone 13 landscape'] });
  const fps = await page.evaluate(() => new Promise((r) => setTimeout(() => r(window.__fps()), 3000)));
  await shot(page, m);
  report.scenarios.push({ set: m, name: 'start', loadSec, fps, errors });
  console.log(`[${m}] start`, JSON.stringify({ loadSec, fps, errors: errors.length }));
  await page.context().close();
}
if (!ONLY || ONLY.includes('mobile')) {
  const { page, errors, loadSec } = await openGame('', { ...devices['iPhone 13 landscape'] });
  const fps = await page.evaluate(() => new Promise((r) => setTimeout(() => r(window.__fps()), 3000)));
  await shot(page, 'mobile-start');
  report.scenarios.push({ set: 'mobile', name: 'start', loadSec, fps, errors });
  console.log('[mobile] start', JSON.stringify({ loadSec, fps, errors: errors.length }));
  const touch = await touchControls(page);
  report.scenarios.push({ set: 'mobile', name: 'touch', ...touch });
  console.log('[mobile] touch', JSON.stringify(touch));
  await page.context().close();
  const pt = await openGame('', { ...devices['iPhone 13'] });
  const touchP = await touchControls(pt.page, 'mobile-touch-portrait');
  report.scenarios.push({ set: 'mobile-portrait', name: 'touch', ...touchP });
  console.log('[mobile-portrait] touch', JSON.stringify(touchP));
  await pt.page.context().close();
}
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
await browser.close();
console.log('report:', path.join(OUT, 'report.json'));
