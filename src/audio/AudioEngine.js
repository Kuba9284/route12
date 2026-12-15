import { faderGain, mulberry32 } from './audioMath.js';

/**
 * Web Audio context, mixer and a small toolkit of procedural one-shot sounds. There are no audio files in this
 * build: every sound is synthesised from oscillators and filtered noise.
 *
 * Signal flow:  voices -> bus (engine | environment | interior | effects) -> sim gain (muted while paused)
 *                                                                              -> master -> limiter -> speakers
 *               ui sounds ----------------------------------------------------> master
 * Browsers keep the context suspended until the first click or key press; `locked` tells the UI.
 */
export class AudioEngine {
  constructor(settings = null) {
    this.settings = settings;
    const AC = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
    this.supported = !!AC;
    this.ctx = null; this.paused = false; this.voices = 0; this.rnd = mulberry32(1234);
    if (!AC) return;
    const c = this.ctx = new AC({ latencyHint: 'interactive' });
    this.master = c.createGain();
    this.limiter = c.createDynamicsCompressor();
    Object.assign(this.limiter, {});
    this.limiter.threshold.value = -9; this.limiter.knee.value = 10; this.limiter.ratio.value = 8; this.limiter.attack.value = 0.003; this.limiter.release.value = 0.2;
    this.analyser = c.createAnalyser(); this.analyser.fftSize = 2048; this.analyser.smoothingTimeConstant = 0;
    this.master.connect(this.limiter); this.limiter.connect(c.destination); this.limiter.connect(this.analyser);
    this.simGain = c.createGain(); this.simGain.connect(this.master);
    this.buses = {};
    for (const name of ['engine', 'environment', 'interior', 'effects']) { const g = c.createGain(); g.connect(this.simGain); this.buses[name] = g; }
    this.ui = c.createGain(); this.ui.connect(this.master);
    this._makeNoise();
    this.applyVolumes();
    if (settings) settings.onChange((path) => { if (path === '*' || String(path).startsWith('audio')) this.applyVolumes(); });
    this._unlock = () => { if (c.state !== 'running') c.resume().catch(() => {}); };
    for (const ev of ['pointerdown', 'keydown', 'touchend']) window.addEventListener(ev, this._unlock, { passive: true });
    c.addEventListener?.('statechange', () => { if (c.state === 'running') for (const ev of ['pointerdown', 'keydown', 'touchend']) window.removeEventListener(ev, this._unlock); });
    this._unlock();
  }

  get now() { return this.ctx ? this.ctx.currentTime : 0; }
  /** True while the browser has not yet allowed sound (no click or key press yet). */
  get locked() { return !!this.ctx && this.ctx.state !== 'running'; }

  applyVolumes() {
    if (!this.ctx) return;
    const a = this.settings ? this.settings.get('audio') : { master: 0.8, engine: 1, environment: 0.8, interior: 0.8, effects: 1 };
    const t = this.now;
    this.master.gain.setTargetAtTime(faderGain(a.master), t, 0.03);
    const trim = { engine: 0.9, environment: 0.8, interior: 0.9, effects: 0.9 };
    for (const k of Object.keys(this.buses)) this.buses[k].gain.setTargetAtTime(faderGain(a[k]) * trim[k], t, 0.03);
    this.ui.gain.value = 0.6;
  }

  /** Silence the simulation sounds (pause menu); menu clicks stay audible. */
  setPaused(p) {
    if (!this.ctx || p === this.paused) return;
    this.paused = p; this.simGain.gain.setTargetAtTime(p ? 0 : 1, this.now, p ? 0.04 : 0.15);
  }

  // ---- building blocks -------------------------------------------------------------------------------------------
  _makeNoise() {
    const c = this.ctx, rate = c.sampleRate, rnd = mulberry32(99);
    const mk = (secs, fn) => { const b = c.createBuffer(1, Math.floor(rate * secs), rate), d = b.getChannelData(0); fn(d); return b; };
    this.noise = {
      white: mk(2, (d) => { for (let i = 0; i < d.length; i++) d[i] = rnd() * 2 - 1; }),
      pink: mk(4, (d) => { let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0; for (let i = 0; i < d.length; i++) { const w = rnd() * 2 - 1; b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852; b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898; d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926; } }),
      brown: mk(4, (d) => { let l = 0; for (let i = 0; i < d.length; i++) { l = (l + 0.02 * (rnd() * 2 - 1)) / 1.02; d[i] = l * 3.5; } }),
    };
  }
  /** A looping noise source starting at a random offset (so several voices never phase-lock). */
  noiseSource(kind = 'pink') {
    const s = this.ctx.createBufferSource(); s.buffer = this.noise[kind]; s.loop = true;
    s.start(0, this.rnd() * s.buffer.duration); return s;
  }
  gain(v = 1, dest = null) { const g = this.ctx.createGain(); g.gain.value = v; if (dest) g.connect(dest); return g; }
  filter(type, f, q = 0.7, dest = null) { const b = this.ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; if (dest) b.connect(dest); return b; }

  _voice(dur) { if (this.voices > 28) return false; this.voices++; setTimeout(() => { this.voices--; }, dur * 1000 + 80); return true; }

  /** One-shot oscillator with an exponential pitch glide and a fast attack/decay envelope. */
  tone({ bus = 'effects', type = 'sine', f0 = 440, f1 = f0, dur = 0.1, vol = 0.3, attack = 0.004, delay = 0, lp = 0 }) {
    if (!this.ctx || !this._voice(dur + delay)) return;
    const c = this.ctx, t = this.now + delay, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let out = g; o.connect(g); if (lp) { const f = this.filter('lowpass', lp); g.connect(f); out = f; }
    out.connect(this.dest(bus)); o.start(t); o.stop(t + dur + 0.02);
  }
  /** One-shot filtered noise burst; the filter frequency glides from f0 to f1. */
  burst({ bus = 'effects', kind = 'white', filter = 'bandpass', f0 = 2000, f1 = f0, q = 0.8, dur = 0.1, vol = 0.3, attack = 0.003, delay = 0 }) {
    if (!this.ctx || !this._voice(dur + delay)) return;
    const c = this.ctx, t = this.now + delay, s = c.createBufferSource(), g = c.createGain(), f = this.filter(filter, f0, q);
    s.buffer = this.noise[kind]; s.start(t, this.rnd() * Math.max(0, s.buffer.duration - dur - 0.1));
    f.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.dest(bus)); s.stop(t + dur + 0.02);
  }
  dest(bus) { return bus === 'ui' ? this.ui : this.buses[bus]; }

  // ---- named sounds ----------------------------------------------------------------------------------------------
  click(bus = 'interior', vol = 0.35) { this.burst({ bus, filter: 'highpass', f0: 2500, dur: 0.018, vol }); this.tone({ bus, type: 'square', f0: 1500, f1: 700, dur: 0.02, vol: vol * 0.25, lp: 3000 }); }
  uiClick() { this.burst({ bus: 'ui', filter: 'highpass', f0: 3000, dur: 0.02, vol: 0.4 }); this.tone({ bus: 'ui', type: 'square', f0: 900, f1: 500, dur: 0.035, vol: 0.12, lp: 2500 }); }
  uiTick() { this.burst({ bus: 'ui', filter: 'highpass', f0: 5000, dur: 0.01, vol: 0.18 }); }
  thunk(bus = 'effects', vol = 0.5, pitch = 1) { this.tone({ bus, f0: 120 * pitch, f1: 42 * pitch, dur: 0.22, vol }); this.burst({ bus, filter: 'lowpass', f0: 600, f1: 120, dur: 0.12, vol: vol * 0.6 }); }
  hiss(bus = 'effects', dur = 0.7, vol = 0.3, f = 5500) { this.burst({ bus, filter: 'highpass', f0: f * 0.6, f1: f * 0.5, q: 0.5, dur, vol, attack: 0.012 }); this.burst({ bus, filter: 'bandpass', f0: f, f1: f * 0.7, q: 0.9, dur: dur * 0.9, vol: vol * 0.7, attack: 0.02 }); }
  tickTock(on, bus = 'interior', vol = 0.45) { this.tone({ bus, type: 'square', f0: on ? 2300 : 1700, f1: on ? 1800 : 1200, dur: 0.028, vol: vol * 0.22, lp: 4000 }); this.burst({ bus, filter: 'bandpass', f0: on ? 2800 : 1900, q: 1.5, dur: 0.03, vol }); }
  beep(bus = 'interior', f = 2400, dur = 0.12, vol = 0.14) { this.tone({ bus, type: 'square', f0: f, dur, vol, attack: 0.004, lp: 5000 }); }
  buzz(bus = 'interior') { this.tone({ bus, type: 'sawtooth', f0: 170, dur: 0.22, vol: 0.18, lp: 1200 }); }
  /** Rolling thunder: a slow rumble with several crackling swells. */
  thunder(vol = 1) {
    if (!this.ctx) return;
    const swells = [[0, 1], [0.7, 0.55], [1.5, 0.7], [2.6, 0.35]];
    this.burst({ bus: 'environment', kind: 'white', filter: 'bandpass', f0: 3200, f1: 800, q: 0.7, dur: 0.35, vol: 0.5 * vol, attack: 0.002 });
    for (const [d, a] of swells) this.burst({ bus: 'environment', kind: 'brown', filter: 'lowpass', f0: 900, f1: 70, q: 0.6, dur: 2.2 - d * 0.3, vol: 1.6 * a * vol, attack: 0.12, delay: d });
  }
  /** A short bird chirp: two quick frequency sweeps. */
  chirp(base = 3200, vol = 0.05) {
    const n = 1 + Math.floor(this.rnd() * 3);
    for (let i = 0; i < n; i++) { const f = base * (0.9 + this.rnd() * 0.3); this.tone({ bus: 'environment', f0: f, f1: f * (1.25 + this.rnd() * 0.3), dur: 0.07, vol, attack: 0.01, delay: i * (0.11 + this.rnd() * 0.05) }); }
  }

  /** Average level (0..1 RMS) of what is leaving the speakers right now. Used by tests and the debug overlay. */
  level() {
    if (!this.analyser) return 0;
    const d = new Float32Array(this.analyser.fftSize); this.analyser.getFloatTimeDomainData(d);
    let s = 0; for (let i = 0; i < d.length; i++) s += d[i] * d[i]; return Math.sqrt(s / d.length);
  }
  dispose() { if (this.ctx) this.ctx.close().catch(() => {}); }
}
