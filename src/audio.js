// 効果音：すべて WebAudio で合成（音声ファイルなし）
export class Sfx {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  // ユーザー操作（クリック/タップ）の中で呼ぶ
  init() {
    if (!this.ctx) {
      const C = window.AudioContext || window.webkitAudioContext;
      if (!C) return;
      this.ctx = new C();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.7;
      this.master.connect(this.ctx.destination);
      const len = this.ctx.sampleRate;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    this.ctx.resume?.();
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.7;
    return this.muted;
  }

  get ok() { return this.ctx && this.ctx.state === 'running'; }

  env(gain, t, a, peak, d) {
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(peak, t + a);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  }

  // ケロッ・ケロッ（震えるのこぎり波を帯域通過）
  croak(pitch = 1) {
    if (!this.ok) return;
    const c = this.ctx, t0 = c.currentTime;
    for (const [dt, f0] of [[0, 210], [0.24, 180]]) {
      const f = f0 * pitch;
      const t = t0 + dt;
      const osc = c.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, t);
      osc.frequency.exponentialRampToValueAtTime(f * 0.75, t + 0.17);
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass'; bp.frequency.value = 750; bp.Q.value = 2.2;
      const am = c.createGain(); am.gain.value = 0.5;
      const lfo = c.createOscillator(); lfo.type = 'square'; lfo.frequency.value = 34;
      const lfoGain = c.createGain(); lfoGain.gain.value = 0.5;
      lfo.connect(lfoGain).connect(am.gain);
      const env = c.createGain();
      this.env(env, t, 0.012, 0.9, 0.17);
      osc.connect(bp).connect(am).connect(env).connect(this.master);
      osc.start(t); lfo.start(t);
      osc.stop(t + 0.25); lfo.stop(t + 0.25);
    }
  }

  splash(power = 1) {
    if (!this.ok) return;
    const c = this.ctx, t = c.currentTime;
    const src = c.createBufferSource(); src.buffer = this.noise;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2200, t); lp.frequency.exponentialRampToValueAtTime(350, t + 0.35);
    const env = c.createGain();
    this.env(env, t, 0.008, Math.min(0.6, 0.15 + power * 0.3), 0.38);
    src.connect(lp).connect(env).connect(this.master);
    src.start(t); src.stop(t + 0.5);
  }

  // 草の葉をはじく、かさっという音（バッタが跳ぶ）
  rustle() {
    if (!this.ok) return;
    const c = this.ctx, t = c.currentTime;
    const src = c.createBufferSource(); src.buffer = this.noise;
    const hp = c.createBiquadFilter(); hp.type = 'bandpass'; hp.frequency.value = 3800; hp.Q.value = 0.8;
    const env = c.createGain();
    this.env(env, t, 0.004, 0.12, 0.09);
    src.connect(hp).connect(env).connect(this.master);
    src.start(t, Math.random() * 0.5); src.stop(t + 0.14);
  }

  // バスのエンジン：低いうなりを鳴らし続け、音量と高さだけ毎フレーム変える
  engine(level, rev) {
    if (!this.ok) return;
    const c = this.ctx;
    if (!this.eng) {
      const o1 = c.createOscillator(); o1.type = 'sawtooth';
      const o2 = c.createOscillator(); o2.type = 'square';
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 260; lp.Q.value = 1.5;
      const src = c.createBufferSource(); src.buffer = this.noise; src.loop = true;
      const nf = c.createBiquadFilter(); nf.type = 'bandpass'; nf.frequency.value = 180; nf.Q.value = 0.7;
      const ng = c.createGain(); ng.gain.value = 0.5;
      const gain = c.createGain(); gain.gain.value = 0;
      o1.connect(lp); o2.connect(lp); src.connect(nf).connect(ng).connect(lp);
      lp.connect(gain).connect(this.master);
      o1.start(); o2.start(); src.start();
      this.eng = { o1, o2, gain, lp };
    }
    const t = c.currentTime, e = this.eng;
    const f = 34 + rev * 40;
    e.o1.frequency.setTargetAtTime(f, t, 0.3);
    e.o2.frequency.setTargetAtTime(f * 1.51, t, 0.3);
    e.lp.frequency.setTargetAtTime(180 + rev * 260, t, 0.3);
    e.gain.gain.setTargetAtTime(level * 0.22, t, 0.15);
  }

  // ドアの開け閉め：プシューという空気の音
  busDoor() {
    if (!this.ok) return;
    const c = this.ctx, t = c.currentTime;
    const src = c.createBufferSource(); src.buffer = this.noise; src.loop = true;
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2400;
    const env = c.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(0.16, t + 0.05);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 1.1);
    src.connect(hp).connect(env).connect(this.master);
    src.start(t); src.stop(t + 1.2);
  }

  // 人の足音：濡れた路面を踏む、こもった音
  step(level = 1) {
    if (!this.ok) return;
    const c = this.ctx, t = c.currentTime;
    const src = c.createBufferSource(); src.buffer = this.noise;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900 + Math.random() * 300;
    const env = c.createGain();
    this.env(env, t, 0.004, 0.25 * level, 0.08);
    src.connect(lp).connect(env).connect(this.master);
    src.start(t, Math.random() * 0.5); src.stop(t + 0.12);
  }

  // ヒグラシ：カナカナカナ…と、尻すぼみに下がっていく夕方の鳴き声（森の方から）
  higurashi(pan = 0, level = 1) {
    if (!this.ok) return;
    const c = this.ctx, t0 = c.currentTime;
    const p = c.createStereoPanner ? c.createStereoPanner() : null;
    const out = c.createGain(); out.gain.value = 0.06 * level;
    if (p) { p.pan.value = pan; out.connect(p).connect(this.master); } else out.connect(this.master);
    const n = 16 + Math.floor(Math.random() * 10), f0 = 4300 + Math.random() * 400;
    for (let i = 0; i < n; i++) {
      const t = t0 + i * 0.105;
      const k = 1 - i / n;
      const osc = c.createOscillator(); osc.type = 'sine';
      osc.frequency.setValueAtTime(f0 * (1 - i * 0.004), t);
      osc.frequency.exponentialRampToValueAtTime(f0 * (0.9 - i * 0.004), t + 0.08);
      // ジジッとしたざらつき（速い振幅のゆれ）
      const am = c.createGain(); am.gain.value = 0.5;
      const lfo = c.createOscillator(); lfo.frequency.value = 180; const lg = c.createGain(); lg.gain.value = 0.5;
      lfo.connect(lg).connect(am.gain);
      const env = c.createGain();
      this.env(env, t, 0.012, Math.max(0.05, Math.pow(k, 0.7)), 0.07);
      osc.connect(am).connect(env).connect(out);
      osc.start(t); lfo.start(t); osc.stop(t + 0.1); lfo.stop(t + 0.1);
    }
  }

  // 夜の街のざわめき：遠くの車の低いうなりと、居酒屋の中の話し声（近いほど聞こえる）
  cityAmbience(chatter) {
    if (!this.ok) return;
    const c = this.ctx, t = c.currentTime;
    if (!this.city) {
      const hum = c.createBufferSource(); hum.buffer = this.noise; hum.loop = true;
      const hl = c.createBiquadFilter(); hl.type = 'lowpass'; hl.frequency.value = 220;
      const hg = c.createGain(); hg.gain.value = 0.09;
      hum.connect(hl).connect(hg).connect(this.master); hum.start();
      const voice = c.createBufferSource(); voice.buffer = this.noise; voice.loop = true;
      const vb = c.createBiquadFilter(); vb.type = 'bandpass'; vb.frequency.value = 900; vb.Q.value = 1.4;
      const vm = c.createGain(); vm.gain.value = 0;
      const vg = c.createGain(); vg.gain.value = 0;
      voice.connect(vb).connect(vm).connect(vg).connect(this.master); voice.start();
      this.city = { vb, vm, vg };
    }
    const k = this.city;
    // 話し声らしく、音量と高さがゆらゆら変わる
    k.vm.gain.setTargetAtTime(0.4 + 0.6 * Math.random(), t, 0.08);
    k.vb.frequency.setTargetAtTime(650 + Math.random() * 700, t, 0.1);
    k.vg.gain.setTargetAtTime(0.1 * chatter, t, 0.3);
  }

  // 横断歩道の誘導音：ピヨ、と上がる短いさえずり
  piyo(level = 1) {
    if (!this.ok) return;
    const c = this.ctx, t = c.currentTime;
    const osc = c.createOscillator(); osc.type = 'sine';
    osc.frequency.setValueAtTime(2400, t);
    osc.frequency.exponentialRampToValueAtTime(3600, t + 0.08);
    const env = c.createGain();
    this.env(env, t, 0.005, 0.05 * level, 0.1);
    osc.connect(env).connect(this.master);
    osc.start(t); osc.stop(t + 0.14);
  }

  // 雨の音：細かなさーっという音。level は 0..1
  rain(level) {
    if (!this.ok) return;
    const c = this.ctx;
    if (!this.rainNode) {
      const src = c.createBufferSource(); src.buffer = this.noise; src.loop = true;
      const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1800;
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 7000;
      const g = c.createGain(); g.gain.value = 0;
      src.connect(hp).connect(lp).connect(g).connect(this.master); src.start();
      this.rainNode = g;
    }
    this.rainNode.gain.setTargetAtTime(0.12 * level, c.currentTime, 0.5);
  }

  // コオロギ：リリリ、と細かく震える高い音（日が暮れてから）
  cricket(pan = 0, level = 1) {
    if (!this.ok) return;
    const c = this.ctx, t0 = c.currentTime;
    const p = c.createStereoPanner ? c.createStereoPanner() : null;
    const out = c.createGain(); out.gain.value = 0.035 * level;
    if (p) { p.pan.value = pan; out.connect(p).connect(this.master); } else out.connect(this.master);
    for (let r = 0; r < 4; r++) {
      const t = t0 + r * 0.42;
      const osc = c.createOscillator(); osc.type = 'sine'; osc.frequency.value = 4600 + Math.random() * 200;
      const am = c.createGain(); am.gain.value = 0;
      const lfo = c.createOscillator(); lfo.type = 'square'; lfo.frequency.value = 32;
      const lg = c.createGain(); lg.gain.value = 0.5;
      const env = c.createGain();
      this.env(env, t, 0.01, 1, 0.22);
      lfo.connect(lg).connect(am.gain);
      osc.connect(am).connect(env).connect(out);
      osc.start(t); lfo.start(t); osc.stop(t + 0.25); lfo.stop(t + 0.25);
    }
  }

  drip() {
    if (!this.ok) return;
    const c = this.ctx, t = c.currentTime;
    const osc = c.createOscillator(); osc.type = 'sine';
    osc.frequency.setValueAtTime(900 + Math.random() * 500, t);
    osc.frequency.exponentialRampToValueAtTime(1800, t + 0.05);
    const env = c.createGain();
    this.env(env, t, 0.003, 0.05, 0.07);
    osc.connect(env).connect(this.master);
    osc.start(t); osc.stop(t + 0.1);
  }

  tongue() {
    if (!this.ok) return;
    const c = this.ctx, t = c.currentTime;
    const osc = c.createOscillator(); osc.type = 'sine';
    osc.frequency.setValueAtTime(1300, t);
    osc.frequency.exponentialRampToValueAtTime(260, t + 0.07);
    const env = c.createGain();
    this.env(env, t, 0.004, 0.18, 0.07);
    osc.connect(env).connect(this.master);
    osc.start(t); osc.stop(t + 0.1);
  }

  gulp() {
    if (!this.ok) return;
    const c = this.ctx, t = c.currentTime;
    for (const [dt, f] of [[0, 660], [0.08, 990]]) {
      const osc = c.createOscillator(); osc.type = 'triangle';
      osc.frequency.value = f;
      const env = c.createGain();
      this.env(env, t + dt, 0.005, 0.12, 0.12);
      osc.connect(env).connect(this.master);
      osc.start(t + dt); osc.stop(t + dt + 0.15);
    }
  }

  land(impact) {
    if (!this.ok || impact < 1.5) return;
    const c = this.ctx, t = c.currentTime;
    const osc = c.createOscillator(); osc.type = 'sine';
    osc.frequency.setValueAtTime(150, t);
    osc.frequency.exponentialRampToValueAtTime(55, t + 0.09);
    const env = c.createGain();
    this.env(env, t, 0.004, Math.min(0.45, impact * 0.05), 0.1);
    osc.connect(env).connect(this.master);
    osc.start(t); osc.stop(t + 0.15);
  }
}
