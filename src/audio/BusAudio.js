import { engineWorkletSource } from './EngineSynth.js';
import { engineVoice, tyreVoice, windVoice, rainVoice, interiorMix, thunderDelay, thunderGain, wiperReversal, smoothK, clamp, lerp } from './audioMath.js';

/** Builds a PeriodicWave with a diesel-like harmonic spectrum (strong low orders, slow roll-off, fixed odd phases). */
function dieselWave(ctx, harmonics = 48) {
  const re = new Float32Array(harmonics + 1), im = new Float32Array(harmonics + 1);
  for (let n = 1; n <= harmonics; n++) {
    const a = 1 / Math.pow(n, 0.72) * (n % 3 === 0 ? 1.25 : 1) * (n === 1 ? 0.7 : 1), ph = Math.sin(n * 12.9898) * 3.1;
    re[n] = a * Math.cos(ph); im[n] = a * Math.sin(ph);
  }
  return ctx.createPeriodicWave(re, im);
}

/**
 * All the sounds of the bus and the world around it. Continuous voices (engine, tyres, wind, rain, horn, ...) are
 * created once and steered by `update`; events (door, indicator relay, air brake, gear change ...) fire one-shots.
 * The mapping from state to parameters lives in audioMath.js.
 */
export class BusAudio {
  constructor(audio, { spec, cylinders = 6 } = {}) {
    this.a = audio; this.cyl = cylinders; this.maxRpm = spec?.maxRpm ?? 2400;
    this.mix = 0; this.prev = {}; this.birdT = 3; this.cache = {}; this.rainSm = 0; this.hornOn = false;
    if (!audio.ctx) return;
    const a = audio, c = a.ctx;
    this.tNow = () => a.now;

    // ---- engine --------------------------------------------------------------------------------------------------
    this.eng = {};
    const e = this.eng;
    e.out = a.gain(1);
    e.lp = a.filter('lowpass', 2000, 0.6); e.lp.connect(e.out);
    e.body = a.filter('peaking', 150, 0.9); e.body.gain.value = 6; e.body.connect(e.lp);
    e.main = c.createOscillator(); e.main.setPeriodicWave(dieselWave(c)); e.main.frequency.value = 30;
    e.lope = c.createOscillator(); e.lope.type = 'triangle'; e.lope.frequency.value = 15;
    e.sub = c.createOscillator(); e.sub.type = 'sine'; e.sub.frequency.value = 30;
    e.gMain = a.gain(0.5, e.body); e.gLope = a.gain(0.18, e.body); e.gSub = a.gain(0.25, e.body);
    e.main.connect(e.gMain); e.lope.connect(e.gLope); e.sub.connect(e.gSub);
    e.noise = a.noiseSource('pink'); e.nBp = a.filter('bandpass', 900, 0.8); e.gNoise = a.gain(0, e.lp); e.noise.connect(e.nBp); e.nBp.connect(e.gNoise);
    e.turbo = c.createOscillator(); e.turbo.type = 'sine'; e.turbo.frequency.value = 2500; e.gTurbo = a.gain(0, e.out); e.turbo.connect(e.gTurbo);
    e.starter = c.createOscillator(); e.starter.type = 'sawtooth'; e.starter.frequency.value = 300; e.sLp = a.filter('lowpass', 1100, 0.7); e.gStarter = a.gain(0, e.out); e.starter.connect(e.sLp); e.sLp.connect(e.gStarter);
    for (const o of [e.main, e.lope, e.sub, e.turbo, e.starter]) o.start();
    e.master = a.gain(0, a.buses.engine); e.out.connect(e.master);
    this._loadEngineWorklet(c);
    // gearbox / driveline whine
    e.whine = c.createOscillator(); e.whine.type = 'sine'; e.whine.frequency.value = 400; e.gWhine = a.gain(0, e.master); e.whine.connect(e.gWhine); e.whine.start();

    // ---- tyres / road --------------------------------------------------------------------------------------------
    const t = this.tyre = {};
    t.roar = a.noiseSource('pink'); t.roarBp = a.filter('bandpass', 400, 0.6); t.gRoar = a.gain(0, a.buses.environment); t.roar.connect(t.roarBp); t.roarBp.connect(t.gRoar);
    t.rumble = a.noiseSource('brown'); t.rumbleLp = a.filter('lowpass', 140, 0.7); t.gRumble = a.gain(0, a.buses.environment); t.rumble.connect(t.rumbleLp); t.rumbleLp.connect(t.gRumble);
    t.hiss = a.noiseSource('white'); t.hissHp = a.filter('highpass', 3500, 0.5); t.gHiss = a.gain(0, a.buses.environment); t.hiss.connect(t.hissHp); t.hissHp.connect(t.gHiss);
    t.squeal = c.createOscillator(); t.squeal.type = 'sawtooth'; t.squeal.frequency.value = 900; t.sqBp = a.filter('bandpass', 900, 7); t.gSqueal = a.gain(0, a.buses.environment); t.squeal.connect(t.sqBp); t.sqBp.connect(t.gSqueal); t.squeal.start();
    t.abs = c.createOscillator(); t.abs.type = 'square'; t.abs.frequency.value = 17; t.absLp = a.filter('lowpass', 180, 0.7); t.gAbs = a.gain(0, a.buses.effects); t.abs.connect(t.absLp); t.absLp.connect(t.gAbs); t.abs.start();

    // ---- wind, rain, ambience ------------------------------------------------------------------------------------
    const w = this.wind = {};
    w.n = a.noiseSource('pink'); w.bp = a.filter('bandpass', 500, 0.7); w.g = a.gain(0, a.buses.environment); w.n.connect(w.bp); w.bp.connect(w.g);
    const r = this.rain = {};
    r.n = a.noiseSource('white'); r.hp = a.filter('highpass', 1800, 0.5); r.lp = a.filter('lowpass', 9000, 0.5); r.g = a.gain(0, a.buses.environment); r.n.connect(r.hp); r.hp.connect(r.lp); r.lp.connect(r.g);
    r.roofN = a.noiseSource('pink'); r.roofBp = a.filter('bandpass', 520, 0.55); r.gRoof = a.gain(0, a.buses.interior); r.roofN.connect(r.roofBp); r.roofBp.connect(r.gRoof);
    const m = this.amb = {};
    m.n = a.noiseSource('brown'); m.lp = a.filter('lowpass', 420, 0.5); m.g = a.gain(0, a.buses.environment); m.n.connect(m.lp); m.lp.connect(m.g);

    // ---- compressor loop + horn -----------------------------------------------------------------------------------
    const k = this.comp = {};
    k.n = a.noiseSource('pink'); k.bp = a.filter('bandpass', 260, 1.4); k.g = a.gain(0, a.buses.interior); k.am = a.gain(1, k.g); k.n.connect(k.bp); k.bp.connect(k.am);
    k.lfo = c.createOscillator(); k.lfo.frequency.value = 9; k.lfoG = a.gain(0.5, k.am.gain); k.lfo.connect(k.lfoG); k.lfo.start(); k.am.gain.value = 0.5;
    const h = this.horn = {};
    h.o1 = c.createOscillator(); h.o2 = c.createOscillator(); h.o1.type = 'sawtooth'; h.o2.type = 'sawtooth'; h.o1.frequency.value = 415; h.o2.frequency.value = 329;
    h.lp = a.filter('lowpass', 2400, 0.8); h.g = a.gain(0, a.buses.effects); h.o1.connect(h.lp); h.o2.connect(h.lp); h.lp.connect(h.g); h.o1.start(); h.o2.start();
    // warning buzzer (low air etc.)
    this.buzzT = 0;
  }

  /**
   * The detailed engine voice (per-cylinder combustion pulses, knock, resonances) runs in an AudioWorklet. Until it has loaded,
   * and on browsers without worklets, the simple oscillator voice above keeps playing.
   */
  _loadEngineWorklet(c) {
    const e = this.eng;
    if (!c.audioWorklet || typeof AudioWorkletNode === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) return;
    let url = null;
    try { url = URL.createObjectURL(new Blob([engineWorkletSource()], { type: 'text/javascript' })); } catch (_) { return; }
    c.audioWorklet.addModule(url).then(() => {
      const n = new AudioWorkletNode(c, 'route12-engine', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1], processorOptions: { cylinders: this.cyl } });
      e.node = n; e.p = { rpm: n.parameters.get('rpm'), load: n.parameters.get('load'), throttle: n.parameters.get('throttle'), fired: n.parameters.get('fired') };
      n.connect(e.body);
      for (const g of [e.gMain, e.gLope, e.gSub]) g.gain.setTargetAtTime(0, this.a.now, 0.05);
      e.useWorklet = true;
    }).catch((err) => console.info('[Route12] engine worklet unavailable, using the simple engine voice', err && err.message)).then(() => URL.revokeObjectURL(url));
  }

  /** Exterior sounds are muffled by the cab: lower the filter cut-offs and the level as `mix` rises towards 1. */
  _apply(param, v, tau = 0.05) { param.setTargetAtTime(v, this.a.now, tau); }

  /**
   * @param {number} dt frame time in seconds
   * @param {object} s  {snap, controls, vehicle, weather, camInterior, speed, night, hours, paused}
   */
  update(dt, s) {
    const a = this.a;
    if (!a.ctx || s.paused) { s.pt?.drainEvents(); s.controls?.drainEvents(); if (!a.ctx) return; }  // never let unheard events pile up
    a.setPaused(!!s.paused);
    if (s.paused) return;
    const { snap, controls, vehicle, weather } = s, st = vehicle.state, speed = Math.abs(st.speed ?? 0);
    const mixTarget = interiorMix({ cameraInterior: s.camInterior, doorOpen: controls.doorPos.front });
    this.mix += (mixTarget - this.mix) * smoothK(dt, 0.25); const mix = this.mix;
    const e = this.eng, tau = 0.06;

    // engine
    const v = engineVoice({ rpm: snap.rpm, throttle: snap.throttle, load: snap.load, boost: snap.boost, state: snap.engineState, cylinders: this.cyl, maxRpm: this.maxRpm });
    const jitter = 1 + (Math.random() - 0.5) * 0.012 * (1.2 - clamp(snap.rpm / this.maxRpm, 0, 1));
    const effort = clamp(0.25 + 0.55 * snap.load + 0.45 * snap.throttle, 0, 1);
    if (e.useWorklet) {
      e.p.rpm.value = snap.rpm; e.p.load.value = snap.load; e.p.throttle.value = snap.throttle; e.p.fired.value = snap.engineState === 'running' ? 1 : 0;
      this._apply(e.lp.frequency, lerp(9000, 1300 + 1900 * effort, mix), 0.08); // the cab shuts out the high knock, keeps the thump
      this._apply(e.gNoise.gain, 0, 0.05);
    } else {
      this._apply(e.main.frequency, v.fire * jitter, 0.03); this._apply(e.lope.frequency, v.fire * 0.5 * jitter, 0.05); this._apply(e.sub.frequency, v.fire, 0.04);
      this._apply(e.gMain.gain, 0.5 * (0.85 + Math.random() * 0.3), 0.03);
      this._apply(e.lp.frequency, v.cutoff * lerp(1.8, 0.55, mix), 0.08);
      this._apply(e.nBp.frequency, v.noiseFreq, 0.1); this._apply(e.gNoise.gain, v.noiseGain, 0.08);
    }
    this._apply(e.master.gain, v.gain * lerp(1, 0.62, mix) * (e.useWorklet ? 1.9 - 0.8 * effort : 1), tau);
    this._apply(e.gTurbo.gain, v.turboGain * lerp(1, 0.6, mix), 0.1); this._apply(e.turbo.frequency, v.turboFreq, 0.1);
    this._apply(e.gStarter.gain, v.starterGain * lerp(1, 0.8, mix), 0.05); this._apply(e.starter.frequency, v.starterFreq, 0.08);
    // driveline whine rises with speed, gently
    this._apply(e.gWhine.gain, snap.engineState === 'running' ? clamp(speed / 20, 0, 1) * 0.012 : 0, 0.2); this._apply(e.whine.frequency, 260 + speed * 17, 0.1);

    // tyres
    const surface = s.surface ?? 'asphalt';
    const ty = tyreVoice({ speed: st.speed, slip: st.slipping, surface, wetness: weather.wetness, snow: weather.snowCover });
    const outside = lerp(1, 0.45, mix);
    this._apply(this.tyre.gRoar.gain, ty.roarGain * 0.55 * outside, 0.1); this._apply(this.tyre.roarBp.frequency, ty.roarFreq, 0.1);
    this._apply(this.tyre.gRumble.gain, ty.rumbleGain * lerp(0.7, 1.1, mix), 0.15);
    this._apply(this.tyre.gHiss.gain, ty.hissGain * outside, 0.15);
    this._apply(this.tyre.gSqueal.gain, ty.squealGain * lerp(1, 0.6, mix), 0.05); this._apply(this.tyre.squeal.frequency, ty.squealFreq, 0.08); this._apply(this.tyre.sqBp.frequency, ty.squealFreq, 0.08);
    this._apply(this.tyre.gAbs.gain, st.absActive && speed > 1.5 ? 0.35 : 0, 0.03);

    // wind, rain, ambience
    const wv = windVoice({ speed: st.speed, wind: weather.wind });
    this._apply(this.wind.g.gain, wv.gain * lerp(0.7, 0.3, mix), 0.12); this._apply(this.wind.bp.frequency, wv.freq * lerp(1, 0.7, mix), 0.15);
    const rv = rainVoice({ rain: weather.rain, snow: weather.snow, speed: st.speed });
    this._apply(this.rain.g.gain, rv.gain * lerp(1, 0.28, mix), 0.4); this._apply(this.rain.lp.frequency, lerp(9000, 3200, mix), 0.2);
    this._apply(this.rain.gRoof.gain, rv.roof * mix, 0.4);
    const day = clamp(s.dayLight ?? 1, 0, 1);
    const calm = 1 - clamp(weather.rain + weather.fog * 0.3, 0, 1) * 0.6;
    this._apply(this.amb.g.gain, (0.1 + 0.08 * day) * calm * lerp(1, 0.35, mix) * clamp(1 - speed / 25, 0.35, 1), 0.5);

    // compressor chugging while the air governor is loading
    this._apply(this.comp.g.gain, snap.compressor && snap.engineState === 'running' ? 0.09 * lerp(0.5, 1, mix) : 0, 0.2);

    // horn
    const hornOn = !!controls.horn && snap.ignition;
    this._apply(this.horn.g.gain, hornOn ? 0.16 * lerp(1, 0.55, mix) : 0, hornOn ? 0.012 : 0.04); this._apply(this.horn.lp.frequency, lerp(2600, 1300, mix), 0.1);

    // warning buzzer, 1 Hz while the air pressure is low
    this.buzzT += dt;
    if (snap.warnings.air && snap.ignition && this.buzzT > 0.8) { this.buzzT = 0; a.beep('interior', 2300, 0.14, 0.12); a.beep('interior', 2300, 0.14, 0.12); }

    // birds, only in fair daylight and when standing or crawling
    this.birdT -= dt;
    if (this.birdT <= 0) { this.birdT = 2 + Math.random() * 6; if (day > 0.5 && weather.rain < 0.05 && weather.fog < 0.6 && speed < 8 && mix < 0.9) a.chirp(2600 + Math.random() * 2200, 0.035 * (1 - mix * 0.8)); }

    this._events(s);
    this._edges(controls, vehicle, weather, mix);
  }

  /** Discrete events from the powertrain and the cab controls. */
  _events(s) {
    const a = this.a, { pt, controls } = s;
    for (const ev of pt.drainEvents()) {
      switch (ev) {
        case 'ignition_on': a.click('interior', 0.5); a.tone({ bus: 'interior', f0: 90, f1: 90, dur: 0.25, vol: 0.05, type: 'sine' }); break;
        case 'shutdown': a.click('interior', 0.4); a.thunk('engine', 0.18, 1.4); break;
        case 'starter_start': a.click('interior', 0.45); a.thunk('engine', 0.2, 1.2); break;
        case 'engine_fired': a.thunk('engine', 0.35, 1.0); a.burst({ bus: 'engine', filter: 'lowpass', f0: 1200, f1: 200, dur: 0.5, vol: 0.5 }); break;
        case 'stall': a.thunk('engine', 0.4, 0.9); break;
        case 'gear_change': a.thunk('engine', 0.22, 1.6); break;
        case 'gear_engage': a.thunk('effects', 0.45, 0.9); break;
        case 'brake_release': a.hiss('effects', 0.55, 0.22, 6000); break;
        case 'parking_apply': a.hiss('effects', 0.9, 0.3, 4500); a.thunk('effects', 0.22, 1.4); break;
        case 'parking_release_attempt': a.hiss('effects', 0.4, 0.18, 6500); break;
        case 'compressor_unload': a.hiss('effects', 0.9, 0.34, 3800); break;
        case 'compressor_load': a.tone({ bus: 'interior', f0: 140, f1: 90, dur: 0.15, vol: 0.12 }); break;
        default:
          if (ev.startsWith('selector_')) a.click('interior', 0.35);
          else if (ev.startsWith('shift_rejected')) a.buzz('interior');
      }
    }
    for (const ev of controls.drainEvents()) { if (ev === 'door_denied') a.buzz('interior'); if (ev === 'door_request') { a.beep('interior', 1180, 0.22, 0.16); a.beep('interior', 880, 0.3, 0.16); } }
  }

  /** Edge detection on controls that expose state rather than events (indicators, wipers, doors, thunder). */
  _edges(controls, vehicle, weather, mix) {
    const a = this.a, p = this.prev;
    const blinking = controls.hazard || controls.indicator !== 'off';
    if (blinking && p.blinkOn !== undefined && controls._blinkOn !== p.blinkOn) a.tickTock(controls._blinkOn, 'interior', 0.4 * lerp(0.35, 1, mix));
    p.blinkOn = controls._blinkOn;
    // A reversal is the arm turning round, which works even when frames skip the exact end of the sweep.
    const dw = controls._wiperPhase - (p.wiper ?? controls._wiperPhase), dir = Math.abs(dw) > 1e-4 ? Math.sign(dw) : 0;
    let rev = null; if (dir) { if (p.wdir && dir !== p.wdir) rev = dir < 0 ? 'top' : 'rest'; p.wdir = dir; } else if (controls._wiperPhase === 0) p.wdir = 0;
    rev = rev ?? wiperReversal(p.wiper, controls._wiperPhase);
    if (rev) { a.thunk('interior', 0.12, 2.0); a.burst({ bus: 'interior', filter: 'bandpass', f0: 1400, f1: 900, q: 3, dur: 0.14, vol: 0.05 }); }
    p.wiper = controls._wiperPhase;
    for (const d of ['front', 'rear']) {
      const tgt = controls.doorTarget[d], pos = controls.doorPos[d];
      if (p['t' + d] !== undefined && tgt !== p['t' + d]) { a.hiss('effects', 1.1, 0.26, 4800); a.thunk('effects', 0.18, 1.5); }
      if (p['p' + d] !== undefined && p['p' + d] > 0.01 && pos <= 0.01) a.thunk('effects', 0.5, 1.0); // closed: latch thump
      if (p['p' + d] !== undefined && p['p' + d] < 0.99 && pos >= 0.99) a.thunk('effects', 0.25, 1.4);
      p['t' + d] = tgt; p['p' + d] = pos;
    }
    if (p.flash !== undefined && weather.flash > 0.9 && p.flash <= 0.9) { const d = thunderDelay(Math.random()); setTimeout(() => this.a.thunder(thunderGain(d)), d * 1000); }
    p.flash = weather.flash;
  }
}
