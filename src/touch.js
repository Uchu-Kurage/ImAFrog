// スマホ用タッチ操作：左で移動スティック、右ドラッグで視点、ピンチで距離、ボタン類
import { HOP_TILT } from './input.js';

const STICK_R = 56;

export function setupTouch(input) {
  const root = document.createElement('div');
  root.id = 'touch';
  root.innerHTML = `
    <div id="touch-layer"></div>
    <div id="stick"><div id="stick-knob"></div></div>
    <button class="tbtn" id="btn-jump" aria-label="ジャンプ">ジャンプ</button>
    <button class="tbtn small" id="btn-hop" aria-label="ぴょんぴょん">ぴょん</button>
    <button class="tbtn small" id="btn-release" aria-label="手を離す">離す</button>
    <button class="tbtn small" id="btn-tongue" aria-label="舌">舌</button>
    <button class="tbtn tiny" id="btn-croak" aria-label="鳴く">鳴</button>
    <button class="tbtn tiny" id="btn-respawn" aria-label="スタートに戻る">↺</button>
  `;
  document.body.appendChild(root);

  const layer = root.querySelector('#touch-layer');
  const stickEl = root.querySelector('#stick');
  const knob = root.querySelector('#stick-knob');

  let stickId = null;
  const stickOrigin = { x: 0, y: 0 };
  const looks = new Map(); // pointerId -> {x, y}
  let pinchDist = 0;

  const pinchDistance = () => {
    const p = [...looks.values()];
    return Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
  };

  layer.addEventListener('pointerdown', (e) => {
    try { layer.setPointerCapture(e.pointerId); } catch { /* 合成イベント等 */ }
    if (stickId === null && e.clientX < innerWidth * 0.45) {
      stickId = e.pointerId;
      stickOrigin.x = e.clientX;
      stickOrigin.y = e.clientY;
      stickEl.style.left = `${e.clientX}px`;
      stickEl.style.top = `${e.clientY}px`;
      stickEl.classList.add('on');
      knob.style.transform = 'translate(-50%, -50%)';
      input.stick.active = true;
      input.stick.x = input.stick.y = 0;
    } else {
      looks.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (looks.size === 2) pinchDist = pinchDistance();
    }
  });

  layer.addEventListener('pointermove', (e) => {
    if (e.pointerId === stickId) {
      let dx = e.clientX - stickOrigin.x, dy = e.clientY - stickOrigin.y;
      const d = Math.hypot(dx, dy);
      if (d > STICK_R) { dx *= STICK_R / d; dy *= STICK_R / d; }
      knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
      // 少しのデッドゾーン
      const m = Math.max(0, Math.min(1, (Math.hypot(dx, dy) / STICK_R - 0.12) / 0.88));
      const a = Math.atan2(dy, dx);
      input.stick.x = Math.cos(a) * m;
      input.stick.y = -Math.sin(a) * m;
      stickEl.classList.toggle('hop', m > HOP_TILT); // 奥まで倒すと跳ねる：外周を光らせて知らせる
      return;
    }
    const p = looks.get(e.pointerId);
    if (!p) return;
    if (looks.size === 1) {
      input.mouseDX += (e.clientX - p.x) * 1.8;
      input.mouseDY += (e.clientY - p.y) * 1.8;
    }
    p.x = e.clientX;
    p.y = e.clientY;
    if (looks.size === 2) {
      const d = pinchDistance();
      input.wheel -= (d - pinchDist) * 4;
      pinchDist = d;
    }
  });

  const end = (e) => {
    if (e.pointerId === stickId) {
      stickId = null;
      input.stick.active = false;
      input.stick.x = input.stick.y = 0;
      stickEl.classList.remove('on', 'hop');
    }
    looks.delete(e.pointerId);
  };
  layer.addEventListener('pointerup', end);
  layer.addEventListener('pointercancel', end);

  // 押している間だけ有効なボタン
  const holdButton = (id, code) => {
    const b = root.querySelector(id);
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch { /* noop */ } input.press(code); b.classList.add('on'); });
    const up = () => { input.release(code); b.classList.remove('on'); };
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
  };
  holdButton('#btn-jump', 'Space');
  holdButton('#btn-release', 'KeyC');

  // ぴょんぴょんは切り替え式（親指が足りないので）
  const hop = root.querySelector('#btn-hop');
  hop.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (input.virtual.has('ShiftLeft')) { input.release('ShiftLeft'); hop.classList.remove('on'); }
    else { input.press('ShiftLeft'); hop.classList.add('on'); }
  });

  const tap = (id, code) => root.querySelector(id).addEventListener('pointerdown', (e) => {
    e.preventDefault(); input.press(code); setTimeout(() => input.release(code), 50);
  });
  tap('#btn-tongue', 'KeyE');
  tap('#btn-croak', 'KeyQ');

  const respawn = root.querySelector('#btn-respawn');
  respawn.addEventListener('pointerdown', (e) => { e.preventDefault(); input.press('KeyR'); setTimeout(() => input.release('KeyR'), 50); });

  // iOS のピンチズーム・ダブルタップ拡大を止める
  for (const ev of ['gesturestart', 'gesturechange', 'dblclick']) document.addEventListener(ev, (e) => e.preventDefault());

  return root;
}
