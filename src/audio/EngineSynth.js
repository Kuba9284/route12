/**
 * Diesel engine sound synthesiser. Pure DSP (no Web Audio objects), so it runs inside an AudioWorklet and in node tests.
 *
 * Instead of a tone at the firing frequency it models what makes a diesel sound like one:
 *  - every cylinder fires its own combustion pulse, in crank order, and the cylinders are not identical (lumpy idle);
 *  - each pulse rings the engine block, the exhaust and the cab as damped resonances (the "thump" and the body of the sound);
 *  - each pulse also starts a short burst of high-frequency noise: the diesel knock / clatter, strongest at idle and when cold;
 *  - without fuel (closed throttle, cranking) the pulses are only weak compression thumps and the intake hiss takes over.
 *
 * IMPORTANT: this class is also shipped to the worklet as source text (EngineSynth.toString()), so it must stay
 * self-contained: no outside references, no class fields, no imports.
 */
export class EngineSynth {
  constructor(sampleRate, cylinders = 6, seed = 12345) {
    this.fs = sampleRate; this.dt = 1 / sampleRate; this.N = Math.max(1, cylinders | 0);
    this.s = (seed >>> 0) || 1;
    this.phase = 0; this.lastK = -1; this.cycleNo = 0;
    // smoothed inputs
    this.rpm = 0; this.load = 0; this.throttle = 0; this.fired = 0;
    // fixed character of each cylinder (some fire harder: that is the lope of an idling diesel)
    this.cylGain = []; for (let i = 0; i < this.N; i++) this.cylGain.push(0.88 + 0.24 * this._rnd());
    // resonators: [frequency Hz, damping ratio]; state y (position) and v (velocity)
    this.f = [70, 135, 300, 1250, 2700];
    this.z = [0.17, 0.12, 0.09, 0.2, 0.16];
    this.y = [0, 0, 0, 0, 0]; this.v = [0, 0, 0, 0, 0];
    this.clat = 0; this.clatHi = 0; // clatter envelopes
    this.puff = 0;                  // exhaust puff envelope (modulates the intake/exhaust flow noise)
    this.flowLp = 0; this.flowLp2 = 0; this.dc = 0; this.wander = 0; this.wanderT = 0;
    this.skip = 0; // remaining misfire-like soft cylinders
  }

  _rnd() { let x = this.s; x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; this.s = x; return x / 4294967296; }

  /** Combustion in one cylinder. */
  _fire(idx) {
    const r = Math.min(1.2, this.rpm / 2400), fired = this.fired;
    const fuel = Math.min(1, 0.15 + 0.85 * Math.max(this.load, this.throttle * 0.9));
    // cycle-to-cycle irregularity: strong near idle, small at speed
    const irr = (0.1 * (1 - Math.min(1, r * 1.6)) ** 2 + 0.015) * (this._rnd() * 2 - 1);
    const amp = this.cylGain[idx % this.N] * (1 + irr + this.wander) * (this.skip > 0 ? 0.55 : 1);
    if (this.skip > 0) this.skip--; else if (this._rnd() < 0.012 * (1 - r)) this.skip = 1;
    const w = (i) => 2 * Math.PI * this.f[i];
    const comp = (1 - fired) * 0.22 * Math.min(1, this.rpm / 120); // compression thump while cranking / spinning down
    const burn = fired * (0.25 + 0.75 * fuel) * amp;
    this.v[0] += (comp * amp + 0.62 * burn) * w(0);
    this.v[1] += (0.5 * burn * (0.5 + 0.5 * r) + comp * 0.3) * w(1);
    this.v[2] += 0.5 * burn * w(2);
    const knock = fired * (1.1 * (1 - 0.6 * this.load) + 0.45) * (1 - 0.72 * r) * amp;
    this.clat = Math.max(this.clat, knock);
    this.clatHi = Math.max(this.clatHi, knock * 0.7);
    this.puff = Math.min(1.4, this.puff + 0.6 * burn);
  }

  /**
   * Fill `out[0..n)` with samples. `p` = target {rpm, load 0..1, throttle 0..1, fired 0..1}.
   */
  process(out, n, p) {
    const dt = this.dt, N = this.N, TWO_PI = 2 * Math.PI;
    const kR = 1 - Math.exp(-dt / 0.03), kP = 1 - Math.exp(-dt / 0.09);
    const clatDecay = Math.exp(-dt / 0.0016), clatHiDecay = Math.exp(-dt / 0.0009), puffDecay = Math.exp(-dt / 0.045);
    for (let i = 0; i < n; i++) {
      this.rpm += ((p.rpm > 0 ? p.rpm : 0) - this.rpm) * kR;
      this.load += (p.load - this.load) * kP; this.throttle += (p.throttle - this.throttle) * kP; this.fired += (p.fired - this.fired) * kP;
      // governor hunting: a slow random wobble of the rpm and the pulse strength at idle
      this.wanderT -= dt; if (this.wanderT <= 0) { this.wanderT = 0.25 + 0.5 * this._rnd(); this.wanderTarget = (this._rnd() * 2 - 1) * 0.05; }
      this.wander += ((this.wanderTarget || 0) - this.wander) * 0.0004;
      const r = Math.min(1.2, this.rpm / 2400);
      const rpmNow = this.rpm * (1 + this.wander * 0.2 * (1 - Math.min(1, r * 1.5)));
      // crank: one cycle = 2 revolutions; N evenly spaced firings
      this.phase += (rpmNow / 120) * dt;
      if (this.phase >= 1) { this.phase -= 1; this.lastK = -1; this.cycleNo++; }
      const k = Math.floor(this.phase * N);
      if (k !== this.lastK) { this.lastK = k; if (this.rpm > 25) this._fire((k * 5) % N); } // crank order scrambles the neighbours
      // resonators (damped oscillators, semi-implicit Euler)
      this.f[1] = 118 + 50 * r; // exhaust resonance rises a little with load/speed
      let s = 0;
      for (let j = 0; j < 3; j++) {
        const w = TWO_PI * this.f[j];
        this.v[j] += (-2 * this.z[j] * w * this.v[j] - w * w * this.y[j]) * dt; this.y[j] += this.v[j] * dt;
      }
      s += this.y[0] * 1.0 + this.y[1] * 0.85 + this.y[2] * 0.9;
      // clatter: noise bursts through two narrow resonances
      const nz = this._rnd() * 2 - 1;
      for (let j = 3; j < 5; j++) {
        const w = TWO_PI * this.f[j], env = j === 3 ? this.clat : this.clatHi;
        this.v[j] += (nz * env * w * 3600 - 2 * this.z[j] * w * this.v[j] - w * w * this.y[j]) * dt; this.y[j] += this.v[j] * dt;
      }
      s += this.y[3] * 0.62 + this.y[4] * 0.35;
      this.clat *= clatDecay; this.clatHi *= clatHiDecay; this.puff *= puffDecay;
      // intake / exhaust flow noise, pumped by the pulses; louder with throttle and rpm
      this.flowLp += (nz - this.flowLp) * 0.06; this.flowLp2 += (this.flowLp - this.flowLp2) * 0.12;
      const flow = (0.05 + 0.28 * this.throttle + 0.12 * this.load) * (0.25 + 0.75 * r) * (0.4 + 0.6 * Math.min(1, this.puff));
      s += (this.flowLp - this.flowLp2) * 1.5 * flow * (this.rpm > 40 ? 1 : this.rpm / 40);
      // keep the output centred, gently saturate (dense engines are never perfectly clean)
      this.dc += (s - this.dc) * 0.003; s -= this.dc;
      out[i] = Math.tanh(s * 1.1);
    }
  }
}

/** Source text for the AudioWorklet module (registers the processor 'route12-engine'). */
export function engineWorkletSource() {
  return `const EngineSynth = ${EngineSynth.toString()};
class Route12Engine extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return ['rpm', 'load', 'throttle', 'fired'].map(function (name) { return { name: name, defaultValue: 0, minValue: 0, maxValue: 8000, automationRate: 'k-rate' }; });
  }
  constructor(options) { super(); var o = (options && options.processorOptions) || {}; this.s = new EngineSynth(sampleRate, o.cylinders || 6, o.seed || 12345); this.p = {}; }
  process(inputs, outputs, params) {
    var out = outputs[0][0];
    this.p.rpm = params.rpm[0]; this.p.load = params.load[0]; this.p.throttle = params.throttle[0]; this.p.fired = params.fired[0];
    this.s.process(out, out.length, this.p);
    for (var c = 1; c < outputs[0].length; c++) outputs[0][c].set(out);
    return true;
  }
}
registerProcessor('route12-engine', Route12Engine);`;
}
