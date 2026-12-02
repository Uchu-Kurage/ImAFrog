// ナレーション（画面下の字幕）と、キャラクターの頭上の吹き出し
export class Narration {
  constructor() {
    this.el = document.createElement('div');
    this.el.id = 'narration';
    document.body.appendChild(this.el);
    this.queue = [];
    this.busy = false;
    this.token = 0;
  }

  // lines: 文字列の配列。「『』」で始まる行は心の声として少し色を変える
  say(lines, { interrupt = false } = {}) {
    if (interrupt) { this.queue = []; this.token++; this.busy = false; }
    this.queue.push(...lines);
    if (!this.busy) this.next();
  }

  get speaking() { return this.busy; }

  async next() {
    const line = this.queue.shift();
    if (line === undefined) { this.busy = false; this.el.classList.remove('show'); return; }
    this.busy = true;
    const tk = this.token;
    const voice = line.startsWith('『');
    this.el.classList.toggle('voice', voice);
    this.el.textContent = '';
    this.el.classList.add('show');
    // 一文字ずつ
    for (let i = 1; i <= line.length; i++) {
      if (tk !== this.token) return;
      this.el.textContent = line.slice(0, i);
      await wait(55);
    }
    await wait(Math.max(2200, line.length * 110));
    if (tk !== this.token) return;
    this.el.classList.remove('show');
    await wait(500);
    if (tk !== this.token) return;
    this.next();
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export class Bubble {
  constructor(camera) {
    this.camera = camera;
    this.el = document.createElement('div');
    this.el.className = 'bubble';
    document.body.appendChild(this.el);
    this.until = 0;
  }

  show(text, sec = 1.6) {
    this.el.textContent = text;
    this.el.classList.add('show');
    this.until = performance.now() + sec * 1000;
  }

  // 頭上のワールド座標 p を画面へ
  update(p) {
    if (performance.now() > this.until) { this.el.classList.remove('show'); return; }
    const v = p.clone().project(this.camera);
    const hidden = v.z > 1 || Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1.1;
    this.el.style.opacity = hidden ? '0' : '';
    this.el.style.left = `${(v.x * 0.5 + 0.5) * innerWidth}px`;
    this.el.style.top = `${(-v.y * 0.5 + 0.5) * innerHeight}px`;
  }
}
