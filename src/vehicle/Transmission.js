import { DRIVELINE, rpm2rad } from './specs.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const RAD2RPM = 30 / Math.PI;

/**
 * 6-speed automatic with torque converter and lock-up clutch.
 * `mode` = 'automatic' (shift schedule + kickdown) or 'manual' (driver picks gears with shiftUp/shiftDown).
 */
export class Transmission {
  constructor(engineSpec, { mode = 'automatic' } = {}) {
    this.spec = engineSpec;
    this.mode = mode;
    this.selector = 'N'; // P R N D
    this.gear = 1; // 1..6 when in D
    this.engage = 0; // 0..1 clutch-pack fill after selecting D/R
    this.engageTarget = 0;
    this.shiftTimer = 0; // >0 while shifting
    this.pendingGear = null;
    this.sinceShift = 10;
    this.lockup = 0;
    this.events = [];
    this.kickdown = false;
    // Converter capacity: pump torque equals ~full engine torque at 2000 rpm stall
    const tRef = this._engineTorqueAt(2000);
    this.K = (0.95 * tRef) / rpm2rad(2000) ** 2;
    this.lockCap = 1.7 * Math.max(...engineSpec.torque.map((p) => p[1]));
  }

  _engineTorqueAt(rpm) {
    const t = this.spec.torque;
    for (let i = 1; i < t.length; i++) if (rpm <= t[i][0]) return t[i - 1][1] + ((t[i][1] - t[i - 1][1]) * (rpm - t[i - 1][0])) / (t[i][0] - t[i - 1][0]);
    return t[t.length - 1][1];
  }

  get shifting() { return this.shiftTimer > 0; }
  get inDrive() { return this.selector === 'D'; }
  get inReverse() { return this.selector === 'R'; }
  get parked() { return this.selector === 'P'; }
  get displayGear() {
    if (this.selector !== 'D') return this.selector;
    return this.mode === 'manual' ? `M${this.gear}` : `D${this.gear}`;
  }

  /** Signed total ratio engine-side -> wheel (negative in reverse, 0 in P/N). */
  get ratioTotal() {
    if (this.selector === 'D') return DRIVELINE.gears[this.gear - 1] * DRIVELINE.finalDrive;
    if (this.selector === 'R') return -DRIVELINE.reverse * DRIVELINE.finalDrive;
    return 0;
  }

  /** @returns {{ok:boolean, reason?:string}} */
  requestSelector(sel, { speed = 0, brake = 0 } = {}) {
    if (sel === this.selector) return { ok: true };
    const leavingPark = this.selector === 'P';
    let reason = null;
    if (sel === 'P' && Math.abs(speed) > 0.35) reason = 'speed';
    else if (sel === 'R' && speed > 1.0) reason = 'speed';
    else if (sel === 'D' && speed < -1.0) reason = 'speed';
    else if (leavingPark && (sel === 'D' || sel === 'R') && brake < 0.12) reason = 'brake';
    if (reason) { this.events.push(`shift_rejected_${reason}`); return { ok: false, reason }; }
    const wasNeutral = this.selector === 'N' || this.selector === 'P';
    this.selector = sel;
    this.events.push(`selector_${sel}`);
    if (sel === 'D' || sel === 'R') {
      if (wasNeutral) { this.engage = 0; this.events.push('gear_engage'); }
      this.engageTarget = 1;
      if (sel === 'D') this.gear = speed > 6 ? Math.min(6, this._gearForSpeed(speed)) : 1;
    } else { this.engageTarget = 0; this.engage = 0; this.lockup = 0; }
    return { ok: true };
  }

  _gearForSpeed(speed) {
    const wheelRpm = (speed / DRIVELINE.wheelRadius) * RAD2RPM;
    for (let g = 6; g >= 1; g--) if (wheelRpm * DRIVELINE.gears[g - 1] * DRIVELINE.finalDrive < this.spec.maxRpm * 0.65) return g;
    return 1;
  }

  shiftUp() { if (this.mode === 'manual' && this.selector === 'D') this._beginShift(Math.min(6, this.gear + 1), null); }
  shiftDown(turbineRpm = 0) {
    if (this.mode !== 'manual' || this.selector !== 'D' || this.gear <= 1) return;
    const after = turbineRpm * (DRIVELINE.gears[this.gear - 2] / DRIVELINE.gears[this.gear - 1]);
    if (after > this.spec.maxRpm * 0.95) { this.events.push('shift_rejected_overspeed'); return; }
    this._beginShift(this.gear - 1, null);
  }

  _beginShift(target) {
    if (target === this.gear || this.shifting) return;
    this.pendingGear = target;
    this.shiftTimer = DRIVELINE.shiftTime;
    this.sinceShift = 0;
    this.events.push('gear_change');
  }

  /** @param {{throttle:number, speed:number, turbineRpm:number, engineRpm:number}} c */
  update(dt, c) {
    this.sinceShift += dt;
    const sp = this.spec;
    // clutch pack engagement
    this.engage += clamp(this.engageTarget - this.engage, -dt / 0.4, dt / DRIVELINE.engageTime);

    if (this.shifting) {
      const before = this.shiftTimer;
      this.shiftTimer = Math.max(0, this.shiftTimer - dt);
      if (this.pendingGear !== null && before > DRIVELINE.shiftTime * 0.55 && this.shiftTimer <= DRIVELINE.shiftTime * 0.55) {
        this.gear = this.pendingGear; this.pendingGear = null;
      }
    }

    if (this.selector === 'D' && this.mode === 'automatic' && !this.shifting && this.engage > 0.9) {
      const th = clamp(c.throttle, 0, 1);
      const trb = c.turbineRpm;
      const up = lerp(0.60, 0.86, th) * sp.maxRpm;
      const down = lerp(0.28, 0.42, th) * sp.maxRpm;
      this.kickdown = th > 0.9;
      if (this.sinceShift > 1.2) {
        if (trb > up && this.gear < 6) this._beginShift(this.gear + 1);
        else if (this.gear > 1) {
          const lowerRpm = trb * (DRIVELINE.gears[this.gear - 2] / DRIVELINE.gears[this.gear - 1]);
          const kd = this.kickdown && trb < 0.55 * sp.maxRpm && lowerRpm < 0.9 * sp.maxRpm;
          if (kd || (trb < down && lowerRpm < 0.8 * sp.maxRpm)) this._beginShift(this.gear - 1);
        }
      }
    }

    // Lock-up clutch: engages from 2nd gear above turbine ~1100 rpm; released during shifts / heavy kickdown / low speed
    const wantLock = this.selector === 'D' && this.gear >= 2 && !this.shifting && c.turbineRpm > (this.kickdown ? 1500 : 1100) && this.engage > 0.95;
    const holdLock = this.selector === 'D' && this.gear >= 2 && !this.shifting && c.turbineRpm > 850 && this.lockup > 0.5;
    this.lockup += clamp(((wantLock || holdLock) ? 1 : 0) - this.lockup, -dt / 0.25, dt / 0.9);
  }

  /** Factor 0..1 applied to torque transfer: clutch-pack engagement x shift dip. */
  get torqueScale() {
    let s = smooth(this.engage);
    if (this.shifting) {
      const t = 1 - this.shiftTimer / DRIVELINE.shiftTime; // 0..1
      s *= 0.12 + 0.88 * smooth(Math.abs(t - 0.5) * 2);
    }
    return s;
  }

  /**
   * Torque exchange between engine and driveline.
   * @returns {{pump:number, turbine:number}} pump = load on engine (Nm, + resists), turbine = torque into gearbox
   */
  coupling(we, wt, dt) {
    if (this.selector === 'P' || this.selector === 'N' || we < 3) return { pump: 0, turbine: 0 };
    const sr = wt / we;
    let pumpC, turbC;
    if (sr >= 0 && sr <= 1) {
      const h = 1 - 0.85 * sr;
      pumpC = this.K * we * we * h;
      const mult = sr < 0.85 ? 1 + 1.0 * (1 - sr / 0.85) : 1.0;
      turbC = pumpC * mult;
    } else if (sr > 1) {
      pumpC = -this.K * 0.6 * (wt * wt - we * we);
      turbC = pumpC;
    } else {
      pumpC = this.K * we * we * (1 + 0.5 * -sr);
      turbC = pumpC * 2;
    }
    const cStiff = Math.min(0.7 * this.spec.inertia / Math.max(dt, 1e-4), 400);
    const lock = clamp(cStiff * (we - wt), -this.lockCap, this.lockCap);
    const L = this.lockup;
    const s = this.torqueScale;
    return { pump: ((1 - L) * pumpC + L * lock) * s, turbine: ((1 - L) * turbC + L * lock) * s };
  }

  drainEvents() { const e = this.events; this.events = []; return e; }
}
