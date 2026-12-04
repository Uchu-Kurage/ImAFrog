export const HOP_TILT = 0.85;
export const IS_TOUCH = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0 && !matchMedia('(pointer: fine)').matches;

export class Input {
  constructor(dom) {
    this.keys = new Set();
    this.virtual = new Set(); // タッチボタンが押しているキー
    this.justPressed = new Set();
    this.stick = { x: 0, y: 0, active: false };
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.wheel = 0;
    this.locked = false;

    addEventListener('keydown', (e) => {
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      if (!this.keys.has(e.code)) this.justPressed.add(e.code);
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => { this.keys.clear(); this.virtual.clear(); });
    addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    });
    addEventListener('mousedown', (e) => { if (this.locked && e.button === 0) this.justPressed.add('Mouse0'); });
    addEventListener('wheel', (e) => { this.wheel += e.deltaY; }, { passive: true });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === dom;
    });
    this.dom = dom;
  }

  lock() {
    if (IS_TOUCH) return;
    try { this.dom.requestPointerLock?.()?.catch?.(() => {}); } catch { /* 非対応環境 */ }
  }

  down(code) { return this.keys.has(code) || this.virtual.has(code); }
  pressed(code) { return this.justPressed.has(code); }

  press(code) { this.justPressed.add(code); this.virtual.add(code); }
  release(code) { this.virtual.delete(code); }

  // ぴょんぴょん：Shift か、スティックを奥まで倒しているとき（スマホは倒し加減で歩きと跳ねを切り替え）
  hopHeld() {
    if (this.down('ShiftLeft') || this.down('ShiftRight')) return true;
    return this.stick.active && Math.hypot(this.stick.x, this.stick.y) > HOP_TILT;
  }

  axis() {
    if (this.stick.active) return { x: this.stick.x, y: this.stick.y };
    const k = this.keys;
    return {
      x: (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0),
      y: (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0),
    };
  }

  endFrame() {
    this.justPressed.clear();
    this.mouseDX = this.mouseDY = this.wheel = 0;
  }
}
