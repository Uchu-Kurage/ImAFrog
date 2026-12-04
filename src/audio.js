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
